import { pinoHttp } from 'pino-http';
import { logger } from '../config/logger.js';

export const requestLoggerMiddleware = pinoHttp({
  logger,
  genReqId: (req) => String(req.id ?? ''),
  customLogLevel: (_req, res, err) => {
    if (err || res.statusCode >= 500) return 'error';
    if (res.statusCode >= 400) return 'warn';
    return 'info';
  },
});
