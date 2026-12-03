/** The only algorithm session (and purpose) JWTs are signed and accepted with (HMAC with JWT_SECRET). */
export const JWT_ALGORITHM = 'HS256' as const;
