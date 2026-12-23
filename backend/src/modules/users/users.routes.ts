import { Router } from 'express';
import { requireAuth } from '../../middleware/auth.js';
import { emailChangeRateLimiter } from '../../middleware/rate-limit.js';
import { validateRequest } from '../../middleware/validate.js';
import { getMeController, updateMeController } from './users.controller.js';
import { updateProfileSchema } from './users.schema.js';

export const usersRouter = Router();

usersRouter.get('/me', requireAuth, getMeController);

usersRouter.patch(
  '/me',
  requireAuth,
  validateRequest({ body: updateProfileSchema }),
  emailChangeRateLimiter,
  updateMeController,
);
