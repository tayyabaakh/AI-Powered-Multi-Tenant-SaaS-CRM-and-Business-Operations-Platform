import { AppError } from '../../common/app-error.js';
import { isClosedStage, type DealStage } from '../../common/deal-pipeline.js';
import { toPagination, type Pagination } from '../../common/pagination.js';
import { isForeignKeyViolation } from '../../db/errors.js';
import type { Deal, DealStageChange } from '../../db/schema/index.js';
import { withTenantTransaction, type TenantTransaction } from '../../db/tenant.js';
import type { OrganizationContext } from '../../types/express.js';
import { clearContactsOfDeal } from '../activities/activities.repository.js';
import {
  assertAssociations,
  changeAssociations,
  isSameAssociation,
  mapAssociationViolations,
} from '../associations/associations.js';
import { assertCanAssign, invalidAssignee, resolveAssigneeFilter } from '../rbac/assignment.js';
import { canAccessResource, getPermissionScope } from '../rbac/permissions.js';
import { applyPipelineChange } from './deal-stage.js';
import {
  deleteDealRow,
  findDeal,
  insertDeal,
  insertStageChange,
  listDeals,
  listStageChanges,
  lockDeal,
  summarizeDeals,
  updateDealRow,
  type CurrencySummary,
  type DealDetails,
  type DealFilters,
} from './deals.repository.js';
import type {
  CreateDealInput,
  DealFilterQuery,
  ListDealsQuery,
  UpdateDealInput,
} from './deals.schema.js';

/** More than any real deal goes through; the rest stays in the database. */
const MAX_STAGE_CHANGES = 100;

const dealNotFound = (): AppError => new AppError(404, 'DEAL_NOT_FOUND', 'Deal not found.');

/** The keys in PostgreSQL also cover a record that disappears between the check and the write. */
async function mapReferenceViolations<T>(operation: Promise<T>): Promise<T> {
  try {
    return await mapAssociationViolations('deals', operation);
  } catch (error) {
    throw isForeignKeyViolation(error, 'deals_org_assignee_fk') ? invalidAssignee() : error;
  }
}

/** Closed deals are final, except for those who may reopen them. Also covers won to lost. */
function assertCanLeaveStage({ role }: OrganizationContext, from: DealStage): void {
  if (!isClosedStage(from)) return;
  if (canAccessResource(role, 'deals:reopen', { isLimitedAllowed: from !== 'closed_won' })) return;
  throw new AppError(
    403,
    'DEAL_REOPEN_FORBIDDEN',
    from === 'closed_won'
      ? 'Only an owner or admin can change the stage of a won deal.'
      : 'This deal is closed. Only a manager, admin or owner can reopen it.',
  );
}

/**
 * Locks a deal of the active organization, after checking that the user may edit it. A deal of
 * another organization looks like one that does not exist.
 */
async function lockDealForEditing(
  tx: TenantTransaction,
  { organizationId, userId, role }: OrganizationContext,
  id: string,
): Promise<Deal> {
  const deal = await lockDeal(tx, organizationId, id);
  if (!deal) {
    throw dealNotFound();
  }
  if (!canAccessResource(role, 'deals:manage', { isAssigned: deal.assignedTo === userId })) {
    throw new AppError(403, 'FORBIDDEN', 'You can change only deals that are assigned to you.');
  }
  return deal;
}

async function readDeal(
  tx: TenantTransaction,
  organizationId: string,
  id: string,
): Promise<DealDetails> {
  const deal = await findDeal(tx, organizationId, id);
  if (!deal) {
    throw dealNotFound();
  }
  return deal;
}

const toFilters = (query: DealFilterQuery, userId: string): DealFilters => {
  const { assignedTo, ...filters } = query;
  return { ...filters, assignedTo: resolveAssigneeFilter(assignedTo, userId) };
};

export async function getDeals(
  { organizationId, userId }: OrganizationContext,
  query: ListDealsQuery,
): Promise<{ deals: DealDetails[]; pagination: Pagination }> {
  const { rows, total } = await withTenantTransaction(organizationId, (tx) =>
    listDeals(tx, organizationId, toFilters(query, userId), query, query),
  );
  return { deals: rows, pagination: toPagination(query, total) };
}

