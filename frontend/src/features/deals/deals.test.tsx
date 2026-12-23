import { fireEvent, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { DEAL_STAGE_LABELS, DEAL_STAGES } from '../../lib/deal-pipeline';
import { today } from '../../lib/format-date';
import { FakeApi } from '../../test/fake-api';
import { openApp } from '../../test/render-app';
import { formatMoney } from './format-money';

type Tab = ReturnType<typeof openApp>;
type Account = ReturnType<FakeApi['addAccount']>;
type Role = 'owner' | 'admin' | 'manager' | 'member' | 'viewer';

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
    [ada, 'owner'],
    [max, 'member'],
  ]);
  harbor = api.addCustomer(organization, 'Harbor Freight');
});

const LIST = '/o/alpha/deals';
const BOARD = `${LIST}?view=board`;
const openAs = (account: Account, path = LIST): Tab => {
  api.startSession(account);
  return openApp(api, path);
};
const failure = (status: number, code: string, details?: unknown) => () => ({
  status,
  body: { error: { code, message: code, details } },
});
const title = (tab: Tab, name: string) => tab.screen.findByRole('heading', { level: 1, name });
const click = async (tab: Tab, role: 'button' | 'link', name: string | RegExp) =>
  tab.user.click(await tab.screen.findByRole(role, { name }));
const pick = async (tab: Tab, text: string, option: RegExp) => {
  const field = tab.screen.getByRole('combobox', { name: 'Customer' });
  await tab.user.clear(field);
  await tab.user.type(field, text);
  await tab.user.click(await tab.screen.findByRole('option', { name: option }));
};
const column = (tab: Tab, name: string) =>
  tab.screen.findByRole('region', { name: new RegExp(`^${name}, \\d`) });
const lastQuery = (route = 'GET /deals') => api.callsTo(route).at(-1)?.query;

describe('Money', () => {
  it('shows amounts exactly, whatever their size', () => {
    expect(formatMoney('1250.50', 'USD')).toBe('$1,250.50');
    expect(formatMoney('48000.00', 'EUR')).toBe('€48,000');
    // More digits than a floating-point number can hold.
    expect(formatMoney('99999999999999999.99', 'USD')).toBe('$99,999,999,999,999,999.99');
  });
});

