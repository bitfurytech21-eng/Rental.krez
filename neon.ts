import { defineConfig } from "@neon/config/v1";

/**
 * Neon-managed backend for the production branch.
 * Postgres is included by default; Managed Better Auth is provisioned per branch.
 */
export default defineConfig({
  auth: true,
});
