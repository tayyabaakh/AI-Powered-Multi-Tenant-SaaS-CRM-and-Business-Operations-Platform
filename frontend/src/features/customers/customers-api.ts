import { z } from 'zod';
import { assertOwn, inOrganization, parseResponse, toParams } from '../../lib/api';
import type { AuthClient } from '../../lib/auth-client';
import { paginationSchema, type Pagination } from '../../lib/pagination';

export const CUSTOMER_STATUSES = ['lead', 'prospect', 'active', 'inactive', 'churned'] as const;

export const customerSchema = z.object({
  id: z.string(),
  organizationId: z.string(),
  name: z.string(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  company: z.string().nullable(),
  status: z.enum(CUSTOMER_STATUSES),
  assignedTo: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
const contactSchema = z.object({
  id: z.string(),
  organizationId: z.string(),
  customerId: z.string(),
  firstName: z.string(),
  lastName: z.string(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  jobTitle: z.string().nullable(),
});

export type Customer = z.infer<typeof customerSchema>;
export type CustomerStatus = Customer['status'];
export type Contact = z.infer<typeof contactSchema>;

/** Values as the API takes them. Blank text means "no value". */
export type CustomerInput = Partial<
  Pick<Customer, 'name' | 'email' | 'phone' | 'company' | 'status' | 'assignedTo'>
>;
export type ContactInput = Partial<
  Pick<Contact, 'firstName' | 'lastName' | 'email' | 'phone' | 'jobTitle'>
>;

export interface CustomerQuery {
  page: number;
  search: string;
  status: CustomerStatus | '';
  /** A user ID, `me`, `unassigned`, or blank for everyone. */
  assignedTo: string;
  sort: 'name' | 'company' | 'status' | 'createdAt' | 'updatedAt';
  order: 'asc' | 'desc';
}

export const CUSTOMERS_PER_PAGE = 25;
export const CONTACTS_PER_PAGE = 50;

function parseCustomer(response: unknown, organizationId: string): Customer {
  const { customer } = parseResponse(z.object({ customer: customerSchema }), response);
  assertOwn(organizationId, [customer]);
  return customer;
}

function parseContact(response: unknown, organizationId: string): Contact {
  const { contact } = parseResponse(z.object({ contact: contactSchema }), response);
  assertOwn(organizationId, [contact]);
  return contact;
}

const customerPath = (id: string): string => `/customers/${encodeURIComponent(id)}`;
const contactPath = (id: string): string => `/contacts/${encodeURIComponent(id)}`;

export async function listCustomers(
  client: AuthClient,
  organizationId: string,
  query: CustomerQuery,
): Promise<{ customers: Customer[]; pagination: Pagination }> {
  const params = toParams({ ...query, pageSize: CUSTOMERS_PER_PAGE });
  const result = parseResponse(
    z.object({ customers: z.array(customerSchema), pagination: paginationSchema }),
    await client.request(`/customers?${params}`, inOrganization(organizationId)),
  );
  assertOwn(organizationId, result.customers);
  return result;
}

export async function getCustomer(
  client: AuthClient,
  organizationId: string,
  id: string,
): Promise<Customer> {
  const response = await client.request(customerPath(id), inOrganization(organizationId));
  return parseCustomer(response, organizationId);
}

export async function createCustomer(
  client: AuthClient,
  organizationId: string,
  body: CustomerInput,
): Promise<Customer> {
  const options = { ...inOrganization(organizationId), method: 'POST', body };
  return parseCustomer(await client.request('/customers', options), organizationId);
}

export async function updateCustomer(
  client: AuthClient,
  organizationId: string,
  id: string,
  body: CustomerInput,
): Promise<Customer> {
  const options = { ...inOrganization(organizationId), method: 'PATCH', body };
  return parseCustomer(await client.request(customerPath(id), options), organizationId);
}

export async function deleteCustomer(
  client: AuthClient,
  organizationId: string,
  id: string,
): Promise<void> {
  await client.request(customerPath(id), { ...inOrganization(organizationId), method: 'DELETE' });
}

export async function listContacts(
  client: AuthClient,
  organizationId: string,
  customerId: string,
  page: number,
): Promise<{ contacts: Contact[]; pagination: Pagination }> {
  const result = parseResponse(
    z.object({ contacts: z.array(contactSchema), pagination: paginationSchema }),
    await client.request(
      `${customerPath(customerId)}/contacts?page=${page}&pageSize=${CONTACTS_PER_PAGE}`,
      inOrganization(organizationId),
    ),
  );
  assertOwn(organizationId, result.contacts);
  return result;
}

export async function createContact(
  client: AuthClient,
  organizationId: string,
  customerId: string,
  body: ContactInput,
): Promise<Contact> {
  const options = { ...inOrganization(organizationId), method: 'POST', body };
  const response = await client.request(`${customerPath(customerId)}/contacts`, options);
  return parseContact(response, organizationId);
}

export async function updateContact(
  client: AuthClient,
  organizationId: string,
  id: string,
  body: ContactInput,
): Promise<Contact> {
  const options = { ...inOrganization(organizationId), method: 'PATCH', body };
  return parseContact(await client.request(contactPath(id), options), organizationId);
}

export async function deleteContact(
  client: AuthClient,
  organizationId: string,
  id: string,
): Promise<void> {
  await client.request(contactPath(id), { ...inOrganization(organizationId), method: 'DELETE' });
}
