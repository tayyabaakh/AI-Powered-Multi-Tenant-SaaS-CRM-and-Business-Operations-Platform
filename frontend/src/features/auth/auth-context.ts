import { createContext, use } from 'react';
import type { AuthClient, AuthState, AuthUser } from '../../lib/auth-client';

export interface AuthContextValue {
  client: AuthClient;
  /** Never `unknown`: the provider waits until it is decided. */
  state: Exclude<AuthState, { status: 'unknown' }>;
  signOut: () => Promise<void>;
  /** The server did not confirm the last sign-out, so the session may still exist there. */
  hasSignOutFailed: boolean;
  /** Set when another tab signed in as someone else while this one was open. */
  accountChange: { from: AuthUser; to: AuthUser } | null;
  dismissAccountChange: () => void;
}

export const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const value = use(AuthContext);
  if (!value) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return value;
}

/** For everything below `ProtectedRoute`, where someone is always signed in. */
export function useSignedInUser(): AuthUser {
  const { state } = useAuth();
  if (state.status !== 'signedIn') {
    throw new Error('useSignedInUser must be used below ProtectedRoute');
  }
  return state.user;
}
