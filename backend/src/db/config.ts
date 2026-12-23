import fs from 'node:fs';
import path from 'node:path';
import { parse } from 'dotenv';

// drizzle.config.ts loads this file as CommonJS, which cannot resolve relative `.js` imports.

/**
 * Server-side limit applied transaction-locally by the helpers in `tenant.ts`. It is not set
 * on the pool because node-postgres sends that as a startup parameter, which PgBouncer
 * transaction pooling (Neon's `-pooler` endpoint) does not support.
 */
export const STATEMENT_TIMEOUT_MS = 10_000;

/** Ends a transaction, and its locks, if the API stops talking in the middle of it. */
export const IDLE_TRANSACTION_TIMEOUT_MS = 15_000;

/**
 * Client-side backstop for queries outside those helpers and for unresponsive connections.
 * Longer than the server limit so that PostgreSQL normally cancels the statement first.
 */
export const QUERY_TIMEOUT_MS = 15_000;

export type DatabaseRole = 'nexacrm_app' | 'nexacrm_migrator';

export interface SafeDatabaseTarget {
  protocol: string;
  username: string;
  database: string;
  isPooled: boolean;
  sslMode: string | null;
  isLocal: boolean;
}

export interface DatabaseUrlValidationOptions {
  label: 'DATABASE_URL' | 'DIRECT_DATABASE_URL';
  expectedRole: DatabaseRole;
  requireDirect?: boolean;
}

export interface DatabaseUrlValidationResult {
  ok: boolean;
  errors: string[];
  warnings: string[];
  target?: SafeDatabaseTarget;
}

const ALLOWED_SSL_MODES = new Set(['require', 'verify-ca', 'verify-full']);
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);
const FORBIDDEN_ROLES = new Set(['neondb_owner', 'postgres']);

/**
 * Strips any PostgreSQL URI credentials from an error message before logging.
 */
export function redactConnectionStrings(message: string): string {
  return message.replace(/postgres(?:ql)?:\/\/[^\s'"]+/gi, 'postgresql://[REDACTED]');
}

/**
 * The name and message of an error, without values. Drizzle puts the SQL and all parameters of a
 * failed query, such as emails and password hashes, into its message, so only the cause is kept.
 */
export function describeErrorSafely(error: Error): { name: string; message: string } {
  if (!('query' in error && 'params' in error)) {
    return { name: error.name, message: redactConnectionStrings(error.message) };
  }
  const { cause } = error;
  // The messages of PostgreSQL itself, which have a severity, can contain values as well.
  const reason = cause instanceof Error && !('severity' in cause) ? `: ${cause.message}` : '';
  return {
    name: 'DrizzleQueryError',
    message: redactConnectionStrings(`A database query failed${reason}`),
  };
}

/**
 * Extracts only safe, non-secret metadata from a PostgreSQL error.
 */
export function sanitizeDbError(error: unknown): {
  name: string;
  code?: string;
  message: string;
} {
  if (error instanceof Error) {
    const code =
      'code' in error && typeof (error as { code?: unknown }).code === 'string'
        ? (error as { code: string }).code
        : undefined;

    return { ...describeErrorSafely(error), ...(code ? { code } : {}) };
  }

  return {
    name: 'UnknownDatabaseError',
    message: 'An unexpected database error occurred',
  };
}

/**
 * Parses safe connection metadata without exposing credentials or hostnames.
 */
export function parseSafeDbTarget(rawUrl: string): SafeDatabaseTarget | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'postgresql:' && parsed.protocol !== 'postgres:') {
    return null;
  }

  const database = parsed.pathname.replace(/^\//, '');
  if (!parsed.hostname || !database) {
    return null;
  }

  return {
    protocol: parsed.protocol,
    username: decodeURIComponent(parsed.username),
    database: decodeURIComponent(database),
    isPooled: parsed.hostname.includes('-pooler'),
    sslMode: parsed.searchParams.get('sslmode'),
    // node-postgres lets a `host` query parameter replace the URL's own host.
    isLocal: LOCAL_HOSTS.has(parsed.hostname.toLowerCase()) && !parsed.searchParams.has('host'),
  };
}

/**
 * Validates a PostgreSQL connection URL against NexaCRM role, pooling, and SSL rules.
 * Never includes raw connection strings, hostnames, or passwords in errors/warnings.
 */
export function validateDatabaseUrl(
  rawUrl: string | undefined,
  options: DatabaseUrlValidationOptions,
): DatabaseUrlValidationResult {
  const { label, expectedRole, requireDirect = false } = options;
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!rawUrl || rawUrl.trim().length === 0) {
    return {
      ok: false,
      errors: [`${label} is required`],
      warnings,
    };
  }

  const target = parseSafeDbTarget(rawUrl.trim());
  if (!target) {
    return {
      ok: false,
      errors: [`${label} must be a valid postgresql:// URL with a hostname and database name`],
      warnings,
    };
  }

  if (!target.username) {
    errors.push(`${label} must specify a database user`);
  } else if (FORBIDDEN_ROLES.has(target.username.toLowerCase())) {
    errors.push(
      `${label} must not use privileged owner role "${target.username}"; use "${expectedRole}"`,
    );
  } else if (target.username !== expectedRole) {
    errors.push(`${label} must use the "${expectedRole}" role (found "${target.username}")`);
  }

  if (!target.isLocal) {
    if (!target.sslMode || !ALLOWED_SSL_MODES.has(target.sslMode.toLowerCase())) {
      errors.push(
        `${label} must require TLS on remote hosts (use sslmode=verify-full or sslmode=require)`,
      );
    } else if (target.sslMode.toLowerCase() === 'require') {
      warnings.push(
        `${label} uses sslmode=require; sslmode=verify-full is recommended for pg v9+ compatibility`,
      );
    }
  }

  if (requireDirect && target.isPooled) {
    errors.push(
      `${label} must use Neon's direct unpooled endpoint (hostname must not include "-pooler")`,
    );
  } else if (label === 'DIRECT_DATABASE_URL' && target.isPooled) {
    warnings.push(
      `${label} currently points to a pooled endpoint ("-pooler"); switch it to the direct unpooled endpoint before running migrations`,
    );
  }

  if (label === 'DATABASE_URL' && !target.isLocal && !target.isPooled) {
    warnings.push(`${label} does not appear to use Neon's pooled endpoint ("-pooler")`);
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    target,
  };
}

