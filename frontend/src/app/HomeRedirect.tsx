import { Navigate } from 'react-router';
import { Main } from '../components/layout/Page';
import { Loading } from '../components/ui/Loading';
import { useOrganizations } from '../features/organizations/use-organizations';

/** Opens the user's organization, or the list if there is a choice to make or a problem to show. */
export function HomeRedirect() {
  const { data, isPending } = useOrganizations();
  if (isPending) {
    return (
      <Main className="mx-auto max-w-3xl px-5 py-10">
        <title>NexaCRM</title>
        <Loading label="Loading your organizations…" />
      </Main>
    );
  }
  const [only, ...others] = data ?? [];
  const canOpen = only?.status === 'active' && others.length === 0;
  return <Navigate to={canOpen ? `/o/${only.slug}/dashboard` : '/organizations'} replace />;
}
