import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { useAuth, useSignedInUser } from '../../features/auth/auth-context';
import { Logo } from '../ui/Logo';
import { Main, SkipLink } from './Page';

/** The frame of pages that belong to the person, not to one organization. */
export function AccountLayout({ children }: { children: ReactNode }) {
  const user = useSignedInUser();
  const { signOut } = useAuth();
  return (
    <div className="min-h-dvh">
      <SkipLink />
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-x-6 gap-y-1 px-5 py-3">
          <Link to="/organizations" className="rounded-md text-pine">
            <Logo />
          </Link>
          <div className="flex min-w-0 items-center gap-3">
            <p className="min-w-0 truncate text-sm text-muted">
              <span className="sr-only">Signed in as </span>
              {user.email}
            </p>
            <button
              type="button"
              onClick={() => void signOut()}
              className="min-h-11 shrink-0 rounded-md px-2 font-semibold text-pine underline-offset-4 hover:underline"
            >
              Sign out
            </button>
          </div>
        </div>
      </header>
      <Main className="mx-auto max-w-3xl px-5 py-10">{children}</Main>
    </div>
  );
}
