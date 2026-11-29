-- Better Auth PostgreSQL schema for Neon.
-- Apply only after taking a backup of the current Supabase database export.
-- User IDs are UUIDs to preserve compatibility with existing profile and ledger foreign keys.

create table if not exists "user" (
  id uuid primary key,
  name text not null,
  email text not null unique,
  "emailVerified" boolean not null default false,
  image text,
  "createdAt" timestamptz not null default now(),
  "updatedAt" timestamptz not null default now(),
  role text not null default 'investor' check (role in ('investor','admin','super_admin','finance_admin','operations_admin','finance','compliance','property_manager','support','auditor')),
  "accountType" text not null default 'individual_investor'
);

create table if not exists "session" (
  id uuid primary key,
  "expiresAt" timestamptz not null,
  token text not null unique,
  "createdAt" timestamptz not null default now(),
  "updatedAt" timestamptz not null default now(),
  "ipAddress" text,
  "userAgent" text,
  "userId" uuid not null references "user"(id) on delete cascade
);
create index if not exists better_auth_session_user_id_idx on "session"("userId");

create table if not exists "account" (
  id uuid primary key,
  "accountId" text not null,
  "providerId" text not null,
  "userId" uuid not null references "user"(id) on delete cascade,
  "accessToken" text,
  "refreshToken" text,
  "idToken" text,
  "accessTokenExpiresAt" timestamptz,
  "refreshTokenExpiresAt" timestamptz,
  scope text,
  password text,
  "createdAt" timestamptz not null default now(),
  "updatedAt" timestamptz not null default now()
);
create index if not exists better_auth_account_user_id_idx on "account"("userId");

create table if not exists "verification" (
  id uuid primary key,
  identifier text not null,
  value text not null,
  "expiresAt" timestamptz not null,
  "createdAt" timestamptz not null default now(),
  "updatedAt" timestamptz not null default now()
);
create index if not exists better_auth_verification_identifier_idx on "verification"(identifier);

-- Create an investor profile for newly registered Better Auth users.
-- Existing profile rows are preserved; administrator roles are never accepted from public signup.
create or replace function public.create_profile_for_better_auth_user()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into public.profiles (id, email, full_name, role, account_type, wallet_balance, invested_balance, kyc_status)
  values (new.id, new.email, new.name, 'investor', coalesce(new."accountType", 'individual_investor'), 0, 0, 'pending')
  on conflict (id) do update
    set email = excluded.email,
        full_name = coalesce(nullif(public.profiles.full_name, ''), excluded.full_name);
  return new;
end;
$$;

drop trigger if exists better_auth_user_profile_created on "user";
create trigger better_auth_user_profile_created
after insert on "user"
for each row execute function public.create_profile_for_better_auth_user();

-- Session rows are private to the application server. No browser roles receive table grants.
revoke all on "user", "session", "account", "verification" from public;
