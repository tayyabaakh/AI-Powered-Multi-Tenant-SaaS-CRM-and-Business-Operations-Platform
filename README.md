# NexaCRM

Production-oriented, multi-tenant SaaS CRM and Business Operations Platform with AI-powered Lead Generation and Business Automation.

> Read [GEMINI.md](./GEMINI.md) before making architectural or code changes.

## Architecture (Monorepo)

| Directory | Stack | Purpose |
| :--- | :--- | :--- |
| `frontend/` | React, TypeScript, Vite, Tailwind CSS | Multi-tenant SaaS web client |
| `backend/` | Node.js, Express, TypeScript, Drizzle ORM, `pg` | Modular monolith REST API & system of record |
| `ai-service/` | Python, FastAPI, Pydantic (Gemini API in Phase 6) | Stateless internal AI orchestration service |
| `infra/` | Infrastructure notes & future n8n workflow templates | Operations & automation assets |
| `.github/workflows/` | GitHub Actions | Automated checks (no deployment) |

**Database (Phase 2+):** Neon PostgreSQL (managed cloud) with Row-Level Security (RLS).

**Local development note:** No Docker is required or used during development. Run all three apps directly as independent local processes on Windows 11 using PowerShell.

## Prerequisites

- **Node.js** 22+ and **npm**
- **Python** 3.11+ (with `venv` and `pip`)

## Local Development (Windows PowerShell)

### 1. Frontend (`http://localhost:5173`)

```powershell
cd frontend
npm install
Copy-Item .env.example .env
npm run dev
```

### 2. Backend (`http://localhost:4000`)

```powershell
cd backend
npm install
npm run dev
```

This starts the API with its own local PostgreSQL database (PGlite). No `.env` file, Neon account or Docker is needed. See [Local database](./backend/docs/local-database.md) for resetting data, the safeguards for production, and how PGlite differs from Neon.

Verify health: `http://localhost:4000/health`, and `http://localhost:4000/health/ready` for the database.

### 3. AI Service (`http://127.0.0.1:8000`)

```powershell
cd ai-service
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
Copy-Item .env.example .env
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

Verify health: `http://127.0.0.1:8000/health`

## Current Status

- **Phase 1 — Foundation & Monorepo Setup:** Complete (scaffolding, tooling, configs, health checks).
- **Phase 2 — Database, Authentication & Organizations:** Complete.
- **Phase 3 — Security Review & Tenant Isolation:** Complete (migrations `0000`–`0003`).
- **Phase 4 — CRM:** In progress, in the milestones below. Everything works locally; none of it is in production yet.

| Milestone | Scope | Status |
| :--- | :--- | :--- |
| 1 | Local database, faster requests, CI | Complete |
| 2 | [Secure sessions](./backend/docs/authentication.md) | Complete locally |
| 3 | Sign-in, registration and organizations in the frontend | Complete locally |
| 4 | [Customers and contacts](./backend/docs/customers.md) | Complete locally |
| 5 | [Deals and the sales pipeline](./backend/docs/deals.md) | Complete locally |
| 6 and 7 | [Activities and notes](./backend/docs/activities-and-notes.md), [dashboard](./backend/docs/dashboard.md), final UI polish | Complete locally |
| 8, part A | Security review, upgrades, preparation of the release | Ready for review |
| 8, part B | Production migrations (`0004`–`0008`), validation and [deployment](./docs/deployment.md) | Not started, needs approval |

## Checks

Run in `backend/` and in `frontend/`. CI runs the same.

```powershell
npm run format:check; npm run lint; npm run typecheck; npm test; npm audit
```

`npm run build` also works in both. The frontend needs to know its API for that, for example `$env:VITE_API_BASE_URL = 'http://localhost:4000/api/v1'`.

## Documentation

| Document | Content |
| :--- | :--- |
| [Architecture](./docs/architecture.md) | The parts, and the way of a request |
| [Environment variables](./docs/environment-variables.md) | Every setting, and what production requires |
| [Database](./backend/docs/database.md) | Tables, tenant isolation, roles, connections, migrations |
| [Local database](./backend/docs/local-database.md) | Development and tests without Neon |
| [Migration runbook](./backend/db-review/phase4-production-runbook.md) | Applying `0004`–`0008` to production |
| [Security](./docs/security.md) | Protection, known limitations, leaked secrets |
| [Authentication](./backend/docs/authentication.md) | Tokens, sessions, suspension |
| [API](./backend/docs/api.md) | Routes, tokens, errors |
| [Deployment](./docs/deployment.md) | Vercel, Render, order, checklist, monitoring, going back |
| [Troubleshooting](./docs/troubleshooting.md) | Problems and their solutions |
