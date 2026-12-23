import type { Request } from 'express';
import { AppError } from '../common/app-error.js';
import type { OrganizationContext } from '../types/express.js';

/** The organization, user and role that `requireOrgContext` verified for this request. */
export function getOrganizationContext(req: Pick<Request, 'orgContext'>): OrganizationContext {
  if (!req.orgContext) {
    throw new AppError(403, 'ORG_CONTEXT_REQUIRED', 'An active organization context is required.');
  }
  return req.orgContext;
}
