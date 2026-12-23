import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../../common/app-error.js';
import type { UpdateProfileInput } from './users.schema.js';
import { getOwnProfile, updateOwnProfile } from './users.service.js';

export async function getMeController(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.auth) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication is required.');
    }

    const user = await getOwnProfile(req.auth.userId);
    res.status(200).json({ user });
  } catch (err) {
    next(err);
  }
}

export async function updateMeController(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.auth) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication is required.');
    }

    const user = await updateOwnProfile(req.auth.userId, req.body as UpdateProfileInput);
    res.status(200).json({ user });
  } catch (err) {
    next(err);
  }
}
