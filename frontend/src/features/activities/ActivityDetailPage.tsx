import { useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { PageTitle } from '../../components/layout/Page';
import { Button } from '../../components/ui/Button';
import { buttonClass } from '../../components/ui/button-class';
import { ConfirmDelete } from '../../components/ui/ConfirmDelete';
import { Detail } from '../../components/ui/Detail';
import { FlashNotice } from '../../components/ui/FlashNotice';
import { Loading } from '../../components/ui/Loading';
import { Section } from '../../components/ui/Section';
import { ACTIVITY_STATUS_LABELS, ACTIVITY_TYPE_LABELS } from '../../lib/activity-options';
import { formatMoment } from '../../lib/format-date';
import { useMemberLabels } from '../customers/use-customers';
import { useRefreshRecords } from '../organizations/use-refresh-records';
import { deleteActivity } from './activities-api';
import { canEditActivity } from './activity-permissions';
import { ActivityError } from './ActivityError';
import { DueTime, Priority, StatusFeedbackMessage } from './ActivityLabels';
import { useActivity, useActivityContext, useStatusChange } from './use-activities';

const NONE = <span className="font-normal text-muted">None</span>;

export function ActivityDetailPage() {
  const { activityId = '' } = useParams();
  const { client, organizationId, basePath, customersPath, dealsPath, role, userId } =
    useActivityContext();
  const query = useActivity(activityId);
  const members = useMemberLabels();
  const refresh = useRefreshRecords();
  const { change, pendingId, feedback } = useStatusChange();
  const navigate = useNavigate();
  const location = useLocation();
  // The search and filters of the list this page was opened from.
  const [filters] = useState(() => (location.state as { filters?: string } | null)?.filters ?? '');

  if (query.isPending) {
    return <Loading label="Loading the activity…" shape="record" />;
  }
  if (query.isError) {
    return <ActivityError title="The activity did not load" query={query} />;
  }
  const activity = query.data;
  const { status, customer, contact, deal } = activity;
  const listPath = { pathname: basePath, search: filters };
  const pendingLabel = pendingId !== null && 'Saving…';
  return (
    <>
      <Link
        to={listPath}
        className="mb-4 inline-flex min-h-11 items-center font-semibold text-pine underline underline-offset-4"
      >
        All activities
      </Link>
      <FlashNotice />
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
        <div className="min-w-0 wrap-anywhere">
          <PageTitle>{activity.title}</PageTitle>
          <p className="mt-1">
            {ACTIVITY_TYPE_LABELS[activity.type]} for{' '}
            <Link to={`${customersPath}/${customer.id}`} className="text-pine underline">
              {customer.name}
            </Link>
          </p>
          <p className="mt-2">
            {status === 'pending' && activity.dueAt && !activity.isOverdue && 'Due '}
            <DueTime activity={activity} />
          </p>
        </div>
        {canEditActivity(role, userId, activity) && (
          <div className="flex flex-wrap gap-3">
            {status === 'pending' ? (
              <Button
                pendingLabel={pendingLabel}
                onClick={() => void change(activity, 'completed')}
              >
                Mark as completed
              </Button>
            ) : (
              <Button
                variant="secondary"
                pendingLabel={pendingLabel}
                onClick={() => void change(activity, 'pending')}
              >
                Reopen
              </Button>
            )}
            <Link to={`${basePath}/${activity.id}/edit`} className={buttonClass('secondary')}>
              Edit activity
            </Link>
            {status === 'pending' && (
              <Button
                variant="secondary"
                aria-disabled={pendingId !== null || undefined}
                onClick={() => void change(activity, 'cancelled')}
              >
                Mark as cancelled
              </Button>
            )}
            <ConfirmDelete
              label="Delete activity"
              question={`Delete ${activity.title}?`}
              consequence="This cannot be undone. To keep a record of it, mark it as cancelled instead."
              onDelete={async () => {
                await deleteActivity(client, organizationId, activity.id);
                await navigate(listPath, { state: { flash: `${activity.title} was deleted.` } });
                await refresh({ kind: 'activity', id: activity.id });
              }}
            />
          </div>
        )}
      </div>
      <StatusFeedbackMessage {...feedback} />
      <div className="mt-8 grid items-start gap-6 lg:grid-cols-2">
        <Section title="Details">
          <dl className="mt-3">
            <Detail term="Status">{ACTIVITY_STATUS_LABELS[status]}</Detail>
            <Detail term="Priority">
              <Priority priority={activity.priority} />
            </Detail>
            <Detail term="Due">{activity.dueAt ? formatMoment(activity.dueAt) : NONE}</Detail>
            {activity.completedAt && (
              <Detail term="Completed">{formatMoment(activity.completedAt)}</Detail>
            )}
            <Detail term="Assigned to">
              {activity.assignedTo ? members.get(activity.assignedTo) : 'Nobody'}
            </Detail>
            <Detail term="Contact">
              {contact ? `${contact.firstName} ${contact.lastName}` : NONE}
            </Detail>
            <Detail term="Deal">
              {deal ? (
                <Link to={`${dealsPath}/${deal.id}`} className="text-pine underline">
                  {deal.title}
                </Link>
              ) : (
                NONE
              )}
            </Detail>
            <Detail term="Added">{formatMoment(activity.createdAt)}</Detail>
            <Detail term="Last changed">{formatMoment(activity.updatedAt)}</Detail>
          </dl>
        </Section>
        <Section title="Description">
          <p
            className={`mt-3 max-w-prose wrap-anywhere whitespace-pre-line ${activity.description ? '' : 'text-muted'}`}
          >
            {activity.description ?? 'No description.'}
          </p>
        </Section>
      </div>
    </>
  );
}
