import { sql } from 'drizzle-orm';
import {
  check,
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { userStatusEnum } from './enums.js';

/**
 * Global identity table.
 *
 * Users may belong to multiple organizations via `organization_members`, so `users`
 * intentionally has no `organization_id` column. Authentication workflows (Phase 2C)
 * will add session/refresh token tables and further harden user lookups.
 */
export const users = pgTable(
  'users',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: varchar('name', { length: 160 }).notNull(),
    email: varchar('email', { length: 255 }).notNull(),
    passwordHash: text('password_hash').notNull(),
    status: userStatusEnum('status').notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('users_email_lower_uq').on(sql`lower(${table.email})`),
    index('users_status_idx').on(table.status),
    check('users_name_not_empty_chk', sql`btrim(${table.name}) <> ''`),
    check('users_email_not_empty_chk', sql`btrim(${table.email}) <> ''`),
    check('users_email_trimmed_chk', sql`${table.email} = btrim(${table.email})`),
    check('users_password_hash_not_empty_chk', sql`btrim(${table.passwordHash}) <> ''`),
  ],
);

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
