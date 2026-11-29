# Neon + Better Auth migration

## Target architecture

- Neon PostgreSQL is the single application database, accessed only from the Express server through `server/neonDatabase.ts`.
- Better Auth owns customer credentials, email verification, password recovery and sessions.
- Existing Express services remain the API boundary. Browser code must not connect directly to PostgreSQL.
- Financial writes must use parameterized SQL transactions and preserve the current append-only ledger, balance checks, idempotency and audit trail.
- Resend/SendGrid delivery remains in the server email service; Supabase Edge Functions are converted to authenticated Express routes or internal event handlers.
- Supabase Storage requires a separate object-storage provider; Neon is not file storage. Realtime subscriptions must be replaced with server-sent events, WebSockets or polling.

## Required server environment

Set these on the API service only:

- `DATABASE_URL`: Neon pooled PostgreSQL connection string (SSL enabled).
- `BETTER_AUTH_SECRET`: random secret of at least 32 characters.
- `BETTER_AUTH_URL`: canonical application origin.
- `PUBLIC_APP_URL`: canonical public site URL.
- `RESEND_API_KEY` or the existing configured email provider credentials.
- `ALLOWED_ORIGINS`: comma-separated trusted browser origins.

Never prefix database credentials or Better Auth secrets with `VITE_`.

## Database migration

1. Export and securely back up the current Supabase PostgreSQL database.
2. Create a Neon project and set `DATABASE_URL` in a staging environment.
3. Reconcile the live Supabase schema and every SQL migration/RPC before applying the target schema. Do not run the starter migration against production until this reconciliation is complete.
4. Apply `database/migrations/0001_better_auth.sql` only after the existing `public.profiles` schema has been migrated and validated.
5. Migrate existing profiles, properties, investments, payment transactions, ledger rows, KYC metadata, notifications, audit records and session policy data using a repeatable, count-checked import. Keep source IDs where possible.
6. Existing passwords can only be migrated if the source password hashes are available and verified to be compatible. Otherwise require a secure password reset; never copy plaintext passwords.
7. Reconcile row counts, financial totals, ledger debits/credits and foreign keys before switching traffic.

## Current cutover status

This branch introduces the Neon connection pool, Better Auth configuration and initial auth schema. It does not yet replace all Supabase queries, browser SDK calls, storage access, Edge Functions, RPCs or the existing login UI. The production cutover is intentionally blocked until those call sites are migrated and staging tests pass.

## Financial safety requirements

- Use `withNeonTransaction` for multi-row wallet, investment, deposit and withdrawal mutations.
- Lock affected wallet/property rows with `SELECT ... FOR UPDATE`.
- Reject insufficient funds and negative balances inside the transaction.
- Use idempotency keys and unique constraints for every external payment event and financial command.
- Keep ledger entries append-only; corrections use compensating entries.
- Keep admin role assignment server-only and auditable.
- Do not create seeded production accounts or demo balances.

## Verification checklist

- [ ] Migrate every `supabase.from`, `supabase.rpc`, `supabase.auth` and `supabase.storage` call.
- [ ] Convert all `supabase/functions/*` to server-side handlers and scheduled jobs.
- [ ] Convert RLS policies to authenticated, user-scoped Express queries and explicit RBAC.
- [ ] Move email verification, login, password reset, logout and session hydration to Better Auth.
- [ ] Move KYC file uploads to private object storage with short-lived signed URLs.
- [ ] Replace Supabase Realtime dependencies.
- [ ] Run build, lint, auth, RBAC, payment, ledger, idempotency and rollback tests.
- [ ] Compare staging balances and ledger totals against the source before cutover.
- [ ] Remove Supabase packages, environment variables and legacy code only after no references remain.
