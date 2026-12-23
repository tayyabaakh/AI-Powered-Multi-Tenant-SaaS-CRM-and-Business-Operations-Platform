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
beforeEach(() => {
  api = new FakeApi();
  ada = api.addAccount('Ada');
  max = api.addAccount('Max');
  organization = api.addOrganization('Alpha', [
    [ada, 'owner'],
    [max, 'viewer'],
  ]);
});

const HOME = '/o/alpha/dashboard';
const openAs = (account: Account, path = HOME): Tab => {
  api.startSession(account);
  return openApp(api, path);
};
const inHours = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
const figures = async (tab: Tab): Promise<Record<string, string>> => {
  const region = await tab.screen.findByRole('region', { name: 'Figures' });
  const terms = within(region.querySelector('dl') as HTMLElement).getAllByRole('term');
  return Object.fromEntries(
    terms.map((term) => [
      term.textContent ?? '',
      term.parentElement?.querySelector('dd')?.textContent ?? '',
    ]),
  );
};
const lastQuery = (part = 'overview') => api.callsTo(`GET /dashboard/${part}`).at(-1)?.query;

/** Two currencies, every kind of activity. */
function addRecords() {
  const harbor = api.addCustomer(organization, 'Harbor Freight', { assignedTo: ada.id });
  const lake = api.addCustomer(organization, 'Lakeside');
  api.addContact(harbor, 'Ida', 'Berg');
  api.addDeal(harbor, 'Contract', { value: '1000.50', stage: 'proposal', assignedTo: ada.id });
  api.addDeal(harbor, 'Extension', { value: '500.00', stage: 'lead' });
  api.addDeal(lake, 'Refit', { value: '700.00', stage: 'lead', currency: 'EUR' });
  api.addDeal(lake, 'Won one', { value: '300.00', stage: 'closed_won' });
  api.addActivity(harbor, 'Late call', { dueAt: inHours(-30), assignedTo: ada.id });
  api.addActivity(harbor, 'Next visit', { dueAt: inHours(30) });
  api.addActivity(lake, 'Sent offer', { status: 'completed', completedAt: inHours(-1) });
  return { harbor, lake };
}

