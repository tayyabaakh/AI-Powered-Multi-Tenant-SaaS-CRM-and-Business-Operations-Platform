import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useCustomerContext } from '../customers/use-customers';
import { useRefreshRecords } from '../organizations/use-refresh-records';
import {
  getDeal,
  getDealSummary,
  listDeals,
  moveDeal,
  type Deal,
  type DealFilterValues,
  type DealQuery,
} from './deals-api';
import type { DealStage } from '../../lib/deal-pipeline';

const dealsKey = (organizationId: string) => ['organization', organizationId, 'deals'];
const dealKey = (organizationId: string, id: string) => [
  'organization',
  organizationId,
  'deal',
  id,
];

/** The verified context that every deal page works in. */
export function useDealContext() {
  const { basePath: customersPath, ...context } = useCustomerContext();
  return { ...context, customersPath, basePath: customersPath.replace(/customers$/, 'deals') };
}

export function useDeals(query: DealQuery) {
  const { client, organizationId } = useDealContext();
  return useQuery({
    queryKey: [...dealsKey(organizationId), 'list', query],
    queryFn: () => listDeals(client, organizationId, query),
    // The layout is rebuilt for each organization, so these are never another organization's.
    placeholderData: keepPreviousData,
  });
}

export function useDealSummary(filters: DealFilterValues) {
  const { client, organizationId } = useDealContext();
  return useQuery({
    queryKey: [...dealsKey(organizationId), 'summary', filters],
    queryFn: () => getDealSummary(client, organizationId, filters),
    placeholderData: keepPreviousData,
  });
}

export function useDeal(id: string) {
  const { client, organizationId } = useDealContext();
  return useQuery({
    queryKey: dealKey(organizationId, id),
    queryFn: () => getDeal(client, organizationId, id),
  });
}

const EVERY_DEAL: DealQuery = {
  page: 1,
  search: '',
  stage: '',
  assignedTo: '',
  customerId: '',
  expectedCloseFrom: '',
  expectedCloseTo: '',
  currency: '',
  minValue: '',
  maxValue: '',
  sort: 'title',
  order: 'asc',
};

/** All deals of a customer, to choose from. Loads nothing for a blank ID. */
export function useCustomerDeals(customerId: string) {
  const { client, organizationId } = useDealContext();
  return useQuery({
    queryKey: [...dealsKey(organizationId), 'of-customer', customerId],
    queryFn: async () => {
      const all: Deal[] = [];
      for (let page = 1; ; page += 1) {
        const query = { ...EVERY_DEAL, customerId, page };
        const result = await listDeals(client, organizationId, query, 100);
        all.push(...result.deals);
        if (page >= result.pagination.totalPages) return all;
      }
    },
    enabled: customerId !== '',
  });
}

/** Marks what was loaded as outdated after a change. */
export function useDealCache() {
  const refresh = useRefreshRecords();
  return {
    dealChanged: () => refresh(),
    dealDeleted: (id: string) => refresh({ kind: 'deal', id }),
  };
}

export function useMoveDeal() {
  const { client, organizationId } = useDealContext();
  const cache = useDealCache();
  return async (id: string, stage: DealStage, actualCloseDate?: string): Promise<void> => {
    try {
      await moveDeal(client, organizationId, id, {
        stage,
        ...(actualCloseDate ? { actualCloseDate } : {}),
      });
    } finally {
      // Also after a refusal: someone else may have changed the deal in the meantime.
      await cache.dealChanged();
    }
  };
}
