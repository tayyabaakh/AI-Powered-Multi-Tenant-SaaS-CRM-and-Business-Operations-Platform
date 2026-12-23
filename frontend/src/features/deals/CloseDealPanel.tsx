import { useEffect, useRef, useState } from 'react';
import { Button } from '../../components/ui/Button';
import { Notice } from '../../components/ui/Notice';
import { TextField } from '../../components/ui/TextField';
import { DEAL_STAGE_LABELS, type DealStage } from '../../lib/deal-pipeline';
import { describeError, getFieldErrors } from '../../lib/describe-error';
import { today } from '../../lib/format-date';
import { canReopen } from './deal-permissions';
import { useDealContext } from './use-deals';

interface CloseDealPanelProps {
  title: string;
  stage: DealStage;
  onClose: (actualCloseDate: string) => Promise<void>;
  onCancel: () => void;
}

/** Closing ends the work on a deal, so it asks for the date first. Takes the focus. */
export function CloseDealPanel({ title, stage, onClose, onCancel }: CloseDealPanelProps) {
  const { role } = useDealContext();
  const [date, setDate] = useState(today);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const panel = useRef<HTMLFormElement>(null);
  useEffect(() => panel.current?.focus(), []);

  const question = `Move ${title} to ${DEAL_STAGE_LABELS[stage]}?`;
  const dateError = getFieldErrors(error)['actualCloseDate'];
  return (
    <form
      ref={panel}
      noValidate
      aria-label={question}
      tabIndex={-1}
      onKeyDown={(event) => event.key === 'Escape' && !isSaving && onCancel()}
      onSubmit={(event) => {
        event.preventDefault();
        setIsSaving(true);
        setError(null);
        onClose(date)
          .catch(setError)
          .finally(() => setIsSaving(false));
      }}
      className="w-full basis-full rounded-md border border-line-strong bg-surface p-4"
    >
      <p className="font-bold break-words">{question}</p>
      {!canReopen(role, stage) && (
        <p className="mt-1 text-muted">
          {stage === 'closed_won'
            ? 'Only an owner or admin can reopen it afterwards.'
            : 'Only a manager, admin or owner can reopen it afterwards.'}
        </p>
      )}
      {error !== null && !dateError && (
        <div className="mt-3">
          <Notice tone="error">{describeError(error)}</Notice>
        </div>
      )}
      <div className="mt-4 max-w-56">
        <TextField
          type="date"
          label="Closed on"
          max={today()}
          value={date}
          error={dateError}
          onChange={(event) => setDate(event.target.value)}
        />
      </div>
      <div className="mt-4 flex flex-wrap gap-3">
        <Button type="submit" pendingLabel={isSaving && 'Closing deal…'}>
          Close deal
        </Button>
        <Button variant="secondary" onClick={() => !isSaving && onCancel()}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
