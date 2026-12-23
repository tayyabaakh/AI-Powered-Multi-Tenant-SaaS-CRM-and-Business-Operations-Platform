import { waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { FakeApi } from '../../test/fake-api';
import { findDashboard, goTo, openApp } from '../../test/render-app';
import { getOrganization, listMembers } from './organizations-api';

type Tab = ReturnType<typeof openApp>;

let api: FakeApi;
let ada: ReturnType<FakeApi['addAccount']>;
let bob: ReturnType<FakeApi['addAccount']>;
beforeEach(() => {
  api = new FakeApi();
  ada = api.addAccount('Ada');
  bob = api.addAccount('Bob');
  api.addOrganization('Alpha', [
    [ada, 'owner'],
    [bob, 'member'],
  ]);
  api.addOrganization('Beta', [[ada, 'viewer']]);
  api.addOrganization('Foreign', [[bob, 'owner']]);
  api.startSession(ada);
});

const title = (tab: Tab, name: string) => tab.screen.findByRole('heading', { level: 1, name });
const switchTo = async ({ screen, user }: Tab, name: string) => {
  await user.click(screen.getByRole('button', { name: /Switch organization/ }));
  await user.click(screen.getByRole('link', { name }));
};
const failure = (status: number, code: string) => () => ({
  status,
  body: { error: { code, message: code } },
});

describe('Choosing an organization', () => {
  it('lists only the own organizations with their roles, and opens the chosen one', async () => {
    api.addOrganization('Paused', [[ada, 'admin']], 'suspended');
    const tab = openApp(api);
    await title(tab, 'Your organizations');
    const links = (await tab.screen.findAllByRole('listitem')).map((item) => item.textContent);
    expect(links).toEqual(['AlphaFree planOwner', 'BetaFree planViewer', 'PausedSuspendedAdmin']);
    expect(tab.screen.queryByRole('link', { name: /Paused/ })).toBeNull();

    await tab.user.click(tab.screen.getByRole('link', { name: /Alpha/ }));
    await findDashboard(tab, 'Alpha');
    expect(document.activeElement?.id).toBe('main');
    await goTo(tab, 'Organization');
    await title(tab, 'Alpha');
    await tab.screen.findByText('2 people have access.');
  });

  it('does not open organizations of others, unknown ones, or suspended ones', async () => {
    api.addOrganization('Paused', [[ada, 'admin']], 'suspended');
    for (const [slug, message] of [
      ['foreign', 'You cannot open this organization'],
      ['unknown', 'You cannot open this organization'],
      ['paused', 'This organization is suspended'],
    ]) {
      const tab = openApp(api, `/o/${slug}/overview`);
      await tab.screen.findByRole('heading', { name: message });
      tab.unmount();
    }
    expect(api.count('POST /organizations/select')).toBe(0);
  });

  it('shows nothing of an organization until the server confirmed it', async () => {
    const held = api.hold('POST /organizations/select');
    const tab = openApp(api, '/o/alpha/overview');
    await tab.screen.findByText('Opening Alpha…');
    expect(tab.screen.queryByRole('heading', { level: 1 })).toBeNull();
    expect(api.count('GET /organizations/current/members')).toBe(0);
    held.release();
    await title(tab, 'Alpha');
  });

  it('refuses an answer that names another organization, or has another shape', async () => {
    const answers = [
      {
        organization: { ...api.organizations[1], members: undefined },
        membership: { organizationId: 'org-beta', userId: ada.id, role: 'owner' },
        orgAccessToken: 'x',
        expiresIn: 900,
      },
      { orgAccessToken: 'x', expiresIn: 900 },
    ];
    for (const body of answers) {
      api.overrides.set('POST /organizations/select', () => ({ status: 200, body }));
      const tab = openApp(api, '/o/alpha/overview');
      await tab.screen.findByRole('heading', { name: 'Alpha did not open' });
      tab.unmount();
    }
  });

  it('keeps the address in step with the name until it is edited, and reports a taken one', async () => {
    const tab = openApp(api, '/organizations/new');
    const name = await tab.screen.findByLabelText('Organization name');
    const address = tab.screen.getByLabelText<HTMLInputElement>('Address');
    await tab.user.type(name, 'Alpha');
    await tab.user.click(tab.screen.getByRole('button', { name: 'Create organization' }));
    await tab.screen.findByText(/Another organization uses this address/);
    expect(document.activeElement).toBe(address);
    await tab.user.type(address, '-two');
    await tab.user.type(name, ' Two');
    expect(address.value).toBe('alpha-two');
    await tab.user.click(tab.screen.getByRole('button', { name: 'Create organization' }));
    await findDashboard(tab, 'Alpha Two');
  });
});

describe('Switching organizations', () => {
  it('uses only tokens of the organization on screen', async () => {
    const tab = openApp(api, '/o/alpha/overview');
    await tab.screen.findByText('2 people have access.');
    await switchTo(tab, 'Beta');
    await findDashboard(tab, 'Beta');
    await goTo(tab, 'Organization');
    await tab.screen.findByText('You are the only person here.');
    await switchTo(tab, 'Alpha');
    await findDashboard(tab, 'Alpha');
    await waitFor(() => expect(api.count('POST /organizations/select')).toBeGreaterThan(2));
    await tab.client.request('/organizations/current/members', {
      scope: 'organization',
      organizationId: 'org-alpha',
    });
    expect(api.callsTo('GET /organizations/current/members').at(-1)?.organizationId).toBe(
      'org-alpha',
    );
    expect(api.callsTo('POST /organizations/select').every(({ userId }) => userId === ada.id)).toBe(
      true,
    );
  });

  it('removes the old organization from the screen before the new one is confirmed', async () => {
    const tab = openApp(api, '/o/alpha/overview');
    await tab.screen.findByText('2 people have access.');
    const held = api.hold('POST /organizations/select');
    await switchTo(tab, 'Beta');
    await tab.screen.findByText('Opening Beta…');
    expect(tab.screen.queryByText('2 people have access.')).toBeNull();
    held.release();
    await findDashboard(tab, 'Beta');
  });

  it('never stores a late answer of one organization under another', async () => {
    const held = api.hold('GET /organizations/current/members');
    const tab = openApp(api, '/o/alpha/overview');
    await title(tab, 'Alpha');
    await waitFor(() => expect(api.count('GET /organizations/current/members')).toBe(1));
    await switchTo(tab, 'Beta');
    await findDashboard(tab, 'Beta');
    held.release();
    await goTo(tab, 'Organization');
    await tab.screen.findByText('You are the only person here.');
    await switchTo(tab, 'Alpha');
    await findDashboard(tab, 'Alpha');
    await goTo(tab, 'Organization');
    await tab.screen.findByText('2 people have access.');
  });

  it('does not send a request of a page whose organization is no longer active', async () => {
    const tab = openApp(api, '/o/beta/overview');
    await tab.screen.findByText('You are the only person here.');
    const sent = api.calls.length;
    for (const load of [listMembers, getOrganization]) {
      await expect(load(tab.client, 'org-alpha')).rejects.toMatchObject({
        code: 'ORGANIZATION_CHANGED',
      });
    }
    expect(api.calls.length).toBe(sent);
  });

  it('closes the menu with Escape and returns the focus', async () => {
    const tab = openApp(api, '/o/alpha/overview');
    await title(tab, 'Alpha');
    const button = tab.screen.getByRole('button', { name: /Switch organization/ });
    await tab.user.click(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    await tab.user.tab();
    await tab.user.keyboard('{Escape}');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(button);
  });
});

describe('Losing access and failures', () => {
  it('explains a membership that ended while the page was open', async () => {
    const tab = openApp(api, '/o/beta/overview');
    await tab.screen.findByText('You are the only person here.');
    api.organizations[1]?.members.delete(ada.id);
    await switchTo(tab, 'Alpha');
    await findDashboard(tab, 'Alpha');
    await switchTo(tab, 'Beta');
    await tab.screen.findByRole('heading', { name: 'You cannot open this organization' });
  });

  it('offers a retry for the list, for opening, and for the team', async () => {
    const tryAgain = (tab: Tab) =>
      tab.user.click(tab.screen.getByRole('button', { name: 'Try again' }));

    api.overrides.set('GET /organizations', failure(400, 'BAD_REQUEST'));
    const tab = openApp(api, '/organizations');
    await tab.screen.findByRole('heading', { name: 'Your organizations did not load' });
    api.overrides.clear();
    await tryAgain(tab);

    api.overrides.set('POST /organizations/select', failure(500, 'INTERNAL_SERVER_ERROR'));
    await tab.user.click(await tab.screen.findByRole('link', { name: /Alpha/ }));
    await tab.screen.findByRole('heading', { name: 'Alpha did not open' });
    api.overrides.clear();
    api.overrides.set('GET /organizations/current/members', failure(400, 'BAD_REQUEST'));
    await tryAgain(tab);

    await findDashboard(tab, 'Alpha');
    await goTo(tab, 'Organization');
    await tab.screen.findByRole('heading', { name: 'The team did not load' });
    api.overrides.clear();
    await tryAgain(tab);
    await tab.screen.findByText('2 people have access.');
  });

  it('shows the list from the start page when it cannot be loaded', async () => {
    api.overrides.set('GET /organizations', failure(400, 'BAD_REQUEST'));
    const tab = openApp(api, '/');
    await tab.screen.findByRole('heading', { name: 'Your organizations did not load' });
  });
});
