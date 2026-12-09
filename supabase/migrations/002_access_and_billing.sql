-- TapReceipt migration 002 — named access tokens, audit log, recovery, billing.
--
-- Paste this whole file into the Supabase SQL editor and run it once.
-- It is safe to re-run: every statement is guarded.

/* ------------------------------------------------ named access tokens --- */

-- One row per person who can sign in, so a manager leaving means revoking
-- their token rather than changing the shop's single shared password.
create table if not exists shop_tokens (
  id           uuid primary key default gen_random_uuid(),
  shop_id      text not null references shops(shop_id) on delete cascade,
  label        text not null,
  token_hash   text not null,
  created_at   timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at   timestamptz
);

create index if not exists shop_tokens_hash_idx on shop_tokens (token_hash);
create index if not exists shop_tokens_shop_idx on shop_tokens (shop_id);

-- Carry the existing single token across as the owner's, so nobody is locked
-- out by this migration.
insert into shop_tokens (shop_id, label, token_hash)
select shop_id, 'Owner', admin_token_hash
  from shops
 where admin_token_hash is not null
   and not exists (select 1 from shop_tokens t where t.shop_id = shops.shop_id);

/* ---------------------------------------------------------- audit log --- */

create table if not exists audit_log (
  id      bigserial primary key,
  shop_id text not null references shops(shop_id) on delete cascade,
  actor   text,
  action  text not null,
  detail  jsonb not null default '{}'::jsonb,
  at      timestamptz not null default now()
);

create index if not exists audit_log_shop_idx on audit_log (shop_id, at desc);

/* ----------------------------------------------------------- recovery --- */

-- Single-use, short-lived. Only the hash is stored, like every other secret here.
create table if not exists recovery_tokens (
  token_hash text primary key,
  shop_id    text not null references shops(shop_id) on delete cascade,
  expires_at timestamptz not null,
  used_at    timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists recovery_tokens_shop_idx on recovery_tokens (shop_id);

/* ------------------------------------------------------------ billing --- */

alter table shops add column if not exists plan                text        not null default 'starter';
alter table shops add column if not exists subscription_status text        not null default 'trialing';
alter table shops add column if not exists trial_ends_at       timestamptz not null default (now() + interval '30 days');

/* ---------------------------------------------------------- retention --- */

alter table shops add column if not exists retention_days integer not null default 30;

/* ------------------------------------------------------------- access --- */

alter table shop_tokens     enable row level security;
alter table audit_log       enable row level security;
alter table recovery_tokens enable row level security;

grant select, insert, update, delete on public.shop_tokens     to service_role;
grant select, insert, update, delete on public.audit_log       to service_role;
grant select, insert, update, delete on public.recovery_tokens to service_role;
grant usage, select on sequence audit_log_id_seq to service_role;
