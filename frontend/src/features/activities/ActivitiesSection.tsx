import { useState } from 'react';
import { Link, useLocation } from 'react-router';
import { buttonClass } from '../../components/ui/button-class';
import { Loading } from '../../components/ui/Loading';
import { Section } from '../../components/ui/Section';
import { ErrorState } from '../../components/ui/StateMessage';
import { ToggleGroup } from '../../components/ui/ToggleGroup';
import { canCreateActivities } from './activity-permissions';
import { TO_DO } from './activity-search-params';
import { ActivityItems } from './ActivityItems';
import { StatusFeedbackMessage } from './ActivityLabels';
import { CompleteButton } from './CompleteButton';
import { useActivities, useActivityContext, useStatusChange } from './use-activities';

const SHOWN_HERE = 5;

/** The activities of a customer, or of one of its deals, on its page. */
export function ActivitiesSection({
  customerId,
  dealId = '',
}: {
  customerId: string;
  dealId?: string;
}) {
  const { basePath, role } = useActivityContext();
  const { pathname } = useLocation();
  const [show, setShow] = useState<'todo' | 'completed'>('todo');
  const { feedback, ...changes } = useStatusChange();
  const query = useActivities(
    show === 'todo'
      ? { ...TO_DO, customerId, dealId }
      : { ...TO_DO, customerId, dealId, show, sort: 'completedAt', order: 'desc' },
    SHOWN_HERE,
  );
  const about = new URLSearchParams({ customerId, ...(dealId && { dealId }) });
  const total = query.data?.pagination.total ?? 0;

  return (
    <Section
      title="Activities"
      action={
        canCreateActivities(role) && (
          <Link
            to={{ pathname: `${basePath}/new`, search: about.toString() }}
            state={{ returnTo: pathname }}
            className={buttonClass('secondary')}
          >
            Add activity
          </Link>
        )
      }
    >
      <div className="mt-3">
        <ToggleGroup
          label="Show activities"
          value={show}
          onChange={setShow}
          options={[
            { value: 'todo', label: 'To do' },
            { value: 'completed', label: 'Completed' },
          ]}
        />
      </div>
      <StatusFeedbackMessage {...feedback} />
      {query.isPending ? (
        <Loading label="Loading activities…" shape="lines" />
      ) : query.isError ? (
        <ErrorState
          title="The activities did not load"
          error={query.error}
          onRetry={() => void query.refetch()}
          isRetrying={query.isFetching}
        />
      ) : (
        <div
          aria-busy={query.isPlaceholderData}
          className={`mt-1 ${query.isPlaceholderData ? 'opacity-60' : ''}`}
        >
          {total === 0 && (
            <p className="py-3 text-muted">
              {show === 'todo'
                ? 'Nothing to do here. Add a call, a meeting or a follow-up when there is.'
                : 'Nothing completed yet.'}
            </p>
          )}
          <ActivityItems
            activities={query.data.activities}
            showDeal={!dealId}
            action={(activity) => <CompleteButton activity={activity} changes={changes} />}
          />
          {total > SHOWN_HERE && (
            <Link
              to={{
                pathname: basePath,
                search: `${about}${show === 'todo' ? '' : `&show=${show}`}`,
              }}
              className="inline-flex min-h-11 items-center font-semibold text-pine underline underline-offset-4"
            >
              Show all {total}
            </Link>
          )}
        </div>
      )}
    </Section>
  );
}
