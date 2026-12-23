import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { describe, it } from 'node:test';
import { drizzle } from 'drizzle-orm/node-postgres';
import type pg from 'pg';
import * as schema from '../../db/schema/index.js';
import { createUser, findOwnUserById, updateOwnUserProfile } from '../users/users.repository.js';

/** Real Drizzle SQL generation over a client that records statements instead of sending them. */
function createRecordingDb() {
  const statements: string[] = [];
  const client = {
    query: async (query: string | { text: string }) => {
      statements.push(typeof query === 'string' ? query : query.text);
      return { rows: [] };
    },
  } as unknown as pg.Client;
  return { db: drizzle(client, { schema }), statements };
}

describe('Users repository SQL', () => {
  const id = crypto.randomUUID();

  it('never reads password_hash back when creating, reading, or updating a user', async () => {
    const { db, statements } = createRecordingDb();
    // The recording client returns no rows, so createUser reports a missing row after its INSERT.
    await assert.rejects(
      createUser({ id, name: 'A', email: 'a@example.test', passwordHash: 'hash' }, db),
      /returned no row/,
    );
    await findOwnUserById(id, db);
    await updateOwnUserProfile(id, { name: 'B' }, db);

    const find = (prefix: string): string => {
      const statement = statements.find((text) => text.startsWith(prefix));
      assert.ok(statement, `expected a statement starting with "${prefix}"`);
      return statement;
    };
    const insertReturning = find('insert into "users"').split(' returning ')[1];
    const updateReturning = find('update "users"').split(' returning ')[1];
    for (const readColumns of [insertReturning, updateReturning, find('select "id"')]) {
      assert.ok(readColumns);
      assert.match(readColumns, /"email"/);
      assert.doesNotMatch(readColumns, /password_hash/);
    }
  });
});
