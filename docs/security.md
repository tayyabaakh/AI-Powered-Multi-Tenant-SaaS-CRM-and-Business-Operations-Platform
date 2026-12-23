# Security

How NexaCRM protects accounts and tenants, and what it does not do yet. Details are in [Authentication](../backend/docs/authentication.md) and [Database](../backend/docs/database.md).

## Accounts and sessions

- Passwords have at least 12 characters of four kinds and are stored as Argon2id hashes. The API can check a hash only through one database function; it cannot read the column.
- A failed sign-in gives the same answer and takes about the same time, whether the account exists, is suspended or the password is wrong. Registration does say that an address is taken.
- Access tokens last 15 minutes and live in memory. The refresh token is a random value in a `__Host-`, `HttpOnly`, `Secure`, `SameSite=Strict` cookie. The database holds only its hash. Every use replaces it, and a second use ends the session.
- Every request checks the account, session, membership and role in the database. Suspending someone therefore works at their next request, and a database trigger ends all of their sessions.
- A new email address needs the current password.

## Tenants

Three independent layers have to fail before one organization sees another:

1. **API.** The organization comes from the signed token and is checked against the membership. A request that names one itself is refused. Every query filters by organization.
2. **Row-Level Security.** It is enabled and forced on every table, so it applies to the owner of the tables too. The organization is set for one transaction only, which is what makes it safe with the connection pooler of Neon. Without it no row is visible.
3. **Foreign keys.** They include the organization, so a record cannot point to another tenant.

The API uses the role `nexacrm_app`. It cannot create objects, bypass RLS, read password hashes, change `users.status`, or change the stage history. Records of another organization are answered with 404, like ones that do not exist.

## Requests

- Input is validated against strict schemas and queries are parameterized. Bodies are limited to 1 MB.
- `CORS_ORIGIN` lists exact addresses. `refresh` and `logout`, which use the cookie, also need the right `Origin` and a custom header.
- Rate limits apply per address: 600 requests a minute, and 20 sign-ins or registrations in 15 minutes.
- API answers are never cached. Errors have a code and a request ID; no SQL, stack trace or internal message leaves the server.
- The production frontend has a Content Security Policy that allows only its own files, and connections only to itself and the API. It cannot be shown in a frame.

## Logs

One line of JSON per request: ID, method, path, status, duration, error code, browser and client address. **Not** logged: query strings, bodies, tokens, cookies, `Referer`, email addresses, SQL and its values. Client addresses are personal data in many countries, so do not keep logs longer than needed.

## Dependencies

CI fails for a known vulnerability of high severity in what the applications run with. To check everything, run `npm audit` in `backend/` and `frontend/`. Review each upgrade and run all tests; do not use `npm audit fix --force`.

`backend/package.json` overrides the version of `esbuild` inside `@esbuild-kit/core-utils`, an abandoned package that Drizzle Kit still uses for development. Remove the override when Drizzle Kit no longer needs that package.

## Known limitations

| Limitation                                                                             | Consequence                                                                                            |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| No password reset and no email verification                                            | Someone who forgets the password needs an administrator. An address may belong to somebody else        |
| Registration is open                                                                   | Anyone with the address can create an account and an organization                                      |
| No invitations or member management                                                    | An organization has only its founder. Roles other than owner are tested but cannot be given out        |
| Rate limits are per address and in the memory of one instance                          | They restart with the API. An attack on one account from many addresses is not slowed down             |
| No second factor, and no audit log apart from the stage history                        | A stolen password is enough; changes cannot be traced to a person                                      |
| Sessions of people who never return are not deleted                                    | Rows with an unusable hash remain                                                                      |
| `nexacrm_app` has no limits of its own on memory or number of queries                  | A bug in the API could slow down everyone. Statements end after 10 seconds, idle transactions after 15 |
| Whoever has the credentials of `nexacrm_app` can name any organization to the database | RLS protects against mistakes in the API, not against a stolen `DATABASE_URL`                          |

## If a secret leaks

1. **`JWT_ACCESS_SECRET`:** replace it on Render and deploy. All access tokens end at once.
2. **`DATABASE_URL`:** reset the password of `nexacrm_app` in Neon, then update Render.
3. **`DIRECT_DATABASE_URL`:** reset the password of `nexacrm_migrator`. The API is not affected.
4. Then look for unusual activity in the logs of Render and Neon. Removing a secret from Git does not make it secret again.

The two database roles must have different passwords. `npm run db:check` and `npm run db:release` refuse to continue if they do not.
