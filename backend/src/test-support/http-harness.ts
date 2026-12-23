import crypto from 'node:crypto';
import { mock } from 'node:test';
import type * as SessionsRepository from '../modules/auth/sessions.repository.js';
import type * as OrganizationsRepository from '../modules/organizations/organizations.repository.js';
import type {
  OrganizationMembershipRecord,
  OrganizationRecord,
} from '../modules/organizations/organizations.repository.js';
import type { OrganizationRole } from '../modules/rbac/permissions.js';
import type * as UsersRepository from '../modules/users/users.repository.js';
import type { AuthLookupUser, SafeUser } from '../modules/users/users.repository.js';
import { startTestServer, type TestServer } from './http-server.js';
import { signAccessToken, signOrgAccessToken } from '../modules/auth/jwt.js';
import { TEST_JWT_CONFIG, applyOfflineTestEnv } from './offline-env.js';

type StoredUser = SafeUser & { passwordHash: string };

export interface HttpHarness extends TestServer {
  users: Map<string, StoredUser>;
  organizations: Map<string, OrganizationRecord>;
  memberships: OrganizationMembershipRecord[];
  /** Usable sessions: session ID to user ID. Remove one to end it. */
  sessions: Map<string, string>;
  addSession: (userId: string) => string;
  /** Starts a session and signs a token for it, without checking anything. */
  identityToken: (userId: string) => Promise<{ token: string }>;
  organizationToken: (userId: string, organizationId: string) => Promise<{ token: string }>;
  addUser: (input?: Partial<StoredUser>) => StoredUser;
  addOrganization: (input?: Partial<OrganizationRecord>) => OrganizationRecord;
  addMember: (
    organizationId: string,
    userId: string,
    role: OrganizationRole,
  ) => OrganizationMembershipRecord;
}

function uniqueViolation(): Error {
  return Object.assign(new Error('duplicate key value'), { code: '23505' });
}

function toSafeUser({ passwordHash: _passwordHash, ...user }: StoredUser): SafeUser {
  return user;
}

/**
 * Serves the real Express app (routes, middleware, controllers, services) on a loopback port
 * with only the repository layer replaced by in-memory stores.
 *
 * This verifies API authorization. It proves nothing about SQL or RLS, which are covered by
 * the `*.integration.test.ts` suites.
 */
