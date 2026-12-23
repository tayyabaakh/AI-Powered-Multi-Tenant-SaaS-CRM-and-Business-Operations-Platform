import type { ReactNode } from 'react';
import { describeError } from '../../lib/describe-error';
import { Button } from './Button';

interface StateMessageProps {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  role?: 'alert';
}

/** An empty, missing, or failed part of a page: what happened, and what to do next. */
export function StateMessage({ title, children, action, role }: StateMessageProps) {
  return (
    <div role={role} className="max-w-prose py-6">
      <h2 className="text-xl font-bold">{title}</h2>
      {children && <div className="mt-2 text-muted">{children}</div>}
      {action && <div className="mt-5 flex flex-wrap gap-3">{action}</div>}
    </div>
  );
}

interface ErrorStateProps {
  title: string;
  error: unknown;
  onRetry: () => void;
  isRetrying?: boolean;
}

export function ErrorState({ title, error, onRetry, isRetrying = false }: ErrorStateProps) {
  return (
    <StateMessage
      role="alert"
      title={title}
      action={
        <Button onClick={onRetry} pendingLabel={isRetrying && 'Trying again…'}>
          Try again
        </Button>
      }
    >
      {describeError(error)}
    </StateMessage>
  );
}
