import type { CookieOptions, Request, Response } from 'express';
import { AppError } from '../../common/app-error.js';
import { env } from '../../config/env.js';
import { isRefreshTokenFormat } from './refresh-token.js';

export interface RefreshCookieSettings {
  name: string;
  options: CookieOptions;
}

/**
 * `SameSite=Strict` requires the frontend and the API to share a site, such as
 * app.example.com and api.example.com.
 *
 * Browsers accept a `__Host-` cookie only from the API's own host over HTTPS, with `Secure`,
 * `Path=/` and no `Domain`. Another subdomain can therefore neither receive nor plant it.
 * `Path=/` sends it to every API route, but only the authentication routes read it.
 *
 * Development uses plain HTTP on localhost, where some browsers refuse `Secure`. All local
 * servers share their cookies there, so the path keeps it away from the others.
 */
export function getRefreshCookieSettings(isProduction: boolean): RefreshCookieSettings {
  return {
    name: isProduction ? '__Host-nexacrm_refresh' : 'nexacrm_refresh',
    options: {
      httpOnly: true,
      secure: isProduction,
      sameSite: 'strict',
      path: isProduction ? '/' : '/api/v1/auth',
    },
  };
}

const cookie = getRefreshCookieSettings(env.NODE_ENV === 'production');

/** Only what separates cookies: `trim()` would also accept names with an odd space in front. */
const trimCookie = (part: string): string => part.replace(/^[ \t]+|[ \t]+$/g, '');

/**
 * Returns the refresh token, or null when it is missing or malformed.
 *
 * Throws when several cookies have its name. One of them may have been planted, so neither can
 * be trusted: refreshing could adopt someone else's session, and signing out could report
 * success while the real session lives on. No cookie is changed, because removing ours would
 * leave only the planted one.
 */
export function readRefreshCookie(req: Request): string | null {
  const prefix = `${cookie.name}=`;
  const values = (req.headers.cookie ?? '')
    .split(';')
    .map(trimCookie)
    .filter((part) => part.startsWith(prefix))
    .map((part) => part.slice(prefix.length));
  if (values.length > 1) {
    throw new AppError(
      400,
      'AMBIGUOUS_SESSION_COOKIE',
      'Several session cookies were received, so nothing was changed. Clear the cookies of this site and try again.',
    );
  }
  const [value] = values;
  return value && isRefreshTokenFormat(value) ? value : null;
}

export function setRefreshCookie(res: Response, token: string, expiresAt: Date): void {
  const maxAge = Math.max(0, expiresAt.getTime() - Date.now());
  res.cookie(cookie.name, token, { ...cookie.options, maxAge });
}

export function clearRefreshCookie(res: Response): void {
  res.clearCookie(cookie.name, cookie.options);
}
