import type { Plugin } from 'vite';

/**
 * Checks the address of the API before a production build. Without this, a forgotten setting
 * would only show after the deployment, when nobody can sign in.
 */
export function readApiBaseUrl(value: string | undefined, isDeployment: boolean): string {
  const fail = (reason: string): never => {
    throw new Error(`VITE_API_BASE_URL ${reason}, for example https://api.example.com/api/v1`);
  };
  if (!value) return fail('must be set for a production build');
  if (value.endsWith('/')) return fail('must not end with a slash');
  if (/^\/[a-z0-9]/.test(value)) return value;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return fail('must be a complete address, or a path on the same site');
  }
  const isLocal = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (isLocal && isDeployment) return fail('must not be on this computer when deploying');
  if (url.protocol !== 'https:' && !isLocal) return fail('must use https');
  if (url.username || url.password || url.search || url.hash)
    return fail('must be a plain address');
  return value;
}

/** Only the app's own files, and requests only to the API: injected scripts neither run nor report. */
export function contentSecurityPolicy(apiBaseUrl: string): string {
  const api = apiBaseUrl.startsWith('/') ? '' : ` ${new URL(apiBaseUrl).origin}`;
  return [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "font-src 'self'",
    "img-src 'self'",
    `connect-src 'self'${api}`,
    "base-uri 'none'",
    "form-action 'self'",
  ].join('; ');
}

/** The policy names the API, which only the build knows, so it is part of the page. */
export const securityPolicyPlugin = (apiBaseUrl: string): Plugin => ({
  name: 'nexacrm-security-policy',
  transformIndexHtml: () => [
    {
      tag: 'meta',
      attrs: {
        'http-equiv': 'Content-Security-Policy',
        content: contentSecurityPolicy(apiBaseUrl),
      },
      injectTo: 'head-prepend',
    },
  ],
});
