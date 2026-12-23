import type { ResolvedMembership } from '../modules/organizations/organizations.repository.js';
import type { OrganizationRole } from '../modules/rbac/permissions.js';

export interface AuthContext {
  userId: string;
  /** The refresh session that this token belongs to, confirmed to be usable. */
  sessionId: string;
  tokenType: 'access' | 'org_access';
  tokenId: string;
  organizationId?: string;
  /**
   * Membership of `organizationId`, read from the database during this request. Null means the
   * user is not a member; undefined means it has not been looked up.
   */
  resolvedMembership?: ResolvedMembership | null;
}

export interface OrganizationContext {
  organizationId: string;
  userId: string;
  role: OrganizationRole;
  membershipId: string;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
      orgContext?: OrganizationContext;
    }
  }
}

export {};