export async function getDealSummary(
  { organizationId, userId }: OrganizationContext,
  query: DealFilterQuery,
): Promise<CurrencySummary[]> {
  return withTenantTransaction(organizationId, (tx) =>
    summarizeDeals(tx, organizationId, toFilters(query, userId)),
  );
}

export async function getDeal(
  { organizationId }: OrganizationContext,
  id: string,
): Promise<{ deal: DealDetails; stageChanges: DealStageChange[] }> {
  return withTenantTransaction(organizationId, async (tx) => ({
    deal: await readDeal(tx, organizationId, id),
    stageChanges: await listStageChanges(tx, organizationId, id, MAX_STAGE_CHANGES),
  }));
}

export async function createDeal(
  context: OrganizationContext,
  input: CreateDealInput,
): Promise<DealDetails> {
  const { organizationId, userId, role } = context;
  // Otherwise members would create deals that they cannot edit afterwards.
  const defaultAssignee = getPermissionScope(role, 'deals:manage') === 'all' ? null : userId;
  const assignedTo = input.assignedTo === undefined ? defaultAssignee : input.assignedTo;
  const pipeline = applyPipelineChange(null, input);

  return mapReferenceViolations(
    withTenantTransaction(organizationId, async (tx) => {
      await assertCanAssign(tx, context, 'deals:manage', assignedTo);
      const { customerId, contactId = null } = input;
      await assertAssociations(tx, organizationId, { customerId, contactId, dealId: null });
      const { id: dealId, stage: toStage } = await insertDeal(tx, {
        ...input,
        ...pipeline,
        assignedTo,
        organizationId,
        createdBy: userId,
      });
      await insertStageChange(tx, { organizationId, dealId, toStage, changedBy: userId });
      return readDeal(tx, organizationId, dealId);
    }),
  );
}

/** Also moves the deal between stages, with the same rules as the route that does only that. */
export async function updateDeal(
  context: OrganizationContext,
  id: string,
  input: UpdateDealInput,
): Promise<DealDetails> {
  const { organizationId, userId } = context;
  return mapReferenceViolations(
    withTenantTransaction(organizationId, async (tx) => {
      const deal = await lockDealForEditing(tx, context, id);
      const pipeline = applyPipelineChange(deal, input);
      const hasMoved = pipeline.stage !== deal.stage;
      if (hasMoved) {
        assertCanLeaveStage(context, deal.stage);
      }
      if (input.assignedTo !== undefined && input.assignedTo !== deal.assignedTo) {
        await assertCanAssign(tx, context, 'deals:manage', input.assignedTo);
      }

      const before = { customerId: deal.customerId, contactId: deal.contactId, dealId: null };
      const after = changeAssociations(before, input);
      if (!isSameAssociation(before, after)) {
        await assertAssociations(tx, organizationId, after);
      }
      const { customerId, contactId } = after;
      if (customerId !== deal.customerId) {
        // A foreign key moves its activities and notes along. Their contacts stay behind.
        await clearContactsOfDeal(tx, organizationId, id);
      }

      await updateDealRow(tx, organizationId, id, { ...input, ...pipeline, customerId, contactId });
      if (hasMoved) {
        await insertStageChange(tx, {
          organizationId,
          dealId: id,
          fromStage: deal.stage,
          toStage: pipeline.stage,
          changedBy: userId,
        });
      }
      return readDeal(tx, organizationId, id);
    }),
  );
}

/** Deletes a deal with its stage history, activities and notes. Its customer stays. */
export async function deleteDeal(context: OrganizationContext, id: string): Promise<void> {
  const { organizationId, role } = context;
  await withTenantTransaction(organizationId, async (tx) => {
    const deal = await lockDeal(tx, organizationId, id);
    if (!deal) {
      throw dealNotFound();
    }
    const isLimitedAllowed = deal.stage !== 'closed_won';
    if (!canAccessResource(role, 'deals:delete', { isLimitedAllowed })) {
      throw new AppError(
        403,
        'WON_DEAL_PROTECTED',
        'This deal is won, so only an owner or admin can delete it.',
      );
    }
    await deleteDealRow(tx, organizationId, id);
  });
}
