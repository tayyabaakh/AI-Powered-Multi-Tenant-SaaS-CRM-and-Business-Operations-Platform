interface ToggleGroupProps<T extends string> {
  /** What is being chosen, for screen readers. */
  label: string;
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (value: T) => void;
}

/** A few choices side by side, one of which is active. */
export function ToggleGroup<T extends string>({
  label,
  value,
  options,
  onChange,
}: ToggleGroupProps<T>) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
          className="min-h-11 rounded-md px-3 font-semibold hover:bg-pine-soft aria-pressed:bg-pine aria-pressed:text-white"
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
