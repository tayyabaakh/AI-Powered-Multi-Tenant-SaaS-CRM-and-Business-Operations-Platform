import 'dotenv/config';
import type { Server } from 'node:http';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { closePool, connectDb } from './db/client.js';
import { sanitizeDbError } from './db/config.js';

// A shared local .env may also hold the migration credentials; the API must not keep them.
delete process.env['DIRECT_DATABASE_URL'];

let server: Server | null = null;
let isShuttingDown = false;

async function start(): Promise<void> {
  await connectDb();

  const app = createApp();
  server = app.listen(env.PORT, () => {
    logger.info({ port: env.PORT, env: env.NODE_ENV }, 'NexaCRM backend server listening');
  });
}

async function shutdown(signal: string): Promise<void> {
  if (isShuttingDown) {
    return;
  }
  isShuttingDown = true;

  logger.info({ signal }, 'Shutdown signal received; closing server gracefully');

  const forceExitTimer = setTimeout(() => {
    logger.error('Graceful shutdown timed out; forcing exit');
    process.exit(1);
  }, 10_000);
  forceExitTimer.unref();

  try {
    if (server) {
      await new Promise<void>((resolve, reject) => {
        server?.close((err) => {
          if (err) {
            reject(err);
            return;
          }
          resolve();
        });
      });
    }

    await closePool();
    clearTimeout(forceExitTimer);
    logger.info('Graceful shutdown complete');
    process.exit(0);
  } catch (err) {
    clearTimeout(forceExitTimer);
    logger.error({ err: sanitizeDbError(err) }, 'Error during graceful shutdown');
    process.exit(1);
  }
}

process.on('SIGINT', () => {
  void shutdown('SIGINT');
});

process.on('SIGTERM', () => {
  void shutdown('SIGTERM');
});

void start().catch(async (err) => {
  logger.fatal({ err: sanitizeDbError(err) }, 'Failed to start NexaCRM backend');
  try {
    await closePool();
  } catch {
    // Pool cleanup best-effort during failed startup.
  }
  process.exit(1);
});
