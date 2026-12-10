import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { _setShop } from '../src/db.js';
import { hashToken } from '../src/auth.js';

let server, base;
test.before(async () => {
  process.env.SESSION_SECRET = 'portal-test';
  _setShop('tilbury-news', 'Tilbury News', hashToken('good-token'));
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server?.close());

const post = (path, body) =>
  fetch(base + path, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body),
    redirect: 'manual',
  });

/* ------------------------------------------------------------ portal --- */

test('the landing page offers a way in', async () => {
  const html = await (await fetch(base + '/')).text();
  assert.match(html, /href="\/login"/);
  assert.match(html, /href="\/support"/);
});

test('a correct shop id and token signs in', async () => {
  const res = await post('/login', { shopId: 'tilbury-news', token: 'good-token' });
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), '/admin/tilbury-news');
  assert.match(res.headers.get('set-cookie') ?? '', /=/);
});

test('shop ids are matched case-insensitively', async () => {
  // People type their shop name the way they write it; ids are always lower case.
  const res = await post('/login', { shopId: 'Tilbury-News', token: 'good-token' });
  assert.equal(res.status, 302);
});

test('a wrong token is refused without a session', async () => {
  const res = await post('/login', { shopId: 'tilbury-news', token: 'wrong' });
  assert.equal(res.status, 401);
  assert.equal(res.headers.get('set-cookie'), null);
});

test('the portal does not reveal which shops exist', async () => {
  // A different message for a missing shop would turn this page into a way to
  // enumerate every shop on the service.
  const missing = await post('/login', { shopId: 'no-such-shop', token: 'good-token' });
  const wrong = await post('/login', { shopId: 'tilbury-news', token: 'wrong' });
  assert.equal(missing.status, wrong.status);
  // Both pages echo the id that was typed, so normalise that before comparing;
  // what must not differ is anything else.
  const strip = (h, id) => h.split(id).join('<ID>');
  assert.equal(
    strip(await missing.text(), 'no-such-shop'),
    strip(await wrong.text(), 'tilbury-news'),
  );
});

test('a failed sign-in keeps the shop id but never the token', async () => {
  const html = await (await post('/login', { shopId: 'tilbury-news', token: 'hunter2' })).text();
  assert.match(html, /value="tilbury-news"/);
  assert.ok(!html.includes('hunter2'));
});

test('sign-in pages are not cached', async () => {
  // A dashboard-bound page left in a shared browser cache is a session leak.
  const res = await fetch(base + '/login');
  assert.match(res.headers.get('cache-control') ?? '', /no-store/);
});

test('repeated guessing is rate limited', async () => {
  const codes = [];
  for (let i = 0; i < 14; i++) {
    codes.push((await post('/login', { shopId: 'tilbury-news', token: `guess-${i}` })).status);
  }
  assert.ok(codes.includes(429), `expected a 429 among ${codes.join(',')}`);
});

/* ----------------------------------------------------------- support --- */

test('the support page answers the faults that actually happen', async () => {
  const html = await (await fetch(base + '/support')).text();
  for (const topic of [/no recent receipt/i, /plain text/i, /lost my access token/i,
                       /wrong till/i, /webhook URL/i]) {
    assert.match(html, topic);
  }
});

test('support never tells anyone to send their token', async () => {
  const html = await (await fetch(base + '/support')).text();
  assert.match(html, /never send (your|anyone your) access token/i);
});

/* ---------------------------------------------------------- recovery --- */

test('recovery can be reached without already knowing the URL', async () => {
  // The sign-in page used to tell people to go and find their own shop id first.
  const html = await (await fetch(base + '/login')).text();
  assert.match(html, /href="\/recover"/);
  assert.match(await (await fetch(base + '/recover')).text(), /name="shop"/);
});

test('a named shop goes straight to its recovery page', async () => {
  const res = await fetch(base + '/recover?shop=Tilbury-News', { redirect: 'manual' });
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), '/admin/tilbury-news/recover');
});

test('a malformed shop id is refused rather than redirected', async () => {
  const res = await fetch(base + '/recover?shop=../admin', { redirect: 'manual' });
  assert.equal(res.status, 400);
  assert.equal(res.headers.get('location'), null);
});
