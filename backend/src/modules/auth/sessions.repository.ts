import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import type { AppDatabase } from '../../db/client.js';
import { refreshSessions, users, type RefreshSession } from '../../db/schema/index.js';
import {
  setCurrentUser,
  withRefreshTokenTransaction,
  withUserTransaction,
  type TenantTransaction,
} from '../../db/tenant.js';
import type { SafeUser } from '../users/users.repository.js';
import type { SessionIdentity } from './jwt.js';

export type RevokeReason = NonNullable<RefreshSession['revokeReason']>;

export interface SessionLifetime {
  /** How long one token can be exchanged. */
  tokenTtlSeconds: number;
  /** How long a sign-in lasts in total, however often it is refreshed. */
  sessionMaxSeconds: number;
}

export type RotationResult =
  | { status: 'rotated'; user: SafeUser; sessionId: string; expiresAt: Date }
  /** The token was exchanged moments ago, for example by another tab. */
  | { status: 'conflict' }
  | { status: 'unknown' | 'revoked' | 'expired' }
  /** The whole session has just been revoked. */
  | { status: 'reused' | 'user_inactive'; userId: string; familyId: string };

export interface SessionAccess {
  userStatus: SafeUser['status'];
  /** False once the session was signed out, revoked, or not refreshed in time. */
  isSessionActive: boolean;
}

/**
 * Join condition for the one usable token of a session, if it still has one. Refreshing swaps
 * that token in a single transaction, so a live session matches at every moment.
 */
export const isActiveSessionOfUser = (sessionId: string) =>
  and(
    eq(refreshSessions.userId, users.id),
    eq(refreshSessions.familyId, sessionId),
    isNull(refreshSessions.rotatedAt),
    isNull(refreshSessions.revokedAt),
    gt(refreshSessions.expiresAt, sql`now()`),
  );

const secondsFromNow = (seconds: number) =>
  sql<Date>`now() + make_interval(secs => ${seconds}::double precision)`;

const safeUserColumns = {
  id: users.id,
  name: users.name,
  email: users.email,
  status: users.status,
  createdAt: users.createdAt,
  updatedAt: users.updatedAt,
};

/**
 * Finds the session of a presented token and locks its owner's user row, so that refreshes and
 * logouts of one user run one after another. Without the lock, a revocation could miss a
 * successor token that a concurrent refresh has not committed yet.
 *
 * Must run inside `withRefreshTokenTransaction`, where RLS shows only the presented token.
 */
async function lockSession(tx: TenantTransaction, rotationGraceSeconds: number) {
  const matches = await tx
    .select({ id: refreshSessions.id, userId: refreshSessions.userId })
    .from(refreshSessions)
    .limit(2);
  const [presented] = matches;
  if (!presented) {
    return null;
  }
  if (matches.length > 1) {
    // Only possible if RLS no longer limits this query to the presented token.
    throw new Error('Refresh token lookup matched more than one session');
  }

  await setCurrentUser(tx, presented.userId);
  const [user] = await tx
    .select(safeUserColumns)
    .from(users)
    .where(eq(users.id, presented.userId))
    .for('no key update');

  // Read again: another request may have changed the session while this one waited.
  const [session] = await tx
    .select({
      id: refreshSessions.id,
      familyId: refreshSessions.familyId,
      familyExpiresAt: refreshSessions.familyExpiresAt,
      isRevoked: sql<boolean>`${refreshSessions.revokedAt} IS NOT NULL`,
      isRotated: sql<boolean>`${refreshSessions.rotatedAt} IS NOT NULL`,
      isJustRotated: sql<boolean>`COALESCE(${refreshSessions.rotatedAt} > clock_timestamp() - make_interval(secs => ${rotationGraceSeconds}::double precision), false)`,
      isExpired: sql<boolean>`${refreshSessions.expiresAt} <= clock_timestamp()`,
    })
    .from(refreshSessions)
    .where(eq(refreshSessions.id, presented.id));

  return user && session ? { user, session } : null;
}

async function revokeFamily(
  tx: TenantTransaction,
  userId: string,
  familyId: string,
  reason: RevokeReason,
): Promise<void> {
  await tx
    .update(refreshSessions)
    .set({ revokedAt: sql`clock_timestamp()`, revokeReason: reason })
    .where(
      and(
        eq(refreshSessions.userId, userId),
        eq(refreshSessions.familyId, familyId),
        isNull(refreshSessions.revokedAt),
      ),
    );
}

/**
 * Reads the account status and whether the session is still usable, in a single query.
 * Returns null when the user does not exist.
 */
