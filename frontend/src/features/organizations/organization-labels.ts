import type { OrganizationRole, OrganizationSummary } from './organizations-api';

export const ROLE_LABELS: Record<OrganizationRole, string> = {
  owner: 'Owner',
  admin: 'Admin',
  manager: 'Manager',
  member: 'Member',
  viewer: 'Viewer',
};

export const PLAN_LABELS: Record<OrganizationSummary['subscriptionPlan'], string> = {
  free: 'Free',
  starter: 'Starter',
  growth: 'Growth',
  enterprise: 'Enterprise',
};

export const STATUS_LABELS: Record<OrganizationSummary['status'], string> = {
  active: 'Active',
  suspended: 'Suspended',
  archived: 'Archived',
};
