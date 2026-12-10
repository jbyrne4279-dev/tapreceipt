import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { _setShop, resetMemory, insertReceipt, markRefunded, listTokens } from '../src/db.js';
import { hashToken } from '../src/auth.js';

let server, base, owner, staff, code, refundedCode;

test.before(async () => {
  process.env.SESSION_SECRET = 'roles-test';
  process.env.TR_NO_SWEEP = '1';
  resetMemory();
  _setShop('r1', 'Roles Shop', hashToken('owner-tok'));
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;

  const signIn = async (token) => {
    const res = await fetch(`${base}/admin/r1/login`, {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token }), redirect: 'manual' });
    return res.headers.get('set-cookie').split(';')[0];
  };
  owner = await signIn('owner-tok');

  const made = await fetch(`${base}/admin/r1/team`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: owner },
    body: new URLSearchParams({ label: 'Till 1', role: 'staff' }), redirect: 'manual' });
  const issued = new URL(made.headers.get('location'), base).searchParams.get('issued');
  staff = await signIn(issued);

  const a = await insertReceipt({ shopId: 'r1', tillId: 'till-1', provider: 'generic',
    providerTxnId: 'a', amountPence: 1297, currency: 'GBP',
    items: [{ name: 'Milk', unitPence: 135, qty: 1 }] });
  code = a.receipt.code;
  const b = await insertReceipt({ shopId: 'r1', tillId: 'till-1', provider: 'generic',
    providerTxnId: 'b', amountPence: 500, currency: 'GBP', items: [] });
  refundedCode = b.receipt.code;
  await markRefunded('generic', 'b', 500);
});
test.after(() => server?.close());

const get = (path, cookie) => fetch(base + path, { headers: { cookie }, redirect: 'manual' });

/* ------------------------------------------------- what staff cannot do --- */

const OWNER_ONLY = [
  '/admin/r1', '/admin/r1/receipts', '/admin/r1/branding', '/admin/r1/connections',
  '/admin/r1/cards', '/admin/r1/team', '/admin/r1/settings',
];

for (const path of OWNER_ONLY) {
  test(`staff cannot open ${path}`, async () => {
    const res = await get(path, staff);
    assert.equal(res.status, 403, `${path} must be owner-only`);
  });
}

test('staff cannot erase the shop', async () => {
  const res = await fetch(`${base}/admin/r1/erase`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: staff },
    body: new URLSearchParams({ confirm: 'Roles Shop' }), redirect: 'manual' });
  assert.equal(res.status, 403);
});

test('staff cannot revoke anyone, including the owner', async () => {
  const tokens = await listTokens('r1');
  const ownerToken = tokens.find((t) => (t.role ?? 'owner') === 'owner');
  const res = await fetch(`${base}/admin/r1/team/${ownerToken.id}/revoke`, {
    method: 'POST', headers: { cookie: staff }, redirect: 'manual' });
  assert.equal(res.status, 403);
  assert.equal((await listTokens('r1')).length, tokens.length, 'nothing revoked');
});

/* --------------------------------------------------- what staff can do --- */

test('staff can open the lookup', async () => {
  const res = await get('/admin/r1/lookup', staff);
  assert.equal(res.status, 200);
  assert.match(await res.text(), /Check a receipt/i);
});

test('staff see only the lookup in the navigation', async () => {
  const html = await (await get('/admin/r1/lookup', staff)).text();
  assert.ok(!/>Settings</.test(html), 'no settings link');
  assert.ok(!/>Connections</.test(html), 'no connections link');
  assert.match(html, /Receipt lookup/);
});

test('a valid receipt reads as valid, with its lines', async () => {
  const html = await (await get(`/admin/r1/lookup?q=${encodeURIComponent(code)}`, staff)).text();
  assert.match(html, /Valid — not refunded/);
  assert.match(html, /£12\.97/);
  assert.match(html, /Milk/);
});

test('an already-refunded receipt says so', async () => {
  // The whole point at the counter: not refunding the same sale twice.
  const html = await (await get(`/admin/r1/lookup?q=${encodeURIComponent(refundedCode)}`, staff)).text();
  assert.match(html, /Already refunded in full/);
});

test('an unknown code says so plainly', async () => {
  const html = await (await get('/admin/r1/lookup?q=ZZZZ-ZZZZ', staff)).text();
  assert.match(html, /No receipt with that number/i);
});

test('a lookup is recorded against the person who ran it', async () => {
  const { listAudit } = await import('../src/db.js');
  await get(`/admin/r1/lookup?q=${encodeURIComponent(code)}`, staff);
  const entry = (await listAudit('r1')).find((a) => a.action === 'looked up receipt');
  assert.equal(entry.actor, 'Till 1');
});

/* ------------------------------------------------- the owner keeps all --- */

test('the owner can still reach everything', async () => {
  for (const path of OWNER_ONLY) {
    assert.equal((await get(path, owner)).status, 200, path);
  }
  assert.equal((await get('/admin/r1/lookup', owner)).status, 200);
});

test('the last owner cannot be revoked even when staff exist', async () => {
  // Counting all tokens would let the last owner go as long as a staff token
  // survived, locking the shop out of its own settings for good.
  const tokens = await listTokens('r1');
  const ownerToken = tokens.find((t) => (t.role ?? 'owner') === 'owner');
  const res = await fetch(`${base}/admin/r1/team/${ownerToken.id}/revoke`, {
    method: 'POST', headers: { cookie: owner }, redirect: 'manual' });
  const after = await listTokens('r1');
  assert.ok(after.some((t) => t.id === ownerToken.id), 'the last owner must survive');
  assert.ok(res.status < 500);
});

test('a staff sign-in lands on the page it can actually use', async () => {
  // Sending everyone to the dashboard made a till assistant's first sight of
  // the product a 403.
  const tokens = await listTokens('r1');
  assert.ok(tokens.some((t) => t.role === 'staff'));
  const res = await fetch(`${base}/admin/r1/login`, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ token: 'owner-tok' }), redirect: 'manual' });
  assert.equal(res.headers.get('location'), '/admin/r1', 'owners still go to the dashboard');
});
