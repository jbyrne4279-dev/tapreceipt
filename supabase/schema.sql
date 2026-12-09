-- TapReceipt schema. Run once in the Supabase SQL editor.
-- The server uses the service-role key, so RLS is enabled with no public policies.

create table if not exists shops (
  shop_id        text primary key,
  name           text not null,
  webhook_secret text not null,
  created_at     timestamptz not null default now()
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

alter table shops    enable row level security;
alter table receipts enable row level security;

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

-- Only the server (service role) may claim receipts.
revoke execute on function claim_latest_receipt(text, text, int) from public, anon, authenticated;
grant execute on function claim_latest_receipt(text, text, int) to service_role;
