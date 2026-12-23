import type { CSSProperties, ReactNode } from 'react';
import { Link, NavLink, Outlet, useParams } from 'react-router';
import { AccountLayout } from '../../components/layout/AccountLayout';
import { Main, SkipLink } from '../../components/layout/Page';
import { Disclosure } from '../../components/ui/Disclosure';
import { Loading } from '../../components/ui/Loading';
import { ErrorState } from '../../components/ui/StateMessage';
import { hasErrorCode } from '../../lib/describe-error';
import { AccountPanel } from '../auth/AccountPanel';
import { NoAccess } from './NoAccess';
import { assignOrganizationColors, INACTIVE_COLOR } from './organization-color';
import { ROLE_LABELS } from './organization-labels';
import type { OrganizationSummary } from './organizations-api';
import { useOpenOrganization, useOrganizations } from './use-organizations';

function Chevron() {
  return (
    <svg
      viewBox="0 0 20 20"
      aria-hidden="true"
      className="size-5 shrink-0 fill-none stroke-current"
    >
      <path d="m6 8 4 4 4-4" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function OrganizationSwitcher({
  current,
  organizations,
}: {
  current: OrganizationSummary;
  organizations: OrganizationSummary[];
}) {
  const others = organizations.filter(
    ({ organizationId, status }) =>
      organizationId !== current.organizationId && status === 'active',
  );
  const colors = assignOrganizationColors(organizations);
  const link = 'flex min-h-11 items-center gap-3 px-4 py-2 font-medium hover:bg-canvas';
  return (
    <Disclosure
      label={
        <>
          <span className="min-w-0 flex-1 text-left">
            <span className="sr-only">Switch organization. Current: </span>
            <span className="block truncate text-lg leading-snug font-bold">{current.name}</span>
            <span className="block text-sm text-white/85">{ROLE_LABELS[current.role]}</span>
          </span>
          <Chevron />
        </>
      }
      buttonClassName="flex w-full items-center gap-2 rounded-md px-3 py-2 hover:bg-black/15"
      panelClassName="absolute top-full left-0 z-10 mt-1 w-72 max-w-[calc(100vw-2rem)] overflow-hidden rounded-md border border-line bg-surface py-1 text-ink shadow-lg"
    >
      <ul>
        {others.map(({ organizationId, slug, name }) => (
          <li key={organizationId}>
            <Link to={`/o/${slug}/dashboard`} className={link}>
              <span
                aria-hidden="true"
                className="h-5 w-3 shrink-0 rounded-t-sm"
                style={{ background: colors.get(organizationId) }}
              />
              <span className="min-w-0 break-words">{name}</span>
            </Link>
          </li>
        ))}
        <li className={others.length > 0 ? 'mt-1 border-t border-line pt-1' : undefined}>
          <Link to="/organizations" className={link}>
            All organizations
          </Link>
        </li>
      </ul>
    </Disclosure>
  );
}

function Navigation({ slug }: { slug: string }) {
  const pages = [
    ['dashboard', 'Dashboard'],
    ['customers', 'Customers'],
    ['deals', 'Deals'],
    ['activities', 'Activities'],
    ['overview', 'Organization'],
  ];
  return (
    <nav aria-label="Organization" className="space-y-1">
      {pages.map(([path, label]) => (
        <NavLink
          key={path}
          to={`/o/${slug}/${path}`}
          className="flex min-h-11 items-center rounded-md px-3 font-semibold hover:bg-black/15 aria-[current=page]:bg-black/25"
        >
          {label}
        </NavLink>
      ))}
    </nav>
  );
}

/** The frame in the organization's color: a rail on large screens, a bar on small ones. */
function Frame({
  current,
  organizations,
  children,
}: {
  current: OrganizationSummary;
  organizations: OrganizationSummary[];
  children: ReactNode;
}) {
  const switcher = <OrganizationSwitcher current={current} organizations={organizations} />;
  const color =
    current.status === 'active'
      ? assignOrganizationColors(organizations).get(current.organizationId)
      : INACTIVE_COLOR;
  return (
    <div
      className="min-h-dvh lg:grid lg:grid-cols-[16rem_minmax(0,1fr)]"
      style={{ '--organization': color } as CSSProperties}
    >
      <SkipLink />
      <header className="bg-(--organization) px-3 py-2 text-white lg:sticky lg:top-0 lg:flex lg:h-dvh lg:flex-col lg:py-4">
        <div className="flex items-center gap-2 lg:block">
          <div className="min-w-0 flex-1">{switcher}</div>
          <div className="static lg:hidden">
            <Disclosure
              label="Menu"
              buttonClassName="min-h-11 rounded-md px-3 font-semibold hover:bg-black/15 aria-expanded:bg-black/25"
              panelClassName="absolute top-full right-0 z-10 mt-1 w-72 max-w-[calc(100vw-2rem)] rounded-md bg-(--organization) p-3 shadow-lg ring-1 ring-white/30"
            >
              <Navigation slug={current.slug} />
              <AccountPanel className="mt-3 border-t border-white/30 pt-3" />
            </Disclosure>
          </div>
        </div>
        <div className="mt-6 hidden flex-1 flex-col lg:flex">
          <Navigation slug={current.slug} />
          <AccountPanel className="mt-auto border-t border-white/30 pt-4" />
        </div>
      </header>
      {children}
    </div>
  );
}

function OpenedOrganization({ current }: { current: OrganizationSummary }) {
  const result = useOpenOrganization(current.organizationId);
  if (result.status === 'pending') {
    return <Loading label={`Opening ${current.name}…`} />;
  }
  if (result.status === 'failed') {
    return hasErrorCode(result.error, 'ORG_ACCESS_DENIED') ? (
      <NoAccess />
    ) : (
      <ErrorState
        title={`${current.name} did not open`}
        error={result.error}
        onRetry={result.retry}
      />
    );
  }
  // The key keeps nothing on screen from the organization that was open before.
  return <Outlet key={current.organizationId} context={result.access} />;
}

/** Finds the organization in the address among the user's own, then lets the server confirm it. */
export function OrganizationLayout() {
  const { slug } = useParams();
  const query = useOrganizations();
  const current = query.data?.find((organization) => organization.slug === slug);

  if (!query.data || !current) {
    return (
      <AccountLayout>
        <title>NexaCRM</title>
        {query.isSuccess && !query.isFetching ? (
          <NoAccess />
        ) : query.isError ? (
          <ErrorState
            title="Your organizations did not load"
            error={query.error}
            onRetry={() => void query.refetch()}
            isRetrying={query.isFetching}
          />
        ) : (
          <Loading label="Loading your organizations…" />
        )}
      </AccountLayout>
    );
  }
  return (
    <Frame current={current} organizations={query.data}>
      <Main
        key={current.organizationId}
        className="w-full max-w-5xl px-5 has-data-wide:max-w-none py-8 sm:px-8 lg:px-12 lg:py-10"
      >
        {current.status === 'active' ? (
          <OpenedOrganization current={current} />
        ) : (
          <NoAccess status={current.status} />
        )}
      </Main>
    </Frame>
  );
}
