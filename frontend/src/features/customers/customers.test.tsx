import { fireEvent, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { FakeApi } from '../../test/fake-api';
import { findDashboard, openApp } from '../../test/render-app';

type Tab = ReturnType<typeof openApp>;
type Account = ReturnType<FakeApi['addAccount']>;

let api: FakeApi;
let ada: Account;
let max: Account;
let organization: ReturnType<FakeApi['addOrganization']>;
beforeEach(() => {
  api = new FakeApi();
  ada = api.addAccount('Ada');
  max = api.addAccount('Max');
  organization = api.addOrganization('Alpha', [
    [ada, 'owner'],
    [max, 'member'],
  ]);
});

const LIST = '/o/alpha/customers';
const openAs = (account: Account, path = LIST): Tab => {
  api.startSession(account);
  return openApp(api, path);
};
const failure = (status: number, code: string, details?: unknown) => () => ({
  status,
  body: { error: { code, message: code, details } },
});
const title = (tab: Tab, name: string) => tab.screen.findByRole('heading', { level: 1, name });
const shownNames = (tab: Tab): Array<string | null> =>
  within(tab.screen.getByRole('table', { name: 'Customers' }))
    .getAllByRole('link')
    .map((link) => link.textContent);
const click = async (tab: Tab, role: 'button' | 'link', name: string | RegExp) =>
  tab.user.click(await tab.screen.findByRole(role, { name }));

describe('The customer list', () => {
  it('is reached from the navigation, and shows status, contact details and assignee', async () => {
    api.addCustomer(organization, 'Harbor Freight', {
      company: 'Harbor Ltd',
      email: 'hello@harbor.test',
      status: 'active',
      assignedTo: ada.id,
    });
    api.addCustomer(organization, 'Lone Lead', { assignedTo: max.id });
    const tab = openAs(ada, '/o/alpha/overview');
    await title(tab, 'Alpha');
    await tab.user.click(tab.screen.getAllByRole('link', { name: 'Customers' })[0] as HTMLElement);
    await title(tab, 'Customers');
    await tab.screen.findByText('2 customers');
    await tab.screen.findByRole('cell', { name: 'You' });
    const rows = tab.screen.getAllByRole('row').map((row) => row.textContent);
    expect(rows[1]).toMatch(/^Lone LeadLeadMember, joined .*2026/);
    expect(rows[2]).toMatch(/^Harbor FreightHarbor LtdActivehello@harbor\.testYou/);
    expect(document.activeElement?.id).toBe('main');
  });

  it('searches when typing pauses, filters, sorts, and keeps all of it in the address', async () => {
    api.addCustomer(organization, 'Birch');
    api.addCustomer(organization, 'Bauer', { status: 'active' });
    api.addCustomer(organization, 'Cedar', { status: 'active' });
    const tab = openAs(ada);
    await tab.screen.findByText('3 customers');
    await tab.user.type(tab.screen.getByLabelText('Search'), 'b');
    await tab.screen.findByText('2 customers');
    await tab.user.selectOptions(tab.screen.getByLabelText('Sort by'), 'Name, A to Z');
    await waitFor(() => expect(shownNames(tab)).toEqual(['Bauer', 'Birch']));
    await tab.user.selectOptions(tab.screen.getByLabelText('Status'), 'Active');
    await tab.screen.findByText('1 customer');
    expect(api.callsTo('GET /customers').at(-1)?.query).toEqual({
      search: 'b',
      status: 'active',
      sort: 'name',
      order: 'asc',
      page: '1',
      pageSize: '25',
    });

    // Opening a customer and coming back keeps the filters.
    await click(tab, 'link', 'Bauer');
    await title(tab, 'Bauer');
    await click(tab, 'link', 'All customers');
    await tab.screen.findByText('1 customer');
    expect(tab.screen.getByLabelText<HTMLInputElement>('Search').value).toBe('b');
  });

  it('sends one request for a word, not one per letter', async () => {
    api.addCustomer(organization, 'Birch');
    const tab = openAs(ada);
    await tab.screen.findByText('1 customer');
    const before = api.count('GET /customers');
    await tab.user.type(tab.screen.getByLabelText('Search'), 'nothing here');
    await tab.screen.findByRole('heading', { name: 'No customer matches' });
    expect(api.count('GET /customers')).toBe(before + 1);
    await click(tab, 'button', 'Clear search and filters');
    await tab.screen.findByText('1 customer');
    expect(tab.screen.getByLabelText<HTMLInputElement>('Search').value).toBe('');
  });

  it('turns pages, and returns to the first page when the filters change', async () => {
    for (let index = 0; index < 30; index += 1) {
      api.addCustomer(organization, `Customer ${index}`, {
        status: index < 5 ? 'churned' : 'lead',
      });
    }
    const tab = openAs(ada);
    await tab.screen.findByText('1 to 25 of 30');
    await click(tab, 'button', 'Next');
    await tab.screen.findByText('26 to 30 of 30');
    expect(shownNames(tab)).toHaveLength(5);
    await tab.user.selectOptions(tab.screen.getByLabelText('Status'), 'Lead');
    await tab.screen.findByText('25 customers');
    // Asking for page 2 of the new result first would end on page 1 as well, one request later.
    expect(api.callsTo('GET /customers').map(({ query }) => query['page'])).toEqual([
      '1',
      '2',
      '1',
    ]);
    expect(tab.screen.queryByRole('button', { name: 'Next' })).toBeNull();
  });

  it('ignores nonsense in the address, and moves from a page that is gone to the last', async () => {
    api.addCustomer(organization, 'Only');
    const tab = openAs(ada, `${LIST}?page=7&status=vip&sort=password&assignedTo=x`);
    await tab.screen.findByRole('link', { name: 'Only' });
    expect(api.callsTo('GET /customers').map(({ query }) => query['page'])).toEqual(['7', '1']);
    expect(Object.keys(api.callsTo('GET /customers')[0]?.query ?? {}).sort()).toEqual([
      'order',
      'page',
      'pageSize',
      'sort',
    ]);
  });

  it('shows loading, then a failure with a retry, then the empty state', async () => {
    const held = api.hold('GET /customers');
    const tab = openAs(ada);
    await tab.screen.findByText('Loading customers…');
    held.release();
    await tab.screen.findByRole('heading', { name: 'No customers yet' });
    expect(tab.screen.getAllByRole('link', { name: 'Add customer' })).toHaveLength(2);
    tab.unmount();

    api.overrides.set('GET /customers', failure(400, 'BAD_REQUEST'));
    const second = openApp(api, LIST);
    await second.screen.findByRole('heading', { name: 'The customers did not load' });
    api.overrides.clear();
    await click(second, 'button', 'Try again');
    await second.screen.findByRole('heading', { name: 'No customers yet' });
  });

  it('refuses an answer with customers of another organization', async () => {
    const other = api.addOrganization('Other', [[max, 'owner']]);
    const foreign = api.addCustomer(other, 'Foreign Secret');
    api.overrides.set('GET /customers', () => ({
      status: 200,
      body: {
        customers: [foreign],
        pagination: { page: 1, pageSize: 25, total: 1, totalPages: 1 },
      },
    }));
    const tab = openAs(ada);
    await tab.screen.findByRole('heading', { name: 'The customers did not load' });
    expect(tab.screen.queryByText('Foreign Secret')).toBeNull();
  });

  it('keeps a filter that is chosen before the search is applied', async () => {
    api.addCustomer(organization, 'Harbor Freight');
    const tab = openAs(ada);
    await tab.screen.findByRole('link', { name: 'Harbor Freight' });
    fireEvent.change(tab.screen.getByLabelText('Search'), { target: { value: 'harbor' } });
    fireEvent.change(tab.screen.getByLabelText('Status'), { target: { value: 'lead' } });
    await waitFor(() =>
      expect(api.callsTo('GET /customers').at(-1)?.query).toMatchObject({
        search: 'harbor',
        status: 'lead',
      }),
    );
  });

  it('shows only the customers of the organization that was switched to', async () => {
    const other = api.addOrganization('Beta', [[ada, 'viewer']]);
    api.addCustomer(organization, 'Of Alpha');
    api.addCustomer(other, 'Of Beta');
    const tab = openAs(ada);
    await tab.screen.findByRole('link', { name: 'Of Alpha' });
    await click(tab, 'button', /Switch organization/);
    await click(tab, 'link', 'Beta');
    await findDashboard(tab, 'Beta');
    await tab.user.click(tab.screen.getAllByRole('link', { name: 'Customers' })[0] as HTMLElement);
    await tab.screen.findByRole('link', { name: 'Of Beta' });
    expect(tab.screen.queryByText('Of Alpha')).toBeNull();
    expect(api.callsTo('GET /customers').at(-1)?.organizationId).toBe('org-beta');
  });
});

describe('Adding and editing customers', () => {
  it('checks the form, adds the customer, and confirms it', async () => {
    const tab = openAs(ada, `${LIST}/new`);
    await title(tab, 'Add a customer');
    await tab.user.type(tab.screen.getByLabelText('Email (optional)'), 'nope');
    await click(tab, 'button', 'Add customer');
    await tab.screen.findByText('Enter a name.');
    await tab.screen.findByText(/Enter an email address like/);
    expect(document.activeElement).toBe(tab.screen.getByLabelText('Name'));
    expect(api.count('POST /customers')).toBe(0);

    await tab.user.type(tab.screen.getByLabelText('Name'), 'Meridian');
    await tab.user.clear(tab.screen.getByLabelText('Email (optional)'));
    await tab.user.selectOptions(tab.screen.getByLabelText('Status'), 'Prospect');
    await tab.user.selectOptions(tab.screen.getByLabelText('Assigned to'), 'You');
    await click(tab, 'button', 'Add customer');
    await title(tab, 'Meridian');
    expect(
      (await tab.screen.findByText('Meridian was added.')).closest('[role=status]'),
    ).toBeTruthy();
    expect(api.callsTo('POST /customers')[0]?.body).toEqual({
      name: 'Meridian',
      status: 'prospect',
      assignedTo: ada.id,
    });
  });

  it('sends only what was changed, and can remove values', async () => {
    const customer = api.addCustomer(organization, 'Meridian', {
      phone: '555',
      company: 'Old',
      assignedTo: max.id,
    });
    const tab = openAs(ada, `${LIST}/${customer.id}`);
    await click(tab, 'link', 'Edit customer');
    await title(tab, 'Edit Meridian');
    const company = tab.screen.getByLabelText<HTMLInputElement>('Company (optional)');
    expect(company.value).toBe('Old');
    await tab.user.clear(company);
    await tab.user.selectOptions(await tab.screen.findByLabelText('Assigned to'), 'Nobody');
    await click(tab, 'button', 'Save changes');
    await tab.screen.findByText('The changes were saved.');
    expect(api.callsTo(`PATCH /customers/${customer.id}`)[0]?.body).toEqual({
      company: '',
      assignedTo: null,
    });
    expect(tab.screen.queryByText('Old')).toBeNull();
    expect(tab.screen.getByText('Nobody')).toBeTruthy();
  });

  it('keeps the input and shows why when the API refuses', async () => {
    const tab = openAs(ada, `${LIST}/new`);
    await tab.user.type(await tab.screen.findByLabelText('Name'), 'Meridian');
    const fieldErrors = { phone: ['Phone is not allowed'] };
    api.overrides.set('POST /customers', failure(400, 'VALIDATION_ERROR', { fieldErrors }));
    await click(tab, 'button', 'Add customer');
    await tab.screen.findByText('Phone is not allowed');
    api.overrides.set('POST /customers', () => Promise.reject(new TypeError('offline')));
    await click(tab, 'button', 'Add customer');
    await tab.screen.findByText(/could not be reached/);
    expect(tab.screen.getByLabelText<HTMLInputElement>('Name').value).toBe('Meridian');
  });
});

describe('The customer page', () => {
  it('explains a customer that does not exist or belongs to another organization', async () => {
    const other = api.addOrganization('Other', [[max, 'owner']]);
    const foreign = api.addCustomer(other, 'Foreign');
    for (const path of [foreign.id, 'unknown', `${foreign.id}/edit`]) {
      const tab = openAs(ada, `${LIST}/${path}`);
      await tab.screen.findByRole('heading', { name: 'This customer does not exist' });
      tab.unmount();
    }
  });

  it('asks before deleting, and says when it is not possible', async () => {
    const customer = api.addCustomer(organization, 'Meridian');
    api.withDeals.add(customer.id);
    const tab = openAs(ada, `${LIST}/${customer.id}`);
    await click(tab, 'button', 'Delete customer');
    const question = await tab.screen.findByRole('group', { name: 'Delete Meridian?' });
    expect(document.activeElement).toBe(question);
    await tab.user.keyboard('{Escape}');
    expect(document.activeElement).toBe(
      tab.screen.getByRole('button', { name: 'Delete customer' }),
    );
    expect(api.count(`DELETE /customers/${customer.id}`)).toBe(0);

    await click(tab, 'button', 'Delete customer');
    await click(tab, 'button', 'Delete customer');
    await tab.screen.findByText('This customer has deals.');
    api.withDeals.clear();
    await click(tab, 'button', 'Delete customer');
    await tab.screen.findByText('Meridian was deleted.');
    await tab.screen.findByRole('heading', { name: 'No customers yet' });
    expect(tab.path()).toBe(LIST);
  });
});

describe('Contacts', () => {
  it('adds, edits and deletes contacts in place', async () => {
    const customer = api.addCustomer(organization, 'Meridian');
    const tab = openAs(ada, `${LIST}/${customer.id}`);
    await tab.screen.findByText(/No contacts yet/);
    await click(tab, 'button', 'Add contact');
    const form = within(tab.screen.getByRole('form', { name: 'Add a contact' }));
    expect(document.activeElement).toBe(form.getByLabelText('First name'));
    await tab.user.type(form.getByLabelText('First name'), 'Ida');
    await click(tab, 'button', 'Add contact');
    await form.findByText('Enter a last name.');
    await tab.user.type(form.getByLabelText('Last name'), 'Berg{Enter}');
    await tab.screen.findByText('Ida Berg was added.');
    await tab.screen.findByRole('heading', { level: 3, name: 'Ida Berg' });
    expect(document.activeElement).toBe(tab.screen.getByRole('heading', { name: 'Contacts' }));

    await click(tab, 'button', 'Edit Ida Berg');
    await tab.user.type(tab.screen.getByLabelText('Job title (optional)'), 'Buyer');
    await click(tab, 'button', 'Save contact');
    await tab.screen.findByText('Buyer');
    expect(api.calls.find(({ route }) => route.startsWith('PATCH'))?.body).toEqual({
      jobTitle: 'Buyer',
    });

    await click(tab, 'button', 'Delete Ida Berg');
    await click(tab, 'button', 'Delete');
    await tab.screen.findByText('Ida Berg was deleted.');
    await tab.screen.findByText(/No contacts yet/);
    expect(api.contacts).toEqual([]);
  });

  it('offers a retry without hiding the customer', async () => {
    const customer = api.addCustomer(organization, 'Meridian');
    api.addContact(customer, 'Ida', 'Berg');
    const route = `GET /customers/${customer.id}/contacts`;
    api.overrides.set(route, failure(400, 'BAD_REQUEST'));
    const tab = openAs(ada, `${LIST}/${customer.id}`);
    await tab.screen.findByRole('heading', { name: 'The contacts did not load' });
    await title(tab, 'Meridian');
    api.overrides.clear();
    await click(tab, 'button', 'Try again');
    await tab.screen.findByRole('heading', { name: 'Ida Berg' });
  });
});

describe('What each role is offered', () => {
  const setup = () => {
    const vera = api.addAccount('Vera');
    organization.members.set(vera.id, 'viewer');
    const own = api.addCustomer(organization, 'Own', { assignedTo: max.id });
    const other = api.addCustomer(organization, 'Not Own', { assignedTo: ada.id });
    api.addContact(own, 'Ida', 'Berg');
    api.addContact(other, 'Ida', 'Berg');
    return { vera, own, other };
  };
  const offered = async (tab: Tab) => {
    await tab.screen.findByRole('heading', { name: 'Ida Berg' });
    return [
      'Edit customer',
      'Delete customer',
      'Add contact',
      'Edit Ida Berg',
      'Delete Ida Berg',
    ].filter((name) => ['link', 'button'].some((role) => tab.screen.queryByRole(role, { name })));
  };

  it('lets viewers only read', async () => {
    const { vera, own } = setup();
    const tab = openAs(vera);
    await tab.screen.findByText('2 customers');
    expect(tab.screen.queryByRole('link', { name: 'Add customer' })).toBeNull();
    await click(tab, 'link', 'Own');
    expect(await offered(tab)).toEqual([]);
    tab.unmount();
    await openApp(api, `${LIST}/new`).screen.findByRole('heading', { name: /but not add them/ });
    await openApp(api, `${LIST}/${own.id}/edit`).screen.findByRole('heading', {
      name: 'You can view Own, but not edit it',
    });
  });

  it('lets members edit what is assigned to them, without deleting or assigning', async () => {
    const { own, other } = setup();
    const tab = openAs(max, `${LIST}/${own.id}`);
    expect(await offered(tab)).toEqual(['Edit customer', 'Add contact', 'Edit Ida Berg']);
    await click(tab, 'link', 'Edit customer');
    await title(tab, 'Edit Own');
    expect(tab.screen.queryByLabelText('Assigned to')).toBeNull();
    tab.unmount();
    const second = openApp(api, `${LIST}/${other.id}`);
    expect(await offered(second)).toEqual([]);
    second.unmount();

    const third = openApp(api, `${LIST}/new`);
    await third.screen.findByText(/will be assigned to you/);
    await third.user.type(third.screen.getByLabelText('Name'), 'Mine');
    await click(third, 'button', 'Add customer');
    await third.screen.findByText('Mine was added.');
    expect(api.callsTo('POST /customers')[0]?.body).toEqual({ name: 'Mine' });
  });

  it('gives managers everything here', async () => {
    const { other } = setup();
    organization.members.set(max.id, 'manager');
    expect(await offered(openAs(max, `${LIST}/${other.id}`))).toHaveLength(5);
  });

  it('shows the refusal when the role was reduced while the page was open', async () => {
    const { other } = setup();
    const tab = openAs(ada, `${LIST}/${other.id}/edit`);
    await title(tab, 'Edit Not Own');
    organization.members.set(ada.id, 'viewer');
    await tab.user.type(tab.screen.getByLabelText('Name'), '!');
    await click(tab, 'button', 'Save changes');
    await tab.screen.findByRole('alert');
    expect(other.name).toBe('Not Own');
  });
});
