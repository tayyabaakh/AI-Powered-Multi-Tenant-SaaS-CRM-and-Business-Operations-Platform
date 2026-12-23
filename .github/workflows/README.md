# GitHub Actions Workflows

`ci.yml` runs on every pull request and on every push to `master`:

- **Backend:** formatting, lint, typecheck, all tests, including tenant isolation on a local PGlite database, and build.
- **Frontend:** formatting, lint, typecheck, tests, and production build.
- **Both:** `npm audit` fails for a known vulnerability of high severity in what the applications run with.

It uses no secrets, never connects to Neon, and does not deploy. See [Deployment](../../docs/deployment.md).
PGlite tests do not prove Neon compatibility; see [Local database](../../backend/docs/local-database.md).
