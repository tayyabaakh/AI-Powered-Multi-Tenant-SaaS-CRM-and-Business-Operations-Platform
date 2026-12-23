import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { PageTitle } from '../../components/layout/Page';
import { Detail } from '../../components/ui/Detail';
import { Loading } from '../../components/ui/Loading';
import { Section } from '../../components/ui/Section';
import { ErrorState } from '../../components/ui/StateMessage';
import { hasErrorCode } from '../../lib/describe-error';
import { formatDate } from '../../lib/format-date';
import { useAuth } from '../auth/auth-context';
import { NoAccess } from './NoAccess';
import { PLAN_LABELS, ROLE_LABELS } from './organization-labels';
import {
  getOrganization,
  type OrganizationMember,
  type OrganizationRole,
} from './organizations-api';
import { useMembers, useOrganization } from './use-organizations';

const ROLES = Object.keys(ROLE_LABELS) as OrganizationRole[];

function Team({ query }: { query: UseQueryResult<OrganizationMember[]> }) {
  if (query.isPending) {
    return <Loading label="Loading the team…" shape="lines" />;
  }
  if (query.isError) {
    return (
      <ErrorState
        title="The team did not load"
        error={query.error}
        onRetry={() => void query.refetch()}
        isRetrying={query.isFetching}
      />
    );
  }
  const total = query.data.length;
  return (
    <>
      <p className="mt-1 text-muted">
        {total === 1 ? 'You are the only person here.' : `${total} people have access.`}
      </p>
      <dl className="mt-3">
        {ROLES.map((role) => ({
          role,
          count: query.data.filter((member) => member.role === role).length,
        }))
          .filter(({ count }) => count > 0)
          .map(({ role, count }) => (
            <Detail key={role} term={ROLE_LABELS[role]}>
              {count}
            </Detail>
          ))}
      </dl>
    </>
  );
}

export function OrganizationOverviewPage() {
  const { client } = useAuth();
  const opened = useOrganization();
  const { id } = opened.organization;
  const details = useQuery({
    queryKey: ['organization', id, 'details'],
    queryFn: () => getOrganization(client, id),
    initialData: opened,
  });
  const members = useMembers(id);

  // Access can end while the page is open, for example when someone is removed.
  if ([details.error, members.error].some((error) => hasErrorCode(error, 'ORG_ACCESS_DENIED'))) {
    return <NoAccess />;
  }
  const { organization, membership } = details.data;
  return (
    <>
      <PageTitle>{organization.name}</PageTitle>
      <div className="mt-8 grid items-start gap-6 md:grid-cols-2">
        <Section title="Organization">
          <dl className="mt-3">
            <Detail term="Your role">{ROLE_LABELS[membership.role]}</Detail>
            <Detail term="Plan">{PLAN_LABELS[organization.subscriptionPlan]}</Detail>
            <Detail term="Address">/o/{organization.slug}</Detail>
            <Detail term="Created">{formatDate(organization.createdAt)}</Detail>
          </dl>
        </Section>
        <Section title="Team">
          <Team query={members} />
        </Section>
      </div>
    </>
  );
}
