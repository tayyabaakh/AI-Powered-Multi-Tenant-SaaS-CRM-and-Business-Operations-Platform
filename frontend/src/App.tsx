import { env } from './lib/env';

const SERVICES = [
  {
    name: 'Frontend',
    stack: 'React · TypeScript · Vite · Tailwind CSS',
    endpoint: 'http://localhost:5173',
    status: 'Phase 1 Ready',
  },
  {
    name: 'Backend API',
    stack: 'Node.js · Express · TypeScript · Drizzle ORM',
    endpoint: 'http://localhost:4000/health',
    status: 'Scaffolded',
  },
  {
    name: 'AI Service',
    stack: 'Python · FastAPI · Pydantic',
    endpoint: 'http://127.0.0.1:8000/health',
    status: 'Scaffolded',
  },
] as const;

export function App() {
  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-500 font-semibold text-white">
              N
            </div>
            <div>
              <p className="text-base font-semibold tracking-tight">NexaCRM</p>
              <p className="text-xs text-slate-400">Multi-Tenant SaaS Platform</p>
            </div>
          </div>
          <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-300">
            Phase 1 — Foundation
          </span>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-6 py-16">
        <div className="max-w-2xl">
          <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">
            Workspace foundation is up and running.
          </h1>
          <p className="mt-4 text-base leading-relaxed text-slate-400">
            This placeholder verifies the React, TypeScript, Vite, and Tailwind CSS setup for
            NexaCRM. CRM modules, authentication, database schemas, and AI workflows will be added
            incrementally starting in Phase 2.
          </p>
        </div>

        <section className="mt-12 grid gap-4 sm:grid-cols-3">
          {SERVICES.map((service) => (
            <div
              key={service.name}
              className="rounded-xl border border-slate-800 bg-slate-900/60 p-5"
            >
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-slate-100">{service.name}</h2>
                <span className="rounded-md bg-slate-800 px-2 py-0.5 text-xs text-slate-300">
                  {service.status}
                </span>
              </div>
              <p className="mt-2 text-xs text-slate-400">{service.stack}</p>
              <p className="mt-4 truncate font-mono text-xs text-indigo-300">{service.endpoint}</p>
            </div>
          ))}
        </section>

        <footer className="mt-12 rounded-xl border border-slate-800 bg-slate-900/40 px-5 py-4 text-xs text-slate-400">
          Configured API base URL:{' '}
          <code className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-slate-200">
            {env.apiBaseUrl}
          </code>
        </footer>
      </main>
    </div>
  );
}
