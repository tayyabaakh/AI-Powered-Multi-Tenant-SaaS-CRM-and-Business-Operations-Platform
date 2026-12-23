# Environment variables

Real values belong in the settings of the host, or in a local `.env` file, which Git ignores. Never put them in the repository, an issue or a chat. The files `.env.example` contain placeholders only.

## API in production (Render)

The API does not start if a required value is missing or any value is invalid. It names the setting, never its value.

| Name                | Required | Value                                                                                                                    |
| ------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------ |
| `NODE_ENV`          | Yes      | `production`. Turns on the secure cookie and the strict checks in this table                                             |
| `DATABASE_URL`      | Yes      | **Secret.** Pooled Neon address (`-pooler`), role `nexacrm_app`, database `neondb`, `sslmode=verify-full`                |
| `JWT_ACCESS_SECRET` | Yes      | **Secret.** At least 32 random characters, used nowhere else. Example values are refused                                 |
| `CORS_ORIGIN`       | Yes      | Exact address of the frontend, such as `https://app.example.com`. Several are separated by commas. No path, no localhost |
| `TRUST_PROXY_HOPS`  | Yes      | Number of proxies in front of the API. See [how to measure it](./deployment.md#number-of-proxies)                        |
| `PORT`              | No       | Set by Render                                                                                                            |
| `LOG_LEVEL`         | No       | Default `info`                                                                                                           |

**Never set `DIRECT_DATABASE_URL` for the API.** It belongs to the role that can change the structure of the database. The API refuses to start with it in production.

To create `JWT_ACCESS_SECRET`: `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`. Replacing it later ends the access tokens in use; the frontend renews them by itself, so nobody has to sign in again.

### Optional limits

The defaults suit one API instance.

| Name                                                       | Default                         | Meaning                                                      |
| ---------------------------------------------------------- | ------------------------------- | ------------------------------------------------------------ |
| `API_RATE_LIMIT_MAX`                                       | 600                             | Requests per address and minute, all of `/api`               |
| `AUTH_RATE_LIMIT_MAX`                                      | 20                              | Sign-ins and registrations per address in the window         |
| `REFRESH_RATE_LIMIT_MAX`                                   | 300                             | Session renewals per address in the window                   |
| `AUTH_RATE_LIMIT_WINDOW_MS`                                | 900000 (15 minutes)             | The window for the two above                                 |
| `JWT_ACCESS_TTL_SECONDS`, `JWT_ORG_TOKEN_TTL_SECONDS`      | 900, 600                        | Lifetime of the tokens                                       |
| `REFRESH_TOKEN_TTL_SECONDS`, `REFRESH_SESSION_MAX_SECONDS` | 7 days, 30 days                 | End of a session without use, and in any case                |
| `DB_POOL_MAX`                                              | 10                              | Database connections of one instance                         |
| `DB_POOL_IDLE_TIMEOUT_MS`, `DB_POOL_CONNECTION_TIMEOUT_MS` | 30000, 10000                    | When to close an idle one, and to stop waiting for a new one |
| `JWT_ISSUER`, `JWT_AUDIENCE`                               | `nexacrm-api`, `nexacrm-client` | Names inside the tokens                                      |

`FRONTEND_URL` is accepted, but nothing uses it yet.

## Frontend (Vercel)

| Name                | Required    | Value                                                                                                      |
| ------------------- | ----------- | ---------------------------------------------------------------------------------------------------------- |
| `VITE_API_BASE_URL` | For a build | `https://api.example.com/api/v1`, or `/api/v1` if Vercel forwards requests to the API. No slash at the end |

It becomes part of the public files, so a change needs a new build. The build stops if it is missing, and on Vercel also if it names localhost. **Everything that starts with `VITE_` is public: never put a secret there.**

## Releases, in the shell of the operator only

| Name                    | Value                                                                                   |
| ----------------------- | --------------------------------------------------------------------------------------- |
| `DIRECT_DATABASE_URL`   | **Secret.** Direct Neon address, role `nexacrm_migrator`. From the local `backend/.env` |
| `ALLOW_REMOTE_DATABASE` | `true`, only while an approved operation runs. Ignored in `.env`                        |
| `EXPECTED_DB_ENDPOINT`  | Endpoint ID of the branch `production`, read from the Neon Console for this release     |
| `LIVE_DB_STAGE`         | `after-0008`, for `npm run test:live`                                                   |

## Development

`npm run dev` needs none of these. See [Local database](../backend/docs/local-database.md).
