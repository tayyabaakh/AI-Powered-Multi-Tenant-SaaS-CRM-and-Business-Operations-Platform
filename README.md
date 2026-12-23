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
| `.github/workflows/` | GitHub Actions | Automated checks (deployment planned in Phase 8) |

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

Verify health: `http://localhost:4000/health`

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
- **Phase 4 — CRM:** In progress. Milestone 1 (local database, faster requests, CI) is complete. Milestone 2 ([secure sessions](./backend/docs/authentication.md)) is ready for review; migrations `0004` and `0005` have not been applied to production.
