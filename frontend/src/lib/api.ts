import type { z } from 'zod';
import { ApiError } from './auth-client';

export const unexpectedResponse = (message: string): ApiError =>
  new ApiError(502, 'UNEXPECTED_RESPONSE', message);

/** Checks the shape of an answer, so that the app never works with something else. */
export function parseResponse<T>(schema: z.ZodType<T>, response: unknown): T {
  const result = schema.safeParse(response);
  if (!result.success) {
    throw unexpectedResponse('The server sent an unexpected response.');
  }
  return result.data;
}

/** For requests of a page that shows this organization. Not sent if another one is active. */
export const inOrganization = (organizationId: string) =>
  ({ scope: 'organization', organizationId }) as const;

/** Every record on a page must belong to the organization that the page shows. */
export function assertOwn(
  organizationId: string,
  records: Array<{ organizationId: string }>,
): void {
  if (records.some((record) => record.organizationId !== organizationId)) {
    throw unexpectedResponse('The server sent records of another organization.');
  }
}

/** The query of a request. Blank values are left out: they mean "no limit". */
export function toParams(values: object): URLSearchParams {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(values)) {
    if (value !== '') params.set(name, String(value));
  }
  return params;
}
