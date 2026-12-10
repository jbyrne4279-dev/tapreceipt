-- One NFC card per till, enforced by the database rather than by the UI.
--
-- Two terminals mapped to the same till, or two cards encoded with the same
-- till URL, make shoppers receive each other's receipts: each tap takes the
-- newest unclaimed receipt for that till, so two interleaved queues get
-- swapped. Nothing errors and nothing logs, which is what makes it dangerous.
--
-- A card now carries its own id. Replacing a card revokes the old one, so a
-- stale spare that resurfaces months later is refused instead of quietly
-- pulling receipts out of a live till's queue.

create table if not exists till_cards (
  shop_id    text not null references shops(shop_id) on delete cascade,
  till_id    text not null,
  card_id    text not null,
  label      text,
  issued_at  timestamptz not null default now(),
  revoked_at timestamptz,
  primary key (shop_id, card_id)
);

-- The constraint that does the work: at most one live card per till. A revoked
-- card keeps its row (so a tap on it can be told apart from a card that never
-- existed) but no longer occupies the slot.
create unique index if not exists till_cards_one_live_per_till
  on till_cards (shop_id, till_id)
  where revoked_at is null;

create index if not exists till_cards_lookup on till_cards (shop_id, card_id);

-- Which terminal filed a receipt. Needed to spot two terminals feeding one
-- till; null for receipts stored before this migration.
alter table receipts add column if not exists device_ref text;

-- Observed collisions, so the dashboard can show a shop that its tills are
-- crossed rather than leaving it to find out from a customer.
create table if not exists till_collisions (
  shop_id    text not null references shops(shop_id) on delete cascade,
  till_id    text not null,
  device_a   text not null,
  device_b   text not null,
  seen_count integer not null default 1,
  last_seen  timestamptz not null default now(),
  primary key (shop_id, till_id)
);

alter table till_cards      enable row level security;
alter table till_collisions enable row level security;
grant select, insert, update, delete on public.till_cards      to service_role;
grant select, insert, update, delete on public.till_collisions to service_role;
