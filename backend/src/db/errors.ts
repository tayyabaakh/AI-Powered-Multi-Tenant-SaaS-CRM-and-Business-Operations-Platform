import pg from 'pg';
import { describeErrorSafely } from './config.js';

export function getPostgresErrorCode(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') {
    return undefined;
  }

  const direct = (error as { code?: unknown }).code;
  if (typeof direct === 'string') {
    return direct;
  }

  const cause = (error as { cause?: unknown }).cause;
  if (cause && typeof cause === 'object') {
    const causeCode = (cause as { code?: unknown }).code;
    if (typeof causeCode === 'string') {
      return causeCode;
    }
  }

  return undefined;
}

export function isUniqueViolation(error: unknown): boolean {
  return getPostgresErrorCode(error) === '23505';
}

/** True when a write broke the named foreign key, or a delete was restricted by it. */
export function isForeignKeyViolation(error: unknown, constraint: string): boolean {
  // PostgreSQL 18 introduced a code of its own (23001) for ON DELETE RESTRICT.
  if (!['23503', '23001'].includes(getPostgresErrorCode(error) ?? '')) {
    return false;
  }
  const { cause } = error as { cause?: unknown };
  return [error, cause].some(
    (item) => (item as { constraint?: unknown } | undefined)?.constraint === constraint,
  );
}

export interface LogSafeError {
  name: string;
  message: string;
  code?: string;
  table?: string;
  column?: string;
  constraint?: string;
  stack?: string;
}

/**
 * Reduces an error to fields that are safe to log.
 *
 * PostgreSQL error messages, details, and parameters can contain row values (for example the
 * email in a unique violation), so only identifiers that locate the problem are kept.
 */
export function toLogSafeError(error: unknown): LogSafeError {
  if (!(error instanceof Error)) {
    return { name: 'UnknownError', message: 'A non-Error value was thrown' };
  }

  // Drizzle versions differ in whether they wrap driver errors, so check the cause as well.
  const databaseError = [error, error.cause].find((item) => item instanceof pg.DatabaseError);
  const frames = error.stack?.split('\n').filter((line) => /^\s+at /.test(line));
  const stack = frames?.length ? { stack: frames.join('\n') } : {};

  if (databaseError) {
    const { code, table, column, constraint } = databaseError;
    return {
      name: 'DatabaseError',
      message: 'PostgreSQL rejected the operation',
      ...(code ? { code } : {}),
      ...(table ? { table } : {}),
      ...(column ? { column } : {}),
      ...(constraint ? { constraint } : {}),
      ...stack,
    };
  }

  const code = getPostgresErrorCode(error);
  return {
    ...describeErrorSafely(error),
    ...(code ? { code } : {}),
    ...stack,
  };
}
