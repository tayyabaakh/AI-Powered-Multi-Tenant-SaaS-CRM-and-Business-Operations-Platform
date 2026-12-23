import type { NextFunction, Request, Response } from 'express';
import { z, type ZodSchema } from 'zod';
import { AppError } from '../common/app-error.js';

interface ValidationSchemas {
  body?: ZodSchema;
  params?: ZodSchema;
  query?: ZodSchema;
}

/**
 * Validates request `body`, `params`, and/or `query` with Zod schemas.
 * Replaces parsed body/params/query values with strictly validated outputs.
 */
export function validateRequest(schemas: ValidationSchemas) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    try {
      if (schemas.params) {
        req.params = schemas.params.parse(req.params) as Request['params'];
      }
      if (schemas.query) {
        // Express 5 exposes `req.query` as a getter-only property, so assignment would throw.
        Object.defineProperty(req, 'query', {
          value: schemas.query.parse(req.query),
          configurable: true,
          enumerable: true,
          writable: true,
        });
      }
      if (schemas.body) {
        req.body = schemas.body.parse(req.body);
      }
      next();
    } catch (err) {
      if (err instanceof z.ZodError) {
        next(
          new AppError(400, 'VALIDATION_ERROR', 'Request validation failed.', {
            fieldErrors: err.flatten().fieldErrors,
          }),
        );
        return;
      }
      next(err);
    }
  };
}
