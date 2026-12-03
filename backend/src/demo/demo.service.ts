import {
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomBytes } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { canonicalEmail } from '../auth/email-canonical';
import { StorageService } from '../images/storage.service';
import { GeminiService } from '../generation/gemini.service';
import { getStyle } from '../generation/styles';
import { MailService } from '../mail/mail.service';
import { prepareForAi } from '../images/image-prep';
import { derivePurposeKey, keyedHash } from '../common/keys';
import { freeCreditsForNewAccounts } from '../generation/credits.service';
import { pluralPl, renderEmail } from '../notifications/email-template';
import { integerSetting } from '../config/env.validation';

/** Hard caps – the demo is a lead magnet, not a free tier. */
const MAX_PER_IP_PER_DAY = 2;
const MAX_PER_EMAIL = 1;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Terms of Service: demo photos and results are deleted after 30 days. */
const DEMO_RETENTION_DAYS = 30;
const CLEANUP_INTERVAL_MS = 6 * 60 * 60 * 1000;
/** Spec 01, AC-SEC-013: requests per minute and IP on the public status endpoint. */
export const DEMO_POLL_LIMIT_PER_MINUTE = 30;
/** New ids: 16 random bytes, base64url (22 chars). Older cuid ids (25 chars) still resolve. */
const DEMO_ID_PATTERN = /^[A-Za-z0-9_-]{20,40}$/;

/** 128 random bits – a demo id is the only key to someone's photo, so it must not be guessable. */
export function newDemoId(): string {
  return randomBytes(16).toString('base64url');
}

