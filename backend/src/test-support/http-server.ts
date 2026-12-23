import type { AddressInfo } from 'node:net';

export interface ApiResponse {
  status: number;
  /** Raw response text, for asserting that something appears nowhere in the payload. */
  text: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- arbitrary JSON under assertion
  body: any;
  headers: Headers;
}

export interface RequestOptions {
  method?: string;
  token?: string;
  headers?: Record<string, string>;
  body?: unknown;
  /** Sent exactly as given instead of `body`, for malformed payloads. */
  rawBody?: string;
}

export interface TestServer {
  request: (path: string, options?: RequestOptions) => Promise<ApiResponse>;
  close: () => Promise<void>;
}

/** Serves the real Express app on a loopback port. Set the environment and mocks first. */
export async function startTestServer(): Promise<TestServer> {
  const { createApp } = await import('../app.js');
  const server = createApp().listen(0, '127.0.0.1');
  await new Promise<void>((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return {
    request: async (path, { method = 'GET', token, headers = {}, body, rawBody } = {}) => {
      const response = await fetch(`${baseUrl}${path}`, {
        method,
        headers: {
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
          ...headers,
        },
        ...(rawBody !== undefined
          ? { body: rawBody }
          : body !== undefined
            ? { body: JSON.stringify(body) }
            : {}),
      });
      const text = await response.text();
      return {
        status: response.status,
        text,
        body: text ? JSON.parse(text) : undefined,
        headers: response.headers,
      };
    },
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
