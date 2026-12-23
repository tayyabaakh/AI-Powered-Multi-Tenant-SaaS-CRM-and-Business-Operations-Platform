import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../common/app-error.js';
import { corsOrigins } from '../config/env.js';

export const CSRF_HEADER = 'x-csrf-protection';

const trustedOrigins = new Set(corsOrigins);

const untrustedOrigin = (): AppError =>
  new AppError(403, 'UNTRUSTED_ORIGIN', 'This request did not come from an allowed origin.');

/**
 * For requests authenticated by the refresh cookie, which browsers attach by themselves.
 *
 * Browsers always send `Origin` with a POST, and pages cannot change it. The extra header
 * forces a CORS preflight, which only allowed origins pass, and an HTML form cannot send it.
 */
export function requireCsrfProtection(req: Request, _res: Response, next: NextFunction): void {
  const { origin } = req.headers;
  if (!origin || !trustedOrigins.has(origin)) {
    next(untrustedOrigin());
    return;
  }
  if (req.headers[CSRF_HEADER] !== '1') {
    next(new AppError(403, 'CSRF_HEADER_REQUIRED', 'A required security header is missing.'));
    return;
  }
  next();
}

/**
 * For sign-in and registration, which set the cookie: stops another site from signing a
 * visitor in to the attacker's account. Requests without `Origin` do not come from a web page.
 */
export function rejectUntrustedOrigin(req: Request, _res: Response, next: NextFunction): void {
  const { origin } = req.headers;
  next(origin !== undefined && !trustedOrigins.has(origin) ? untrustedOrigin() : undefined);
}
