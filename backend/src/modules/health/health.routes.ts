import { Router, type Request, type Response } from 'express';
import { env } from '../../config/env.js';
import { checkDatabaseHealth } from '../../db/client.js';

export const healthRouter = Router();

healthRouter.get('/', async (_req: Request, res: Response) => {
  const database = await checkDatabaseHealth();
  const isHealthy = database.status === 'up';

  res.status(isHealthy ? 200 : 503).json({
    status: isHealthy ? 'ok' : 'degraded',
    service: 'nexacrm-backend',
    environment: env.NODE_ENV,
    timestamp: new Date().toISOString(),
    uptimeSeconds: Math.floor(process.uptime()),
    database,
  });
});
