import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_SERVICE_KEY;
delete process.env.RESEND_API_KEY;
process.env.SESSION_SECRET = 'test-session-secret';
process.env.PUBLIC_BASE_URL = 'https://tapreceipt.example';
process.env.TR_NO_SWEEP = '1';

const { createApp } = await import('../src/app.js');
const {
  resetMemory, _setShop, listTokens, listAudit, getProviderConfig,
} = await import('../src/db.js');
const { hashToken } = await import('../src/auth.js');
const { subscriptionState, subscriptionNotice } = await import('../src/billing.js');
const { _resetRateLimiter } = await import('../src/ratelimit.js');

let server, base;
before(() => { server = createApp().listen(0); base = `http://127.0.0.1:${server.address().port}`; });
after(() => server.close());

const signIn = async (shopId, token) => {
  const res = await fetch(`${base}/admin/${shopId}/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ token }),
    redirect: 'manual',
  });
  return { status: res.status, cookie: res.headers.get('set-cookie')?.split(';')[0] ?? null };
};

let cookie;
beforeEach(async () => {
  resetMemory();
  _resetRateLimiter();
  _setShop('s1', 'Corner Shop', hashToken('owner-token'), null, { email: 'owner@shop.test' });
  cookie = (await signIn('s1', 'owner-token')).cookie;
});

const post = (path, data, c = cookie) =>
  fetch(base + path, {
    method: 'POST',
    headers: { cookie: c, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(data),
    redirect: 'manual',
  });

/* ---------------------------------------------------- named tokens --- */

test('the existing single token becomes the owner, so nobody is locked out', async () => {
  const tokens = await listTokens('s1');
  assert.equal(tokens.length, 1);
  assert.equal(tokens[0].label, 'Owner');
});

test('a second person can be added and signs in with their own token', async () => {
  const res = await post('/admin/s1/team', { label: 'Manager Dan', role: 'owner' });
  assert.equal(res.status, 302);
  const issued = new URL(res.headers.get('location'), base).searchParams.get('issued');
  assert.ok(issued);

  const { status } = await signIn('s1', issued);
  assert.equal(status, 302);
  assert.equal((await listTokens('s1')).length, 2);
});

test('revoking a token stops that person signing in, and leaves others working', async () => {
  const res = await post('/admin/s1/team', { label: 'Manager Dan', role: 'owner' });
  const issued = new URL(res.headers.get('location'), base).searchParams.get('issued');
  const id = (await listTokens('s1')).find((t) => t.label === 'Manager Dan').id;

  await post(`/admin/s1/team/${id}/revoke`);
  assert.equal((await signIn('s1', issued)).status, 401);
  assert.equal((await signIn('s1', 'owner-token')).status, 302);
});

test('the last token cannot be revoked, which would lock the shop out forever', async () => {
  const only = (await listTokens('s1'))[0];
  const res = await post(`/admin/s1/team/${only.id}/revoke`);
  assert.equal(res.status, 302);
  assert.match(res.headers.get('location'), /err=/);
  assert.equal((await listTokens('s1')).length, 1);
  assert.equal((await signIn('s1', 'owner-token')).status, 302);
});

test('a token is never shown again after it is issued', async () => {
  const res = await post('/admin/s1/team', { label: 'Manager Dan', role: 'owner' });
  const issued = new URL(res.headers.get('location'), base).searchParams.get('issued');
  const page = await (await fetch(`${base}/admin/s1/team`, { headers: { cookie } })).text();
  assert.ok(!page.includes(issued));
});

/* ------------------------------------------------------- audit log --- */

test('actions are recorded against the person who made them', async () => {
  const res = await post('/admin/s1/team', { label: 'Manager Dan', role: 'owner' });
  const issued = new URL(res.headers.get('location'), base).searchParams.get('issued');
  const dan = (await signIn('s1', issued)).cookie;

  await post('/admin/s1/connections/stripe', { cred_secret: 'whsec_x', secret: 'whsec_x' }, dan);
  const log = await listAudit('s1');
  const entry = log.find((a) => a.action === 'connected provider');
  assert.equal(entry.actor, 'Manager Dan');
});

test('the activity list is visible to the shop', async () => {
  await post('/admin/s1/branding', { accentColour: '#1a6fa8' });
  const html = await (await fetch(`${base}/admin/s1/team`, { headers: { cookie } })).text();
  assert.match(html, /changed receipt design/);
});

/* -------------------------------------------------------- recovery --- */

test('recovery gives the same answer whether or not the email matches', async () => {
  const real = await post('/admin/s1/recover', { email: 'owner@shop.test' }, '');
  _resetRateLimiter();
  const fake = await post('/admin/s1/recover', { email: 'nobody@nowhere.test' }, '');
  assert.equal(real.status, fake.status);
  assert.equal(await real.text(), await fake.text()); // no account enumeration
});

test('a recovery link issues a working token, once', async () => {
  const { createRecovery } = await import('../src/db.js');
  await createRecovery('s1', hashToken('reset-me'), new Date(Date.now() + 3600e3).toISOString());

  const first = await fetch(`${base}/admin/s1/recover/reset-me`);
  assert.equal(first.status, 200);
  const html = await first.text();
  const token = html.match(/word-break:break-all">([A-Za-z0-9_-]{20,})</)?.[1];
  assert.ok(token, 'a new token should be shown');
  assert.equal((await signIn('s1', token)).status, 302);

  // Single use.
  assert.equal((await fetch(`${base}/admin/s1/recover/reset-me`)).status, 400);
});

test('an expired recovery link is refused', async () => {
  const { createRecovery } = await import('../src/db.js');
  await createRecovery('s1', hashToken('stale'), new Date(Date.now() - 1000).toISOString());
  assert.equal((await fetch(`${base}/admin/s1/recover/stale`)).status, 400);
});

test('recovery says plainly when email is not configured', async () => {
  const html = await (await fetch(`${base}/admin/s1/recover`)).text();
  assert.match(html, /not configured/);
});

/* ----------------------------------------------------- subscription --- */

test('a trial in progress can configure', () => {
  const s = subscriptionState({ status: 'trialing', trialEndsAt: new Date(Date.now() + 10 * 864e5) });
  assert.equal(s.state, 'trialing');
  assert.equal(s.canConfigure, true);
});

test('an ended trial locks settings', () => {
  const s = subscriptionState({ status: 'trialing', trialEndsAt: new Date(Date.now() - 864e5) });
  assert.equal(s.state, 'trial_ended');
  assert.equal(s.canConfigure, false);
});

test('an active subscription is never nagged', () => {
  const s = subscriptionState({ status: 'active', trialEndsAt: new Date(Date.now() - 864e5) });
  assert.equal(s.canConfigure, true);
  assert.equal(subscriptionNotice(s), null);
});

test('a trial is only flagged in its last week', () => {
  const far = subscriptionState({ status: 'trialing', trialEndsAt: new Date(Date.now() + 20 * 864e5) });
  assert.equal(subscriptionNotice(far), null);
  const near = subscriptionState({ status: 'trialing', trialEndsAt: new Date(Date.now() + 3 * 864e5) });
  assert.match(subscriptionNotice(near).text, /3 days/);
});

test('a lapsed shop cannot change settings', async () => {
  resetMemory();
  _setShop('s1', 'Corner Shop', hashToken('owner-token'), null, { subscription_status: 'past_due' });
  const c = (await signIn('s1', 'owner-token')).cookie;

  const res = await post('/admin/s1/connections/stripe', { cred_secret: 'x', secret: 'x' }, c);
  assert.equal(res.status, 402);
  assert.equal(await getProviderConfig('s1', 'stripe'), null);
});

test('a lapsed shop can still read, and its receipts still work', async () => {
  resetMemory();
  _setShop('s1', 'Corner Shop', hashToken('owner-token'), null, { subscription_status: 'past_due' });
  const { _setProvider, _setTillMapping, insertReceipt } = await import('../src/db.js');
  _setProvider('s1', 'generic', 'sec');
  _setTillMapping('s1', 'generic', 'd', 'till1');
  const { receipt } = await insertReceipt({
    shopId: 's1', tillId: 'till1', provider: 'generic', providerTxnId: 'lapsed-1',
    amountPence: 500, currency: 'GBP', items: [],
  });

  // The customer did not fail to pay, so their receipt must keep working.
  assert.equal((await fetch(`${base}/receipt/${receipt.id}`)).status, 200);

  const c = (await signIn('s1', 'owner-token')).cookie;
  const dash = await fetch(`${base}/admin/s1`, { headers: { cookie: c } });
  assert.equal(dash.status, 200);
  assert.match(await dash.text(), /lapsed/i);
});

test('a lapsed shop still collects new receipts', async () => {
  resetMemory();
  _setShop('s1', 'Corner Shop', hashToken('owner-token'), null, { subscription_status: 'past_due' });
  const { _setProvider, _setTillMapping } = await import('../src/db.js');
  _setProvider('s1', 'generic', 'sec');
  _setTillMapping('s1', 'generic', 'd', 'till1');

  const { createHmac } = await import('node:crypto');
  const body = JSON.stringify({ transactionId: 'z1', tillId: 'till1', amountPence: 100, items: [] });
  const res = await fetch(`${base}/webhook/generic/s1`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-tapreceipt-signature': createHmac('sha256', 'sec').update(body).digest('hex'),
    },
    body,
  });
  assert.equal(res.status, 201, 'dropping receipts would punish the customer, not the shop');
});
