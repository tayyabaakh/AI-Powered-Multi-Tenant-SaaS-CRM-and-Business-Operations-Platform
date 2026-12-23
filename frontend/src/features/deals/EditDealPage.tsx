import { Link, useNavigate, useParams } from 'react-router';
import { PageTitle } from '../../components/layout/Page';
import { buttonClass } from '../../components/ui/button-class';
import { Loading } from '../../components/ui/Loading';
import { StateMessage } from '../../components/ui/StateMessage';
import { canEditDeal } from './deal-permissions';
import { DealError } from './DealError';
import { DealForm } from './DealForm';
import { updateDeal } from './deals-api';
import { useDeal, useDealCache, useDealContext } from './use-deals';

export function EditDealPage() {
  const { dealId = '' } = useParams();
  const { client, organizationId, basePath, role, userId } = useDealContext();
  const query = useDeal(dealId);
  const cache = useDealCache();
  const navigate = useNavigate();
  const dealPath = `${basePath}/${dealId}`;

  if (query.isPending) {
    return <Loading label="Loading the deal…" shape="record" />;
  }
  if (query.isError) {
    return <DealError title="The deal did not load" query={query} />;
  }
  const { deal } = query.data;
  if (!canEditDeal(role, userId, deal)) {
    return (
      <StateMessage
        title={`You can view ${deal.title}, but not edit it`}
        action={
          <Link to={dealPath} className={buttonClass('primary')}>
            Go to the deal
          </Link>
        }
      >
        {role === 'member'
          ? 'Members can edit only the deals that are assigned to them.'
          : 'Ask an owner or admin of the organization for another role.'}
      </StateMessage>
    );
  }
  return (
    <>
      <PageTitle>{`Edit ${deal.title}`}</PageTitle>
      <DealForm
        deal={deal}
        submitLabel="Save changes"
        pendingLabel="Saving changes…"
        cancelTo={dealPath}
        onSubmit={async (changes) => {
          if (Object.keys(changes).length === 0) {
            await navigate(dealPath);
            return;
          }
          await updateDeal(client, organizationId, dealId, changes);
          await cache.dealChanged();
          await navigate(dealPath, { state: { flash: 'The changes were saved.' } });
        }}
      />
    </>
  );
}
