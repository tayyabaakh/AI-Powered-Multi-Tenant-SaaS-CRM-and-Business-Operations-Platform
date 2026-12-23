import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../common/app-error.js';
import type { AppDatabase } from '../db/client.js';
import { verifyJwtToken, type JwtConfig, type VerifiedTokenPayload } from '../modules/auth/jwt.js';
import { findSessionAccess } from '../modules/auth/sessions.repository.js';
import {
  findMembershipInOrganization,
  findUserAccess,
} from '../modules/organizations/organizations.repository.js';

export interface AuthMiddlewareDeps {
  jwtConfig?: JwtConfig;
  findMembershipFn?: typeof findMembershipInOrganization;
  findSessionAccessFn?: typeof findSessionAccess;
  findUserAccessFn?: typeof findUserAccess;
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
 * still exists and is active and that the session was not signed out, revoked, or left to
 * expire (so all of these take effect on already-issued tokens), and attaches `req.auth`. Never trusts any user ID supplied in body, query, or custom headers.
 *
 * For organization-scoped tokens the same query also reads the membership, which
 * `requireOrgContext` then checks. This middleware alone does not grant organization access.
 */
export function createRequireAuth(deps: AuthMiddlewareDeps = {}) {
  const findSessionAccessImpl = deps.findSessionAccessFn ?? findSessionAccess;
  const findUserAccessImpl = deps.findUserAccessFn ?? findUserAccess;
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
      const { userId, sessionId, organizationId } = payload;
      const organizationAccess = organizationId
        ? await findUserAccessImpl({ userId, sessionId }, organizationId, deps.db)
        : undefined;
      const access = organizationId
        ? organizationAccess
        : await findSessionAccessImpl({ userId, sessionId }, deps.db);
      if (access?.userStatus !== 'active' || !access.isSessionActive) {
        next(invalidToken());
        return;
      }

      req.auth = {
        userId,
        sessionId,
        tokenType: payload.tokenType,
        tokenId: payload.tokenId,
        ...(organizationId
          ? { organizationId, resolvedMembership: organizationAccess?.resolved ?? null }
          : {}),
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
 * Accepts only the identity token from signing in or refreshing. Organization tokens must not
 * be able to obtain new ones: otherwise a single stolen token could be renewed forever, even
 * after its session was revoked. Must run after `requireAuth`.
 */
export function requireIdentityToken(req: Request, _res: Response, next: NextFunction): void {
  if (req.auth?.tokenType !== 'access') {
    next(
      new AppError(
        403,
        'IDENTITY_TOKEN_REQUIRED',
        'Use your sign-in access token to select or create an organization.',
      ),
    );
    return;
  }
  next();
}

/**
 * Ensures the request holds a valid `org_access` token, checks active organization
 * membership and the live role as read from PostgreSQL during this request, and attaches
 * `req.orgContext`.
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
      const resolved =
        req.auth.resolvedMembership !== undefined
          ? req.auth.resolvedMembership
          : await findMembershipImpl(req.auth.organizationId, req.auth.userId, deps.db);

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
