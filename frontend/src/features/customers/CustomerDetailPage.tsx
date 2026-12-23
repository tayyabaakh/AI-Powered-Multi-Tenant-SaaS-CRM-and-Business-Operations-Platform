import { useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { PageTitle } from '../../components/layout/Page';
import { buttonClass } from '../../components/ui/button-class';
import { ConfirmDelete } from '../../components/ui/ConfirmDelete';
import { Detail } from '../../components/ui/Detail';
import { FlashNotice } from '../../components/ui/FlashNotice';
import { Loading } from '../../components/ui/Loading';
import { Section } from '../../components/ui/Section';
import { formatDate } from '../../lib/format-date';
import { ActivitiesSection } from '../activities/ActivitiesSection';
import { NotesSection } from '../notes/NotesSection';
import { ContactsSection } from './ContactsSection';
import { canEditCustomer, canManageAll } from './customer-permissions';
import { CustomerError } from './CustomerError';
import { deleteCustomer } from './customers-api';
import { StatusBadge } from './StatusBadge';
import {
  useCustomer,
  useCustomerCache,
  useCustomerContext,
  useMemberLabels,
} from './use-customers';

const NONE = <span className="font-normal text-muted">None</span>;

export function CustomerDetailPage() {
  const { customerId = '' } = useParams();
  const { client, organizationId, basePath, role, userId } = useCustomerContext();
  const query = useCustomer(customerId);
  const members = useMemberLabels();
  const cache = useCustomerCache();
  const navigate = useNavigate();
  const location = useLocation();
  // The search and filters of the list this page was opened from.
  const [filters] = useState(() => (location.state as { filters?: string } | null)?.filters ?? '');

  if (query.isPending) {
    return <Loading label="Loading the customer…" shape="record" />;
  }
  if (query.isError) {
    return <CustomerError title="The customer did not load" query={query} />;
  }
  const customer = query.data;
  const canEdit = canEditCustomer(role, userId, customer);
  const dealsPath = basePath.replace(/customers$/, 'deals');
  const listPath = { pathname: basePath, search: filters };
  return (
    <>
      <Link
        to={listPath}
        className="mb-4 inline-flex min-h-11 items-center font-semibold text-pine underline underline-offset-4"
      >
        All customers
      </Link>
      <FlashNotice />
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
        <div className="min-w-0 break-words">
          <PageTitle>{customer.name}</PageTitle>
          {customer.company && <p className="mt-1 text-muted">{customer.company}</p>}
          <p className="mt-3">
            <StatusBadge status={customer.status} />
          </p>
        </div>
        <div className="flex flex-wrap gap-3">
          {canEdit && (
            <Link to={`${basePath}/${customer.id}/edit`} className={buttonClass('primary')}>
              Edit customer
            </Link>
          )}
          {canManageAll(role) && (
            <ConfirmDelete
              label="Delete customer"
              question={`Delete ${customer.name}?`}
              consequence="Its contacts, activities and notes are deleted too. This cannot be undone. A customer with deals cannot be deleted."
              onDelete={async () => {
                await deleteCustomer(client, organizationId, customer.id);
                await navigate(listPath, { state: { flash: `${customer.name} was deleted.` } });
                await cache.customerDeleted(customer.id);
              }}
            />
          )}
        </div>
      </div>
      <div className="mt-8 grid items-start gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <div className="min-w-0 space-y-6">
          <Section title="Details">
            <dl className="mt-3">
              <Detail term="Email">
                {customer.email ? (
                  <a href={`mailto:${customer.email}`} className="text-pine underline">
                    {customer.email}
                  </a>
                ) : (
                  NONE
                )}
              </Detail>
              <Detail term="Phone">{customer.phone ?? NONE}</Detail>
              <Detail term="Assigned to">
                {customer.assignedTo ? members.get(customer.assignedTo) : 'Nobody'}
              </Detail>
              <Detail term="Deals">
                <Link
                  to={{ pathname: dealsPath, search: `customerId=${customer.id}` }}
                  className="text-pine underline"
                >
                  Show deals
                </Link>
              </Detail>
              <Detail term="Added">{formatDate(customer.createdAt)}</Detail>
              <Detail term="Last changed">{formatDate(customer.updatedAt)}</Detail>
            </dl>
          </Section>
          <ContactsSection
            customerId={customer.id}
            canEdit={canEdit}
            canDelete={canManageAll(role)}
          />
        </div>
        <div className="min-w-0 space-y-6">
          <ActivitiesSection customerId={customer.id} />
          <NotesSection customerId={customer.id} />
        </div>
      </div>
    </>
  );
}
