import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../common/app-error.js';
import { hasPermission, type Permission } from '../modules/rbac/permissions.js';

/**
 * Enforces that the request carries a verified organization context whose live role
 * grants the required permission. Must run after `requireAuth` and `requireOrgContext`.
 */
export function requirePermission(permission: Permission) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.orgContext) {
      next(
        new AppError(403, 'ORG_CONTEXT_REQUIRED', 'An active organization context is required.'),
      );
      return;
    }

    if (!hasPermission(req.orgContext.role, permission)) {
      next(
        new AppError(
          403,
          'FORBIDDEN',
          'You do not have permission to perform this action in the selected organization.',
        ),
      );
      return;
    }

    next();
  };
}
