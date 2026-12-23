import { RecordError } from '../organizations/RecordError';
import { useActivityContext } from './use-activities';

interface ActivityErrorProps {
  title: string;
  query: { error: unknown; refetch: () => unknown; isFetching: boolean };
}

export function ActivityError({ title, query }: ActivityErrorProps) {
  const { basePath } = useActivityContext();
  return (
    <RecordError
      title={title}
      query={query}
      missing={{
        code: 'ACTIVITY_NOT_FOUND',
        title: 'This activity does not exist',
        listPath: basePath,
        listLabel: 'Go to all activities',
      }}
    />
  );
}
