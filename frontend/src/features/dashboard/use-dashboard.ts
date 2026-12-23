import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { AuthClient } from '../../lib/auth-client';
import { useCustomerContext } from '../customers/use-customers';
import {
  getOverview,
  getPipeline,
  getRecentActivity,
  type DashboardFilterValues,
} from './dashboard-api';

type Load<T> = (
  client: AuthClient,
  organizationId: string,
  filters: DashboardFilterValues,
) => Promise<T>;

function useDashboardPart<T>(part: string, load: Load<T>, filters: DashboardFilterValues) {
  const { client, organizationId } = useCustomerContext();
  return useQuery({
    queryKey: ['organization', organizationId, 'dashboard', part, filters],
    queryFn: () => load(client, organizationId, filters),
    // The layout is rebuilt for each organization, so these are never another organization's.
    placeholderData: keepPreviousData,
  });
}

export const useOverview = (filters: DashboardFilterValues) =>
  useDashboardPart('overview', getOverview, filters);

export const usePipeline = (filters: DashboardFilterValues) =>
  useDashboardPart('pipeline', getPipeline, filters);

export const useRecentActivity = (filters: DashboardFilterValues) =>
  useDashboardPart('recent-activity', getRecentActivity, filters);
