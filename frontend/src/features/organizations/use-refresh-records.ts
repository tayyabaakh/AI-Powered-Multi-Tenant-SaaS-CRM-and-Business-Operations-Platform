import { useQueryClient, type QueryKey } from '@tanstack/react-query';
import { useOrganization } from './use-organizations';

/** What changes to customers, deals, activities or notes never affect. */
const UNAFFECTED = ['members', 'details'];

export interface DeletedRecord {
  kind: 'customer' | 'deal' | 'activity';
  id: string;
}

/**
 * Marks every record that was loaded in this organization as outdated. One change shows in many
 * places, such as lists, totals and the dashboard. What is on screen loads again now, and the
 * rest when it is opened.
 */
export function useRefreshRecords() {
  const queryClient = useQueryClient();
  const { organization } = useOrganization();
  return async (deleted?: DeletedRecord): Promise<void> => {
    const queryKey = ['organization', organization.id];
    const isDeleted = ([, , kind, id]: QueryKey): boolean =>
      deleted !== undefined && kind === deleted.kind && id === deleted.id;
    // The page of the deleted record may still be open for a moment, so it must not load again.
    await queryClient.invalidateQueries({
      queryKey,
      predicate: (query) => isDeleted(query.queryKey),
      refetchType: 'none',
    });
    await queryClient.invalidateQueries({
      queryKey,
      predicate: ({ queryKey: key }) => !isDeleted(key) && !UNAFFECTED.includes(String(key[2])),
    });
  };
}
