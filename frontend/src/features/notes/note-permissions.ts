import { canManageAll } from '../customers/customer-permissions';
import type { OrganizationRole } from '../organizations/organizations-api';
import type { Note } from './notes-api';

/** What to offer on screen. Only the API decides what is allowed; it checks every request. */
export const canCreateNotes = (role: OrganizationRole): boolean => role !== 'viewer';

/** Also for deleting. Members: only what they wrote. */
export const canEditNote = (role: OrganizationRole, userId: string, note: Note): boolean =>
  canManageAll(role) || (role === 'member' && note.createdBy === userId);
