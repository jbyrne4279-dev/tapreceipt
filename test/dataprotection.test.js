import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_SERVICE_KEY;
process.env.SESSION_SECRET = 'test-session-secret';
process.env.PUBLIC_BASE_URL = 'https://tapreceipt.example';
process.env.TR_NO_SWEEP = '1';

const { createApp } = await import('../src/app.js');
const {
  resetMemory, _setShop, _setProvider, _setTillMapping, _expireInMemory,
  insertReceipt, purgeExpiredReceipts, eraseShop, hoursSinceLastReceipt,
  getReceipt, getShop, getProviderConfig,
} = await import('../src/db.js');
const { hashToken } = await import('../src/auth.js');

let server, base;
before(() => {
  server = createApp().listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

let cookie;
beforeEach(async () => {
  resetMemory();
  _setShop('s1', 'Corner Shop', hashToken('tok'));
  _setShop('s2', 'Rival Shop', hashToken('other'));
  _setProvider('s1', 'generic', 'sec');
  _setTillMapping('s1', 'generic', 'd1', 'till1');
  const res = await fetch(`${base}/admin/s1/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ token: 'tok' }),
    redirect: 'manual',
  });
  cookie = res.headers.get('set-cookie').split(';')[0];
});

const add = (txn, shopId = 's1') =>
  insertReceipt({
    shopId, tillId: 'till1', provider: 'generic', providerTxnId: txn,
    amountPence: 500, currency: 'GBP', items: [],
  });

/* ------------------------------------------------------- retention --- */

test('expired receipts are deleted, not just hidden', async () => {
  const { receipt } = await add('r1');
  _expireInMemory(receipt.id);

  // Hidden from the customer...
  assert.equal((await fetch(`${base}/receipt/${receipt.id}`)).status, 410);
  // ...but still present until purged, which is the gap this closes.
  assert.ok((await getReceipt(receipt.id)).receipt);

  assert.equal(await purgeExpiredReceipts(), 1);
  assert.equal((await getReceipt(receipt.id)).receipt, null);
  assert.equal((await fetch(`${base}/receipt/${receipt.id}`)).status, 404);
});

test('purging leaves live receipts alone', async () => {
  const { receipt: live } = await add('r2');
  const { receipt: dead } = await add('r3');
  _expireInMemory(dead.id);

  assert.equal(await purgeExpiredReceipts(), 1);
  assert.ok((await getReceipt(live.id)).receipt);
});

test('purging an empty store is a no-op, not an error', async () => {
  assert.equal(await purgeExpiredReceipts(), 0);
});

/* --------------------------------------------------------- erasure --- */

test('erasing a shop removes its receipts, settings and connections', async () => {
  await add('e1');
  await add('e2');
  assert.equal(await eraseShop('s1'), 2);

  assert.equal(await getShop('s1'), null);
  assert.equal(await getProviderConfig('s1', 'generic'), null);
});

test('erasing one shop leaves another untouched', async () => {
  _setProvider('s2', 'generic', 'sec2');
  _setTillMapping('s2', 'generic', 'd9', 'till1');
  await add('x1', 's2');

  await eraseShop('s1');
  assert.ok(await getShop('s2'));
  assert.ok(await getProviderConfig('s2', 'generic'));
});

test('erasure through the dashboard requires typing the shop id', async () => {
  await add('e3');
  const bad = await fetch(`${base}/admin/s1/erase`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ confirm: 'wrong' }),
    redirect: 'manual',
  });
  assert.equal(bad.status, 400);
  assert.ok(await getShop('s1'), 'shop must survive a failed confirmation');
});

test('erasure works when confirmed, and kills the customer link', async () => {
  const { receipt } = await add('e4');
  const res = await fetch(`${base}/admin/s1/erase`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ confirm: 's1' }),
    redirect: 'manual',
  });
  assert.equal(res.status, 200);
  assert.equal((await fetch(`${base}/receipt/${receipt.id}`)).status, 404);
});

test('one shop cannot erase another', async () => {
  const res = await fetch(`${base}/admin/s2/erase`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ confirm: 's2' }),
    redirect: 'manual',
  });
  assert.equal(res.status, 302);
  assert.ok(await getShop('s2'));
});

/* -------------------------------------------------------- alerting --- */

test('a shop with no receipts ever is not warned', async () => {
  assert.equal(await hoursSinceLastReceipt('s1'), null);
});

test('a recent receipt means no warning', async () => {
  await add('a1');
  assert.ok((await hoursSinceLastReceipt('s1')) < 1);
});

test('the dashboard warns when nothing has arrived for a day', async () => {
  const { receipt } = await add('a2');
  const { _setCreatedAt } = await import('../src/db.js');
  _setCreatedAt(receipt.id, new Date(Date.now() - 50 * 3600 * 1000).toISOString());

  const html = await (await fetch(`${base}/admin/s1`, { headers: { cookie } })).text();
  assert.match(html, /No receipts for 2 days/);
});

/* ----------------------------------------------------- legal pages --- */

test('privacy and terms pages are public', async () => {
  const p = await fetch(`${base}/privacy`);
  assert.equal(p.status, 200);
  const html = await p.text();
  assert.match(html, /30 days/);
  assert.match(html, /ico\.org\.uk/);

  assert.equal((await fetch(`${base}/terms`)).status, 200);
});

test('the landing page links to both', async () => {
  const html = await (await fetch(`${base}/`)).text();
  assert.match(html, /href="\/privacy"/);
  assert.match(html, /href="\/terms"/);
});

/* ------------------------------------------------------ missed tap --- */

test('a receipt detail page carries a QR for a customer who missed the tap', async () => {
  const { receipt } = await add('q1');
  const html = await (await fetch(`${base}/admin/s1/receipts/${receipt.id}`, { headers: { cookie } })).text();
  assert.match(html, /missed the tap/i);
  assert.match(html, /<svg/);
});
