import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { Section } from '../../components/ui/Section';
import { formatShortDate } from '../../lib/format-date';
import type { ActivityShow } from '../activities/activities-api';
import { ActivityItems } from '../activities/ActivityItems';
import { useActivityContext } from '../activities/use-activities';
import { StatusBadge } from '../customers/StatusBadge';
import { formatMoney } from '../deals/format-money';
import { StageBadge } from '../deals/StageBadge';
import type { RecentActivity } from './dashboard-api';
import type { DashboardQuery } from './dashboard-search-params';

/** One record with a link, a second line, and something to its right. */
function Item({
  to,
  name,
  note,
  aside,
}: {
  to: string;
  name: string;
  note: string;
  aside: ReactNode;
}) {
  return (
    <li className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 border-b border-line py-3 last:border-0">
      <div className="min-w-0 flex-1 basis-40 wrap-anywhere">
        <Link to={to} className="font-bold text-pine underline-offset-4 hover:underline">
          {name}
        </Link>
        <p className="text-sm text-muted">{note}</p>
      </div>
      {aside}
    </li>
  );
}

function ActivityList({
  title,
  activities,
  show,
  query,
  empty,
  className,
}: {
  title: string;
  activities: RecentActivity['overdueActivities'];
  show: ActivityShow;
  query: DashboardQuery;
  empty: string;
  className?: string;
}) {
  const { basePath } = useActivityContext();
  const { assignedTo, from, to } = query;
  // The list filters by due time, but these were chosen by when they were completed.
  const period = show === 'completed' ? {} : { from, to };
  const filters = Object.entries({ show, assignedTo, ...period }).filter(([, value]) => value);
  return (
    <Section
      title={title}
      className={className}
      action={
        activities.length > 0 && (
          <Link
            to={{ pathname: basePath, search: new URLSearchParams(filters).toString() }}
            className="inline-flex min-h-11 items-center font-semibold text-pine underline underline-offset-4"
          >
            Show all <span className="sr-only">&nbsp;{title.toLowerCase()}</span>
          </Link>
        )
      }
    >
      {activities.length === 0 ? (
        <p className="py-3 text-muted">{empty}</p>
      ) : (
        <ActivityItems activities={activities} showCustomer />
      )}
    </Section>
  );
}

interface ListsProps {
  recent: RecentActivity;
  query: DashboardQuery;
}

export function DueLists({ recent, query }: ListsProps) {
  return (
    <div className="grid items-start gap-6 lg:grid-cols-2">
      <ActivityList
        title="Overdue activities"
        activities={recent.overdueActivities}
        show="overdue"
        query={query}
        empty="Nothing is overdue."
      />
      <ActivityList
        title="Upcoming activities"
        activities={recent.upcomingActivities}
        show="upcoming"
        query={query}
        empty="Nothing with a due time is planned."
      />
    </div>
  );
}

export function RecentLists({ recent, query }: ListsProps) {
  const { customersPath, dealsPath } = useActivityContext();
  return (
    <div className="grid items-start gap-6 lg:grid-cols-2 xl:grid-cols-3">
      <Section title="Last changed deals">
        {recent.updatedDeals.length === 0 && <p className="py-3 text-muted">No deals here.</p>}
        <ul>
          {recent.updatedDeals.map((deal) => (
            <Item
              key={deal.id}
              to={`${dealsPath}/${deal.id}`}
              name={deal.title}
              note={`${deal.customer.name}, ${formatMoney(deal.value, deal.currency)}`}
              aside={<StageBadge stage={deal.stage} />}
            />
          ))}
        </ul>
      </Section>
      <Section title="New customers">
        {recent.newCustomers.length === 0 && <p className="py-3 text-muted">No customers here.</p>}
        <ul>
          {recent.newCustomers.map((customer) => (
            <Item
              key={customer.id}
              to={`${customersPath}/${customer.id}`}
              name={customer.name}
              note={`Added ${formatShortDate(customer.createdAt)}`}
              aside={<StatusBadge status={customer.status} />}
            />
          ))}
        </ul>
      </Section>
      <ActivityList
        title="Completed activities"
        activities={recent.completedActivities}
        show="completed"
        query={query}
        empty="Nothing was completed."
        className="lg:col-span-2 xl:col-span-1"
      />
    </div>
  );
}
