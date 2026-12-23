import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { Main } from '../../components/layout/Page';
import { Loading } from '../../components/ui/Loading';
import { ErrorState } from '../../components/ui/StateMessage';
import { Logo } from '../../components/ui/Logo';
import type { AuthClient } from '../../lib/auth-client';
import { AuthContext, type AuthContextValue } from './auth-context';

interface AuthProviderProps {
  client: AuthClient;
  children: ReactNode;
}

/** Restores the session from the refresh cookie, and shows the app once the answer is known. */
export function AuthProvider({ client, children }: AuthProviderProps) {
  const state = useSyncExternalStore(client.subscribe, client.getState);
  const [restoreError, setRestoreError] = useState<unknown>(null);
  const [isRestoring, setIsRestoring] = useState(true);
  const [hasSignOutFailed, setHasSignOutFailed] = useState(false);
  const [accountChange, setAccountChange] = useState<AuthContextValue['accountChange']>(null);

  const restore = useCallback(async () => {
    setIsRestoring(true);
    try {
      await client.restore();
      setRestoreError(null);
    } catch (error) {
      setRestoreError(error);
    } finally {
      setIsRestoring(false);
    }
  }, [client]);

  useEffect(() => {
    void restore();
  }, [restore]);

  useEffect(() => {
    let user = client.getState().user;
    return client.subscribe(() => {
      const next = client.getState().user;
      if (!next) {
        setAccountChange(null);
      } else {
        setHasSignOutFailed(false);
        if (user && user.id !== next.id) setAccountChange({ from: user, to: next });
      }
      user = next;
    });
  }, [client]);

  const signOut = useCallback(async () => {
    setHasSignOutFailed(false);
    try {
      await client.logout();
    } catch {
      setHasSignOutFailed(client.getState().status !== 'signedIn');
    }
  }, [client]);

  const value = useMemo<AuthContextValue | null>(
    () =>
      state.status === 'unknown'
        ? null
        : {
            client,
            state,
            signOut,
            hasSignOutFailed,
            accountChange,
            dismissAccountChange: () => setAccountChange(null),
          },
    [client, state, signOut, hasSignOutFailed, accountChange],
  );

  if (!value) {
    return (
      <Main className="mx-auto max-w-xl px-5 py-16">
        <title>NexaCRM</title>
        <Logo className="text-pine" />
        {restoreError ? (
          <ErrorState
            title="NexaCRM did not load"
            error={restoreError}
            onRetry={() => void restore()}
            isRetrying={isRestoring}
          />
        ) : (
          <Loading label="Opening NexaCRM…" />
        )}
      </Main>
    );
  }
  return <AuthContext value={value}>{children}</AuthContext>;
}
