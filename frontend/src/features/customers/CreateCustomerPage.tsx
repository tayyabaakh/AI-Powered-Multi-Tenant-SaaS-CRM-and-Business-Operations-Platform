import { useNavigate } from 'react-router';
import { PageTitle } from '../../components/layout/Page';
import { StateMessage } from '../../components/ui/StateMessage';
import { canCreateCustomers } from './customer-permissions';
import { CustomerForm } from './CustomerForm';
import { createCustomer } from './customers-api';
import { useCustomerCache, useCustomerContext } from './use-customers';

export function CreateCustomerPage() {
  const { client, organizationId, basePath, role } = useCustomerContext();
  const cache = useCustomerCache();
  const navigate = useNavigate();

  if (!canCreateCustomers(role)) {
    return (
      <StateMessage title="You can view customers, but not add them">
        Ask an owner or admin of the organization for another role.
      </StateMessage>
    );
  }
  return (
    <>
      <PageTitle>Add a customer</PageTitle>
      <CustomerForm
        submitLabel="Add customer"
        pendingLabel="Adding customer…"
        cancelTo={basePath}
        onSubmit={async (values) => {
          const customer = await createCustomer(client, organizationId, values);
          void cache.customerChanged();
          await navigate(`${basePath}/${customer.id}`, {
            state: { flash: `${customer.name} was added.` },
          });
        }}
      />
    </>
  );
}
