import { render, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode, useEffect } from 'react';
import { MemoryRouter, useLocation } from 'react-router';
import { App } from '../App';
import { createAuthClient } from '../lib/auth-client';
import type { FakeApi } from './fake-api';

type Listener = (event: { data: unknown }) => void;

/** Connects the tabs of one browser, as BroadcastChannel does. */
export function createChannels() {
  const tabs: Listener[][] = [];
  return () => {
    const own: Listener[] = [];
    tabs.push(own);
    return {
      postMessage: (data: unknown) => {
        for (const tab of tabs) if (tab !== own) tab.forEach((listener) => listener({ data }));
      },
      addEventListener: (_type: string, listener: Listener) => void own.push(listener),
    } as unknown as Pick<BroadcastChannel, 'postMessage' | 'addEventListener'>;
  };
}

/** Opens the real app, with the real auth client, in one tab. */
export function openApp(api: FakeApi, path = '/', createChannel = createChannels()) {
  const client = createAuthClient({
    baseUrl: 'https://api.test',
    fetch: api.fetch,
    locks: undefined,
    channel: createChannel(),
    wait: async () => {},
  });
  let currentPath = path;
  function PathReader() {
    const { pathname } = useLocation();
    useEffect(() => {
      currentPath = pathname;
    }, [pathname]);
    return null;
  }
  const { container, unmount } = render(
    <StrictMode>
      <MemoryRouter initialEntries={[path]}>
        <PathReader />
        <App client={client} />
      </MemoryRouter>
    </StrictMode>,
  );
  return {
    client,
    unmount,
    screen: within(container),
    user: userEvent.setup(),
    path: () => currentPath,
  };
}

type Tab = ReturnType<typeof openApp>;

/** Waits for the start page of an organization: its name in the frame, and the dashboard. */
export async function findDashboard({ screen }: Tab, organization: string): Promise<void> {
  const buttons = () =>
    screen.findAllByRole('button', {
      name: (name) =>
        name.replace(/\s+/g, '').includes(`Current:${organization}`.replace(/\s+/g, '')),
    });
  await buttons();
  await screen.findByRole('heading', { level: 1, name: 'Dashboard' });
  // Still the same one, now that its page is there.
  await buttons();
}

/** Opens a page with the navigation, which is there twice: for small screens and for large. */
export async function goTo({ screen, user }: Tab, page: string): Promise<void> {
  const navigation = await screen.findAllByRole('navigation', { name: 'Organization' });
  await user.click(within(navigation[0] as HTMLElement).getByRole('link', { name: page }));
}
