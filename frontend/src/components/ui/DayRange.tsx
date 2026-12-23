import { useEffect, useState } from 'react';
import { Button } from './Button';
import { TextField } from './TextField';

interface DayRangeProps {
  /** Names the form, and with it the two fields. */
  label: string;
  from: string;
  to: string;
  onChange: (range: { from: string; to: string }) => void;
}

/** Two days, both included. Applied together, because a half-typed date means nothing. */
export function DayRange({ label, from, to, onChange }: DayRangeProps) {
  const [values, setValues] = useState({ from, to });
  const [error, setError] = useState('');
  // Changed from outside: by the back button, or by clearing the filters.
  useEffect(() => {
    setValues({ from, to });
    setError('');
  }, [from, to]);
  return (
    <form
      noValidate
      aria-label={label}
      onSubmit={(event) => {
        event.preventDefault();
        const isReversed = values.from && values.to && values.from > values.to;
        setError(isReversed ? 'Choose a day on or after the first one.' : '');
        if (!isReversed) onChange(values);
      }}
      className="grid grid-cols-2 items-start gap-4 sm:grid-cols-[12rem_12rem_auto] sm:justify-start"
    >
      <TextField
        type="date"
        label={`${label} from`}
        value={values.from}
        onChange={(event) => setValues({ ...values, from: event.target.value })}
      />
      <TextField
        type="date"
        label={`${label} to`}
        error={error}
        value={values.to}
        onChange={(event) => setValues({ ...values, to: event.target.value })}
      />
      <Button type="submit" variant="secondary" className="justify-self-start sm:mt-[1.8125rem]">
        Apply
      </Button>
    </form>
  );
}
