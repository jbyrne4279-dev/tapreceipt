-- Demo trading history for a shop, generated inside Postgres.
--
-- Run this against the project, then set the shop's branding from the Receipt
-- design page. It is additive and idempotent: existing receipts are left alone
-- and re-running skips rows it already created, so it is safe to run on a live
-- project without a delete step.
--
-- Change 'shop1' below to seed a different shop.
--
-- Roughly 1,150 receipts over 21 days across three tills: a convenience
-- store's pattern, with a lunch peak, a busy Saturday, a short Sunday, small
-- baskets and a 68% collection rate. Numbers a retailer will recognise matter
-- more here than volume — an inflated demo invites the wrong questions.

select setseed(0.4242);  -- deterministic, so the demo can be rebuilt as it was

with
prods(name, unit_pence, w) as (values
  ('Semi Skimmed Milk 2 Pint',135,10),('Hovis Soft White 800g',140,8),
  ('Free Range Eggs 6pk',215,5),('Bananas Loose',85,5),
  ('Walkers Cheese & Onion 6pk',185,4),('Coca-Cola 500ml',165,6),
  ('Cadbury Dairy Milk 110g',200,4),('Heinz Baked Beans 415g',125,4),
  ('PG Tips 80 Bags',350,2),('Cathedral City Mature 350g',400,2),
  ('Lurpak Slightly Salted 250g',275,2),('Andrex Classic Clean 4 Roll',285,2),
  ('Warburtons Crumpets 6pk',110,3),('Richmond Thick Sausages 8pk',250,2),
  ('Napolina Chopped Tomatoes 400g',95,3),('Kelloggs Corn Flakes 720g',325,1),
  ('Cucumber Each',75,3),('Chicken Breast Fillets 650g',549,1),
  ('Yorkshire Tea 40 Bags',220,2),('Hob Nobs 262g',175,2),
  ('Red Bull 250ml',155,3),('Evening Post',100,2),
  ('Lucozade Orange 380ml',140,3),('Mars Bar',95,4)
),
-- w repeats a line in the pool, so milk and bread carry the shop as they do in life
pool as (select p.name, p.unit_pence from prods p, generate_series(1, p.w)),
days as (
  select g as d, date_trunc('day', now()) - make_interval(days => g) as day
  from generate_series(0, 20) g
),
counts as (
  select d, day,
    case extract(dow from day) when 6 then 78 when 0 then 38
    else 48 + floor(random() * 17)::int end as n
  from days
),
tx as (
  select c.d, i,
    -- repeated hours weight the day: a lunch peak, then an evening run home
    c.day + make_interval(
      hours => (array[7,8,8,9,10,11,12,12,12,13,13,14,15,16,16,17,17,18,19,20])[1 + floor(random()*20)::int],
      mins  => floor(random()*60)::int,
      secs  => floor(random()*60)::int) as at,
    'till-' || (1 + floor(random()*3))::int as till_id,
    (random() < 0.68) as claimed,
    (case when random() < 0.42 then 1 + floor(random()*2) else 2 + floor(random()*4) end)::int as n_items
  from counts c, generate_series(1, c.n) i
),
picked as (
  -- one lateral, so the items and the total come from the same draw
  select t.d, t.i, t.at, t.till_id, t.claimed, agg.items, agg.amt
  from tx t
  cross join lateral (
    select jsonb_agg(jsonb_build_object('name', x.name, 'unitPence', x.unit_pence, 'qty', 1)) as items,
           sum(x.unit_pence) as amt
    from (select name, unit_pence from pool order by random() limit t.n_items) x
  ) agg
)
insert into receipts
  (shop_id, till_id, provider, provider_txn_id, amount_pence, currency, items,
   created_at, claimed_at, expires_at, device_ref)
select 'shop1', till_id, 'stripe', 'pi_demo_' || d || '_' || i, amt, 'GBP', items, at,
  case when claimed then at + make_interval(secs => 4 + floor(random()*18)::int) end,
  at + interval '30 days',
  case till_id when 'till-1' then 'tmr_7FkJ2Qa' when 'till-2' then 'tmr_M3xP9vL' else 'tmr_Z8bR4nW' end
from picked
where at < now()          -- never a sale dated in the future
on conflict (provider, provider_txn_id) do nothing;

