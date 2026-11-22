import { createTestApp, registerUser, resetDatabase, STRONG_PASSWORD, TestContext, uniqueEmail } from './test-app';
import { makePng } from './fakes';
import { ACCESS_CLOSED_MESSAGE } from '../src/auth/access-allowlist';

/** Spec 28 (AC-CLS-001..004): the service is closed – only allow-listed mailboxes get in. */
describe('service closed to everyone but the owner (integration)', () => {
  let ctx: TestContext;
  const OWNER = 'owner.closed@gmail.com';
  const open = () => (process.env.ACCESS_ALLOWLIST = '*');
  const close = () => (process.env.ACCESS_ALLOWLIST = OWNER);
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(async () => {
    open();
    await ctx.close();
  });
  beforeEach(async () => {
    open();
    await resetDatabase(ctx.prisma);
    ctx.mail.sent = [];
  });

  function mockGoogle(payloads: any[]) {
    return import('../src/auth/auth.service').then(({ AuthService }) => {
      const service = ctx.app.get(AuthService) as any;
      service.googleClientId = 'test-client';
      service.googleClient = { verifyIdToken: async () => ({ getPayload: () => payloads.shift() }) };
    });
  }

  it('[AC-CLS-001] registration, password and Google sign-in are refused outside the list; the owner still gets in', async () => {
    const customer = await registerUser(ctx); // created while the service was open
    const owner = await registerUser(ctx, OWNER);
    close();

    const reg = await ctx
      .http()
      .post('/api/auth/register')
      .send({ email: uniqueEmail('new'), password: STRONG_PASSWORD, acceptedTerms: true })
      .expect(403);
    expect(reg.body.message).toBe(ACCESS_CLOSED_MESSAGE);

    for (const password of [STRONG_PASSWORD, 'wrong-password']) {
      const res = await ctx.http().post('/api/auth/login').send({ email: customer.email, password }).expect(403);
      expect(res.body.message).toBe(ACCESS_CLOSED_MESSAGE);
      expect(res.headers['set-cookie']).toBeUndefined();
    }
    await ctx
      .http()
      .post('/api/auth/login')
      .send({ email: uniqueEmail('ghost'), password: STRONG_PASSWORD })
      .expect(403);

    const users = await ctx.prisma.user.count();
    await mockGoogle([{ sub: 'g-x', email: 'stranger@example.com', email_verified: true }]);
    const google = await ctx
      .http()
      .post('/api/auth/google')
      .send({ googleToken: 't', acceptedTerms: true })
      .expect(403);
    expect(google.body.message).toBe(ACCESS_CLOSED_MESSAGE);
    expect(await ctx.prisma.user.count()).toBe(users);

    // The owner: password (another case and a Gmail alias) and Google.
    const login = await ctx
      .http()
      .post('/api/auth/login')
      .send({ email: 'Owner.Closed+x@gmail.com', password: STRONG_PASSWORD })
      .expect(200);
    expect(login.body.user.email).toBe(OWNER);
    await mockGoogle([{ sub: 'g-owner', email: OWNER, email_verified: true }]);
    const g = await ctx.http().post('/api/auth/google').send({ googleToken: 't', acceptedTerms: true });
    expect([200, 201]).toContain(g.status);
    expect(g.body.user.email).toBe(OWNER);
    expect(owner.userId).toBe(g.body.user.id);
  });

  it('[AC-CLS-002] sessions issued before the shutdown stop working outside the list; the owner session works', async () => {
    const customer = await registerUser(ctx);
    const owner = await registerUser(ctx, OWNER);
    await ctx.http().get('/api/users/me').set(auth(customer.token)).expect(200);
    close();

    for (const path of ['/api/users/me', '/api/images', '/api/generation/styles', '/api/user-styles']) {
      const res = await ctx.http().get(path).set(auth(customer.token)).expect(401);
      expect(res.body.message).toBe(ACCESS_CLOSED_MESSAGE);
    }
    const cookie = await ctx
      .http()
      .get('/api/users/me')
      .set('Cookie', `ag_session=${customer.token}`)
      .set('X-Requested-With', 'XMLHttpRequest');
    expect(cookie.status).toBe(401);

    const me = await ctx.http().get('/api/users/me').set(auth(owner.token)).expect(200);
    expect(me.body.email).toBe(OWNER);
  });

  it('[AC-CLS-003] password reset sends nothing outside the list (same answer) and works for the owner', async () => {
    const customer = await registerUser(ctx);
    await registerUser(ctx, OWNER);
    close();
    ctx.mail.sent = [];

    const refused = await ctx.http().post('/api/auth/forgot-password').send({ email: customer.email }).expect(200);
    const unknown = await ctx
      .http()
      .post('/api/auth/forgot-password')
      .send({ email: uniqueEmail('ghost') })
      .expect(200);
    expect(refused.body).toEqual(unknown.body);
    expect(ctx.mail.sent).toHaveLength(0);

    await ctx.http().post('/api/auth/forgot-password').send({ email: OWNER }).expect(200);
    expect(ctx.mail.sent.map((m) => m.to)).toEqual([OWNER]);
    expect(ctx.mail.lastResetToken()).toBeDefined();
  });

  it('[AC-CLS-004] the anonymous demo is gone while the service is closed and works again when opened', async () => {
    close();
    const png = await makePng({ r: 9, g: 9, b: 9 }, 128);
    const gone = await ctx
      .http()
      .post('/api/demo')
      .field('email', 'lead@example.com')
      .field('style', 'white-bg')
      .attach('file', png, { filename: 'p.png', contentType: 'image/png' })
      .expect(410);
    expect(gone.body.message).toContain('serwis AllGrafika.pl został zamknięty');
    expect(await ctx.prisma.demoRequest.count()).toBe(0);

    open();
    await ctx
      .http()
      .post('/api/demo')
      .field('email', 'lead2@example.com')
      .field('style', 'white-bg')
      .attach('file', png, { filename: 'p.png', contentType: 'image/png' })
      .expect(201);
  });
});
