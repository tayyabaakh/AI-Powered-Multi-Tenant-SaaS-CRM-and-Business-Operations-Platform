import { z } from 'zod';
import { inOrganization, parseResponse, unexpectedResponse } from '../../lib/api';
import type { AuthClient } from '../../lib/auth-client';

const role = z.enum(['owner', 'admin', 'manager', 'member', 'viewer']);
const status = z.enum(['active', 'suspended', 'archived']);
const subscriptionPlan = z.enum(['free', 'starter', 'growth', 'enterprise']);

const summarySchema = z.object({
  organizationId: z.string(),
  name: z.string(),
  slug: z.string(),
  subscriptionPlan,
  status,
  role,
  joinedAt: z.string(),
});
const accessSchema = z.object({
  organization: z.object({
    id: z.string(),
    name: z.string(),
    slug: z.string(),
    subscriptionPlan,
    status,
    createdAt: z.string(),
  }),
  membership: z.object({ organizationId: z.string(), userId: z.string(), role }),
});
const memberSchema = z.object({
  id: z.string(),
  organizationId: z.string(),
  userId: z.string(),
  role,
  joinedAt: z.string(),
});

export type OrganizationRole = z.infer<typeof role>;
export type OrganizationSummary = z.infer<typeof summarySchema>;
export type OrganizationAccess = z.infer<typeof accessSchema>;
export type OrganizationMember = z.infer<typeof memberSchema>;

/** The page may only show an organization that the server confirmed to be the requested one. */
function parseAccess(response: unknown, organizationId: string): OrganizationAccess {
  const access = parseResponse(accessSchema, response);
  if (
    access.organization.id !== organizationId ||
    access.membership.organizationId !== organizationId
  ) {
    throw unexpectedResponse('The server sent another organization.');
  }
  return access;
}

export async function listOrganizations(client: AuthClient): Promise<OrganizationSummary[]> {
  const schema = z.object({ organizations: z.array(summarySchema) });
  const { organizations } = parseResponse(schema, await client.request('/organizations'));
  // The API does not promise an order.
  return organizations.sort((a, b) => a.name.localeCompare(b.name));
}

export async function createOrganization(
  client: AuthClient,
  body: { name: string; slug: string },
): Promise<OrganizationAccess> {
  return parseResponse(
    accessSchema,
    await client.request('/organizations', { method: 'POST', body }),
  );
}

/** Makes an organization the active one, if the server confirms the membership. */
export async function openOrganization(
  client: AuthClient,
  organizationId: string,
): Promise<OrganizationAccess> {
  return parseAccess(await client.selectOrganization(organizationId), organizationId);
}

export async function getOrganization(
  client: AuthClient,
  organizationId: string,
): Promise<OrganizationAccess> {
  const response = await client.request('/organizations/current', inOrganization(organizationId));
  return parseAccess(response, organizationId);
}

export async function listMembers(
  client: AuthClient,
  organizationId: string,
): Promise<OrganizationMember[]> {
  const schema = z.object({ members: z.array(memberSchema) });
  const response = await client.request(
    '/organizations/current/members',
    inOrganization(organizationId),
  );
  return parseResponse(schema, response).members;
}
