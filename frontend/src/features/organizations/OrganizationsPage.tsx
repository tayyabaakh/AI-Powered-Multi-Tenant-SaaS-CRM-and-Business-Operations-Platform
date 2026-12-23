import { Link } from 'react-router';
import { AccountLayout } from '../../components/layout/AccountLayout';
import { PageTitle } from '../../components/layout/Page';
import { buttonClass } from '../../components/ui/button-class';
import { Loading } from '../../components/ui/Loading';
import { ErrorState, StateMessage } from '../../components/ui/StateMessage';
import { assignOrganizationColors, INACTIVE_COLOR } from './organization-color';
import { PLAN_LABELS, ROLE_LABELS, STATUS_LABELS } from './organization-labels';
import type { OrganizationSummary } from './organizations-api';
import { useOrganizations } from './use-organizations';

/** A folder: the tab carries the role, the body the name. */
function OrganizationFolder({
  organization,
  color,
}: {
  organization: OrganizationSummary;
  color: string | undefined;
}) {
  const { name, slug, role, subscriptionPlan, status } = organization;
  const isActive = status === 'active';
  // The name comes first in the document, so that it is also announced first.
  const content = (
    <span className="flex flex-col-reverse">
      <span
        className="flex flex-wrap items-baseline justify-between gap-x-6 rounded-md border border-t-4 border-line bg-surface px-5 py-4 group-hover:bg-pine-soft"
        style={{ borderTopColor: color }}
      >
        <span className="min-w-0 text-lg font-bold break-words">{name}</span>
        <span className="text-sm text-muted">
          {isActive ? `${PLAN_LABELS[subscriptionPlan]} plan` : STATUS_LABELS[status]}
        </span>
      </span>
      <span
        className="ml-4 min-w-28 self-start rounded-t-lg px-4 pt-1 pb-0.5 text-sm font-semibold text-white"
        style={{ background: color }}
      >
        {ROLE_LABELS[role]}
      </span>
    </span>
  );
  return (
    <li>
      {isActive ? (
        <Link to={`/o/${slug}/dashboard`} className="group block rounded-md">
          {content}
        </Link>
      ) : (
        <div>{content}</div>
      )}
    </li>
  );
}

function OrganizationList() {
  const query = useOrganizations();
  if (query.isPending) {
    return <Loading label="Loading your organizations…" />;
  }
  if (query.isError) {
    return (
      <ErrorState
        title="Your organizations did not load"
        error={query.error}
        onRetry={() => void query.refetch()}
        isRetrying={query.isFetching}
      />
    );
  }
  const create = (variant: 'primary' | 'secondary') => (
    <Link to="/organizations/new" className={buttonClass(variant)}>
      Create organization
    </Link>
  );
  if (query.data.length === 0) {
    return (
      <StateMessage title="You are not in an organization yet" action={create('primary')}>
        Create one for your company. If your company already uses NexaCRM, ask an owner or admin
        there to add you.
      </StateMessage>
    );
  }
  const colors = assignOrganizationColors(query.data);
  return (
    <>
      <p className="mt-2 text-muted">Choose where you want to work.</p>
      <ul className="mt-6 mb-8 space-y-4">
        {query.data.map((organization) => (
          <OrganizationFolder
            key={organization.organizationId}
            organization={organization}
            color={
              organization.status === 'active'
                ? colors.get(organization.organizationId)
                : INACTIVE_COLOR
            }
          />
        ))}
      </ul>
      {create('secondary')}
    </>
  );
}

export function OrganizationsPage() {
  return (
    <AccountLayout>
      <PageTitle>Your organizations</PageTitle>
      <OrganizationList />
    </AccountLayout>
  );
}
