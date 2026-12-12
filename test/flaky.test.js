import test from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { createApp } from '../src/app.js';
import { _setShop, resetMemory, insertReceipt, issueCard, getReceipt } from '../src/db.js';
import { hashToken } from '../src/auth.js';

let server, base, port, card;

test.before(async () => {
  process.env.SESSION_SECRET = 'flaky-test';
  process.env.TR_NO_SWEEP = '1';
  resetMemory();
  _setShop('f1', 'Flaky Shop', hashToken('t'));
  card = (await issueCard('f1', 'till-1')).card;
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  port = server.address().port;
  base = `http://127.0.0.1:${port}`;
});
test.after(() => server?.close());

const tapUrl = () => `${base}/r/f1/till-1/${card.card_id}`;
const sale = (pence, txn, tillId = 'till-1') => insertReceipt({
  shopId: 'f1', tillId, provider: 'generic', providerTxnId: txn,
  amountPence: pence, currency: 'GBP', items: [],
});

/* ------------------------------------------- a lost response, recovered --- */

test('a phone that loses the response can get its receipt back', async () => {
  // The failure this exists for: the request reaches the server, the receipt
  // is claimed, and the redirect never arrives. Before, a second tap said "no
  // recent receipt" and the sale was gone for good.
  const { receipt } = await sale(1297, 'lost-1');

  const first = await fetch(tapUrl(), { redirect: 'manual' });
  assert.equal(first.headers.get('location'), `/receipt/${receipt.id}`);
  const cookie = (first.headers.get('set-cookie') ?? '').split(';')[0];
  assert.ok(cookie.startsWith('tr_last='), 'the claim must be remembered on the device');

  // Same phone taps again, as it would after a failed load.
  const again = await fetch(tapUrl(), { headers: { cookie }, redirect: 'manual' });
  assert.equal(again.status, 302);
  assert.equal(again.headers.get('location'), `/receipt/${receipt.id}`, 'same receipt back');
});

test('another phone still cannot take a claimed receipt', async () => {
  // The whole point of claim-once: the next customer in the queue must not see
  // the previous one's shopping. Recovery must not weaken that.
  const res = await fetch(tapUrl(), { redirect: 'manual' });
  assert.equal(res.status, 404);
  assert.match(await res.text(), /no recent receipt/i);
});

test('a genuine second purchase gets the new receipt, not the old one', async () => {
  // Recovery must never shadow a real sale: claim first, fall back second.
  const first = await fetch(tapUrl(), { redirect: 'manual' });
  const cookie = (first.headers.get('set-cookie') ?? '').split(';')[0] || null;

  const { receipt: second } = await sale(450, 'new-2');
  const res = await fetch(tapUrl(), {
    headers: cookie ? { cookie } : {}, redirect: 'manual' });
  assert.equal(res.headers.get('location'), `/receipt/${second.id}`);
});

test('a forged cookie is ignored', async () => {
  const { receipt } = await sale(999, 'forge-1');
  await fetch(tapUrl(), { redirect: 'manual' });           // claim it
  const forged = `tr_last=${Buffer.from(JSON.stringify({
    s: 'f1', t: 'till-1', r: receipt.id, e: Math.floor(Date.now() / 1000) + 600,
  })).toString('base64url')}.0000000000000000000000000000ffff`;
  const res = await fetch(tapUrl(), { headers: { cookie: forged }, redirect: 'manual' });
  assert.equal(res.status, 404, 'an unsigned or wrongly signed cookie must not redirect');
});

test('a cookie from another till is ignored', async () => {
  // Two tills in one shop: a phone that claimed at till 2 must not be handed
  // that receipt again when it taps till 1.
  const other = (await issueCard('f1', 'till-2')).card;
  await sale(100, 'till2-1', 'till-2');
  const t2 = await fetch(`${base}/r/f1/till-2/${other.card_id}`, { redirect: 'manual' });
  assert.equal(t2.status, 302, 'the till-2 sale should be claimable');
  const cookie = (t2.headers.get('set-cookie') ?? '').split(';')[0];
  assert.ok(cookie.startsWith('tr_last='));

  // Nothing is waiting at till 1, and the cookie names till 2.
  const res = await fetch(tapUrl(), { headers: { cookie }, redirect: 'manual' });
  assert.equal(res.status, 404);
});

test('the receipt page itself survives a refresh', async () => {
  const { receipt } = await sale(725, 'refresh-1');
  const tap = await fetch(tapUrl(), { redirect: 'manual' });
  const url = base + tap.headers.get('location');
  for (let i = 0; i < 3; i++) {
    const res = await fetch(url);
    assert.equal(res.status, 200);
    assert.match(await res.text(), /£7\.25/);
  }
  assert.ok((await getReceipt(receipt.id)).receipt);
});

/* ------------------------------------------------------- page weight --- */

function wireBytes(path, encoding) {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: '127.0.0.1', port, path, headers: { 'accept-encoding': encoding } },
      (res) => {
        let n = 0;
        res.on('data', (c) => { n += c.length; });
        res.on('end', () => resolve({ encoding: res.headers['content-encoding'] ?? 'identity', bytes: n }));
      },
    );
    req.on('error', reject);
    req.end();
  });
}

