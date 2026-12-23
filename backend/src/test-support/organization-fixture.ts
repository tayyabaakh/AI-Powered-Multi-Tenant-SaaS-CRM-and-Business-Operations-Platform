import assert from 'node:assert/strict';
import type { LocalDatabase } from '../local-db/local-database.js';
import type { OrganizationRole } from '../modules/rbac/permissions.js';
import type { TestServer } from './http-server.js';

export interface Person {
  id: string;
  identityToken: string;
  /** For the organization of this person. */
  token: string;
}
export type PersonName = OrganizationRole | 'secondMember' | 'outsider';

const PASSWORD = 'Local-password-1';

/**
 * Registers one person per role, and a second member, in one organization, through the API.
 * `outsider` owns another organization.
 */
export async function createOrganizationFixture(api: TestServer, local: LocalDatabase) {
  const people = {} as Record<PersonName, Person>;
  const colleagues = ['admin', 'manager', 'member', 'viewer', 'secondMember'] as const;
  for (const name of ['owner', 'outsider', ...colleagues] as const) {
    const response = await api.request('/api/v1/auth/register', {
      method: 'POST',
      body: { name, email: `${name}@example.test`, password: PASSWORD },
    });
    assert.equal(response.status, 201, response.text);
    const { user, accessToken } = response.body;
    people[name] = { id: user.id, identityToken: accessToken, token: '' };
  }
  const createOrganization = async (who: 'owner' | 'outsider', slug: string) => {
    const response = await api.request('/api/v1/organizations', {
      method: 'POST',
      token: people[who].identityToken,
      body: { name: slug, slug },
    });
    assert.equal(response.status, 201, response.text);
    people[who].token = response.body.orgAccessToken;
    return response.body.organization.id as string;
  };
  const orgId = await createOrganization('owner', 'first');
  const otherOrgId = await createOrganization('outsider', 'second');
  for (const name of colleagues) {
    await local.runAs('postgres', (db) =>
      db.query(
        'INSERT INTO organization_members (organization_id, user_id, role) VALUES ($1, $2, $3)',
        [orgId, people[name].id, name === 'secondMember' ? 'member' : name],
      ),
    );
    const response = await api.request('/api/v1/organizations/select', {
      method: 'POST',
      token: people[name].identityToken,
      body: { organizationId: orgId },
    });
    assert.equal(response.status, 200, response.text);
    people[name].token = response.body.orgAccessToken;
  }
  return { people, orgId, otherOrgId };
}
