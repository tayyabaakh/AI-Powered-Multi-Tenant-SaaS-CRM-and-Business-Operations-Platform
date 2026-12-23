# Phase 4 production runbook: migrations 0004 and 0005

**Status: not approved. Nothing here has been run on Neon.** Each step needs explicit approval.

Target: Neon branch `production`, database `neondb`. Run commands from `backend/`. Stop at the first unexpected result.

- `0004` adds one type and one empty table.
- `0005` adds a trigger on `users` that ends all sessions of a user whose status changes.

Neither changes existing rows, or gives `nexacrm_app` access to existing tables. Both briefly block writes to `users`. `db:migrate` applies them together in one transaction: either both succeed or nothing changes.

## 1. Before

1. Neon Console: confirm the branch, that **History window** is above zero, and create a manual snapshot.
2. Run `phase4-preflight.sql` as `nexacrm_migrator` (read-only). Compare each result with its comment.

## 2. Apply

In PowerShell, for this session only:

```powershell
$env:ALLOW_REMOTE_DATABASE = 'true'
npm run db:migrate
$env:LIVE_DB_STAGE = 'after-0005'
npm run test:live
npm run db:check
Remove-Item Env:ALLOW_REMOTE_DATABASE, Env:LIVE_DB_STAGE
```

| Command      | Role               | Writes                                                   |
| ------------ | ------------------ | -------------------------------------------------------- |
| `db:migrate` | `nexacrm_migrator` | Type, table, trigger, policies, grants, two history rows |
| `test:live`  | `nexacrm_app`      | Test rows in one transaction that is always rolled back  |
| `db:check`   | `nexacrm_app`      | None                                                     |

Then run query 2 of the preflight again: expect six rows, the latest with `created_at` equal to `when` for `0005_end_sessions_on_status_change` in `src/db/migrations/meta/_journal.json`.

Apply both **before** starting an API with this code: signing in needs the new table. Older API code keeps working after it.

## 3. If something goes wrong

| Situation                | Action                                                                                                                                                     |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A migration fails        | Nothing to undo: the transaction rolls back and no history row is added.                                                                                   |
| Both succeed, API fails  | Return to the previous API version. The new table and trigger do not affect it.                                                                            |
| Changing a status fails  | Run `phase4-revert-0005.sql` as `nexacrm_migrator`. Suspensions then no longer end sessions. Then add a migration that records the reversal.               |
| The table itself must go | Run `phase4-revert-0005.sql`, then `phase4-revert-0004.sql` as `nexacrm_migrator`. This ends all sessions. Then add a migration that records the reversal. |