describe('The deal list', () => {
  it('is reached from the navigation, and shows everything about a deal', async () => {
    api.addDeal(harbor, 'Annual contract', {
      value: '1250.50',
      stage: 'proposal',
      probability: 60,
      expectedCloseDate: '2027-02-28',
      assignedTo: ada.id,
    });
    const tab = openAs(ada, '/o/alpha/overview');
    await title(tab, 'Alpha');
    await tab.user.click(tab.screen.getAllByRole('link', { name: 'Deals' })[0] as HTMLElement);
    await title(tab, 'Deals');
    await tab.screen.findByText('1 deal', { selector: '[role=status]' });
    await tab.screen.findByRole('cell', { name: 'You' });
    const cells = tab.screen.getAllByRole('cell').map((cell) => cell.textContent);
    expect(cells[0]).toMatch(/^Annual contractHarbor Freight/);
    expect(cells.slice(1)).toEqual(['$1,250.50', 'Proposal', '60%', 'Feb 28, 2027', 'You']);
  });

  it('searches, filters and sorts, and uses the same filters for the totals', async () => {
    const lake = api.addCustomer(organization, 'Lakeside');
    api.addDeal(harbor, 'Birch', { stage: 'proposal' });
    api.addDeal(lake, 'Alder', { stage: 'proposal', assignedTo: ada.id });
    api.addDeal(lake, 'Cedar');
    const tab = openAs(ada);
    await tab.screen.findByText('3 deals', { selector: 'p' });
    await tab.user.type(tab.screen.getByLabelText('Search'), 'lake');
    await tab.screen.findByText('2 deals', { selector: 'p' });
    await tab.user.selectOptions(tab.screen.getByLabelText('Stage'), 'Proposal');
    await tab.screen.findByText('1 deal', { selector: 'p' });
    await tab.user.selectOptions(tab.screen.getByLabelText('Assigned to'), 'You');
    await tab.user.selectOptions(tab.screen.getByLabelText('Sort by'), 'Value, highest');
    const filters = { search: 'lake', stage: 'proposal', assignedTo: 'me' };
    await waitFor(() =>
      expect(lastQuery()).toEqual({
        ...filters,
        sort: 'value',
        order: 'desc',
        page: '1',
        pageSize: '25',
      }),
    );
    expect(lastQuery('GET /deals/summary')).toEqual(filters);

    await tab.user.selectOptions(tab.screen.getByLabelText('Stage'), 'Closed Won');
    await tab.screen.findByRole('heading', { name: 'No deal matches' });
    await click(tab, 'button', 'Clear search and filters');
    await tab.screen.findByText('3 deals', { selector: 'p' });
  });

  it('finds a customer by typing, with the keyboard alone', async () => {
    const lake = api.addCustomer(organization, 'Lakeside');
    api.addDeal(harbor, 'Birch');
    api.addDeal(lake, 'Alder');
    const tab = openAs(ada);
    await tab.screen.findByText('2 deals', { selector: 'p' });
    const field = tab.screen.getByRole<HTMLInputElement>('combobox', { name: 'Customer' });
    await tab.user.type(field, 'zzz');
    await tab.screen.findByText('No customer matches.');
    await tab.user.keyboard('{Escape}');
    expect(field.value).toBe('');
    await tab.user.type(field, 'lake');
    await tab.screen.findByRole('option', { name: 'Lakeside' });
    await tab.user.keyboard('{ArrowDown}');
    expect(field.getAttribute('aria-activedescendant')).toBe(
      tab.screen.getByRole('option', { name: 'Lakeside' }).id,
    );
    await tab.user.keyboard('{Enter}');
    await tab.screen.findByText('1 deal', { selector: 'p' });
    expect(lastQuery()?.['customerId']).toBe(lake.id);
    await waitFor(() => expect(field.value).toBe('Lakeside'));
    await tab.user.clear(field);
    await tab.screen.findByText('2 deals', { selector: 'p' });
  });

  it('applies close dates and amounts together, once they make sense', async () => {
    api.addDeal(harbor, 'Small', { value: '10.00', expectedCloseDate: '2027-03-01' });
    api.addDeal(harbor, 'Large', { value: '900.00', expectedCloseDate: '2027-03-01' });
    const tab = openAs(ada);
    await tab.screen.findByText('2 deals', { selector: 'p' });
    const before = api.count('GET /deals');
    await tab.user.type(tab.screen.getByLabelText('Value from'), '1,000');
    await click(tab, 'button', 'Apply');
    await tab.screen.findByText(/Enter an amount like/);
    await tab.user.clear(tab.screen.getByLabelText('Value from'));
    await tab.user.type(tab.screen.getByLabelText('Value from'), '100');
    await click(tab, 'button', 'Apply');
    await tab.screen.findByText('Choose the currency of these amounts.');
    fireEvent.change(tab.screen.getByLabelText('Expected close from'), {
      target: { value: '2027-02-01' },
    });
    expect(api.count('GET /deals')).toBe(before);
    await tab.user.selectOptions(tab.screen.getByLabelText('Currency'), 'USD');
    await click(tab, 'button', 'Apply');
    await tab.screen.findByText('1 deal', { selector: 'p' });
    expect(lastQuery()).toMatchObject({
      currency: 'USD',
      minValue: '100',
      expectedCloseFrom: '2027-02-01',
    });
    await tab.screen.findByText('Close date and value (3 set)');
  });

  it('turns pages, and asks for the first page when the filters change', async () => {
    for (let index = 0; index < 30; index += 1) api.addDeal(harbor, `Deal ${index}`);
    const tab = openAs(ada);
    await tab.screen.findByText('1 to 25 of 30');
    await click(tab, 'button', 'Next');
    await tab.screen.findByText('26 to 30 of 30');
    await tab.user.selectOptions(tab.screen.getByLabelText('Assigned to'), 'Nobody');
    await tab.screen.findByText('1 to 25 of 30');
    expect(api.callsTo('GET /deals').map(({ query }) => query['page'])).toEqual(['1', '2', '1']);
  });

  it('ignores nonsense in the address', async () => {
    api.addDeal(harbor, 'Only');
    const nonsense =
      'stage=won&sort=createdBy&minValue=5&currency=XXX&expectedCloseTo=2027-02-31&page=-1&customerId=%25';
    const tab = openAs(ada, `${LIST}?${nonsense}`);
    await tab.screen.findByRole('link', { name: 'Only' });
    expect(lastQuery()).toEqual({ sort: 'createdAt', order: 'desc', page: '1', pageSize: '25' });
  });

  it('shows loading, then a failure with a retry, then the empty state', async () => {
    const held = api.hold('GET /deals');
    const first = openAs(ada);
    await first.screen.findByText('Loading deals…');
    expect(first.screen.queryByRole('heading', { name: 'No deals yet' })).toBeNull();
    held.release();
    await first.screen.findByRole('heading', { name: 'No deals yet' });
    first.unmount();
    api.overrides.set('GET /deals', failure(400, 'BAD_REQUEST'));
    const second = openApp(api, LIST);
    await second.screen.findByRole('heading', { name: 'The deals did not load' });
    api.overrides.clear();
    await click(second, 'button', 'Try again');
    await second.screen.findByRole('heading', { name: 'No deals yet' });
    expect(second.screen.getAllByRole('link', { name: 'Create deal' })).toHaveLength(2);
  });

  it('refuses to show deals of another organization', async () => {
    const other = api.addOrganization('Other', [[max, 'owner']]);
    const foreign = api.addDeal(api.addCustomer(other, 'X'), 'Foreign Secret');
    const deal = { ...foreign, customer: { id: 'x', name: 'X' }, contact: null };
    api.overrides.set('GET /deals', () => ({
      status: 200,
      body: { deals: [deal], pagination: { page: 1, pageSize: 25, total: 1, totalPages: 1 } },
    }));
    const tab = openAs(ada);
    await tab.screen.findByRole('heading', { name: 'The deals did not load' });
    expect(tab.screen.queryByText('Foreign Secret')).toBeNull();
  });
});

