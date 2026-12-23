import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

const REQUEST_ID_HEADER = 'x-request-id';
/** It ends up in logs and answers, so nothing else is taken over from outside. */
const REQUEST_ID_FORMAT = /^[\w.:-]{1,128}$/;

export function requestIdMiddleware(req: Request, res: Response, next: NextFunction): void {
  const incomingId = req.header(REQUEST_ID_HEADER)?.trim() ?? '';
  const requestId = REQUEST_ID_FORMAT.test(incomingId) ? incomingId : randomUUID();

  req.id = requestId;
  res.setHeader(REQUEST_ID_HEADER, requestId);
  next();
}
