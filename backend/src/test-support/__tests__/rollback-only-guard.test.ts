import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { RollbackOnlyGuard } from '../rollback-only-db.js';

function openGuard(): RollbackOnlyGuard {
  const guard = new RollbackOnlyGuard();
  guard.check('begin');
  return guard;
}

describe('Rollback-only guard for live validation', () => {
  it('allows ordinary statements and savepoints inside the single transaction', () => {
    const guard = openGuard();
    for (const text of [
      'insert into "users" ("name") values ($1)',
      'savepoint sp1',
      'rollback to savepoint sp1',
      'release savepoint sp1',
      'rollback',
    ]) {
      guard.check(text);
    }
  });

  it('refuses everything that could make a write permanent', () => {
    for (const text of [
      'commit',
      'COMMIT;',
      '  end',
      'abort',
      'begin',
      'start transaction',
      "prepare transaction 'x'",
      'rollback and chain',
      'select 1; commit',
    ]) {
      assert.throws(() => openGuard().check(text), /not allowed/, text);
    }
  });

  it('refuses statements before BEGIN and after ROLLBACK, where they would autocommit', () => {
    assert.throws(() => new RollbackOnlyGuard().check('insert into users'), /while idle/);
    const guard = openGuard();
    guard.check('rollback');
    assert.throws(() => guard.check('insert into users'), /while closed/);
    assert.throws(() => guard.check('begin'), /while closed/);
  });
});
