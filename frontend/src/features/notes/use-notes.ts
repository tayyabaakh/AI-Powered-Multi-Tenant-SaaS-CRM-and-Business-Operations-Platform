import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useCustomerContext } from '../customers/use-customers';
import { listNotes, type NoteQuery } from './notes-api';

export function useNotes(query: NoteQuery) {
  const { client, organizationId } = useCustomerContext();
  return useQuery({
    queryKey: ['organization', organizationId, 'notes', query],
    queryFn: () => listNotes(client, organizationId, query),
    // The layout is rebuilt for each organization, so these are never another organization's.
    placeholderData: keepPreviousData,
  });
}
