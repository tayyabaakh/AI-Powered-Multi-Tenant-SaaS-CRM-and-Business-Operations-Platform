import { RecordError } from '../organizations/RecordError';
import { useDealContext } from './use-deals';

interface DealErrorProps {
  title: string;
  query: { error: unknown; refetch: () => unknown; isFetching: boolean };
}

export function DealError({ title, query }: DealErrorProps) {
  const { basePath } = useDealContext();
  return (
    <RecordError
      title={title}
      query={query}
      missing={{
        code: 'DEAL_NOT_FOUND',
        title: 'This deal does not exist',
        listPath: basePath,
        listLabel: 'Go to all deals',
      }}
    />
  );
}
