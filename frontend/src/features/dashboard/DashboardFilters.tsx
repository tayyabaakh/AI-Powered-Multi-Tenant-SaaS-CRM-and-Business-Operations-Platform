import { DayRange } from '../../components/ui/DayRange';
import { SelectField } from '../../components/ui/SelectField';
import { DEAL_STAGE_LABELS, DEAL_STAGES } from '../../lib/deal-pipeline';
import { useAssigneeOptions } from '../customers/use-customers';
import {
  PERIOD_OPTIONS,
  type DashboardQuery,
  type DashboardQueryChange,
} from './dashboard-search-params';

interface DashboardFiltersProps {
  query: DashboardQuery;
  onChange: (change: DashboardQueryChange) => void;
}

export function DashboardFilters({ query, onChange }: DashboardFiltersProps) {
  const assignees = useAssigneeOptions();
  return (
    <div role="search" aria-label="Dashboard" className="space-y-4">
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
        <div className="col-span-2 sm:col-span-1">
          <SelectField
            label="Period"
            value={query.period}
            onChange={(event) => onChange({ period: event.target.value })}
            options={[...PERIOD_OPTIONS]}
          />
        </div>
        <SelectField
          label="Assigned to"
          value={query.assignedTo}
          onChange={(event) => onChange({ assignedTo: event.target.value })}
          options={assignees}
        />
        <SelectField
          label="Deal stage"
          value={query.stage}
          onChange={(event) => onChange({ stage: event.target.value })}
          options={[
            { value: '', label: 'All' },
            ...DEAL_STAGES.map((value) => ({ value, label: DEAL_STAGE_LABELS[value] })),
          ]}
        />
      </div>
      {query.period === 'custom' && (
        <DayRange label="Period" from={query.from} to={query.to} onChange={onChange} />
      )}
      {query.period !== '' && (
        <p className="max-w-prose text-sm text-muted">
          Counts customers, contacts and deals added in this period, and activities due in it.
        </p>
      )}
    </div>
  );
}
