import { Router } from 'express';
import { rejectUntrustedOrigin, requireCsrfProtection } from '../../middleware/csrf.js';
import { authRateLimiter, refreshRateLimiter } from '../../middleware/rate-limit.js';
import { validateRequest } from '../../middleware/validate.js';
import {
  loginController,
  logoutController,
  refreshController,
  registerController,
} from './auth.controller.js';
import { loginSchema, registerSchema } from './auth.schema.js';

export const authRouter = Router();

authRouter.post(
  '/register',
  rejectUntrustedOrigin,
  authRateLimiter,
  validateRequest({ body: registerSchema }),
  registerController,
);

authRouter.post(
  '/login',
  rejectUntrustedOrigin,
  authRateLimiter,
  validateRequest({ body: loginSchema }),
  loginController,
);

authRouter.post('/refresh', requireCsrfProtection, refreshRateLimiter, refreshController);

authRouter.post('/logout', requireCsrfProtection, refreshRateLimiter, logoutController);
