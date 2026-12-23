# Phase 4 production runbook: migrations 0004 to 0008

**Status: not approved. Nothing here has been run on Neon.** It was rehearsed on PGlite with sample data, which does not prove that Neon behaves the same.

Target: Neon project of NexaCRM, branch `production`, database `neondb`. Run commands from `backend/`. **Stop at the first unexpected result.** Do not repeat a failed step, undo anything or restore a snapshot without a new decision by the owner.

## What will change

| Migration | Changes                                                                        | Existing data                                                                                                                                            | Blocks, until it ends                                                  |
| --------- | ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `0004`    | One type and the table `refresh_sessions`                                      | None                                                                                                                                                     | Writes to `users`                                                      |
| `0005`    | A trigger on `users` that ends all sessions when a status changes              | None                                                                                                                                                     | Writes to `users`                                                      |
| `0006`    | `customers.assigned_to`, with a foreign key and an index                       | None. Customers stay unassigned                                                                                                                          | `customers`; writes to `organization_members`                          |
| `0007`    | Four columns of `deals`, and the table `deal_stage_changes`                    | The first two stages get new names. Every deal gets a probability, and closed ones a close date: the day of their last change                            | `deals`; writes to `contacts`, `organization_members`, `organizations` |
| `0008`    | Four columns of `activities`, one of `notes`. Both need a customer from now on | The type `demo` becomes `meeting`. Activities with a completion date become completed. **Fails, without changing anything, if a record has no customer** | `activities`, `notes`; writes to `deals`, `contacts`                   |

No migration deletes a row. `0007` and `0008` rewrite their tables, so the time grows with the number of rows. All five need the one before. Each runs in its own transaction and checks its own result: if anything is not as expected, nothing changes. The API gets access to the two new tables only, and never more than it needs.

## 1. Identity and recovery

In the Neon Console, by a person:

1. Open the branch named exactly `production`. Do not conclude this from a connection string: it does not contain the name of the branch.
2. Note the endpoint ID of its compute (`ep-…`, without `-pooler`), and that it is the primary, not a read replica.
3. Check that **History window** is above zero, and note how long it is.
4. Create a manual **snapshot** and note its name and time. Free plans allow one; do not delete an old one without asking.
5. Give `nexacrm_app` and `nexacrm_migrator` **different passwords**. If they have the same one, reset the password of `nexacrm_migrator`, which the API does not use, and update `DIRECT_DATABASE_URL` in the local `backend/.env`. The commands below refuse to run before that.
6. Stop the API if one is running (Render: suspend the service), so that nothing holds locks and the counts stay comparable.

Then, in PowerShell, for this window only:

```powershell
$env:ALLOW_REMOTE_DATABASE = 'true'
$env:EXPECTED_DB_ENDPOINT = 'ep-…'   # typed from the Neon Console, not copied from .env
npm run db:release -- status
```

It must print database `neondb`, role `nexacrm_migrator`, PostgreSQL 15 or later (18 was recorded before), `0000` to `0003` as applied and `0004` to `0008` as pending. It compares the endpoint, and the checksum of every applied migration with its file. It writes nothing.

## 2. Checks before

| Step | Do                                                                                     | As                            | Expect                                                             |
| ---- | -------------------------------------------------------------------------------------- | ----------------------------- | ------------------------------------------------------------------ |
| a    | `npm run db:release -- preflight`                                                      | `nexacrm_migrator`, read-only | `All … checks passed`                                              |
| b    | [`phase4-administrator-counts.sql`](phase4-administrator-counts.sql) in the SQL Editor | `neondb_owner`, read-only     | Save the result                                                    |
| c    | [`phase6-administrator-check.sql`](phase6-administrator-check.sql) in the SQL Editor   | `neondb_owner`, read-only     | `without_customer` and `deal_of_other_customer` are 0 in both rows |

In the SQL Editor, select the branch `production` and the database `neondb` first. Both files contain a read-only transaction.

**Step c is required and only an administrator can do it.** Forced RLS hides all rows from `nexacrm_migrator`, and also from the check that PostgreSQL makes when `0008` adds its foreign keys. A record with a deal of another customer would stay in the database unnoticed. If a count is not 0, do not start: the owner has to decide what happens to these records.

