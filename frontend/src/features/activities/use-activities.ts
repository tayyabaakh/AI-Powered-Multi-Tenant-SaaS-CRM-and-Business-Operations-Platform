import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import type { ActivityStatus } from '../../lib/activity-options';
import { useCustomerContext } from '../customers/use-customers';
import { useRefreshRecords } from '../organizations/use-refresh-records';
import {
  getActivity,
  listActivities,
  updateActivity,
  type Activity,
  type ActivityQuery,
} from './activities-api';

/** The verified context that everything about activities works in. */
export function useActivityContext() {
  const { basePath: customersPath, ...context } = useCustomerContext();
  const pathOf = (name: string): string => customersPath.replace(/customers$/, name);
  return {
    ...context,
    customersPath,
    dealsPath: pathOf('deals'),
    basePath: pathOf('activities'),
  };
}

export function useActivities(query: ActivityQuery, pageSize?: number) {
  const { client, organizationId } = useActivityContext();
  return useQuery({
    queryKey: ['organization', organizationId, 'activities', query, pageSize],
    queryFn: () => listActivities(client, organizationId, query, pageSize),
    // The layout is rebuilt for each organization, so these are never another organization's.
    placeholderData: keepPreviousData,
  });
}

export function useActivity(id: string) {
  const { client, organizationId } = useActivityContext();
  return useQuery({
    queryKey: ['organization', organizationId, 'activity', id],
    queryFn: () => getActivity(client, organizationId, id),
  });
}

const DONE: Record<ActivityStatus, string> = {
  completed: 'is completed',
  pending: 'is open again',
  cancelled: 'is cancelled',
};

/** Changes the status of an activity, and says what happened. */
export function useStatusChange() {
  const { client, organizationId } = useActivityContext();
  const refresh = useRefreshRecords();
  const [message, setMessage] = useState('');
  const [error, setError] = useState<unknown>(null);
  /** The activity that is being changed. */
  const [pendingId, setPendingId] = useState<string | null>(null);
  const messageRef = useRef<HTMLParagraphElement>(null);

  const change = async ({ id, title }: Activity, status: ActivityStatus): Promise<void> => {
    if (pendingId) return;
    setPendingId(id);
    setMessage('');
    setError(null);
    try {
      await updateActivity(client, organizationId, id, { status });
      setMessage(`${title} ${DONE[status]}.`);
      // The button is gone or means something else now, so the focus continues here.
      messageRef.current?.focus();
    } catch (reason) {
      setError(reason);
    } finally {
      // Also after a refusal: someone else may have changed the activity in the meantime.
      await refresh();
      setPendingId(null);
    }
  };
  return { change, pendingId, feedback: { message, error, messageRef } };
}

export type StatusFeedback = ReturnType<typeof useStatusChange>['feedback'];
