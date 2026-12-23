# NexaCRM — Project Development Guide (`GEMINI.md`)

This document is the permanent engineering contract for NexaCRM. Follow these rules on every task unless an explicit architectural change is approved by the project owner.

---

## 1. Project Overview & Approved Technology Stack

NexaCRM is a production-oriented, multi-tenant SaaS CRM and Project Management Platform with AI-powered lead research/qualification and business automation. Every organization operates in a strictly isolated workspace.

| Layer | Approved Technology |
| :--- | :--- |
| Frontend | React, TypeScript, Vite, Tailwind CSS |
| Main Backend | Node.js, Express.js, TypeScript, RESTful APIs (Modular Monolith) |
| ORM / DB Driver | Drizzle ORM + `pg` (`node-postgres`) |
| Database | Neon PostgreSQL (managed cloud) + Row-Level Security (RLS) |
| AI Service | Python, FastAPI, Pydantic, Pydantic Settings, Gemini API (Phase 6) |
| Cache & Jobs | Redis + BullMQ (Phase 5) |
| Real-Time | Socket.IO (Phase 5) |
| Automation | n8n (Phase 7) |
| Deployment / CI | GitHub Actions, container-friendly layout (Phase 8) |

### Local Development Constraint (No Docker)

- Do **not** require Docker Desktop or add `docker-compose.yml` during development.
- All applications run directly as independent local processes on **Windows 11 / PowerShell**.
- Neon PostgreSQL is used as a managed cloud database starting in Phase 2.
- Redis and n8n are introduced only in their dedicated phases (Phases 5 and 7).
- Keep application code, env configuration, and stateless design compatible with future containerization.

---

## 2. Monorepo Folder Responsibilities

```text
nexacrm/
├── frontend/          # React + TypeScript + Vite + Tailwind CSS SPA
├── backend/           # Express + TypeScript modular monolith API & future worker
├── ai-service/        # Stateless Python + FastAPI AI service
├── infra/             # Infrastructure documentation & future n8n workflow templates
├── .github/workflows/ # CI/CD pipelines (implemented in Phase 8)
├── .env.example       # Root environment variable reference (placeholders only)
├── GEMINI.md          # This permanent development guide
└── README.md          # Quickstart and local run commands
```

Rules:
- Keep `frontend/`, `backend/`, and `ai-service/` independently runnable with their own dependencies and `.env.example`.
- Do not introduce unnecessary microservices.
- Do not overwrite or delete existing files without inspecting them first.

---

## 3. Backend Modular Architecture

The backend follows a **modular monolith** pattern with strict separation of concerns:

```text
backend/src/
├── config/      # Zod-validated env config, logger (Pino), constants
├── db/          # Drizzle/pg pool setup, schema/, migrations/, tenant tx helper
├── common/      # AppError, error codes, response helpers, shared utilities
├── middleware/  # requestId, requestLogger, validate, auth (Phase 2), rbac (Phase 2), errorHandler
├── modules/     # Domain modules (Phase 2+): routes → controller → service → repository
├── app.ts       # Express app factory (testable without opening a port)
└── server.ts    # Process bootstrap & graceful shutdown
```

Layering rules for every domain module:
1. **Routes** (`*.routes.ts`): HTTP path mapping, middleware attachment (auth, org context, RBAC, Zod validation).
2. **Controllers** (`*.controller.ts`): Parse validated inputs, call service, format HTTP response. No SQL or business rules.
3. **Services** (`*.service.ts`): Business logic, transaction boundaries, authorization checks, audit logging, orchestration.
4. **Repositories** (`*.repository.ts`): Drizzle/SQL queries executed strictly against the passed transaction/DB client.
5. **Schemas/Validation** (`*.schema.ts`): Zod request/query/param schemas and inferred TypeScript types.

The FastAPI AI service stays **stateless**: Express remains the single system of record for CRM tables, authorization, audit logs, and Socket.IO notifications.

---

## 4. Frontend Coding Conventions

- Feature-sliced organization under `src/features/<feature>/` once CRM modules begin.
- Reusable primitive UI components live in `src/components/ui/`; layout shells live in `src/components/layout/`.
- API access goes through a centralized client in `src/lib/` (never scatter raw `fetch`/`axios` calls across components).
- Use TanStack Query for server state (added in Phase 2/3) and React Hook Form + Zod for forms.
- Frontend checks are for UX only — **never** treat client-side checks or org IDs as security boundaries.

