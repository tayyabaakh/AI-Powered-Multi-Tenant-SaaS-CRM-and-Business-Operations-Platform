import { useState } from 'react';
import { Link } from 'react-router';
import { Detail } from '../../components/ui/Detail';
import { Section } from '../../components/ui/Section';
import { SelectField } from '../../components/ui/SelectField';
import { DEAL_STAGE_LABELS, isClosedStage } from '../../lib/deal-pipeline';
import { formatMoney } from '../deals/format-money';
import { useDealContext } from '../deals/use-deals';
import type { Pipeline } from './dashboard-api';
import type { DashboardQuery } from './dashboard-search-params';

const TITLE = 'Open pipeline by stage';

/** The open stages as a table with bars: every bar has its value beside it. */
function StageSection({ pipeline, query }: { pipeline: Pipeline; query: DashboardQuery }) {
  const { basePath } = useDealContext();
  const [chosen, setChosen] = useState('');
  const stages = pipeline.stages.filter(({ stage }) => !isClosedStage(stage));

  const counts = new Map<string, number>();
  for (const { currencies } of stages) {
    for (const { currency, count } of currencies) {
      counts.set(currency, (counts.get(currency) ?? 0) + count);
    }
  }
  if (counts.size === 0) {
    return (
      <Section title={TITLE}>
        <p className="py-3 text-muted">No open deals here.</p>
      </Section>
    );
  }
  // Starts with the currency of most open deals. Amounts in different ones are not comparable.
  const [usual = ''] = [...counts].sort((a, b) => b[1] - a[1]).map(([currency]) => currency);
  const currency = counts.has(chosen) ? chosen : usual;
  const rows = stages.map(({ stage, currencies }) => ({
    stage,
    ...(currencies.find((row) => row.currency === currency) ?? {
      count: 0,
      value: '0',
      weightedValue: '0',
    }),
  }));
  // Only for the length of the bars. Amounts themselves are never calculated here.
  const highest = Math.max(...rows.map(({ value }) => Number(value)), 1);
  const isAllTime = query.from === '' && query.to === '';
  const number = 'py-2.5 pl-4 text-right whitespace-nowrap';
  return (
    <Section
      title={TITLE}
      action={
        counts.size > 1 && (
          <SelectField
            label="Currency"
            value={currency}
            onChange={(event) => setChosen(event.target.value)}
            options={[...counts.keys()].sort().map((value) => ({ value, label: value }))}
          />
        )
      }
    >
      <table className="mt-3 w-full text-left">
        <caption className="sr-only">Open deals in {currency} by stage</caption>
        <thead className="text-sm text-muted">
          <tr>
            <th scope="col" className="py-2 font-semibold">
              Stage
            </th>
            <th scope="col" className={`${number} font-semibold`}>
              Deals
            </th>
            <th scope="col" className="hidden w-2/5 pl-6 sm:table-cell">
              <span className="sr-only">Share of the highest value</span>
            </th>
            <th scope="col" className={`${number} font-semibold`}>
              Value
            </th>
            <th scope="col" className={`${number} hidden font-semibold md:table-cell`}>
              Weighted
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ stage, count, value, weightedValue }) => {
            const search = new URLSearchParams({
              stage,
              currency,
              ...(query.assignedTo && { assignedTo: query.assignedTo }),
            });
            return (
              <tr key={stage} className="*:border-t *:border-line">
                <th scope="row" className="py-2.5 font-semibold">
                  {isAllTime && count > 0 ? (
                    <Link
                      to={{ pathname: basePath, search: search.toString() }}
                      className="text-pine underline underline-offset-4"
                    >
                      {DEAL_STAGE_LABELS[stage]}
                    </Link>
                  ) : (
                    DEAL_STAGE_LABELS[stage]
                  )}
                </th>
                <td className={number}>{count}</td>
                <td aria-hidden="true" className="hidden pl-6 sm:table-cell">
                  <div
                    className="h-4 rounded-r-[4px] bg-pine"
                    style={{ width: `${(Number(value) / highest) * 100}%` }}
                  />
                </td>
                <td className={`${number} font-semibold`}>{formatMoney(value, currency)}</td>
                <td className={`${number} hidden md:table-cell`}>
                  {formatMoney(weightedValue, currency)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="mt-2 hidden text-sm text-muted md:block">
        Weighted is the revenue to expect: the value of each deal × its probability.
      </p>
    </Section>
  );
}

export function PipelineSection({
  pipeline,
  query,
}: {
  pipeline: Pipeline;
  query: DashboardQuery;
}) {
  const { won, lost, winRate, minimumClosed } = pipeline.outcome;
  return (
    <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_18rem]">
      <StageSection pipeline={pipeline} query={query} />
      <Section title="Closed deals">
        <dl className="mt-3">
          <Detail term="Won">{won}</Detail>
          <Detail term="Lost">{lost}</Detail>
          <Detail term="Win rate">
            {winRate === null ? (
              <span className="font-normal text-muted">Not shown</span>
            ) : (
              `${winRate}%`
            )}
          </Detail>
        </dl>
        <p className="mt-2 text-sm text-muted">
          {winRate !== null
            ? 'Won deals as a share of all closed ones.'
            : query.stage
              ? 'A win rate needs all stages. Clear the stage filter to see it.'
              : `A win rate appears from ${minimumClosed} closed deals on. Fewer would say little.`}
        </p>
      </Section>
    </div>
  );
}
