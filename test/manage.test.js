import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_SERVICE_KEY;
process.env.SESSION_SECRET = 'test-session-secret';
process.env.PUBLIC_BASE_URL = 'https://tapreceipt.example';
process.env.TR_NO_SWEEP = '1';

const { createApp } = await import('../src/app.js');
const { resetMemory, _setShop, _setProvider, _setTillMapping, noteUnmappedDevice, getProviderConfig } =
  await import('../src/db.js');
const { hashToken } = await import('../src/auth.js');

let server, base;
before(() => {
  server = createApp().listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const TOKEN = 'tok';
let cookie;
beforeEach(async () => {
  resetMemory();
  _setShop('s1', 'Corner Shop', hashToken(TOKEN));
  _setShop('s2', 'Rival Shop', hashToken('other'));
  const res = await fetch(`${base}/admin/s1/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ token: TOKEN }),
    redirect: 'manual',
  });
  cookie = res.headers.get('set-cookie').split(';')[0];
});

const get = (path) => fetch(base + path, { headers: { cookie } });
const post = (path, data) =>
  fetch(base + path, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(data),
    redirect: 'manual',
  });

/* ------------------------------------------------------ connections --- */

test('connections page lists every supported provider', async () => {
  const html = await (await get('/admin/s1/connections')).text();
  for (const label of ['Stripe', 'Square', 'Adyen', 'Generic']) assert.match(html, new RegExp(label));
});

test('a shop can connect a provider through the website', async () => {
  const res = await post('/admin/s1/connections/stripe', { secret: 'whsec_from_ui' });
  assert.equal(res.status, 302);

  const cfg = await getProviderConfig('s1', 'stripe');
  assert.equal(cfg.signingSecret, 'whsec_from_ui');

  const html = await (await get('/admin/s1/connections')).text();
  assert.match(html, /Connected/);
});

test('connecting square pins the notification URL to our own endpoint', async () => {
  // Square signs notificationUrl + body, so a wrong value silently breaks it.
  await post('/admin/s1/connections/square', { secret: 'sqkey' });
  const cfg = await getProviderConfig('s1', 'square');
  assert.equal(cfg.config.notificationUrl, 'https://tapreceipt.example/webhook/square/s1');
});

test('a connection can be paused and resumed', async () => {
  await post('/admin/s1/connections/stripe', { secret: 'whsec_x' });
  await post('/admin/s1/connections/stripe/toggle');
  assert.equal(await getProviderConfig('s1', 'stripe'), null); // paused == not accepted

  await post('/admin/s1/connections/stripe/toggle');
  assert.ok(await getProviderConfig('s1', 'stripe'));
});

test('a connection can be removed', async () => {
  await post('/admin/s1/connections/stripe', { secret: 'whsec_x' });
  await post('/admin/s1/connections/stripe/remove');
  assert.equal(await getProviderConfig('s1', 'stripe'), null);
});

test('the signing secret is never rendered back to the page', async () => {
  await post('/admin/s1/connections/stripe', { secret: 'whsec_super_secret_value' });
  const html = await (await get('/admin/s1/connections')).text();
  assert.ok(!html.includes('whsec_super_secret_value'));
});

test('connecting requires a secret', async () => {
  assert.equal((await post('/admin/s1/connections/stripe', { secret: '  ' })).status, 400);
});

test('an unknown provider cannot be connected', async () => {
  assert.equal((await post('/admin/s1/connections/notreal', { secret: 'x' })).status, 404);
});

/* ------------------------------------------------------------ cards --- */

test('cards page renders a QR code per till', async () => {
  _setTillMapping('s1', 'stripe', 'SR-1', 'till1');
  const html = await (await get('/admin/s1/cards')).text();
  assert.match(html, /<svg/);
  assert.match(html, /tapreceipt\.example\/r\/s1\/till1/);
});

test('a waiting terminal can be linked to a till from the cards page', async () => {
  await noteUnmappedDevice('s1', 'adyen', 'P400-5');
  let html = await (await get('/admin/s1/cards')).text();
  assert.match(html, /P400-5/);

  const res = await post('/admin/s1/map', { provider: 'adyen', deviceRef: 'P400-5', tillId: 'till3' });
  assert.equal(res.status, 302);

  html = await (await get('/admin/s1/cards')).text();
  assert.match(html, /till3/);
});

test('a terminal can be unlinked', async () => {
  _setTillMapping('s1', 'stripe', 'SR-2', 'till4');
  await post('/admin/s1/cards/unmap', { provider: 'stripe', deviceRef: 'SR-2' });
  const html = await (await get('/admin/s1/cards')).text();
  assert.doesNotMatch(html, /SR-2/);
});

/* --------------------------------------------------------- settings --- */

test('the collection window can be changed within sane bounds', async () => {
  const { getClaimWindowSeconds } = await import('../src/db.js');
  assert.equal((await post('/admin/s1/settings', { claimWindow: '45' })).status, 302);
  assert.equal(await getClaimWindowSeconds('s1'), 45);
});

test('an absurd collection window is rejected', async () => {
  assert.equal((await post('/admin/s1/settings', { claimWindow: '99999' })).status, 400);
  assert.equal((await post('/admin/s1/settings', { claimWindow: '0' })).status, 400);
  assert.equal((await post('/admin/s1/settings', { claimWindow: 'abc' })).status, 400);
});

/* ------------------------------------------------------- isolation --- */

test('a signed-in shop cannot manage another shop', async () => {
  for (const path of ['/admin/s2/connections', '/admin/s2/cards', '/admin/s2/settings']) {
    const res = await fetch(base + path, { headers: { cookie }, redirect: 'manual' });
    assert.equal(res.status, 302, `${path} should redirect to login`);
  }
  const res = await fetch(`${base}/admin/s2/connections/stripe`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ secret: 'stolen' }),
    redirect: 'manual',
  });
  assert.equal(res.status, 302);
  assert.equal(await getProviderConfig('s2', 'stripe'), null);
});

test('every management page requires a session', async () => {
  for (const path of ['/admin/s1/connections', '/admin/s1/cards', '/admin/s1/settings']) {
    const res = await fetch(base + path, { redirect: 'manual' });
    assert.equal(res.status, 302);
  }
});

test('a two-field credential provider connects through the website', async () => {
  const res = await post('/admin/s1/connections/eposnow', {
    cred_username: 'epos-key',
    cred_password: 'epos-secret',
    cfg_amountFormat: 'decimal',
  });
  assert.equal(res.status, 302);

  const cfg = await getProviderConfig('s1', 'eposnow');
  assert.deepEqual(JSON.parse(cfg.signingSecret), { username: 'epos-key', password: 'epos-secret' });
  assert.equal(cfg.config.amountFormat, 'decimal');
});

test('a two-field provider refuses a half-filled form', async () => {
  const res = await post('/admin/s1/connections/eposnow', { cred_username: 'only-user' });
  assert.equal(res.status, 400);
  assert.equal(await getProviderConfig('s1', 'eposnow'), null);
});

test('an invalid amount format is rejected', async () => {
  const res = await post('/admin/s1/connections/eposnow', {
    cred_username: 'u',
    cred_password: 'p',
    cfg_amountFormat: 'furlongs',
  });
  assert.equal(res.status, 400);
});

test('neither credential is rendered back to the page', async () => {
  await post('/admin/s1/connections/eposnow', {
    cred_username: 'epos-key-xyz',
    cred_password: 'epos-secret-abc',
    cfg_amountFormat: 'decimal',
  });
  const html = await (await get('/admin/s1/connections')).text();
  assert.ok(!html.includes('epos-key-xyz'));
  assert.ok(!html.includes('epos-secret-abc'));
});
