/**
 * Session handling for the NexaCRM API, independent of React.
 *
 * Tokens exist only in this module's memory. The refresh token is an HttpOnly cookie that no
 * script can read, so nothing is ever written to localStorage or sessionStorage. After a page
 * load, call `restore()` to get a new access token from that cookie.
 *
 * All tabs share that cookie, so another tab can change who is signed in. Every request belongs
 * to the session in which it was made: if that session ends or changes hands before the request
 * is sent, it fails with `SIGNED_OUT` or `SESSION_CHANGED` instead of using the new user's token.
 */

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  status: string;
}

export type AuthState =
  /** Nothing is known yet: `restore()` has not finished, or could not reach the server. */
  | { status: 'unknown'; user: null }
  | { status: 'signedIn'; user: AuthUser }
  /** `expired` is true when the session ended without the user signing out here. */
  | { status: 'signedOut'; user: null; expired: boolean };

export interface RequestOptions {
  method?: string;
  body?: unknown;
  /** `organization` uses the organization chosen with `selectOrganization`. */
  scope?: 'identity' | 'organization';
  /**
   * The organization the page is showing. With `scope: 'organization'`, the request is not sent
   * and fails with `ORGANIZATION_CHANGED` if another one is active by then.
   */
  organizationId?: string;
}

