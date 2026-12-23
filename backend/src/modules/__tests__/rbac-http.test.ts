import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, beforeEach, describe, it } from 'node:test';
import type { Request, Response } from 'express';
import type { AppError } from '../../common/app-error.js';
import { requirePermission } from '../../middleware/rbac.js';
import { startHttpHarness, type HttpHarness } from '../../test-support/http-harness.js';
import { TEST_JWT_CONFIG } from '../../test-support/offline-env.js';
import { signAccessToken, signOrgAccessToken } from '../auth/jwt.js';
import {
  canAccessResource,
  canManageRole,
  getPermissionScope,
  ORGANIZATION_ROLES,
  PERMISSIONS,
  type OrganizationRole,
  type Permission,
  type PermissionScope,
} from '../rbac/permissions.js';

/**
 * Written out independently of the implementation so that any change to who may do what
 * fails here and has to be made deliberately. Order: owner, admin, manager, member, viewer.
 */
const EXPECTED: Record<Permission, [string, string, string, string, string]> = {
  'org:read': ['all', 'all', 'all', 'all', 'all'],
  'org:update': ['all', 'limited', 'none', 'none', 'none'],
  'org:manage_billing': ['all', 'none', 'none', 'none', 'none'],
  'org:delete': ['all', 'none', 'none', 'none', 'none'],
  'members:read': ['all', 'all', 'all', 'all', 'all'],
  'members:manage': ['all', 'all', 'none', 'none', 'none'],
  'customers:read': ['all', 'all', 'all', 'all', 'all'],
  'customers:create': ['all', 'all', 'all', 'all', 'none'],
  'customers:update': ['all', 'all', 'all', 'assigned', 'none'],
  'customers:delete': ['all', 'all', 'limited', 'none', 'none'],
  'deals:read': ['all', 'all', 'all', 'all', 'all'],
  'deals:manage': ['all', 'all', 'all', 'assigned', 'none'],
  'deals:delete': ['all', 'all', 'limited', 'none', 'none'],
  'activities:read': ['all', 'all', 'all', 'all', 'all'],
  'activities:manage': ['all', 'all', 'all', 'assigned', 'none'],
  'notes:read': ['all', 'all', 'all', 'all', 'all'],
  'notes:manage': ['all', 'all', 'all', 'assigned', 'none'],
};
const ROLE_ORDER = ['owner', 'admin', 'manager', 'member', 'viewer'] as const;

describe('Permission matrix', () => {
  it('covers exactly the existing roles and permissions', () => {
    assert.deepEqual([...ORGANIZATION_ROLES], [...ROLE_ORDER]);
    assert.deepEqual([...PERMISSIONS].sort(), Object.keys(EXPECTED).sort());
  });

  ROLE_ORDER.forEach((role, index) => {
    it(`grants ${role} exactly the expected scopes, record access, and route access`, () => {
      for (const permission of PERMISSIONS) {
        const scope = EXPECTED[permission][index] as PermissionScope;
        const label = `${role} ${permission}`;
        assert.equal(getPermissionScope(role, permission), scope, label);

        // Without an explicit condition, "limited" and "assigned" must be denied.
        assert.equal(canAccessResource(role, permission), scope === 'all', label);
        assert.equal(
          canAccessResource(role, permission, { isAssigned: true }),
          scope === 'all' || scope === 'assigned',
          label,
        );
        assert.equal(
          canAccessResource(role, permission, { isLimitedAllowed: true }),
          scope === 'all' || scope === 'limited',
          label,
        );

        let error: AppError | undefined;
        const req = { orgContext: { role } } as unknown as Request;
        requirePermission(permission)(req, {} as Response, (err?: unknown) => {
          error = err as AppError | undefined;
        });
        assert.equal(error?.code, scope === 'none' ? 'FORBIDDEN' : undefined, label);
      }
    });
  });

  it('allows managing only the expected target roles', () => {
    const expected: Record<OrganizationRole, OrganizationRole[]> = {
      owner: ['owner', 'admin', 'manager', 'member', 'viewer'],
      admin: ['manager', 'member', 'viewer'],
      manager: [],
      member: [],
      viewer: [],
    };
    for (const actor of ROLE_ORDER) {
      const manageable = ROLE_ORDER.filter((target) => canManageRole(actor, target));
      assert.deepEqual(manageable, expected[actor], actor);
    }
  });
});

