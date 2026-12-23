import pino from 'pino';
import { env } from './env.js';

const isDevelopment = env.NODE_ENV === 'development';

export const logger = pino({
  level: env.LOG_LEVEL,
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      'res.headers["set-cookie"]',
      '*.password',
      '*.currentPassword',
      '*.passwordHash',
      '*.token',
      '*.accessToken',
      '*.orgAccessToken',
      '*.refreshToken',
      '*.tokenHash',
      '*.secret',
      '*.JWT_ACCESS_SECRET',
      '*.jwtAccessSecret',
      '*.connectionString',
      '*.DATABASE_URL',
      '*.DIRECT_DATABASE_URL',
      '*.databaseUrl',
      '*.directDatabaseUrl',
    ],
    censor: '[REDACTED]',
  },
  ...(isDevelopment
    ? {
        transport: {
          target: 'pino-pretty',
          options: {
            colorize: true,
            translateTime: 'SYS:standard',
            ignore: 'pid,hostname',
          },
        },
      }
    : {}),
});
