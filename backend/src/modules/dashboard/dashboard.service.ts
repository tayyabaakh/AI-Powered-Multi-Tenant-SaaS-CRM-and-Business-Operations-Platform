import { DEAL_STAGES, type DealStage } from '../../common/deal-pipeline.js';
import type { Customer } from '../../db/schema/index.js';
import { withTenantTransaction } from '../../db/tenant.js';
import type { OrganizationContext } from '../../types/express.js';
import {
  countDueActivities,
  findActivities,
  type ActivityDetails,
} from '../activities/activities.repository.js';
import { countContacts } from '../contacts/contacts.repository.js';
import { countCustomers, findCustomers } from '../customers/customers.repository.js';
import {
  findDeals,
  summarizeDeals,
  summarizeStages,
  type CurrencySummary,
  type DealDetails,
  type StageSummary,
} from '../deals/deals.repository.js';
import { resolveAssigneeFilter } from '../rbac/assignment.js';
import type { DashboardQuery } from './dashboard.schema.js';

/** Below this, a win rate would say more about chance than about the team. */
export const MIN_CLOSED_FOR_WIN_RATE = 5;
const RECENT = { page: 1, pageSize: 5 };

/**
 * What the filters mean for each kind of record. The queries themselves are the ones that the
 * lists use, so the dashboard cannot disagree with them.
 * - The period applies to the day on which customers, contacts and deals were added, and to the
 *   due time of activities.
 * - The stage applies to deals only.
 */
function toFilters({ from, before, assignedTo, stage }: DashboardQuery, userId: string) {
  const assignee = resolveAssigneeFilter(assignedTo, userId);
  const added = { assignedTo: assignee, createdFrom: from, createdBefore: before };
  return {
    added,
    deals: { ...added, stage },
    due: { assignedTo: assignee, dueFrom: from, dueBefore: before },
    completed: { assignedTo: assignee, completedFrom: from, completedBefore: before },
  };
}

export interface Overview {
  customers: number;
  contacts: number;
  deals: { total: number; open: number; won: number; lost: number };
  activities: { overdue: number; upcoming: number };
  currencies: CurrencySummary[];
}

export async function getOverview(
  { organizationId, userId }: OrganizationContext,
  query: DashboardQuery,
): Promise<Overview> {
  const filters = toFilters(query, userId);
  return withTenantTransaction(organizationId, async (tx) => {
    const currencies = await summarizeDeals(tx, organizationId, filters.deals);
    const total = (field: 'openCount' | 'wonCount' | 'lostCount'): number =>
      currencies.reduce((sum, row) => sum + row[field], 0);
    const [open, won, lost] = [total('openCount'), total('wonCount'), total('lostCount')];
    return {
      customers: await countCustomers(tx, organizationId, filters.added),
      contacts: await countContacts(tx, organizationId, filters.added),
      deals: { total: open + won + lost, open, won, lost },
      activities: await countDueActivities(tx, organizationId, filters.due),
      currencies,
    };
  });
}

export interface Pipeline {
  /** Every stage, also those without deals. */
  stages: Array<{
    stage: DealStage;
    count: number;
    currencies: Array<Omit<StageSummary, 'stage'>>;
  }>;
  outcome: {
    won: number;
    lost: number;
    /** Won deals as a percentage of all closed ones. `null`: too few to say. */
    winRate: number | null;
    minimumClosed: number;
  };
}

export async function getPipeline(
  { organizationId, userId }: OrganizationContext,
  query: DashboardQuery,
): Promise<Pipeline> {
  const rows = await withTenantTransaction(organizationId, (tx) =>
    summarizeStages(tx, organizationId, toFilters(query, userId).deals),
  );
  const stages = DEAL_STAGES.map((name) => {
    const currencies = rows.filter(({ stage }) => stage === name);
    return {
      stage: name,
      count: currencies.reduce((sum, row) => sum + row.count, 0),
      currencies: currencies.map(({ stage: _stage, ...row }) => row),
    };
  });
  const countOf = (name: DealStage): number =>
    stages.find(({ stage }) => stage === name)?.count ?? 0;
  const [won, lost] = [countOf('closed_won'), countOf('closed_lost')];
  const closed = won + lost;
  // With only one stage selected, the rate would always be 0 or 100 %.
  const isMeaningful = query.stage === undefined && closed >= MIN_CLOSED_FOR_WIN_RATE;
  return {
    stages,
    outcome: {
      won,
      lost,
      winRate: isMeaningful ? Math.round((won / closed) * 1000) / 10 : null,
      minimumClosed: MIN_CLOSED_FOR_WIN_RATE,
    },
  };
}

export interface RecentActivity {
  newCustomers: Customer[];
  updatedDeals: DealDetails[];
  completedActivities: ActivityDetails[];
  upcomingActivities: ActivityDetails[];
  overdueActivities: ActivityDetails[];
}

export async function getRecentActivity(
  { organizationId, userId }: OrganizationContext,
  query: DashboardQuery,
): Promise<RecentActivity> {
  const filters = toFilters(query, userId);
  return withTenantTransaction(organizationId, async (tx) => {
    const findDue = (due: 'overdue' | 'upcoming') =>
      findActivities(
        tx,
        organizationId,
        { ...filters.due, due },
        { sort: 'dueAt', order: 'asc' },
        RECENT,
      );
    return {
      newCustomers: await findCustomers(
        tx,
        organizationId,
        filters.added,
        { sort: 'createdAt', order: 'desc' },
        RECENT,
      ),
      updatedDeals: await findDeals(
        tx,
        organizationId,
        filters.deals,
        { sort: 'updatedAt', order: 'desc' },
        RECENT,
      ),
      completedActivities: await findActivities(
        tx,
        organizationId,
        { ...filters.completed, status: 'completed' },
        { sort: 'completedAt', order: 'desc' },
        RECENT,
      ),
      upcomingActivities: await findDue('upcoming'),
      overdueActivities: await findDue('overdue'),
    };
  });
}
