import { z } from 'zod';
import { assertOwn, inOrganization, parseResponse, toParams } from '../../lib/api';
import type { AuthClient } from '../../lib/auth-client';
import { DEAL_STAGES, type DealStage } from '../../lib/deal-pipeline';
import { startOfDay } from '../../lib/format-date';
import { activitySchema } from '../activities/activities-api';
import { customerSchema } from '../customers/customers-api';
import { dealSchema, summarySchema } from '../deals/deals-api';

const overviewSchema = z.object({
  customers: z.number(),
  contacts: z.number(),
  deals: z.object({ total: z.number(), open: z.number(), won: z.number(), lost: z.number() }),
  activities: z.object({ overdue: z.number(), upcoming: z.number() }),
  currencies: z.array(summarySchema),
});
const pipelineSchema = z.object({
  stages: z.array(
    z.object({
      stage: z.enum(DEAL_STAGES),
      count: z.number(),
      currencies: z.array(
        z.object({
          currency: z.string(),
          count: z.number(),
          value: z.string(),
          weightedValue: z.string(),
        }),
      ),
    }),
  ),
  outcome: z.object({
    won: z.number(),
    lost: z.number(),
    /** `null`: too few closed deals to say. */
    winRate: z.number().nullable(),
    minimumClosed: z.number(),
  }),
});
const recentSchema = z.object({
  newCustomers: z.array(customerSchema),
  updatedDeals: z.array(dealSchema),
  completedActivities: z.array(activitySchema),
  upcomingActivities: z.array(activitySchema),
  overdueActivities: z.array(activitySchema),
});

export type Overview = z.infer<typeof overviewSchema>;
export type Pipeline = z.infer<typeof pipelineSchema>;
export type RecentActivity = z.infer<typeof recentSchema>;

/** Blank: no limit. */
export interface DashboardFilterValues {
  /** Days, both included, in the time zone of this device. */
  from: string;
  to: string;
  /** A user ID, `me`, `unassigned`, or blank for everyone. */
  assignedTo: string;
  stage: DealStage | '';
}

const toQuery = ({ from, to, assignedTo, stage }: DashboardFilterValues): URLSearchParams =>
  toParams({
    from: from && startOfDay(from),
    before: to && startOfDay(to, 1),
    assignedTo,
    stage,
  });

export async function getOverview(
  client: AuthClient,
  organizationId: string,
  filters: DashboardFilterValues,
): Promise<Overview> {
  const path = `/dashboard/overview?${toQuery(filters)}`;
  const response = await client.request(path, inOrganization(organizationId));
  return parseResponse(z.object({ overview: overviewSchema }), response).overview;
}

export async function getPipeline(
  client: AuthClient,
  organizationId: string,
  filters: DashboardFilterValues,
): Promise<Pipeline> {
  const path = `/dashboard/pipeline?${toQuery(filters)}`;
  const response = await client.request(path, inOrganization(organizationId));
  return parseResponse(z.object({ pipeline: pipelineSchema }), response).pipeline;
}

export async function getRecentActivity(
  client: AuthClient,
  organizationId: string,
  filters: DashboardFilterValues,
): Promise<RecentActivity> {
  const path = `/dashboard/recent-activity?${toQuery(filters)}`;
  const response = await client.request(path, inOrganization(organizationId));
  const { recentActivity } = parseResponse(z.object({ recentActivity: recentSchema }), response);
  assertOwn(organizationId, Object.values(recentActivity).flat());
  return recentActivity;
}
