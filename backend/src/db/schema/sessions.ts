import { sql } from 'drizzle-orm';
import {
  check,
  index,
  pgPolicy,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { sessionRevokeReasonEnum } from './enums.js';
import { currentUserIdSql, nexacrmAppRole } from './rls.js';
import { users } from './users.js';

/**
 * One row per issued refresh token. Signing in starts a family, and every refresh marks the
 * presented token as rotated and adds its successor to the same family.
 *
 * Only a SHA-256 hash of the token is stored, and `nexacrm_app` has no privilege to read it.
 * Sessions belong to a user, not to an organization: organization access is checked separately
 * against `organization_members` on every request.
 */
export const refreshSessions = pgTable(
  'refresh_sessions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    familyId: uuid('family_id').notNull(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: varchar('token_hash', { length: 64 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /** Last moment this token can be exchanged. */
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    /** Fixed at sign-in and copied to each successor, so refreshing cannot extend it. */
    familyExpiresAt: timestamp('family_expires_at', { withTimezone: true }).notNull(),
    rotatedAt: timestamp('rotated_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    revokeReason: sessionRevokeReasonEnum('revoke_reason'),
  },
  (table) => [
    uniqueIndex('refresh_sessions_token_hash_uq').on(table.tokenHash),
    // A family can never hold two usable tokens, even if the locking in the API were wrong.
    uniqueIndex('refresh_sessions_family_active_uq')
      .on(table.familyId)
      .where(sql`${table.rotatedAt} IS NULL AND ${table.revokedAt} IS NULL`),
    index('refresh_sessions_user_family_idx').on(table.userId, table.familyId),
    check('refresh_sessions_token_hash_chk', sql`${table.tokenHash} ~ '^[0-9a-f]{64}$'`),
    check(
      'refresh_sessions_expiry_chk',
      sql`${table.expiresAt} > ${table.createdAt} AND ${table.expiresAt} <= ${table.familyExpiresAt}`,
    ),
    check(
      'refresh_sessions_revoke_reason_chk',
      sql`(${table.revokedAt} IS NULL) = (${table.revokeReason} IS NULL)`,
    ),
    pgPolicy('refresh_sessions_select_own_policy', {
      for: 'select',
      to: nexacrmAppRole,
      using: sql`${table.userId} = ${currentUserIdSql}`,
    }),
    // Before the user is known, only the row whose exact token hash was presented is visible.
    pgPolicy('refresh_sessions_select_by_token_policy', {
      for: 'select',
      to: nexacrmAppRole,
      using: sql`${table.tokenHash} = NULLIF(current_setting('app.refresh_token_hash', true), '')`,
    }),
    pgPolicy('refresh_sessions_insert_policy', {
      for: 'insert',
      to: nexacrmAppRole,
      withCheck: sql`${table.userId} = ${currentUserIdSql} AND ${table.rotatedAt} IS NULL AND ${table.revokedAt} IS NULL`,
    }),
    // Revoked rows cannot be changed, and an update can never make a token usable again.
    pgPolicy('refresh_sessions_update_policy', {
      for: 'update',
      to: nexacrmAppRole,
      using: sql`${table.userId} = ${currentUserIdSql} AND ${table.revokedAt} IS NULL`,
      withCheck: sql`${table.userId} = ${currentUserIdSql} AND (${table.rotatedAt} IS NOT NULL OR ${table.revokedAt} IS NOT NULL)`,
    }),
    // Cleanup only: rows of a live session are needed to detect reuse.
    pgPolicy('refresh_sessions_delete_expired_policy', {
      for: 'delete',
      to: nexacrmAppRole,
      using: sql`${table.userId} = ${currentUserIdSql} AND ${table.familyExpiresAt} < now()`,
    }),
  ],
).enableRLS();

export type RefreshSession = typeof refreshSessions.$inferSelect;
export type NewRefreshSession = typeof refreshSessions.$inferInsert;
