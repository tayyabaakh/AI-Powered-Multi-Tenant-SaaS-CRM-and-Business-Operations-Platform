import { DayRange } from '../../components/ui/DayRange';
import { SearchField } from '../../components/ui/SearchField';
import { SelectField } from '../../components/ui/SelectField';
import { ToggleGroup } from '../../components/ui/ToggleGroup';
import {
  ACTIVITY_PRIORITIES,
  ACTIVITY_PRIORITY_LABELS,
  ACTIVITY_TYPE_LABELS,
  ACTIVITY_TYPES,
} from '../../lib/activity-options';
import { CustomerPicker } from '../customers/CustomerPicker';
import { useAssigneeOptions } from '../customers/use-customers';
import { useCustomerDeals } from '../deals/use-deals';
import type { ActivityQuery } from './activities-api';
import {
  ACTIVITY_SORT_OPTIONS,
  SHOW_OPTIONS,
  type ActivityQueryChange,
} from './activity-search-params';

interface ActivityFiltersProps {
  query: ActivityQuery;
  onChange: (change: ActivityQueryChange) => void;
}

export function ActivityFilters({ query, onChange }: ActivityFiltersProps) {
  const assignees = useAssigneeOptions();
  const deals = useCustomerDeals(query.customerId);
  const { from, to } = query;
  const days = [from, to].filter(Boolean).length;
  return (
    <div role="search" aria-label="Activities">
      <ToggleGroup
        label="Show"
        value={query.show}
        options={SHOW_OPTIONS}
        onChange={(show) => onChange({ show })}
      />
      <div className="mt-5 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="col-span-2">
          <SearchField
            placeholder="Title or customer"
            value={query.search}
            onSearch={(search) => onChange({ search })}
          />
        </div>
        <div className={query.customerId ? 'col-span-2 sm:col-span-1' : 'col-span-2'}>
          <CustomerPicker
            label="Customer"
            placeholder="All. Type to find one"
            value={query.customerId}
            onChange={(customerId) => onChange({ customerId })}
          />
        </div>
        {query.customerId && (
          <div className="col-span-2 sm:col-span-1">
            <SelectField
              label="Deal"
              value={query.dealId}
              onChange={(event) => onChange({ dealId: event.target.value })}
              options={[
                { value: '', label: 'All' },
                ...(deals.data ?? []).map(({ id, title }) => ({ value: id, label: title })),
              ]}
            />
          </div>
        )}
        <SelectField
          label="Type"
          value={query.type}
          onChange={(event) => onChange({ type: event.target.value })}
          options={[
            { value: '', label: 'All' },
            ...ACTIVITY_TYPES.map((value) => ({ value, label: ACTIVITY_TYPE_LABELS[value] })),
          ]}
        />
        <SelectField
          label="Priority"
          value={query.priority}
          onChange={(event) => onChange({ priority: event.target.value })}
          options={[
            { value: '', label: 'All' },
            ...ACTIVITY_PRIORITIES.map((value) => ({
              value,
              label: ACTIVITY_PRIORITY_LABELS[value],
            })),
          ]}
        />
        <SelectField
          label="Assigned to"
          value={query.assignedTo}
          onChange={(event) => onChange({ assignedTo: event.target.value })}
          options={assignees}
        />
        <SelectField
          label="Sort by"
          value={`${query.sort}-${query.order}`}
          onChange={(event) => onChange({ sort: event.target.value })}
          options={ACTIVITY_SORT_OPTIONS}
        />
      </div>
      <details open={days > 0 || undefined} className="mt-4 rounded-md border border-line">
        <summary className="min-h-11 cursor-pointer px-4 py-2.5 font-semibold">
          Due date{days > 0 && ` (${days} set)`}
        </summary>
        <div className="border-t border-line p-4">
          <DayRange label="Due" from={from} to={to} onChange={onChange} />
        </div>
      </details>
    </div>
  );
}
