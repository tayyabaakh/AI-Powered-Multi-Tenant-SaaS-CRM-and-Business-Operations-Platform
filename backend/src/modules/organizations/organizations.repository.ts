import { and, eq, sql } from 'drizzle-orm';
import type { AppDatabase } from '../../db/client.js';
import {
  organizationMembers,
  organizations,
  refreshSessions,
  users,
} from '../../db/schema/index.js';
import {
  withMembershipTransaction,
  withTenantTransaction,
  withUserTransaction,
  type TenantTransaction,
} from '../../db/tenant.js';
import type { SessionIdentity } from '../auth/jwt.js';
import { isActiveSessionOfUser, type SessionAccess } from '../auth/sessions.repository.js';
import type { OrganizationRole } from '../rbac/permissions.js';

export interface OrganizationRecord {
  id: string;
  name: string;
  slug: string;
  subscriptionPlan: 'free' | 'starter' | 'growth' | 'enterprise';
  status: 'active' | 'suspended' | 'archived';
  createdAt: Date;
  updatedAt: Date;
}

export interface OrganizationMembershipRecord {
  id: string;
  organizationId: string;
  userId: string;
  role: OrganizationRole;
  joinedAt: Date;
}

export interface ResolvedMembership {
  organization: OrganizationRecord;
  membership: OrganizationMembershipRecord;
}

export interface UserAccess extends SessionAccess {
  /** Null when the user is not a member of the organization. */
  resolved: ResolvedMembership | null;
}

export interface UserOrganizationSummary {
  organizationId: string;
  name: string;
  slug: string;
  subscriptionPlan: 'free' | 'starter' | 'growth' | 'enterprise';
  status: 'active' | 'suspended' | 'archived';
  role: OrganizationRole;
  joinedAt: Date;
}

export interface OrganizationMemberListItem {
  id: string;
  organizationId: string;
  userId: string;
  role: OrganizationRole;
  joinedAt: Date;
}

/**
 * Atomically creates an organization and its initial `owner` membership.
 * Generates/uses the caller-provided server UUID and sets transaction-local
 * `app.current_org_id` BEFORE inserting into RLS-protected tables.
 */
export async function createOrganizationWithOwner(
  input: {
    organizationId: string;
    name: string;
    slug: string;
    ownerUserId: string;
  },
  db?: AppDatabase,
): Promise<{ organization: OrganizationRecord; membership: OrganizationMembershipRecord }> {
  return withTenantTransaction(
    input.organizationId,
    async (tx: TenantTransaction) => {
      const [organization] = await tx
        .insert(organizations)
        .values({
          id: input.organizationId,
          name: input.name,
          slug: input.slug,
        })
        .returning();

      if (!organization) {
        throw new Error('Organization creation returned no row');
      }

      const [membership] = await tx
        .insert(organizationMembers)
        .values({
          organizationId: input.organizationId,
          userId: input.ownerUserId,
          role: 'owner',
        })
        .returning();

      if (!membership) {
        throw new Error('Owner membership creation returned no row');
      }

      return { organization, membership };
    },
    db,
  );
}

/**
 * Lists all organizations the authenticated user belongs to using the narrowly scoped
 * SECURITY DEFINER function `public.auth_list_user_organizations()` inside a user-scoped
 * transaction (`app.current_user_id` checked inside SQL).
 */
export async function listUserOrganizations(
  userId: string,
  db?: AppDatabase,
): Promise<UserOrganizationSummary[]> {
  return withUserTransaction(
    userId,
    async (tx: TenantTransaction) => {
      const result = await tx.execute<{
        organization_id: string;
        name: string;
        slug: string;
        subscription_plan: UserOrganizationSummary['subscriptionPlan'];
        status: UserOrganizationSummary['status'];
        role: OrganizationRole;
        joined_at: Date;
      }>(sql`
        SELECT organization_id, name, slug, subscription_plan, status, role, joined_at
        FROM public.auth_list_user_organizations(${userId}::uuid)
      `);

      return result.rows.map((row) => ({
        organizationId: row.organization_id,
        name: row.name,
        slug: row.slug,
        subscriptionPlan: row.subscription_plan,
        status: row.status,
        role: row.role,
        joinedAt: row.joined_at,
      }));
    },
    db,
  );
}

