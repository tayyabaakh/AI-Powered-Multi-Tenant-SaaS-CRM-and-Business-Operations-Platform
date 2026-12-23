import { CUSTOMER_STATUSES, type CustomerQuery } from './customers-api';

const DEFAULT_SORT = 'createdAt-desc';

export const SORT_OPTIONS = [
  { value: DEFAULT_SORT, label: 'Newest' },
  { value: 'createdAt-asc', label: 'Oldest' },
  { value: 'updatedAt-desc', label: 'Last changed' },
  { value: 'name-asc', label: 'Name, A to Z' },
  { value: 'name-desc', label: 'Name, Z to A' },
  { value: 'company-asc', label: 'Company, A to Z' },
  { value: 'status-asc', label: 'Status' },
];

export type CustomerFilterChange = Partial<
  Record<'search' | 'status' | 'assignedTo' | 'sort' | 'page', string>
>;

const USER_ID = /^[0-9a-f-]{36}$/i;

/** Reads the filters from the address. Whatever is not valid there is ignored. */
export function readCustomerQuery(params: URLSearchParams): CustomerQuery {
  const page = Number(params.get('page'));
  const status = CUSTOMER_STATUSES.find((value) => value === params.get('status'));
  const assignedTo = params.get('assignedTo') ?? '';
  const sortValue = params.get('sort');
  const isKnownSort = SORT_OPTIONS.some(({ value }) => value === sortValue);
  const [sort, order] = (isKnownSort && sortValue ? sortValue : DEFAULT_SORT).split('-') as [
    CustomerQuery['sort'],
    CustomerQuery['order'],
  ];
  return {
    page: Number.isInteger(page) && page >= 1 && page <= 100_000 ? page : 1,
    search: (params.get('search') ?? '').trim().slice(0, 100),
    status: status ?? '',
    assignedTo:
      ['me', 'unassigned'].includes(assignedTo) || USER_ID.test(assignedTo) ? assignedTo : '',
    sort,
    order,
  };
}

/** Writes a change into the address. Anything but turning the page starts at the first page. */
export function changeCustomerQuery(
  params: URLSearchParams,
  change: CustomerFilterChange,
): URLSearchParams {
  const next = new URLSearchParams(params);
  next.delete('page');
  for (const [name, value] of Object.entries(change)) {
    const isDefault = value === '' || (name === 'sort' && value === DEFAULT_SORT);
    if (isDefault || (name === 'page' && value === '1')) next.delete(name);
    else next.set(name, value);
  }
  return next;
}

export const hasFilters = ({ search, status, assignedTo }: CustomerQuery): boolean =>
  Boolean(search || status || assignedTo);
