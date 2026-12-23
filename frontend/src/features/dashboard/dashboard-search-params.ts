import { DEAL_STAGES } from '../../lib/deal-pipeline';
import { isDay, today } from '../../lib/format-date';
import type { DashboardFilterValues } from './dashboard-api';

export const PERIOD_OPTIONS = [
  { value: '', label: 'All time' },
  { value: 'recent', label: 'Last 30 days' },
  { value: 'month', label: 'This month' },
  { value: 'year', label: 'This year' },
  { value: 'custom', label: 'Custom dates' },
] as const;
export type Period = (typeof PERIOD_OPTIONS)[number]['value'];

export interface DashboardQuery extends DashboardFilterValues {
  period: Period;
}
export type DashboardQueryChange = Partial<Record<keyof DashboardQuery, string>>;

/** The first and last day of a period that follows the calendar. */
function daysOf(period: Period): { from: string; to: string } {
  const now = today();
  const [year = 0, month = 1] = now.split('-').map(Number);
  const start = now.slice(0, 8);
  // Day 0 of the next month is the last day of this one.
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  switch (period) {
    // Without an end, because activities may be due later.
    case 'recent':
      return { from: today(-29), to: '' };
    case 'month':
      return { from: `${start}01`, to: `${start}${lastDay}` };
    case 'year':
      return { from: `${year}-01-01`, to: `${year}-12-31` };
    default:
      return { from: '', to: '' };
  }
}

const ID = /^[0-9a-z-]{1,36}$/i;

/** Reads the filters from the address. Whatever is not valid there is ignored. */
export function readDashboardQuery(params: URLSearchParams): DashboardQuery {
  const text = (name: string): string => params.get(name) ?? '';
  const period = PERIOD_OPTIONS.find(({ value }) => value === text('period'))?.value ?? '';
  const custom = [text('from'), text('to')].map((value) => (isDay(value) ? value : ''));
  const [from = '', to = ''] = custom;
  const isReversed = from !== '' && to !== '' && from > to;
  return {
    period,
    ...(period === 'custom' && !isReversed ? { from, to } : daysOf(period)),
    assignedTo: ID.test(text('assignedTo')) ? text('assignedTo') : '',
    stage: DEAL_STAGES.find((value) => value === text('stage')) ?? '',
  };
}

export function changeDashboardQuery(
  params: URLSearchParams,
  change: DashboardQueryChange,
): URLSearchParams {
  const next = new URLSearchParams(params);
  if (change.period !== undefined) {
    next.delete('from');
    next.delete('to');
  }
  for (const [name, value] of Object.entries(change)) {
    if (value === '') next.delete(name);
    else next.set(name, value);
  }
  return next;
}

export const toFilters = ({
  from,
  to,
  assignedTo,
  stage,
}: DashboardQuery): DashboardFilterValues => ({ from, to, assignedTo, stage });

export const hasDashboardFilters = (query: DashboardQuery): boolean =>
  Object.values(toFilters(query)).some((value) => value !== '');
