import { sql } from 'drizzle-orm';
import {
  char,
  check,
  date,
  foreignKey,
  index,
  numeric,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import {
  activityPriorityEnum,
  activityStatusEnum,
  activityTypeEnum,
  customerStatusEnum,
  dealStageEnum,
} from './enums.js';
import { organizationMembers, organizations } from './organizations.js';
import { buildTenantRlsPolicies } from './rls.js';

export const customers = pgTable(
  'customers',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 180 }).notNull(),
    email: varchar('email', { length: 255 }),
    phone: varchar('phone', { length: 40 }),
    company: varchar('company', { length: 180 }),
    status: customerStatusEnum('status').notNull().default('lead'),
    assignedTo: uuid('assigned_to'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    // Enables composite tenant-safe foreign keys from child tables.
    unique('customers_org_id_uq').on(table.organizationId, table.id),
    foreignKey({
      name: 'customers_org_assignee_fk',
      columns: [table.organizationId, table.assignedTo],
      foreignColumns: [organizationMembers.organizationId, organizationMembers.userId],
    }).onDelete('restrict'),
    index('customers_org_status_idx').on(table.organizationId, table.status),
    index('customers_org_assigned_to_idx').on(table.organizationId, table.assignedTo),
    index('customers_org_email_lower_idx').on(table.organizationId, sql`lower(${table.email})`),
    index('customers_org_name_idx').on(table.organizationId, table.name),
    index('customers_org_created_at_idx').on(table.organizationId, table.createdAt),
    check('customers_name_not_empty_chk', sql`btrim(${table.name}) <> ''`),
    ...buildTenantRlsPolicies('customers', table.organizationId),
  ],
).enableRLS();

export const contacts = pgTable(
  'contacts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    customerId: uuid('customer_id').notNull(),
    firstName: varchar('first_name', { length: 100 }).notNull(),
    lastName: varchar('last_name', { length: 100 }).notNull(),
    email: varchar('email', { length: 255 }),
    phone: varchar('phone', { length: 40 }),
    jobTitle: varchar('job_title', { length: 140 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'contacts_org_customer_fk',
      columns: [table.organizationId, table.customerId],
      foreignColumns: [customers.organizationId, customers.id],
    }).onDelete('cascade'),
    // Lets a deal reference only a contact of its own customer.
    unique('contacts_org_customer_id_uq').on(table.organizationId, table.customerId, table.id),
    index('contacts_org_customer_idx').on(table.organizationId, table.customerId),
    index('contacts_org_email_lower_idx').on(table.organizationId, sql`lower(${table.email})`),
    check('contacts_first_name_not_empty_chk', sql`btrim(${table.firstName}) <> ''`),
    check('contacts_last_name_not_empty_chk', sql`btrim(${table.lastName}) <> ''`),
    ...buildTenantRlsPolicies('contacts', table.organizationId),
  ],
).enableRLS();

