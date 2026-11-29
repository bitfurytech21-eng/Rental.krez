import { createAuthClient } from '@neondatabase/auth';
import { BetterAuthReactAdapter } from '@neondatabase/auth/react/adapters';

/**
 * Neon Managed Better Auth client for the Vite/React app.
 * Set VITE_NEON_AUTH_URL to the branch Auth URL printed by neon env pull.
 * Never expose the Postgres connection string in browser code.
 */
const authUrl = String(import.meta.env.VITE_NEON_AUTH_URL || '').trim();

export const isNeonAuthConfigured = Boolean(
  authUrl && /^https:\/\//i.test(authUrl) && !authUrl.includes('example')
);

export const neonAuth = isNeonAuthConfigured
  ? createAuthClient(authUrl, { adapter: BetterAuthReactAdapter() })
  : null;