@Injectable()
export class DemoService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DemoService.name);
  private cleanupTimer: NodeJS.Timeout | null = null;
  /** Spec 01, AC-SEC-014: purpose key for the per-IP daily limit (not JWT_SECRET). */
  private readonly ipKey: Buffer;
  private readonly landingUrl: string;
  private readonly frontendUrl: string;
  /** Free graphics a new account gets – the demo e-mail promises exactly this many. */
  private readonly freeCredits: number;
  private readonly enabled: boolean;
  /** Cost guard: per-IP limits alone do not stop a botnet from burning the AI budget. */
  private readonly maxPerDay: number;

  constructor(
    private prisma: PrismaService,
    private storage: StorageService,
    private gemini: GeminiService,
    private mail: MailService,
    config: ConfigService,
  ) {
    this.ipKey = derivePurposeKey('demo-ip-hash', config);
    this.landingUrl = (config.get<string>('LANDING_URL') || 'https://allgrafika.pl').replace(/\/$/, '');
    this.frontendUrl = (config.get<string>('FRONTEND_URL') || 'http://localhost:5173').replace(/\/$/, '');
    this.freeCredits = freeCreditsForNewAccounts(config.get<string>('FREE_CREDITS_LIMIT'));
    this.enabled = (config.get<string>('DEMO_ENABLED') ?? 'true') !== 'false';
    this.maxPerDay = integerSetting('DEMO_MAX_PER_DAY', config.get<string>('DEMO_MAX_PER_DAY'));
  }

  onModuleInit() {
    if (process.env.NODE_ENV === 'test') return;
    this.cleanupExpired().catch((err) => this.logger.error('Demo cleanup failed', err));
    this.cleanupTimer = setInterval(() => {
      this.cleanupExpired().catch((err) => this.logger.error('Demo cleanup failed', err));
    }, CLEANUP_INTERVAL_MS);
    this.cleanupTimer.unref?.();
  }

  onModuleDestroy() {
    if (this.cleanupTimer) clearInterval(this.cleanupTimer);
  }

  /** Deletes demo rows and their files once the retention period has passed. */
  async cleanupExpired(): Promise<number> {
    const cutoff = new Date(Date.now() - DEMO_RETENTION_DAYS * DAY_MS);
    const expired = await this.prisma.demoRequest.findMany({
      where: { createdAt: { lt: cutoff } },
      select: { id: true, imageKey: true, resultKey: true },
      take: 500,
    });
    for (const row of expired) {
      await Promise.allSettled(
        [row.imageKey, row.resultKey].filter(Boolean).map((key) => this.storage.deleteFile(key!)),
      );
      await this.prisma.demoRequest.delete({ where: { id: row.id } }).catch(() => undefined);
    }
    if (expired.length)
      this.logger.log(`Demo cleanup: removed ${expired.length} request(s) older than ${DEMO_RETENTION_DAYS} days`);
    return expired.length;
  }

  async create(params: {
    email: string;
    ip: string;
    buffer: Buffer;
    mimeType: string;
    styleId: string;
    marketingOk: boolean;
    honeypot?: string;
  }) {
    if (!this.enabled) throw new HttpException('Demo jest chwilowo wyłączone', HttpStatus.SERVICE_UNAVAILABLE);
    if (params.honeypot) {
      // Pretend success for bots – never reveal the honeypot.
      return { id: 'ok', status: 'PENDING' };
    }

    const ipHash = this.hashIp(params.ip);
    const since = new Date(Date.now() - DAY_MS);
    const [byIp, byEmail, total] = await Promise.all([
      this.prisma.demoRequest.count({ where: { ipHash, createdAt: { gte: since } } }),
      this.prisma.demoRequest.count({
        where: { OR: [{ emailCanonical: canonicalEmail(params.email) }, { email: params.email }] },
      }),
      this.prisma.demoRequest.count({ where: { createdAt: { gte: since } } }),
    ]);
    if (total >= this.maxPerDay) {
      this.logger.warn(`Demo daily cap reached (${this.maxPerDay}) – refusing new samples`);
      throw new HttpException(
        'Darmowe demo jest dziś niedostępne. Załóż konto, aby otrzymać darmowe grafiki na start.',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    if (byEmail >= MAX_PER_EMAIL) {
      throw new ConflictException(
        'Ten adres e-mail skorzystał już z darmowego demo. Załóż konto, aby otrzymać darmowe grafiki na start.',
      );
    }
    if (byIp >= MAX_PER_IP_PER_DAY) {
      throw new HttpException(
        'Limit darmowych prób na dziś został wykorzystany. Załóż konto, aby generować dalej.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const style = getStyle(params.styleId) ?? getStyle('white-bg')!;
    const { url: imageKey } = await this.storage.uploadFile(params.buffer, 'demo.jpg', params.mimeType, 'demo');

    const request = await this.prisma.demoRequest.create({
      data: {
        id: newDemoId(),
        email: params.email,
        emailCanonical: canonicalEmail(params.email),
        ipHash,
        imageKey,
        marketingOk: params.marketingOk,
        status: 'PENDING',
      },
    });

    this.process(request.id, params.buffer, params.mimeType, style.id).catch((err) =>
      this.logger.error(`Demo ${request.id} failed`, err),
    );

    return { id: request.id, status: 'PENDING' };
  }

  /** HMAC of the client IP with the demo key – the IP itself is never stored. */
  hashIp(ip: string): string {
    return keyedHash(this.ipKey, ip);
  }

  async get(id: string) {
    // A malformed id cannot exist – answer without touching the database.
    if (!DEMO_ID_PATTERN.test(id)) throw new NotFoundException('Nie znaleziono demo');
    const request = await this.prisma.demoRequest.findUnique({ where: { id } });
    if (!request) throw new NotFoundException('Nie znaleziono demo');
    return {
      id: request.id,
      status: request.status,
      originalUrl: await this.storage.getSignedUrl(request.imageKey),
      resultUrl: request.resultKey ? await this.storage.getSignedUrl(request.resultKey) : null,
      registerUrl: `${this.frontendUrl}/register`,
    };
  }

  private async process(id: string, buffer: Buffer, mimeType: string, styleId: string) {
    const style = getStyle(styleId)!;
    try {
      await this.prisma.demoRequest.update({ where: { id }, data: { status: 'PROCESSING' } });
      const prepared = await prepareForAi(buffer, mimeType);
      const base64 = prepared.buffer.toString('base64');

      // AC-DEMO-004: without the text model (e.g. no OpenAI credits) the demo uses the base style prompt.
      let prompt = style.prompt;
      try {
        const description = await this.gemini.generateImageDescription(base64, prepared.mimeType);
        prompt = await this.gemini.generatePromptForStyle(description, style);
      } catch (error) {
        this.logger.warn(`Demo ${id}: prompt preparation failed – using the base style prompt`, error);
      }
      const generated = await this.gemini.generateImage(base64, prepared.mimeType, prompt);

      const { url: resultKey } = await this.storage.uploadFile(
        Buffer.from(generated.base64, 'base64'),
        'demo-result.png',
        generated.mimeType,
        'demo',
      );
      const request = await this.prisma.demoRequest.update({ where: { id }, data: { status: 'COMPLETED', resultKey } });

      const resultLink = `${this.landingUrl}/?demo=${request.id}`;
      // The result is already stored and visible on the page – an e-mail failure must not undo that.
      // Transactional by default; the promotional line is added only with explicit marketing consent (art. 10 UŚUDE).
      const promo = request.marketingOk
        ? [
            `Załóż darmowe konto, aby wygenerować ${this.freeCredits} ${pluralPl(this.freeCredits, 'kolejną grafikę', 'kolejne grafiki', 'kolejnych grafik')} bez karty – do sklepu internetowego albo na OLX, Vinted, eBay czy Amazon: ${this.frontendUrl}/register`,
          ]
        : [];
      await this.mail
        .send({
          to: request.email,
          subject: 'AllGrafika – Twoja próbna grafika jest gotowa',
          ...renderEmail({
            heading: 'Twoja próbna grafika jest gotowa',
            paragraphs: ['Cześć,', `Twoja próbna grafika w stylu „${style.name}” jest gotowa.`, ...promo],
            cta: { label: 'Zobacz wynik', url: resultLink },
            footer: ['Jeśli zdjęcie nie zostało wysłane przez Ciebie, zignoruj tę wiadomość.'],
          }),
        })
        .catch((err) => this.logger.error(`Demo ${id}: result e-mail failed`, err));
    } catch (error) {
      this.logger.error(`Demo ${id} processing failed`, error);
      await this.prisma.demoRequest.update({ where: { id }, data: { status: 'FAILED' } }).catch(() => undefined);
    }
  }
}