describe('The totals', () => {
  it('keeps currencies, and open and closed deals, apart', async () => {
    api.addDeal(harbor, 'A', { value: '1000.00', probability: 50 });
    api.addDeal(harbor, 'B', { value: '200.50', probability: 10 });
    api.addDeal(harbor, 'C', { value: '70.00', stage: 'closed_won' });
    api.addDeal(harbor, 'D', { value: '30.00', stage: 'closed_lost' });
    api.addDeal(harbor, 'E', { value: '5.00', currency: 'EUR', probability: 100 });
    const tab = openAs(ada);
    const figures = async (currency: string) => {
      const region = await tab.screen.findByRole('region', { name: `Totals in ${currency}` });
      return within(region)
        .getAllByRole('definition')
        .map(({ textContent }) => textContent);
    };
    expect(await figures('USD')).toEqual([
      '$1,200.502 deals',
      '$520.05Value × probability',
      '$701 deal',
      '$301 deal',
    ]);
    expect(await figures('EUR')).toEqual([
      '€51 deal',
      '€5Value × probability',
      '€00 deals',
      '€00 deals',
    ]);
  });

  it('does not take the list along when it fails', async () => {
    api.addDeal(harbor, 'Birch');
    api.overrides.set('GET /deals/summary', failure(400, 'BAD_REQUEST'));
    const tab = openAs(ada);
    await tab.screen.findByRole('heading', { name: 'The totals did not load' });
    await tab.screen.findByRole('link', { name: 'Birch' });
  });
});

