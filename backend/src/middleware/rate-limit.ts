import type { Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import { env } from '../config/env.js';

function handleLimitExceeded(req: Request, res: Response): void {
  const requestId = req.id ? String(req.id) : undefined;
  res.status(429).json({
    error: {
      code: 'RATE_LIMIT_EXCEEDED',
      message: 'Too many authentication attempts. Please try again later.',
      requestId,
    },
  });
}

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
