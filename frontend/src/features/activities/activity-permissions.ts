import { canManageAll } from '../customers/customer-permissions';
import type { OrganizationRole } from '../organizations/organizations-api';
import type { Activity } from './activities-api';

/** What to offer on screen. Only the API decides what is allowed; it checks every request. */
export const canCreateActivities = (role: OrganizationRole): boolean => role !== 'viewer';

/** Also for completing and deleting. Members: only what is assigned to them. */
export const canEditActivity = (
  role: OrganizationRole,
  userId: string,
  activity: Activity,
): boolean => canManageAll(role) || (role === 'member' && activity.assignedTo === userId);
