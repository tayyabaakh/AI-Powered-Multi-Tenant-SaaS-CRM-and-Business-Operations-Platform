import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parse } from 'dotenv';
import { startLocalDatabase } from './local-database.js';

/** `npm run dev`: a persistent local database plus the API in watch mode, never Neon. */
const DEFAULT_PORT = 54329;
const backendDir = fileURLToPath(new URL('../../', import.meta.url));
const dataDir = fileURLToPath(new URL('../../.local-db/data', import.meta.url));
const envPath = fileURLToPath(new URL('../../.env', import.meta.url));
const fileEnv = fs.existsSync(envPath) ? parse(fs.readFileSync(envPath)) : {};

const database = await startLocalDatabase({
  dataDir,
  port: Number(process.env['LOCAL_DB_PORT'] ?? DEFAULT_PORT),
});
console.log(`Local PostgreSQL (PGlite) ready on 127.0.0.1. Data: ${dataDir}`);

const jwtSecret = process.env['JWT_ACCESS_SECRET'] ?? fileEnv['JWT_ACCESS_SECRET'];
if (!jwtSecret) {
  console.log('JWT_ACCESS_SECRET is not set: using a random one, so restarting signs users out.');
}

// Real environment variables win over .env, so the API cannot pick up the Neon URL from it.
const api = spawn(
  process.execPath,
  [fileURLToPath(import.meta.resolve('tsx/cli')), 'watch', 'src/server.ts'],
  {
    cwd: backendDir,
    stdio: 'inherit',
    env: {
      ...process.env,
      NODE_ENV: 'development',
      DATABASE_URL: database.url,
      DIRECT_DATABASE_URL: '',
      ALLOW_REMOTE_DATABASE: '',
      JWT_ACCESS_SECRET: jwtSecret ?? crypto.randomBytes(48).toString('base64url'),
    },
  },
);

// Ctrl+C reaches both processes. Wait for the API to finish before closing the database.
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    if (signal === 'SIGTERM') api.kill(signal);
  });
}
api.on('exit', (code) => {
  void database.close().finally(() => process.exit(code ?? 0));
});
