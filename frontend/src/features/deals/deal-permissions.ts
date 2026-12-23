import { isClosedStage } from '../../lib/deal-pipeline';
import { canManageAll } from '../customers/customer-permissions';
import type { OrganizationRole } from '../organizations/organizations-api';
import type { Deal } from './deals-api';

/** What to offer on screen. Only the API decides what is allowed; it checks every request. */
const isAdmin = (role: OrganizationRole): boolean => role === 'owner' || role === 'admin';

export const canCreateDeals = (role: OrganizationRole): boolean => role !== 'viewer';

export const canEditDeal = (role: OrganizationRole, userId: string, deal: Deal): boolean =>
  canManageAll(role) || (role === 'member' && deal.assignedTo === userId);

/** Won deals only by admins and owners, lost ones also by managers. */
export const canReopen = (role: OrganizationRole, stage: Deal['stage']): boolean =>
  isAdmin(role) || (canManageAll(role) && stage !== 'closed_won');

export const canMoveDeal = (role: OrganizationRole, userId: string, deal: Deal): boolean =>
  canEditDeal(role, userId, deal) && (!isClosedStage(deal.stage) || canReopen(role, deal.stage));

export const canDeleteDeal = (role: OrganizationRole, deal: Deal): boolean =>
  isAdmin(role) || (canManageAll(role) && deal.stage !== 'closed_won');
