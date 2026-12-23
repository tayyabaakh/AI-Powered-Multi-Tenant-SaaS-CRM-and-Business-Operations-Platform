import { Notice } from '../../components/ui/Notice';
import {
  ACTIVITY_PRIORITIES,
  ACTIVITY_PRIORITY_LABELS,
  type ActivityPriority,
} from '../../lib/activity-options';
import { describeError } from '../../lib/describe-error';
import { formatDue, formatMoment } from '../../lib/format-date';
import type { Activity } from './activities-api';
import type { StatusFeedback } from './use-activities';

/** One to three bars beside the word. Red stays reserved for what is overdue. */
export function Priority({ priority }: { priority: ActivityPriority }) {
  const level = ACTIVITY_PRIORITIES.indexOf(priority);
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap">
      <span aria-hidden="true" className="flex items-end gap-0.5">
        {['h-1.5', 'h-2.5', 'h-3.5'].map((height, index) => (
          <span
            key={height}
            className={`w-1 rounded-[1px] ${height} ${index <= level ? 'bg-ink' : 'bg-line'}`}
          />
        ))}
      </span>
      <span className={priority === 'high' ? 'font-bold' : ''}>
        {ACTIVITY_PRIORITY_LABELS[priority]}
      </span>
    </span>
  );
}

/** When it is due, or what became of it. */
export function DueTime({ activity }: { activity: Activity }) {
  const { status, dueAt, completedAt, isOverdue } = activity;
  if (status === 'completed' && completedAt) return <>Completed {formatMoment(completedAt)}</>;
  if (status === 'cancelled') return <>Cancelled</>;
  if (!dueAt) return <span className="text-muted">No due date</span>;
  if (!isOverdue) return <>{formatDue(dueAt)}</>;
  return (
    <span className="font-semibold text-danger">
      Overdue<span className="font-normal">, {formatDue(dueAt)}</span>
    </span>
  );
}

/** The result of a status change, announced and in the place where the focus goes. */
export function StatusFeedbackMessage({ message, error, messageRef }: StatusFeedback) {
  return (
    <>
      <p
        ref={messageRef}
        role="status"
        tabIndex={-1}
        className={message ? 'my-3 font-semibold break-words text-pine' : undefined}
      >
        {message}
      </p>
      {error !== null && (
        <div className="my-3">
          <Notice tone="error">{describeError(error)}</Notice>
        </div>
      )}
    </>
  );
}
