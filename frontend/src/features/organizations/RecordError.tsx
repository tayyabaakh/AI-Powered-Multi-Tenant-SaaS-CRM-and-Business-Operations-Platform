import { Link } from 'react-router';
import { buttonClass } from '../../components/ui/button-class';
import { ErrorState, StateMessage } from '../../components/ui/StateMessage';
import { hasErrorCode } from '../../lib/describe-error';
import { NoAccess } from './NoAccess';

interface RecordErrorProps {
  /** What did not load, for failures that a retry may solve. */
  title: string;
  query: { error: unknown; refetch: () => unknown; isFetching: boolean };
  /** What to say when the record does not exist, or not in this organization. */
  missing: { code: string; title: string; listPath: string; listLabel: string };
}

/** Why records are not there: no access any more, no such record, or a failure. */
export function RecordError({ title, query, missing }: RecordErrorProps) {
  if (hasErrorCode(query.error, 'ORG_ACCESS_DENIED')) {
    return <NoAccess />;
  }
  // An address that is not even an ID is answered with a validation error.
  if ([missing.code, 'VALIDATION_ERROR'].some((code) => hasErrorCode(query.error, code))) {
    return (
      <StateMessage
        title={missing.title}
        action={
          <Link to={missing.listPath} className={buttonClass('primary')}>
            {missing.listLabel}
          </Link>
        }
      >
        It may have been deleted, or it may belong to another organization.
      </StateMessage>
    );
  }
  return (
    <ErrorState
      title={title}
      error={query.error}
      onRetry={() => void query.refetch()}
      isRetrying={query.isFetching}
    />
  );
}
