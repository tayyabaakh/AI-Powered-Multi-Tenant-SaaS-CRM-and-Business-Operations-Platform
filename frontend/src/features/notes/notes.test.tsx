import { waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { FakeApi } from '../../test/fake-api';
import { openApp } from '../../test/render-app';

type Tab = ReturnType<typeof openApp>;
type Account = ReturnType<FakeApi['addAccount']>;

let api: FakeApi;
let ada: Account;
let max: Account;
let organization: ReturnType<FakeApi['addOrganization']>;
let harbor: ReturnType<FakeApi['addCustomer']>;
let deal: ReturnType<FakeApi['addDeal']>;
beforeEach(() => {
  api = new FakeApi();
  ada = api.addAccount('Ada');
  max = api.addAccount('Max');
  organization = api.addOrganization('Alpha', [
    [ada, 'manager'],
    [max, 'member'],
  ]);
  harbor = api.addCustomer(organization, 'Harbor Freight');
  deal = api.addDeal(harbor, 'Annual contract');
});

const openAs = (account: Account, path = `/o/alpha/customers/${harbor.id}`): Tab => {
  api.startSession(account);
  return openApp(api, path);
};
const notes = async (tab: Tab) => within(await tab.screen.findByRole('region', { name: 'Notes' }));
const click = async (tab: Tab, name: string | RegExp) =>
  tab.user.click(await tab.screen.findByRole('button', { name }));
const lastBody = (route: string) => api.callsTo(route).at(-1)?.body;

describe('Notes', () => {
  it('are shown on the customer, newest first, with the author and the deal', async () => {
    api.addNote(harbor, max, 'Prefers calls\nin the morning');
    api.addNote(harbor, ada, 'Wants a discount', { title: 'Price', dealId: deal.id });
    const tab = openAs(ada);
    const section = await notes(tab);
    await section.findByRole('heading', { name: 'Price' });
    const articles = section.getAllByRole('article');
    expect(articles).toHaveLength(2);
    await waitFor(() => expect(articles[0]?.textContent).toMatch(/You, .*about Annual contract/));
    expect(articles[1]?.textContent).toMatch(/Prefers calls\nin the morningMember, joined/);
    await tab.user.click(section.getByRole('link', { name: 'Annual contract' }));
    await tab.screen.findByRole('heading', { level: 1, name: 'Annual contract' });
    await (await notes(tab)).findByText('Wants a discount');
    expect(tab.screen.queryByText(/Prefers calls/)).toBeNull();
  });

  it('are added after a check, and belong to the deal they are written on', async () => {
    const tab = openAs(max, `/o/alpha/deals/${deal.id}`);
    await click(tab, 'Add note');
    const field = await tab.screen.findByLabelText('Note');
    expect(document.activeElement).toBe(field);
    // The deal is clear here, so there is nothing to choose.
    expect(tab.screen.queryByLabelText('Deal (optional)')).toBeNull();
    await click(tab, 'Add note');
    await tab.screen.findByText('Write the note.');
    expect(api.count('POST /notes')).toBe(0);
    await tab.user.type(field, 'Call before Friday');
    await click(tab, 'Add note');
    await tab.screen.findByText('The note was added.');
    await tab.screen.findByText('Call before Friday');
    expect(document.activeElement?.textContent).toBe('Notes');
    expect(lastBody('POST /notes')).toEqual({
      content: 'Call before Friday',
      customerId: harbor.id,
      dealId: deal.id,
    });
  });

  it('can be about one of the deals of the customer', async () => {
    const tab = openAs(ada);
    await click(tab, 'Add note');
    await tab.user.type(await tab.screen.findByLabelText('Note'), 'Signed');
    await tab.user.selectOptions(await tab.screen.findByLabelText('Deal (optional)'), deal.title);
    await click(tab, 'Add note');
    await tab.screen.findByText('The note was added.');
    expect(lastBody('POST /notes')).toEqual({
      content: 'Signed',
      customerId: harbor.id,
      dealId: deal.id,
    });
  });

  it('are edited in place, sending only the changes', async () => {
    const note = api.addNote(harbor, ada, 'Old text', { title: 'Price', dealId: deal.id });
    const route = `PATCH /notes/${note.id}`;
    const tab = openAs(ada);
    await click(tab, 'Edit the note Price');
    await click(tab, 'Save note');
    await tab.screen.findByText('The note was saved.');
    expect(api.count(route)).toBe(0);
    await click(tab, 'Edit the note Price');
    const field = tab.screen.getByLabelText<HTMLTextAreaElement>('Note');
    expect(field.value).toBe('Old text');
    await tab.user.clear(tab.screen.getByLabelText('Title (optional)'));
    await tab.user.type(field, ', and more');
    await click(tab, 'Save note');
    await tab.screen.findByText('Old text, and more');
    expect(lastBody(route)).toEqual({ title: null, content: 'Old text, and more' });
  });

  it('keep what was typed when saving fails', async () => {
    const tab = openAs(ada);
    await click(tab, 'Add note');
    const field = await tab.screen.findByLabelText<HTMLTextAreaElement>('Note');
    await tab.user.type(field, 'Important');
    api.overrides.set('POST /notes', () => Promise.reject(new TypeError('offline')));
    await click(tab, 'Add note');
    await tab.screen.findByText(/could not be reached/);
    expect(field.value).toBe('Important');
  });

  it('are deleted only after a question', async () => {
    api.addNote(harbor, ada, 'Old text', { title: 'Price' });
    const tab = openAs(ada);
    await click(tab, 'Delete the note Price');
    const question = await tab.screen.findByRole('group', { name: 'Delete the note Price?' });
    expect(api.notes).toHaveLength(1);
    await tab.user.click(within(question).getByRole('button', { name: 'Delete' }));
    await tab.screen.findByText('The note was deleted.');
    await tab.screen.findByText(/No notes yet/);
    expect(api.notes).toHaveLength(0);
  });

  it('can be changed by members only if they wrote them, and never by viewers', async () => {
    api.addNote(harbor, max, 'By Max', { title: 'Mine' });
    api.addNote(harbor, ada, 'By Ada', { title: 'Theirs' });
    const tab = openAs(max);
    await tab.screen.findByRole('button', { name: 'Edit the note Mine' });
    tab.screen.getByRole('button', { name: 'Delete the note Mine' });
    expect(tab.screen.queryByRole('button', { name: /the note Theirs/ })).toBeNull();
    tab.unmount();
    organization.members.set(max.id, 'viewer');
    const viewer = openAs(max);
    await viewer.screen.findByText('By Max');
    expect(viewer.screen.queryByRole('button', { name: /note/ })).toBeNull();
  });

  it('turn pages, and explain a failure', async () => {
    for (let index = 0; index < 12; index += 1) api.addNote(harbor, ada, `Text ${index}`);
    const tab = openAs(ada);
    const section = await notes(tab);
    await section.findByText('Text 11');
    expect(section.queryByText('Text 1')).toBeNull();
    await tab.user.click(section.getByRole('button', { name: 'Next' }));
    await section.findByText('Text 1');
    tab.unmount();
    api.overrides.set('GET /notes', () => ({
      status: 400,
      body: { error: { code: 'BAD_REQUEST', message: 'x' } },
    }));
    const other = openAs(ada);
    await other.screen.findByRole('heading', { name: 'The notes did not load' });
    api.overrides.clear();
    await click(other, 'Try again');
    await other.screen.findByText('Text 11');
  });
});