## 3. Apply, one at a time

```powershell
npm run db:release -- apply 0004_refresh_sessions
```

The command checks identity and history again, applies this one migration if it is the next, and lists what is applied and pending. It waits at most 10 seconds for a lock. Compare the list before going on to the next:

| Order | Name                                 | After it, `Applied` ends with | Before it                                       |
| ----- | ------------------------------------ | ----------------------------- | ----------------------------------------------- |
| 1     | `0004_refresh_sessions`              | `0004`                        | Section 2 passed                                |
| 2     | `0005_end_sessions_on_status_change` | `0005`                        |                                                 |
| 3     | `0006_customer_assignee`             | `0006`                        |                                                 |
| 4     | `0007_deals_pipeline`                | `0007`                        |                                                 |
| 5     | `0008_activities_notes`              | `0008`, nothing pending       | **Repeat step 2c. Both counts must still be 0** |

Do not use `npm run db:migrate`, which applies everything at once.

## 4. Checks after

| Step | Do                                                                                     | As                            | Expect                                                          |
| ---- | -------------------------------------------------------------------------------------- | ----------------------------- | --------------------------------------------------------------- |
| a    | `npm run db:release -- validate`                                                       | `nexacrm_migrator`, read-only | `All … checks passed`; nine rows of history                     |
| b    | [`phase4-administrator-counts.sql`](phase4-administrator-counts.sql) in the SQL Editor | `neondb_owner`, read-only     | Every line as in step 2b                                        |
| c    | `$env:LIVE_DB_STAGE = 'after-0008'; npm run test:live`                                 | `nexacrm_app`                 | All pass. Uses test rows in one transaction that is rolled back |
| d    | `npm run db:check`                                                                     | `nexacrm_app`, read-only      | No failure                                                      |

Step c tests tenant isolation, access rights, sign-in and all modules on the real database, through its connection pooler. Finish with:

```powershell
Remove-Item Env:ALLOW_REMOTE_DATABASE, Env:EXPECTED_DB_ENDPOINT, Env:LIVE_DB_STAGE
```

Then continue with the [deployment](../../docs/deployment.md#4-order). `preflight` fails from the first migration on, and `validate` until the last one: both are intended.

## 5. If something goes wrong

Write down the exact message and the output of `status`, leave everything as it is, and ask the owner.

| Situation                                | State and options                                                                                                                                                          |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Wrong database`, or another endpoint    | Nothing was changed. Find out why before anything else                                                                                                                     |
| The history is not as expected           | Nothing was changed. Someone changed a file or the database. Never edit the history                                                                                        |
| A migration fails                        | This one changed nothing; the ones before it stay. The database works with the API from before customer management. After the cause is known: apply it again, or stop here |
| `lock timeout` (55P03)                   | As above. Another session uses the table: find it (Neon Console, or `pg_stat_activity` as administrator) before trying again                                               |
| The connection breaks during a migration | Run `status`. It shows whether the migration was completed. There is nothing in between                                                                                    |
| Checks after `0008` fail                 | Do not start the API. Decide by what failed                                                                                                                                |
| All is well, but the new API fails       | Go back to the previous API. It works with the new structure if it is from before customer management                                                                      |

### Undoing a migration

These scripts are the last resort. Run them as `nexacrm_migrator`, newest first, only after a separate approval and with no newer API running. Each says at the top what it deletes and how to save it first.

| Script                   | Loses                                                                               |
| ------------------------ | ----------------------------------------------------------------------------------- |
| `phase6-revert-0008.sql` | Contact, status, priority and last change of every activity, all titles of notes    |
| `phase5-revert-0007.sql` | Contact, probability, close date and creator of every deal, the whole stage history |
| `phase4-revert-0006.sql` | All assignments of customers                                                        |
| `phase4-revert-0005.sql` | Nothing. Suspending someone then no longer ends the sessions                        |
| `phase4-revert-0004.sql` | All sessions: everyone has to sign in again. Needs the one above first              |

The history keeps listing the migration as applied. Never delete such a row; record the reversal with a new migration.

**Restoring the snapshot** returns the whole branch to that moment and **loses everything written since**, by everybody. It is right only if data was damaged and the API has not been in use since.
