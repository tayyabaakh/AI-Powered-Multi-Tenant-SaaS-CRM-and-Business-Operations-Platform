import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../common/app-error.js';
import type { AppDatabase } from '../db/client.js';
import { verifyJwtToken, type JwtConfig, type VerifiedTokenPayload } from '../modules/auth/jwt.js';
import { findMembershipInOrganization } from '../modules/organizations/organizations.repository.js';
import { findOwnUserById } from '../modules/users/users.repository.js';

export interface AuthMiddlewareDeps {
  jwtConfig?: JwtConfig;
  findMembershipFn?: typeof findMembershipInOrganization;
  findUserFn?: typeof findOwnUserById;
  db?: AppDatabase;
}

function extractBearerToken(authorizationHeader: string | undefined): string | null {
  if (!authorizationHeader) {
    return null;
  }

  const parts = authorizationHeader.trim().split(/\s+/);
  if (parts.length !== 2 || parts[0] !== 'Bearer' || !parts[1]) {
    return null;
  }

  return parts[1];
}

/**
 * Verifies the Bearer JWT signature and expiration, re-checks in PostgreSQL that the user
 * still exists and is active (so suspension takes effect on already-issued tokens), and
 * attaches `req.auth`. Never trusts any user ID supplied in body, query, or custom headers.
 */
export function createRequireAuth(deps: AuthMiddlewareDeps = {}) {
  const findUserImpl = deps.findUserFn ?? findOwnUserById;
  const invalidToken = (): AppError =>
    new AppError(401, 'INVALID_TOKEN', 'Authentication token is invalid or expired.');

  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      next(new AppError(401, 'UNAUTHORIZED', 'Authentication token is required.'));
      return;
    }

    let payload: VerifiedTokenPayload;
    try {
      payload = await verifyJwtToken(token, deps.jwtConfig);
    } catch {
      next(invalidToken());
      return;
    }

    try {
      const user = await findUserImpl(payload.userId, deps.db);
      if (user?.status !== 'active') {
        next(invalidToken());
        return;
      }

      req.auth = {
        userId: payload.userId,
        tokenType: payload.tokenType,
        tokenId: payload.tokenId,
        ...(payload.organizationId ? { organizationId: payload.organizationId } : {}),
      };
      next();
    } catch (err) {
      // A failed status lookup must never let the request through.
      next(err);
    }
  };
}

export const requireAuth = createRequireAuth();

/**
 * Ensures the request holds a valid `org_access` token, re-verifies active
 * organization membership and live role against PostgreSQL inside a tenant-scoped
 * transaction, and attaches `req.orgContext`.
 *
 * Also rejects any request where a route `:organizationId` parameter differs from
 * the verified token's organization ID.
 */
export function createRequireOrgContext(deps: AuthMiddlewareDeps = {}) {
  const findMembershipImpl = deps.findMembershipFn ?? findMembershipInOrganization;

  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    if (!req.auth) {
      next(new AppError(401, 'UNAUTHORIZED', 'Authentication is required.'));
      return;
    }

    if (req.auth.tokenType !== 'org_access' || !req.auth.organizationId) {
      next(
        new AppError(
          403,
          'ORG_CONTEXT_REQUIRED',
          'An organization-scoped access token is required for this endpoint.',
        ),
      );
      return;
    }

    const paramOrgId = req.params['organizationId'];
    if (typeof paramOrgId === 'string' && paramOrgId !== req.auth.organizationId) {
      next(
        new AppError(
          403,
          'ORG_CONTEXT_MISMATCH',
          'Requested organization does not match the active organization context.',
        ),
      );
      return;
    }

    try {
      const resolved = await findMembershipImpl(req.auth.organizationId, req.auth.userId, deps.db);

      if (!resolved || resolved.organization.status !== 'active') {
        next(
          new AppError(
            403,
            'ORG_ACCESS_DENIED',
            'You do not have active membership in this organization.',
          ),
        );
        return;
      }

      req.orgContext = {
        organizationId: resolved.organization.id,
        userId: req.auth.userId,
        role: resolved.membership.role,
        membershipId: resolved.membership.id,
      };
      next();
    } catch (err) {
      next(err);
    }
  };
}

export const requireOrgContext = createRequireOrgContext();
