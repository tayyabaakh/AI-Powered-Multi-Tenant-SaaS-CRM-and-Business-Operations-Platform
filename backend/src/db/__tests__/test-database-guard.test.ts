import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { assertSafeTestDatabaseUrl } from '../../test-support/test-database.js';

const url = (host: string, { role = 'nexacrm_app', query = 'sslmode=verify-full' } = {}): string =>
  `postgresql://${role}:s3cret-value@${host}/neondb?${query}`;

const PRODUCTION = url('ep-prod-123-pooler.eu-west-2.aws.neon.tech');
const TEST_BRANCH = url('ep-test-456-pooler.eu-west-2.aws.neon.tech');

describe('Test database guard', () => {
  it('accepts a separate Neon branch', () => {
    assert.equal(assertSafeTestDatabaseUrl(TEST_BRANCH, [PRODUCTION]), TEST_BRANCH);
  });

  it('accepts a local database', () => {
    const local = url('localhost:5433', { query: 'sslmode=disable' });
    assert.equal(assertSafeTestDatabaseUrl(local, []), local);
  });

  const refused: Array<[string, string | undefined, Array<string | undefined>, RegExp]> = [
    ['a missing URL', undefined, [PRODUCTION], /not set/],
    ['a blank URL', '  ', [PRODUCTION], /not set/],
    ['an unparseable URL', 'not a url s3cret-value', [PRODUCTION], /not a valid URL/],
    ['the application URL itself', PRODUCTION, [PRODUCTION], /refusing/],
    [
      'the direct hostname of the pooled application endpoint',
      url('ep-prod-123.eu-west-2.aws.neon.tech'),
      [PRODUCTION],
      /refusing/,
    ],
    [
      'an alternative regional hostname of the application endpoint',
      url('EP-prod-123.c-2.eu-west-2.aws.neon.tech'),
      [PRODUCTION],
      /refusing/,
    ],
    [
      'the endpoint used only by DIRECT_DATABASE_URL',
      TEST_BRANCH,
      [PRODUCTION, url('ep-test-456.eu-west-2.aws.neon.tech', { role: 'nexacrm_migrator' })],
      /refusing/,
    ],
    [
      'a host override hidden in the query string',
      `${TEST_BRANCH}&host=ep-prod-123.eu-west-2.aws.neon.tech`,
      [PRODUCTION],
      /"host" query parameter/,
    ],
    [
      'a remote URL with nothing to compare against',
      TEST_BRANCH,
      [undefined, ''],
      /Cannot confirm/,
    ],
    [
      'the migration role',
      url('ep-test-456.eu-west-2.aws.neon.tech', { role: 'nexacrm_migrator' }),
      [PRODUCTION],
      /must use the "nexacrm_app" role/,
    ],
    [
      'a remote connection without TLS',
      url('ep-test-456.eu-west-2.aws.neon.tech', { query: 'sslmode=disable' }),
      [PRODUCTION],
      /must require TLS/,
    ],
  ];

  for (const [name, testUrl, applicationUrls, expected] of refused) {
    it(`refuses ${name} without revealing credentials or hostnames`, () => {
      assert.throws(
        () => assertSafeTestDatabaseUrl(testUrl, applicationUrls),
        (err: unknown) => {
          assert.ok(err instanceof Error);
          assert.match(err.message, expected);
          assert.doesNotMatch(err.message, /s3cret-value|neon\.tech|ep-/);
          return true;
        },
      );
    });
  }
});
