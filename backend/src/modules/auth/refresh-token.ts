import crypto from 'node:crypto';

const TOKEN_BYTES = 32;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/** An opaque random value, not a JWT, so it can never be accepted as an access token. */
export function generateRefreshToken(): string {
  return crypto.randomBytes(TOKEN_BYTES).toString('base64url');
}

export function isRefreshTokenFormat(value: string): boolean {
  return TOKEN_PATTERN.test(value);
}

/**
 * A fast hash is sufficient here, unlike for passwords: 256 random bits cannot be guessed from
 * the hash.
 */
export function hashRefreshToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}