/**
 * Verifies membership for `(organizationId, userId)` inside a tenant-scoped
 * transaction (`app.current_org_id = organizationId`).
 */
export async function findMembershipInOrganization(
  organizationId: string,
  userId: string,
  db?: AppDatabase,
): Promise<ResolvedMembership | null> {
  return withTenantTransaction(
    organizationId,
    async (tx: TenantTransaction) => {
      const [resolved] = await tx
        .select({ organization: organizations, membership: organizationMembers })
        .from(organizationMembers)
        .innerJoin(organizations, eq(organizations.id, organizationMembers.organizationId))
        .where(
          and(
            eq(organizationMembers.organizationId, organizationId),
            eq(organizationMembers.userId, userId),
          ),
        );

      return resolved ?? null;
    },
    db,
  );
}

/**
 * Reads the user's account status, whether their session is still usable, and their membership
 * of one organization in a single query, so authenticating an organization-scoped request takes one transaction instead of two.
 * Returns null when the user does not exist.
 */
export async function findUserAccess(
  identity: SessionIdentity,
  organizationId: string,
  db?: AppDatabase,
): Promise<UserAccess | null> {
  const { userId, sessionId } = identity;
  return withMembershipTransaction(
    userId,
    organizationId,
    async (tx: TenantTransaction) => {
      const [row] = await tx
        .select({
          userStatus: users.status,
          activeTokenId: refreshSessions.id,
          organization: organizations,
          membership: organizationMembers,
        })
        .from(users)
        .leftJoin(refreshSessions, isActiveSessionOfUser(sessionId))
        .leftJoin(
          organizationMembers,
          and(
            eq(organizationMembers.userId, users.id),
            eq(organizationMembers.organizationId, organizationId),
          ),
        )
        .leftJoin(organizations, eq(organizations.id, organizationMembers.organizationId))
        .where(eq(users.id, userId));

      if (!row) {
        return null;
      }

      const { userStatus, activeTokenId, organization, membership } = row;
      return {
        userStatus,
        isSessionActive: activeTokenId !== null,
        resolved: organization && membership ? { organization, membership } : null,
      };
    },
    db,
  );
}

/**
 * Updates the active organization inside a tenant-scoped RLS transaction.
 */
export async function updateOrganizationInTenant(
  organizationId: string,
  updates: Partial<Pick<typeof organizations.$inferInsert, 'name' | 'slug' | 'status'>>,
  db?: AppDatabase,
): Promise<OrganizationRecord | null> {
  return withTenantTransaction(
    organizationId,
    async (tx: TenantTransaction) => {
      const [updated] = await tx
        .update(organizations)
        .set(updates)
        .where(eq(organizations.id, organizationId))
        .returning();

      return updated ?? null;
    },
    db,
  );
}

/**
 * Lists membership records strictly within the active organization context.
 * Intentionally does NOT join `users` password hashes or sensitive identity columns.
 */
export async function listOrganizationMembers(
  organizationId: string,
  db?: AppDatabase,
): Promise<OrganizationMemberListItem[]> {
  return withTenantTransaction(
    organizationId,
    async (tx: TenantTransaction) => {
      return tx
        .select({
          id: organizationMembers.id,
          organizationId: organizationMembers.organizationId,
          userId: organizationMembers.userId,
          role: organizationMembers.role,
          joinedAt: organizationMembers.joinedAt,
        })
        .from(organizationMembers)
        .where(eq(organizationMembers.organizationId, organizationId));
    },
    db,
  );
}
