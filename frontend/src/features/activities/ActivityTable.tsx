import { Link, useSearchParams } from 'react-router';
import { ACTIVITY_TYPE_LABELS } from '../../lib/activity-options';
import { useMemberLabels } from '../customers/use-customers';
import type { Activity } from './activities-api';
import { DueTime, Priority } from './ActivityLabels';
import { CompleteButton } from './CompleteButton';
import { useActivityContext, type useStatusChange } from './use-activities';

interface ActivityTableProps {
  activities: Activity[];
  changes: Pick<ReturnType<typeof useStatusChange>, 'change' | 'pendingId'>;
}

export function ActivityTable({ activities, changes }: ActivityTableProps) {
  const { basePath, customersPath, dealsPath } = useActivityContext();
  const [params] = useSearchParams();
  const members = useMemberLabels();
  const cell = 'px-4 py-3 align-top';
  const wide = `${cell} hidden lg:table-cell`;
  const assignee = ({ assignedTo }: Activity) => (assignedTo ? members.get(assignedTo) : 'Nobody');
  return (
    <table className="w-full border-separate border-spacing-0 rounded-md border border-line bg-surface text-left">
      <caption className="sr-only">Activities</caption>
      <thead className="text-sm text-muted">
        <tr>
          <th scope="col" className={cell}>
            Activity
          </th>
          <th scope="col" className={`${cell} hidden sm:table-cell`}>
            Due
          </th>
          <th scope="col" className={wide}>
            Priority
          </th>
          <th scope="col" className={wide}>
            Assigned to
          </th>
          <th scope="col" className={cell}>
            <span className="sr-only">Actions</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {activities.map((activity) => (
          <tr key={activity.id} className="*:border-t *:border-line hover:bg-pine-soft/50">
            <td className={`${cell} wrap-anywhere`}>
              <Link
                to={`${basePath}/${activity.id}`}
                state={{ filters: params.toString() }}
                className="font-bold text-pine underline-offset-4 hover:underline"
              >
                {activity.title}
              </Link>
              <span className="block text-sm text-muted">
                {ACTIVITY_TYPE_LABELS[activity.type]} for{' '}
                <Link
                  to={`${customersPath}/${activity.customer.id}`}
                  className="underline-offset-4 hover:underline"
                >
                  {activity.customer.name}
                </Link>
              </span>
              {activity.deal && (
                <Link
                  to={`${dealsPath}/${activity.deal.id}`}
                  className="block text-sm text-muted underline-offset-4 hover:underline"
                >
                  {activity.deal.title}
                </Link>
              )}
              {/* What the hidden columns say, for smaller screens. */}
              <span className="mt-1 block text-sm sm:hidden">
                <DueTime activity={activity} />
              </span>
              <span className="mt-1 flex flex-wrap gap-x-4 text-sm text-muted lg:hidden">
                <Priority priority={activity.priority} />
                <span>Assigned to: {assignee(activity)}</span>
              </span>
            </td>
            <td className={`${cell} hidden sm:table-cell`}>
              <DueTime activity={activity} />
            </td>
            <td className={wide}>
              <Priority priority={activity.priority} />
            </td>
            <td className={wide}>{assignee(activity)}</td>
            <td className={`${cell} text-right`}>
              <CompleteButton activity={activity} changes={changes} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