describe('Creating and editing deals', () => {
  it('checks the form, offers only contacts of the customer, and creates the deal', async () => {
    const lake = api.addCustomer(organization, 'Lakeside');
    const ida = api.addContact(harbor, 'Ida', 'Berg');
    api.addContact(lake, 'Otto', 'Lund');
    const tab = openAs(ada, `${LIST}/new`);
    await title(tab, 'Create a deal');
    await click(tab, 'button', 'Create deal');
    await tab.screen.findByText('Enter a title.');
    await tab.screen.findByText('Choose a customer from the list.');
    await tab.screen.findByText(/Enter an amount like/);
    expect(api.count('POST /deals')).toBe(0);

    await tab.user.type(tab.screen.getByLabelText('Title'), 'Annual contract');
    const contacts = tab.screen.getByLabelText<HTMLSelectElement>('Contact (optional)');
    const choices = () => [...contacts.options].map(({ text }) => text);
    expect(choices()).toEqual(['Nobody']);
    await pick(tab, 'lake', /Lakeside/);
    await waitFor(() => expect(choices()).toEqual(['Nobody', 'Otto Lund']));
    await tab.user.selectOptions(contacts, 'Otto Lund');
    // Another customer: the contact of the first one must not stay chosen.
    await pick(tab, 'harbor', /Harbor/);
    await waitFor(() => expect(choices()).toEqual(['Nobody', 'Ida Berg']));
    expect(contacts.value).toBe('');
    await tab.user.selectOptions(contacts, 'Ida Berg');
    await tab.user.type(tab.screen.getByLabelText('Value'), '1250.50');
    await tab.user.selectOptions(tab.screen.getByLabelText('Currency'), 'EUR');
    await tab.user.selectOptions(tab.screen.getByLabelText('Stage'), 'Proposal');
    const probability = tab.screen.getByLabelText<HTMLInputElement>('Probability in percent');
    expect(probability.value).toBe('50');
    await tab.user.clear(probability);
    await tab.user.type(probability, '101');
    await click(tab, 'button', 'Create deal');
    await tab.screen.findByText('Enter a whole number from 0 to 100.');
    await tab.user.clear(probability);
    await tab.user.type(probability, '65');
    fireEvent.change(tab.screen.getByLabelText('Expected close date (optional)'), {
      target: { value: '2027-02-28' },
    });
    await tab.user.selectOptions(tab.screen.getByLabelText('Assigned to'), 'You');
    await click(tab, 'button', 'Create deal');
    await title(tab, 'Annual contract');
    await tab.screen.findByText('Annual contract was created.');
    expect(api.callsTo('POST /deals')[0]?.body).toEqual({
      title: 'Annual contract',
      customerId: harbor.id,
      contactId: ida.id,
      value: '1250.50',
      currency: 'EUR',
      stage: 'proposal',
      probability: 65,
      expectedCloseDate: '2027-02-28',
      assignedTo: ada.id,
    });
  });

  it('starts with the customer that the list was limited to', async () => {
    const tab = openAs(ada, `${LIST}?customerId=${harbor.id}`);
    await tab.user.click(
      (await tab.screen.findAllByRole('link', { name: 'Create deal' }))[0] as HTMLElement,
    );
    await tab.screen.findByDisplayValue('Harbor Freight');
    await tab.user.type(tab.screen.getByLabelText('Title'), 'Quick');
    await tab.user.type(tab.screen.getByLabelText('Value'), '5');
    await click(tab, 'button', 'Create deal');
    await title(tab, 'Quick');
    expect(api.callsTo('POST /deals')[0]?.body).toEqual({
      title: 'Quick',
      customerId: harbor.id,
      value: '5',
    });
  });

  it('sends only what was changed, and keeps the contact', async () => {
    const ida = api.addContact(harbor, 'Ida', 'Berg');
    const deal = api.addDeal(harbor, 'Old', {
      contactId: ida.id,
      description: 'Text',
      assignedTo: max.id,
    });
    const tab = openAs(ada, `${LIST}/${deal.id}`);
    await click(tab, 'link', 'Edit deal');
    await title(tab, 'Edit Old');
    await tab.screen.findByDisplayValue('Harbor Freight');
    expect(tab.screen.getByLabelText<HTMLSelectElement>('Contact (optional)').value).toBe(ida.id);
    await tab.user.clear(tab.screen.getByLabelText('Description (optional)'));
    await tab.user.selectOptions(await tab.screen.findByLabelText('Assigned to'), 'Nobody');
    await click(tab, 'button', 'Save changes');
    await tab.screen.findByText('The changes were saved.');
    expect(api.callsTo(`PATCH /deals/${deal.id}`)[0]?.body).toEqual({
      description: null,
      assignedTo: null,
    });
    expect(tab.screen.getByText('Ida Berg')).toBeTruthy();
  });

  it('gives up the contact when the deal moves to another customer', async () => {
    const lake = api.addCustomer(organization, 'Lakeside');
    const ida = api.addContact(harbor, 'Ida', 'Berg');
    const deal = api.addDeal(harbor, 'Deal', { contactId: ida.id });
    const tab = openAs(ada, `${LIST}/${deal.id}/edit`);
    await tab.screen.findByDisplayValue('Harbor Freight');
    await pick(tab, 'lake', /Lakeside/);
    await click(tab, 'button', 'Save changes');
    await tab.screen.findByText('The changes were saved.');
    expect(api.callsTo(`PATCH /deals/${deal.id}`)[0]?.body).toEqual({
      customerId: lake.id,
      contactId: null,
    });
  });

  it('asks for the closing day instead of a probability when closing', async () => {
    const deal = api.addDeal(harbor, 'Deal');
    const tab = openAs(ada, `${LIST}/${deal.id}/edit`);
    await tab.user.selectOptions(await tab.screen.findByLabelText('Stage'), 'Closed Lost');
    expect(tab.screen.queryByLabelText('Probability in percent')).toBeNull();
    expect(tab.screen.getByLabelText<HTMLInputElement>('Closed on').value).toBe(today());
    await click(tab, 'button', 'Save changes');
    await tab.screen.findByText('The changes were saved.');
    expect(api.callsTo(`PATCH /deals/${deal.id}`)[0]?.body).toEqual({
      stage: 'closed_lost',
      actualCloseDate: today(),
    });
  });

  it('keeps the input and shows why when the API refuses', async () => {
    const deal = api.addDeal(harbor, 'Deal');
    const tab = openAs(ada, `${LIST}/${deal.id}/edit`);
    await tab.user.type(await tab.screen.findByLabelText('Title'), ' 2');
    const fieldErrors = { contactId: ['Choose a contact of the selected customer'] };
    const route = `PATCH /deals/${deal.id}`;
    api.overrides.set(route, failure(400, 'VALIDATION_ERROR', { fieldErrors }));
    await click(tab, 'button', 'Save changes');
    await tab.screen.findByText('Choose a contact of the selected customer');
    api.overrides.set(route, () => Promise.reject(new TypeError('offline')));
    await click(tab, 'button', 'Save changes');
    await tab.screen.findByText(/could not be reached/);
    expect(tab.screen.getByLabelText<HTMLInputElement>('Title').value).toBe('Deal 2');
  });
});

