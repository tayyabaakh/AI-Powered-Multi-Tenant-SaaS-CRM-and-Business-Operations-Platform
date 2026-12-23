import { SearchField } from '../../components/ui/SearchField';
import { SelectField } from '../../components/ui/SelectField';
import { STATUS_LABELS } from './customer-labels';
import { SORT_OPTIONS, type CustomerFilterChange } from './customer-search-params';
import { CUSTOMER_STATUSES, type CustomerQuery } from './customers-api';
import { useAssigneeOptions } from './use-customers';

interface CustomerFiltersProps {
  query: CustomerQuery;
  onChange: (change: CustomerFilterChange) => void;
}

export function CustomerFilters({ query, onChange }: CustomerFiltersProps) {
  const assignees = useAssigneeOptions();
  return (
    <form
      role="search"
      aria-label="Customers"
      onSubmit={(event) => event.preventDefault()}
      className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-[minmax(0,2fr)_repeat(3,minmax(0,1fr))]"
    >
      <div className="col-span-2 sm:col-span-3 lg:col-span-1">
        <SearchField
          placeholder="Name, company, email or phone"
          value={query.search}
          onSearch={(search) => onChange({ search })}
        />
      </div>
      <SelectField
        label="Status"
        value={query.status}
        onChange={(event) => onChange({ status: event.target.value })}
        options={[
          { value: '', label: 'All' },
          ...CUSTOMER_STATUSES.map((value) => ({ value, label: STATUS_LABELS[value] })),
        ]}
      />
      <SelectField
        label="Assigned to"
        value={query.assignedTo}
        onChange={(event) => onChange({ assignedTo: event.target.value })}
        options={assignees}
      />
      <div className="col-span-2 sm:col-span-1">
        <SelectField
          label="Sort by"
          value={`${query.sort}-${query.order}`}
          onChange={(event) => onChange({ sort: event.target.value })}
          options={SORT_OPTIONS}
        />
      </div>
    </form>
  );
}
