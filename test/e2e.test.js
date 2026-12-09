import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';

process.env.DEV_WEBHOOK_SECRET = 'test-secret';
delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_SERVICE_KEY;

const { createApp } = await import('../src/app.js');
const { resetMemory, _expireInMemory } = await import('../src/db.js');

let server, base;
before(async () => {
  server = createApp().listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());
beforeEach(() => resetMemory());

const sign = (body, secret = 'test-secret') =>
  createHmac('sha256', secret).update(body).digest('hex');

async function pay(payload, secret) {
  const body = JSON.stringify(payload);
  return fetch(`${base}/webhook/generic/demo`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-tapreceipt-signature': sign(body, secret) },
    body,
  });
}

const sale = (id = 'txn-1', tillId = 'till1') => ({
  transactionId: id,
  tillId,
  amountPence: 1297,
  items: [
    { name: 'Milk 2L', qty: 1, unitPence: 155 },
    { name: 'Bread', qty: 2, unitPence: 110 },
  ],
});

test('rejects a bad signature', async () => {
  const res = await pay(sale(), 'wrong-secret');
  assert.equal(res.status, 401);
});

test('rejects malformed payloads', async () => {
  const res = await pay({ transactionId: 'x', tillId: 'till1', amountPence: -5 });
  assert.equal(res.status, 400);
});

test('payment -> tap -> receipt page', async () => {
  assert.equal((await pay(sale())).status, 201);

  const tap = await fetch(`${base}/r/demo/till1`, { redirect: 'manual' });
  assert.equal(tap.status, 302);
  const loc = tap.headers.get('location');
  assert.match(loc, /^\/receipt\/[0-9a-f-]{36}$/);

  const page = await fetch(base + loc);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /Milk 2L/);
  assert.match(html, /£12\.97/);
});

test('a receipt can only be claimed by one tap', async () => {
  await pay(sale());
  const first = await fetch(`${base}/r/demo/till1`, { redirect: 'manual' });
  const second = await fetch(`${base}/r/demo/till1`, { redirect: 'manual' });
  assert.equal(first.status, 302);
  assert.equal(second.status, 404);
});

test('tap only matches the same till', async () => {
  await pay(sale('txn-a', 'till1'));
  const other = await fetch(`${base}/r/demo/till2`, { redirect: 'manual' });
  assert.equal(other.status, 404);
});

test('duplicate webhook is idempotent', async () => {
  assert.equal((await pay(sale('dup'))).status, 201);
  assert.equal((await pay(sale('dup'))).status, 200);
  const tap1 = await fetch(`${base}/r/demo/till1`, { redirect: 'manual' });
  const tap2 = await fetch(`${base}/r/demo/till1`, { redirect: 'manual' });
  assert.equal(tap1.status, 302);
  assert.equal(tap2.status, 404); // only one receipt existed
});

test('expired receipts return 410', async () => {
  const created = await (await pay(sale())).json();
  _expireInMemory(created.id);
  const res = await fetch(`${base}/receipt/${created.id}`);
  assert.equal(res.status, 410);
});

test('escapes HTML in item names', async () => {
  const s = sale();
  s.items[0].name = '<script>alert(1)</script>';
  const created = await (await pay(s)).json();
  const html = await (await fetch(`${base}/receipt/${created.id}`)).text();
  assert.ok(!html.includes('<script>alert(1)'));
});
