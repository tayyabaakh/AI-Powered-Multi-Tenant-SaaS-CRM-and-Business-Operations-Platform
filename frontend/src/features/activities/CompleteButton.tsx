import { Button } from '../../components/ui/Button';
import type { Activity } from './activities-api';
import { canEditActivity } from './activity-permissions';
import { useActivityContext, type useStatusChange } from './use-activities';

interface CompleteButtonProps {
  activity: Activity;
  changes: Pick<ReturnType<typeof useStatusChange>, 'change' | 'pendingId'>;
}

/** Only for pending activities that this person may change. */
export function CompleteButton({ activity, changes }: CompleteButtonProps) {
  const { role, userId } = useActivityContext();
  if (activity.status !== 'pending' || !canEditActivity(role, userId, activity)) return null;
  const isPending = changes.pendingId === activity.id;
  return (
    <Button
      variant="secondary"
      aria-label={`Complete ${activity.title}`}
      pendingLabel={isPending && 'Saving…'}
      onClick={() => void changes.change(activity, 'completed')}
    >
      Complete
    </Button>
  );
}
