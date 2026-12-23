import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useState } from 'react';
import { useOutletContext } from 'react-router';
import { useAuth } from '../auth/auth-context';
import {
  listMembers,
  listOrganizations,
  openOrganization,
  type OrganizationAccess,
} from './organizations-api';

export const ORGANIZATIONS_KEY = ['organizations'];

export function useOrganizations() {
  const { client } = useAuth();
  return useQuery({ queryKey: ORGANIZATIONS_KEY, queryFn: () => listOrganizations(client) });
}

type OpenResult =
  | { status: 'pending' }
  | { status: 'open'; access: OrganizationAccess }
  | { status: 'failed'; error: unknown };

/**
 * Opens an organization and says when the server has confirmed it.
 *
 * Deliberately not a cached query: opening also changes which organization the client uses for
 * its requests, so a cached answer could show one organization while another is active.
 */
export function useOpenOrganization(organizationId: string): OpenResult & { retry: () => void } {
  const { client } = useAuth();
  const [result, setResult] = useState<{ id: string; value: OpenResult } | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let isCurrent = true;
    const finish = (value: OpenResult): void => {
      if (isCurrent) setResult({ id: organizationId, value });
    };
    openOrganization(client, organizationId).then(
      (access) => finish({ status: 'open', access }),
      (error: unknown) => finish({ status: 'failed', error }),
    );
    return () => {
      isCurrent = false;
    };
  }, [client, organizationId, attempt]);

  const retry = useCallback(() => {
    setResult(null);
    setAttempt((count) => count + 1);
  }, []);
  // The answer for the previous organization must never be shown for this one.
  const value: OpenResult = result?.id === organizationId ? result.value : { status: 'pending' };
  return { ...value, retry };
}

export function useMembers(organizationId: string) {
  const { client } = useAuth();
  return useQuery({
    queryKey: ['organization', organizationId, 'members'],
    queryFn: () => listMembers(client, organizationId),
  });
}

/** The confirmed organization of the current page, below `OrganizationLayout`. */
export const useOrganization = (): OrganizationAccess => useOutletContext<OrganizationAccess>();
