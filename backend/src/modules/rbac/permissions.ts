export const ORGANIZATION_ROLES = ['owner', 'admin', 'manager', 'member', 'viewer'] as const;

export type OrganizationRole = (typeof ORGANIZATION_ROLES)[number];

export type PermissionScope = 'all' | 'limited' | 'assigned' | 'none';

export const PERMISSIONS = [
  'org:read',
  'org:update',
  'org:manage_billing',
  'org:delete',
  'members:read',
  'members:manage',
  'customers:read',
  'customers:create',
  'customers:update',
  'customers:delete',
  'contacts:read',
  'contacts:create',
  'contacts:update',
  'contacts:delete',
  'deals:read',
  'deals:manage',
  'deals:reopen',
  'deals:delete',
  'activities:read',
  'activities:manage',
  'notes:read',
  'notes:manage',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

/**
 * Centralized RBAC permission matrix for NexaCRM.
 *
 * Scopes:
 * - `all`: unrestricted within the active organization
 * - `limited`: allowed with business guardrails (e.g., admin cannot change billing/status;
 *              manager may delete only non-protected/eligible records)
 * - `assigned`: allowed only on records assigned to the acting user
 * - `none`: denied
 *
 * A contact counts as assigned to whoever its customer is assigned to, and a note to its author.
 * Managers may delete and reopen deals only while these are not won.
 */
export const ROLE_PERMISSION_MATRIX: Record<
  OrganizationRole,
  Record<Permission, PermissionScope>
> = {
  owner: {
    'org:read': 'all',
    'org:update': 'all',
    'org:manage_billing': 'all',
    'org:delete': 'all',
    'members:read': 'all',
    'members:manage': 'all',
    'customers:read': 'all',
    'customers:create': 'all',
    'customers:update': 'all',
    'customers:delete': 'all',
    'contacts:read': 'all',
    'contacts:create': 'all',
    'contacts:update': 'all',
    'contacts:delete': 'all',
    'deals:read': 'all',
    'deals:manage': 'all',
    'deals:reopen': 'all',
    'deals:delete': 'all',
    'activities:read': 'all',
    'activities:manage': 'all',
    'notes:read': 'all',
    'notes:manage': 'all',
  },
  admin: {
    'org:read': 'all',
    'org:update': 'limited',
    'org:manage_billing': 'none',
    'org:delete': 'none',
    'members:read': 'all',
    'members:manage': 'all',
    'customers:read': 'all',
    'customers:create': 'all',
    'customers:update': 'all',
    'customers:delete': 'all',
    'contacts:read': 'all',
    'contacts:create': 'all',
    'contacts:update': 'all',
    'contacts:delete': 'all',
    'deals:read': 'all',
    'deals:manage': 'all',
    'deals:reopen': 'all',
    'deals:delete': 'all',
    'activities:read': 'all',
    'activities:manage': 'all',
    'notes:read': 'all',
    'notes:manage': 'all',
  },
  manager: {
    'org:read': 'all',
    'org:update': 'none',
    'org:manage_billing': 'none',
    'org:delete': 'none',
    'members:read': 'all',
    'members:manage': 'none',
    'customers:read': 'all',
    'customers:create': 'all',
    'customers:update': 'all',
    'customers:delete': 'limited',
    'contacts:read': 'all',
    'contacts:create': 'all',
    'contacts:update': 'all',
    'contacts:delete': 'all',
    'deals:read': 'all',
    'deals:manage': 'all',
    'deals:reopen': 'limited',
    'deals:delete': 'limited',
    'activities:read': 'all',
    'activities:manage': 'all',
    'notes:read': 'all',
    'notes:manage': 'all',
  },
  member: {
    'org:read': 'all',
    'org:update': 'none',
    'org:manage_billing': 'none',
    'org:delete': 'none',
    'members:read': 'all',
    'members:manage': 'none',
    'customers:read': 'all',
    'customers:create': 'all',
    'customers:update': 'assigned',
    'customers:delete': 'none',
    'contacts:read': 'all',
    'contacts:create': 'assigned',
    'contacts:update': 'assigned',
    'contacts:delete': 'none',
    'deals:read': 'all',
    'deals:manage': 'assigned',
    'deals:reopen': 'none',
    'deals:delete': 'none',
    'activities:read': 'all',
    'activities:manage': 'assigned',
    'notes:read': 'all',
    'notes:manage': 'assigned',
  },
  viewer: {
    'org:read': 'all',
    'org:update': 'none',
    'org:manage_billing': 'none',
    'org:delete': 'none',
    'members:read': 'all',
    'members:manage': 'none',
    'customers:read': 'all',
    'customers:create': 'none',
    'customers:update': 'none',
    'customers:delete': 'none',
    'contacts:read': 'all',
    'contacts:create': 'none',
    'contacts:update': 'none',
    'contacts:delete': 'none',
    'deals:read': 'all',
    'deals:manage': 'none',
    'deals:reopen': 'none',
    'deals:delete': 'none',
    'activities:read': 'all',
    'activities:manage': 'none',
    'notes:read': 'all',
    'notes:manage': 'none',
  },
};

const ROLE_RANK: Record<OrganizationRole, number> = {
  owner: 5,
  admin: 4,
  manager: 3,
  member: 2,
  viewer: 1,
};

export function getPermissionScope(
  role: OrganizationRole,
  permission: Permission,
): PermissionScope {
  return ROLE_PERMISSION_MATRIX[role][permission];
}

export function hasPermission(role: OrganizationRole, permission: Permission): boolean {
  return getPermissionScope(role, permission) !== 'none';
}

export interface ResourceAccessOptions {
  isAssigned?: boolean;
  isLimitedAllowed?: boolean;
}

/**
 * Evaluates whether a role may perform a permission against a specific record.
 * Fails closed whenever `assigned` or `limited` conditions are not explicitly satisfied.
 */
export function canAccessResource(
  role: OrganizationRole,
  permission: Permission,
  options: ResourceAccessOptions = {},
): boolean {
  const scope = getPermissionScope(role, permission);

  if (scope === 'all') {
    return true;
  }
  if (scope === 'assigned') {
    return options.isAssigned === true;
  }
  if (scope === 'limited') {
    return options.isLimitedAllowed === true;
  }

  return false;
}

/**
 * Prevents privilege escalation when inviting or modifying organization members.
 * - Only `owner` and `admin` may manage members.
 * - `admin` may never assign, modify, or remove an `owner`.
 */
export function canManageRole(actorRole: OrganizationRole, targetRole: OrganizationRole): boolean {
  if (!hasPermission(actorRole, 'members:manage')) {
    return false;
  }

  if (actorRole === 'owner') {
    return true;
  }

  return ROLE_RANK[actorRole] > ROLE_RANK[targetRole];
}
