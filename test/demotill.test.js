import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { _setShop, _setDemoMode, _setTillMapping, resetMemory, getReceipt } from '../src/db.js';
import { hashToken } from '../src/auth.js';

let server, base, cookie, plainCookie;
test.before(async () => {
  process.env.SESSION_SECRET = 'demo-test';
  process.env.TR_NO_SWEEP = '1';
  resetMemory();
  _setShop('demoshop', 'Demo Shop', hashToken('tok'));
  _setDemoMode('demoshop', true);
  _setTillMapping('demoshop', 'stripe', 'tmr_A', 'till-1');
  _setShop('realshop', 'Real Shop', hashToken('tok2'));
  _setTillMapping('realshop', 'stripe', 'tmr_B', 'till-1');

  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  const sign = async (shop, token) => {
    const res = await fetch(`${base}/admin/${shop}/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token }),
      redirect: 'manual',
    });
    return res.headers.get('set-cookie').split(';')[0];
  };
  cookie = await sign('demoshop', 'tok');
  plainCookie = await sign('realshop', 'tok2');
});
test.after(() => server?.close());

const ringUp = (basket = 0, tillId = 'till-1') =>
  fetch(`${base}/admin/demoshop/demo/sale`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie },
    body: new URLSearchParams({ tillId, basket: String(basket) }),
    redirect: 'manual',
  });

/* -------------------------------------------------------- the gate --- */

test('a shop without the flag has no demo till at all', async () => {
  // 404, not 403: a real retailer should never learn the page exists.
  const res = await fetch(`${base}/admin/realshop/demo`, { headers: { cookie: plainCookie } });
  assert.equal(res.status, 404);
});

test('a shop without the flag cannot ring up a sale', async () => {
  const res = await fetch(`${base}/admin/realshop/demo/sale`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: plainCookie },
    body: new URLSearchParams({ tillId: 'till-1', basket: '0' }),
    redirect: 'manual',
  });
  assert.equal(res.status, 404);
});

test('the demo till needs a signed-in session', async () => {
  const res = await fetch(`${base}/admin/demoshop/demo`, { redirect: 'manual' });
  assert.notEqual(res.status, 200);
});

/* ------------------------------------------------- ring up and tap --- */

test('ringing up then tapping gives that receipt', async () => {
  // The whole point of the page: this is the sequence done in a meeting.
  const res = await ringUp(0);
  assert.equal(res.status, 302);
  const amount = Number(new URL(res.headers.get('location'), base).searchParams.get('amount'));
  assert.equal(amount, 585); // meal deal

  const tap = await fetch(`${base}/r/demoshop/till-1`, { redirect: 'manual' });
  assert.equal(tap.status, 302);
  const id = tap.headers.get('location').split('/').pop();
  const { receipt } = await getReceipt(id);
  assert.equal(receipt.amountPence, 585);
  assert.equal(receipt.items.length, 3);
});

test('a demo sale is stored as the demo provider, not as a real one', async () => {
  // So nobody mistakes rung-up sales for takings when they look at the data.
  await ringUp(1);
  const tap = await fetch(`${base}/r/demoshop/till-1`, { redirect: 'manual' });
  const id = tap.headers.get('location').split('/').pop();
  const { receipt } = await getReceipt(id);
  assert.equal(receipt.provider, 'demo');
});

test('a second tap on one sale gets nothing', async () => {
  // Claim-once still applies, and showing this off is a good demo moment.
  await ringUp(3);
  const first = await fetch(`${base}/r/demoshop/till-1`, { redirect: 'manual' });
  assert.equal(first.status, 302);
  const second = await fetch(`${base}/r/demoshop/till-1`, { redirect: 'manual' });
  assert.equal(second.status, 404);
  assert.match(await second.text(), /no recent receipt/i);
});

test('each basket rings up its own total', async () => {
  const totals = [];
  for (const i of [0, 1, 2, 3]) {
    const res = await ringUp(i, 'till-1');
    totals.push(Number(new URL(res.headers.get('location'), base).searchParams.get('amount')));
    await fetch(`${base}/r/demoshop/till-1`, { redirect: 'manual' });
  }
  assert.equal(new Set(totals).size, 4, 'baskets should not all total the same');
  assert.deepEqual(totals, [585, 575, 1699, 100]);
});

test('a made-up basket is refused', async () => {
  const res = await ringUp(99);
  assert.equal(res.status, 400);
});

/* ---------------------------------------------------------- the page --- */

test('the page shows the countdown and the card URLs', async () => {
  const res = await ringUp(0);
  const loc = res.headers.get('location');
  const html = await (await fetch(base + loc, { headers: { cookie } })).text();
  assert.match(html, /left to tap/);
  assert.match(html, /\/r\/demoshop\/till-1\//, 'should show the card URL to write');
  assert.match(html, /£5\.85/);
});

test('the dashboard warns that demo mode is on', async () => {
  const html = await (await fetch(`${base}/admin/demoshop`, { headers: { cookie } })).text();
  assert.match(html, /Demo mode is on/i);
});

test('a normal shop gets no such warning', async () => {
  const html = await (await fetch(`${base}/admin/realshop`, { headers: { cookie: plainCookie } })).text();
  assert.ok(!/Demo mode is on/i.test(html));
});
