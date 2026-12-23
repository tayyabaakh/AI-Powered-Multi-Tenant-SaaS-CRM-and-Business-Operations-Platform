/**
 * The only definition of what an activity can be. Like `deal-pipeline.ts`, the database types, the
 * API and the frontend all use this file, so it must not import anything.
 */
export const ACTIVITY_TYPES = ['task', 'call', 'meeting', 'follow_up', 'email'] as const;
export const ACTIVITY_STATUSES = ['pending', 'completed', 'cancelled'] as const;
/** From low to high, which is also how the database sorts them. */
export const ACTIVITY_PRIORITIES = ['low', 'medium', 'high'] as const;

export type ActivityType = (typeof ACTIVITY_TYPES)[number];
export type ActivityStatus = (typeof ACTIVITY_STATUSES)[number];
export type ActivityPriority = (typeof ACTIVITY_PRIORITIES)[number];

export const ACTIVITY_TYPE_LABELS: Record<ActivityType, string> = {
  task: 'Task',
  call: 'Call',
  meeting: 'Meeting',
  follow_up: 'Follow-up',
  email: 'Email',
};

export const ACTIVITY_STATUS_LABELS: Record<ActivityStatus, string> = {
  pending: 'Pending',
  completed: 'Completed',
  cancelled: 'Cancelled',
};

export const ACTIVITY_PRIORITY_LABELS: Record<ActivityPriority, string> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
};
