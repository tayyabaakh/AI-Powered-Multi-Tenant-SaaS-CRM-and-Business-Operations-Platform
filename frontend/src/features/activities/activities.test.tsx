import { fireEvent, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { startOfDay, today } from '../../lib/format-date';
import { FakeApi } from '../../test/fake-api';
import { goTo, openApp } from '../../test/render-app';

type Tab = ReturnType<typeof openApp>;
type Account = ReturnType<FakeApi['addAccount']>;

let api: FakeApi;
let ada: Account;
let max: Account;
let organization: ReturnType<FakeApi['addOrganization']>;
let harbor: ReturnType<FakeApi['addCustomer']>;
beforeEach(() => {
  api = new FakeApi();
  ada = api.addAccount('Ada');
  max = api.addAccount('Max');
  organization = api.addOrganization('Alpha', [
    [ada, 'manager'],
    [max, 'member'],
  ]);
  harbor = api.addCustomer(organization, 'Harbor Freight');
});

const LIST = '/o/alpha/activities';
const openAs = (account: Account, path = LIST): Tab => {
  api.startSession(account);
  return openApp(api, path);
};
const inHours = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
const failure = (status: number, code: string, details?: unknown) => () => ({
  status,
  body: { error: { code, message: code, details } },
});
const title = (tab: Tab, name: string) => tab.screen.findByRole('heading', { level: 1, name });
const click = async (tab: Tab, role: 'button' | 'link', name: string | RegExp) =>
  tab.user.click(await tab.screen.findByRole(role, { name }));
const count = (tab: Tab, text: string) => tab.screen.findByText(text, { selector: 'p' });
const names = (tab: Tab) =>
  tab.screen
    .getAllByRole('row')
    .slice(1)
    .map((row) => within(row).getAllByRole('link')[0]?.textContent);
const lastQuery = () => api.callsTo('GET /activities').at(-1)?.query;
const lastBody = (route: string) => api.callsTo(route).at(-1)?.body;
const pick = async (tab: Tab, name: string) => {
  const field = tab.screen.getByRole('combobox', { name: 'Customer' });
  await tab.user.clear(field);
  await tab.user.type(field, name);
  await tab.user.click(await tab.screen.findByRole('option', { name }));
};

describe('The activity list', () => {
  it('starts with what there is to do, soonest first, and marks what is overdue', async () => {
    api.addActivity(harbor, 'Send the offer', { dueAt: inHours(48), assignedTo: ada.id });
    api.addActivity(harbor, 'Call back', { type: 'call', dueAt: inHours(-30), priority: 'high' });
    api.addActivity(harbor, 'Someday');
    api.addActivity(harbor, 'Finished', { status: 'completed' });
    const tab = openAs(ada, '/o/alpha/overview');
    await goTo(tab, 'Activities');
    await title(tab, 'Activities');
    await count(tab, '3 activities');
    expect(names(tab)).toEqual(['Call back', 'Send the offer', 'Someday']);
    await tab.screen.findByRole('cell', { name: 'You' });
    const cells = tab.screen.getAllByRole('row').map((row) =>
      within(row)
        .queryAllByRole('cell')
        .map((cell) => cell.textContent),
    );
    expect(cells[1]?.[0]).toMatch(/^Call backCall for Harbor Freight/);
    expect(cells[1]?.[1]).toMatch(/^Overdue, /);
    expect(cells[1]?.slice(2, 4)).toEqual(['High', 'Nobody']);
    expect(cells[2]?.[1]).not.toMatch(/Overdue/);
    expect(cells[2]?.slice(2, 4)).toEqual(['Medium', 'You']);
    expect(cells[3]?.[1]).toBe('No due date');
  });

  it('completes an activity from the list, says so, and moves the focus there', async () => {
    const activity = api.addActivity(harbor, 'Call back', { dueAt: inHours(-2) });
    const tab = openAs(ada);
    await click(tab, 'button', 'Complete Call back');
    const message = await tab.screen.findByText('Call back is completed.');
    await waitFor(() => expect(document.activeElement).toBe(message));
    expect(lastBody(`PATCH /activities/${activity.id}`)).toEqual({ status: 'completed' });
    await tab.screen.findByRole('heading', { name: 'Nothing to do' });
    await click(tab, 'button', 'Completed');
    await count(tab, '1 activity');
    expect(tab.screen.getAllByRole('cell')[1]?.textContent).toMatch(/^Completed /);
    expect(tab.screen.queryByRole('button', { name: /^Complete / })).toBeNull();
  });

  it('shows a refused completion, and what is true now', async () => {
    const activity = api.addActivity(harbor, 'Call back');
    const tab = openAs(ada);
    await tab.screen.findByRole('button', { name: 'Complete Call back' });
    activity.status = 'cancelled';
    api.overrides.set(`PATCH /activities/${activity.id}`, failure(403, 'FORBIDDEN'));
    await click(tab, 'button', 'Complete Call back');
    await tab.screen.findByRole('alert');
    await tab.screen.findByRole('heading', { name: 'Nothing to do' });
  });

  it('filters and sorts on the server, and keeps the filters in the address', async () => {
    const lake = api.addCustomer(organization, 'Lakeside');
    const deal = api.addDeal(lake, 'Refit');
    const values = { type: 'meeting', priority: 'high', assignedTo: ada.id } as const;
    api.addActivity(lake, 'Site visit', { ...values, dealId: deal.id, dueAt: inHours(24) });
    api.addActivity(lake, 'Kick-off', { ...values, dueAt: inHours(24) });
    api.addActivity(harbor, 'Other', { dueAt: inHours(24) });
    const tab = openAs(ada);
    await count(tab, '3 activities');
    await pick(tab, 'Lakeside');
    await count(tab, '2 activities');
    await tab.user.selectOptions(await tab.screen.findByLabelText('Deal'), 'Refit');
    await count(tab, '1 activity');
    await tab.user.selectOptions(tab.screen.getByLabelText('Type'), 'Meeting');
    await tab.user.selectOptions(tab.screen.getByLabelText('Priority'), 'High');
    await tab.user.selectOptions(tab.screen.getByLabelText('Assigned to'), 'You');
    await tab.user.selectOptions(tab.screen.getByLabelText('Sort by'), 'Priority, highest');
    await tab.user.type(tab.screen.getByLabelText('Search'), 'visit');
    await click(tab, 'button', 'Upcoming');
    await waitFor(() =>
      expect(lastQuery()).toEqual({
        search: 'visit',
        type: 'meeting',
        priority: 'high',
        assignedTo: 'me',
        customerId: lake.id,
        dealId: deal.id,
        due: 'upcoming',
        // Each part of the list starts in its own order.
        sort: 'dueAt',
        order: 'asc',
        page: '1',
        pageSize: '25',
      }),
    );
    await click(tab, 'button', 'Overdue');
    await tab.screen.findByRole('heading', { name: 'No activity matches' });
    await click(tab, 'button', 'Clear search and filters');
    await tab.screen.findByRole('heading', { name: 'Nothing is overdue' });
  });

  it('limits the due time to whole days here, and refuses a reversed range', async () => {
    api.addActivity(harbor, 'Tomorrow', {
      dueAt: startOfDay(today(), 1),
    });
    api.addActivity(harbor, 'Today', {
      dueAt: new Date(Date.parse(startOfDay(today(), 1)) - 60_000).toISOString(),
    });
    const tab = openAs(ada);
    await count(tab, '2 activities');
    const from = tab.screen.getByLabelText('Due from');
    const to = tab.screen.getByLabelText('Due to');
    fireEvent.change(from, { target: { value: today() } });
    fireEvent.change(to, { target: { value: today(-1) } });
    await tab.user.click(tab.screen.getByRole('button', { name: 'Apply', hidden: true }));
    await tab.screen.findByText('Choose a day on or after the first one.');
    fireEvent.change(to, { target: { value: today() } });
    await tab.user.click(tab.screen.getByRole('button', { name: 'Apply', hidden: true }));
    await count(tab, '1 activity');
    expect(names(tab)).toEqual(['Today']);
    expect(lastQuery()).toMatchObject({
      dueFrom: startOfDay(today()),
      dueBefore: startOfDay(today(), 1),
    });
  });

  it('ignores what is not valid in the address', async () => {
    api.addActivity(harbor, 'Call back');
    const tab = openAs(
      ada,
      `${LIST}?show=x&type=x&priority=x&from=2027-13-01&page=-1&sort=x&dealId=a`,
    );
    await count(tab, '1 activity');
    expect(lastQuery()).toEqual({
      status: 'pending',
      sort: 'dueAt',
      order: 'asc',
      page: '1',
      pageSize: '25',
    });
  });

  it('turns pages, and goes back a page when the last one is empty', async () => {
    for (let index = 0; index < 26; index += 1) {
      api.addActivity(harbor, `Task ${index}`, { dueAt: inHours(index + 1) });
    }
    const tab = openAs(ada);
    await count(tab, '26 activities');
    await click(tab, 'button', 'Next');
    await tab.screen.findByText('26 to 26 of 26');
    await click(tab, 'button', 'Complete Task 25');
    await count(tab, '25 activities');
    expect(names(tab)).toHaveLength(25);
  });

  it('shows loading, a failure with a retry, and a lost access', async () => {
    const held = api.hold('GET /activities');
    const tab = openAs(ada);
    await tab.screen.findByText('Loading activities…');
    api.overrides.set('GET /activities', failure(500, 'INTERNAL_SERVER_ERROR'));
    held.release();
    api.overrides.set('GET /activities', failure(400, 'BAD_REQUEST'));
    tab.unmount();
    const second = openAs(ada);
    await second.screen.findByRole('heading', { name: 'The activities did not load' });
    api.overrides.clear();
    await click(second, 'button', 'Try again');
    await second.screen.findByRole('heading', { name: 'Nothing to do' });
    second.unmount();
    api.overrides.set('GET /activities', failure(403, 'ORG_ACCESS_DENIED'));
    await openAs(ada).screen.findByRole('heading', { name: 'You cannot open this organization' });
  });

  it('shows nothing when the server sends a record of another organization', async () => {
    const foreign = api.addCustomer(api.addOrganization('Rival', [[max, 'owner']]), 'Rival');
    const row = api.addActivity(foreign, 'Rival secret');
    const activity = { ...row, isOverdue: false, contact: null, deal: null, customer: foreign };
    const pagination = { page: 1, pageSize: 25, total: 1, totalPages: 1 };
    api.overrides.set('GET /activities', () => ({
      status: 200,
      body: { activities: [activity], pagination },
    }));
    const tab = openAs(ada);
    await tab.screen.findByRole('heading', { name: 'The activities did not load' });
    expect(tab.screen.queryByText(/Rival/)).toBeNull();
  });
});

describe('Adding an activity', () => {
  it('checks the form first, and sends the due time as a moment', async () => {
    const contact = api.addContact(harbor, 'Ida', 'Berg');
    const deal = api.addDeal(harbor, 'Annual contract');
    const tab = openAs(ada);
    await click(tab, 'link', 'Add activity');
    await title(tab, 'Add an activity');
    await click(tab, 'button', 'Add activity');
    await tab.screen.findByText('Enter a title.');
    await tab.screen.findByText('Choose a customer from the list.');
    expect(api.count('POST /activities')).toBe(0);

    await tab.user.type(tab.screen.getByLabelText('Title'), 'Send the offer');
    await tab.user.selectOptions(tab.screen.getByLabelText('Type'), 'Email');
    await tab.user.selectOptions(tab.screen.getByLabelText('Priority'), 'High');
    fireEvent.change(tab.screen.getByLabelText('Due (optional)'), {
      target: { value: '2031-03-31T14:30' },
    });
    await pick(tab, 'Harbor Freight');
    await tab.screen.findByRole('option', { name: 'Ida Berg' });
    await tab.user.selectOptions(tab.screen.getByLabelText('Contact (optional)'), 'Ida Berg');
    await tab.user.selectOptions(tab.screen.getByLabelText('Deal (optional)'), 'Annual contract');
    await click(tab, 'button', 'Add activity');
    // Back in the list that it was opened from.
    await title(tab, 'Activities');
    await tab.screen.findByText('Send the offer was added.');
    await count(tab, '1 activity');
    expect(lastBody('POST /activities')).toEqual({
      title: 'Send the offer',
      type: 'email',
      priority: 'high',
      customerId: harbor.id,
      contactId: contact.id,
      dealId: deal.id,
      dueAt: new Date(2031, 2, 31, 14, 30).toISOString(),
      assignedTo: ada.id,
    });
  });

  it('does not lose a day that was entered without a time', async () => {
    const tab = openAs(ada, `${LIST}/new?customerId=${harbor.id}`);
    await tab.user.type(await tab.screen.findByLabelText('Title'), 'Visit');
    const due = tab.screen.getByLabelText('Due (optional)');
    // How browsers describe it: the value is blank, but not valid.
    Object.defineProperty(due, 'validity', { value: { badInput: true }, configurable: true });
    await click(tab, 'button', 'Add activity');
    await tab.screen.findByText('Enter a day and a time, or neither.');
    expect(document.activeElement).toBe(due);
    expect(api.count('POST /activities')).toBe(0);
    Object.defineProperty(due, 'validity', { value: { badInput: false } });
    await click(tab, 'button', 'Add activity');
    await title(tab, 'Visit');
  });

  it('lets managers assign it, and never lets members name an assignee', async () => {
    const tab = openAs(ada, `${LIST}/new?customerId=${harbor.id}`);
    await tab.user.type(await tab.screen.findByLabelText('Title'), 'Visit');
    await tab.screen.findByRole('option', { name: /^Member/ });
    await tab.user.selectOptions(tab.screen.getByLabelText('Assigned to'), 'Nobody');
    await click(tab, 'button', 'Add activity');
    await title(tab, 'Visit');
    expect(lastBody('POST /activities')).toMatchObject({ assignedTo: null });
    tab.unmount();

    const other = openAs(max, `${LIST}/new?customerId=${harbor.id}`);
    await other.user.type(await other.screen.findByLabelText('Title'), 'Own task');
    expect(other.screen.queryByLabelText('Assigned to')).toBeNull();
    await click(other, 'button', 'Add activity');
    await title(other, 'Own task');
    expect(Object.keys(lastBody('POST /activities') ?? {})).not.toContain('assignedTo');
    expect(api.activities.at(-1)?.assignedTo).toBe(max.id);
  });

  it('shows what the server refuses at the field it is about', async () => {
    const tab = openAs(ada, `${LIST}/new?customerId=${harbor.id}`);
    await tab.user.type(await tab.screen.findByLabelText('Title'), 'Visit');
    api.overrides.set(
      'POST /activities',
      failure(400, 'VALIDATION_ERROR', { fieldErrors: { dealId: ['Not a deal of them'] } }),
    );
    await click(tab, 'button', 'Add activity');
    const field = tab.screen.getByLabelText('Deal (optional)');
    await waitFor(() => expect(field.getAttribute('aria-invalid')).toBe('true'));
    tab.screen.getByText('Not a deal of them');
    expect(tab.screen.getByLabelText<HTMLInputElement>('Title').value).toBe('Visit');
  });
});

describe('One activity', () => {
  it('shows everything, and is completed, reopened and cancelled', async () => {
    const deal = api.addDeal(harbor, 'Annual contract');
    const activity = api.addActivity(harbor, 'Call back', {
      type: 'call',
      description: 'Ask about\nthe dates',
      dealId: deal.id,
      dueAt: inHours(-3),
    });
    const route = `PATCH /activities/${activity.id}`;
    const tab = openAs(ada, `${LIST}/${activity.id}`);
    await title(tab, 'Call back');
    tab.screen.getByText(/Ask about\s+the dates/);
    tab.screen.getByRole('link', { name: 'Annual contract' });
    await click(tab, 'button', 'Mark as completed');
    await tab.screen.findByText('Call back is completed.');
    await click(tab, 'button', 'Reopen');
    await tab.screen.findByText('Call back is open again.');
    await click(tab, 'button', 'Mark as cancelled');
    await tab.screen.findByText('Call back is cancelled.');
    expect(api.callsTo(route).map(({ body }) => body)).toEqual([
      { status: 'completed' },
      { status: 'pending' },
      { status: 'cancelled' },
    ]);
  });

  it('sends only what was changed, and nothing without a change', async () => {
    const lake = api.addCustomer(organization, 'Lakeside');
    const deal = api.addDeal(harbor, 'Annual contract');
    const activity = api.addActivity(harbor, 'Call back', {
      dealId: deal.id,
      dueAt: inHours(5),
      assignedTo: max.id,
    });
    const route = `PATCH /activities/${activity.id}`;
    const tab = openAs(ada, `${LIST}/${activity.id}/edit`);
    await title(tab, 'Edit Call back');
    // Its choices arrive later than the form.
    const field = tab.screen.getByLabelText<HTMLSelectElement>('Deal (optional)');
    await waitFor(() => expect(field.value).toBe(deal.id));
    await click(tab, 'button', 'Save changes');
    await title(tab, 'Call back');
    expect(api.count(route)).toBe(0);

    await click(tab, 'link', 'Edit activity');
    await tab.user.type(await tab.screen.findByLabelText('Title'), ' today');
    await tab.user.click(tab.screen.getByRole('button', { name: 'Save changes' }));
    await tab.screen.findByText('The changes were saved.');
    expect(lastBody(route)).toEqual({ title: 'Call back today' });

    // Deals and contacts belong to one customer, so they do not come along.
    await click(tab, 'link', 'Edit activity');
    await tab.screen.findByLabelText('Title');
    await pick(tab, 'Lakeside');
    await click(tab, 'button', 'Save changes');
    await tab.screen.findByText('The changes were saved.');
    expect(lastBody(route)).toEqual({ customerId: lake.id, contactId: null, dealId: null });
  });

  it('is deleted only after a question', async () => {
    const activity = api.addActivity(harbor, 'Call back');
    const tab = openAs(ada, `${LIST}/${activity.id}`);
    await click(tab, 'button', 'Delete activity');
    await tab.screen.findByRole('group', { name: 'Delete Call back?' });
    await click(tab, 'button', 'Cancel');
    expect(api.activities).toHaveLength(1);
    await click(tab, 'button', 'Delete activity');
    await click(tab, 'button', 'Delete activity');
    await title(tab, 'Activities');
    await tab.screen.findByText('Call back was deleted.');
    expect(api.activities).toHaveLength(0);
    expect(tab.screen.queryByRole('alert')).toBeNull();
  });

  it('explains one that does not exist here', async () => {
    const foreign = api.addCustomer(api.addOrganization('Rival', [[max, 'owner']]), 'Rival');
    const { id } = api.addActivity(foreign, 'Rival secret');
    const tab = openAs(ada, `${LIST}/${id}`);
    await tab.screen.findByRole('heading', { name: 'This activity does not exist' });
  });
});

describe('Roles', () => {
  it('offers members only their own activities to change', async () => {
    const own = api.addActivity(harbor, 'Mine', { assignedTo: max.id });
    const other = api.addActivity(harbor, 'Theirs', { assignedTo: ada.id });
    const tab = openAs(max);
    await count(tab, '2 activities');
    tab.screen.getByRole('button', { name: 'Complete Mine' });
    expect(tab.screen.queryByRole('button', { name: 'Complete Theirs' })).toBeNull();
    tab.unmount();
    const mine = openAs(max, `${LIST}/${own.id}`);
    await mine.screen.findByRole('button', { name: 'Delete activity' });
    mine.unmount();
    const theirs = openAs(max, `${LIST}/${other.id}`);
    await title(theirs, 'Theirs');
    expect(theirs.screen.queryByRole('button', { name: /^(Mark|Delete)/ })).toBeNull();
    theirs.unmount();
    await openAs(max, `${LIST}/${other.id}/edit`).screen.findByRole('heading', {
      name: 'You can view Theirs, but not edit it',
    });
  });

  it('offers viewers nothing to change', async () => {
    organization.members.set(max.id, 'viewer');
    const activity = api.addActivity(harbor, 'Mine', { assignedTo: max.id });
    const tab = openAs(max);
    await count(tab, '1 activity');
    expect(tab.screen.queryByRole('link', { name: 'Add activity' })).toBeNull();
    expect(tab.screen.queryByRole('button', { name: /^Complete / })).toBeNull();
    tab.unmount();
    for (const [path, name] of [
      ['new', 'You can view activities, but not add them'],
      [`${activity.id}/edit`, 'You can view Mine, but not edit it'],
    ] as const) {
      const page = openAs(max, `${LIST}/${path}`);
      await page.screen.findByRole('heading', { name });
      page.unmount();
    }
  });
});

describe('Activities of a customer and a deal', () => {
  it('shows and completes them there, and adds one that belongs to both', async () => {
    const deal = api.addDeal(harbor, 'Annual contract');
    api.addActivity(harbor, 'About the deal', { dealId: deal.id, dueAt: inHours(-5) });
    api.addActivity(harbor, 'About the customer', { dueAt: inHours(5) });
    const tab = openAs(ada, `/o/alpha/deals/${deal.id}`);
    const section = await tab.screen.findByRole('region', { name: 'Activities' });
    await within(section).findByRole('link', { name: 'About the deal' });
    within(section).getByText(/^Overdue/);
    expect(within(section).queryByText('About the customer')).toBeNull();
    await click(tab, 'button', 'Complete About the deal');
    await within(section).findByText(/Nothing to do here/);
    await tab.user.click(within(section).getByRole('button', { name: 'Completed' }));
    await within(section).findByRole('link', { name: 'About the deal' });

    await click(tab, 'link', 'Add activity');
    await tab.user.type(await tab.screen.findByLabelText('Title'), 'Next step');
    const field = tab.screen.getByLabelText<HTMLSelectElement>('Deal (optional)');
    await waitFor(() => expect(field.value).toBe(deal.id));
    await click(tab, 'button', 'Add activity');
    await title(tab, 'Annual contract');
    await tab.screen.findByText('Next step was added.');
    await tab.screen.findByRole('link', { name: 'Next step' });
    expect(lastBody('POST /activities')).toMatchObject({ customerId: harbor.id, dealId: deal.id });

    await click(tab, 'link', 'Harbor Freight');
    await title(tab, 'Harbor Freight');
    await tab.screen.findByRole('link', { name: 'Next step' });
    await tab.screen.findByRole('link', { name: 'About the customer' });
  });

  it('shows the next five, and leads to the rest', async () => {
    for (let index = 0; index < 7; index += 1) {
      api.addActivity(harbor, `Task ${index}`, { dueAt: inHours(index + 1) });
    }
    api.addActivity(api.addCustomer(organization, 'Lakeside'), 'Other');
    const tab = openAs(ada, `/o/alpha/customers/${harbor.id}`);
    const section = await tab.screen.findByRole('region', { name: 'Activities' });
    await within(section).findByRole('link', { name: 'Task 4' });
    expect(within(section).queryByRole('link', { name: 'Task 5' })).toBeNull();
    await click(tab, 'link', 'Show all 7');
    await title(tab, 'Activities');
    await count(tab, '7 activities');
  });
});
