import { canonicalEmail } from './email-canonical';

/**
 * Spec 28: AllGrafika.pl was shut down by its owner on 2026-11-22. Only the mailboxes on this list may register,
 * sign in or use the API; every other account – including sessions issued before the shutdown – is refused.
 *
 * ACCESS_ALLOWLIST (comma separated) overrides the default; `*` opens the service to everyone (tests, a reopening).
 * Unset = closed to everyone but the owner, so a missing variable can never reopen the service by accident.
 */
export const DEFAULT_ACCESS_ALLOWLIST = 'janmat.jdg@gmail.com';

export const ACCESS_CLOSED_MESSAGE =
  'Serwis AllGrafika.pl został zamknięty. Logowanie i rejestracja nie są już możliwe.';

export function accessAllowlist(value: string | undefined = process.env.ACCESS_ALLOWLIST): Set<string> | 'all' {
  const raw = (value ?? DEFAULT_ACCESS_ALLOWLIST).trim();
  if (raw === '*') return 'all';
  const entries = (raw || DEFAULT_ACCESS_ALLOWLIST)
    .split(',')
    .map((e) => e.trim())
    .filter(Boolean)
    .map((e) => canonicalEmail(e));
  return new Set(entries);
}

/** Compared by canonical mailbox (spec 13): case, Gmail dots and +aliases do not matter. */
export function isAccessAllowed(email: string | null | undefined, value?: string): boolean {
  if (!email) return false;
  const list = accessAllowlist(value);
  return list === 'all' || list.has(canonicalEmail(email));
}
