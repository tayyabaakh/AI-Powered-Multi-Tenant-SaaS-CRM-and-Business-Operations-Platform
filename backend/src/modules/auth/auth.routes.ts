import { Router } from 'express';
import { authRateLimiter } from '../../middleware/rate-limit.js';
import { validateRequest } from '../../middleware/validate.js';
import { loginController, registerController } from './auth.controller.js';
import { loginSchema, registerSchema } from './auth.schema.js';

export const authRouter = Router();

authRouter.post(
  '/register',
  authRateLimiter,
  validateRequest({ body: registerSchema }),
  registerController,
);

authRouter.post('/login', authRateLimiter, validateRequest({ body: loginSchema }), loginController);
