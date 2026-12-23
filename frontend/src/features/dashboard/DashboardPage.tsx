import type { ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { PageTitle } from '../../components/layout/Page';
import { Button } from '../../components/ui/Button';
import { buttonClass } from '../../components/ui/button-class';
import { Loading } from '../../components/ui/Loading';
import { ErrorState, StateMessage } from '../../components/ui/StateMessage';
import { hasErrorCode } from '../../lib/describe-error';
import { canCreateCustomers } from '../customers/customer-permissions';
import { useCustomerContext } from '../customers/use-customers';
import { NoAccess } from '../organizations/NoAccess';
import type { Overview } from './dashboard-api';
import {
  changeDashboardQuery,
  hasDashboardFilters,
  readDashboardQuery,
  toFilters,
  type DashboardQueryChange,
} from './dashboard-search-params';
import { DashboardFilters } from './DashboardFilters';
import { OverviewFigures } from './OverviewFigures';
import { PipelineSection } from './PipelineSection';
import { DueLists, RecentLists } from './RecentLists';
import { useOverview, usePipeline, useRecentActivity } from './use-dashboard';

interface PartProps<T> {
  /** For example "The pipeline". */
  name: string;
  query: {
    data: T | undefined;
    error: unknown;
    isError: boolean;
    isFetching: boolean;
    isPlaceholderData: boolean;
    refetch: () => unknown;
  };
  children: (data: T) => ReactNode;
}

/** Each part loads and fails on its own, so that one problem does not hide the rest. */
function Part<T>({ name, query, children }: PartProps<T>) {
  if (query.isError) {
    return (
      <ErrorState
        title={`${name} did not load`}
        error={query.error}
        onRetry={() => void query.refetch()}
        isRetrying={query.isFetching}
      />
    );
  }
  if (query.data === undefined) {
    return <Loading label={`Loading ${name.toLowerCase()}…`} shape="list" />;
  }
  return (
    <div
      aria-busy={query.isPlaceholderData}
      className={`space-y-6 ${query.isPlaceholderData ? 'opacity-60' : ''}`}
    >
      {children(query.data)}
    </div>
  );
}

const isEmpty = ({ customers, deals }: Overview): boolean => customers === 0 && deals.total === 0;

export function DashboardPage() {
  const { basePath: customersPath, role } = useCustomerContext();
  const [params, setParams] = useSearchParams();
  const query = readDashboardQuery(params);
  const filters = toFilters(query);
  const overview = useOverview(filters);
  const pipeline = usePipeline(filters);
  const recent = useRecentActivity(filters);
  const isFiltered = hasDashboardFilters(query);
  const onChange = (change: DashboardQueryChange): void =>
    setParams((current) => changeDashboardQuery(current, change), { replace: true });

  // Access can end while the page is open, for example when someone is removed.
  const errors = [overview.error, pipeline.error, recent.error];
  if (errors.some((error) => hasErrorCode(error, 'ORG_ACCESS_DENIED'))) {
    return <NoAccess />;
  }
  if (overview.data && !overview.isPlaceholderData && !isFiltered && isEmpty(overview.data)) {
    return (
      <>
        <PageTitle>Dashboard</PageTitle>
        <StateMessage
          title="Your first customer starts everything here"
          action={
            canCreateCustomers(role) && (
              <Link to={`${customersPath}/new`} className={buttonClass('primary')}>
                Add customer
              </Link>
            )
          }
        >
          {canCreateCustomers(role)
            ? 'Add a customer, then its deals and activities. This page shows how they are doing.'
            : 'As soon as your team adds customers, this page shows how they are doing.'}
        </StateMessage>
      </>
    );
  }
  return (
    <div data-wide className="max-w-6xl">
      <PageTitle>Dashboard</PageTitle>
      <div className="mt-6 mb-6 space-y-4">
        <DashboardFilters query={query} onChange={onChange} />
        {isFiltered && (
          <Button variant="secondary" onClick={() => setParams({}, { replace: true })}>
            Clear filters
          </Button>
        )}
      </div>
      <div className="space-y-6">
        <Part name="The figures" query={overview}>
          {(data) => <OverviewFigures overview={data} query={query} />}
        </Part>
        <Part name="The activities" query={recent}>
          {(data) => <DueLists recent={data} query={query} />}
        </Part>
        <Part name="The pipeline" query={pipeline}>
          {(data) => <PipelineSection pipeline={data} query={query} />}
        </Part>
        {recent.data && (
          <div className={recent.isPlaceholderData ? 'opacity-60' : ''}>
            <RecentLists recent={recent.data} query={query} />
          </div>
        )}
      </div>
    </div>
  );
}
