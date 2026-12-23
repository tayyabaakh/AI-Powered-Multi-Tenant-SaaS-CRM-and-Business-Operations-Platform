import { Link, useNavigate, useParams } from 'react-router';
import { PageTitle } from '../../components/layout/Page';
import { buttonClass } from '../../components/ui/button-class';
import { Loading } from '../../components/ui/Loading';
import { StateMessage } from '../../components/ui/StateMessage';
import { canEditCustomer } from './customer-permissions';
import { CustomerError } from './CustomerError';
import { CustomerForm } from './CustomerForm';
import { updateCustomer } from './customers-api';
import { useCustomer, useCustomerCache, useCustomerContext } from './use-customers';

export function EditCustomerPage() {
  const { customerId = '' } = useParams();
  const { client, organizationId, basePath, role, userId } = useCustomerContext();
  const query = useCustomer(customerId);
  const cache = useCustomerCache();
  const navigate = useNavigate();
  const customerPath = `${basePath}/${customerId}`;

  if (query.isPending) {
    return <Loading label="Loading the customer…" shape="record" />;
  }
  if (query.isError) {
    return <CustomerError title="The customer did not load" query={query} />;
  }
  const customer = query.data;
  if (!canEditCustomer(role, userId, customer)) {
    return (
      <StateMessage
        title={`You can view ${customer.name}, but not edit it`}
        action={
          <Link to={customerPath} className={buttonClass('primary')}>
            Go to the customer
          </Link>
        }
      >
        {role === 'member'
          ? 'Members can edit only the customers that are assigned to them.'
          : 'Ask an owner or admin of the organization for another role.'}
      </StateMessage>
    );
  }
  return (
    <>
      <PageTitle>{`Edit ${customer.name}`}</PageTitle>
      <CustomerForm
        customer={customer}
        submitLabel="Save changes"
        pendingLabel="Saving changes…"
        cancelTo={customerPath}
        onSubmit={async (changes) => {
          if (Object.keys(changes).length === 0) {
            await navigate(customerPath);
            return;
          }
          await updateCustomer(client, organizationId, customerId, changes);
          await cache.customerChanged();
          await navigate(customerPath, { state: { flash: 'The changes were saved.' } });
        }}
      />
    </>
  );
}
