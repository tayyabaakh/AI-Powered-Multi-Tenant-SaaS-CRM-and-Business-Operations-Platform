import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useAuth, useSignedInUser } from '../auth/auth-context';
import { useMembers, useOrganization } from '../organizations/use-organizations';
import { useRefreshRecords } from '../organizations/use-refresh-records';
import { describeMembers } from './customer-labels';
import {
  getCustomer,
  listContacts,
  listCustomers,
  type Contact,
  type CustomerQuery,
} from './customers-api';

const listsKey = (organizationId: string) => ['organization', organizationId, 'customers'];
const customerKey = (organizationId: string, id: string) => [
  'organization',
  organizationId,
  'customer',
  id,
];

/** The verified context that every customer page works in. */
export function useCustomerContext() {
  const { client } = useAuth();
  const { organization, membership } = useOrganization();
  const user = useSignedInUser();
  return {
    client,
    organizationId: organization.id,
    basePath: `/o/${organization.slug}/customers`,
    role: membership.role,
    userId: user.id,
  };
}

export function useCustomers(query: CustomerQuery, enabled = true) {
  const { client, organizationId } = useCustomerContext();
  return useQuery({
    queryKey: [...listsKey(organizationId), query],
    queryFn: () => listCustomers(client, organizationId, query),
    enabled,
    // The layout is rebuilt for each organization, so these are never another organization's.
    placeholderData: keepPreviousData,
  });
}

/** Loads nothing for a blank ID. */
export function useCustomer(id: string) {
  const { client, organizationId } = useCustomerContext();
  return useQuery({
    queryKey: customerKey(organizationId, id),
    queryFn: () => getCustomer(client, organizationId, id),
    enabled: id !== '',
  });
}

export function useContacts(customerId: string, page: number) {
  const { client, organizationId } = useCustomerContext();
  return useQuery({
    queryKey: [...customerKey(organizationId, customerId), 'contacts', page],
    queryFn: () => listContacts(client, organizationId, customerId, page),
    placeholderData: keepPreviousData,
  });
}

/** Everyone at a customer, to choose from. Loads nothing for a blank ID. */
export function useAllContacts(customerId: string) {
  const { client, organizationId } = useCustomerContext();
  return useQuery({
    queryKey: [...customerKey(organizationId, customerId), 'contacts', 'all'],
    queryFn: async () => {
      const all: Contact[] = [];
      for (let page = 1; ; page += 1) {
        const result = await listContacts(client, organizationId, customerId, page);
        all.push(...result.contacts);
        if (page >= result.pagination.totalPages) return all;
      }
    },
    enabled: customerId !== '',
  });
}

/** Marks what was loaded as outdated after a change. */
export function useCustomerCache() {
  const refresh = useRefreshRecords();
  return {
    customerChanged: () => refresh(),
    contactsChanged: () => refresh(),
    customerDeleted: (id: string) => refresh({ kind: 'customer', id }),
  };
}

/** Labels of the members for lists and choices. Empty until the members are loaded. */
export function useMemberLabels(): Map<string, string> {
  const { organizationId, userId } = useCustomerContext();
  const { data } = useMembers(organizationId);
  return describeMembers(data ?? [], userId);
}

/** The choices of a filter by assignee. */
export function useAssigneeOptions(): Array<{ value: string; label: string }> {
  const { userId } = useCustomerContext();
  const members = useMemberLabels();
  return [
    { value: '', label: 'Anyone' },
    { value: 'me', label: 'You' },
    { value: 'unassigned', label: 'Nobody' },
    ...[...members].filter(([id]) => id !== userId).map(([value, label]) => ({ value, label })),
  ];
}
