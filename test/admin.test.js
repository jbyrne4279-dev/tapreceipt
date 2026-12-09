import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';

delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_SERVICE_KEY;
process.env.SESSION_SECRET = 'test-session-secret';
process.env.PUBLIC_BASE_URL = 'https://tapreceipt.example';

const { createApp } = await import('../src/app.js');
const { resetMemory, _setShop, _setProvider, _setTillMapping } = await import('../src/db.js');
const { hashToken } = await import('../src/auth.js');

let server, base;
before(() => {
  server = createApp().listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const TOKEN = 'correct-horse-battery-staple';
beforeEach(() => {
  resetMemory();
  _setShop('s1', 'Corner Shop', hashToken(TOKEN));
  _setShop('s2', 'Other Shop', hashToken('different-token'));
});

const login = async (shopId, token) => {
  const res = await fetch(`${base}/admin/${shopId}/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ token }),
    redirect: 'manual',
  });
  return { res, cookie: res.headers.get('set-cookie')?.split(';')[0] ?? null };
};

/* ------------------------------------------------------------- auth --- */

test('dashboard redirects to login when signed out', async () => {
  const res = await fetch(`${base}/admin/s1`, { redirect: 'manual' });
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), '/admin/s1/login');
});

test('correct token signs in and shows the shop', async () => {
  const { res, cookie } = await login('s1', TOKEN);
  assert.equal(res.status, 302);
  assert.ok(cookie);

  const page = await fetch(`${base}/admin/s1`, { headers: { cookie } });
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /Corner Shop/);
});

test('wrong token is rejected', async () => {
  const { res, cookie } = await login('s1', 'wrong');
  assert.equal(res.status, 401);
  assert.equal(cookie, null);
});

test('unknown shop looks the same as a wrong token', async () => {
  const unknown = await login('nosuchshop', TOKEN);
  const wrong = await login('s1', 'wrong');
  assert.equal(unknown.res.status, wrong.res.status); // no shop-id enumeration
});

test("one shop's session cannot open another shop's dashboard", async () => {
  const { cookie } = await login('s1', TOKEN);
  const res = await fetch(`${base}/admin/s2`, { headers: { cookie }, redirect: 'manual' });
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), '/admin/s2/login');
});

test('a forged session cookie is rejected', async () => {
  const forged = `tr_session=s1.${Math.floor(Date.now() / 1000) + 9999}.deadbeef`;
  const res = await fetch(`${base}/admin/s1`, { headers: { cookie: forged }, redirect: 'manual' });
  assert.equal(res.status, 302);
});

test('an expired session is rejected', async () => {
  const exp = Math.floor(Date.now() / 1000) - 60;
  const sig = createHmac('sha256', 'test-session-secret').update(`s1.${exp}`).digest('hex');
  const res = await fetch(`${base}/admin/s1`, {
    headers: { cookie: `tr_session=s1.${exp}.${sig}` },
    redirect: 'manual',
  });
  assert.equal(res.status, 302);
});

test('session cookie is HttpOnly and SameSite=Strict', async () => {
  const res = await fetch(`${base}/admin/s1/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ token: TOKEN }),
    redirect: 'manual',
  });
  const raw = res.headers.get('set-cookie');
  assert.match(raw, /HttpOnly/);
  assert.match(raw, /SameSite=Strict/);
});

/* -------------------------------------------------------- dashboard --- */

test('dashboard lists tills with their card URLs', async () => {
  _setTillMapping('s1', 'stripe', 'SR-7', 'till1');
  const { cookie } = await login('s1', TOKEN);
  const html = await (await fetch(`${base}/admin/s1`, { headers: { cookie } })).text();
  assert.match(html, /https:\/\/tapreceipt\.example\/r\/s1\/till1/);
});

test('dashboard lists configured providers and their webhook URLs', async () => {
  _setProvider('s1', 'stripe', 'whsec_x');
  const { cookie } = await login('s1', TOKEN);
  const html = await (await fetch(`${base}/admin/s1`, { headers: { cookie } })).text();
  assert.match(html, /https:\/\/tapreceipt\.example\/webhook\/stripe\/s1/);
});

test('an unmapped device can be mapped from the dashboard', async () => {
  _setProvider('s1', 'stripe', 'whsec_x');
  const body = JSON.stringify({
    type: 'payment_intent.succeeded',
    data: { object: { id: 'pi_1', amount: 500, currency: 'gbp', metadata: { till_id: 'DEV-1' } } },
  });
  const t = Math.floor(Date.now() / 1000);
  await fetch(`${base}/webhook/stripe/s1`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'stripe-signature': `t=${t},v1=${createHmac('sha256', 'whsec_x').update(`${t}.${body}`).digest('hex')}`,
    },
    body,
  });

  const { cookie } = await login('s1', TOKEN);
  let html = await (await fetch(`${base}/admin/s1`, { headers: { cookie } })).text();
  assert.match(html, /DEV-1/);

  const map = await fetch(`${base}/admin/s1/map`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ provider: 'stripe', deviceRef: 'DEV-1', tillId: 'till9' }),
    redirect: 'manual',
  });
  assert.equal(map.status, 302);

  html = await (await fetch(`${base}/admin/s1`, { headers: { cookie } })).text();
  assert.match(html, /tapreceipt\.example\/r\/s1\/till9/);
});

test('mapping requires a session', async () => {
  const res = await fetch(`${base}/admin/s1/map`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ provider: 'stripe', deviceRef: 'D', tillId: 'till1' }),
    redirect: 'manual',
  });
  assert.equal(res.status, 302);
});

test('a malicious till id is rejected rather than stored', async () => {
  const { cookie } = await login('s1', TOKEN);
  const res = await fetch(`${base}/admin/s1/map`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ provider: 'stripe', deviceRef: 'D', tillId: '../../etc' }),
    redirect: 'manual',
  });
  assert.equal(res.status, 400);
});

test('shop name from the database appears on the receipt page', async () => {
  _setProvider('s1', 'generic', 'sec');
  const body = JSON.stringify({ transactionId: 'x1', tillId: 'till1', amountPence: 250, items: [] });
  await fetch(`${base}/webhook/generic/s1`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-tapreceipt-signature': createHmac('sha256', 'sec').update(body).digest('hex'),
    },
    body,
  });
  const tap = await fetch(`${base}/r/s1/till1`, { redirect: 'manual' });
  const html = await (await fetch(base + tap.headers.get('location'))).text();
  assert.match(html, /Corner Shop/); // not the raw shop id
  assert.doesNotMatch(html, /<h1>s1<\/h1>/);
});
