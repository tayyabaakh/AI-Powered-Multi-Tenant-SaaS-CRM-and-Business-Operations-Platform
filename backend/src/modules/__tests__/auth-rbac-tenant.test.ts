import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { describe, it } from 'node:test';
import type { NextFunction, Request, Response } from 'express';
import { SignJWT } from 'jose';
import { AppError } from '../../common/app-error.js';
import { createRequireAuth, createRequireOrgContext } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/rbac.js';
import { loginUser, registerUser } from '../auth/auth.service.js';
import { registerSchema } from '../auth/auth.schema.js';
import {
  signAccessToken,
  signOrgAccessToken,
  verifyJwtToken,
  type JwtConfig,
} from '../auth/jwt.js';
import { hashPassword, verifyPassword } from '../auth/password.js';
import {
  onboardOrganization,
  selectOrganization,
  updateCurrentOrganization,
} from '../organizations/organizations.service.js';
import { createOrganizationSchema } from '../organizations/organizations.schema.js';
import {
  canAccessResource,
  canManageRole,
  getPermissionScope,
  hasPermission,
} from '../rbac/permissions.js';
import { updateProfileSchema } from '../users/users.schema.js';

const TEST_JWT_CONFIG: JwtConfig = {
  secret: 'unit-test-secret-key-with-more-than-32-characters-entropy!',
  issuer: 'nexacrm-api-test',
  audience: 'nexacrm-client-test',
  accessTtlSeconds: 900,
  orgTokenTtlSeconds: 600,
};

function createMockNext(): { next: NextFunction; getError: () => unknown } {
  let captured: unknown;
  const next: NextFunction = (err?: unknown) => {
    captured = err;
  };
  return { next, getError: () => captured };
}

describe('Phase 2C — Password Hashing & Registration/Login', () => {
  it('registers a user with normalized email, Argon2id hash, safe user payload, and access JWT', async () => {
    let persistedHash = '';
    let persistedEmail = '';

    const input = registerSchema.parse({
      name: '  Alice Doe  ',
      email: '  Alice.Doe@Example.COM  ',
      password: 'Str0ng!Password#2026',
    });

    const result = await registerUser(input, {
      jwtConfig: TEST_JWT_CONFIG,
      createUserFn: async (data) => {
        persistedHash = data.passwordHash;
        persistedEmail = data.email;
        return {
          id: data.id,
          name: data.name,
          email: data.email,
          status: 'active',
          createdAt: new Date(),
          updatedAt: new Date(),
        };
      },
    });

    assert.equal(persistedEmail, 'alice.doe@example.com');
    assert.match(persistedHash, /^\$argon2id\$/);
    assert.notEqual(persistedHash, 'Str0ng!Password#2026');
    assert.equal(await verifyPassword(persistedHash, 'Str0ng!Password#2026'), true);
    assert.equal('passwordHash' in result.user, false);

    const verified = await verifyJwtToken(result.accessToken, TEST_JWT_CONFIG);
    assert.equal(verified.userId, result.user.id);
    assert.equal(verified.tokenType, 'access');
    assert.equal(verified.organizationId, undefined);
    assert.equal(verified.sessionId, result.sessionId);
  });

  it('rejects duplicate email registration with 409 EMAIL_ALREADY_EXISTS', async () => {
    await assert.rejects(
      () =>
        registerUser(
          { name: 'Alice', email: 'alice@example.com', password: 'Str0ng!Password#2026' },
          {
            jwtConfig: TEST_JWT_CONFIG,
            createUserFn: async () => {
              const err = new Error('duplicate key') as Error & { code: string };
              err.code = '23505';
              throw err;
            },
          },
        ),
      (err: unknown) =>
        err instanceof AppError && err.statusCode === 409 && err.code === 'EMAIL_ALREADY_EXISTS',
    );
  });

  it('authenticates valid credentials and returns generic 401 on wrong password or unknown email', async () => {
    const userId = crypto.randomUUID();
    const passwordHash = await hashPassword('Str0ng!Password#2026');

    const okResult = await loginUser(
      { email: 'alice@example.com', password: 'Str0ng!Password#2026' },
      {
        jwtConfig: TEST_JWT_CONFIG,
        lookupUserFn: async () => ({
          id: userId,
          name: 'Alice',
          email: 'alice@example.com',
          passwordHash,
          status: 'active',
        }),
      },
    );
    assert.equal(okResult.user.id, userId);
    assert.equal('passwordHash' in okResult.user, false);

    await assert.rejects(
      () =>
        loginUser(
          { email: 'alice@example.com', password: 'WrongPassword!123' },
          {
            jwtConfig: TEST_JWT_CONFIG,
            lookupUserFn: async () => ({
              id: userId,
              name: 'Alice',
              email: 'alice@example.com',
              passwordHash,
              status: 'active',
            }),
          },
        ),
      (err: unknown) =>
        err instanceof AppError &&
        err.statusCode === 401 &&
        err.code === 'INVALID_CREDENTIALS' &&
        err.message === 'Invalid email or password.',
    );

    await assert.rejects(
      () =>
        loginUser(
          { email: 'unknown@example.com', password: 'WrongPassword!123' },
          {
            jwtConfig: TEST_JWT_CONFIG,
            lookupUserFn: async () => null,
          },
        ),
      (err: unknown) =>
        err instanceof AppError &&
        err.statusCode === 401 &&
        err.code === 'INVALID_CREDENTIALS' &&
        err.message === 'Invalid email or password.',
    );
  });

  it('rejects disallowed mass-assignment fields on profile and org onboarding schemas', () => {
    assert.throws(() => updateProfileSchema.parse({ name: 'Alice', role: 'owner' }));
    assert.throws(() => updateProfileSchema.parse({ name: 'Alice', status: 'suspended' }));
    assert.throws(() =>
      createOrganizationSchema.parse({ name: 'Acme', slug: 'acme', role: 'owner' }),
    );
    assert.throws(() =>
      createOrganizationSchema.parse({
        name: 'Acme',
        slug: 'acme',
        id: crypto.randomUUID(),
      }),
    );
  });
});