-- Branding. The VAT number goes in the shop's VAT field, not in a header line:
-- putting it in both prints it twice on every receipt.
update shops set
  name = 'Corner Shop',
  claim_window_seconds = 25,
  branding = '{
    "logoUrl": null,
    "accentColour": "#1a6fa8",
    "vatRate": 20,
    "vatNumber": "417 2290 55",
    "promoUrl": null,
    "promoText": "10% off your next visit before 31 January",
    "footerText": null,
    "returnsPolicy": "Returns accepted within 28 days with this receipt.",
    "thanksMessage": "Thanks for shopping with us.",
    "headerLines": ["12 Kirkgate, Leeds LS1 6BY", "0113 496 0188"]
  }'::jsonb
where shop_id = 'shop1';

-- Three tills, each with its own terminal and its one card.
insert into till_mappings (shop_id, provider, device_ref, till_id) values
  ('shop1', 'stripe', 'tmr_7FkJ2Qa', 'till-1'),
  ('shop1', 'stripe', 'tmr_M3xP9vL', 'till-2'),
  ('shop1', 'stripe', 'tmr_Z8bR4nW', 'till-3')
on conflict do nothing;

insert into till_cards (shop_id, till_id, card_id) values
  ('shop1', 'till-1', 'demo1copsfr'),
  ('shop1', 'till-2', 'demo2cty6r6'),
  ('shop1', 'till-3', 'demo31xpbat')
on conflict do nothing;

-- Card details, so seeded receipts carry what a card network requires a
-- receipt to show. Re-running only fills what is still missing.
with picked as (
  select r.id, r.till_id, r.provider_txn_id,
         (1 + floor(random() * 5))::int as card,
         lpad((floor(random() * 10000))::int::text, 4, '0') as last4,
         lpad((floor(random() * 1000000))::int::text, 6, '0') as auth,
         case when random() < 0.88 then 'contactless' else 'chip' end as entry
  from receipts r
  where r.shop_id = 'shop1' and r.payment is null
)
update receipts r
set payment = jsonb_build_object(
      'brand',   (array['mastercard','visa','visa','mastercard','amex'])[p.card],
      'funding', (array['debit','debit','credit','credit','credit'])[p.card],
      'last4',   p.last4,
      'entry',   p.entry,
      'aid',     (array['A0000000041010','A0000000031010','A0000000031010',
                        'A0000000041010','A000000025010401'])[p.card],
      'application', (array['Debit Mastercard','VISA DEBIT','VISA CREDIT',
                            'Mastercard','AMERICAN EXPRESS'])[p.card],
      'accountType', (array['checking','checking','credit','credit','credit'])[p.card],
      'authCode',    p.auth,
      'merchantId',  '***30644',
      'terminalId',  case p.till_id when 'till-1' then 'tmr_7FkJ2Qa'
                                    when 'till-2' then 'tmr_M3xP9vL'
                                    else 'tmr_Z8bR4nW' end,
      'reference',   p.provider_txn_id,
      'method',      'card')
from picked p where r.id = p.id;

-- UK VAT: most groceries are zero-rated (F), while confectionery, soft drinks
-- and household goods are standard-rated (V). Marked per line, as paper does.
with flagged as (
  select r.id,
         jsonb_agg(item || jsonb_build_object('vatCode',
           case when item->>'name' in (
             'Cadbury Dairy Milk 110g','Coca-Cola 500ml','Red Bull 250ml',
             'Lucozade Orange 380ml','Mars Bar','Hob Nobs 262g',
             'Andrex Classic Clean 4 Roll','Walkers Cheese & Onion 6pk'
           ) then 'V' else 'F' end) order by ord) as items
  from receipts r,
       lateral jsonb_array_elements(r.items) with ordinality as t(item, ord)
  where r.shop_id = 'shop1' and jsonb_array_length(r.items) > 0
    and not (r.items->0 ? 'vatCode')
  group by r.id
)
update receipts r set items = f.items from flagged f where r.id = f.id;

-- The remaining header fields a Morrisons receipt carries: company, address,
-- phone and store manager, plus the returns policy.
update shops set branding = branding || jsonb_build_object(
    'headerLines', '["Corner Shop Retail Ltd  LS1 6BY",
                     "12 Kirkgate, Leeds LS1 6BY",
                     "0113 496 0188",
                     "Store Manager - Dani Okafor"]'::jsonb,
    'returnsPolicy', 'Returns accepted within 28 days with this receipt. This does not affect your statutory rights.',
    'labelTotal', 'BALANCE DUE')
where shop_id = 'shop1';