export const deals = pgTable(
  'deals',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    customerId: uuid('customer_id').notNull(),
    contactId: uuid('contact_id'),
    title: varchar('title', { length: 200 }).notNull(),
    description: text('description'),
    value: numeric('value', { precision: 14, scale: 2 }).notNull().default('0.00'),
    currency: char('currency', { length: 3 }).notNull().default('USD'),
    stage: dealStageEnum('stage').notNull().default('lead'),
    /** In percent. */
    probability: smallint('probability').notNull().default(10),
    expectedCloseDate: date('expected_close_date'),
    actualCloseDate: date('actual_close_date'),
    assignedTo: uuid('assigned_to'),
    createdBy: uuid('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    // Enables composite tenant-safe foreign keys from activities and notes.
    unique('deals_org_id_uq').on(table.organizationId, table.id),
    // Lets activities and notes reference only a deal of their own customer.
    unique('deals_org_customer_id_uq').on(table.organizationId, table.customerId, table.id),
    foreignKey({
      name: 'deals_org_customer_fk',
      columns: [table.organizationId, table.customerId],
      foreignColumns: [customers.organizationId, customers.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'deals_org_assignee_fk',
      columns: [table.organizationId, table.assignedTo],
      foreignColumns: [organizationMembers.organizationId, organizationMembers.userId],
    }).onDelete('restrict'),
    // In the database, the next two keys clear only their own column (`SET NULL (contact_id)`),
    // which Drizzle cannot express. See migration 0007.
    foreignKey({
      name: 'deals_org_customer_contact_fk',
      columns: [table.organizationId, table.customerId, table.contactId],
      foreignColumns: [contacts.organizationId, contacts.customerId, contacts.id],
    }).onDelete('set null'),
    foreignKey({
      name: 'deals_org_creator_fk',
      columns: [table.organizationId, table.createdBy],
      foreignColumns: [organizationMembers.organizationId, organizationMembers.userId],
    }).onDelete('set null'),
    index('deals_org_customer_idx').on(table.organizationId, table.customerId),
    index('deals_org_stage_idx').on(table.organizationId, table.stage),
    index('deals_org_assigned_to_idx').on(table.organizationId, table.assignedTo),
    index('deals_org_expected_close_idx').on(table.organizationId, table.expectedCloseDate),
    index('deals_org_created_at_idx').on(table.organizationId, table.createdAt),
    check('deals_title_not_empty_chk', sql`btrim(${table.title}) <> ''`),
    check('deals_value_non_negative_chk', sql`${table.value} >= 0`),
    check('deals_currency_iso_chk', sql`${table.currency} ~ '^[A-Z]{3}$'`),
    check('deals_probability_range_chk', sql`${table.probability} BETWEEN 0 AND 100`),
    check(
      'deals_closed_consistent_chk',
      sql`CASE ${table.stage} WHEN 'closed_won' THEN ${table.probability} = 100 AND ${table.actualCloseDate} IS NOT NULL WHEN 'closed_lost' THEN ${table.probability} = 0 AND ${table.actualCloseDate} IS NOT NULL ELSE ${table.actualCloseDate} IS NULL END`,
    ),
    ...buildTenantRlsPolicies('deals', table.organizationId),
  ],
).enableRLS();

/**
 * Which stages a deal went through, when, and who moved it. Entries are only ever added: there
 * are no policies or grants for changing them, and they disappear only together with the deal.
 */
export const dealStageChanges = pgTable(
  'deal_stage_changes',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    dealId: uuid('deal_id').notNull(),
    /** `null`: the deal was created in `toStage`. */
    fromStage: dealStageEnum('from_stage'),
    toStage: dealStageEnum('to_stage').notNull(),
    changedBy: uuid('changed_by'),
    changedAt: timestamp('changed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'deal_stage_changes_org_deal_fk',
      columns: [table.organizationId, table.dealId],
      foreignColumns: [deals.organizationId, deals.id],
    }).onDelete('cascade'),
    // Clears only `changed_by`; see the comment in `deals`.
    foreignKey({
      name: 'deal_stage_changes_org_member_fk',
      columns: [table.organizationId, table.changedBy],
      foreignColumns: [organizationMembers.organizationId, organizationMembers.userId],
    }).onDelete('set null'),
    index('deal_stage_changes_org_deal_idx').on(
      table.organizationId,
      table.dealId,
      table.changedAt,
    ),
    check(
      'deal_stage_changes_different_chk',
      sql`${table.fromStage} IS DISTINCT FROM ${table.toStage}`,
    ),
    ...buildTenantRlsPolicies('deal_stage_changes', table.organizationId).filter(
      (policy) => policy.for === 'select' || policy.for === 'insert',
    ),
  ],
).enableRLS();