export interface AuthClientOptions {
  baseUrl: string;
  fetch?: typeof fetch;
  /** Lets only one tab refresh at a time. */
  locks?: Pick<LockManager, 'request'> | undefined;
  /** Tells other tabs about signing out. */
  channel?: Pick<BroadcastChannel, 'postMessage' | 'addEventListener'> | undefined;
  wait?: (milliseconds: number) => Promise<void>;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

interface Token {
  value: string;
  expiresAt: number;
}

interface SessionResponse {
  user: AuthUser;
  accessToken: string;
  expiresIn: number;
}

interface ActiveOrganization {
  id: string;
  token: Token | null;
  /** Shared by all requests that need a new token at the same time. */
  renewing: Promise<string> | null;
}

interface SelectionResponse {
  orgAccessToken: string;
  expiresIn: number;
}

const SESSION_NAME = 'nexacrm-session';
const SIGNED_OUT = 'signed-out';
/** Tokens are replaced slightly early, so they do not expire on the way to the server. */
const EXPIRY_MARGIN_MS = 30_000;
/** Another tab has just refreshed: its new cookie is available after a moment. */
const CONFLICT_RETRY_DELAYS_MS = [250, 1_000];

const toToken = (value: string, expiresIn: number): Token => ({
  value,
  expiresAt: Date.now() + expiresIn * 1000,
});
const isFresh = (token: Token | null | undefined): token is Token =>
  token !== null && token !== undefined && token.expiresAt - EXPIRY_MARGIN_MS > Date.now();
const isRejectedToken = (error: unknown): boolean =>
  error instanceof ApiError && error.status === 401;

export function createAuthClient(options: AuthClientOptions) {
  const {
    baseUrl,
    fetch: send = (input, init) => globalThis.fetch(input, init),
    locks = globalThis.navigator?.locks,
    channel = 'BroadcastChannel' in globalThis ? new BroadcastChannel(SESSION_NAME) : undefined,
    wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
  } = options;

  let state: AuthState = { status: 'unknown', user: null };
  const listeners = new Set<() => void>();
  let accessToken: Token | null = null;
  let organization: ActiveOrganization | null = null;
  let refreshing: Promise<void> | null = null;
  let selecting: { id: string; result: Promise<SelectionResponse> } | null = null;
  // Increases whenever someone signs in or out, or the user changes. Requests and refreshes
  // remember the value they started with, and stop when it no longer matches.
  let session = 0;

  function setState(next: AuthState): void {
    state = next;
    for (const listener of listeners) listener();
  }

  function forgetSession(): void {
    session += 1;
    accessToken = null;
    organization = null;
    refreshing = null;
    selecting = null;
  }

  function clearSession(expired: boolean): void {
    forgetSession();
    setState({ status: 'signedOut', user: null, expired });
  }

  function startSession(response: SessionResponse): void {
    // Another tab signed in as someone else, and the shared cookie is now theirs.
    if (state.user && state.user.id !== response.user.id) {
      forgetSession();
    }
    accessToken = toToken(response.accessToken, response.expiresIn);
    setState({ status: 'signedIn', user: response.user });
  }

  function assertSameSession(startedIn: number): void {
    if (session === startedIn) return;
    if (state.status === 'signedOut') {
      throw new ApiError(401, 'SIGNED_OUT', 'You are signed out.');
    }
    throw new ApiError(
      409,
      'SESSION_CHANGED',
      'The signed-in account changed, so this request was not sent.',
    );
  }

  async function call<T>(path: string, init: RequestInit): Promise<T> {
    const response = await send(`${baseUrl}${path}`, init);
    const text = await response.text();
    let body: unknown;
    try {
      body = text ? JSON.parse(text) : undefined;
    } catch {
      body = undefined;
    }
    if (!response.ok) {
      const error = (body as { error?: { code?: string; message?: string; details?: unknown } })
        ?.error;
      throw new ApiError(
        response.status,
        error?.code ?? 'UNEXPECTED_RESPONSE',
        error?.message ?? 'The server sent an unexpected response.',
        error?.details,
      );
    }
    return body as T;
  }

  /** Only these requests carry the refresh cookie. */
  function callAuth<T>(path: string, body?: unknown): Promise<T> {
    return call<T>(`/auth/${path}`, {
      method: 'POST',
      credentials: 'include',
      // Lets the browser store the new cookie even if the page is closed or reloaded meanwhile.
      keepalive: true,
      headers: {
        'x-csrf-protection': '1',
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  }

  function exclusively<T>(task: () => Promise<T>): Promise<T> {
    return locks ? (locks.request(SESSION_NAME, task) as Promise<T>) : task();
  }

  async function refreshOnce(startedIn: number): Promise<void> {
    await exclusively(async () => {
      for (let attempt = 0; session === startedIn; attempt += 1) {
        try {
          const response = await callAuth<SessionResponse>('refresh');
          if (session === startedIn) startSession(response);
          return;
        } catch (error) {
          const delay = CONFLICT_RETRY_DELAYS_MS[attempt];
          if (error instanceof ApiError && error.status === 409 && delay !== undefined) {
            await wait(delay);
            continue;
          }
          if (isRejectedToken(error) && session === startedIn) {
            clearSession(state.status === 'signedIn');
          }
          throw error;
        }
      }
    });
  }

  /** All callers share one request: sending the same token twice looks like theft. */
  function refresh(): Promise<void> {
    if (!refreshing) {
      const current = refreshOnce(session).finally(() => {
        if (refreshing === current) refreshing = null;
      });
      refreshing = current;
    }
    return refreshing;
  }

  async function getAccessToken(startedIn: number): Promise<string> {
    assertSameSession(startedIn);
    if (state.status !== 'signedOut' && !isFresh(accessToken)) {
      await refresh();
      assertSameSession(startedIn);
    }
    if (!accessToken) {
      throw new ApiError(401, 'SIGNED_OUT', 'You are signed out.');
    }
    return accessToken.value;
  }

  /** The last check before anything is sent: `token` must belong to the current session. */
  async function callWith<T>(
    startedIn: number,
    token: string,
    path: string,
    init: RequestOptions,
  ): Promise<T> {
    assertSameSession(startedIn);
    return call<T>(path, {
      method: init.method ?? 'GET',
      credentials: 'omit',
      headers: {
        authorization: `Bearer ${token}`,
        ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    });
  }

  /** Retries once with new tokens. A 401 means the server did not process the request. */
  async function callWithIdentity<T>(
    startedIn: number,
    path: string,
    init: RequestOptions,
  ): Promise<T> {
    const token = await getAccessToken(startedIn);
    try {
      return await callWith<T>(startedIn, token, path, init);
    } catch (error) {
      if (!isRejectedToken(error)) throw error;
      // Another request may already have replaced the rejected token.
      if (accessToken?.value === token) accessToken = null;
      return callWith<T>(startedIn, await getAccessToken(startedIn), path, init);
    }
  }

  function selectOrganization<T extends SelectionResponse = SelectionResponse>(
    organizationId: string,
  ): Promise<T> {
    if (selecting?.id !== organizationId) {
      const startedIn = session;
      const result = callWithIdentity<T>(startedIn, '/organizations/select', {
        method: 'POST',
        body: { organizationId },
      })
        .then((response) => {
          // Ignored if the user signed out or chose another organization in the meantime.
          if (session === startedIn && selecting?.result === result) {
            const token = toToken(response.orgAccessToken, response.expiresIn);
            organization = { id: organizationId, token, renewing: null };
          }
          return response;
        })
        .finally(() => {
          if (selecting?.result === result) selecting = null;
        });
      selecting = { id: organizationId, result };
    }
    return selecting?.result as Promise<T>;
  }

  /** Replaces the token only. It never changes which organization is active. */
  function renewOrganizationToken(
    startedIn: number,
    selected: ActiveOrganization,
  ): Promise<string> {
    selected.renewing ??= callWithIdentity<SelectionResponse>(startedIn, '/organizations/select', {
      method: 'POST',
      body: { organizationId: selected.id },
    })
      .then((response) => {
        selected.token = toToken(response.orgAccessToken, response.expiresIn);
        return response.orgAccessToken;
      })
      .finally(() => {
        selected.renewing = null;
      });
    return selected.renewing;
  }

  async function callWithOrganization<T>(path: string, init: RequestOptions): Promise<T> {
    const selected = organization;
    if (!selected) {
      throw new ApiError(403, 'ORG_CONTEXT_REQUIRED', 'Choose an organization first.');
    }
    const startedIn = session;
    const expected = init.organizationId ?? selected.id;
    // Always for the session and organization that were active when the request was made.
    const assertSameOrganization = (): void => {
      assertSameSession(startedIn);
      if (organization?.id !== expected) {
        throw new ApiError(
          409,
          'ORGANIZATION_CHANGED',
          'Another organization is active now, so this request was not sent.',
        );
      }
    };
    const sendWith = async (token: string): Promise<T> => {
      assertSameOrganization();
      return callWith<T>(startedIn, token, path, init);
    };
    assertSameOrganization();
    const token = isFresh(selected.token)
      ? selected.token.value
      : await renewOrganizationToken(startedIn, selected);
    try {
      return await sendWith(token);
    } catch (error) {
      if (!isRejectedToken(error)) throw error;
      assertSameOrganization();
      // Another request may already have replaced the rejected token.
      if (selected.token?.value === token) selected.token = null;
      return sendWith(selected.token?.value ?? (await renewOrganizationToken(startedIn, selected)));
    }
  }

  async function signIn(path: 'login' | 'register', input: unknown): Promise<AuthUser> {
    const response = await exclusively(() => callAuth<SessionResponse>(path, input));
    forgetSession();
    startSession(response);
    return response.user;
  }

  channel?.addEventListener('message', (event) => {
    if ((event as MessageEvent).data === SIGNED_OUT && state.status !== 'signedOut') {
      clearSession(false);
    }
  });

  return {
    getState: (): AuthState => state,
    /** Together with `getState`, fits React's `useSyncExternalStore`. */
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    /** Call once after a page load. Throws only if the server could not be reached. */
    restore: async (): Promise<AuthState> => {
      if (state.status === 'unknown') {
        await refresh().catch((error: unknown) => {
          if (!isRejectedToken(error)) throw error;
        });
      }
      return state;
    },
    login: (input: { email: string; password: string }) => signIn('login', input),
    register: (input: { name: string; email: string; password: string }) =>
      signIn('register', input),

    /**
     * Forgets the tokens at once, then ends the session on the server. If that throws, the
     * session still exists there, so the user should be asked to try again.
     */
    logout: async (): Promise<void> => {
      clearSession(false);
      channel?.postMessage(SIGNED_OUT);
      await exclusively(() => callAuth<void>('logout'));
    },

    /** Switches organization. Membership is checked by the server every time. */
    selectOrganization,

    request: <T>(path: string, init: RequestOptions = {}): Promise<T> =>
      init.scope === 'organization'
        ? callWithOrganization<T>(path, init)
        : callWithIdentity<T>(session, path, init),
  };
}

export type AuthClient = ReturnType<typeof createAuthClient>;
