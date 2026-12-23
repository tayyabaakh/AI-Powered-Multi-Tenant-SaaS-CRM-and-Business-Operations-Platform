# Phase 3 production runbook: migration 0003

**Completed.** Kept as a record. The `LIVE_DB_STAGE` values below no longer exist; see [the Phase 4 runbook](phase4-production-runbook.md).

Target: Neon branch `production`, database `neondb`. Run commands from `backend/`.
Stop at the first unexpected result.

## 1. Recovery point (Neon Console)

1. Settings → Postgres: check that **History window** is above zero. It limits how far back a restore can go (up to 6 hours on Free, 7 days on Launch, 30 days on Scale).
2. Backup & Restore: create a manual **snapshot** of `production`. Free plans allow one.
3. Confirm that `production` is a root branch, and note the time.

## 2. Apply

| Step               | Command                                       | Role               | Writes                            |
| ------------------ | --------------------------------------------- | ------------------ | --------------------------------- |
| a. Preflight       | Run `phase3-preflight.sql`                    | `nexacrm_migrator` | None (read-only transaction)      |
| b. Validate before | `LIVE_DB_STAGE=before-0003 npm run test:live` | `nexacrm_app`      | Rolled back                       |
| c. Migrate         | `npm run db:migrate`                          | `nexacrm_migrator` | Permissions, plus one history row |
| d. Validate after  | `LIVE_DB_STAGE=after-0003 npm run test:live`  | `nexacrm_app`      | Rolled back                       |
| e. Connectivity    | `npm run db:check`                            | `nexacrm_app`      | None                              |

In PowerShell, set the stage with `$env:LIVE_DB_STAGE = 'before-0003'`, then run the command.

Steps b to e refuse a remote database by default. For the approved operation only, first run `$env:ALLOW_REMOTE_DATABASE = 'true'` in the shell (not in `.env`). When finished, run `Remove-Item Env:ALLOW_REMOTE_DATABASE`.

Deploy the current API code before step c. Older code that still updates `subscription_plan` would fail after it.

## 3. If something goes wrong

| Situation                                          | Action                                                                                                                   |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| 0003 fails                                         | Nothing to undo: its transaction rolls back and no history row is added.                                                 |
| 0003 succeeds but the API gets "permission denied" | Run `phase3-revert-0003.sql` as `nexacrm_migrator`. No data is lost. Then add a new migration that records the reversal. |
| Data or schema is damaged                          | Last resort: Neon instant restore to the time from step 1.                                                               |

**A Neon restore overwrites every database on the branch, so everything written after the restore point is lost from it.** It also briefly interrupts connections. Neon keeps the previous state in a `production_old_<timestamp>` branch. Restore from the branch's own history, not from another branch, so that `production` stays a root branch.

## 4. Optional, separate approval: Part B

Part B of `phase3-least-privilege.sql` runs as `neondb_owner` in the Neon SQL Editor. It ends in `ROLLBACK`, so it is a dry run until that line is changed to `COMMIT`.

## 5. Administrative recovery

The API cannot reactivate a suspended or archived organization, because access to it is blocked. An administrator can do so as `neondb_owner`. Confirm that exactly one row is returned before committing:

```sql
BEGIN;
UPDATE public.organizations SET status = 'active' WHERE slug = '<slug>' RETURNING id, slug, status;
-- COMMIT; or ROLLBACK;
```