describe('Phase 2C — JWT Security & Auth Middleware', () => {
  it('rejects expired JWTs and tampered signatures', async () => {
    const userId = crypto.randomUUID();
    const expiredToken = await new SignJWT({ typ: 'access', sid: crypto.randomUUID() })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject(userId)
      .setIssuer(TEST_JWT_CONFIG.issuer)
      .setAudience(TEST_JWT_CONFIG.audience)
      .setJti(crypto.randomUUID())
      .setIssuedAt(Math.floor(Date.now() / 1000) - 600)
      .setExpirationTime(Math.floor(Date.now() / 1000) - 60)
      .sign(new TextEncoder().encode(TEST_JWT_CONFIG.secret));

    const requireAuth = createRequireAuth({ jwtConfig: TEST_JWT_CONFIG });

    // Expired
    const reqExpired = { headers: { authorization: `Bearer ${expiredToken}` } } as Request;
    const mockExpired = createMockNext();
    await requireAuth(reqExpired, {} as Response, mockExpired.next);
    const expiredErr = mockExpired.getError();
    assert.ok(expiredErr instanceof AppError);
    assert.equal(expiredErr.statusCode, 401);
    assert.equal(expiredErr.code, 'INVALID_TOKEN');

    // Wrong signing secret (invalid signature)
    const forgedToken = await signAccessToken(
      { userId, sessionId: crypto.randomUUID() },
      {
        ...TEST_JWT_CONFIG,
        secret: 'different-signing-secret-that-is-also-at-least-32-bytes!',
      },
    );
    const reqForged = { headers: { authorization: `Bearer ${forgedToken.token}` } } as Request;
    const mockForged = createMockNext();
    await requireAuth(reqForged, {} as Response, mockForged.next);
    const forgedErr = mockForged.getError();
    assert.ok(forgedErr instanceof AppError);
    assert.equal(forgedErr.statusCode, 401);
    assert.equal(forgedErr.code, 'INVALID_TOKEN');
  });

  it('rejects identity-only token and manipulated :organizationId route param on requireOrgContext', async () => {
    const userId = crypto.randomUUID();
    const orgAId = crypto.randomUUID();
    const orgBId = crypto.randomUUID();
    const requireOrgContext = createRequireOrgContext({
      jwtConfig: TEST_JWT_CONFIG,
      findMembershipFn: async (orgId, uid) => ({
        organization: {
          id: orgId,
          name: 'Org A',
          slug: 'org-a',
          subscriptionPlan: 'free',
          status: 'active',
          createdAt: new Date(),
          updatedAt: new Date(),
        },
        membership: {
          id: crypto.randomUUID(),
          organizationId: orgId,
          userId: uid,
          role: 'manager',
          joinedAt: new Date(),
        },
      }),
    });

    // Identity-only token rejected
    const identityReq = {
      auth: { userId, tokenType: 'access', tokenId: crypto.randomUUID() },
      params: {},
    } as unknown as Request;
    const mockIdentity = createMockNext();
    await requireOrgContext(identityReq, {} as Response, mockIdentity.next);
    assert.ok(mockIdentity.getError() instanceof AppError);
    assert.equal((mockIdentity.getError() as AppError).code, 'ORG_CONTEXT_REQUIRED');

    // Org A token attempting to access Org B route parameter is rejected
    const mismatchReq = {
      auth: {
        userId,
        tokenType: 'org_access',
        tokenId: crypto.randomUUID(),
        organizationId: orgAId,
      },
      params: { organizationId: orgBId },
    } as unknown as Request;
    const mockMismatch = createMockNext();
    await requireOrgContext(mismatchReq, {} as Response, mockMismatch.next);
    assert.ok(mockMismatch.getError() instanceof AppError);
    assert.equal((mockMismatch.getError() as AppError).code, 'ORG_CONTEXT_MISMATCH');

    // Valid Org A token resolves live role from DB
    const validReq = {
      auth: {
        userId,
        tokenType: 'org_access',
        tokenId: crypto.randomUUID(),
        organizationId: orgAId,
      },
      params: { organizationId: orgAId },
    } as unknown as Request;
    const mockValid = createMockNext();
    await requireOrgContext(validReq, {} as Response, mockValid.next);
    assert.equal(mockValid.getError(), undefined);
    assert.equal(validReq.orgContext?.organizationId, orgAId);
    assert.equal(validReq.orgContext?.role, 'manager');
  });
});

