-- A retailer with twelve branches wants one sign-in and one place to compare
-- them, not twelve tokens and twelve dashboards.
--
-- A group has its own access token. That token opens the group view and every
-- shop inside it, so head office does not have to collect a token per branch.
-- A shop's own tokens are unaffected: a branch manager keeps access to their
-- branch and gains nothing else.

create table if not exists shop_groups (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  token_hash  text not null,
  created_at  timestamptz not null default now()
);

create index if not exists shop_groups_token_idx on shop_groups (token_hash);

alter table shops add column if not exists group_id uuid references shop_groups(id) on delete set null;
create index if not exists shops_group_idx on shops (group_id) where group_id is not null;

alter table shop_groups enable row level security;
grant select, insert, update, delete on public.shop_groups to service_role;
