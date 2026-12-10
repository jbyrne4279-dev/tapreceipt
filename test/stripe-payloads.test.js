import test from 'node:test';
import assert from 'node:assert/strict';
import { stripe } from '../src/providers/stripe.js';
import { itemsFromMetadata } from '../src/providers/stripe.js';

/* Shapes taken from Stripe's documented objects for the current API version. */

const chargeSucceeded = (over = {}) => ({
  type: 'charge.succeeded',
  data: { object: {
    id: 'ch_3QabcDEF', object: 'charge', payment_intent: 'pi_3QabcDEF',
    amount: 1297, amount_captured: 1297, currency: 'gbp',
    payment_method_details: { type: 'card_present', card_present: { reader: 'tmr_FkJ2Qa' } },
    metadata: {}, ...over,
  } },
});

const piSucceeded = (over = {}) => ({
  type: 'payment_intent.succeeded',
  data: { object: {
    id: 'pi_3QabcDEF', object: 'payment_intent',
    amount: 1297, amount_received: 1297, currency: 'gbp',
    // Stripe removed `charges` in API version 2022-11-15; latest_charge is a
    // bare id and webhook payloads cannot be expanded.
    latest_charge: 'ch_3QabcDEF',
    metadata: {}, ...over,
  } },
});

/* ----------------------------------------------- where the till comes from --- */

test('a Terminal reader is read from charge.succeeded', () => {
  // This is the only event that names the reader at all.
  const n = stripe.parse({ body: chargeSucceeded() });
  assert.equal(n.kind, 'payment');
  assert.equal(n.tillRef, 'tmr_FkJ2Qa');
  assert.equal(n.amountPence, 1297);
});

test('both events key on the PaymentIntent, so one sale is one receipt', () => {
  // Stripe sends both for a Terminal payment. Keyed on the charge id they
  // would have become two receipts and the shopper would see the wrong one.
  assert.equal(
    stripe.parse({ body: chargeSucceeded() }).providerTxnId,
    stripe.parse({ body: piSucceeded() }).providerTxnId,
  );
});

test('payment_intent.succeeded alone has no reader, so metadata must name the till', () => {
  // The regression that started this: the adapter used to look for
  // pi.charges.data[0]…reader, an attribute Stripe deleted. It silently
  // never matched, so a shop sending only this event got unmapped tills.
  assert.equal(stripe.parse({ body: piSucceeded() }).tillRef, null);
  assert.equal(
    stripe.parse({ body: piSucceeded({ metadata: { till_id: 'till-3' } }) }).tillRef,
    'till-3',
  );
});

test('a configured metadata key is honoured', () => {
  const n = stripe.parse({
    body: piSucceeded({ metadata: { lane: 'till-7' } }),
    config: { tillKey: 'lane' },
  });
  assert.equal(n.tillRef, 'till-7');
});

/* --------------------------------------------------------- the basket --- */

test('no metadata means a total-only receipt, not a failure', () => {
  // Stripe only ever sees an amount; lines exist because the POS attached
  // them. A plain Stripe shop gets totals, and that is normal.
  const n = stripe.parse({ body: chargeSucceeded() });
  assert.deepEqual(n.items, []);
  assert.equal(n.amountPence, 1297);
});

test('a basket too long for one metadata value is rejoined across keys', () => {
  // A value caps at 500 characters, roughly eight lines — not a weekly shop.
  const basket = Array.from({ length: 14 }, (_, i) => ({
    name: `Grocery line ${i}`, unitPence: 100 + i, qty: 1,
  }));
  const json = JSON.stringify(basket);
  assert.ok(json.length > 500, 'fixture must exceed one metadata value');

  const metadata = {};
  let n = 0;
  for (let i = 0; i < json.length; i += 400) {
    metadata[n === 0 ? 'items' : `items_${n}`] = json.slice(i, i + 400);
    n += 1;
  }
  const parsed = stripe.parse({ body: chargeSucceeded({ metadata }) });
  assert.equal(parsed.items.length, 14);
  assert.equal(parsed.items[13].name, 'Grocery line 13');
});

test('a gap in the numbered keys stops the join rather than skipping', () => {
  // items_2 without items_1 means the POS dropped a chunk; joining across the
  // hole would produce a corrupt basket that silently parses to fewer lines.
  const items = itemsFromMetadata({
    items: '[{"name":"Milk","unitPence":135,"qty":1}]',
    items_2: 'junk',
  });
  assert.equal(items.length, 1);
});

test('malformed basket JSON yields a total-only receipt, never an error', () => {
  const n = stripe.parse({ body: chargeSucceeded({ metadata: { items: '{not json' } }) });
  assert.deepEqual(n.items, []);
});

/* ---------------------------------------------------------- refunds --- */

test('a refund points back at the PaymentIntent the payment was stored under', () => {
  const n = stripe.parse({
    body: { type: 'charge.refunded', data: { object: {
      id: 'ch_3QabcDEF', payment_intent: 'pi_3QabcDEF', amount_refunded: 500 } } },
  });
  assert.equal(n.kind, 'refund');
  assert.equal(n.originalTxnId, 'pi_3QabcDEF');
  assert.equal(n.amountPence, 500);
});

test('unrelated events are ignored, not treated as payments', () => {
  assert.equal(stripe.parse({ body: { type: 'customer.created', data: { object: {} } } }).kind, 'ignore');
});

/* ------------------------------------------- telling the shop about it --- */

test('a shop with no itemised receipts is told why', async () => {
  const { createApp } = await import('../src/app.js');
  const { _setShop, insertReceipt, resetMemory } = await import('../src/db.js');
  const { hashToken } = await import('../src/auth.js');
  process.env.SESSION_SECRET = 'cov-test';
  process.env.TR_NO_SWEEP = '1';
  resetMemory();
  _setShop('cov', 'Cov Shop', hashToken('t'));
  for (let i = 0; i < 3; i++) {
    await insertReceipt({ shopId: 'cov', tillId: 'till-1', provider: 'stripe',
      providerTxnId: `pi_${i}`, amountPence: 500, currency: 'GBP', items: [] });
  }
  const server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const login = await fetch(`${base}/admin/cov/login`, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ token: 't' }), redirect: 'manual' });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const html = await (await fetch(`${base}/admin/cov`, { headers: { cookie } })).text();
  assert.match(html, /totals only/i);
  assert.match(html, /stripe/i);
  server.close();
});

test('a shop with itemised receipts is not nagged', async () => {
  const { createApp } = await import('../src/app.js');
  const { _setShop, insertReceipt, resetMemory } = await import('../src/db.js');
  const { hashToken } = await import('../src/auth.js');
  resetMemory();
  _setShop('cov2', 'Cov Two', hashToken('t'));
  await insertReceipt({ shopId: 'cov2', tillId: 'till-1', provider: 'eposnow',
    providerTxnId: 'e1', amountPence: 500, currency: 'GBP',
    items: [{ name: 'Milk', unitPence: 135, qty: 1 }] });
  const server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const login = await fetch(`${base}/admin/cov2/login`, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ token: 't' }), redirect: 'manual' });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const html = await (await fetch(`${base}/admin/cov2`, { headers: { cookie } })).text();
  assert.ok(!/totals only/i.test(html));
  server.close();
});
