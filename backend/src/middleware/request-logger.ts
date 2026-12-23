import { pinoHttp } from 'pino-http';
import { logger } from '../config/logger.js';

interface LoggedRequest {
  url: string;
  query?: unknown;
  headers?: Record<string, unknown>;
}

/**
 * All others stay out: `referer` can contain the search terms of a page, and hosts add headers of
 * their own, such as the city of the visitor.
 */
const LOGGED_HEADERS = ['host', 'origin', 'user-agent', 'content-type', 'x-forwarded-for'];

export const requestLoggerMiddleware = pinoHttp({
  logger,
  // The host asks every few seconds. A failing database is logged by the check itself.
  autoLogging: { ignore: (req) => /^\/health(\/ready)?$/.test(req.url ?? '') },
  genReqId: (req) => String(req.id ?? ''),
  customLogLevel: (_req, res, err) => {
    if (err || res.statusCode >= 500) return 'error';
    if (res.statusCode >= 400) return 'warn';
    return 'info';
  },
  // Tells failed sign-ins, expired tokens and refused access apart, without naming anyone.
  customProps: (_req, res) => {
    const errorCode = (res as { locals?: Record<string, unknown> }).locals?.['errorCode'];
    return errorCode ? { errorCode } : {};
  },
  serializers: {
    // Query strings carry search terms, such as the name or email of a customer.
    req: (req: LoggedRequest): LoggedRequest => {
      req.url = req.url.split('?')[0] ?? '';
      delete req.query;
      req.headers = Object.fromEntries(
        LOGGED_HEADERS.flatMap((name) => {
          const value = req.headers?.[name];
          return value === undefined ? [] : [[name, value]];
        }),
      );
      return req;
    },
    // The headers of answers are always the same, apart from the cookie.
    res: ({ statusCode }: { statusCode: number }) => ({ statusCode }),
  },
});
