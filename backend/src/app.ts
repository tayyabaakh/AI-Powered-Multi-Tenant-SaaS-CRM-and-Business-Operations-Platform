import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { corsOrigins, env } from './config/env.js';
import { errorHandlerMiddleware } from './middleware/error-handler.js';
import { notFoundMiddleware } from './middleware/not-found.js';
import { apiRateLimiter } from './middleware/rate-limit.js';
import { requestIdMiddleware } from './middleware/request-id.js';
import { requestLoggerMiddleware } from './middleware/request-logger.js';
import { activitiesRouter } from './modules/activities/activities.routes.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { contactsRouter, customerContactsRouter } from './modules/contacts/contacts.routes.js';
import { customersRouter } from './modules/customers/customers.routes.js';
import { dashboardRouter } from './modules/dashboard/dashboard.routes.js';
import { dealsRouter } from './modules/deals/deals.routes.js';
import { healthRouter } from './modules/health/health.routes.js';
import { notesRouter } from './modules/notes/notes.routes.js';
import { organizationsRouter } from './modules/organizations/organizations.routes.js';
import { usersRouter } from './modules/users/users.routes.js';

export function createApp(): Express {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', env.TRUST_PROXY_HOPS || false);
  app.use(requestIdMiddleware);
  app.use(requestLoggerMiddleware);
  app.use(helmet());
  app.use(
    cors({
      origin: corsOrigins,
      credentials: true,
    }),
  );
  // Before anything reads a body. Health checks come from the host and are not limited.
  app.use('/api', apiRateLimiter, (_req, res, next) => {
    // Every answer is for one person only, so neither browsers nor proxies may keep it.
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: true, limit: '1mb' }));

  app.use('/health', healthRouter);

  // Phase 2C + 2D: Authentication, user self-profile, and multi-tenant organization routes.
  app.use('/api/v1/auth', authRouter);
  app.use('/api/v1/users', usersRouter);
  app.use('/api/v1/organizations', organizationsRouter);

  // CRM routes. The organization always comes from the verified organization token.
  app.use('/api/v1/customers/:customerId/contacts', customerContactsRouter);
  app.use('/api/v1/customers', customersRouter);
  app.use('/api/v1/contacts', contactsRouter);
  app.use('/api/v1/deals', dealsRouter);
  app.use('/api/v1/activities', activitiesRouter);
  app.use('/api/v1/notes', notesRouter);
  app.use('/api/v1/dashboard', dashboardRouter);

  app.use(notFoundMiddleware);
  app.use(errorHandlerMiddleware);

  return app;
}
