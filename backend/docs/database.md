# Database

PostgreSQL: Neon in production, [PGlite](./local-database.md) for development and tests.

## Tables

| Table                                   | Holds                                             | API                                               |
| --------------------------------------- | ------------------------------------------------- | ------------------------------------------------- |
| `users`, `refresh_sessions`             | Accounts and their sessions, across organizations | [Authentication](./authentication.md)             |
| `organizations`, `organization_members` | Tenants, and who belongs to them in which role    | [Authentication](./authentication.md)             |
| `customers`, `contacts`                 | Customers and the people there                    | [Customers](./customers.md)                       |
| `deals`, `deal_stage_changes`           | Sales, and the history of their stages            | [Deals](./deals.md)                               |
| `activities`, `notes`                   | What there is to do, and what is worth knowing    | [Activities and notes](./activities-and-notes.md) |

## Tenant isolation

- Every CRM table has an `organization_id`, forced Row-Level Security, and one policy for each kind of access that the API has. A policy compares `organization_id` with the organization of the transaction, which `withTenantTransaction` sets. Without it, no row is visible.
- Foreign keys between these tables include `organization_id`, so a record cannot refer to one of another organization, even if the API had a bug.
- Queries also name the organization themselves, as a second, independent limit.

## Roles

| Role               | Used for        | Rights                                                                                       |
| ------------------ | --------------- | -------------------------------------------------------------------------------------------- |
| `nexacrm_migrator` | Migrations only | Owns the tables. RLS is forced, so it sees no rows of tenants either                         |
| `nexacrm_app`      | The API         | Only what the API needs. For example, it can add and read stage changes, but not change them |

The two need different passwords. The API must never have the credentials of `nexacrm_migrator`, and refuses to start with them in production.

## Connections

- The API uses the pooled address of Neon (PgBouncer in transaction mode). A connection may serve another request after each transaction, so user, organization and time limits are set with `set_config(…, true)`, which ends with the transaction. Never use a session setting in the API.
- TLS with a checked certificate is required for every database that is not on this computer.
- One instance opens at most `DB_POOL_MAX` (10) connections and waits at most 10 seconds for one. A statement may take 10 seconds, and a transaction may wait 15 for its next statement.
- `src/db/tenant.ts` is the only way to a transaction. It also turns errors of Drizzle back into those of PostgreSQL, because Drizzle's contain the values of the query.

## Migrations

Files in `src/db/migrations` run in order and are never edited after a release. Since `0003`, each one also checks its own result, and changes nothing if something is wrong.

| Migration      | Content                                                                                                     | Production  |
| -------------- | ----------------------------------------------------------------------------------------------------------- | ----------- |
| `0000`–`0003`  | Tables, forced RLS, sign-in functions, least privilege                                                      | Applied     |
| `0004`, `0005` | Refresh sessions, and ending them when an account is suspended                                              | Not applied |
| `0006`         | Assignee of a customer                                                                                      | Not applied |
| `0007`         | Pipeline stages, currencies, stage history                                                                  | Not applied |
| `0008`         | Status, priority and contact of activities; titles of notes; keys that tie contact and deal to the customer | Not applied |

`0007` and `0008` need PostgreSQL 15 or later. They are applied to production one at a time with `npm run db:release`, which first checks the database, the role, the version, and the checksums of what was applied before. `npm run db:migrate` applies everything at once and is not meant for production.

Production steps, the order of the checks, and the scripts that undo `0004`–`0008` are in [`db-review`](../db-review/phase4-production-runbook.md). They need a separate approval.

Before `0008` runs in production, `db-review/phase6-administrator-check.sql` has to be run by an administrator. With forced RLS, PostgreSQL does not check existing rows against a new foreign key, so an old activity or note with a deal of another customer would otherwise go unnoticed.

After a change to `src/db/schema`, run `npm run db:generate` and review the SQL. If the schema and the migrations agree, it says that there is nothing to do.
