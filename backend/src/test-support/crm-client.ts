import assert from 'node:assert/strict';
import type { Person, PersonName } from './organization-fixture.js';
import type { ApiResponse, TestServer } from './http-server.js';

/** Requests to the CRM routes as any person of `createOrganizationFixture`. */
export function createCrmClient(api: TestServer, people: Record<PersonName, Person>) {
  const send = (method: string, path: string, body?: unknown, who: PersonName = 'owner') =>
    api.request(`/api/v1${path}`, {
      method,
      token: people[who].token,
      ...(body ? { body } : {}),
    });
  const succeed = async (status: number, request: Promise<ApiResponse>) => {
    const response = await request;
    assert.equal(response.status, status, response.text);
    return response.body;
  };
  /** Creates a record and returns it. The answer has it under its own name. */
  const add = (path: string, name: string) => async (body: object, who?: PersonName) =>
    (await succeed(201, send('POST', path, body, who)))[name];
  const assertError = (response: ApiResponse, status: number, code: string, label = ''): void => {
    assert.deepEqual([response.status, response.body?.error?.code], [status, code], label);
  };
  return {
    send,
    succeed,
    get: (path: string, who?: PersonName) => succeed(200, send('GET', path, undefined, who)),
    addCustomer: add('/customers', 'customer'),
    addContact: (customerId: string, firstName: string, who?: PersonName) =>
      add(`/customers/${customerId}/contacts`, 'contact')({ firstName, lastName: 'Berg' }, who),
    addDeal: add('/deals', 'deal'),
    addActivity: add('/activities', 'activity'),
    addNote: add('/notes', 'note'),
    assertError,
    assertInvalid: (response: ApiResponse, field: string): void => {
      assertError(response, 400, 'VALIDATION_ERROR', field);
      const { fieldErrors } = response.body.error.details;
      assert.deepEqual(Object.keys(fieldErrors), [field], response.text);
    },
  };
}
