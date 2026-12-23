import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../../common/app-error.js';
import type { LoginInput, RegisterInput } from './auth.schema.js';
import { loginUser, registerUser, type SignInResult } from './auth.service.js';
import { clearRefreshCookie, readRefreshCookie, setRefreshCookie } from './refresh-cookie.js';
import { endSession, refreshSession, startSession } from './sessions.service.js';

async function sendWithNewSession(
  res: Response,
  status: number,
  signIn: SignInResult,
  previousToken: string | null,
): Promise<void> {
  const { sessionId, ...result } = signIn;
  const refresh = await startSession({ userId: result.user.id, sessionId }, previousToken);
  setRefreshCookie(res, refresh.token, refresh.expiresAt);
  res.status(status).json(result);
}

export async function registerController(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    // Read first: an ambiguous cookie must not leave a new account without a session.
    const previousToken = readRefreshCookie(req);
    const signIn = await registerUser(req.body as RegisterInput);
    await sendWithNewSession(res, 201, signIn, previousToken);
  } catch (err) {
    next(err);
  }
}

export async function loginController(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const previousToken = readRefreshCookie(req);
    const signIn = await loginUser(req.body as LoginInput);
    await sendWithNewSession(res, 200, signIn, previousToken);
  } catch (err) {
    next(err);
  }
}

export async function refreshController(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { result, refresh } = await refreshSession(readRefreshCookie(req));
    setRefreshCookie(res, refresh.token, refresh.expiresAt);
    res.status(200).json(result);
  } catch (err) {
    // Only when the session has ended: after a conflict or an outage the cookie is still good.
    if (err instanceof AppError && err.statusCode === 401) {
      clearRefreshCookie(res);
    }
    next(err);
  }
}

export async function logoutController(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    await endSession(readRefreshCookie(req));
    clearRefreshCookie(res);
    res.status(204).end();
  } catch (err) {
    next(err);
  }
}
