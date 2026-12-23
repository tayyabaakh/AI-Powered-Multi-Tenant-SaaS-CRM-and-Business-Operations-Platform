# Troubleshooting

Every error of the API has a request ID. Search the log for it first; the log has the `errorCode` and, for 500, the cause.

## Development

| Problem                                                     | Cause and solution                                                                                                                             |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Signing in works, but a reload signs out                    | The app is open at `127.0.0.1`. Use `http://localhost:5173`                                                                                    |
| `npm run dev` says that a port is in use                    | Another one is still running. Stop it, or set `LOCAL_DB_PORT` or `PORT`                                                                        |
| "Refusing" a remote database                                | Intended: outside an approved operation, commands use only databases on this computer. See [Local database](../backend/docs/local-database.md) |
| Tests run out of memory                                     | `npx tsx --test-concurrency=3 --experimental-test-module-mocks --test "src/**/__tests__/*.test.ts"` runs three files at a time                 |
| `npm run build` in `frontend/` stops at `VITE_API_BASE_URL` | Set it for the build. For a local one: `$env:VITE_API_BASE_URL = 'http://localhost:4000/api/v1'`                                               |
| Signing in answers 429                                      | More than 20 attempts in 15 minutes. Restart the API                                                                                           |

## Production

| Problem                                                                         | Cause and solution                                                                                                                                   |
| ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| The API does not start: "Invalid environment configuration"                     | The message names the setting. See [Environment variables](./environment-variables.md)                                                               |
| The API does not start: "`DIRECT_DATABASE_URL` must not be set"                 | Remove it from Render. The API must not have the rights to change the database structure                                                             |
| The API does not start, with a database error                                   | Wrong password or address in `DATABASE_URL`, or Neon cannot be reached. The old version keeps running                                                |
| `/health` is fine, `/health/ready` answers 503                                  | The API runs, but cannot reach the database. Look at Neon first; restarting the API does not help                                                    |
| Every request fails in the browser with a CORS error, or 403 `UNTRUSTED_ORIGIN` | `CORS_ORIGIN` is not exactly the address in the browser: `https`, no path, no slash at the end                                                       |
| Signing in works, but every reload signs out                                    | Frontend and API are on different sites, so the browser does not send the cookie. See [Choose the addresses](./deployment.md#1-choose-the-addresses) |
| Many users get 429 at the same time                                             | `TRUST_PROXY_HOPS` is too low, so all of them share one address. [Measure it](./deployment.md#number-of-proxies)                                     |
| Signing in answers 500 after a deployment                                       | Migrations are missing. `npm run db:release -- status` lists them; [approval](../backend/db-review/phase4-production-runbook.md) is needed           |
| 400 `AMBIGUOUS_SESSION_COOKIE`                                                  | The browser sent several session cookies. The user has to clear the cookies of the site                                                              |
| A page of the app answers 404 after a reload                                    | The rules in `frontend/vercel.json` are not used. Check the root directory in Vercel                                                                 |
| The build on Vercel does not find `backend/src/common`                          | Turn on "Include source files outside of the Root Directory"                                                                                         |
| The first request after a pause is slow                                         | Neon, and Render on a free plan, pause when nobody uses them                                                                                         |
| Someone forgot the password                                                     | There is no reset yet. See [Known limitations](./security.md#known-limitations)                                                                      |

To suspend a user, change `users.status` as an administrator in the Neon SQL Editor. All sessions end by themselves.
