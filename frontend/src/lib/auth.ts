import { createAuthClient } from './auth-client';
import { env } from './env';

/** The one client of this tab. Every API request must go through it. */
export const auth = createAuthClient({ baseUrl: env.apiBaseUrl });
