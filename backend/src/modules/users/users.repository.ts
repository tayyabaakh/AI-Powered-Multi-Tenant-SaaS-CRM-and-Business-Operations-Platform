import { eq, sql } from 'drizzle-orm';
import type { AppDatabase } from '../../db/client.js';
import { users } from '../../db/schema/index.js';
import { withUserTransaction, type TenantTransaction } from '../../db/tenant.js';

export interface SafeUser {
  id: string;
  name: string;
  email: string;
  status: 'active' | 'invited' | 'suspended' | 'deactivated';
  createdAt: Date;
  updatedAt: Date;
}

export interface AuthLookupUser {
  id: string;
  name: string;
  email: string;
  passwordHash: string;
  status: 'active' | 'invited' | 'suspended' | 'deactivated';
}

const safeUserColumns = {
  id: users.id,
  name: users.name,
  email: users.email,
  status: users.status,
  createdAt: users.createdAt,
  updatedAt: users.updatedAt,
};

/**
 * Looks up a user for login authentication using the narrowly scoped
 * SECURITY DEFINER function `public.auth_lookup_user_by_email()`.
 * Must NEVER be called for general user listings or profile reads.
 */
export async function lookupUserForAuthByEmail(
  normalizedEmail: string,
  db?: AppDatabase,
): Promise<AuthLookupUser | null> {
  const targetDb = db ?? (await import('../../db/client.js')).getDb();
  const result = await targetDb.execute<{
    id: string;
    name: string;
    email: string;
    password_hash: string;
    status: AuthLookupUser['status'];
  }>(
    sql`SELECT id, name, email, password_hash, status FROM public.auth_lookup_user_by_email(${normalizedEmail})`,
  );

  const row = result.rows[0];
  if (!row) {
    return null;
  }

  return {
    id: row.id,
    name: row.name,
    email: row.email,
    passwordHash: row.password_hash,
    status: row.status,
  };
}

/**
 * Creates a user row inside a transaction with `app.current_user_id` set to the
 * server-generated UUID, satisfying `users_insert_self_policy`.
 */
export async function createUser(
  input: { id: string; name: string; email: string; passwordHash: string },
  db?: AppDatabase,
): Promise<SafeUser> {
  return withUserTransaction(
    input.id,
    async (tx: TenantTransaction) => {
      const [created] = await tx
        .insert(users)
        .values({
          id: input.id,
          name: input.name,
          email: input.email,
          passwordHash: input.passwordHash,
        })
        .returning(safeUserColumns);

      if (!created) {
        throw new Error('User creation returned no row');
      }

      return created;
    },
    db,
  );
}

/**
 * Fetches the authenticated user's own profile inside a user-scoped RLS transaction.
 * Explicitly selects safe columns only (never `password_hash`).
 */
export async function findOwnUserById(userId: string, db?: AppDatabase): Promise<SafeUser | null> {
  return withUserTransaction(
    userId,
    async (tx: TenantTransaction) => {
      const [user] = await tx.select(safeUserColumns).from(users).where(eq(users.id, userId));
      return user ?? null;
    },
    db,
  );
}

/**
 * Updates only the authenticated user's own allowed profile fields inside a
 * user-scoped RLS transaction. Never returns `password_hash`.
 */
export async function updateOwnUserProfile(
  userId: string,
  input: { name?: string; email?: string },
  db?: AppDatabase,
): Promise<SafeUser | null> {
  return withUserTransaction(
    userId,
    async (tx: TenantTransaction) => {
      const updates: Partial<typeof users.$inferInsert> = {};
      if (input.name !== undefined) {
        updates.name = input.name;
      }
      if (input.email !== undefined) {
        updates.email = input.email;
      }

      const [updated] = await tx
        .update(users)
        .set(updates)
        .where(eq(users.id, userId))
        .returning(safeUserColumns);

      return updated ?? null;
    },
    db,
  );
}
