import { ApiError } from './auth-client';

const MESSAGES: Record<string, string> = {
  SESSION_CHANGED:
    'Someone else signed in to NexaCRM in this browser, so nothing was sent. Check the account shown here, then try again.',
  ORGANIZATION_CHANGED: 'You switched organizations, so nothing was sent. Try again from here.',
  RATE_LIMIT_EXCEEDED: 'Too many attempts. Wait 15 minutes, then try again.',
  INTERNAL_SERVER_ERROR: 'NexaCRM could not complete this. Try again in a moment.',
  UNEXPECTED_RESPONSE: 'NexaCRM could not complete this. Try again in a moment.',
};

/** Text for the user. Never shows the wording of unknown errors, which is meant for developers. */
export function describeError(error: unknown): string {
  if (error instanceof ApiError) {
    return MESSAGES[error.code] ?? error.message;
  }
  // `fetch` rejects with a TypeError when no answer arrived at all.
  if (error instanceof TypeError) {
    return 'NexaCRM could not be reached. Check your connection, then try again.';
  }
  return 'Something went wrong. Reload the page and try again.';
}

export const hasErrorCode = (error: unknown, code: string): boolean =>
  error instanceof ApiError && error.code === code;

/** Field messages from the API's validation, in the shape `{ field: first message }`. */
export function getFieldErrors(error: unknown): Record<string, string> {
  if (!hasErrorCode(error, 'VALIDATION_ERROR')) return {};
  const details = (error as ApiError).details as
    { fieldErrors?: Record<string, string[] | undefined> } | undefined;
  return Object.fromEntries(
    Object.entries(details?.fieldErrors ?? {}).flatMap(([field, messages]) =>
      messages?.[0] ? [[field, messages[0]]] : [],
    ),
  );
}