export async function startHttpHarness(env: Record<string, string> = {}): Promise<HttpHarness> {
  applyOfflineTestEnv(env);

  const users = new Map<string, StoredUser>();
  const organizations = new Map<string, OrganizationRecord>();
  const memberships: OrganizationMembershipRecord[] = [];
  const sessions = new Map<string, string>();

  const addSession: HttpHarness['addSession'] = (userId) => {
    const sessionId = crypto.randomUUID();
    sessions.set(sessionId, userId);
    return sessionId;
  };

  const findByEmail = (email: string): StoredUser | undefined =>
    [...users.values()].find((user) => user.email.toLowerCase() === email.toLowerCase());

  const addUser: HttpHarness['addUser'] = (input = {}) => {
    const id = input.id ?? crypto.randomUUID();
    const user: StoredUser = {
      id,
      name: 'Test User',
      email: `${id}@example.test`,
      status: 'active',
      passwordHash: '$argon2id$placeholder',
      createdAt: new Date(),
      updatedAt: new Date(),
      ...input,
    };
    users.set(id, user);
    return user;
  };

  const addOrganization: HttpHarness['addOrganization'] = (input = {}) => {
    const id = input.id ?? crypto.randomUUID();
    const organization: OrganizationRecord = {
      id,
      name: 'Test Organization',
      slug: `org-${id}`,
      subscriptionPlan: 'free',
      status: 'active',
      createdAt: new Date(),
      updatedAt: new Date(),
      ...input,
    };
    organizations.set(id, organization);
    return organization;
  };

  const addMember: HttpHarness['addMember'] = (organizationId, userId, role) => {
    const membership: OrganizationMembershipRecord = {
      id: crypto.randomUUID(),
      organizationId,
      userId,
      role,
      joinedAt: new Date(),
    };
    memberships.push(membership);
    return membership;
  };

  const usersRepository: typeof UsersRepository = {
    lookupUserForAuthByEmail: async (email): Promise<AuthLookupUser | null> => {
      const user = findByEmail(email);
      if (!user) return null;
      const { id, name, passwordHash, status } = user;
      return { id, name, email: user.email, passwordHash, status };
    },
    createUser: async (input) => {
      if (findByEmail(input.email)) throw uniqueViolation();
      return toSafeUser(addUser(input));
    },
    findOwnUserById: async (userId) => {
      const user = users.get(userId);
      return user ? toSafeUser(user) : null;
    },
    updateOwnUserProfile: async (userId, input) => {
      const user = users.get(userId);
      if (!user) return null;
      const owner = input.email === undefined ? undefined : findByEmail(input.email);
      if (owner && owner.id !== userId) throw uniqueViolation();
      Object.assign(user, input);
      return toSafeUser(user);
    },
  };

  const organizationsRepository: typeof OrganizationsRepository = {
    createOrganizationWithOwner: async (input) => {
      if ([...organizations.values()].some((org) => org.slug === input.slug)) {
        throw uniqueViolation();
      }
      const organization = addOrganization({
        id: input.organizationId,
        name: input.name,
        slug: input.slug,
      });
      return { organization, membership: addMember(organization.id, input.ownerUserId, 'owner') };
    },
    listUserOrganizations: async (userId) =>
      memberships.flatMap((membership) => {
        const org = organizations.get(membership.organizationId);
        if (membership.userId !== userId || !org) return [];
        const { name, slug, subscriptionPlan, status } = org;
        const { organizationId, role, joinedAt } = membership;
        return [{ organizationId, name, slug, subscriptionPlan, status, role, joinedAt }];
      }),
    findMembershipInOrganization: async (organizationId, userId) => {
      const organization = organizations.get(organizationId);
      const membership = memberships.find(
        (item) => item.organizationId === organizationId && item.userId === userId,
      );
      return organization && membership ? { organization, membership } : null;
    },
    findUserAccess: async ({ userId, sessionId }, organizationId) => {
      const user = users.get(userId);
      if (!user) return null;
      const organization = organizations.get(organizationId);
      const membership = memberships.find(
        (item) => item.organizationId === organizationId && item.userId === userId,
      );
      return {
        userStatus: user.status,
        isSessionActive: sessions.get(sessionId) === userId,
        resolved: organization && membership ? { organization, membership } : null,
      };
    },
    updateOrganizationInTenant: async (organizationId, updates) => {
      const organization = organizations.get(organizationId);
      return organization ? Object.assign(organization, updates) : null;
    },
    listOrganizationMembers: async (organizationId) =>
      memberships.filter((item) => item.organizationId === organizationId),
  };

  // Signing in needs a session store; sessions themselves are tested on PostgreSQL.
  const sessionsRepository: Omit<typeof SessionsRepository, 'isActiveSessionOfUser'> = {
    createRefreshSession: async ({ userId, sessionId }) => {
      sessions.set(sessionId, userId);
      return { expiresAt: new Date(Date.now() + 60_000) };
    },
    findSessionAccess: async ({ userId, sessionId }) => {
      const user = users.get(userId);
      return user
        ? { userStatus: user.status, isSessionActive: sessions.get(sessionId) === userId }
        : null;
    },
    rotateRefreshSession: async () => ({ status: 'unknown' }),
    revokeRefreshSession: async () => {},
  };

  mock.module(new URL('../modules/auth/sessions.repository.ts', import.meta.url).href, {
    namedExports: sessionsRepository,
  });
  mock.module(new URL('../modules/users/users.repository.ts', import.meta.url).href, {
    namedExports: usersRepository,
  });
  mock.module(
    new URL('../modules/organizations/organizations.repository.ts', import.meta.url).href,
    { namedExports: organizationsRepository },
  );

  const server = await startTestServer();

  return {
    users,
    organizations,
    memberships,
    sessions,
    addSession,
    identityToken: (userId) =>
      signAccessToken({ userId, sessionId: addSession(userId) }, TEST_JWT_CONFIG),
    organizationToken: (userId, organizationId) =>
      signOrgAccessToken(
        { userId, sessionId: addSession(userId), organizationId },
        TEST_JWT_CONFIG,
      ),
    addUser,
    addOrganization,
    addMember,
    request: server.request,
    close: async () => {
      await server.close();
      mock.reset();
    },
  };
}
