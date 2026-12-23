/**
 * Server-side limit applied transaction-locally by the helpers in `tenant.ts`. It is not set
 * on the pool because node-postgres sends that as a startup parameter, which PgBouncer
 * transaction pooling (Neon's `-pooler` endpoint) does not support.
 */
export const STATEMENT_TIMEOUT_MS = 10_000;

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

    return {
      name: error.name,
      ...(code ? { code } : {}),
      message: redactConnectionStrings(error.message),
    };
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
    isLocal: LOCAL_HOSTS.has(parsed.hostname.toLowerCase()),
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
