import { relations } from 'drizzle-orm';
import { activities, contacts, customers, deals, dealStageChanges, notes } from './crm.js';
import { organizationMembers, organizations } from './organizations.js';
import { refreshSessions } from './sessions.js';
import { users } from './users.js';

export const organizationsRelations = relations(organizations, ({ many }) => ({
  members: many(organizationMembers),
  customers: many(customers),
  contacts: many(contacts),
  deals: many(deals),
  activities: many(activities),
  notes: many(notes),
}));

export const refreshSessionsRelations = relations(refreshSessions, ({ one }) => ({
  user: one(users, { fields: [refreshSessions.userId], references: [users.id] }),
}));

export const usersRelations = relations(users, ({ many }) => ({
  refreshSessions: many(refreshSessions),
  memberships: many(organizationMembers),
  assignedCustomers: many(customers),
  assignedDeals: many(deals),
  assignedActivities: many(activities),
  authoredNotes: many(notes),
}));

export const organizationMembersRelations = relations(organizationMembers, ({ one }) => ({
  organization: one(organizations, {
    fields: [organizationMembers.organizationId],
    references: [organizations.id],
  }),
  user: one(users, {
    fields: [organizationMembers.userId],
    references: [users.id],
  }),
}));

export const customersRelations = relations(customers, ({ one, many }) => ({
  organization: one(organizations, {
    fields: [customers.organizationId],
    references: [organizations.id],
  }),
  assignee: one(users, {
    fields: [customers.assignedTo],
    references: [users.id],
  }),
  contacts: many(contacts),
  deals: many(deals),
  activities: many(activities),
  notes: many(notes),
}));

export const contactsRelations = relations(contacts, ({ one }) => ({
  organization: one(organizations, {
    fields: [contacts.organizationId],
    references: [organizations.id],
  }),
  customer: one(customers, {
    fields: [contacts.customerId],
    references: [customers.id],
  }),
}));

export const dealsRelations = relations(deals, ({ one, many }) => ({
  organization: one(organizations, {
    fields: [deals.organizationId],
    references: [organizations.id],
  }),
  customer: one(customers, {
    fields: [deals.customerId],
    references: [customers.id],
  }),
  contact: one(contacts, {
    fields: [deals.contactId],
    references: [contacts.id],
  }),
  assignee: one(users, {
    fields: [deals.assignedTo],
    references: [users.id],
  }),
  stageChanges: many(dealStageChanges),
  activities: many(activities),
  notes: many(notes),
}));

export const dealStageChangesRelations = relations(dealStageChanges, ({ one }) => ({
  deal: one(deals, {
    fields: [dealStageChanges.dealId],
    references: [deals.id],
  }),
}));

export const activitiesRelations = relations(activities, ({ one }) => ({
  organization: one(organizations, {
    fields: [activities.organizationId],
    references: [organizations.id],
  }),
  customer: one(customers, {
    fields: [activities.customerId],
    references: [customers.id],
  }),
  contact: one(contacts, {
    fields: [activities.contactId],
    references: [contacts.id],
  }),
  deal: one(deals, {
    fields: [activities.dealId],
    references: [deals.id],
  }),
  assignee: one(users, {
    fields: [activities.assignedTo],
    references: [users.id],
  }),
}));

export const notesRelations = relations(notes, ({ one }) => ({
  organization: one(organizations, {
    fields: [notes.organizationId],
    references: [organizations.id],
  }),
  customer: one(customers, {
    fields: [notes.customerId],
    references: [customers.id],
  }),
  deal: one(deals, {
    fields: [notes.dealId],
    references: [deals.id],
  }),
  author: one(users, {
    fields: [notes.createdBy],
    references: [users.id],
  }),
}));
