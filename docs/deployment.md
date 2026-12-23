# Deployment

**Nothing described here has been done yet. Every step in production needs explicit approval.**

The frontend goes to the existing Vercel project, the API to the existing Render service, and the database stays on the existing Neon branch `production`. Do not create new ones. The repository has no `render.yaml` on purpose, because it could create a second service.

## 1. Choose the addresses

The session cookie works only if the browser sees the frontend and the API as **one site**. `something.vercel.app` and `something.onrender.com` are two sites, so with those addresses alone nobody stays signed in.

|                       | A. Own domain (recommended)      | B. Vercel forwards requests                                               |
| --------------------- | -------------------------------- | ------------------------------------------------------------------------- |
| Frontend              | `app.example.com` on Vercel      | `something.vercel.app`                                                    |
| API                   | `api.example.com` on Render      | The same address, below `/api`                                            |
| `VITE_API_BASE_URL`   | `https://api.example.com/api/v1` | `/api/v1`                                                                 |
| `CORS_ORIGIN`         | `https://app.example.com`        | `https://something.vercel.app`                                            |
| Change in the project | None                             | One more rule in `frontend/vercel.json`                                   |
| Drawback              | Needs a domain                   | The address of the client is less reliable, which weakens the rate limits |

For B, add this as the **first** rule in `rewrites`:

```json
{ "source": "/api/(.*)", "destination": "https://YOUR-SERVICE.onrender.com/api/$1" }
```

With B, requests pass one more proxy, but anyone can still call Render directly and skip it. If `TRUST_PROXY_HOPS` counts Vercel, such a caller can invent addresses and avoid the rate limits. If it does not, all users share the few addresses of Vercel and can lock each other out. Use B for a trial only, and count Vercel.

Preview deployments of Vercel have other addresses, which the API refuses. That is intended: they must not use production data.

## 2. API on Render

| Setting           | Value                                                                  |
| ----------------- | ---------------------------------------------------------------------- |
| Root directory    | `backend`                                                              |
| Build command     | `npm ci --include=dev && npm run build && npm prune --omit=dev`        |
| Start command     | `npm start`                                                            |
| Node.js version   | 22, from `engines` in `package.json`                                   |
| Region            | Singapore, next to the database                                        |
| Instances         | 1. Rate limits are kept in memory, so each further one multiplies them |
| Health check path | `/health`                                                              |
| Automatic deploys | Off, so that code never arrives before its migrations                  |
| Environment       | [These variables](./environment-variables.md#api-in-production-render) |

The API opens its port only after it has reached the database. Render sends no requests to a new version before that, and the old one keeps running. `/health` says that the process is alive; it does not ask the database, because a restart would not repair one. When Render stops the API, it finishes running requests and closes its connections, for at most 10 seconds.

Never run migrations from the build or start command.

### Number of proxies

1. Set `TRUST_PROXY_HOPS` to `0`, which trusts nobody, and deploy.
2. Open the API in your browser: `https://<API address>/api/v1/auth/check-proxies`. It answers 404. Then find this request in the logs of Render.
3. Count the addresses in `x-forwarded-for`, up to and including your own public address, **from the right**. That number is the value. For B, open the address on Vercel instead.
4. Set it and deploy. Then make sure it is not too high: send a request with an invented address in front, `curl -H "x-forwarded-for: 203.0.113.9" <the same address>`. The entry counted in step 3 must still be your own address.

Users of Render report 3, but Render does not document a number, so measure it.

## 3. Frontend on Vercel

| Setting                                            | Value                                                           |
| -------------------------------------------------- | --------------------------------------------------------------- |
| Root directory                                     | `frontend`                                                      |
| Include source files outside of the root directory | **On.** The build imports definitions from `backend/src/common` |
| Node.js version                                    | 22                                                              |
| Environment, for Production                        | `VITE_API_BASE_URL`                                             |
| Everything else                                    | From `frontend/vercel.json`                                     |

## 4. Order

1. Merge the code. CI must be green. Automatic deployments on Render and Vercel must be off, or they start here.
2. Migrate the database with the [runbook](../backend/db-review/phase4-production-runbook.md).
3. Set the variables on Render, deploy, and check `/health/ready`.
4. Set the variable on Vercel, deploy.
5. Go through the checklist.

This API does not work without its migrations, and this frontend not without this API.

## 5. Checklist after the deployment

- [ ] `https://<API>/health` answers `{"status":"ok","service":"nexacrm-backend"}`, and `/health/ready` answers `{"status":"ready"}`.
- [ ] `http://` leads to `https://` on both addresses.
- [ ] The log of the API shows no errors since the start, and no emails or tokens.
- [ ] Register a test account with an address of your own. The browser holds one cookie, `__Host-nexacrm_refresh`, with `HttpOnly`, `Secure` and `SameSite=Strict`.
- [ ] After a reload you are still signed in. After signing out and reloading you are not.
- [ ] Create an organization, a customer, a contact, a deal, an activity and a note. Move the deal. The dashboard shows all of them.
- [ ] With a second test account and its own organization, the address of the customer of the first shows "not found".
- [ ] A direct link to a page inside the app opens it.
- [ ] A wrong password gives a neutral message.
- [ ] The console of the browser shows no errors.

Test accounts stay in the database, because the app cannot delete accounts. Name them so that they can be recognized. Removing them needs its own approval.

## 6. Watching it

- Let an uptime service ask `/health/ready` every minute, and tell someone after two failures. It answers 503 when the database cannot be reached.
- In the logs, look for `"level":50` and `"level":60` (errors), and for unusually many `INVALID_CREDENTIALS`, `RATE_LIMIT_EXCEEDED` or `API_RATE_LIMIT_EXCEEDED`.
- In Neon, watch connections, storage and the history window.

A user who reports an error can name its request ID. Search the logs for it.

## 7. Going back

| Part     | How                                                                                                                                                                                    |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Frontend | Vercel: Instant Rollback to the previous deployment                                                                                                                                    |
| API      | Render: Rollback to the previous deployment. Versions from before customer management work with the new database structure                                                             |
| Database | Only by decision of the owner. The scripts and their loss of data are in the [runbook](../backend/db-review/phase4-production-runbook.md#5-if-something-goes-wrong). Try the API first |
