import { Link, useNavigate, useParams } from 'react-router';
import { PageTitle } from '../../components/layout/Page';
import { buttonClass } from '../../components/ui/button-class';
import { Loading } from '../../components/ui/Loading';
import { StateMessage } from '../../components/ui/StateMessage';
import { useRefreshRecords } from '../organizations/use-refresh-records';
import { updateActivity } from './activities-api';
import { canEditActivity } from './activity-permissions';
import { ActivityError } from './ActivityError';
import { ActivityForm } from './ActivityForm';
import { useActivity, useActivityContext } from './use-activities';

export function EditActivityPage() {
  const { activityId = '' } = useParams();
  const { client, organizationId, basePath, role, userId } = useActivityContext();
  const query = useActivity(activityId);
  const refresh = useRefreshRecords();
  const navigate = useNavigate();
  const activityPath = `${basePath}/${activityId}`;

  if (query.isPending) {
    return <Loading label="Loading the activity…" shape="record" />;
  }
  if (query.isError) {
    return <ActivityError title="The activity did not load" query={query} />;
  }
  const activity = query.data;
  if (!canEditActivity(role, userId, activity)) {
    return (
      <StateMessage
        title={`You can view ${activity.title}, but not edit it`}
        action={
          <Link to={activityPath} className={buttonClass('primary')}>
            Go to the activity
          </Link>
        }
      >
        {role === 'member'
          ? 'Members can edit only the activities that are assigned to them.'
          : 'Ask an owner or admin of the organization for another role.'}
      </StateMessage>
    );
  }
  return (
    <>
      <PageTitle>{`Edit ${activity.title}`}</PageTitle>
      <ActivityForm
        activity={activity}
        submitLabel="Save changes"
        pendingLabel="Saving changes…"
        cancelTo={activityPath}
        onSubmit={async (changes) => {
          if (Object.keys(changes).length === 0) {
            await navigate(activityPath);
            return;
          }
          await updateActivity(client, organizationId, activityId, changes);
          await refresh();
          await navigate(activityPath, { state: { flash: 'The changes were saved.' } });
        }}
      />
    </>
  );
}
