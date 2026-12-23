import assert from 'node:assert/strict';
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

  it('rejects the migration role as the runtime database user', () => {
    const DATABASE_URL = UNREACHABLE_APP_URL.replace('nexacrm_app', 'nexacrm_migrator');
    assert.equal(envSchema.safeParse({ NODE_ENV: 'test', DATABASE_URL }).success, false);
  });
});
