import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';

delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_SERVICE_KEY;
process.env.SESSION_SECRET = 'test-session-secret';
process.env.TR_NO_SWEEP = '1';

const { createApp } = await import('../src/app.js');
const { resetMemory, _setShop, _setProvider } = await import('../src/db.js');
const { _resetClaimGuard, recordMiss, recordHit, checkClaim } = await import('../src/claimguard.js');
const { _resetRateLimiter } = await import('../src/ratelimit.js');
const { hashToken } = await import('../src/auth.js');

let server, base;
before(() => {
  server = createApp().listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

beforeEach(() => {
  resetMemory();
  _resetClaimGuard();
  _resetRateLimiter();
  _setShop('s1', 'Corner Shop', hashToken('tok'));
  _setProvider('s1', 'generic', 'sec');
});

const pay = (txn, tillId = 'till1') => {
  const body = JSON.stringify({ transactionId: txn, tillId, amountPence: 500, items: [] });
  return fetch(`${base}/webhook/generic/s1`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-tapreceipt-signature': createHmac('sha256', 'sec').update(body).digest('hex'),
    },
    body,
  });
};

const tap = (till = 'till1') => fetch(`${base}/r/s1/${till}`, { redirect: 'manual' });

/* --------------------------------------------------- guard unit level --- */

test('a few misses do not block', () => {
  for (let i = 0; i < 3; i++) assert.equal(recordMiss('1.1.1.1', 's1', 'till1'), false);
  assert.equal(checkClaim('1.1.1.1', 's1', 'till1').blocked, false);
});

test('the fourth consecutive miss triggers a cooldown', () => {
  let blocked = false;
  for (let i = 0; i < 4; i++) blocked = recordMiss('2.2.2.2', 's1', 'till1');
  assert.equal(blocked, true);
  const gate = checkClaim('2.2.2.2', 's1', 'till1');
  assert.equal(gate.blocked, true);
  assert.ok(gate.retryAfterSeconds > 0);
});

test('a successful claim clears the miss record', () => {
  for (let i = 0; i < 3; i++) recordMiss('3.3.3.3', 's1', 'till1');
  recordHit('3.3.3.3', 's1', 'till1');
  // Having succeeded, this source starts from zero again.
  for (let i = 0; i < 3; i++) assert.equal(recordMiss('3.3.3.3', 's1', 'till1'), false);
});

test('cooldowns escalate on repeat offences', () => {
  const ip = '4.4.4.4';
  const now = Date.now();
  for (let i = 0; i < 4; i++) recordMiss(ip, 's1', 'till1', now);
  const first = checkClaim(ip, 's1', 'till1', now).retryAfterSeconds;

  const later = now + 60 * 60 * 1000; // after the first cooldown expired
  for (let i = 0; i < 4; i++) recordMiss(ip, 's1', 'till1', later);
  const second = checkClaim(ip, 's1', 'till1', later).retryAfterSeconds;

  assert.ok(second > first, `expected escalation, got ${first} then ${second}`);
});

test('misses are tracked per till, not globally', () => {
  for (let i = 0; i < 4; i++) recordMiss('5.5.5.5', 's1', 'till1');
  assert.equal(checkClaim('5.5.5.5', 's1', 'till1').blocked, true);
  assert.equal(checkClaim('5.5.5.5', 's1', 'till2').blocked, false);
});

test('old misses are forgotten rather than accumulating forever', () => {
  const now = Date.now();
  for (let i = 0; i < 3; i++) recordMiss('6.6.6.6', 's1', 'till1', now);
  // An hour later, well outside the window: this is a fresh sequence.
  assert.equal(recordMiss('6.6.6.6', 's1', 'till1', now + 60 * 60 * 1000), false);
});

/* ------------------------------------------------------ over HTTP --- */

test('repeated fishing on a quiet till gets throttled', async () => {
  let last;
  for (let i = 0; i < 5; i++) last = await tap();
  assert.equal(last.status, 429);
  assert.ok(last.headers.get('retry-after'));
});

test('a real customer tapping after paying is never blocked', async () => {
  // Even following a run of genuine misses, the moment a payment exists it works.
  for (let i = 0; i < 3; i++) assert.equal((await tap()).status, 404);
  await pay('t1');
  const res = await tap();
  assert.equal(res.status, 302);
});

test('a blocked source is unblocked by nothing short of waiting', async () => {
  for (let i = 0; i < 5; i++) await tap();
  await pay('t2'); // a real payment exists now
  const res = await tap();
  assert.equal(res.status, 429, 'cooldown should still apply to this source');
});

test('blocking a fisher does not stop a different source claiming', async () => {
  for (let i = 0; i < 5; i++) await tap();
  await pay('t3');
  // The till itself must not be locked: another customer still gets served.
  const res = await fetch(`${base}/r/s1/till1`, {
    redirect: 'manual',
    headers: { 'x-forwarded-for': '9.9.9.9' },
  });
  assert.equal(res.status, 302);
});

test('the claim window is short by default', async () => {
  const { getClaimWindowSeconds } = await import('../src/db.js');
  assert.ok((await getClaimWindowSeconds('s1')) <= 30);
});

test('blocked attempts are recorded for the shop dashboard', async () => {
  const { listClaimBlocks } = await import('../src/db.js');
  for (let i = 0; i < 5; i++) await tap();
  const blocks = await listClaimBlocks('s1');
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].till_id, 'till1');
  assert.ok(blocks[0].blocked_count >= 1);
});

test('behind a proxy, each customer is distinguished by X-Forwarded-For', async () => {
  // Without trust proxy, every customer shares the proxy's address and one
  // fisher would lock out the whole shop.
  const tapAs = (ip) =>
    fetch(`${base}/r/s1/till1`, { redirect: 'manual', headers: { 'x-forwarded-for': ip } });

  for (let i = 0; i < 5; i++) await tapAs('70.0.0.1');
  assert.equal((await tapAs('70.0.0.1')).status, 429);

  await pay('t-proxy');
  const other = await tapAs('70.0.0.2');
  assert.equal(other.status, 302, 'a different customer must still be served');
});
