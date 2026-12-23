import { pgEnum } from 'drizzle-orm/pg-core';

export const subscriptionPlanEnum = pgEnum('subscription_plan', [
  'free',
  'starter',
  'growth',
  'enterprise',
]);

export const organizationStatusEnum = pgEnum('organization_status', [
  'active',
  'suspended',
  'archived',
]);

export const userStatusEnum = pgEnum('user_status', [
  'active',
  'invited',
  'suspended',
  'deactivated',
]);

export const sessionRevokeReasonEnum = pgEnum('session_revoke_reason', [
  'logout',
  'token_reuse',
  'replaced',
  'user_inactive',
]);

export const organizationRoleEnum = pgEnum('organization_role', [
  'owner',
  'admin',
  'manager',
  'member',
  'viewer',
]);

export const customerStatusEnum = pgEnum('customer_status', [
  'lead',
  'prospect',
  'active',
  'inactive',
  'churned',
]);

export const dealStageEnum = pgEnum('deal_stage', [
  'qualification',
  'discovery',
  'proposal',
  'negotiation',
  'closed_won',
  'closed_lost',
]);

export const activityTypeEnum = pgEnum('activity_type', [
  'call',
  'email',
  'meeting',
  'task',
  'demo',
  'follow_up',
]);
