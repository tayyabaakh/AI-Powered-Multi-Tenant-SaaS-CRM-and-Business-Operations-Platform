# GitHub Actions Workflows

`ci.yml` runs on every pull request and on every push to `master`:

- **Backend:** formatting, lint, typecheck, and all tests, including tenant isolation on a local PGlite database.
- **Frontend:** formatting, lint, typecheck, tests, and production build.

It uses no secrets, never connects to Neon, and does not deploy. Deployment is planned for Phase 8.
PGlite tests do not prove Neon compatibility; see [Local database](../../backend/docs/local-database.md).
