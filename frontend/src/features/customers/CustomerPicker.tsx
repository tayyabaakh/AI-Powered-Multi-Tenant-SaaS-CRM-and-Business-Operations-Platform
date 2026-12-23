import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Field, type FieldProps } from '../../components/ui/Field';
import type { Customer } from './customers-api';
import { useCustomer, useCustomers } from './use-customers';

const TYPING_PAUSE_MS = 300;

interface CustomerPickerProps extends FieldProps {
  /** ID of the chosen customer, or blank. */
  value: string;
  onChange: (customerId: string) => void;
  placeholder?: string;
}

/**
 * Finds one customer among any number: type part of the name, then choose. Follows the combobox
 * pattern, so arrow keys, Enter and Escape work, and screen readers announce the options.
 */
export function CustomerPicker({ value, onChange, placeholder, ...field }: CustomerPickerProps) {
  const chosen = useCustomer(value);
  const chosenName = value === '' ? '' : (chosen.data?.name ?? '');
  /** What is being typed, or `null` while the name of the chosen customer is shown. */
  const [text, setText] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [isOpen, setIsOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const list = useRef<HTMLUListElement>(null);

  useEffect(() => {
    const timer = setTimeout(() => setSearch((text ?? '').trim()), TYPING_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [text]);
  useEffect(() => {
    list.current?.children[active]?.scrollIntoView?.({ block: 'nearest' });
  }, [active]);

  const query = useCustomers(
    { page: 1, search, status: '', assignedTo: '', sort: 'name', order: 'asc' },
    isOpen,
  );
  const customers = query.data?.customers ?? [];
  const isCurrent = !query.isPlaceholderData && search === (text ?? '').trim();
  const more = (query.data?.pagination.total ?? 0) - customers.length;

  const close = (): void => {
    setIsOpen(false);
    setText(null);
    setActive(-1);
  };
  const choose = (customer: Customer): void => {
    onChange(customer.id);
    close();
  };
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!isOpen) {
        setIsOpen(true);
        return;
      }
      const step = event.key === 'ArrowDown' ? 1 : -1;
      const count = customers.length;
      if (count > 0) {
        setActive((index) =>
          index === -1 && step === -1 ? count - 1 : (index + step + count) % count,
        );
      }
    } else if (event.key === 'Enter' && isOpen) {
      // Not the form: Enter chooses here.
      event.preventDefault();
      const customer = customers[active];
      if (customer && isCurrent) choose(customer);
    } else if (event.key === 'Escape' && isOpen) {
      event.stopPropagation();
      close();
    }
  };

  const status = query.isError
    ? 'The customers did not load. Try again.'
    : !isCurrent || query.isPending
      ? 'Searching…'
      : customers.length === 0
        ? 'No customer matches.'
        : more > 0
          ? `${more} more. Keep typing to find them.`
          : '';

  return (
    <Field {...field}>
      {(control) => (
        <div className="relative w-full">
          <input
            {...control}
            role="combobox"
            aria-expanded={isOpen}
            aria-controls={`${control.id}-options`}
            aria-autocomplete="list"
            aria-activedescendant={
              isOpen && customers[active] ? `${control.id}-${customers[active].id}` : undefined
            }
            autoComplete="off"
            maxLength={100}
            placeholder={placeholder}
            value={text ?? chosenName}
            onChange={(event) => {
              setText(event.target.value);
              setIsOpen(true);
              setActive(-1);
              if (event.target.value === '') onChange('');
            }}
            onClick={() => setIsOpen(true)}
            onKeyDown={onKeyDown}
            onBlur={close}
            className="min-h-11 w-full min-w-0 rounded-md bg-transparent px-3 text-base"
          />
          <div
            hidden={!isOpen}
            // Keeps the focus in the field, so that a click is not a blur first.
            onMouseDown={(event) => event.preventDefault()}
            className="absolute top-full right-0 left-0 z-10 mt-1 overflow-hidden rounded-md border border-line-strong bg-surface shadow-lg"
          >
            <ul
              ref={list}
              id={`${control.id}-options`}
              role="listbox"
              aria-label={field.label}
              className="max-h-64 overflow-y-auto"
            >
              {isCurrent &&
                customers.map((customer, index) => (
                  <li
                    key={customer.id}
                    id={`${control.id}-${customer.id}`}
                    role="option"
                    aria-selected={customer.id === value}
                    onClick={() => choose(customer)}
                    className={`min-h-11 cursor-pointer px-3 py-2 break-words hover:bg-canvas ${
                      index === active ? 'bg-pine-soft' : ''
                    } ${customer.id === value ? 'font-bold' : ''}`}
                  >
                    {customer.name}
                    {customer.company && (
                      <span className="block text-sm font-normal text-muted">
                        {customer.company}
                      </span>
                    )}
                  </li>
                ))}
            </ul>
            <p role="status" className={status ? 'px-3 py-2 text-sm text-muted' : undefined}>
              {isOpen && status}
            </p>
          </div>
        </div>
      )}
    </Field>
  );
}
