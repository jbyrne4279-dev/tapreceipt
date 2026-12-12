import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import {
  _setShop, resetMemory, createGroup, setShopGroup, insertReceipt,
  claimLatestForTill, groupShopIds,
} from '../src/db.js';
import { hashToken } from '../src/auth.js';

let server, base, groupCookie, branchCookie, group;

test.before(async () => {
  process.env.SESSION_SECRET = 'group-test';
  process.env.TR_NO_SWEEP = '1';
  resetMemory();
  for (const [id, name] of [['leeds', 'Leeds'], ['york', 'York'], ['hull', 'Hull']]) {
    _setShop(id, name, hashToken(`${id}-tok`));
  }
  _setShop('outsider', 'Not In Group', hashToken('out-tok'));

  group = await createGroup('Acme Stores', hashToken('group-tok'));
  for (const id of ['leeds', 'york', 'hull']) await setShopGroup(id, group.id);

  // Leeds collects well, Hull badly — the comparison the view exists for.
  const sale = async (shopId, pence, claim) => {
    await insertReceipt({ shopId, tillId: 'till-1', provider: 'generic',
      providerTxnId: `${shopId}-${Math.random()}`, amountPence: pence, currency: 'GBP', items: [] });
    if (claim) await claimLatestForTill(shopId, 'till-1', 99999);
  };
  for (let i = 0; i < 10; i++) await sale('leeds', 1000, true);
  for (let i = 0; i < 5; i++) await sale('york', 800, i < 3);
  for (let i = 0; i < 10; i++) await sale('hull', 500, i < 2);

  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;

  const gl = await fetch(`${base}/group/login`, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ token: 'group-tok' }), redirect: 'manual' });
  groupCookie = gl.headers.get('set-cookie').split(';')[0];

  const bl = await fetch(`${base}/admin/leeds/login`, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ token: 'leeds-tok' }), redirect: 'manual' });
  branchCookie = bl.headers.get('set-cookie').split(';')[0];
});
test.after(() => server?.close());

const get = (path, cookie) => fetch(base + path, { headers: { cookie }, redirect: 'manual' });

/* ----------------------------------------------------------- signing in --- */

test('a wrong group token is refused', async () => {
  const res = await fetch(`${base}/group/login`, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ token: 'nonsense' }), redirect: 'manual' });
  assert.equal(res.status, 401);
  assert.equal(res.headers.get('set-cookie'), null);
});

test('the group cookie reaches both /group and /admin', async () => {
  // Scoped to /admin like a shop cookie, the group view itself would 302 to
  // the login page it just came from.
  const res = await fetch(`${base}/group/login`, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ token: 'group-tok' }), redirect: 'manual' });
  assert.match(res.headers.get('set-cookie'), /Path=\/;/);
});

/* ----------------------------------------------------------- the view --- */

test('every branch appears with its figures', async () => {
  const html = await (await get(`/group/${group.id}`, groupCookie)).text();
  for (const name of ['Leeds', 'York', 'Hull']) assert.match(html, new RegExp(name));
  assert.match(html, /3 branches/);
});

test('a shop outside the group is not shown', async () => {
  const html = await (await get(`/group/${group.id}`, groupCookie)).text();
  assert.ok(!/Not In Group/.test(html));
});

test('branches are ordered by takings, not by name', async () => {
  const html = await (await get(`/group/${group.id}`, groupCookie)).text();
  // Leeds £100, Hull £50, York £40 — so Hull sits above York despite the name.
  const order = ['Leeds', 'Hull', 'York'].map((n) => html.indexOf(`<strong>${n}</strong>`));
  assert.deepEqual([...order].sort((a, b) => a - b), order);
});

test('the gap between the best and worst collector is called out', async () => {
  // Leeds collects 100%, Hull 20%. That spread is the thing head office can
  // act on; takings mostly say which branch is biggest.
  const html = await (await get(`/group/${group.id}`, groupCookie)).text();
  assert.match(html, /Leeds<\/strong> collects\s+80 points more/);
  assert.match(html, /than\s+<strong>Hull<\/strong>/);
});

/* -------------------------------------------------------- what it opens --- */

test('a group token opens any branch in the group', async () => {
  for (const id of ['leeds', 'york', 'hull']) {
    assert.equal((await get(`/admin/${id}`, groupCookie)).status, 200, id);
  }
});

test('a group token does not open a shop outside the group', async () => {
  const res = await get('/admin/outsider', groupCookie);
  assert.equal(res.status, 302);
  assert.match(res.headers.get('location'), /\/login$/);
});

test('removing a branch locks it out on the next request', async () => {
  // Membership is resolved live rather than baked into the cookie, so a branch
  // sold or closed stops being reachable immediately.
  assert.equal((await get('/admin/hull', groupCookie)).status, 200);
  await setShopGroup('hull', null);
  assert.equal((await get('/admin/hull', groupCookie)).status, 302);
  await setShopGroup('hull', group.id);
  assert.ok((await groupShopIds(group.id)).includes('hull'));
});

test('a branch token cannot open the group view', async () => {
  const res = await get(`/group/${group.id}`, branchCookie);
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), '/group/login');
});

test('a branch token still opens its own branch and no other', async () => {
  assert.equal((await get('/admin/leeds', branchCookie)).status, 200);
  assert.equal((await get('/admin/york', branchCookie)).status, 302);
});

test('a group token cannot open another group', async () => {
  const other = await createGroup('Rival Stores', hashToken('rival-tok'));
  const res = await get(`/group/${other.id}`, groupCookie);
  assert.equal(res.status, 302);
});

test('actions taken from head office are recorded as head office', async () => {
  const { listAudit } = await import('../src/db.js');
  await fetch(`${base}/admin/york/branding`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: groupCookie },
    body: new URLSearchParams({ accentColour: '#2e7d32' }), redirect: 'manual' });
  const entry = (await listAudit('york')).find((a) => a.action === 'changed receipt design');
  assert.match(entry.actor, /head office/i);
});
