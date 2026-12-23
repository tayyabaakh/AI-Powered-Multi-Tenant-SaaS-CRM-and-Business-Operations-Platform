/** A production build always has its own address: production-build.ts refuses to build without. */
const DEVELOPMENT_API = import.meta.env.DEV ? 'http://localhost:4000/api/v1' : '';

export const env = {
  apiBaseUrl: import.meta.env.VITE_API_BASE_URL ?? DEVELOPMENT_API,
} as const;