export async function findSessionAccess(
  identity: SessionIdentity,
  db?: AppDatabase,
): Promise<SessionAccess | null> {
  const { userId, sessionId } = identity;
  return withUserTransaction(
    userId,
    async (tx) => {
      const [row] = await tx
        .select({ userStatus: users.status, activeTokenId: refreshSessions.id })
        .from(users)
        .leftJoin(refreshSessions, isActiveSessionOfUser(sessionId))
        .where(eq(users.id, userId));
      return row
        ? { userStatus: row.userStatus, isSessionActive: row.activeTokenId !== null }
        : null;
    },
    db,
  );
}

/**
 * Starts a session for a user who has just signed in, and removes their expired ones. Returns
 * null when the account is no longer active. The lock makes a concurrent suspension wait, so
 * it always finds this session and revokes it.
 */
export async function createRefreshSession(
  input: SessionIdentity & { tokenHash: string; lifetime: SessionLifetime },
  db?: AppDatabase,
): Promise<{ expiresAt: Date } | null> {
  const { userId, sessionId, tokenHash, lifetime } = input;
  return withUserTransaction(
    userId,
    async (tx) => {
      const [user] = await tx
        .select({ status: users.status })
        .from(users)
        .where(eq(users.id, userId))
        .for('no key update');
      if (user?.status !== 'active') {
        return null;
      }
      await tx
        .delete(refreshSessions)
        .where(
          and(eq(refreshSessions.userId, userId), sql`${refreshSessions.familyExpiresAt} < now()`),
        );
      const [created] = await tx
        .insert(refreshSessions)
        .values({
          familyId: sessionId,
          userId,
          tokenHash,
          expiresAt: secondsFromNow(Math.min(lifetime.tokenTtlSeconds, lifetime.sessionMaxSeconds)),
          familyExpiresAt: secondsFromNow(lifetime.sessionMaxSeconds),
        })
        .returning({ expiresAt: refreshSessions.expiresAt });
      if (!created) {
        throw new Error('Session creation returned no row');
      }
      return created;
    },
    db,
  );
}

/**
 * Exchanges a token for its successor in one transaction: either the old token is used up and
 * the new one stored, or nothing changes.
 *
 * Refusals are returned rather than thrown, because throwing would roll back the revocation
 * that a reused token triggers.
 */
export async function rotateRefreshSession(
  input: {
    tokenHash: string;
    nextTokenHash: string;
    tokenTtlSeconds: number;
    rotationGraceSeconds: number;
  },
  db?: AppDatabase,
): Promise<RotationResult> {
  return withRefreshTokenTransaction(
    input.tokenHash,
    async (tx): Promise<RotationResult> => {
      const locked = await lockSession(tx, input.rotationGraceSeconds);
      if (!locked) {
        return { status: 'unknown' };
      }
      const { user, session } = locked;
      const revoke = async (
        status: 'reused' | 'user_inactive',
        reason: RevokeReason,
      ): Promise<RotationResult> => {
        await revokeFamily(tx, user.id, session.familyId, reason);
        return { status, userId: user.id, familyId: session.familyId };
      };

      if (session.isRevoked) {
        return { status: 'revoked' };
      }
      if (session.isJustRotated) {
        return { status: 'conflict' };
      }
      if (session.isRotated) {
        return revoke('reused', 'token_reuse');
      }
      if (session.isExpired) {
        return { status: 'expired' };
      }
      if (user.status !== 'active') {
        return revoke('user_inactive', 'user_inactive');
      }

      const rotated = await tx
        .update(refreshSessions)
        .set({ rotatedAt: sql`clock_timestamp()` })
        .where(and(eq(refreshSessions.id, session.id), isNull(refreshSessions.rotatedAt)));
      if (rotated.rowCount !== 1) {
        throw new Error('Refresh session changed while it was locked');
      }
      const [next] = await tx
        .insert(refreshSessions)
        .values({
          familyId: session.familyId,
          userId: user.id,
          tokenHash: input.nextTokenHash,
          expiresAt: sql`LEAST(${secondsFromNow(input.tokenTtlSeconds)}, ${session.familyExpiresAt.toISOString()}::timestamptz)`,
          familyExpiresAt: session.familyExpiresAt,
        })
        .returning({ expiresAt: refreshSessions.expiresAt });
      if (!next) {
        throw new Error('Session rotation returned no row');
      }
      return {
        status: 'rotated',
        user,
        sessionId: session.familyId,
        expiresAt: next.expiresAt,
      };
    },
    db,
  );
}

/** Revokes the session that a token belongs to, even if that token was already exchanged. */
export async function revokeRefreshSession(
  input: { tokenHash: string; reason: RevokeReason },
  db?: AppDatabase,
): Promise<void> {
  await withRefreshTokenTransaction(
    input.tokenHash,
    async (tx) => {
      const locked = await lockSession(tx, 0);
      if (locked) {
        await revokeFamily(tx, locked.user.id, locked.session.familyId, input.reason);
      }
    },
    db,
  );
}
