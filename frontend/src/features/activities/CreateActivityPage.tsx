import { useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router';
import { PageTitle } from '../../components/layout/Page';
import { StateMessage } from '../../components/ui/StateMessage';
import { useRefreshRecords } from '../organizations/use-refresh-records';
import { createActivity } from './activities-api';
import { canCreateActivities } from './activity-permissions';
import { ActivityForm } from './ActivityForm';
import { useActivityContext } from './use-activities';

export function CreateActivityPage() {
  const { client, organizationId, basePath, role } = useActivityContext();
  const [params] = useSearchParams();
  const refresh = useRefreshRecords();
  const navigate = useNavigate();
  const location = useLocation();
  // The page of the customer or deal that this was opened from. Never read from the address.
  const [returnTo] = useState(
    () => (location.state as { returnTo?: string } | null)?.returnTo ?? null,
  );

  if (!canCreateActivities(role)) {
    return (
      <StateMessage title="You can view activities, but not add them">
        Ask an owner or admin of the organization for another role.
      </StateMessage>
    );
  }
  return (
    <>
      <PageTitle>Add an activity</PageTitle>
      <ActivityForm
        customerId={params.get('customerId') ?? ''}
        dealId={params.get('dealId') ?? ''}
        submitLabel="Add activity"
        pendingLabel="Adding activity…"
        cancelTo={returnTo ?? basePath}
        onSubmit={async (values) => {
          const activity = await createActivity(client, organizationId, values);
          void refresh();
          await navigate(returnTo ?? `${basePath}/${activity.id}`, {
            state: { flash: `${activity.title} was added.` },
          });
        }}
      />
    </>
  );
}
