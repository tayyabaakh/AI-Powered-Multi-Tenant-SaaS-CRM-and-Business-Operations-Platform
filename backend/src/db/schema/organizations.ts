import { sql } from 'drizzle-orm';
import {
  check,
  index,
  pgTable,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { organizationRoleEnum, organizationStatusEnum, subscriptionPlanEnum } from './enums.js';
import { buildTenantRlsPolicies } from './rls.js';
import { users } from './users.js';

/**
 * Tenant root table.
 * RLS restricts every operation strictly to `id = app.current_org_id`.
 * (During onboarding, callers generate the org UUID and call `set_config` first.)
 */
export const organizations = pgTable(
  'organizations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: varchar('name', { length: 160 }).notNull(),
    slug: varchar('slug', { length: 100 }).notNull(),
    subscriptionPlan: subscriptionPlanEnum('subscription_plan').notNull().default('free'),
    status: organizationStatusEnum('status').notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('organizations_slug_uq').on(table.slug),
    index('organizations_status_idx').on(table.status),
    check('organizations_name_not_empty_chk', sql`btrim(${table.name}) <> ''`),
    check('organizations_slug_format_chk', sql`${table.slug} ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'`),
    ...buildTenantRlsPolicies('organizations', table.id),
  ],
).enableRLS();

/**
 * Maps users to organizations with an RBAC role.
 * The unique constraint `(organization_id, user_id)` also acts as the composite FK target
 * for `customers.assigned_to`, `deals.assigned_to`, `activities.assigned_to`, and `notes.created_by`, guaranteeing
 * only members of the same organization can be referenced.
 */
export const organizationMembers = pgTable(
  'organization_members',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: organizationRoleEnum('role').notNull().default('member'),
    joinedAt: timestamp('joined_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('organization_members_org_user_uq').on(table.organizationId, table.userId),
    index('organization_members_user_id_idx').on(table.userId),
    index('organization_members_org_role_idx').on(table.organizationId, table.role),
    ...buildTenantRlsPolicies('organization_members', table.organizationId),
  ],
).enableRLS();

export type Organization = typeof organizations.$inferSelect;
export type NewOrganization = typeof organizations.$inferInsert;
export type OrganizationMember = typeof organizationMembers.$inferSelect;
export type NewOrganizationMember = typeof organizationMembers.$inferInsert;
