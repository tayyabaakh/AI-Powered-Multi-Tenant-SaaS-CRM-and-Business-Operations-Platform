import { Link, Navigate, useLocation, useSearchParams } from 'react-router';
import { PageTitle } from '../../components/layout/Page';
import { Button } from '../../components/ui/Button';
import { buttonClass } from '../../components/ui/button-class';
import { FlashNotice } from '../../components/ui/FlashNotice';
import { Loading } from '../../components/ui/Loading';
import { Pagination } from '../../components/ui/Pagination';
import { StateMessage } from '../../components/ui/StateMessage';
import type { ActivityShow } from './activities-api';
import { canCreateActivities } from './activity-permissions';
import {
  changeActivityQuery,
  hasActivityFilters,
  NO_ACTIVITY_FILTERS,
  readActivityQuery,
  type ActivityQueryChange,
} from './activity-search-params';
import { ActivityError } from './ActivityError';
import { ActivityFilters } from './ActivityFilters';
import { StatusFeedbackMessage } from './ActivityLabels';
import { ActivityTable } from './ActivityTable';
import { useActivities, useActivityContext, useStatusChange } from './use-activities';

const EMPTY: Record<ActivityShow, { title: string; text: string }> = {
  todo: {
    title: 'Nothing to do',
    text: 'Plan the next call, meeting or follow-up with a customer.',
  },
  overdue: {
    title: 'Nothing is overdue',
    text: 'Every activity with a due time is still in time.',
  },
  upcoming: {
    title: 'Nothing is planned',
    text: 'Activities appear here when they have a due time that is still to come.',
  },
  completed: {
    title: 'Nothing completed yet',
    text: 'Activities appear here as soon as someone completes them.',
  },
  cancelled: { title: 'Nothing was cancelled', text: 'Cancelled activities are kept here.' },
  all: {
    title: 'No activities yet',
    text: 'Plan the next call, meeting or follow-up with a customer.',
  },
};

function ActivityResults({ onChange }: { onChange: (change: ActivityQueryChange) => void }) {
  const [params] = useSearchParams();
  const activityQuery = readActivityQuery(params);
  const query = useActivities(activityQuery);
  const { feedback, ...changes } = useStatusChange();

  const results = (() => {
    if (query.isPending) {
      return <Loading label="Loading activities…" shape="list" />;
    }
    if (query.isError) {
      return <ActivityError title="The activities did not load" query={query} />;
    }
    const { activities, pagination } = query.data;
    if (activities.length === 0 && pagination.total > 0) {
      // For example after the only activity of the last page was completed.
      const last = changeActivityQuery(params, { page: String(pagination.totalPages) });
      return <Navigate replace to={{ search: last.toString() }} />;
    }
    if (activities.length === 0 && hasActivityFilters(activityQuery)) {
      return (
        <StateMessage
          title="No activity matches"
          action={
            <Button variant="secondary" onClick={() => onChange(NO_ACTIVITY_FILTERS)}>
              Clear search and filters
            </Button>
          }
        >
          Try fewer words, or other filters.
        </StateMessage>
      );
    }
    if (activities.length === 0) {
      const { title, text } = EMPTY[activityQuery.show];
      return <StateMessage title={title}>{text}</StateMessage>;
    }
    return (
      <div
        aria-busy={query.isPlaceholderData}
        className={query.isPlaceholderData ? 'opacity-60' : ''}
      >
        <p role="status" className="mb-3 text-muted">
          {pagination.total === 1 ? '1 activity' : `${pagination.total} activities`}
        </p>
        <ActivityTable activities={activities} changes={changes} />
        <Pagination
          label="Activities"
          pagination={pagination}
          onChange={(page) => onChange({ page: String(page) })}
        />
      </div>
    );
  })();
  return (
    <>
      <StatusFeedbackMessage {...feedback} />
      {results}
    </>
  );
}

export function ActivitiesPage() {
  const { basePath, role } = useActivityContext();
  const { pathname, search } = useLocation();
  const [params, setParams] = useSearchParams();
  const query = readActivityQuery(params);
  const { customerId, dealId } = query;
  const onChange = (change: ActivityQueryChange): void => {
    // Searches replace each other in the history; a page turn is a step of its own.
    const isPageTurn = change.page !== undefined;
    if (isPageTurn) window.scrollTo(0, 0);
    setParams((current) => changeActivityQuery(current, change), { replace: !isPageTurn });
  };
  const about = new URLSearchParams({
    ...(customerId && { customerId }),
    ...(dealId && { dealId }),
  });
  return (
    <>
      <FlashNotice />
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <PageTitle>Activities</PageTitle>
          <p className="mt-1 text-muted">Calls, meetings and tasks, and when they are due.</p>
        </div>
        {canCreateActivities(role) && (
          <Link
            to={{ pathname: `${basePath}/new`, search: about.toString() }}
            state={{ returnTo: `${pathname}${search}` }}
            className={buttonClass('primary')}
          >
            Add activity
          </Link>
        )}
      </div>
      <div className="mt-6 mb-6">
        <ActivityFilters query={query} onChange={onChange} />
      </div>
      <ActivityResults onChange={onChange} />
    </>
  );
}
