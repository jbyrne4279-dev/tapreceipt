import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import {
  _setShop, _setProvider, _setTillMapping, resetMemory,
  issueCard, getLiveCard, listCards, revokeCard, getCard,
  insertReceipt, detectCollision, listCollisions, terminalsForTill,
} from '../src/db.js';
import { hashToken } from '../src/auth.js';

let server, base, cookie;
test.before(async () => {
  process.env.SESSION_SECRET = 'cards-test';
  process.env.TR_NO_SWEEP = '1';
  resetMemory();
  _setShop('shop1', 'Shop One', hashToken('tok'));
  _setProvider('shop1', 'generic', 'sec');
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  const res = await fetch(`${base}/admin/shop1/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ token: 'tok' }),
    redirect: 'manual',
  });
  cookie = res.headers.get('set-cookie').split(';')[0];
});
test.after(() => server?.close());

const post = (path, body) =>
  fetch(base + path, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie },
    body: new URLSearchParams(body),
    redirect: 'manual',
  });

/* ------------------------------------------------- one card per till --- */

test('a till gets one card, and a second request returns the same one', async () => {
  const a = await issueCard('shop1', 'till-a');
  const b = await issueCard('shop1', 'till-a');
  assert.equal(a.alreadyIssued, false);
  assert.equal(b.alreadyIssued, true);
  assert.equal(b.card.card_id, a.card.card_id);
  const live = (await listCards('shop1')).filter((c) => c.till_id === 'till-a');
  assert.equal(live.length, 1);
});

test('replacing a card revokes the old one and issues exactly one new', async () => {
  const first = (await issueCard('shop1', 'till-b')).card;
  await revokeCard('shop1', first.card_id);
  const second = (await issueCard('shop1', 'till-b')).card;
  assert.notEqual(second.card_id, first.card_id);
  const live = (await listCards('shop1')).filter((c) => c.till_id === 'till-b');
  assert.equal(live.length, 1, 'a till must never have two live cards');
  // The old row survives so a tap on it can be told apart from an unknown card.
  assert.ok((await getCard('shop1', first.card_id)).revoked_at);
});

test('two tills never share a card id', async () => {
  const a = (await issueCard('shop1', 'till-c')).card;
  const b = (await issueCard('shop1', 'till-d')).card;
  assert.notEqual(a.card_id, b.card_id);
  assert.equal((await getLiveCard('shop1', 'till-c')).card_id, a.card_id);
});

/* ------------------------------------------------------- tapping it --- */

async function fileReceipt(tillId, deviceRef, pence) {
  const { receipt } = await insertReceipt({
    shopId: 'shop1', tillId, provider: 'generic', deviceRef,
    providerTxnId: `txn-${Math.random()}`, amountPence: pence, currency: 'GBP', items: [],
  });
  return receipt;
}

test('a tap with the live card id opens that till’s receipt', async () => {
  const card = (await issueCard('shop1', 'till-tap')).card;
  await fileReceipt('till-tap', 'dev-1', 1297);
  const res = await fetch(`${base}/r/shop1/till-tap/${card.card_id}`, { redirect: 'manual' });
  assert.equal(res.status, 302);
  assert.match(res.headers.get('location'), /^\/receipt\//);
});

test('a replaced card is refused, not served', async () => {
  // The spare that resurfaces months later must not quietly pull receipts out
  // of a live till's queue.
  const old = (await issueCard('shop1', 'till-old')).card;
  await revokeCard('shop1', old.card_id);
  await issueCard('shop1', 'till-old');
  await fileReceipt('till-old', 'dev-1', 500);
  const res = await fetch(`${base}/r/shop1/till-old/${old.card_id}`, { redirect: 'manual' });
  assert.equal(res.status, 410);
  assert.match(await res.text(), /replaced/i);
});

test('a card id from another till is refused', async () => {
  const other = (await issueCard('shop1', 'till-x')).card;
  await issueCard('shop1', 'till-y');
  await fileReceipt('till-y', 'dev-1', 800);
  const res = await fetch(`${base}/r/shop1/till-y/${other.card_id}`, { redirect: 'manual' });
  assert.equal(res.status, 404);
});

test('cards encoded before card ids still work', async () => {
  await fileReceipt('till-legacy', 'dev-1', 650);
  const res = await fetch(`${base}/r/shop1/till-legacy`, { redirect: 'manual' });
  assert.equal(res.status, 302);
});

/* ------------------------------------------------- crossed terminals --- */

test('mapping a second terminal to one till asks before doing it', async () => {
  _setTillMapping('shop1', 'generic', 'term-A', 'till-shared');
  const res = await post('/admin/shop1/map', {
    provider: 'generic', deviceRef: 'term-B', tillId: 'till-shared',
  });
  assert.equal(res.status, 200, 'should render a confirmation, not redirect');
  const html = await res.text();
  assert.match(html, /already has a terminal/i);
  assert.match(html, /term-A/);
  // Not yet mapped.
  const terms = await terminalsForTill('shop1', 'till-shared');
  assert.deepEqual(terms.map((t) => t.deviceRef), ['term-A']);
});

test('confirming goes through, because a spare reader is legitimate', async () => {
  const res = await post('/admin/shop1/map', {
    provider: 'generic', deviceRef: 'term-B', tillId: 'till-shared', confirm: 'yes',
  });
  assert.equal(res.status, 302);
  const terms = await terminalsForTill('shop1', 'till-shared');
  assert.equal(terms.length, 2);
});

test('mapping the first terminal to a fresh till does not ask', async () => {
  const res = await post('/admin/shop1/map', {
    provider: 'generic', deviceRef: 'term-solo', tillId: 'till-solo',
  });
  assert.equal(res.status, 302);
});

test('re-mapping the same terminal to the same till does not ask', async () => {
  const res = await post('/admin/shop1/map', {
    provider: 'generic', deviceRef: 'term-solo', tillId: 'till-solo',
  });
  assert.equal(res.status, 302);
});

/* ---------------------------------------------- collision detection --- */

test('two terminals filing on one till inside the window is reported', async () => {
  await fileReceipt('till-crossed', 'term-A', 5240);
  const hit = await detectCollision('shop1', 'till-crossed', 'term-B', 300);
  assert.ok(hit, 'should detect the crossed till');
  const found = (await listCollisions('shop1')).find((c) => c.till_id === 'till-crossed');
  assert.ok(found);
  assert.deepEqual([found.device_a, found.device_b].sort(), ['term-A', 'term-B']);
});

test('one terminal filing repeatedly is not a collision', async () => {
  await fileReceipt('till-calm', 'term-A', 100);
  assert.equal(await detectCollision('shop1', 'till-calm', 'term-A', 300), null);
});

test('a dormant spare terminal is not reported', async () => {
  // Two terminals on one till are only a problem when both are actually in use;
  // reporting the harmless case would train shops to ignore the warning.
  await fileReceipt('till-spare', 'term-A', 100);
  assert.equal(await detectCollision('shop1', 'till-spare', 'term-B', 0), null);
});

test('a claimed receipt no longer counts as a collision', async () => {
  const r = await fileReceipt('till-done', 'term-A', 100);
  await fetch(`${base}/r/shop1/till-done`, { redirect: 'manual' });
  assert.ok(r);
  assert.equal(await detectCollision('shop1', 'till-done', 'term-B', 300), null);
});

test('a crossed till is shown on the dashboard', async () => {
  const html = await (await fetch(`${base}/admin/shop1`, { headers: { cookie } })).text();
  assert.match(html, /Tills are crossed/i);
  assert.match(html, /till-crossed/);
});

test('the dashboard and the cards page show the same URL to encode', async () => {
  // They drifted once: the dashboard kept the old two-segment form while the
  // cards page moved to card ids, so encoding from the dashboard produced a
  // card that skipped the revocation check.
  await post('/admin/shop1/map', { provider: 'generic', deviceRef: 'term-url', tillId: 'till-url' });
  const dash = await (await fetch(`${base}/admin/shop1`, { headers: { cookie } })).text();
  const cardsHtml = await (await fetch(`${base}/admin/shop1/cards`, { headers: { cookie } })).text();
  const card = await getLiveCard('shop1', 'till-url');
  const expected = `/r/shop1/till-url/${card.card_id}`;
  assert.ok(dash.includes(expected), 'dashboard should show the card-id URL');
  assert.ok(cardsHtml.includes(expected), 'cards page should show the card-id URL');
});