/** One stolen runtime URL would then also open the role that owns the tables. */
export function usesSamePassword(firstUrl: string, secondUrl: string): boolean {
  const { password } = new URL(firstUrl);
  return password !== '' && password === new URL(secondUrl).password;
}

/**
 * Returns the SSL configuration for node-postgres connections.
 * Always verifies TLS certificates for remote Neon hosts.
 */
export function buildPoolSslConfig(connectionString: string): { rejectUnauthorized: true } | false {
  const target = parseSafeDbTarget(connectionString);
  if (target?.isLocal && target.sslMode === 'disable') {
    return false;
  }

  return { rejectUnauthorized: true };
}

/**
 * Normalizes sslmode=require to verify-full for node-postgres so TLS certificate
 * verification stays strict without triggering pg-connection-string's v9 warning.
 */
export function normalizePoolConnectionString(connectionString: string): string {
  const parsed = new URL(connectionString);
  const sslMode = parsed.searchParams.get('sslmode')?.toLowerCase();

  if (sslMode === 'require') {
    parsed.searchParams.set('sslmode', 'verify-full');
  }

  return parsed.toString();
}

export const REMOTE_DATABASE_FLAG = 'ALLOW_REMOTE_DATABASE';

function isStoredInEnvFile(name: string, directory: string): boolean {
  const envPath = path.join(directory, '.env');
  return fs.existsSync(envPath) && name in parse(fs.readFileSync(envPath));
}

/**
 * True only when the flag was set in the shell for this command. A flag stored in `.env` does
 * not count, because it would silently apply to every later command.
 */
export function isRemoteDatabaseAllowed(directory = process.cwd()): boolean {
  return (
    process.env[REMOTE_DATABASE_FLAG] === 'true' &&
    !isStoredInEnvFile(REMOTE_DATABASE_FLAG, directory)
  );
}

/**
 * True when the API runs in production, which must reach a remote database. NODE_ENV has to
 * come from the hosting environment or the shell: stored in a developer's `.env`, it would
 * silently switch off the protection for every local run.
 */
export function isProductionRuntime(
  nodeEnv: string | undefined,
  directory = process.cwd(),
): boolean {
  return nodeEnv === 'production' && !isStoredInEnvFile('NODE_ENV', directory);
}

/**
 * Returns why a database URL must not be used, or null when it may be. Everything except a
 * loopback address is remote. Never includes the URL or its hostname in the message.
 */
export function remoteDatabaseRefusal(url: string | undefined, label: string): string | null {
  if (!url || parseSafeDbTarget(url.trim())?.isLocal || isRemoteDatabaseAllowed()) {
    return null;
  }
  return `${label} points to a remote database. Use "npm run dev" for local development, or set ${REMOTE_DATABASE_FLAG}=true in the shell (not in .env) for this command only`;
}

export function assertDatabaseAccessAllowed(url: string | undefined, label: string): void {
  const refusal = remoteDatabaseRefusal(url, label);
  if (refusal) {
    throw new Error(refusal);
  }
}
