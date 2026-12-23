import { pgEnum } from 'drizzle-orm/pg-core';
import {
  ACTIVITY_PRIORITIES,
  ACTIVITY_STATUSES,
  ACTIVITY_TYPES,
} from '../../common/activity-options.js';
import { DEAL_STAGES } from '../../common/deal-pipeline.js';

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

export const dealStageEnum = pgEnum('deal_stage', DEAL_STAGES);

export const activityTypeEnum = pgEnum('activity_type', ACTIVITY_TYPES);
export const activityStatusEnum = pgEnum('activity_status', ACTIVITY_STATUSES);
export const activityPriorityEnum = pgEnum('activity_priority', ACTIVITY_PRIORITIES);