describe('The deal page', () => {
  it('shows the details, and links to the customer', async () => {
    const deal = api.addDeal(harbor, 'Annual contract', {
      description: 'Three sites',
      stage: 'closed_won',
      createdBy: 'user-gone',
    });
    const tab = openAs(ada, `${LIST}/${deal.id}`);
    await title(tab, 'Annual contract');
    for (const text of ['$100', '100%', 'Jun 30, 2026', 'Three sites', 'Created in Closed Won']) {
      expect(tab.screen.getByText(text)).toBeTruthy();
    }
    expect(tab.screen.getByText(/Someone who is no longer here/)).toBeTruthy();
    await click(tab, 'link', 'Harbor Freight');
    await title(tab, 'Harbor Freight');
    await click(tab, 'link', 'Show deals');
    await tab.screen.findByRole('link', { name: 'Annual contract' });
    expect(lastQuery()?.['customerId']).toBe(harbor.id);
  });

  it('moves the deal, records it, and asks for the date before closing', async () => {
    const deal = api.addDeal(harbor, 'Deal');
    const tab = openAs(ada, `${LIST}/${deal.id}`);
    const route = `PATCH /deals/${deal.id}/stage`;
    await tab.user.selectOptions(await tab.screen.findByLabelText('Move to'), 'Qualified');
    await tab.screen.findByText('Moved to Qualified.');
    await tab.screen.findByText('Lead to Qualified');
    await tab.user.selectOptions(tab.screen.getByLabelText('Move to'), 'Closed Won');
    const question = await tab.screen.findByRole('form', { name: 'Move Deal to Closed Won?' });
    expect(document.activeElement).toBe(question);
    expect(api.count(route)).toBe(1);
    await tab.user.keyboard('{Escape}');
    expect(tab.screen.getByLabelText<HTMLSelectElement>('Move to').value).toBe('qualified');

    await tab.user.selectOptions(tab.screen.getByLabelText('Move to'), 'Closed Won');
    fireEvent.change(tab.screen.getByLabelText('Closed on'), { target: { value: '2026-07-02' } });
    await click(tab, 'button', 'Close deal');
    await tab.screen.findByText('Qualified to Closed Won');
    expect(api.callsTo(route).map(({ body }) => body)).toEqual([
      { stage: 'qualified' },
      { stage: 'closed_won', actualCloseDate: '2026-07-02' },
    ]);
  });

  it('explains a deal that does not exist or belongs to another organization', async () => {
    const other = api.addOrganization('Other', [[max, 'owner']]);
    const foreign = api.addDeal(api.addCustomer(other, 'X'), 'Foreign');
    for (const path of [foreign.id, 'unknown', `${foreign.id}/edit`]) {
      const tab = openAs(ada, `${LIST}/${path}`);
      await tab.screen.findByRole('heading', { name: 'This deal does not exist' });
      tab.unmount();
    }
  });

  it('asks before deleting', async () => {
    const deal = api.addDeal(harbor, 'Deal');
    const tab = openAs(ada, `${LIST}/${deal.id}`);
    await click(tab, 'button', 'Delete deal');
    await tab.screen.findByRole('group', { name: 'Delete Deal?' });
    expect(api.count(`DELETE /deals/${deal.id}`)).toBe(0);
    await click(tab, 'button', 'Delete deal');
    await tab.screen.findByText('Deal was deleted.');
    await tab.screen.findByRole('heading', { name: 'No deals yet' });
  });
});

