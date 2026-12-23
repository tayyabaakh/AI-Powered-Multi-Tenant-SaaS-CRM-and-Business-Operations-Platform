import { AppError } from '../../common/app-error.js';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import type { AuthResult } from './auth.service.js';
import { signAccessToken, type SessionIdentity } from './jwt.js';
import { generateRefreshToken, hashRefreshToken } from './refresh-token.js';
import {
  createRefreshSession,
  revokeRefreshSession,
  rotateRefreshSession,
} from './sessions.repository.js';

/**
 * How long a token that was just exchanged is answered with "try again" instead of being
 * treated as stolen. Two tabs, or a retry after a lost response, can send the same token
 * twice. No new token is issued in that time, so a thief gains nothing from it.
 */
const ROTATION_GRACE_SECONDS = 10;

export interface IssuedRefreshToken {
  token: string;
  expiresAt: Date;
}

/** Starts a session after the user's credentials were checked. */
export async function startSession(
  identity: SessionIdentity,
  previousToken: string | null,
): Promise<IssuedRefreshToken> {
  if (previousToken) {
    // The browser is about to forget this token, so nobody else should be able to use it.
    await revokeRefreshSession({ tokenHash: hashRefreshToken(previousToken), reason: 'replaced' });
  }
  const token = generateRefreshToken();
  const created = await createRefreshSession({
    ...identity,
    tokenHash: hashRefreshToken(token),
    lifetime: {
      tokenTtlSeconds: env.REFRESH_TOKEN_TTL_SECONDS,
      sessionMaxSeconds: env.REFRESH_SESSION_MAX_SECONDS,
    },
  });
  if (!created) {
    // The account was suspended after its password was checked.
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
  }
  return { token, expiresAt: created.expiresAt };
}

/**
 * Exchanges a refresh token for a new one and an identity-only access token. Every refusal
 * looks the same to the client; the reason is only logged.
 */
export async function refreshSession(
  token: string | null,
): Promise<{ result: AuthResult; refresh: IssuedRefreshToken }> {
  const sessionExpired = (): AppError =>
    new AppError(401, 'SESSION_EXPIRED', 'Your session has ended. Please sign in again.');
  if (!token) {
    throw sessionExpired();
  }

  const nextToken = generateRefreshToken();
  const rotation = await rotateRefreshSession({
    tokenHash: hashRefreshToken(token),
    nextTokenHash: hashRefreshToken(nextToken),
    tokenTtlSeconds: env.REFRESH_TOKEN_TTL_SECONDS,
    rotationGraceSeconds: ROTATION_GRACE_SECONDS,
  });

  if (rotation.status === 'conflict') {
    throw new AppError(
      409,
      'REFRESH_IN_PROGRESS',
      'The session was just refreshed by another request. Please try again.',
    );
  }
  if (rotation.status !== 'rotated') {
    if (rotation.status === 'reused' || rotation.status === 'user_inactive') {
      const { status, userId, familyId } = rotation;
      logger.warn({ securityEvent: `refresh_${status}`, userId, familyId }, 'Session revoked');
    }
    throw sessionExpired();
  }

  const { user, sessionId, expiresAt } = rotation;
  const access = await signAccessToken({ userId: user.id, sessionId });
  return {
    result: { user, accessToken: access.token, expiresIn: access.expiresIn },
    refresh: { token: nextToken, expiresAt },
  };
}

/** Ends the session. Succeeds when there is none, so signing out can always be repeated. */
export async function endSession(token: string | null): Promise<void> {
  if (token) {
    await revokeRefreshSession({ tokenHash: hashRefreshToken(token), reason: 'logout' });
  }
}
