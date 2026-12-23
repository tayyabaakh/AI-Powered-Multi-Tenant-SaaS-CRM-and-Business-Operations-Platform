import type { OrganizationRole } from '../modules/rbac/permissions.js';

export interface AuthContext {
  userId: string;
  tokenType: 'access' | 'org_access';
  tokenId: string;
  organizationId?: string;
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
