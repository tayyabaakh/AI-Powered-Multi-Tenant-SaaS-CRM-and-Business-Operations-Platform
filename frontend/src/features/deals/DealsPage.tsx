import { Link, Navigate, useSearchParams } from 'react-router';
import { PageTitle } from '../../components/layout/Page';
import { Button } from '../../components/ui/Button';
import { buttonClass } from '../../components/ui/button-class';
import { FlashNotice } from '../../components/ui/FlashNotice';
import { Loading } from '../../components/ui/Loading';
import { Pagination } from '../../components/ui/Pagination';
import { StateMessage } from '../../components/ui/StateMessage';
import { canCreateDeals } from './deal-permissions';
import {
  changeDealQuery,
  hasDealFilters,
  NO_FILTERS,
  readDealQuery,
  readDealView,
  toFilters,
  type DealQueryChange,
} from './deal-search-params';
import { DealBoard } from './DealBoard';
import { DealError } from './DealError';
import { DealFilters } from './DealFilters';
import { DealSummary } from './DealSummary';
import { DealTable } from './DealTable';
import type { DealQuery } from './deals-api';
import { useDealContext, useDeals } from './use-deals';

interface ResultsProps {
  query: DealQuery;
  onChange: (change: DealQueryChange) => void;
}

function DealResults({ query: dealQuery, onChange }: ResultsProps) {
  const { basePath, role } = useDealContext();
  const [params] = useSearchParams();
  const query = useDeals(dealQuery);

  if (query.isPending) {
    return <Loading label="Loading deals…" shape="list" />;
  }
  if (query.isError) {
    return <DealError title="The deals did not load" query={query} />;
  }
  const { deals, pagination } = query.data;
  if (deals.length === 0 && pagination.total > 0) {
    // For example after the only deal of the last page was deleted.
    const last = changeDealQuery(params, { page: String(pagination.totalPages) });
    return <Navigate replace to={{ search: last.toString() }} />;
  }
  if (deals.length === 0) {
    return hasDealFilters(dealQuery) ? (
      <StateMessage
        title="No deal matches"
        action={
          <Button variant="secondary" onClick={() => onChange(NO_FILTERS)}>
            Clear search and filters
          </Button>
        }
      >
        Try fewer words, or other filters.
      </StateMessage>
    ) : (
      <StateMessage
        title="No deals yet"
        action={
          canCreateDeals(role) && (
            <Link to={`${basePath}/new`} className={buttonClass('primary')}>
              Create deal
            </Link>
          )
        }
      >
        {canCreateDeals(role)
          ? 'Create one for each sale you are working on, and move it along as it progresses.'
          : 'Deals appear here as soon as your team creates them.'}
      </StateMessage>
    );
  }
  return (
    <div
      aria-busy={query.isPlaceholderData}
      className={query.isPlaceholderData ? 'opacity-60' : ''}
    >
      <p role="status" className="mb-3 text-muted">
        {pagination.total === 1 ? '1 deal' : `${pagination.total} deals`}
      </p>
      <DealTable deals={deals} />
      <Pagination
        label="Deals"
        pagination={pagination}
        onChange={(page) => onChange({ page: String(page) })}
      />
    </div>
  );
}

export function DealsPage() {
  const { basePath, role } = useDealContext();
  const [params, setParams] = useSearchParams();
  const query = readDealQuery(params);
  const view = readDealView(params);
  const onChange = (change: DealQueryChange): void => {
    // Searches replace each other in the history; a page turn is a step of its own.
    const isPageTurn = change.page !== undefined;
    if (isPageTurn) window.scrollTo(0, 0);
    setParams((current) => changeDealQuery(current, change), { replace: !isPageTurn });
  };
  return (
    <>
      <FlashNotice />
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <PageTitle>Deals</PageTitle>
          <p className="mt-1 text-muted">Every sale your team is working on, from lead to close.</p>
        </div>
        {canCreateDeals(role) && (
          <Link
            to={{
              pathname: `${basePath}/new`,
              search: query.customerId && `customerId=${query.customerId}`,
            }}
            className={buttonClass('primary')}
          >
            Create deal
          </Link>
        )}
      </div>
      <nav aria-label="View" className="mt-6 flex gap-1 border-b border-line-strong">
        {(['list', 'board'] as const).map((name) => (
          <Link
            key={name}
            to={{ search: changeDealQuery(params, { view: name }).toString() }}
            aria-current={view === name ? 'page' : undefined}
            className="inline-flex min-h-11 items-center rounded-t-md px-4 font-semibold hover:bg-pine-soft aria-[current=page]:bg-pine aria-[current=page]:text-white"
          >
            {name === 'list' ? 'List' : 'Pipeline'}
          </Link>
        ))}
      </nav>
      <div className="mt-6 mb-6">
        <DealFilters query={query} view={view} onChange={onChange} />
      </div>
      <DealSummary filters={toFilters(query)} />
      {view === 'board' ? (
        <DealBoard query={query} />
      ) : (
        <DealResults query={query} onChange={onChange} />
      )}
    </>
  );
}
