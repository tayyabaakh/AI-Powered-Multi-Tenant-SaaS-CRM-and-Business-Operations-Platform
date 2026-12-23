import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { useActivityContext } from '../activities/use-activities';
import { CurrencyTotals } from '../deals/DealSummary';
import type { Overview } from './dashboard-api';
import type { DashboardQuery } from './dashboard-search-params';

interface FigureProps {
  term: string;
  value: number;
  /** A list that shows exactly these records. */
  to?: { pathname: string; search: string };
  isUrgent?: boolean;
}

function Figure({ term, value, to, isUrgent = false }: FigureProps): ReactNode {
  return (
    // The gaps between the cells show the grid behind them as lines.
    <div className="flex min-w-0 flex-col-reverse justify-end bg-surface px-5 py-4">
      <dt className="text-sm text-muted">
        {to ? (
          <Link to={to} className="underline underline-offset-4 hover:text-ink">
            {term}
          </Link>
        ) : (
          term
        )}
      </dt>
      <dd className={`text-2xl leading-tight font-bold ${isUrgent ? 'text-danger' : ''}`}>
        {value.toLocaleString()}
      </dd>
    </div>
  );
}

export function OverviewFigures({
  overview,
  query,
}: {
  overview: Overview;
  query: DashboardQuery;
}) {
  const { customersPath, dealsPath, basePath: activitiesPath } = useActivityContext();
  const { customers, contacts, deals, activities, currencies } = overview;
  const { from, to, assignedTo, stage } = query;
  const link = (pathname: string, values: Record<string, string>) => ({
    pathname,
    search: new URLSearchParams(
      Object.entries({ ...values, assignedTo }).filter(([, value]) => value !== ''),
    ).toString(),
  });
  // The lists have no filter by the day of adding, so they would show something else.
  const isAllTime = from === '' && to === '';
  const dealLink = (values: Record<string, string>) =>
    isAllTime ? link(dealsPath, { stage, ...values }) : undefined;
  return (
    <section aria-label="Figures" className="space-y-6">
      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-md border border-line bg-line sm:grid-cols-4">
        <Figure
          term="Customers"
          value={customers}
          to={isAllTime ? link(customersPath, {}) : undefined}
        />
        <Figure term="Contacts" value={contacts} />
        <Figure
          term="Overdue activities"
          value={activities.overdue}
          isUrgent={activities.overdue > 0}
          to={link(activitiesPath, { show: 'overdue', from, to })}
        />
        <Figure
          term="Upcoming activities"
          value={activities.upcoming}
          to={link(activitiesPath, { show: 'upcoming', from, to })}
        />
        <Figure term="Deals" value={deals.total} to={dealLink({})} />
        <Figure term="Open deals" value={deals.open} />
        <Figure
          term="Won deals"
          value={deals.won}
          to={stage === '' ? dealLink({ stage: 'closed_won' }) : undefined}
        />
        <Figure
          term="Lost deals"
          value={deals.lost}
          to={stage === '' ? dealLink({ stage: 'closed_lost' }) : undefined}
        />
      </dl>
      <CurrencyTotals rows={currencies} />
    </section>
  );
}
