import { z } from 'zod';
import {
  ACTIVITY_PRIORITIES,
  ACTIVITY_STATUSES,
  ACTIVITY_TYPES,
  type ActivityPriority,
  type ActivityType,
} from '../../lib/activity-options';
import { assertOwn, inOrganization, parseResponse, toParams } from '../../lib/api';
import type { AuthClient } from '../../lib/auth-client';
import { startOfDay } from '../../lib/format-date';
import { paginationSchema, type Pagination } from '../../lib/pagination';

export const activitySchema = z.object({
  id: z.string(),
  organizationId: z.string(),
  customerId: z.string(),
  contactId: z.string().nullable(),
  dealId: z.string().nullable(),
  assignedTo: z.string().nullable(),
  type: z.enum(ACTIVITY_TYPES),
  title: z.string(),
  description: z.string().nullable(),
  status: z.enum(ACTIVITY_STATUSES),
  priority: z.enum(ACTIVITY_PRIORITIES),
  dueAt: z.string().nullable(),
  completedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  /** Pending, and its due time has passed. The API decides this, for lists and totals alike. */
  isOverdue: z.boolean(),
  customer: z.object({ id: z.string(), name: z.string() }),
  contact: z.object({ id: z.string(), firstName: z.string(), lastName: z.string() }).nullable(),
  deal: z.object({ id: z.string(), title: z.string() }).nullable(),
});

export type Activity = z.infer<typeof activitySchema>;

export type ActivityInput = Partial<
  Pick<
    Activity,
    | 'title'
    | 'type'
    | 'customerId'
    | 'contactId'
    | 'dealId'
    | 'description'
    | 'status'
    | 'priority'
    | 'dueAt'
    | 'assignedTo'
  >
>;

/** What each choice of the list means for the API. */
const SHOWN = {
  todo: { status: 'pending' },
  overdue: { due: 'overdue' },
  upcoming: { due: 'upcoming' },
  completed: { status: 'completed' },
  cancelled: { status: 'cancelled' },
  all: {},
};
export type ActivityShow = keyof typeof SHOWN;

/** What limits a list of activities. Blank: no limit. */
export interface ActivityQuery {
  show: ActivityShow;
  page: number;
  search: string;
  type: ActivityType | '';
  priority: ActivityPriority | '';
  /** A user ID, `me`, `unassigned`, or blank for everyone. */
  assignedTo: string;
  customerId: string;
  dealId: string;
  /** Due on these days, both included, in the time zone of this device. */
  from: string;
  to: string;
  sort: string;
  order: 'asc' | 'desc';
}

export const ACTIVITIES_PER_PAGE = 25;

function parseActivity(response: unknown, organizationId: string): Activity {
  const { activity } = parseResponse(z.object({ activity: activitySchema }), response);
  assertOwn(organizationId, [activity]);
  return activity;
}

const activityPath = (id: string): string => `/activities/${encodeURIComponent(id)}`;

export async function listActivities(
  client: AuthClient,
  organizationId: string,
  { show, from, to, ...query }: ActivityQuery,
  pageSize = ACTIVITIES_PER_PAGE,
): Promise<{ activities: Activity[]; pagination: Pagination }> {
  const params = toParams({
    ...query,
    ...SHOWN[show],
    dueFrom: from && startOfDay(from),
    dueBefore: to && startOfDay(to, 1),
    pageSize,
  });
  const result = parseResponse(
    z.object({ activities: z.array(activitySchema), pagination: paginationSchema }),
    await client.request(`/activities?${params}`, inOrganization(organizationId)),
  );
  assertOwn(organizationId, result.activities);
  return result;
}

export async function getActivity(
  client: AuthClient,
  organizationId: string,
  id: string,
): Promise<Activity> {
  const response = await client.request(activityPath(id), inOrganization(organizationId));
  return parseActivity(response, organizationId);
}

export async function createActivity(
  client: AuthClient,
  organizationId: string,
  body: ActivityInput,
): Promise<Activity> {
  const options = { ...inOrganization(organizationId), method: 'POST', body };
  return parseActivity(await client.request('/activities', options), organizationId);
}

export async function updateActivity(
  client: AuthClient,
  organizationId: string,
  id: string,
  body: ActivityInput,
): Promise<Activity> {
  const options = { ...inOrganization(organizationId), method: 'PATCH', body };
  return parseActivity(await client.request(activityPath(id), options), organizationId);
}

export async function deleteActivity(
  client: AuthClient,
  organizationId: string,
  id: string,
): Promise<void> {
  await client.request(activityPath(id), { ...inOrganization(organizationId), method: 'DELETE' });
}
