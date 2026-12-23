# Local database (PGlite)

Local development and automated tests use [PGlite](https://pglite.dev): PostgreSQL compiled to WebAssembly, running inside Node.js. It needs no Docker, no installed PostgreSQL and no Neon branch.

## Everyday use

| Task                                         | Command (from `backend/`)                             |
| -------------------------------------------- | ----------------------------------------------------- |
| Start the API with a local database          | `npm run dev`                                         |
| Run all automated tests, including RLS tests | `npm test`                                            |
| Reset local data                             | Stop `npm run dev`, then delete `backend/.local-db/`  |
| Use another database port                    | Set `LOCAL_DB_PORT` in the shell (default is `54329`) |

`npm run dev` applies every migration in `src/db/migrations` to the local database, then starts the API against it. It ignores `DATABASE_URL` and `DIRECT_DATABASE_URL` in `.env`. Stop it with Ctrl+C. Data is kept between runs in `backend/.local-db/`, which Git ignores.

The database listens on `127.0.0.1` only, but it does not check passwords. Do not put real customer data in it.

## Protection for the production database

Outside `NODE_ENV=production`, the API server, `npm run db:migrate`, `npm run db:release`, `npm run db:check` and `npm run test:live` refuse any database that is not on this computer. They stop before connecting. `NODE_ENV=production` counts only when it comes from the hosting environment or the shell; stored in `.env`, it does not lift the protection.

An approved production operation has to opt in from the shell, for that session only:

```powershell
$env:ALLOW_REMOTE_DATABASE = 'true'
npm run db:check
Remove-Item Env:ALLOW_REMOTE_DATABASE
```

The flag is ignored if it is stored in `.env`, so it cannot be left on by accident. It is a safeguard against mistakes, not an access control: anyone who has the credentials can still connect with another tool, such as `psql`.

## Differences from Neon

**Passing PGlite tests does not prove that something works on Neon.** PGlite runs real PostgreSQL code, so it is good evidence for SQL, RLS policies, grants, constraints and triggers. It cannot show how Neon behaves in the areas below.

| Area                    | PGlite (local and CI)                                                                                                         | Neon (production)                                                      |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| PostgreSQL version      | 19                                                                                                                            | 18.7                                                                   |
| Concurrency             | One shared session. An open transaction makes every other connection wait, so races, lock waits and deadlocks cannot be seen. | Separate sessions that really run in parallel                          |
| Statement timeouts      | Not enforced: a one-second query finished despite a 200 ms limit                                                              | Enforced                                                               |
| Connection pooling      | No PgBouncer. The `pg` pool works, but its connections share one session.                                                     | PgBouncer in transaction mode for `DATABASE_URL`                       |
| Session state           | Shared by all connections                                                                                                     | Separate for each session                                              |
| Login and roles         | User and password are not checked. Every connection runs as `nexacrm_app`, but could switch role.                             | Real logins. `nexacrm_app` cannot switch to a more powerful role.      |
| TLS                     | None                                                                                                                          | Required, with certificate checks                                      |
| Database name and owner | `postgres`; no `neondb_owner` role                                                                                            | `neondb`, administered by `neondb_owner`                               |
| Default privileges      | Only what the migrations create                                                                                               | Also grants `nexacrm_app` use of future sequences, outside migrations  |
| Performance             | In-process, so no network delay                                                                                               | Every database call is a network round trip, and idle compute may wake |

What this means in practice:

- Anything that depends on concurrency, such as refresh-token rotation, needs database rules that are safe by design (a single atomic `UPDATE`, unique constraints). A local test can check the logic, not the race.
- Avoid PostgreSQL 19 features in migrations, because they would pass locally and fail on Neon.
- Tenant isolation must come from RLS and transaction-local settings, never from session settings.

Before a release that changes the database, use the approved production steps in [the runbook](../db-review/phase4-production-runbook.md) to check it on Neon.
