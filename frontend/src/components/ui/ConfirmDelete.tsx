import { useEffect, useRef, useState, type ReactNode } from 'react';
import { describeError } from '../../lib/describe-error';
import { Button } from './Button';
import { Notice } from './Notice';

interface ConfirmDeleteProps {
  /** Text of the button that starts and confirms, for example "Delete customer". */
  label: string;
  /** Tells apart several buttons with the same text. */
  accessibleLabel?: string;
  question: string;
  consequence?: ReactNode;
  onDelete: () => Promise<void>;
}

/** Asks in place before deleting. The question takes the focus, and gives it back on cancel. */
export function ConfirmDelete({
  label,
  accessibleLabel,
  question,
  consequence,
  onDelete,
}: ConfirmDeleteProps) {
  const [isAsking, setIsAsking] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const panel = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLDivElement>(null);
  const wasAsking = useRef(false);

  useEffect(() => {
    if (isAsking) panel.current?.focus();
    else if (wasAsking.current) button.current?.querySelector('button')?.focus();
    wasAsking.current = isAsking;
  }, [isAsking]);

  const cancel = (): void => {
    if (isDeleting) return;
    setIsAsking(false);
    setError(null);
  };
  const confirm = async (): Promise<void> => {
    setIsDeleting(true);
    setError(null);
    try {
      await onDelete();
    } catch (reason) {
      setError(reason);
    } finally {
      setIsDeleting(false);
    }
  };

  if (!isAsking) {
    return (
      <div ref={button}>
        <Button variant="secondary" aria-label={accessibleLabel} onClick={() => setIsAsking(true)}>
          {label}
        </Button>
      </div>
    );
  }
  return (
    <div
      ref={panel}
      role="group"
      aria-label={question}
      tabIndex={-1}
      onKeyDown={(event) => event.key === 'Escape' && cancel()}
      className="w-full basis-full rounded-md border border-danger bg-surface p-4"
    >
      <p className="font-bold">{question}</p>
      {consequence && <p className="mt-1 text-muted">{consequence}</p>}
      {error !== null && (
        <div className="mt-3">
          <Notice tone="error">{describeError(error)}</Notice>
        </div>
      )}
      <div className="mt-4 flex flex-wrap gap-3">
        <Button
          variant="danger"
          pendingLabel={isDeleting && 'Deleting…'}
          onClick={() => void confirm()}
        >
          {label}
        </Button>
        <Button variant="secondary" onClick={cancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
