import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { AppError } from '../common/app-error.js';
import { logger } from '../config/logger.js';
import { toLogSafeError } from '../db/errors.js';

interface ErrorResponseBody {
  error: {
    code: string;
    message: string;
    details?: unknown;
    requestId?: string;
  };
}

const CLIENT_ERRORS: Record<number, { code: string; message: string }> = {
  413: { code: 'PAYLOAD_TOO_LARGE', message: 'Request body is too large.' },
  415: { code: 'UNSUPPORTED_MEDIA_TYPE', message: 'Request body encoding is not supported.' },
};

/**
 * Translates 4xx errors raised by Express itself (body parsing, URL decoding) into AppErrors
 * with fixed messages, because the originals can echo parts of the request.
 */
function fromExpressError(err: unknown): AppError | null {
  if (!(err instanceof Error)) {
    return null;
  }

  const { status, type } = err as { status?: unknown; type?: unknown };
  if (typeof status !== 'number' || status < 400 || status > 499) {
    return null;
  }
  if (type === 'entity.parse.failed') {
    return new AppError(400, 'INVALID_JSON', 'Request body is not valid JSON.');
  }

  const known = CLIENT_ERRORS[status];
  return new AppError(
    status,
    known?.code ?? 'BAD_REQUEST',
    known?.message ?? 'The request could not be processed.',
  );
}

export function errorHandlerMiddleware(
  error: unknown,
  req: Request,
  res: Response,
  _next: NextFunction,
): void {
  const requestId = req.id ? String(req.id) : undefined;
  const err = error instanceof AppError ? error : (fromExpressError(error) ?? error);

  res.locals['errorCode'] =
    err instanceof AppError
      ? err.code
      : err instanceof ZodError
        ? 'VALIDATION_ERROR'
        : 'INTERNAL_SERVER_ERROR';

  if (err instanceof ZodError) {
    const body: ErrorResponseBody = {
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Request validation failed.',
        details: err.flatten().fieldErrors,
        requestId,
      },
    };
    res.status(400).json(body);
    return;
  }

  if (err instanceof AppError) {
    if (!err.isOperational) {
      logger.error({ err: toLogSafeError(err), requestId }, 'Non-operational application error');
    }

    const body: ErrorResponseBody = {
      error: {
        code: err.code,
        message: err.message,
        ...(err.details !== undefined ? { details: err.details } : {}),
        requestId,
      },
    };
    res.status(err.statusCode).json(body);
    return;
  }

  logger.error({ err: toLogSafeError(err), requestId }, 'Unhandled error');

  // Identical in every environment: the details are in the log under the same request ID.
  const body: ErrorResponseBody = {
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected error occurred.',
      requestId,
    },
  };

  res.status(500).json(body);
}
