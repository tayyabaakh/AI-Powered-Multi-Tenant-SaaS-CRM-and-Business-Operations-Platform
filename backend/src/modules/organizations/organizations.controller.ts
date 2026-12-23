import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../../common/app-error.js';
import type {
  CreateOrganizationInput,
  SelectOrganizationInput,
  UpdateOrganizationInput,
} from './organizations.schema.js';
import {
  getCurrentOrganization,
  getCurrentOrganizationMembers,
  getMyOrganizations,
  onboardOrganization,
  selectOrganization,
  updateCurrentOrganization,
} from './organizations.service.js';

export async function createOrganizationController(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.auth) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication is required.');
    }

    const result = await onboardOrganization(req.auth.userId, req.body as CreateOrganizationInput);
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
}

export async function listMyOrganizationsController(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.auth) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication is required.');
    }

    const organizations = await getMyOrganizations(req.auth.userId);
    res.status(200).json({ organizations });
  } catch (err) {
    next(err);
  }
}

export async function selectOrganizationController(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.auth) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication is required.');
    }

    const result = await selectOrganization(req.auth.userId, req.body as SelectOrganizationInput);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}

export async function getCurrentOrganizationController(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.orgContext) {
      throw new AppError(
        403,
        'ORG_CONTEXT_REQUIRED',
        'An active organization context is required.',
      );
    }

    const result = await getCurrentOrganization(
      req.orgContext.userId,
      req.orgContext.organizationId,
    );
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}

export async function updateCurrentOrganizationController(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.orgContext) {
      throw new AppError(
        403,
        'ORG_CONTEXT_REQUIRED',
        'An active organization context is required.',
      );
    }

    const organization = await updateCurrentOrganization(
      req.orgContext.organizationId,
      req.orgContext.role,
      req.body as UpdateOrganizationInput,
    );
    res.status(200).json({ organization });
  } catch (err) {
    next(err);
  }
}

export async function listCurrentOrganizationMembersController(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.orgContext) {
      throw new AppError(
        403,
        'ORG_CONTEXT_REQUIRED',
        'An active organization context is required.',
      );
    }

    const members = await getCurrentOrganizationMembers(req.orgContext.organizationId);
    res.status(200).json({ members });
  } catch (err) {
    next(err);
  }
}