describe('The dashboard', () => {
  it('shows the figures, with money per currency and never added together', async () => {
    addRecords();
    const tab = openAs(ada, '/');
    await tab.screen.findByRole('heading', { level: 1, name: 'Dashboard' });
    expect(await figures(tab)).toEqual({
      Customers: '2',
      Contacts: '1',
      'Overdue activities': '1',
      'Upcoming activities': '1',
      Deals: '4',
      'Open deals': '3',
      'Won deals': '1',
      'Lost deals': '0',
    });
    const usd = tab.screen.getByRole('region', { name: 'Totals in USD' }).textContent;
    expect(usd).toContain('$1,500.50');
    expect(usd).toContain('$550.25');
    const eur = tab.screen.getByRole('region', { name: 'Totals in EUR' }).textContent;
    expect(eur).toContain('€700');
    expect(tab.screen.queryByText(/2,200\.5/)).toBeNull();
  });

  it('shows each open stage in one currency at a time', async () => {
    addRecords();
    const tab = openAs(ada);
    const table = await tab.screen.findByRole('table', { name: 'Open deals in USD by stage' });
    const rows = () =>
      within(tab.screen.getByRole('table'))
        .getAllByRole('row')
        .slice(1)
        .map((row) => row.textContent);
    expect(rows()).toEqual([
      'Lead1$500$50',
      'Qualified0$0$0',
      'Proposal1$1,000.50$500.25',
      'Negotiation0$0$0',
    ]);
    const bars = [...table.querySelectorAll<HTMLElement>('td div')].map((bar) => bar.style.width);
    expect(bars[2]).toBe('100%');
    expect(parseFloat(bars[0] ?? '')).toBeCloseTo(49.98, 1);
    await tab.user.selectOptions(tab.screen.getByLabelText('Currency'), 'EUR');
    expect(rows()[0]).toBe('Lead1€700€70');
  });

  it('gives a win rate only when there are enough closed deals', async () => {
    const { harbor } = addRecords();
    const tab = openAs(ada);
    const closed = await tab.screen.findByRole('region', { name: 'Closed deals' });
    within(closed).getByText('Not shown');
    within(closed).getByText(/from 5 closed deals on/);
    tab.unmount();
    for (let index = 0; index < 4; index += 1) {
      api.addDeal(harbor, `Lost ${index}`, { stage: 'closed_lost' });
    }
    const second = openAs(ada);
    await second.screen.findByText('20%');
  });

  it('lists what is due and what is new, with links to the records', async () => {
    addRecords();
    const tab = openAs(ada);
    const inList = async (name: string, link: string) =>
      within(await tab.screen.findByRole('region', { name })).findByRole('link', { name: link });
    await inList('Overdue activities', 'Late call');
    await inList('Upcoming activities', 'Next visit');
    await inList('Completed activities', 'Sent offer');
    await inList('New customers', 'Lakeside');
    await inList('Last changed deals', 'Refit');
    await tab.user.click(await inList('Overdue activities', 'Late call'));
    await tab.screen.findByRole('heading', { level: 1, name: 'Late call' });
  });

  it('links to lists that show the same records', async () => {
    addRecords();
    const tab = openAs(ada, `${HOME}?assignedTo=me`);
    await waitFor(async () => expect((await figures(tab))['Overdue activities']).toBe('1'));
    await tab.user.click(tab.screen.getByRole('link', { name: 'Overdue activities' }));
    await tab.screen.findByRole('heading', { level: 1, name: 'Activities' });
    await tab.screen.findByText('1 activity');
    expect(api.callsTo('GET /activities').at(-1)?.query).toMatchObject({
      due: 'overdue',
      assignedTo: 'me',
    });
    tab.unmount();
    // The lists cannot show what was added in a period, so there is no link to them then.
    const second = openAs(ada, `${HOME}?period=year`);
    await second.screen.findByRole('link', { name: 'Overdue activities' });
    expect(second.screen.queryByRole('link', { name: 'Won deals' })).toBeNull();
  });

  it('applies every filter to every part', async () => {
    addRecords();
    const tab = openAs(ada);
    await figures(tab);
    await tab.user.selectOptions(tab.screen.getByLabelText('Assigned to'), 'You');
    await tab.user.selectOptions(tab.screen.getByLabelText('Deal stage'), 'Proposal');
    await tab.user.selectOptions(tab.screen.getByLabelText('Period'), 'This month');
    const [year = 0, month = 1] = today().split('-').map(Number);
    const query = {
      assignedTo: 'me',
      stage: 'proposal',
      from: new Date(year, month - 1, 1).toISOString(),
      before: new Date(year, month, 1).toISOString(),
    };
    await waitFor(() => {
      for (const part of ['overview', 'pipeline', 'recent-activity']) {
        expect(lastQuery(part)).toEqual(query);
      }
    });
    await tab.user.click(tab.screen.getByRole('button', { name: 'Clear filters' }));
    await waitFor(async () => expect((await figures(tab))['Deals']).toBe('4'));
  });

  it('takes custom dates, and refuses reversed ones', async () => {
    addRecords();
    const tab = openAs(ada);
    await figures(tab);
    await tab.user.selectOptions(tab.screen.getByLabelText('Period'), 'Custom dates');
    fireEvent.change(tab.screen.getByLabelText('Period from'), { target: { value: '2026-06-01' } });
    fireEvent.change(tab.screen.getByLabelText('Period to'), { target: { value: '2026-05-01' } });
    await tab.user.click(tab.screen.getByRole('button', { name: 'Apply' }));
    await tab.screen.findByText('Choose a day on or after the first one.');
    fireEvent.change(tab.screen.getByLabelText('Period to'), { target: { value: '2026-06-30' } });
    await tab.user.click(tab.screen.getByRole('button', { name: 'Apply' }));
    await waitFor(() =>
      expect(lastQuery()).toEqual({
        from: startOfDay('2026-06-01'),
        before: startOfDay('2026-07-01'),
      }),
    );
  });

  it('is up to date after a change elsewhere', async () => {
    const { harbor } = addRecords();
    const tab = openAs(ada);
    expect((await figures(tab))['Overdue activities']).toBe('1');
    await goTo(tab, 'Activities');
    await tab.user.click(await tab.screen.findByRole('button', { name: 'Complete Late call' }));
    await tab.screen.findByText('Late call is completed.');
    await goTo(tab, 'Dashboard');
    await waitFor(async () => expect((await figures(tab))['Overdue activities']).toBe('0'));
    expect(harbor.organizationId).toBe(organization.id);
  });

  it('starts an empty organization with its first customer', async () => {
    const tab = openAs(ada);
    await tab.screen.findByRole('heading', { name: 'Your first customer starts everything here' });
    tab.screen.getByRole('link', { name: 'Add customer' });
    tab.unmount();
    const viewer = openAs(max);
    await viewer.screen.findByRole('heading', {
      name: 'Your first customer starts everything here',
    });
    expect(viewer.screen.queryByRole('link', { name: 'Add customer' })).toBeNull();
  });

  it('keeps the other parts when one fails, and offers a retry', async () => {
    addRecords();
    api.overrides.set('GET /dashboard/pipeline', () => ({
      status: 400,
      body: { error: { code: 'BAD_REQUEST', message: 'x' } },
    }));
    const tab = openAs(ada);
    await tab.screen.findByRole('heading', { name: 'The pipeline did not load' });
    expect((await figures(tab))['Customers']).toBe('2');
    api.overrides.clear();
    await tab.user.click(tab.screen.getByRole('button', { name: 'Try again' }));
    await tab.screen.findByRole('table', { name: 'Open deals in USD by stage' });
  });

  it('shows loading, and nothing any more once the access has ended', async () => {
    addRecords();
    const held = api.hold('GET /dashboard/overview');
    const tab = openAs(ada);
    await tab.screen.findByText('Loading the figures…');
    held.release();
    await figures(tab);
    tab.unmount();
    api.overrides.set('GET /dashboard/overview', () => ({
      status: 403,
      body: { error: { code: 'ORG_ACCESS_DENIED', message: 'x' } },
    }));
    const denied = openAs(ada);
    await denied.screen.findByRole('heading', { name: 'You cannot open this organization' });
    expect(denied.screen.queryByText('Harbor Freight')).toBeNull();
  });
});
