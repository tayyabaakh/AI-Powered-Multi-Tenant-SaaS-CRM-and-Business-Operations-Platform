import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import { before, describe, it } from 'node:test';
import type { envSchema as EnvSchema } from '../../config/env.js';
import { applyOfflineTestEnv, UNREACHABLE_APP_URL } from '../../test-support/offline-env.js';

describe('Environment validation', () => {
  let envSchema: typeof EnvSchema;
  before(async () => {
    applyOfflineTestEnv();
    ({ envSchema } = await import('../../config/env.js'));
  });

  const secretErrors = (secret: string | undefined, nodeEnv = 'production'): string[] => {
    const result = envSchema.safeParse({
      NODE_ENV: nodeEnv,
      DATABASE_URL: UNREACHABLE_APP_URL,
      JWT_ACCESS_SECRET: secret,
    });
    return result.success ? [] : (result.error.flatten().fieldErrors.JWT_ACCESS_SECRET ?? []);
  };

  const weakSecrets: Array<[string, string | undefined]> = [
    ['no secret', undefined],
    ['a short secret', 'aB3$xY9!'],
    ['the .env.example placeholder', 'CHANGE_ME_GENERATE_AT_LEAST_32_RANDOM_CHARACTERS'],
    ['a lowercase variation', 'please-change-me-before-you-deploy-this-app'],
    ['a "your secret" value', 'your-super-secret-jwt-key-goes-right-here'],
    ['a default value', 'nexacrm-default-jwt-signing-key-0123456789'],
    ['the secret used by the tests', 'automated-test-only-signing-secret-with-enough-length'],
    ['a repeated character', 'a'.repeat(64)],
  ];
  for (const [name, secret] of weakSecrets) {
    it(`rejects ${name} in production`, () => {
      const errors = secretErrors(secret);
      assert.equal(errors.length, 1);
      if (secret) assert.ok(!errors[0]?.includes(secret), 'must not print the secret');
    });
  }

  it('accepts randomly generated secrets in production', () => {
    for (const encoding of ['base64url', 'hex'] as const) {
      assert.deepEqual(secretErrors(crypto.randomBytes(48).toString(encoding)), []);
    }
  });

  it('neither requires nor exposes migration credentials', () => {
    const base = { NODE_ENV: 'test', DATABASE_URL: UNREACHABLE_APP_URL };
    assert.equal(envSchema.safeParse(base).success, true);
    const parsed = envSchema.parse({ ...base, DIRECT_DATABASE_URL: 'postgresql://secret' });
    assert.equal('DIRECT_DATABASE_URL' in parsed, false);
  });

  it('accepts only exact, secure origins for credentialed requests', () => {
    const isAccepted = (CORS_ORIGIN: string) =>
      envSchema.safeParse({ NODE_ENV: 'test', DATABASE_URL: UNREACHABLE_APP_URL, CORS_ORIGIN })
        .success;
    assert.ok(isAccepted('http://localhost:5173'));
    assert.ok(isAccepted('https://app.example.com, https://admin.example.com'));
    for (const origin of [
      '*',
      'null',
      'https://app.example.com/',
      'https://app.example.com/login',
      'https://*.example.com',
      'http://app.example.com',
      'https://app.example.com,',
      'app.example.com',
    ]) {
      assert.equal(isAccepted(origin), false, origin);
    }
  });

  describe('CORS_ORIGIN', () => {
    const parse = (NODE_ENV: string | undefined, CORS_ORIGIN?: string) =>
      envSchema.safeParse({
        NODE_ENV,
        DATABASE_URL: UNREACHABLE_APP_URL,
        JWT_ACCESS_SECRET: crypto.randomBytes(48).toString('hex'),
        TRUST_PROXY_HOPS: '1',
        CORS_ORIGIN,
      });

    it('must be set to a real site in production', () => {
      assert.equal(
        parse('production', 'https://app.example.com, https://admin.example.com').success,
        true,
      );
      for (const origin of [
        undefined,
        '',
        ' ',
        '*',
        'http://localhost:5173',
        'https://localhost',
        'http://127.0.0.1:5173',
        'http://[::1]:5173',
        'http://app.example.com',
        'https://app.example.com/',
        'https://app.example.com,http://localhost:5173',
      ]) {
        const result = parse('production', origin);
        assert.equal(result.success, false, String(origin));
        assert.deepEqual(Object.keys(result.error?.flatten().fieldErrors ?? {}), ['CORS_ORIGIN']);
      }
    });

    it('defaults to the local frontend everywhere else', () => {
      for (const nodeEnv of [undefined, 'development', 'test']) {
        assert.equal(parse(nodeEnv).data?.CORS_ORIGIN, 'http://localhost:5173');
      }
    });

    it('stops the API from starting when it is missing in production', () => {
      const envFile = new URL('../../config/env.ts', import.meta.url).href;
      const start = (CORS_ORIGIN?: string) => {
        const env: NodeJS.ProcessEnv = {
          ...process.env,
          NODE_ENV: 'production',
          TRUST_PROXY_HOPS: '1',
          DATABASE_URL: UNREACHABLE_APP_URL,
          JWT_ACCESS_SECRET: crypto.randomBytes(48).toString('hex'),
        };
        delete env['CORS_ORIGIN'];
        if (CORS_ORIGIN) env['CORS_ORIGIN'] = CORS_ORIGIN;
        return spawnSync(
          process.execPath,
          ['--import', 'tsx', '--input-type=module', '-e', `await import('${envFile}')`],
          { env, encoding: 'utf8', timeout: 30_000 },
        );
      };
      const refused = start();
      assert.equal(refused.status, 1, refused.stderr);
      assert.match(refused.stderr, /CORS_ORIGIN is required in production/);
      const accepted = start('https://app.example.com');
      assert.equal(accepted.status, 0, accepted.stderr);
    });
  });

  it('needs the number of proxies in production, where a wrong one is hard to notice', () => {
    const parse = (NODE_ENV: string, TRUST_PROXY_HOPS?: string) =>
      envSchema.safeParse({
        NODE_ENV,
        DATABASE_URL: UNREACHABLE_APP_URL,
        JWT_ACCESS_SECRET: crypto.randomBytes(48).toString('hex'),
        CORS_ORIGIN: 'https://app.example.com',
        TRUST_PROXY_HOPS,
      });
    const missing = parse('production');
    assert.deepEqual(Object.keys(missing.error?.flatten().fieldErrors ?? {}), ['TRUST_PROXY_HOPS']);
    assert.equal(parse('production', '0').data?.TRUST_PROXY_HOPS, 0);
    assert.equal(parse('production', '3').data?.TRUST_PROXY_HOPS, 3);
    assert.equal(parse('production', 'true').success, false);
    assert.equal(parse('development').data?.TRUST_PROXY_HOPS, 0);
  });

  it('always uses a secure, prefixed refresh cookie in production', async () => {
    const { getRefreshCookieSettings } = await import('../auth/refresh-cookie.js');
    assert.deepEqual(getRefreshCookieSettings(true), {
      name: '__Host-nexacrm_refresh',
      options: { httpOnly: true, secure: true, sameSite: 'strict', path: '/' },
    });
  });

  it('rejects the migration role as the runtime database user', () => {
    const DATABASE_URL = UNREACHABLE_APP_URL.replace('nexacrm_app', 'nexacrm_migrator');
    assert.equal(envSchema.safeParse({ NODE_ENV: 'test', DATABASE_URL }).success, false);
  });
});
