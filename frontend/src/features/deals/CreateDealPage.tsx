import { useNavigate, useSearchParams } from 'react-router';
import { PageTitle } from '../../components/layout/Page';
import { StateMessage } from '../../components/ui/StateMessage';
import { canCreateDeals } from './deal-permissions';
import { DealForm } from './DealForm';
import { createDeal } from './deals-api';
import { useDealCache, useDealContext } from './use-deals';

export function CreateDealPage() {
  const { client, organizationId, basePath, role } = useDealContext();
  const [params] = useSearchParams();
  const cache = useDealCache();
  const navigate = useNavigate();

  if (!canCreateDeals(role)) {
    return (
      <StateMessage title="You can view deals, but not create them">
        Ask an owner or admin of the organization for another role.
      </StateMessage>
    );
  }
  return (
    <>
      <PageTitle>Create a deal</PageTitle>
      <DealForm
        customerId={params.get('customerId') ?? ''}
        submitLabel="Create deal"
        pendingLabel="Creating deal…"
        cancelTo={basePath}
        onSubmit={async (values) => {
          const deal = await createDeal(client, organizationId, values);
          void cache.dealChanged();
          await navigate(`${basePath}/${deal.id}`, {
            state: { flash: `${deal.title} was created.` },
          });
        }}
      />
    </>
  );
}