describe('Phase 2C + 2D — Organization Onboarding, Selection & Switching', () => {
  it('assigns creator as owner with a server-generated UUID and issues an org_access token', async () => {
    const userId = crypto.randomUUID();
    const sessionId = crypto.randomUUID();
    let capturedOrgId = '';

    const result = await onboardOrganization(
      { userId, sessionId },
      { name: 'Acme Corp', slug: 'acme-corp' },
      {
        jwtConfig: TEST_JWT_CONFIG,
        createOrgFn: async (data) => {
          capturedOrgId = data.organizationId;
          return {
            organization: {
              id: data.organizationId,
              name: data.name,
              slug: data.slug,
              subscriptionPlan: 'free',
              status: 'active',
              createdAt: new Date(),
              updatedAt: new Date(),
            },
            membership: {
              id: crypto.randomUUID(),
              organizationId: data.organizationId,
              userId: data.ownerUserId,
              role: 'owner',
              joinedAt: new Date(),
            },
          };
        },
      },
    );

    assert.equal(result.organization.id, capturedOrgId);
    assert.equal(result.membership.role, 'owner');
    const verified = await verifyJwtToken(result.orgAccessToken, TEST_JWT_CONFIG);
    assert.equal(verified.tokenType, 'org_access');
    assert.equal(verified.organizationId, capturedOrgId);
    assert.equal(verified.sessionId, sessionId);
  });

  it('denies unauthorized organization selection and isolates org switching tokens', async () => {
    const userId = crypto.randomUUID();
    const orgAId = crypto.randomUUID();
    const orgBId = crypto.randomUUID();
    const orgCId = crypto.randomUUID();
    const identity = { userId, sessionId: crypto.randomUUID() };
    const memberships = new Map<string, 'owner' | 'viewer'>([
      [orgAId, 'owner'],
      [orgBId, 'viewer'],
    ]);

    const deps = {
      jwtConfig: TEST_JWT_CONFIG,
      findMembershipFn: async (orgId: string, uid: string) => {
        const role = memberships.get(orgId);
        if (!role) return null;
        return {
          organization: {
            id: orgId,
            name: orgId === orgAId ? 'Org A' : 'Org B',
            slug: orgId === orgAId ? 'org-a' : 'org-b',
            subscriptionPlan: 'free' as const,
            status: 'active' as const,
            createdAt: new Date(),
            updatedAt: new Date(),
          },
          membership: {
            id: crypto.randomUUID(),
            organizationId: orgId,
            userId: uid,
            role,
            joinedAt: new Date(),
          },
        };
      },
    };

    // Unauthorized org C rejected
    await assert.rejects(
      () => selectOrganization(identity, { organizationId: orgCId }, deps),
      (err: unknown) =>
        err instanceof AppError && err.statusCode === 403 && err.code === 'ORG_ACCESS_DENIED',
    );

    // Switch Org A -> Org B produces a fresh token strictly scoped to Org B (no Org A retained)
    const tokenA = await selectOrganization(identity, { organizationId: orgAId }, deps);
    const tokenB = await selectOrganization(identity, { organizationId: orgBId }, deps);
    const parsedA = await verifyJwtToken(tokenA.orgAccessToken, TEST_JWT_CONFIG);
    const parsedB = await verifyJwtToken(tokenB.orgAccessToken, TEST_JWT_CONFIG);

    assert.equal(parsedA.organizationId, orgAId);
    assert.equal(parsedB.organizationId, orgBId);
    assert.notEqual(parsedA.tokenId, parsedB.tokenId);
    assert.equal(tokenB.membership.role, 'viewer');
  });
});

