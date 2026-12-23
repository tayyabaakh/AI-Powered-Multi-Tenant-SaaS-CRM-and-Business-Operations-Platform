import { and, eq } from 'drizzle-orm';
import { AppError } from '../../common/app-error.js';
import { organizationMembers } from '../../db/schema/index.js';
import type { TenantTransaction } from '../../db/tenant.js';
import type { OrganizationContext } from '../../types/express.js';
import { getPermissionScope, type Permission } from './permissions.js';

/** Does not say whether the person exists elsewhere. */
export const invalidAssignee = (): AppError =>
  new AppError(400, 'VALIDATION_ERROR', 'Request validation failed.', {
    fieldErrors: { assignedTo: ['Choose a member of this organization'] },
  });

async function isOrganizationMember(
  tx: TenantTransaction,
  organizationId: string,
  userId: string,
): Promise<boolean> {
  const rows = await tx
    .select({ id: organizationMembers.id })
    .from(organizationMembers)
    .where(
      and(
        eq(organizationMembers.organizationId, organizationId),
        eq(organizationMembers.userId, userId),
      ),
    );
  return rows.length > 0;
}

/** What a filter by assignee means for this user. `null`: records without an assignee. */
export const resolveAssigneeFilter = (
  filter: string | undefined,
  userId: string,
): string | null | undefined =>
  filter === 'me' ? userId : filter === 'unassigned' ? null : filter;

const EDIT_PERMISSIONS = {
  'customers:update': 'customers',
  'deals:manage': 'deals',
  'activities:manage': 'activities',
} as const satisfies Partial<Record<Permission, string>>;

/** Those who may edit only what is assigned to them may also assign only to themselves. */
export async function assertCanAssign(
  tx: TenantTransaction,
  { organizationId, userId, role }: OrganizationContext,
  editPermission: keyof typeof EDIT_PERMISSIONS,
  assignee: string | null,
): Promise<void> {
  if (getPermissionScope(role, editPermission) !== 'all' && assignee !== userId) {
    throw new AppError(
      403,
      'ASSIGNMENT_FORBIDDEN',
      `Your role can assign ${EDIT_PERMISSIONS[editPermission]} only to yourself.`,
    );
  }
  if (assignee !== null && !(await isOrganizationMember(tx, organizationId, assignee))) {
    throw invalidAssignee();
  }
}
