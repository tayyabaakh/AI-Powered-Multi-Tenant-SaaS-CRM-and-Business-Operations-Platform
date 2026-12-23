import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { Button } from '../../components/ui/Button';
import { SearchField } from '../../components/ui/SearchField';
import { SelectField } from '../../components/ui/SelectField';
import { TextField } from '../../components/ui/TextField';
import {
  DEAL_CURRENCIES,
  DEAL_STAGE_LABELS,
  DEAL_STAGES,
  MONEY_PATTERN,
} from '../../lib/deal-pipeline';
import { CustomerPicker } from '../customers/CustomerPicker';
import { useAssigneeOptions } from '../customers/use-customers';
import { DEAL_SORT_OPTIONS, type DealQueryChange, type DealView } from './deal-search-params';
import type { DealQuery } from './deals-api';

interface DealFiltersProps {
  query: DealQuery;
  view: DealView;
  onChange: (change: DealQueryChange) => void;
}

const amount = z
  .string()
  .trim()
  .refine(
    (value) => value === '' || MONEY_PATTERN.test(value),
    'Enter an amount like 1250.50, without separators.',
  );
const rangeSchema = z
  .object({
    expectedCloseFrom: z.string(),
    expectedCloseTo: z.string(),
    currency: z.string(),
    minValue: amount,
    maxValue: amount,
  })
  .refine(({ expectedCloseFrom: from, expectedCloseTo: to }) => !from || !to || from <= to, {
    path: ['expectedCloseTo'],
    message: 'Choose a day on or after the first one.',
  })
  .refine(({ currency, minValue, maxValue }) => currency || (!minValue && !maxValue), {
    path: ['currency'],
    message: 'Choose the currency of these amounts.',
  });
type RangeValues = z.infer<typeof rangeSchema>;

/** Applied together, because half a range or an amount without a currency means nothing. */
function RangeFilters({
  values,
  onChange,
}: {
  values: RangeValues;
  onChange: DealFiltersProps['onChange'];
}) {
  const form = useForm<RangeValues>({
    resolver: zodResolver(rangeSchema),
    values,
  });
  const { errors } = form.formState;
  return (
    <form
      noValidate
      aria-label="Close date and value"
      onSubmit={form.handleSubmit((next) => onChange(next))}
      className="grid items-start gap-4 border-t border-line px-4 py-4 sm:grid-cols-2 lg:grid-cols-5"
    >
      <TextField type="date" label="Expected close from" {...form.register('expectedCloseFrom')} />
      <TextField
        type="date"
        label="Expected close to"
        error={errors.expectedCloseTo?.message}
        {...form.register('expectedCloseTo')}
      />
      <SelectField
        label="Currency"
        error={errors.currency?.message}
        options={[
          { value: '', label: 'All' },
          ...DEAL_CURRENCIES.map((value) => ({ value, label: value })),
        ]}
        {...form.register('currency')}
      />
      <TextField
        label="Value from"
        inputMode="decimal"
        autoComplete="off"
        error={errors.minValue?.message}
        {...form.register('minValue')}
      />
      <TextField
        label="Value to"
        inputMode="decimal"
        autoComplete="off"
        error={errors.maxValue?.message}
        {...form.register('maxValue')}
      />
      <Button type="submit" variant="secondary" className="justify-self-start">
        Apply
      </Button>
    </form>
  );
}

export function DealFilters({ query, view, onChange }: DealFiltersProps) {
  const assignees = useAssigneeOptions();
  const { expectedCloseFrom, expectedCloseTo, currency, minValue, maxValue } = query;
  const ranges = { expectedCloseFrom, expectedCloseTo, currency, minValue, maxValue };
  const active = Object.values(ranges).filter(Boolean).length;
  return (
    <div role="search" aria-label="Deals">
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-6">
        <div className="col-span-2 sm:col-span-1 lg:col-span-3">
          <SearchField
            placeholder="Title or customer"
            value={query.search}
            onSearch={(search) => onChange({ search })}
          />
        </div>
        <div className="col-span-2 sm:col-span-1 lg:col-span-3">
          <CustomerPicker
            label="Customer"
            placeholder="All. Type to find one"
            value={query.customerId}
            onChange={(customerId) => onChange({ customerId })}
          />
        </div>
        {view === 'list' && (
          <div className="lg:col-span-2">
            <SelectField
              label="Stage"
              value={query.stage}
              onChange={(event) => onChange({ stage: event.target.value })}
              options={[
                { value: '', label: 'All' },
                ...DEAL_STAGES.map((value) => ({ value, label: DEAL_STAGE_LABELS[value] })),
              ]}
            />
          </div>
        )}
        <div className="lg:col-span-2">
          <SelectField
            label="Assigned to"
            value={query.assignedTo}
            onChange={(event) => onChange({ assignedTo: event.target.value })}
            options={assignees}
          />
        </div>
        <div className="lg:col-span-2">
          <SelectField
            label="Sort by"
            value={`${query.sort}-${query.order}`}
            onChange={(event) => onChange({ sort: event.target.value })}
            options={DEAL_SORT_OPTIONS}
          />
        </div>
      </div>
      <details open={active > 0 || undefined} className="mt-4 rounded-md border border-line">
        <summary className="min-h-11 cursor-pointer px-4 py-2.5 font-semibold">
          Close date and value{active > 0 && ` (${active} set)`}
        </summary>
        <RangeFilters values={ranges} onChange={onChange} />
      </details>
    </div>
  );
}
