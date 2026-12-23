import { Router, type Request, type Response } from 'express';
import { checkDatabaseHealth } from '../../db/client.js';

/** Anyone can ask, so many requests at once must not turn into many queries. */
const READINESS_CACHE_MS = 5_000;
let readiness: { until: number; result: Promise<boolean> } | null = null;

function isDatabaseReachable(): Promise<boolean> {
  if (!readiness || readiness.until < Date.now()) {
    const result = checkDatabaseHealth().then(({ status }) => status === 'up');
    readiness = { until: Date.now() + READINESS_CACHE_MS, result };
  }
  return readiness.result;
}

export const healthRouter = Router();

healthRouter.use((_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});

/** The process runs. For the host: restarting would not help while only the database is down. */
healthRouter.get('/', (_req: Request, res: Response) => {
  res.status(200).json({ status: 'ok', service: 'nexacrm-backend' });
});

/** Requests can be served, which needs the database. For monitoring. */
healthRouter.get('/ready', async (_req: Request, res: Response) => {
  const isReady = await isDatabaseReachable();
  res.status(isReady ? 200 : 503).json({ status: isReady ? 'ready' : 'unavailable' });
});
