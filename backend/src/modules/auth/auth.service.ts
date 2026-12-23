import crypto from 'node:crypto';
import { AppError } from '../../common/app-error.js';
import type { AppDatabase } from '../../db/client.js';
import { isUniqueViolation } from '../../db/errors.js';
import {
  createUser,
  lookupUserForAuthByEmail,
  type AuthLookupUser,
  type SafeUser,
} from '../users/users.repository.js';
import type { LoginInput, RegisterInput } from './auth.schema.js';
import { signAccessToken, type JwtConfig } from './jwt.js';
import { hashPassword, verifyDummyPassword, verifyPassword } from './password.js';

export interface AuthResult {
  user: SafeUser | Pick<AuthLookupUser, 'id' | 'name' | 'email' | 'status'>;
  accessToken: string;
  expiresIn: number;
}

/** `sessionId` is for the server only: it names the session that is about to be started. */
export interface SignInResult extends AuthResult {
  sessionId: string;
}

export interface AuthServiceDeps {
  db?: AppDatabase;
  jwtConfig?: JwtConfig;
  createUserFn?: typeof createUser;
  lookupUserFn?: typeof lookupUserForAuthByEmail;
}

/**
 * Registers a new user with a normalized email and Argon2id password hash.
 * Generates the user UUID server-side and returns only safe user fields.
 */
export async function registerUser(
  input: RegisterInput,
  deps: AuthServiceDeps = {},
): Promise<SignInResult> {
  const userId = crypto.randomUUID();
  const passwordHash = await hashPassword(input.password);
  const createUserImpl = deps.createUserFn ?? createUser;

  let user: SafeUser;
  try {
    user = await createUserImpl(
      {
        id: userId,
        name: input.name,
        email: input.email,
        passwordHash,
      },
      deps.db,
    );
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw new AppError(409, 'EMAIL_ALREADY_EXISTS', 'An account with this email already exists.');
    }
    throw err;
  }

  const sessionId = crypto.randomUUID();
  const { token, expiresIn } = await signAccessToken(
    { userId: user.id, sessionId },
    deps.jwtConfig,
  );
  return {
    user,
    accessToken: token,
    expiresIn,
    sessionId,
  };
}

/**
 * Authenticates a user by normalized email and password.
 * Always returns generic `INVALID_CREDENTIALS` errors to prevent account enumeration.
 */
export async function loginUser(
  input: LoginInput,
  deps: AuthServiceDeps = {},
): Promise<SignInResult> {
  const lookupUserImpl = deps.lookupUserFn ?? lookupUserForAuthByEmail;
  const user = await lookupUserImpl(input.email, deps.db);

  if (!user) {
    await verifyDummyPassword(input.password);
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
  }

  const passwordMatches = await verifyPassword(user.passwordHash, input.password);
  if (!passwordMatches || user.status !== 'active') {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
  }

  const sessionId = crypto.randomUUID();
  const { token, expiresIn } = await signAccessToken(
    { userId: user.id, sessionId },
    deps.jwtConfig,
  );

  return {
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      status: user.status,
    },
    accessToken: token,
    expiresIn,
    sessionId,
  };
}