---

## 5. TypeScript & Python Conventions

### TypeScript (`frontend/` & `backend/`)
- `strict: true` must stay enabled. Do not use `any` unless unavoidable and explicitly justified.
- Prefer explicit return types on exported service/helper functions.
- Use named exports over default exports (except where frameworks expect defaults).
- Keep imports clean and avoid circular dependencies between domain modules.
- Formatting & linting: ESLint + Prettier (2 spaces, single quotes, trailing commas, LF).

### Python (`ai-service/`)
- Use type hints everywhere (PEP 484 / modern Python `|` union syntax).
- Use Pydantic v2 models for all request/response payloads and `pydantic-settings` for configuration.
- Follow PEP 8 with 4-space indentation.
- Keep route handlers thin; put Gemini orchestration and prompt logic under `app/services/`.
- Use async I/O (`async def`) with explicit timeouts for outbound HTTP/LLM calls.

---

## 6. API Design & Error-Handling Conventions

- Base API prefix for domain endpoints: `/api/v1/...`.
- Health endpoint at `GET /health` on both `backend/` and `ai-service/` returning minimal status JSON without secrets.
- Use plural, kebab-case nouns for REST resources (`/api/v1/leads`, `/api/v1/activity-logs`).
- Validate **all** incoming params, query strings, and request bodies using Zod (backend) or Pydantic (AI service).
- Use `AppError` with explicit HTTP status code and machine-readable `code` for operational errors.
- Centralized error middleware formats all errors consistently:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Human-readable summary",
    "details": [],
    "requestId": "req_..."
  }
}
```

- Never expose stack traces, raw SQL errors, connection strings, or internal tokens in production responses.
- Propagate a correlation ID (`X-Request-Id`) across Express, Pino logs, background jobs, and FastAPI calls.

---

## 7. Future Authentication Requirements (Phase 2)

- Hash passwords with `argon2id` (unique salt per user).
- **Access tokens:** Short-lived JWTs (10–15 min) containing only identity (`sub`), token type, and timestamps. Do **not** embed long-lived RBAC permissions in JWTs so role changes and revocations take effect immediately.
- **Refresh tokens:** Cryptographically random opaque tokens stored **hashed** in PostgreSQL (`refresh_sessions`), rotated on every refresh with family-based reuse detection.
- **Transport:** `HttpOnly`, `Secure` (in HTTPS/production), `SameSite=Lax` (or `Strict`) cookies.
- **CSRF protection:** Required for cookie-authenticated state-changing requests (Origin/Referer verification plus CSRF token or double-submit header strategy when cross-origin).
- **CORS:** Explicit allowlist (`CORS_ORIGIN`) with `credentials: true` — never `*`.

---

## 8. Multi-Tenant Architecture Principles

- Shared PostgreSQL database with `organization_id`-based tenant isolation.
- Every tenant-owned record belongs directly to an `organization_id` (even child tables such as `tasks` and `contacts`) so RLS policies remain fast, simple, single-table checks.
- Users belong to organizations through `organization_memberships` (`owner`, `admin`, `manager`, `member`, `viewer`).
- **Never trust `organization_id` blindly from request body, query string, or headers.** Every tenant-scoped request must verify an **active** server-side membership for `(user_id, organization_id)` and attach verified tenant context to the request.
- Background jobs, webhooks, and Socket.IO handlers must carry and re-verify `organizationId` explicitly.
- Use composite foreign keys `(id, organization_id)` where appropriate so the database prevents cross-tenant references.
- Prefix Redis cache and rate-limit keys with `org:{organizationId}:...`.
- Socket.IO rooms (`org:{organizationId}`) may only be joined after server-side auth and active membership verification.

---

## 9. PostgreSQL RLS & Neon Connection-Pooling Rules

### Separate Database Roles (Mandatory from Phase 2)
- **`nexacrm_migrator`** — Table owner used **only** for running migrations over `DIRECT_DATABASE_URL` (Neon unpooled direct connection). Never used by the running Express server or worker.
- **`nexacrm_app`** — Runtime role used over `DATABASE_URL` (Neon pooled connection). Must be non-superuser, configured with `NOBYPASSRLS`, and granted least-privilege DML only (`SELECT/INSERT/UPDATE/DELETE`, no DDL).

### Transaction-Scoped Tenant Context (Pooling-Safe)
- Enable `ENABLE ROW LEVEL SECURITY` **and** `FORCE ROW LEVEL SECURITY` on every tenant-owned table.
- Policies must define **both** `USING` and `WITH CHECK` clauses comparing `organization_id` to `NULLIF(current_setting('app.current_org_id', true), '')::uuid` so missing context **fails closed** (returns zero rows / rejects writes).
- **Never** use session-level `SET app.current_org_id = ...` with Neon PgBouncer transaction pooling.
- **Always** execute tenant-scoped database queries inside a transaction helper (`withTenantTransaction(orgId, async (tx) => ...)`) that runs parameterized:

```sql
SELECT set_config('app.current_org_id', $1, true);
```

  The third argument (`true`) scopes the setting strictly to the current transaction, clearing it automatically on `COMMIT` or `ROLLBACK`.
- Do not open database connections or run queries during app imports or Phase 1 startup.

---

## 10. Security Requirements

- Apply `helmet`, strict CORS, rate limiting, and explicit JSON body size limits on Express.
- Validate all environment variables at startup using Zod (`backend`) / Pydantic Settings (`ai-service`). Fail fast on invalid configuration.
- Authenticate internal Express ↔ FastAPI calls with a high-entropy service token (or HMAC + timestamp).
- Treat all LLM outputs as untrusted data: validate strictly with Pydantic (FastAPI) and Zod (Express), never execute AI-generated strings as code or SQL.
- Verify inbound n8n webhooks with HMAC-SHA256 signature + timestamp tolerance and enforce idempotency keys.
- Redact secrets, tokens, cookies, passwords, and authorization headers from Pino/Python logs.

---

## 11. Environment Variable & Secret-Management Rules

- Commit only `.env.example` files containing safe placeholder values.
- Never commit `.env` or any file containing real credentials, API keys, or database URLs.
- Keep separate `.env.example` files per application and a reference `.env.example` at the repository root.
- Frontend env vars must use the `VITE_` prefix and must **never** contain secrets or private API keys.

---

## 12. Testing Expectations

- **Backend:** Unit tests for services/utilities, integration tests for API routes, and **mandatory cross-tenant RLS isolation tests** proving Org A cannot read, insert, update, or delete Org B's rows using the runtime `nexacrm_app` role.
- **Frontend:** TypeScript typecheck (`tsc --noEmit`), ESLint, production build (`vite build`), plus component/E2E tests added in later phases.
- **AI Service:** `pytest` with mocked Gemini responses verifying schema validation, error handling, and auth enforcement.
- Never claim a check or test passed unless it was actually executed in the terminal.

---

## 13. Phase-by-Phase Development Roadmap

| Phase | Scope |
| :--- | :--- |
| **Phase 1** | Foundation & Monorepo Setup (scaffolding, tooling, configs, `/health`, `GEMINI.md`) — *No DB connection, no Docker* |
| **Phase 2** | Neon PostgreSQL setup, `nexacrm_migrator`/`nexacrm_app` roles, Drizzle schemas, RLS migrations, Auth (`HttpOnly` cookies + refresh rotation + CSRF), Organizations, Memberships, RBAC, cross-tenant RLS tests |
| **Phase 3** | Core CRM modules (Teams, Customers, Contacts, Pipelines, Stages, Leads, Activities) |
| **Phase 4** | Projects, Tasks, Task Comments, Lead-to-Project conversion, SQL Analytics v1 |
| **Phase 5** | Redis, BullMQ background worker, Notifications, Socket.IO real-time updates |
| **Phase 6** | FastAPI + Gemini API integration (Lead Research & Qualification), AI job tracking & per-org quotas |
| **Phase 7** | n8n workflow automation (signed outbound & inbound idempotent webhooks, workflow templates) |
| **Phase 8** | Production hardening, GitHub Actions CI/CD, observability, deployment readiness |

Work incrementally and wait for explicit approval between phases.
