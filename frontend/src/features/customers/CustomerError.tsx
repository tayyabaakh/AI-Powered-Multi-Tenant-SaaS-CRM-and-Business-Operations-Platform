import { RecordError } from '../organizations/RecordError';
import { useCustomerContext } from './use-customers';

interface CustomerErrorProps {
  title: string;
  query: { error: unknown; refetch: () => unknown; isFetching: boolean };
}

export function CustomerError({ title, query }: CustomerErrorProps) {
  const { basePath } = useCustomerContext();
  return (
    <RecordError
      title={title}
      query={query}
      missing={{
        code: 'CUSTOMER_NOT_FOUND',
        title: 'This customer does not exist',
        listPath: basePath,
        listLabel: 'Go to all customers',
      }}
    />
  );
}
