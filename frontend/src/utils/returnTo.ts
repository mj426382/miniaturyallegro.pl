/**
 * Spec 03, AC-AUTH-027: where to go after login – only paths inside the app, never another site.
 * Rejects protocol-relative URLs (`//host`), backslashes (`/\host` is read as `//host` by browsers
 * and older React Router versions – GHSA-wrjc-x8rr-h8h6) and control characters (tab/newline bypasses).
 */
// eslint-disable-next-line no-control-regex
const UNSAFE_CHARS = /[\\\u0000-\u001f\u007f]/

export function safeReturnTo(from: unknown): string {
  if (typeof from !== 'string' || !from.startsWith('/') || from.startsWith('//')) return '/'
  if (UNSAFE_CHARS.test(from)) return '/'
  if (from.startsWith('/login')) return '/'
  return from
}
