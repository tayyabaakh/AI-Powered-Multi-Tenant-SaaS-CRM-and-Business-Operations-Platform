import { Link, Navigate, useSearchParams } from 'react-router';
import { PageTitle } from '../../components/layout/Page';
import { Button } from '../../components/ui/Button';
import { buttonClass } from '../../components/ui/button-class';
import { FlashNotice } from '../../components/ui/FlashNotice';
import { Loading } from '../../components/ui/Loading';
import { Pagination } from '../../components/ui/Pagination';
import { StateMessage } from '../../components/ui/StateMessage';
import { formatShortDate } from '../../lib/format-date';
import { canCreateCustomers } from './customer-permissions';
import {
  changeCustomerQuery,
  hasFilters,
  readCustomerQuery,
  type CustomerFilterChange,
} from './customer-search-params';
import { CustomerError } from './CustomerError';
import { CustomerFilters } from './CustomerFilters';
import type { Customer } from './customers-api';
import { StatusBadge } from './StatusBadge';
import { useCustomerContext, useCustomers, useMemberLabels } from './use-customers';

/** A long address may continue on the next line after the `@`. */
function Email({ address }: { address: string }) {
  const at = address.lastIndexOf('@') + 1;
  return (
    <span className="block">
      {address.slice(0, at)}
      <wbr />
      {address.slice(at)}
    </span>
  );
}

function CustomerTable({ customers }: { customers: Customer[] }) {
  const { basePath } = useCustomerContext();
  const [params] = useSearchParams();
  const members = useMemberLabels();
  const cell = 'px-4 py-3 align-top';
  return (
    <table className="w-full border-separate border-spacing-0 rounded-md border border-line bg-surface text-left">
      <caption className="sr-only">Customers</caption>
      <thead className="text-sm text-muted">
        <tr>
          <th scope="col" className={cell}>
            Customer
          </th>
          <th scope="col" className={cell}>
            Status
          </th>
          <th scope="col" className={`${cell} hidden md:table-cell`}>
            Email and phone
          </th>
          <th scope="col" className={`${cell} hidden md:table-cell`}>
            Assigned to
          </th>
          <th scope="col" className={`${cell} hidden xl:table-cell`}>
            Added
          </th>
        </tr>
      </thead>
      <tbody>
        {customers.map((customer) => (
          <tr key={customer.id} className="*:border-t *:border-line hover:bg-pine-soft/50">
            <td className={cell}>
              <Link
                to={`${basePath}/${customer.id}`}
                state={{ filters: params.toString() }}
                className="font-bold break-words text-pine underline-offset-4 hover:underline"
              >
                {customer.name}
              </Link>
              {customer.company && (
                <span className="block text-sm break-words text-muted">{customer.company}</span>
              )}
            </td>
            <td className={cell}>
              <StatusBadge status={customer.status} />
            </td>
            <td className={`${cell} hidden min-w-56 wrap-anywhere md:table-cell`}>
              {customer.email && <Email address={customer.email} />}
              {customer.phone && <span className="block text-muted">{customer.phone}</span>}
            </td>
            <td className={`${cell} hidden md:table-cell`}>
              {customer.assignedTo ? members.get(customer.assignedTo) : 'Nobody'}
            </td>
            <td className={`${cell} hidden whitespace-nowrap xl:table-cell`}>
              {formatShortDate(customer.createdAt)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function CustomerResults({ onChange }: { onChange: (change: CustomerFilterChange) => void }) {
  const { basePath, role } = useCustomerContext();
  const [params] = useSearchParams();
  const customerQuery = readCustomerQuery(params);
  const query = useCustomers(customerQuery);

  if (query.isPending) {
    return <Loading label="Loading customers…" shape="list" />;
  }
  if (query.isError) {
    return <CustomerError title="The customers did not load" query={query} />;
  }
  const { customers, pagination } = query.data;
  if (customers.length === 0 && pagination.total > 0) {
    // For example after the only customer of the last page was deleted.
    const last = changeCustomerQuery(params, { page: String(pagination.totalPages) });
    return <Navigate replace to={{ search: last.toString() }} />;
  }
  if (customers.length === 0) {
    return hasFilters(customerQuery) ? (
      <StateMessage
        title="No customer matches"
        action={
          <Button
            variant="secondary"
            onClick={() => onChange({ search: '', status: '', assignedTo: '' })}
          >
            Clear search and filters
          </Button>
        }
      >
        Try fewer words, or other filters.
      </StateMessage>
    ) : (
      <StateMessage
        title="No customers yet"
        action={
          canCreateCustomers(role) && (
            <Link to={`${basePath}/new`} className={buttonClass('primary')}>
              Add customer
            </Link>
          )
        }
      >
        {canCreateCustomers(role)
          ? 'Start with a lead: someone who may become a customer.'
          : 'Customers appear here as soon as your team adds them.'}
      </StateMessage>
    );
  }
  return (
    <div
      aria-busy={query.isPlaceholderData}
      className={query.isPlaceholderData ? 'opacity-60' : ''}
    >
      <p role="status" className="mb-3 text-muted">
        {pagination.total === 1 ? '1 customer' : `${pagination.total} customers`}
      </p>
      <CustomerTable customers={customers} />
      <Pagination
        label="Customers"
        pagination={pagination}
        onChange={(page) => onChange({ page: String(page) })}
      />
    </div>
  );
}

export function CustomersPage() {
  const { basePath, role } = useCustomerContext();
  const [params, setParams] = useSearchParams();
  const onChange = (change: CustomerFilterChange): void => {
    // Searches replace each other in the history; a page turn is a step of its own.
    const isPageTurn = change.page !== undefined;
    if (isPageTurn) window.scrollTo(0, 0);
    setParams((current) => changeCustomerQuery(current, change), { replace: !isPageTurn });
  };
  return (
    <>
      <FlashNotice />
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <PageTitle>Customers</PageTitle>
          <p className="mt-1 text-muted">Everyone you sell to, or would like to.</p>
        </div>
        {canCreateCustomers(role) && (
          <Link to={`${basePath}/new`} className={buttonClass('primary')}>
            Add customer
          </Link>
        )}
      </div>
      <div className="mt-6 mb-6">
        <CustomerFilters query={readCustomerQuery(params)} onChange={onChange} />
      </div>
      <CustomerResults onChange={onChange} />
    </>
  );
}