describe('The pipeline', () => {
  it('has one column per stage, with the deals and their number', async () => {
    DEAL_STAGES.forEach((stage) =>
      api.addDeal(harbor, `In ${DEAL_STAGE_LABELS[stage]}`, { stage, assignedTo: ada.id }),
    );
    const tab = openAs(ada);
    await click(tab, 'link', 'Pipeline');
    for (const stage of DEAL_STAGES) {
      const label = DEAL_STAGE_LABELS[stage];
      const region = await column(tab, label);
      expect(region.getAttribute('aria-label')).toBe(`${label}, 1`);
      const card = within(region).getByRole('listitem');
      await waitFor(() => expect(card.textContent).toContain('You'));
      expect(card.textContent).toMatch(/^In .*Harbor Freight\$100 at \d+%No close date yet/);
    }
  });

  it('moves a deal with the list of stages on its card', async () => {
    const deal = api.addDeal(harbor, 'Birch');
    const tab = openAs(ada, BOARD);
    await tab.user.selectOptions(await tab.screen.findByLabelText('Stage of Birch'), 'Proposal');
    const message = await tab.screen.findByText('Birch is now in Proposal.');
    expect(document.activeElement).toBe(message);
    within(await column(tab, 'Proposal')).getByRole('link', { name: 'Birch' });
    expect(within(await column(tab, 'Lead')).queryByRole('link')).toBeNull();
    expect(deal.stage).toBe('proposal');
  });

  it('moves a deal by dragging, and asks before closing it', async () => {
    const deal = api.addDeal(harbor, 'Birch');
    const tab = openAs(ada, BOARD);
    const drag = async (from: string, to: string) => {
      const card = within(await column(tab, from)).getByRole('listitem');
      const target = await column(tab, to);
      fireEvent.dragStart(card);
      fireEvent.dragOver(target);
      fireEvent.drop(target);
      fireEvent.dragEnd(card);
    };
    await tab.screen.findByRole('link', { name: 'Birch' });
    await drag('Lead', 'Negotiation');
    await tab.screen.findByText('Birch is now in Negotiation.');
    await drag('Negotiation', 'Closed Lost');
    await tab.screen.findByRole('form', { name: 'Move Birch to Closed Lost?' });
    expect(deal.stage).toBe('negotiation');
    await click(tab, 'button', 'Close deal');
    await tab.screen.findByText('Birch is now in Closed Lost.');
    expect(deal.stage).toBe('closed_lost');
  });

  it('shows a refusal, and the deal where it really is', async () => {
    const deal = api.addDeal(harbor, 'Birch', { assignedTo: max.id });
    const tab = openAs(max, BOARD);
    const stages = await tab.screen.findByLabelText('Stage of Birch');
    deal.assignedTo = ada.id;
    await tab.user.selectOptions(stages, 'Proposal');
    expect((await tab.screen.findByRole('alert')).textContent).toMatch(/assigned to you/);
    within(await column(tab, 'Lead')).getByRole('link', { name: 'Birch' });
    await waitFor(() => expect(tab.screen.queryByLabelText('Stage of Birch')).toBeNull());
  });

  it('keeps the filters, except the stage, and links to what does not fit', async () => {
    for (let index = 0; index < 27; index += 1) api.addDeal(harbor, `Deal ${index}`);
    const tab = openAs(ada, `${LIST}?stage=lead&search=deal`);
    await tab.screen.findByText('27 deals', { selector: 'p' });
    await click(tab, 'link', 'Pipeline');
    await column(tab, 'Closed Won');
    expect(tab.screen.queryByLabelText('Stage')).toBeNull();
    expect(lastQuery('GET /deals/summary')).toEqual({ search: 'deal' });
    await click(tab, 'link', 'Show all 27');
    await tab.screen.findByText('1 to 25 of 27');
    // These two filters came from the address, so they show what the link carried.
    expect(tab.screen.getByLabelText<HTMLSelectElement>('Stage').value).toBe('lead');
    expect(tab.screen.getByLabelText<HTMLInputElement>('Search').value).toBe('deal');
  });
});

