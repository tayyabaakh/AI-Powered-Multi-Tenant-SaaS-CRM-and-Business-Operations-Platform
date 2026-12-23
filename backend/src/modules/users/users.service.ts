import { AppError } from '../../common/app-error.js';
import type { AppDatabase } from '../../db/client.js';
import { isUniqueViolation } from '../../db/errors.js';
import { verifyPassword } from '../auth/password.js';
import {
  findOwnUserById,
  lookupUserForAuthByEmail,
  updateOwnUserProfile,
  type SafeUser,
} from './users.repository.js';
import type { UpdateProfileInput } from './users.schema.js';

export async function getOwnProfile(userId: string, db?: AppDatabase): Promise<SafeUser> {
  const user = await findOwnUserById(userId, db);
  if (!user) {
    throw new AppError(404, 'USER_NOT_FOUND', 'User profile not found.');
  }

  return user;
}

/**
 * Confirms the caller knows the account password, so a stolen access token alone cannot
 * take over the account by changing its login email.
 */
async function assertCurrentPassword(
  userId: string,
  currentPassword: string | undefined,
  db?: AppDatabase,
): Promise<void> {
  const { email } = await getOwnProfile(userId, db);
  const credentials = await lookupUserForAuthByEmail(email, db);

  if (
    !currentPassword ||
    credentials?.id !== userId ||
    !(await verifyPassword(credentials.passwordHash, currentPassword))
  ) {
    throw new AppError(403, 'INVALID_CURRENT_PASSWORD', 'Current password is incorrect.');
  }
}

export async function updateOwnProfile(
  userId: string,
  input: UpdateProfileInput,
  db?: AppDatabase,
): Promise<SafeUser> {
  const { currentPassword, ...changes } = input;
  if (changes.email !== undefined) {
    await assertCurrentPassword(userId, currentPassword, db);
  }

  try {
    const updated = await updateOwnUserProfile(userId, changes, db);
    if (!updated) {
      throw new AppError(404, 'USER_NOT_FOUND', 'User profile not found.');
    }

    return updated;
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw new AppError(409, 'EMAIL_ALREADY_EXISTS', 'An account with this email already exists.');
    }
    throw err;
  }
}
