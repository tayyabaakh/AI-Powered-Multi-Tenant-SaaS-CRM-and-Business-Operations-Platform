import { useEffect, useRef, useState } from 'react';
import { TextField } from './TextField';

const TYPING_PAUSE_MS = 300;

interface SearchFieldProps {
  placeholder: string;
  value: string;
  onSearch: (text: string) => void;
}

/** Applies the search when typing pauses. The address stays the source of all filters. */
export function SearchField({ placeholder, value, onSearch }: SearchFieldProps) {
  const [text, setText] = useState(value);
  const applied = useRef(value);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // The latest one: another filter may change during the pause, and must not be undone by it.
  const search = useRef(onSearch);
  useEffect(() => {
    search.current = onSearch;
  });

  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    // Changed from outside: by the back button, or by clearing the filters.
    if (value !== applied.current) {
      clearTimeout(timer.current);
      applied.current = value;
      setText(value);
    }
  }, [value]);

  return (
    <TextField
      type="search"
      label="Search"
      placeholder={placeholder}
      autoComplete="off"
      maxLength={100}
      value={text}
      onChange={(event) => {
        const next = event.target.value;
        setText(next);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => {
          if (next.trim() === applied.current) return;
          applied.current = next.trim();
          search.current(applied.current);
        }, TYPING_PAUSE_MS);
      }}
    />
  );
}
