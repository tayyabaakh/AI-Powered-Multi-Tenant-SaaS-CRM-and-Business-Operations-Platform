import { ACTIVITY_PRIORITIES, ACTIVITY_TYPES } from '../../lib/activity-options';
import { isDay } from '../../lib/format-date';
import type { ActivityQuery, ActivityShow } from './activities-api';

export const SHOW_OPTIONS: Array<{ value: ActivityShow; label: string }> = [
  { value: 'todo', label: 'To do' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'upcoming', label: 'Upcoming' },
  { value: 'completed', label: 'Completed' },
  { value: 'cancelled', label: 'Cancelled' },
  { value: 'all', label: 'All' },
];

export const ACTIVITY_SORT_OPTIONS = [
  { value: 'dueAt-asc', label: 'Due, soonest' },
  { value: 'dueAt-desc', label: 'Due, latest' },
  { value: 'priority-desc', label: 'Priority, highest' },
  { value: 'completedAt-desc', label: 'Completed, latest' },
  { value: 'createdAt-desc', label: 'Newest' },
  { value: 'title-asc', label: 'Title, A to Z' },
];

/** What is most useful first: the next thing to do, or the last one done. */
const defaultSort = (show: ActivityShow): string =>
  show === 'completed' ? 'completedAt-desc' : 'dueAt-asc';

export const NO_ACTIVITY_FILTERS = {
  search: '',
  type: '',
  priority: '',
  assignedTo: '',
  customerId: '',
  dealId: '',
  from: '',
  to: '',
} satisfies Partial<ActivityQuery>;

/** Every pending activity, soonest first. */
export const TO_DO: ActivityQuery = {
  ...NO_ACTIVITY_FILTERS,
  show: 'todo',
  page: 1,
  sort: 'dueAt',
  order: 'asc',
};

export type ActivityQueryChange = Partial<
  Record<keyof typeof NO_ACTIVITY_FILTERS | 'show' | 'sort' | 'page', string>
>;

const ID = /^[0-9a-z-]{1,36}$/i;

/** Reads the filters from the address. Whatever is not valid there is ignored. */
export function readActivityQuery(params: URLSearchParams): ActivityQuery {
  const valid = (name: string, isValid: (value: string) => boolean): string => {
    const value = params.get(name) ?? '';
    return isValid(value) ? value : '';
  };
  const isId = (value: string): boolean => ID.test(value);
  const page = Number(params.get('page'));
  const show = SHOW_OPTIONS.find(({ value }) => value === params.get('show'))?.value ?? 'todo';
  const sortValue = params.get('sort') ?? '';
  const isKnownSort = ACTIVITY_SORT_OPTIONS.some(({ value }) => value === sortValue);
  const [sort = '', order] = (isKnownSort ? sortValue : defaultSort(show)).split('-');
  const customerId = valid('customerId', isId);
  return {
    show,
    page: Number.isInteger(page) && page >= 1 && page <= 100_000 ? page : 1,
    search: (params.get('search') ?? '').trim().slice(0, 100),
    type: ACTIVITY_TYPES.find((value) => value === params.get('type')) ?? '',
    priority: ACTIVITY_PRIORITIES.find((value) => value === params.get('priority')) ?? '',
    assignedTo: valid('assignedTo', isId),
    customerId,
    // Deals are chosen among those of a customer.
    dealId: customerId && valid('dealId', isId),
    from: valid('from', isDay),
    to: valid('to', isDay),
    sort,
    order: order === 'desc' ? 'desc' : 'asc',
  };
}

/** Writes a change into the address. Anything but turning the page starts at the first page. */
export function changeActivityQuery(
  params: URLSearchParams,
  change: ActivityQueryChange,
): URLSearchParams {
  const next = new URLSearchParams(params);
  next.delete('page');
  // Each part of the list has its own usual order, and each customer its own deals.
  if (change.show !== undefined) next.delete('sort');
  if (change.customerId !== undefined) next.delete('dealId');
  const defaults: Record<string, string> = { show: 'todo', page: '1' };
  for (const [name, value] of Object.entries(change)) {
    if (value === '' || value === defaults[name]) next.delete(name);
    else next.set(name, value);
  }
  return next;
}

export const hasActivityFilters = (query: ActivityQuery): boolean =>
  Object.keys(NO_ACTIVITY_FILTERS).some((name) => query[name as keyof ActivityQuery] !== '');
