import type { Logger } from 'pino';
import { toLogSafeError } from '../db/errors.js';

/**
 * Logs errors that nothing has caught without their values, and ends the process, because its
 * state is unknown by then. Node itself would print them as they are, with every parameter of a
 * failed query. The host then starts a new process.
 */
export function endOnUncaughtErrors(logger: Pick<Logger, 'fatal'>): void {
  for (const event of ['uncaughtException', 'unhandledRejection'] as const) {
    process.on(event, (error: unknown) => {
      logger.fatal({ err: toLogSafeError(error), event }, 'Uncaught error; the process ends');
      process.exit(1);
    });
  }
}