describe('Phase 2D — RBAC Permission Matrix & Guardrails', () => {
  it('enforces the full 5-role permission matrix accurately', () => {
    assert.equal(getPermissionScope('owner', 'org:update'), 'all');
    assert.equal(getPermissionScope('admin', 'org:update'), 'limited');
    assert.equal(getPermissionScope('manager', 'org:update'), 'none');

    assert.equal(hasPermission('owner', 'members:manage'), true);
    assert.equal(hasPermission('admin', 'members:manage'), true);
    assert.equal(hasPermission('manager', 'members:manage'), false);
    assert.equal(hasPermission('member', 'members:manage'), false);
    assert.equal(hasPermission('viewer', 'members:manage'), false);

    assert.equal(hasPermission('viewer', 'customers:read'), true);
    assert.equal(hasPermission('viewer', 'customers:create'), false);
    assert.equal(hasPermission('member', 'customers:create'), true);
    assert.equal(getPermissionScope('member', 'customers:update'), 'assigned');
    assert.equal(canAccessResource('member', 'customers:update', { isAssigned: false }), false);
    assert.equal(canAccessResource('member', 'customers:update', { isAssigned: true }), true);

    assert.equal(getPermissionScope('manager', 'customers:delete'), 'limited');
    assert.equal(
      canAccessResource('manager', 'customers:delete', { isLimitedAllowed: false }),
      false,
    );
    assert.equal(
      canAccessResource('manager', 'customers:delete', { isLimitedAllowed: true }),
      true,
    );
    assert.equal(hasPermission('member', 'customers:delete'), false);

    assert.equal(getPermissionScope('member', 'deals:manage'), 'assigned');
    assert.equal(canAccessResource('member', 'deals:manage', { isAssigned: false }), false);
    assert.equal(canAccessResource('member', 'deals:manage', { isAssigned: true }), true);

    // Privilege escalation protection
    assert.equal(canManageRole('owner', 'admin'), true);
    assert.equal(canManageRole('owner', 'owner'), true);
    assert.equal(canManageRole('admin', 'owner'), false);
    assert.equal(canManageRole('admin', 'admin'), false);
    assert.equal(canManageRole('admin', 'manager'), true);
    assert.equal(canManageRole('manager', 'member'), false);
  });

  it('prevents admin from modifying organization status on updateCurrentOrganization', async () => {
    const orgId = crypto.randomUUID();
    await assert.rejects(
      () =>
        updateCurrentOrganization(
          orgId,
          'admin',
          { status: 'suspended' },
          {
            updateOrgFn: async () => {
              throw new Error('Should not reach DB');
            },
          },
        ),
      (err: unknown) =>
        err instanceof AppError && err.statusCode === 403 && err.code === 'FORBIDDEN',
    );
  });

  it('denies viewer via requirePermission middleware', () => {
    const middleware = requirePermission('customers:create');
    const req = {
      orgContext: {
        organizationId: crypto.randomUUID(),
        userId: crypto.randomUUID(),
        role: 'viewer',
        membershipId: crypto.randomUUID(),
      },
    } as Request;
    const mock = createMockNext();
    middleware(req, {} as Response, mock.next);
    const err = mock.getError();
    assert.ok(err instanceof AppError);
    assert.equal(err.statusCode, 403);
    assert.equal(err.code, 'FORBIDDEN');
  });

  it('issues distinct org_access tokens without leaking RBAC claims inside JWT', async () => {
    const { token } = await signOrgAccessToken(
      {
        userId: crypto.randomUUID(),
        sessionId: crypto.randomUUID(),
        organizationId: crypto.randomUUID(),
      },
      TEST_JWT_CONFIG,
    );
    const parts = token.split('.');
    assert.equal(parts.length, 3);
    const payload = JSON.parse(Buffer.from(parts[1] ?? '', 'base64url').toString('utf8')) as Record<
      string,
      unknown
    >;
    assert.equal('role' in payload, false);
    assert.equal('permissions' in payload, false);
  });
});
