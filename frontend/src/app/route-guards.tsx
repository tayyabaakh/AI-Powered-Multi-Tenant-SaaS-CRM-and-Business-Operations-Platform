import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router';
import { Notice } from '../components/ui/Notice';
import { useAuth } from '../features/auth/auth-context';
import { ApiError } from '../lib/auth-client';

interface ReturnState {
  /** Page to open after signing in. Only ever set by `ProtectedRoute`, never from the address. */
  from?: string;
}

const createQueryClient = (): QueryClient =>
  new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        // Refusals stay refusals. Only an outage may be over a moment later.
        retry: (failures, error) =>
          failures < 1 && !(error instanceof ApiError && error.status < 500),
      },
    },
  });

/** Everything loaded for one user. It is discarded as a whole when the user changes. */
function UserData() {
  const [queryClient] = useState(createQueryClient);
  return (
    <QueryClientProvider client={queryClient}>
      <Outlet />
    </QueryClientProvider>
  );
}

function AccountChangeNotice() {
  const { accountChange, dismissAccountChange } = useAuth();
  if (!accountChange) return null;
  return (
    <Notice
      action={
        <button
          type="button"
          onClick={dismissAccountChange}
          className="min-h-11 rounded-md px-2 font-semibold underline underline-offset-4"
        >
          Dismiss
        </button>
      }
    >
      You are now signed in as <strong>{accountChange.to.email}</strong>, because this account was
      opened in another tab. Unsent changes of {accountChange.from.email} were not saved.
    </Notice>
  );
}

/** For signed-in users only. This decides what is shown; the API decides what is allowed. */
export function ProtectedRoute() {
  const { state } = useAuth();
  const location = useLocation();
  const wasSignedIn = useRef(false);
  useEffect(() => {
    if (state.status === 'signedIn') wasSignedIn.current = true;
  }, [state.status]);

  if (state.status === 'signedOut') {
    // After signing out on purpose, the next person should not land on this page.
    const isOnPurpose = wasSignedIn.current && !state.expired;
    const returnState: ReturnState = isOnPurpose
      ? {}
      : { from: `${location.pathname}${location.search}` };
    return <Navigate to="/login" replace state={returnState} />;
  }
  return (
    <>
      <AccountChangeNotice />
      <UserData key={state.user.id} />
    </>
  );
}

/** For signing in and registering. Signed-in users continue to the app. */
export function PublicOnlyRoute() {
  const { state } = useAuth();
  const location = useLocation();
  if (state.status === 'signedIn') {
    return <Navigate to={(location.state as ReturnState | null)?.from ?? '/'} replace />;
  }
  return <Outlet />;
}
