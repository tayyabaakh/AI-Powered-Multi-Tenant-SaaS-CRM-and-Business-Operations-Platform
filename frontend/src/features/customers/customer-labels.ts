import { formatShortDate } from '../../lib/format-date';
import { ROLE_LABELS } from '../organizations/organization-labels';
import type { OrganizationMember } from '../organizations/organizations-api';
import type { CustomerStatus } from './customers-api';

export const STATUS_LABELS: Record<CustomerStatus, string> = {
  lead: 'Lead',
  prospect: 'Prospect',
  active: 'Active',
  inactive: 'Inactive',
  churned: 'Churned',
};

/**
 * Text for each member, in the order of joining. The API does not give out the names of
 * colleagues, so they are told apart by role and joining date, and by a number if both match.
 */
export function describeMembers(
  members: OrganizationMember[],
  ownUserId: string,
): Map<string, string> {
  const labels = new Map<string, string>();
  const used = new Map<string, number>();
  const inOrder = [...members].sort((a, b) => Date.parse(a.joinedAt) - Date.parse(b.joinedAt));
  for (const { userId, role, joinedAt } of inOrder) {
    if (userId === ownUserId) {
      labels.set(userId, 'You');
      continue;
    }
    const label = `${ROLE_LABELS[role]}, joined ${formatShortDate(joinedAt)}`;
    const count = (used.get(label) ?? 0) + 1;
    used.set(label, count);
    labels.set(userId, count === 1 ? label : `${label} (${count})`);
  }
  return labels;
}
