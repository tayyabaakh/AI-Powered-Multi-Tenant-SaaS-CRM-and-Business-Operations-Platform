import { waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { FakeApi } from '../../test/fake-api';
import { createChannels, findDashboard, openApp } from '../../test/render-app';

type Tab = ReturnType<typeof openApp>;

let api: FakeApi;
let ada: ReturnType<FakeApi['addAccount']>;
beforeEach(() => {
  api = new FakeApi();
  ada = api.addAccount('Ada');
  api.addOrganization('Harbor Freight', [[ada, 'owner']]);
});

const signInHeading = { name: 'Sign in' };
const fillLogin = async ({ screen, user }: Tab, email: string, password: string) => {
  await user.type(await screen.findByLabelText('Email'), email);
  await user.type(screen.getByLabelText('Password'), password);
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
};

describe('Signing in', () => {
  it('opens the only organization of the user', async () => {
    const tab = openApp(api);
    await fillLogin(tab, ada.email, ada.password);
    await findDashboard(tab, 'Harbor Freight');
    expect(tab.path()).toBe('/o/harbor-freight/dashboard');
  });

  it('explains wrong credentials, keeps the email, and accepts a second attempt', async () => {
    const tab = openApp(api, '/login');
    await fillLogin(tab, ada.email, 'wrong');
    expect((await tab.screen.findByRole('alert')).textContent).toMatch(/do not match/);
    const password = tab.screen.getByLabelText('Password');
    expect(document.activeElement).toBe(password);
    expect(tab.screen.getByLabelText<HTMLInputElement>('Email').value).toBe(ada.email);

    await tab.user.clear(password);
    await tab.user.type(password, `${ada.password}{Enter}`);
    await findDashboard(tab, 'Harbor Freight');
  });

  it('checks the form before anything is sent, and connects each message to its field', async () => {
    const tab = openApp(api, '/login');
    await fillLogin(tab, 'ada', 'x');
    const email = tab.screen.getByLabelText('Email');
    await waitFor(() => expect(email.getAttribute('aria-invalid')).toBe('true'));
    const message = document.getElementById(email.getAttribute('aria-describedby') ?? '');
    expect(message?.textContent).toMatch(/like name@company.com/);
    expect(document.activeElement).toBe(email);
    expect(api.count('POST /auth/login')).toBe(0);
  });

  it('sends one request however often the button is pressed', async () => {
    const tab = openApp(api, '/login');
    await tab.screen.findByRole('heading', signInHeading);
    const held = api.hold('POST /auth/login');
    await fillLogin(tab, ada.email, ada.password);
    const pending = await tab.screen.findByRole('button', { name: 'Signing in…' });
    await tab.user.click(pending);
    await tab.user.type(tab.screen.getByLabelText('Password'), '{Enter}');
    held.release();
    await findDashboard(tab, 'Harbor Freight');
    expect(api.count('POST /auth/login')).toBe(1);
  });

  it('tells apart an unreachable server and too many attempts', async () => {
    const tab = openApp(api, '/login');
    await tab.screen.findByRole('heading', signInHeading);
    api.overrides.set('POST /auth/login', () => Promise.reject(new TypeError('Failed to fetch')));
    await fillLogin(tab, ada.email, ada.password);
    await tab.screen.findByText(/could not be reached/);

    api.overrides.set('POST /auth/login', () => ({
      status: 429,
      body: { error: { code: 'RATE_LIMIT_EXCEEDED', message: 'x' } },
    }));
    await tab.user.click(tab.screen.getByRole('button', { name: 'Sign in' }));
    await tab.screen.findByText(/Too many attempts/);
  });
});

describe('Registering', () => {
  const fill = async (tab: Tab, name: string, email: string, password: string) => {
    await tab.user.type(await tab.screen.findByLabelText('Your name'), name);
    await tab.user.type(tab.screen.getByLabelText('Work email'), email);
    await tab.user.type(tab.screen.getByLabelText('Password'), password);
    await tab.user.click(tab.screen.getByRole('button', { name: 'Create account' }));
  };

  it('creates the account and leads to creating the first organization', async () => {
    const tab = openApp(api, '/register');
    await fill(tab, 'Grace', 'grace@example.test', 'Analytical-engine-1');
    await tab.screen.findByRole('heading', { name: 'You are not in an organization yet' });
    await tab.user.click(tab.screen.getByRole('link', { name: 'Create organization' }));
    await tab.user.type(await tab.screen.findByLabelText('Organization name'), 'Café Größe & Co');
    expect(tab.screen.getByLabelText<HTMLInputElement>('Address').value).toBe('cafe-gro-e-co');
    await tab.user.click(tab.screen.getByRole('button', { name: 'Create organization' }));
    await findDashboard(tab, 'Café Größe & Co');
    expect(tab.path()).toBe('/o/cafe-gro-e-co/dashboard');
  });

  it('refuses a weak password before sending it', async () => {
    const tab = openApp(api, '/register');
    await fill(tab, 'Grace', 'grace@example.test', 'tooshort');
    await tab.screen.findByText(/does not meet every rule/);
    expect(api.count('POST /auth/register')).toBe(0);
  });

  it('points to the email that is already in use, and shows messages of the API', async () => {
    const tab = openApp(api, '/register');
    await fill(tab, 'Ada', ada.email, 'Analytical-engine-1');
    await tab.screen.findByText(/already exists/);
    expect(document.activeElement).toBe(tab.screen.getByLabelText('Work email'));

    api.overrides.set('POST /auth/register', () => ({
      status: 400,
      body: {
        error: {
          code: 'VALIDATION_ERROR',
          message: 'x',
          details: { fieldErrors: { name: ['Name is not allowed'] } },
        },
      },
    }));
    await tab.user.click(tab.screen.getByRole('button', { name: 'Create account' }));
    await tab.screen.findByText('Name is not allowed');
  });
});

describe('Restoring a session', () => {
  it('returns to the same page after a reload, with one refresh', async () => {
    api.startSession(ada);
    const tab = openApp(api, '/o/harbor-freight/overview');
    await tab.screen.findByRole('heading', { level: 1, name: 'Harbor Freight' });
    expect(api.count('POST /auth/refresh')).toBe(1);
    expect(tab.path()).toBe('/o/harbor-freight/overview');
  });

  it('shows neither the app nor the sign-in page until the answer is known', async () => {
    api.startSession(ada);
    const held = api.hold('POST /auth/refresh');
    const tab = openApp(api);
    await tab.screen.findByText('Opening NexaCRM…');
    expect(tab.screen.queryByRole('heading')).toBeNull();
    held.release();
    await findDashboard(tab, 'Harbor Freight');
  });

  it('offers another attempt when the server cannot be reached, instead of signing out', async () => {
    api.startSession(ada);
    api.overrides.set('POST /auth/refresh', () => Promise.reject(new TypeError('offline')));
    const tab = openApp(api, '/o/harbor-freight/overview');
    await tab.screen.findByRole('heading', { name: 'NexaCRM did not load' });
    api.overrides.clear();
    await tab.user.click(tab.screen.getByRole('button', { name: 'Try again' }));
    await tab.screen.findByRole('heading', { level: 1, name: 'Harbor Freight' });
  });
});

describe('Protected and public pages', () => {
  it('asks visitors to sign in, requests nothing for them, and then opens the page', async () => {
    api.addOrganization('Second', [[ada, 'viewer']]);
    for (const path of ['/', '/organizations', '/organizations/new', '/o/second/overview']) {
      const tab = openApp(api, path);
      await tab.screen.findByRole('heading', signInHeading);
      expect(tab.path()).toBe('/login');
      expect(tab.screen.queryByRole('alert')).toBeNull();
      if (!path.startsWith('/o/')) tab.unmount();
      else {
        expect(api.calls.every(({ route }) => route === 'POST /auth/refresh')).toBe(true);
        await fillLogin(tab, ada.email, ada.password);
        await tab.screen.findByRole('heading', { level: 1, name: 'Second' });
      }
    }
  });

  it('keeps signed-in users away from the sign-in and registration pages', async () => {
    api.startSession(ada);
    for (const path of ['/login', '/register']) {
      const tab = openApp(api, path);
      await findDashboard(tab, 'Harbor Freight');
      tab.unmount();
    }
  });

  it('explains an address that does not exist', async () => {
    const tab = openApp(api, '/nowhere');
    await tab.screen.findByRole('heading', { name: 'This page does not exist' });
  });
});

describe('Signing out', () => {
  const signOut = async ({ screen, user }: Tab) => {
    await screen.findAllByRole('button', { name: /Current:\s*Harbor Freight/ });
    await user.click(screen.getAllByRole('button', { name: 'Sign out' }).at(-1) as HTMLElement);
  };

  it('ends the session everywhere in this browser and forgets the page', async () => {
    api.startSession(ada);
    const createChannel = createChannels();
    const first = openApp(api, '/o/harbor-freight/overview', createChannel);
    const second = openApp(api, '/o/harbor-freight/overview', createChannel);
    await second.screen.findByRole('heading', { level: 1, name: 'Harbor Freight' });
    await signOut(first);
    for (const tab of [first, second]) {
      await tab.screen.findByRole('heading', signInHeading);
      expect(tab.screen.queryByText(/session has ended/)).toBeNull();
    }
    await waitFor(() => expect(api.count('POST /auth/logout')).toBe(1));

    // The next person starts at their own start page, not where the last one stopped.
    const bob = api.addAccount('Bob');
    await fillLogin(first, bob.email, bob.password);
    await first.screen.findByRole('heading', { name: 'You are not in an organization yet' });
    expect(first.path()).toBe('/organizations');
  });

  it('says so when the server did not confirm it, and can be repeated', async () => {
    api.startSession(ada);
    const tab = openApp(api);
    api.overrides.set('POST /auth/logout', () => Promise.reject(new TypeError('offline')));
    await signOut(tab);
    await tab.screen.findByText(/could not end the session/);
    api.overrides.clear();
    await tab.user.click(tab.screen.getByRole('button', { name: 'Sign out again' }));
    await waitFor(() => expect(tab.screen.queryByText(/could not end the session/)).toBeNull());
    expect((await openApp(api).client.restore()).status).toBe('signedOut');
  });
});

describe('An expired session', () => {
  it('leads to signing in, and back to the same page', async () => {
    api.addOrganization('Second', [[ada, 'viewer']]);
    api.startSession(ada);
    const tab = openApp(api, '/o/second/overview');
    await tab.screen.findByText('You are the only person here.');
    api.endSessions();
    await tab.user.click(tab.screen.getByRole('button', { name: /Switch organization/ }));
    await tab.user.click(tab.screen.getByRole('link', { name: 'Harbor Freight' }));

    await tab.screen.findByText(/Your session has ended/);
    await fillLogin(tab, ada.email, ada.password);
    await findDashboard(tab, 'Harbor Freight');
  });

  it('replaces expired access tokens without the user noticing', async () => {
    api.startSession(ada);
    api.expiresIn = 1;
    const tab = openApp(api, '/o/harbor-freight/overview');
    await tab.screen.findByText('You are the only person here.');
    expect(tab.screen.queryByRole('alert')).toBeNull();
    expect(api.count('POST /auth/refresh')).toBeGreaterThan(1);
  });
});

describe('Another account in the same browser', () => {
  it('drops what the first user was doing, and shows whose account is open', async () => {
    const bob = api.addAccount('Bob');
    api.addOrganization('Bobs Bikes', [[bob, 'owner']]);
    api.startSession(ada);
    const tab = openApp(api, '/organizations/new');
    await tab.user.type(await tab.screen.findByLabelText('Organization name'), 'Secret Project');
    // Another tab signs in as Bob, which replaces the shared cookie.
    api.startSession(bob);
    await tab.user.click(tab.screen.getByRole('button', { name: 'Create organization' }));

    expect((await tab.screen.findByText(/You are now signed in as/)).textContent).toContain(
      bob.email,
    );
    expect(tab.screen.getByLabelText<HTMLInputElement>('Organization name').value).toBe('');
    expect(api.organizations.some(({ name }) => name === 'Secret Project')).toBe(false);
    // Only the rejected attempt with Ada's own token was ever sent.
    expect(api.callsTo('POST /organizations').map((call) => call.userId)).toEqual([ada.id]);

    await tab.user.click(tab.screen.getByRole('link', { name: 'Cancel' }));
    await tab.screen.findByRole('link', { name: /Bobs Bikes/ });
    expect(tab.screen.queryByText('Harbor Freight')).toBeNull();
    await tab.user.click(tab.screen.getByRole('button', { name: 'Dismiss' }));
    expect(tab.screen.queryByText(/You are now signed in as/)).toBeNull();
  });

  it('never shows an organization of the first user to the second', async () => {
    const bob = api.addAccount('Bob');
    api.startSession(ada);
    const tab = openApp(api, '/o/harbor-freight/overview');
    await tab.screen.findByText('You are the only person here.');
    api.startSession(bob);
    await expect(tab.client.request('/organizations')).rejects.toMatchObject({
      code: 'SESSION_CHANGED',
    });
    await tab.screen.findByRole('heading', { name: 'You cannot open this organization' });
    expect(tab.screen.queryByText('Harbor Freight')).toBeNull();
  });
});
