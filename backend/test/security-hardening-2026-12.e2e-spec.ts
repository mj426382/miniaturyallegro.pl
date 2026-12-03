import { JwtService } from '@nestjs/jwt';
import { createTestApp, registerUser, resetDatabase, TestContext } from './test-app';
import { makePng } from './fakes';
import { DemoService } from '../src/demo/demo.service';

describe('security hardening 2026-12 (integration)', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  beforeEach(async () => {
    await resetDatabase(ctx.prisma);
  });
  afterAll(async () => {
    await ctx.close();
  });

  describe('JWT algorithm', () => {
    it('accepts only HS256 session tokens signed with JWT_SECRET', async () => {
      const { userId, email, token } = await registerUser(ctx);
      const jwt = ctx.app.get(JwtService);
      const header = JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString());
      expect(header.alg).toBe('HS256');

      const me = (t: string) => ctx.http().get('/api/users/me').set('Authorization', `Bearer ${t}`);
      await me(token).expect(200);

      // Same secret, different HMAC variant → refused (algorithm pinned, no confusion).
      const hs512 = jwt.sign({ sub: userId, email }, { algorithm: 'HS512' });
      await me(hs512).expect(401);

      // Unsigned token (alg=none) → refused.
      const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
      const now = Math.floor(Date.now() / 1000);
      const none = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: userId, email, iat: now, exp: now + 3600 })}.`;
      await me(none).expect(401);
    });
  });

  describe('public demo cost guard', () => {
    it('refuses new samples once the service-wide daily cap is reached, whatever the IP or e-mail', async () => {
      // Requests from other IPs/e-mails today (the per-IP and per-e-mail limits do not apply to them).
      for (let i = 0; i < 2; i++) {
        await ctx.prisma.demoRequest.create({
          data: {
            id: `cap-test-${i}-aaaaaaaaaaaaaaaa`,
            email: `cap${i}@example.com`,
            emailCanonical: `cap${i}@example.com`,
            ipHash: `other-ip-${i}`,
            imageKey: `demo/cap-${i}.jpg`,
            marketingOk: false,
            status: 'COMPLETED',
          },
        });
      }
      const demo = ctx.app.get(DemoService) as unknown as { maxPerDay: number };
      const original = demo.maxPerDay;
      expect(original).toBe(50); // default of DEMO_MAX_PER_DAY
      demo.maxPerDay = 2;
      const imageCallsBefore = ctx.gemini.calls.image;
      const png = await makePng({ r: 4, g: 5, b: 6 }, 128);
      let res;
      try {
        res = await ctx
          .http()
          .post('/api/demo')
          .field('email', 'fresh-lead@example.com')
          .attach('file', png, { filename: 'p.png', contentType: 'image/png' })
          .expect(503);
      } finally {
        demo.maxPerDay = original;
      }
      expect(res.body.message).toMatch(/niedostępne/);
      expect(ctx.gemini.calls.image).toBe(imageCallsBefore);
      expect(await ctx.prisma.demoRequest.count()).toBe(2);
    });
  });
});