describe('Organization routes', () => {
  const CURRENT = '/api/v1/organizations/current';
  const MEMBERS = `${CURRENT}/members`;
  const SELECT = '/api/v1/organizations/select';

  let api: HttpHarness;
  before(async () => {
    api = await startHttpHarness();
  });
  after(() => api.close());
  beforeEach(() => {
    api.users.clear();
    api.organizations.clear();
    api.memberships.length = 0;
  });

  async function setup(role: OrganizationRole) {
    const user = api.addUser();
    const org = api.addOrganization({ name: 'Original' });
    const membership = api.addMember(org.id, user.id, role);
    const { token } = await signOrgAccessToken(
      { userId: user.id, organizationId: org.id },
      TEST_JWT_CONFIG,
    );
    return { user, org, membership, token };
  }
  const patch = (token: string, body: unknown) =>
    api.request(CURRENT, { method: 'PATCH', token, body });

  const updateAccess: Record<OrganizationRole, { name: number; status: number }> = {
    owner: { name: 200, status: 200 },
    admin: { name: 200, status: 403 },
    manager: { name: 403, status: 403 },
    member: { name: 403, status: 403 },
    viewer: { name: 403, status: 403 },
  };
  for (const role of ROLE_ORDER) {
    it(`lets ${role} read the organization and members, and update only what is allowed`, async () => {
      const { org, token } = await setup(role);
      const expected = updateAccess[role];

      const current = await api.request(CURRENT, { token });
      assert.equal(current.status, 200);
      assert.equal(current.body.membership.role, role);
      assert.equal((await api.request(MEMBERS, { token })).status, 200);

      assert.equal((await patch(token, { name: 'Renamed' })).status, expected.name);
      assert.equal(org.name, expected.name === 200 ? 'Renamed' : 'Original');
      assert.equal((await patch(token, { status: 'archived' })).status, expected.status);
      assert.equal(org.status, expected.status === 200 ? 'archived' : 'active');
    });
  }

  it('does not let any role change the subscription plan', async () => {
    for (const role of ROLE_ORDER) {
      const { org, token } = await setup(role);
      const res = await patch(token, { name: 'Renamed', subscriptionPlan: 'enterprise' });
      assert.equal(res.status, updateAccess[role].name === 200 ? 400 : 403, role);
      assert.equal(org.subscriptionPlan, 'free');
      assert.equal(org.name, 'Original');
    }
  });

  it('applies role changes and membership removal to tokens already issued', async () => {
    const { membership, token } = await setup('owner');
    assert.equal((await patch(token, { name: 'First' })).status, 200);

    membership.role = 'viewer';
    assert.equal((await patch(token, { name: 'Second' })).status, 403);

    api.memberships.length = 0;
    const res = await api.request(CURRENT, { token });
    assert.equal(res.status, 403);
    assert.equal(res.body.error.code, 'ORG_ACCESS_DENIED');
  });

  it('denies suspended and archived organizations', async () => {
    const { user, org, token } = await setup('owner');
    const identity = await signAccessToken(user.id, TEST_JWT_CONFIG);
    for (const status of ['suspended', 'archived'] as const) {
      org.status = status;
      assert.equal((await api.request(CURRENT, { token })).status, 403);
      const selection = await api.request(SELECT, {
        method: 'POST',
        token: identity.token,
        body: { organizationId: org.id },
      });
      assert.equal(selection.status, 403);
      assert.equal(selection.body.orgAccessToken, undefined);
    }
  });

  it('requires an organization token, not just an identity token', async () => {
    const { user } = await setup('owner');
    const { token } = await signAccessToken(user.id, TEST_JWT_CONFIG);
    const res = await api.request(CURRENT, { token });
    assert.equal(res.status, 403);
    assert.equal(res.body.error.code, 'ORG_CONTEXT_REQUIRED');
  });

  it('denies organizations the user does not belong to, even with a correctly signed token', async () => {
    const alice = await setup('owner');
    const bob = await setup('owner');
    const identity = await signAccessToken(alice.user.id, TEST_JWT_CONFIG);

    for (const organizationId of [bob.org.id, crypto.randomUUID()]) {
      const selection = await api.request(SELECT, {
        method: 'POST',
        token: identity.token,
        body: { organizationId },
      });
      assert.equal(selection.status, 403);
      assert.equal(selection.body.error.code, 'ORG_ACCESS_DENIED');
    }

    const { token } = await signOrgAccessToken(
      { userId: alice.user.id, organizationId: bob.org.id },
      TEST_JWT_CONFIG,
    );
    assert.equal((await api.request(CURRENT, { token })).status, 403);
    assert.equal((await api.request(MEMBERS, { token })).status, 403);
    assert.equal((await patch(token, { name: 'Hijacked' })).status, 403);
    assert.equal(bob.org.name, 'Original');
  });

  it('ignores or rejects organization IDs supplied by the client', async () => {
    const alice = await setup('owner');
    const bob = await setup('owner');
    const headers = { 'x-organization-id': bob.org.id };

    const current = await api.request(`${CURRENT}?organizationId=${bob.org.id}`, {
      token: alice.token,
      headers,
    });
    assert.equal(current.body.organization.id, alice.org.id);

    const members = await api.request(`${MEMBERS}?organizationId=${bob.org.id}`, {
      token: alice.token,
      headers,
    });
    assert.deepEqual(
      members.body.members.map((member: { userId: string }) => member.userId),
      [alice.user.id],
    );

    const update = await patch(alice.token, { name: 'Hijacked', organizationId: bob.org.id });
    assert.equal(update.status, 400);
    assert.equal(bob.org.name, 'Original');
  });

  it('lists only the caller’s organizations and makes a new organization’s creator its owner', async () => {
    const alice = await setup('viewer');
    await setup('owner');
    const { token } = await signAccessToken(alice.user.id, TEST_JWT_CONFIG);

    const created = await api.request('/api/v1/organizations', {
      method: 'POST',
      token,
      body: { name: 'New Org', slug: 'new-org' },
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.membership.userId, alice.user.id);
    assert.equal(created.body.membership.role, 'owner');

    const list = await api.request('/api/v1/organizations', { token });
    assert.deepEqual(
      list.body.organizations.map((org: { organizationId: string }) => org.organizationId),
      [alice.org.id, created.body.organization.id],
    );
  });
});
