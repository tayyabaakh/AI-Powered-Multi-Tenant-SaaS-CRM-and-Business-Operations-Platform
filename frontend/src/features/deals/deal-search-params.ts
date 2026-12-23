import {
  DEAL_CURRENCIES,
  DEAL_STAGES,
  MONEY_PATTERN,
  type DealCurrency,
} from '../../lib/deal-pipeline';
import { isDay } from '../../lib/format-date';
import type { DealFilterValues, DealQuery } from './deals-api';

const DEFAULT_SORT = 'createdAt-desc';

export const DEAL_SORT_OPTIONS = [
  { value: DEFAULT_SORT, label: 'Newest' },
  { value: 'updatedAt-desc', label: 'Last changed' },
  { value: 'expectedCloseDate-asc', label: 'Expected close, soonest' },
  { value: 'value-desc', label: 'Value, highest' },
  { value: 'value-asc', label: 'Value, lowest' },
  { value: 'probability-desc', label: 'Probability, highest' },
  { value: 'stage-asc', label: 'Stage' },
  { value: 'title-asc', label: 'Title, A to Z' },
  { value: 'customer-asc', label: 'Customer, A to Z' },
];

export type DealView = 'list' | 'board';
export type DealQueryChange = Partial<
  Record<keyof DealFilterValues | 'sort' | 'page' | 'view', string>
>;

export const NO_FILTERS = {
  search: '',
  stage: '',
  assignedTo: '',
  customerId: '',
  expectedCloseFrom: '',
  expectedCloseTo: '',
  currency: '',
  minValue: '',
  maxValue: '',
} satisfies DealFilterValues;

const ID = /^[0-9a-z-]{1,36}$/i;

export const readDealView = (params: URLSearchParams): DealView =>
  params.get('view') === 'board' ? 'board' : 'list';

/** Reads the filters from the address. Whatever is not valid there is ignored. */
export function readDealQuery(params: URLSearchParams): DealQuery {
  const valid = (name: string, isValid: (value: string) => boolean): string => {
    const value = params.get(name) ?? '';
    return isValid(value) ? value : '';
  };
  const page = Number(params.get('page'));
  const sortValue = params.get('sort');
  const isKnownSort = DEAL_SORT_OPTIONS.some(({ value }) => value === sortValue);
  const [sort = '', order] = (isKnownSort && sortValue ? sortValue : DEFAULT_SORT).split('-');
  const currency = valid('currency', (value) => DEAL_CURRENCIES.includes(value as DealCurrency));
  const isAmount = (value: string): boolean => currency !== '' && MONEY_PATTERN.test(value);
  return {
    page: Number.isInteger(page) && page >= 1 && page <= 100_000 ? page : 1,
    search: (params.get('search') ?? '').trim().slice(0, 100),
    // The board shows every stage, so it has no filter for one.
    stage:
      readDealView(params) === 'board'
        ? ''
        : (DEAL_STAGES.find((value) => value === params.get('stage')) ?? ''),
    assignedTo: valid('assignedTo', (value) => ID.test(value)),
    customerId: valid('customerId', (value) => ID.test(value)),
    expectedCloseFrom: valid('expectedCloseFrom', isDay),
    expectedCloseTo: valid('expectedCloseTo', isDay),
    currency,
    minValue: valid('minValue', isAmount),
    maxValue: valid('maxValue', isAmount),
    sort,
    order: order === 'asc' ? 'asc' : 'desc',
  };
}

/** Writes a change into the address. Anything but turning the page starts at the first page. */
export function changeDealQuery(params: URLSearchParams, change: DealQueryChange): URLSearchParams {
  const next = new URLSearchParams(params);
  next.delete('page');
  const defaults: Record<string, string> = { sort: DEFAULT_SORT, page: '1', view: 'list' };
  for (const [name, value] of Object.entries(change)) {
    if (value === '' || value === defaults[name]) next.delete(name);
    else next.set(name, value);
  }
  if (next.get('view') === 'board') next.delete('stage');
  return next;
}

/** Only the filters, for the summary. */
export const toFilters = (query: DealQuery): DealFilterValues =>
  Object.fromEntries(
    Object.keys(NO_FILTERS).map((name) => [name, query[name as keyof DealFilterValues]]),
  ) as unknown as DealFilterValues;

export const hasDealFilters = (query: DealQuery): boolean =>
  Object.values(toFilters(query)).some((value) => value !== '');