test('the receipt is compressed on the wire', async () => {
  // It is opened on a phone that has just been held against a card, often
  // indoors on one bar. Uncompressed it is three times the size.
  const { receipt } = await sale(575, 'weight-1');
  const plain = await wireBytes(`/receipt/${receipt.id}`, 'identity');
  const gzip = await wireBytes(`/receipt/${receipt.id}`, 'gzip');
  assert.equal(gzip.encoding, 'gzip');
  assert.ok(gzip.bytes < plain.bytes / 2,
    `expected well under half of ${plain.bytes}, got ${gzip.bytes}`);
  assert.ok(gzip.bytes < 8000, `receipt should stay under 8KB on the wire, got ${gzip.bytes}`);
});

/* ------------------------------ the response that never reached the phone --- */

/** Its own till, so a receipt left unclaimed by an earlier test cannot be
 *  picked up here and make a failure look like a pass. */
let lostCard;
const lostUrl = () => `${base}/r/f1/till-lost/${lostCard.card_id}`;
const lostSale = (pence, txn) => sale(pence, txn, 'till-lost');
test('set up an isolated till', async () => {
  lostCard = (await issueCard('f1', 'till-lost')).card;
});

test('a claim whose response was lost releases the receipt', async () => {
  // The destructive case, and the one the cookie cannot reach: the request
  // arrives, the receipt is claimed, and the redirect never gets back. No
  // cookie was set either, because the cookie rides on that same response.
  const { receipt } = await lostSale(1850, 'lost-response');

  // The tap happens; pretend nothing came back. No cookie is kept.
  const tap = await fetch(lostUrl(), { redirect: 'manual' });
  assert.equal(tap.headers.get('location'), `/receipt/${receipt.id}`);

  // Immediately after, the receipt is still held — a stranger must not get it.
  assert.equal((await fetch(lostUrl(), { redirect: 'manual' })).status, 404);

  // Once the grace passes with no delivery, the receipt comes back.
  const { _setClaimedAt } = await import('../src/db.js');
  _setClaimedAt(receipt.id, new Date(Date.now() - 60_000).toISOString());

  const retry = await fetch(lostUrl(), { redirect: 'manual' });
  assert.equal(retry.status, 302, 'an undelivered receipt must be reclaimable');
  assert.equal(retry.headers.get('location'), `/receipt/${receipt.id}`);
});

test('a receipt that was actually delivered is never taken back', async () => {
  // The protection that matters: once a customer is holding their receipt, no
  // later tap at that till can take it from them.
  const { receipt } = await lostSale(640, 'delivered-1');
  const tap = await fetch(lostUrl(), { redirect: 'manual' });
  await fetch(base + tap.headers.get('location'));   // the page loads

  const { _setClaimedAt } = await import('../src/db.js');
  _setClaimedAt(receipt.id, new Date(Date.now() - 60_000).toISOString());

  const after = await fetch(lostUrl(), { redirect: 'manual' });
  assert.equal(after.status, 404, 'a delivered receipt stays with its owner');
});

test('a refresh does not keep pushing the delivery time forward', async () => {
  // Stamping on every view would mean a receipt could never be released.
  const { receipt } = await lostSale(300, 'refresh-stamp');
  const tap = await fetch(lostUrl(), { redirect: 'manual' });
  const url = base + tap.headers.get('location');
  await fetch(url);
  const { getReceipt } = await import('../src/db.js');
  const first = (await getReceipt(receipt.id)).receipt.deliveredAt;
  await new Promise((r) => setTimeout(r, 20));
  await fetch(url);
  assert.equal((await getReceipt(receipt.id)).receipt.deliveredAt, first);
});

/* ----------------------------------------------- readable without signal --- */

test('the service worker is served and scoped to receipts only', async () => {
  const res = await fetch(`${base}/sw.js`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') ?? '', /javascript/);
  const src = await res.text();
  assert.match(src, /\/receipt\//);
  assert.match(src, /\/logo\//);
});

test('the worker never intercepts the tap URL', async () => {
  // A cached tap URL would hand back a stale receipt, or claim one twice.
  const src = await (await fetch(`${base}/sw.js`)).text();
  assert.ok(!/['"]\/r\//.test(src), 'the tap path must not appear as a cached route');
});

test('the worker goes to the network first', async () => {
  // A refunded receipt has to show as refunded the moment there is a
  // connection; the stored copy is a fallback, never a preference.
  const src = await (await fetch(`${base}/sw.js`)).text();
  const fetchFirst = src.indexOf('await fetch(request)');
  const cacheFallback = src.indexOf('caches.match(request');
  assert.ok(fetchFirst > 0 && cacheFallback > fetchFirst,
    'the cache must only be consulted after the network fails');
});

test('a receipt page asks for the worker', async () => {
  const { receipt } = await sale(410, 'sw-1');
  const tap = await fetch(tapUrl(), { redirect: 'manual' });
  const html = await (await fetch(base + tap.headers.get('location'))).text();
  assert.match(html, /register\('\/sw\.js'\)/);
  assert.ok(receipt.id);
});

test('nothing on the receipt depends on the worker existing', async () => {
  // It is skipped where unsupported or blocked, so the registration must be
  // guarded and must never throw into the page.
  const { receipt } = await sale(120, 'sw-2');
  const html = await (await fetch(`${base}/receipt/${receipt.id}`)).text();
  assert.match(html, /'serviceWorker' in navigator/);
  assert.match(html, /\.catch\(function \(\) \{\}\)/);
});