describe('What each role is offered', () => {
  const offered = async (
    role: Role,
    stage: 'proposal' | 'closed_won' | 'closed_lost',
    own = true,
  ) => {
    organization.members.set(max.id, role);
    const deal = api.addDeal(harbor, 'Birch', { stage, assignedTo: own ? max.id : ada.id });
    const tab = openAs(max, `${LIST}/${deal.id}`);
    await title(tab, 'Birch');
    const result = [
      ['edit', tab.screen.queryByRole('link', { name: 'Edit deal' })],
      ['move', tab.screen.queryByLabelText('Move to')],
      ['delete', tab.screen.queryByRole('button', { name: 'Delete deal' })],
    ].flatMap(([name, element]) => (element ? [name] : []));
    tab.unmount();
    return result;
  };

  it('follows the rules of the API', async () => {
    expect(await offered('viewer', 'proposal')).toEqual([]);
    expect(await offered('member', 'proposal')).toEqual(['edit', 'move']);
    expect(await offered('member', 'proposal', false)).toEqual([]);
    expect(await offered('member', 'closed_lost')).toEqual(['edit']);
    expect(await offered('manager', 'proposal', false)).toEqual(['edit', 'move', 'delete']);
    expect(await offered('manager', 'closed_lost', false)).toEqual(['edit', 'move', 'delete']);
    expect(await offered('manager', 'closed_won', false)).toEqual(['edit']);
    expect(await offered('admin', 'closed_won', false)).toEqual(['edit', 'move', 'delete']);
  });

  it('lets viewers only read, on the board and by address as well', async () => {
    organization.members.set(max.id, 'viewer');
    const deal = api.addDeal(harbor, 'Birch', { assignedTo: max.id });
    const tab = openAs(max, BOARD);
    const card = (await tab.screen.findByRole('link', { name: 'Birch' })).closest('li');
    expect(card?.getAttribute('draggable')).toBe('false');
    expect(tab.screen.queryByLabelText('Stage of Birch')).toBeNull();
    expect(tab.screen.queryByRole('link', { name: 'Create deal' })).toBeNull();
    tab.unmount();
    await openApp(api, `${LIST}/new`).screen.findByRole('heading', { name: /but not create them/ });
    await openApp(api, `${LIST}/${deal.id}/edit`).screen.findByRole('heading', {
      name: 'You can view Birch, but not edit it',
    });
  });

  it('assigns what members create to them, and does not let them choose', async () => {
    const tab = openAs(max, `${LIST}/new?customerId=${harbor.id}`);
    await tab.screen.findByText(/will be assigned to you/);
    expect(tab.screen.queryByLabelText('Assigned to')).toBeNull();
  });

  it('shows members the stage of their closed deals without a choice', async () => {
    const deal = api.addDeal(harbor, 'Birch', { stage: 'closed_won', assignedTo: max.id });
    const tab = openAs(max, `${LIST}/${deal.id}/edit`);
    await tab.screen.findByText(/The stage is Closed Won/);
    expect(tab.screen.queryByLabelText('Stage')).toBeNull();
    await tab.user.type(tab.screen.getByLabelText('Title'), '!');
    await click(tab, 'button', 'Save changes');
    await tab.screen.findByText('The changes were saved.');
    expect(api.callsTo(`PATCH /deals/${deal.id}`)[0]?.body).toEqual({ title: 'Birch!' });
  });
});
