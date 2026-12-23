import { z } from 'zod';
import { assertOwn, inOrganization, parseResponse, toParams } from '../../lib/api';
import type { AuthClient } from '../../lib/auth-client';
import { DEAL_STAGES, type DealStage } from '../../lib/deal-pipeline';
import { paginationSchema, type Pagination } from '../../lib/pagination';

export const dealSchema = z.object({
  id: z.string(),
  organizationId: z.string(),
  customerId: z.string(),
  contactId: z.string().nullable(),
  title: z.string(),
  description: z.string().nullable(),
  /** Exact decimal text such as `1250.50`. Never calculate with it here. */
  value: z.string(),
  currency: z.string(),
  stage: z.enum(DEAL_STAGES),
  probability: z.number(),
  expectedCloseDate: z.string().nullable(),
  actualCloseDate: z.string().nullable(),
  assignedTo: z.string().nullable(),
  createdBy: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  customer: z.object({ id: z.string(), name: z.string() }),
  contact: z.object({ id: z.string(), firstName: z.string(), lastName: z.string() }).nullable(),
});
const stageChangeSchema = z.object({
  id: z.string(),
  organizationId: z.string(),
  fromStage: z.enum(DEAL_STAGES).nullable(),
  toStage: z.enum(DEAL_STAGES),
  changedBy: z.string().nullable(),
  changedAt: z.string(),
});
export const summarySchema = z.object({
  currency: z.string(),
  openCount: z.number(),
  openValue: z.string(),
  weightedValue: z.string(),
  wonCount: z.number(),
  wonValue: z.string(),
  lostCount: z.number(),
  lostValue: z.string(),
});

export type Deal = z.infer<typeof dealSchema>;
export type StageChange = z.infer<typeof stageChangeSchema>;
export type CurrencySummary = z.infer<typeof summarySchema>;

/** Values as the API takes them. Blank text means "no value". */
export type DealInput = Partial<
  Pick<
    Deal,
    | 'title'
    | 'customerId'
    | 'contactId'
    | 'description'
    | 'value'
    | 'currency'
    | 'stage'
    | 'probability'
    | 'expectedCloseDate'
    | 'actualCloseDate'
    | 'assignedTo'
  >
>;

/** What limits the list, the board and the summary alike. Blank: no limit. */
export interface DealFilterValues {
  search: string;
  stage: DealStage | '';
  /** A user ID, `me`, `unassigned`, or blank for everyone. */
  assignedTo: string;
  customerId: string;
  expectedCloseFrom: string;
  expectedCloseTo: string;
  currency: string;
  /** Only together with a currency. */
  minValue: string;
  maxValue: string;
}
export interface DealQuery extends DealFilterValues {
  page: number;
  sort: string;
  order: 'asc' | 'desc';
}

export const DEALS_PER_PAGE = 25;

function parseDeal(response: unknown, organizationId: string): Deal {
  const { deal } = parseResponse(z.object({ deal: dealSchema }), response);
  assertOwn(organizationId, [deal]);
  return deal;
}

const dealPath = (id: string): string => `/deals/${encodeURIComponent(id)}`;

export async function listDeals(
  client: AuthClient,
  organizationId: string,
  query: DealQuery,
  pageSize = DEALS_PER_PAGE,
): Promise<{ deals: Deal[]; pagination: Pagination }> {
  const params = toParams({ ...query, pageSize });
  const result = parseResponse(
    z.object({ deals: z.array(dealSchema), pagination: paginationSchema }),
    await client.request(`/deals?${params}`, inOrganization(organizationId)),
  );
  assertOwn(organizationId, result.deals);
  return result;
}

export async function getDealSummary(
  client: AuthClient,
  organizationId: string,
  filters: DealFilterValues,
): Promise<CurrencySummary[]> {
  const { summary } = parseResponse(
    z.object({ summary: z.object({ currencies: z.array(summarySchema) }) }),
    await client.request(`/deals/summary?${toParams(filters)}`, inOrganization(organizationId)),
  );
  return summary.currencies;
}

export async function getDeal(
  client: AuthClient,
  organizationId: string,
  id: string,
): Promise<{ deal: Deal; stageChanges: StageChange[] }> {
  const result = parseResponse(
    z.object({ deal: dealSchema, stageChanges: z.array(stageChangeSchema) }),
    await client.request(dealPath(id), inOrganization(organizationId)),
  );
  assertOwn(organizationId, [result.deal, ...result.stageChanges]);
  return result;
}

export async function createDeal(
  client: AuthClient,
  organizationId: string,
  body: DealInput,
): Promise<Deal> {
  const options = { ...inOrganization(organizationId), method: 'POST', body };
  return parseDeal(await client.request('/deals', options), organizationId);
}

export async function updateDeal(
  client: AuthClient,
  organizationId: string,
  id: string,
  body: DealInput,
): Promise<Deal> {
  const options = { ...inOrganization(organizationId), method: 'PATCH', body };
  return parseDeal(await client.request(dealPath(id), options), organizationId);
}

export async function moveDeal(
  client: AuthClient,
  organizationId: string,
  id: string,
  body: { stage: DealStage; actualCloseDate?: string },
): Promise<Deal> {
  const options = { ...inOrganization(organizationId), method: 'PATCH', body };
  return parseDeal(await client.request(`${dealPath(id)}/stage`, options), organizationId);
}

export async function deleteDeal(
  client: AuthClient,
  organizationId: string,
  id: string,
): Promise<void> {
  await client.request(dealPath(id), { ...inOrganization(organizationId), method: 'DELETE' });
}