export const activities = pgTable(
  'activities',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    customerId: uuid('customer_id').notNull(),
    contactId: uuid('contact_id'),
    dealId: uuid('deal_id'),
    assignedTo: uuid('assigned_to'),
    type: activityTypeEnum('type').notNull(),
    title: varchar('subject', { length: 200 }).notNull(),
    description: text('description'),
    status: activityStatusEnum('status').notNull().default('pending'),
    priority: activityPriorityEnum('priority').notNull().default('medium'),
    dueAt: timestamp('due_date', { withTimezone: true }),
    /** Set exactly while the status is `completed`. */
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'activities_org_customer_fk',
      columns: [table.organizationId, table.customerId],
      foreignColumns: [customers.organizationId, customers.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'activities_org_deal_fk',
      columns: [table.organizationId, table.dealId],
      foreignColumns: [deals.organizationId, deals.id],
    }).onDelete('cascade'),
    // The deal must be one of this customer. When it moves to another customer, this moves along.
    foreignKey({
      name: 'activities_org_customer_deal_fk',
      columns: [table.organizationId, table.customerId, table.dealId],
      foreignColumns: [deals.organizationId, deals.customerId, deals.id],
    })
      .onDelete('cascade')
      .onUpdate('cascade'),
    // Clears only `contact_id`; see the comment in `deals`.
    foreignKey({
      name: 'activities_org_customer_contact_fk',
      columns: [table.organizationId, table.customerId, table.contactId],
      foreignColumns: [contacts.organizationId, contacts.customerId, contacts.id],
    }).onDelete('set null'),
    foreignKey({
      name: 'activities_org_assignee_fk',
      columns: [table.organizationId, table.assignedTo],
      foreignColumns: [organizationMembers.organizationId, organizationMembers.userId],
    }).onDelete('restrict'),
    index('activities_org_customer_idx').on(table.organizationId, table.customerId),
    index('activities_org_deal_idx').on(table.organizationId, table.dealId),
    index('activities_org_assigned_due_idx').on(
      table.organizationId,
      table.assignedTo,
      table.dueAt,
    ),
    index('activities_org_status_due_idx').on(table.organizationId, table.status, table.dueAt),
    index('activities_org_type_idx').on(table.organizationId, table.type),
    check('activities_subject_not_empty_chk', sql`btrim(${table.title}) <> ''`),
    check(
      'activities_completed_consistent_chk',
      sql`(${table.status} = 'completed') = (${table.completedAt} IS NOT NULL)`,
    ),
    ...buildTenantRlsPolicies('activities', table.organizationId),
  ],
).enableRLS();

export const notes = pgTable(
  'notes',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    customerId: uuid('customer_id').notNull(),
    dealId: uuid('deal_id'),
    createdBy: uuid('created_by').notNull(),
    title: varchar('title', { length: 200 }),
    content: text('content').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'notes_org_customer_fk',
      columns: [table.organizationId, table.customerId],
      foreignColumns: [customers.organizationId, customers.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'notes_org_deal_fk',
      columns: [table.organizationId, table.dealId],
      foreignColumns: [deals.organizationId, deals.id],
    }).onDelete('cascade'),
    // As for activities.
    foreignKey({
      name: 'notes_org_customer_deal_fk',
      columns: [table.organizationId, table.customerId, table.dealId],
      foreignColumns: [deals.organizationId, deals.customerId, deals.id],
    })
      .onDelete('cascade')
      .onUpdate('cascade'),
    foreignKey({
      name: 'notes_org_creator_fk',
      columns: [table.organizationId, table.createdBy],
      foreignColumns: [organizationMembers.organizationId, organizationMembers.userId],
    }).onDelete('restrict'),
    index('notes_org_customer_idx').on(table.organizationId, table.customerId),
    index('notes_org_deal_idx').on(table.organizationId, table.dealId),
    index('notes_org_created_by_idx').on(table.organizationId, table.createdBy),
    index('notes_org_created_at_idx').on(table.organizationId, table.createdAt),
    check('notes_title_not_empty_chk', sql`btrim(${table.title}) <> ''`),
    check('notes_content_not_empty_chk', sql`btrim(${table.content}) <> ''`),
    ...buildTenantRlsPolicies('notes', table.organizationId),
  ],
).enableRLS();

export type Customer = typeof customers.$inferSelect;
export type NewCustomer = typeof customers.$inferInsert;
export type Contact = typeof contacts.$inferSelect;
export type NewContact = typeof contacts.$inferInsert;
export type Deal = typeof deals.$inferSelect;
export type NewDeal = typeof deals.$inferInsert;
export type DealStageChange = typeof dealStageChanges.$inferSelect;
export type Activity = typeof activities.$inferSelect;
export type NewActivity = typeof activities.$inferInsert;
export type Note = typeof notes.$inferSelect;
export type NewNote = typeof notes.$inferInsert;
