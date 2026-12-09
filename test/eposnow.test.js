import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_SERVICE_KEY;
process.env.SESSION_SECRET = 'test-session-secret';
process.env.PUBLIC_BASE_URL = 'https://tapreceipt.example';
process.env.TR_NO_SWEEP = '1';

const { createApp } = await import('../src/app.js');
const { resetMemory, _setShop, _setProvider, _setTillMapping } = await import('../src/db.js');
const { toMinorUnits, extractItems } = await import('../src/providers/eposnow.js');
const { hashToken } = await import('../src/auth.js');

let server, base;
before(() => {
  server = createApp().listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const CREDS = { username: 'epos-key', password: 'epos-secret' };
beforeEach(() => {
  resetMemory();
  _setShop('s1', 'Corner Shop', hashToken('tok'));
  _setProvider('s1', 'eposnow', JSON.stringify(CREDS), { amountFormat: 'decimal', currency: 'GBP' });
  _setTillMapping('s1', 'eposnow', '42', 'till1');
});

const basic = (u, p) => 'Basic ' + Buffer.from(`${u}:${p}`).toString('base64');

const send = (txn, { auth = basic(CREDS.username, CREDS.password), object = 'Transaction', action = 'Create' } = {}) =>
  fetch(`${base}/webhook/eposnow/s1`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: auth,
      'epos-object': object,
      'epos-action': action,
    },
    body: JSON.stringify(txn),
  });

const receiptHtml = async () => {
  const tap = await fetch(`${base}/r/s1/till1`, { redirect: 'manual' });
  assert.equal(tap.status, 302, 'expected a claimable receipt');
  return (await fetch(base + tap.headers.get('location'))).text();
};

const SALE = {
  Id: 90125,
  DeviceId: 42,
  Amount: 12.97,
  DateTime: '2026-12-09T21:00:00Z',
  TransactionItems: [
    { ProductName: 'Flat white', Quantity: 1, UnitPrice: 3.2 },
    { ProductName: 'Almond croissant', Quantity: 2, UnitPrice: 4.885 },
  ],
};

/* ------------------------------------------------- amount conversion --- */

test('decimal amounts convert to pence', () => {
  assert.equal(toMinorUnits(12.97, 'decimal'), 1297);
  assert.equal(toMinorUnits(0.1, 'decimal'), 10);
  assert.equal(toMinorUnits(19.995, 'decimal'), 2000); // rounds, no float drift
});

test('minor-unit amounts pass through untouched', () => {
  assert.equal(toMinorUnits(1297, 'minor'), 1297);
});

test('a fractional value declared as minor units is rejected, not silently rounded', () => {
  assert.throws(() => toMinorUnits(12.97, 'minor'));
});

test('a non-numeric amount is rejected', () => {
  assert.throws(() => toMinorUnits('not a number', 'decimal'));
});

/* ------------------------------------------------------- line items --- */

test('line items are read from the documented field names', () => {
  const items = extractItems(SALE.TransactionItems, 'decimal');
  assert.deepEqual(items[0], { name: 'Flat white', qty: 1, unitPence: 320 });
});

test('alternative field names are tolerated', () => {
  const items = extractItems([{ Name: 'Tea', Qty: 2, Price: 1.5 }], 'decimal');
  assert.deepEqual(items, [{ name: 'Tea', qty: 2, unitPence: 150 }]);
});

test('an unrecognisable line is skipped rather than invented', () => {
  const items = extractItems([{ Mystery: 'x' }, { ProductName: 'Tea', UnitPrice: 1 }], 'decimal');
  assert.equal(items.length, 1);
});

test('missing line items leave a total-only receipt rather than failing', () => {
  assert.deepEqual(extractItems(undefined, 'decimal'), []);
});

/* ------------------------------------------------------------- auth --- */

test('correct Basic Auth is accepted and the sale is stored with its items', async () => {
  assert.equal((await send(SALE)).status, 201);
  const html = await receiptHtml();
  assert.match(html, /Flat white/);
  assert.match(html, /Almond croissant/);
  assert.match(html, /£12\.97/);
});

test('a wrong password is rejected', async () => {
  assert.equal((await send(SALE, { auth: basic(CREDS.username, 'wrong') })).status, 401);
});

test('a wrong username is rejected', async () => {
  assert.equal((await send(SALE, { auth: basic('wrong', CREDS.password) })).status, 401);
});

test('a missing Authorization header is rejected', async () => {
  const res = await fetch(`${base}/webhook/eposnow/s1`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'epos-object': 'Transaction' },
    body: JSON.stringify(SALE),
  });
  assert.equal(res.status, 401);
});

test('a non-Basic Authorization scheme is rejected', async () => {
  assert.equal((await send(SALE, { auth: 'Bearer some-token' })).status, 401);
});

/* ----------------------------------------------------------- routing --- */

test('non-transaction objects are acknowledged but ignored', async () => {
  const res = await send({ Id: 1 }, { object: 'Booking', action: 'Update' });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).ignored, true);
});

test('the Epos Now DeviceId maps to a till', async () => {
  await send(SALE);
  assert.equal((await fetch(`${base}/r/s1/till1`, { redirect: 'manual' })).status, 302);
});

test('an unmapped DeviceId is reported for setup, not stored', async () => {
  const res = await send({ ...SALE, Id: 2, DeviceId: 999 });
  const json = await res.json();
  assert.equal(json.stored, false);
  assert.equal(json.deviceRef, '999');
});

/* ------------------------------------------------- payload shape guard --- */

test('an id-only webhook is refused with a clear message, not stored as £0', async () => {
  // The docs do not say whether the body carries the whole transaction.
  const res = await send({ Id: 777, DeviceId: 42 });
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /only an id/);
});

test('misconfigured amount format cannot silently produce a 100x receipt', async () => {
  // Shop says minor units; Epos Now sends 12.97. Better to refuse than bill £1,297.
  resetMemory();
  _setShop('s1', 'Corner Shop', hashToken('tok'));
  _setProvider('s1', 'eposnow', JSON.stringify(CREDS), { amountFormat: 'minor' });
  _setTillMapping('s1', 'eposnow', '42', 'till1');

  const res = await send(SALE);
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /minor units/);
});

test('a shop configured for minor units reads integer amounts correctly', async () => {
  resetMemory();
  _setShop('s1', 'Corner Shop', hashToken('tok'));
  _setProvider('s1', 'eposnow', JSON.stringify(CREDS), { amountFormat: 'minor' });
  _setTillMapping('s1', 'eposnow', '42', 'till1');

  await send({ Id: 5, DeviceId: 42, Amount: 1297, TransactionItems: [] });
  assert.match(await receiptHtml(), /£12\.97/);
});
