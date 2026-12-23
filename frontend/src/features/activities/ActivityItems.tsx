import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { ACTIVITY_TYPE_LABELS } from '../../lib/activity-options';
import { useMemberLabels } from '../customers/use-customers';
import type { Activity } from './activities-api';
import { DueTime, Priority } from './ActivityLabels';
import { useActivityContext } from './use-activities';

interface ActivityItemsProps {
  activities: Activity[];
  /** What the page does not already say. */
  showCustomer?: boolean;
  showDeal?: boolean;
  /** For example a button that completes the activity. */
  action?: (activity: Activity) => ReactNode;
}

/** A short list of activities, for pages about something else. */
export function ActivityItems({
  activities,
  showCustomer = false,
  showDeal = false,
  action,
}: ActivityItemsProps) {
  const { basePath } = useActivityContext();
  const members = useMemberLabels();
  return (
    <ul>
      {activities.map((activity) => (
        <li
          key={activity.id}
          className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 border-b border-line py-3 last:border-0"
        >
          <div className="min-w-0 flex-1 basis-52 wrap-anywhere">
            <Link
              to={`${basePath}/${activity.id}`}
              className="font-bold text-pine underline-offset-4 hover:underline"
            >
              {activity.title}
            </Link>
            <p className="flex flex-wrap gap-x-4 text-sm">
              <span>{ACTIVITY_TYPE_LABELS[activity.type]}</span>
              <span>
                <DueTime activity={activity} />
              </span>
            </p>
            <p className="flex flex-wrap items-center gap-x-4 text-sm text-muted">
              {activity.status === 'pending' && <Priority priority={activity.priority} />}
              {showCustomer && <span>{activity.customer.name}</span>}
              {showDeal && activity.deal && <span>{activity.deal.title}</span>}
              <span>
                <span className="sr-only">Assigned to </span>
                {activity.assignedTo ? members.get(activity.assignedTo) : 'Nobody assigned'}
              </span>
            </p>
          </div>
          {action?.(activity)}
        </li>
      ))}
    </ul>
  );
}
