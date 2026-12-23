import type { Request, Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { env } from '../config/env.js';

const refuseWith =
  (code: string, message: string) =>
  (req: Request, res: Response): void => {
    const requestId = req.id ? String(req.id) : undefined;
    res.locals['errorCode'] = code;
    res.status(429).json({ error: { code, message, requestId } });
  };
const handleLimitExceeded = refuseWith(
  'RATE_LIMIT_EXCEEDED',
  'Too many authentication attempts. Please try again later.',
);

/**
 * Load limit for all API requests of one address, before any work is done for them. Counters are
 * kept in memory, so each instance of the API counts for itself.
 */
export const apiRateLimiter = rateLimit({
  windowMs: 60_000,
  limit: env.API_RATE_LIMIT_MAX,
  // The limits below describe themselves with the same headers, and matter more.
  standardHeaders: false,
  legacyHeaders: false,
  handler: refuseWith(
    'API_RATE_LIMIT_EXCEEDED',
    'Too many requests. Please wait a minute and try again.',
  ),
});

/**
 * Rate limiter for authentication endpoints (`/register`, `/login`) to mitigate
 * brute-force and credential-stuffing attacks.
 */
export const authRateLimiter = rateLimit({
  windowMs: env.AUTH_RATE_LIMIT_WINDOW_MS,
  limit: env.AUTH_RATE_LIMIT_MAX,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: handleLimitExceeded,
});

/** Load limit for refreshing and ending sessions. Separate, so it cannot block a sign-in. */
export const refreshRateLimiter = rateLimit({
  windowMs: env.AUTH_RATE_LIMIT_WINDOW_MS,
  limit: env.REFRESH_RATE_LIMIT_MAX,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: handleLimitExceeded,
});

/**
 * Limits current-password guesses made through email changes, per authenticated user.
 * Must run after `requireAuth` and body validation; other profile updates are not counted.
 */
export const emailChangeRateLimiter = rateLimit({
  windowMs: env.AUTH_RATE_LIMIT_WINDOW_MS,
  limit: env.AUTH_RATE_LIMIT_MAX,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => req.auth?.userId ?? 'unauthenticated',
  skip: (req) => req.body?.email === undefined,
  handler: handleLimitExceeded,
});
