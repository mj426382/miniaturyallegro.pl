import { accessAllowlist, DEFAULT_ACCESS_ALLOWLIST, isAccessAllowed } from './access-allowlist';

describe('access allow-list (spec 28)', () => {
  const saved = process.env.ACCESS_ALLOWLIST;
  afterEach(() => {
    process.env.ACCESS_ALLOWLIST = saved;
  });

  it('[AC-CLS-005] unset or empty means only the owner; * opens everything; a list is compared by canonical mailbox', () => {
    expect(DEFAULT_ACCESS_ALLOWLIST).toBe('janmat.jdg@gmail.com');
    for (const value of [undefined, '', '   ']) {
      if (value === undefined) delete process.env.ACCESS_ALLOWLIST;
      else process.env.ACCESS_ALLOWLIST = value;
      expect(isAccessAllowed('janmat.jdg@gmail.com')).toBe(true);
      expect(isAccessAllowed('Jan.Mat.JDG+test@googlemail.com')).toBe(true);
      expect(isAccessAllowed('klient@example.com')).toBe(false);
    }
    expect(accessAllowlist('*')).toBe('all');
    expect(isAccessAllowed('anyone@example.com', '*')).toBe(true);
    expect(isAccessAllowed('a@example.com', ' a@example.com , B@Example.com ')).toBe(true);
    expect(isAccessAllowed('b@example.com', ' a@example.com , B@Example.com ')).toBe(true);
    expect(isAccessAllowed('janmat.jdg@gmail.com', 'a@example.com')).toBe(false);
    expect(isAccessAllowed('', '*')).toBe(false);
    expect(isAccessAllowed(null)).toBe(false);
  });
});
