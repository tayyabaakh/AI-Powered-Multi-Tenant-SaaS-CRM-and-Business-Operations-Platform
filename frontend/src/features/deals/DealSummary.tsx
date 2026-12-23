import type { ReactNode } from 'react';
import { ErrorState } from '../../components/ui/StateMessage';
import { hasErrorCode } from '../../lib/describe-error';
import type { CurrencySummary, DealFilterValues } from './deals-api';
import { formatMoney } from './format-money';
import { useDealSummary } from './use-deals';

const countDeals = (count: number): string => (count === 1 ? '1 deal' : `${count} deals`);

function Figure({ term, value, note }: { term: string; value: string; note: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-sm text-muted">{term}</dt>
      <dd>
        <span className="block text-lg font-bold wrap-anywhere">{value}</span>
        <span className="block text-sm text-muted">{note}</span>
      </dd>
    </div>
  );
}

function CurrencyFigures({ row }: { row: CurrencySummary }) {
  const money = (value: string): string => formatMoney(value, row.currency);
  return (
    <section
      aria-label={`Totals in ${row.currency}`}
      className="flex flex-wrap gap-x-6 gap-y-3 border-b border-line px-5 py-4 last:border-0"
    >
      <h3 className="w-12 shrink-0 font-bold">{row.currency}</h3>
      <dl className="grid min-w-0 flex-1 basis-60 grid-cols-2 gap-x-6 gap-y-4 md:grid-cols-4">
        <Figure term="Open" value={money(row.openValue)} note={countDeals(row.openCount)} />
        <Figure term="Weighted" value={money(row.weightedValue)} note="Value × probability" />
        <Figure term="Won" value={money(row.wonValue)} note={countDeals(row.wonCount)} />
        <Figure term="Lost" value={money(row.lostValue)} note={countDeals(row.lostCount)} />
      </dl>
    </section>
  );
}

/** One line per currency, because amounts in different ones are never added together. */
export function CurrencyTotals({ rows }: { rows: CurrencySummary[] }) {
  if (rows.length === 0) return null;
  return (
    <div className="rounded-md border border-line bg-surface">
      {rows.map((row) => (
        <CurrencyFigures key={row.currency} row={row} />
      ))}
    </div>
  );
}

/** Totals of the deals that match the filters. Currencies are never added together. */
export function DealSummary({ filters }: { filters: DealFilterValues }) {
  const query = useDealSummary(filters);
  if (query.isError) {
    // The list below explains a missing access.
    if (hasErrorCode(query.error, 'ORG_ACCESS_DENIED')) return null;
    return (
      <ErrorState
        title="The totals did not load"
        error={query.error}
        onRetry={() => void query.refetch()}
        isRetrying={query.isFetching}
      />
    );
  }
  if (!query.data || query.data.length === 0) return null;
  return (
    <section
      aria-labelledby="deal-totals"
      aria-busy={query.isPlaceholderData}
      className={`mb-6 ${query.isPlaceholderData ? 'opacity-60' : ''}`}
    >
      <h2 id="deal-totals" className="sr-only">
        Pipeline totals
      </h2>
      <CurrencyTotals rows={query.data} />
    </section>
  );
}
