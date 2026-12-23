import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parse } from 'dotenv';
import { validateDatabaseUrl } from '../db/config.js';
import { applyOfflineTestEnv } from './offline-env.js';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
// node-postgres lets query parameters such as `host` override the URL host, which would
// defeat the comparison below, so only parameters that cannot redirect are accepted.
const ALLOWED_TEST_URL_PARAMS = new Set(['sslmode', 'channel_binding']);

function parseUrl(rawUrl: string, label: string): URL {
  try {
    return new URL(rawUrl.trim());
  } catch {
    // Never include the value: it contains credentials.
    throw new Error(`${label} is not a valid URL`);
  }
}

/**
 * Identifies the physical database endpoint. Neon's pooled, direct, and regional hostnames
 * for one endpoint share the same `ep-...` ID, so all of them map to a single key.
 */
function endpointKey(url: URL): string {
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (LOCAL_HOSTS.has(host)) {
    return `local:${url.port || '5432'}${url.pathname}`;
  }
  if (host.endsWith('.neon.tech')) {
    return `neon:${(host.split('.')[0] ?? host).replace(/-pooler$/, '')}`;
  }
  return `host:${host}`;
}

/**
 * Returns `testUrl` only when it is provably a different endpoint from every configured
 * application database. Fails closed, and never puts URLs or hostnames in error messages.
 */
export function assertSafeTestDatabaseUrl(
  testUrl: string | undefined,
  applicationUrls: ReadonlyArray<string | undefined>,
): string {
  if (!testUrl?.trim()) {
    throw new Error('TEST_DATABASE_URL is not set; database tests never fall back to DATABASE_URL');
  }

  const url = parseUrl(testUrl, 'TEST_DATABASE_URL');
  for (const param of url.searchParams.keys()) {
    if (!ALLOWED_TEST_URL_PARAMS.has(param)) {
      throw new Error(`TEST_DATABASE_URL must not contain the "${param}" query parameter`);
    }
  }

  const validation = validateDatabaseUrl(testUrl, {
    label: 'DATABASE_URL',
    expectedRole: 'nexacrm_app',
  });
  if (!validation.ok) {
    throw new Error(
      validation.errors
        .map((message) => message.replace('DATABASE_URL', 'TEST_DATABASE_URL'))
        .join('; '),
    );
  }

  const known = applicationUrls.filter((value): value is string => Boolean(value?.trim()));
  if (known.length === 0 && !validation.target?.isLocal) {
    throw new Error(
      'Cannot confirm TEST_DATABASE_URL is separate: no application DATABASE_URL is available to compare',
    );
  }

  const testKey = endpointKey(url);
  for (const value of known) {
    const applicationUrl = parseUrl(value, 'The application database URL');
    if (applicationUrl.searchParams.has('host')) {
      throw new Error('Cannot compare an application database URL that overrides its host');
    }
    if (endpointKey(applicationUrl) === testKey) {
      throw new Error(
        'TEST_DATABASE_URL points to the application database; refusing to run tests',
      );
    }
  }

  return testUrl.trim();
}

function readEnvFile(relativePath: string): Record<string, string> {
  const filePath = fileURLToPath(new URL(relativePath, import.meta.url));
  return fs.existsSync(filePath) ? parse(fs.readFileSync(filePath)) : {};
}

let prepared = false;

/**
 * Points this process at the isolated test database, or throws before any connection opens.
 * Values from `backend/.env` are used only for comparison and are never applied.
 */
export function useTestDatabaseEnv(): void {
  if (prepared) {
    return;
  }

  const testEnv = readEnvFile('../../.env.test');
  const applicationEnv = readEnvFile('../../.env');
  const databaseUrl = assertSafeTestDatabaseUrl(
    // The shell wins, so a suite started against the local database cannot be redirected.
    process.env['TEST_DATABASE_URL'] ?? testEnv['TEST_DATABASE_URL'],
    [
      applicationEnv['DATABASE_URL'],
      applicationEnv['DIRECT_DATABASE_URL'],
      process.env['DATABASE_URL'],
      process.env['DIRECT_DATABASE_URL'],
    ],
  );

  applyOfflineTestEnv({ DATABASE_URL: databaseUrl });
  prepared = true;
}
