import type { ActivityStatus } from '../../common/activity-options.js';
import { AppError } from '../../common/app-error.js';
import { toPagination, type Pagination } from '../../common/pagination.js';
import { isForeignKeyViolation } from '../../db/errors.js';
import type { Activity } from '../../db/schema/index.js';
import { withTenantTransaction, type TenantTransaction } from '../../db/tenant.js';
import type { OrganizationContext } from '../../types/express.js';
import {
  assertAssociations,
  changeAssociations,
  isSameAssociation,
  mapAssociationViolations,
} from '../associations/associations.js';
import { assertCanAssign, invalidAssignee, resolveAssigneeFilter } from '../rbac/assignment.js';
import { canAccessResource, getPermissionScope } from '../rbac/permissions.js';
import {
  deleteActivityRow,
  findActivity,
  insertActivity,
  listActivities,
  lockActivity,
  updateActivityRow,
  type ActivityDetails,
} from './activities.repository.js';
import type {
  CreateActivityInput,
  ListActivitiesQuery,
  UpdateActivityInput,
} from './activities.schema.js';

const activityNotFound = (): AppError =>
  new AppError(404, 'ACTIVITY_NOT_FOUND', 'Activity not found.');

/** The keys in PostgreSQL also cover a record that disappears between the check and the write. */
async function mapReferenceViolations<T>(operation: Promise<T>): Promise<T> {
  try {
    return await mapAssociationViolations('activities', operation);
  } catch (error) {
    throw isForeignKeyViolation(error, 'activities_org_assignee_fk') ? invalidAssignee() : error;
  }
}

/** Completing sets the time, once; anything else has none. Clients cannot choose it. */
const completion = (status: ActivityStatus, current: Date | null = null): Date | null =>
  status === 'completed' ? (current ?? new Date()) : null;

/**
 * Locks an activity of the active organization, after checking that the user may change it. An
 * activity of another organization looks like one that does not exist.
 */
async function lockActivityForEditing(
  tx: TenantTransaction,
  { organizationId, userId, role }: OrganizationContext,
  id: string,
): Promise<Activity> {
  const activity = await lockActivity(tx, organizationId, id);
  if (!activity) {
    throw activityNotFound();
  }
  const isAssigned = activity.assignedTo === userId;
  if (!canAccessResource(role, 'activities:manage', { isAssigned })) {
    throw new AppError(
      403,
      'FORBIDDEN',
      'You can change only activities that are assigned to you.',
    );
  }
  return activity;
}

async function readActivity(
  tx: TenantTransaction,
  organizationId: string,
  id: string,
): Promise<ActivityDetails> {
  const activity = await findActivity(tx, organizationId, id);
  if (!activity) {
    throw activityNotFound();
  }
  return activity;
}

export async function getActivities(
  { organizationId, userId }: OrganizationContext,
  { page, pageSize, sort, order, assignedTo, ...query }: ListActivitiesQuery,
): Promise<{ activities: ActivityDetails[]; pagination: Pagination }> {
  const filters = { ...query, assignedTo: resolveAssigneeFilter(assignedTo, userId) };
  const { rows, total } = await withTenantTransaction(organizationId, (tx) =>
    listActivities(tx, organizationId, filters, { sort, order }, { page, pageSize }),
  );
  return { activities: rows, pagination: toPagination({ page, pageSize }, total) };
}

export async function getActivity(
  { organizationId }: OrganizationContext,
  id: string,
): Promise<ActivityDetails> {
  return withTenantTransaction(organizationId, (tx) => readActivity(tx, organizationId, id));
}

export async function createActivity(
  context: OrganizationContext,
  input: CreateActivityInput,
): Promise<ActivityDetails> {
  const { organizationId, userId, role } = context;
  // Otherwise members would create activities that they cannot complete afterwards.
  const defaultAssignee = getPermissionScope(role, 'activities:manage') === 'all' ? null : userId;
  const assignedTo = input.assignedTo === undefined ? defaultAssignee : input.assignedTo;
  const { customerId, contactId = null, dealId = null, status = 'pending' } = input;

  return mapReferenceViolations(
    withTenantTransaction(organizationId, async (tx) => {
      await assertCanAssign(tx, context, 'activities:manage', assignedTo);
      await assertAssociations(tx, organizationId, { customerId, contactId, dealId });
      const { id } = await insertActivity(tx, {
        ...input,
        status,
        completedAt: completion(status),
        assignedTo,
        organizationId,
      });
      return readActivity(tx, organizationId, id);
    }),
  );
}

export async function updateActivity(
  context: OrganizationContext,
  id: string,
  input: UpdateActivityInput,
): Promise<ActivityDetails> {
  const { organizationId } = context;
  return mapReferenceViolations(
    withTenantTransaction(organizationId, async (tx) => {
      const activity = await lockActivityForEditing(tx, context, id);
      if (input.assignedTo !== undefined && input.assignedTo !== activity.assignedTo) {
        await assertCanAssign(tx, context, 'activities:manage', input.assignedTo);
      }
      const associations = changeAssociations(activity, input);
      if (!isSameAssociation(activity, associations)) {
        await assertAssociations(tx, organizationId, associations);
      }
      const status = input.status ?? activity.status;
      await updateActivityRow(tx, organizationId, id, {
        ...input,
        ...associations,
        status,
        completedAt: completion(status, activity.completedAt),
      });
      return readActivity(tx, organizationId, id);
    }),
  );
}

export async function deleteActivity(context: OrganizationContext, id: string): Promise<void> {
  await withTenantTransaction(context.organizationId, async (tx) => {
    await lockActivityForEditing(tx, context, id);
    await deleteActivityRow(tx, context.organizationId, id);
  });
}
