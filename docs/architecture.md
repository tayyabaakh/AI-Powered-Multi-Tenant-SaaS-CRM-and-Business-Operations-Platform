# Architecture

```text
Browser ── HTTPS ──> Vercel: frontend (static files)
   │
   └───── HTTPS ──> Render: API (Express) ── TLS ──> Neon: PostgreSQL
```

| Part          | What it does                                                                   | Keeps data                                             |
| ------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------ |
| `frontend/`   | React application. Shows what the API returns; decides nothing about access    | Tokens in memory only                                  |
| `backend/`    | REST API and system of record. The only part that reaches the database         | Rate-limit counters in memory; everything else in Neon |
| Neon          | PostgreSQL. Enforces tenant isolation itself, with Row-Level Security          | All data                                               |
| `ai-service/` | Later work. Has only a health check, is not deployed and nothing depends on it | Nothing                                                |

## A request to the API

1. A request ID is assigned and the request is logged, without its query, body or credentials.
2. Security headers, CORS and the general rate limit apply. Then the body is read (at most 1 MB).
3. The token is verified. One query reads the account, the session, and the membership and role in the organization.
4. The role must have the permission, and the input must match its schema. Unknown fields are refused.
5. The service runs in one transaction that names the user or organization to PostgreSQL, for that transaction only.
6. Errors are translated to `{ error: { code, message, requestId } }`. Details stay in the log.

In code, a module in `backend/src/modules` goes from routes to controller to service to repository. Only repositories contain queries, and they accept only a transaction. [GEMINI.md](../GEMINI.md) has the rules.

## Shared definitions

The frontend imports the deal stages, currencies and activity options from `backend/src/common`, so both sides always agree. A build of the frontend therefore needs the whole repository, not only `frontend/`.

## More

[Database](../backend/docs/database.md) · [Security](./security.md) · [API](../backend/docs/api.md) · [Environment variables](./environment-variables.md) · [Deployment](./deployment.md) · [Troubleshooting](./troubleshooting.md)
