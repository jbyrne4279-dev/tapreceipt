-- TapReceipt schema. Run once in the Supabase SQL editor.
-- The server uses the service-role key, so RLS is on with no public policies.

create table if not exists shops (
  shop_id        text primary key,
  name           text not null,
  webhook_secret text not null,
  created_at     timestamptz not null default now()
);

-- One row per shop per payment provider they use.
create table if not exists shop_providers (
  shop_id        text not null references shops(shop_id) on delete cascade,
  provider       text not null,
  signing_secret text not null,
  config         jsonb not null default '{}'::jsonb,
  enabled        boolean not null default true,
  created_at     timestamptz not null default now(),
  primary key (shop_id, provider)
);

-- Maps a provider's own device/terminal/location id to a TapReceipt till.
create table if not exists till_mappings (
  shop_id    text not null references shops(shop_id) on delete cascade,
  provider   text not null,
  device_ref text not null,
  till_id    text not null,
  created_at timestamptz not null default now(),
  primary key (shop_id, provider, device_ref)
);

create index if not exists till_mappings_lookup
  on till_mappings (shop_id, provider, device_ref);

-- Device ids seen on verified webhooks but not yet mapped, so setup can
-- offer them as a choice instead of asking the retailer to find them.
create table if not exists unmapped_devices (
  shop_id    text not null references shops(shop_id) on delete cascade,
  provider   text not null,
  device_ref text not null,
  last_seen  timestamptz not null default now(),
  seen_count integer not null default 1,
  primary key (shop_id, provider, device_ref)
);

create table if not exists receipts (
  id              uuid primary key default gen_random_uuid(),
  shop_id         text not null references shops(shop_id),
  till_id         text not null,
  provider        text not null,
  provider_txn_id text not null,
  amount_pence    integer not null check (amount_pence >= 0),
  currency        text not null default 'GBP',
  items           jsonb not null default '[]'::jsonb,
  created_at      timestamptz not null default now(),
  claimed_at      timestamptz,
  expires_at      timestamptz not null default (now() + interval '30 days'),
  unique (provider, provider_txn_id)
);

create index if not exists receipts_till_idx
  on receipts (shop_id, till_id, created_at desc);

alter table shops            enable row level security;
alter table shop_providers   enable row level security;
alter table till_mappings    enable row level security;
alter table unmapped_devices enable row level security;
alter table receipts         enable row level security;

-- Atomically hands the newest unclaimed receipt at a till to exactly one tapper.
create or replace function claim_latest_receipt(
  p_shop text, p_till text, p_window_seconds int
) returns receipts
language sql
set search_path = public
as $$
  update receipts
     set claimed_at = now()
   where id = (
     select id from receipts
      where shop_id = p_shop
        and till_id = p_till
        and claimed_at is null
        and created_at > now() - make_interval(secs => p_window_seconds)
      order by created_at desc
      limit 1
      for update skip locked
   )
  returning *;
$$;

create or replace function note_unmapped_device(p_shop text, p_provider text, p_ref text)
returns void
language sql
set search_path = public
as $$
  insert into unmapped_devices (shop_id, provider, device_ref)
  values (p_shop, p_provider, p_ref)
  on conflict (shop_id, provider, device_ref)
  do update set last_seen = now(), seen_count = unmapped_devices.seen_count + 1;
$$;

-- Only the server (service role) may call these or touch the tables.
revoke execute on function claim_latest_receipt(text, text, int) from public, anon, authenticated;
revoke execute on function note_unmapped_device(text, text, text) from public, anon, authenticated;
grant execute on function claim_latest_receipt(text, text, int) to service_role;
grant execute on function note_unmapped_device(text, text, text) to service_role;

grant usage on schema public to service_role;
grant select, insert, update, delete on public.shops            to service_role;
grant select, insert, update, delete on public.shop_providers   to service_role;
grant select, insert, update, delete on public.till_mappings    to service_role;
grant select, insert, update, delete on public.unmapped_devices to service_role;
grant select, insert, update, delete on public.receipts         to service_role;

-- Named receipt designs a shop can switch between.
create table if not exists receipt_styles (
  id         uuid primary key default gen_random_uuid(),
  shop_id    text not null references shops(shop_id) on delete cascade,
  name       text not null,
  branding   jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (shop_id, name)
);

create index if not exists receipt_styles_shop_idx on receipt_styles (shop_id, created_at);
alter table receipt_styles enable row level security;
grant select, insert, update, delete on public.receipt_styles to service_role;
