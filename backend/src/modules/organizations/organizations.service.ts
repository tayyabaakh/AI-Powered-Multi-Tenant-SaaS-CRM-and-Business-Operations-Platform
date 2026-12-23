import crypto from 'node:crypto';
import { AppError } from '../../common/app-error.js';
import type { AppDatabase } from '../../db/client.js';
import { isUniqueViolation } from '../../db/errors.js';
import { signOrgAccessToken, type JwtConfig, type SessionIdentity } from '../auth/jwt.js';
import { getPermissionScope, type OrganizationRole } from '../rbac/permissions.js';
import {
  createOrganizationWithOwner,
  findMembershipInOrganization,
  listOrganizationMembers,
  listUserOrganizations,
  updateOrganizationInTenant,
  type OrganizationMemberListItem,
  type OrganizationMembershipRecord,
  type OrganizationRecord,
  type UserOrganizationSummary,
} from './organizations.repository.js';
import type {
  CreateOrganizationInput,
  SelectOrganizationInput,
  UpdateOrganizationInput,
} from './organizations.schema.js';

export interface OrganizationServiceDeps {
  db?: AppDatabase;
  jwtConfig?: JwtConfig;
  createOrgFn?: typeof createOrganizationWithOwner;
  listUserOrgsFn?: typeof listUserOrganizations;
  findMembershipFn?: typeof findMembershipInOrganization;
  updateOrgFn?: typeof updateOrganizationInTenant;
  listMembersFn?: typeof listOrganizationMembers;
}

export interface OrganizationOnboardingResult {
  organization: OrganizationRecord;
  membership: OrganizationMembershipRecord;
  orgAccessToken: string;
  expiresIn: number;
}

export interface OrganizationSelectionResult {
  organization: OrganizationRecord;
  membership: OrganizationMembershipRecord;
  orgAccessToken: string;
  expiresIn: number;
}

/**
 * Atomically creates a new organization and assigns the creator as `owner`.
 * Never trusts client-provided organization IDs or roles.
 */
export async function onboardOrganization(
  identity: SessionIdentity,
  input: CreateOrganizationInput,
  deps: OrganizationServiceDeps = {},
): Promise<OrganizationOnboardingResult> {
  const organizationId = crypto.randomUUID();
  const createOrgImpl = deps.createOrgFn ?? createOrganizationWithOwner;

  let created: { organization: OrganizationRecord; membership: OrganizationMembershipRecord };
  try {
    created = await createOrgImpl(
      {
        organizationId,
        name: input.name,
        slug: input.slug,
        ownerUserId: identity.userId,
      },
      deps.db,
    );
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw new AppError(
        409,
        'ORG_SLUG_ALREADY_EXISTS',
        'An organization with this slug already exists.',
      );
    }
    throw err;
  }

  const { token, expiresIn } = await signOrgAccessToken(
    { ...identity, organizationId: created.organization.id },
    deps.jwtConfig,
  );

  return {
    organization: created.organization,
    membership: created.membership,
    orgAccessToken: token,
    expiresIn,
  };
}

/**
 * Lists all organizations the authenticated user belongs to.
 */
export async function getMyOrganizations(
  userId: string,
  deps: OrganizationServiceDeps = {},
): Promise<UserOrganizationSummary[]> {
  const listUserOrgsImpl = deps.listUserOrgsFn ?? listUserOrganizations;
  return listUserOrgsImpl(userId, deps.db);
}

/**
 * Verifies the authenticated user belongs to the requested organization in PostgreSQL,
 * resolves the authoritative membership/role from the DB, and issues a fresh short-lived
 * organization-scoped JWT (switching organizations never retains previous tenant context).
 */
export async function selectOrganization(
  identity: SessionIdentity,
  input: SelectOrganizationInput,
  deps: OrganizationServiceDeps = {},
): Promise<OrganizationSelectionResult> {
  const findMembershipImpl = deps.findMembershipFn ?? findMembershipInOrganization;
  const resolved = await findMembershipImpl(input.organizationId, identity.userId, deps.db);

  if (!resolved || resolved.organization.status !== 'active') {
    throw new AppError(
      403,
      'ORG_ACCESS_DENIED',
      'You do not have active membership in this organization.',
    );
  }

  const { token, expiresIn } = await signOrgAccessToken(
    { ...identity, organizationId: resolved.organization.id },
    deps.jwtConfig,
  );

  return {
    organization: resolved.organization,
    membership: resolved.membership,
    orgAccessToken: token,
    expiresIn,
  };
}

/**
 * Returns the currently selected organization and verified live role.
 */
export async function getCurrentOrganization(
  userId: string,
  organizationId: string,
  deps: OrganizationServiceDeps = {},
): Promise<{ organization: OrganizationRecord; membership: OrganizationMembershipRecord }> {
  const findMembershipImpl = deps.findMembershipFn ?? findMembershipInOrganization;
  const resolved = await findMembershipImpl(organizationId, userId, deps.db);

  if (!resolved) {
    throw new AppError(404, 'ORGANIZATION_NOT_FOUND', 'Organization not found.');
  }

  return resolved;
}

/**
 * Updates the active organization while enforcing `admin`'s limited update scope:
 * only `owner` may modify `status`. The subscription plan is not publicly updatable.
 */
export async function updateCurrentOrganization(
  organizationId: string,
  actorRole: OrganizationRole,
  input: UpdateOrganizationInput,
  deps: OrganizationServiceDeps = {},
): Promise<OrganizationRecord> {
  const scope = getPermissionScope(actorRole, 'org:update');
  if (scope === 'none') {
    throw new AppError(403, 'FORBIDDEN', 'You do not have permission to update this organization.');
  }

  if (scope === 'limited' && input.status !== undefined) {
    throw new AppError(
      403,
      'FORBIDDEN',
      'Only an organization owner may change organization status.',
    );
  }

  const updateOrgImpl = deps.updateOrgFn ?? updateOrganizationInTenant;
  try {
    const updated = await updateOrgImpl(organizationId, input, deps.db);
    if (!updated) {
      throw new AppError(404, 'ORGANIZATION_NOT_FOUND', 'Organization not found.');
    }

    return updated;
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw new AppError(
        409,
        'ORG_SLUG_ALREADY_EXISTS',
        'An organization with this slug already exists.',
      );
    }
    throw err;
  }
}

export async function getCurrentOrganizationMembers(
  organizationId: string,
  deps: OrganizationServiceDeps = {},
): Promise<OrganizationMemberListItem[]> {
  const listMembersImpl = deps.listMembersFn ?? listOrganizationMembers;
  return listMembersImpl(organizationId, deps.db);
}
