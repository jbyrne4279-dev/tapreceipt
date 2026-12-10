import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_SERVICE_KEY;
process.env.SESSION_SECRET = 'test-session-secret';
process.env.TR_NO_SWEEP = '1';

const { createApp } = await import('../src/app.js');
const {
  resetMemory, _setShop, _setProvider, _setTillMapping, _setCreatedAt,
  insertReceipt, claimLatestForTill, dailyReceiptCounts,
} = await import('../src/db.js');
const { hashToken } = await import('../src/auth.js');

let server, base, cookie;
before(() => { server = createApp().listen(0); base = `http://127.0.0.1:${server.address().port}`; });
after(() => server.close());

beforeEach(async () => {
  resetMemory();
  _setShop('s1', 'Corner Shop', hashToken('tok'));
  _setProvider('s1', 'generic', 'sec');
  _setTillMapping('s1', 'generic', 'd', 'till1');
  const res = await fetch(`${base}/admin/s1/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ token: 'tok' }),
    redirect: 'manual',
  });
  cookie = res.headers.get('set-cookie').split(';')[0];
});

const add = (txn) =>
  insertReceipt({
    shopId: 's1', tillId: 'till1', provider: 'generic', providerTxnId: txn,
    amountPence: 500, currency: 'GBP', items: [],
  });

const dash = async () => (await fetch(`${base}/admin/s1`, { headers: { cookie } })).text();

/* ---------------------------------------------------- daily series --- */

test('the daily series includes quiet days as zero, not as gaps', async () => {
  const { receipt } = await add('d1');
  _setCreatedAt(receipt.id, new Date(Date.now() - 3 * 86400000).toISOString());

  const days = await dailyReceiptCounts('s1', 7);
  assert.equal(days.length, 7, 'a missing day would misread as a shorter period');
  assert.equal(days.filter((d) => d.count === 0).length, 6);
  assert.equal(days.reduce((a, d) => a + d.count, 0), 1);
});

test('the daily series is oldest first', async () => {
  const days = await dailyReceiptCounts('s1', 5);
  const sorted = [...days].sort((a, b) => a.date.localeCompare(b.date));
  assert.deepEqual(days, sorted);
});

test('one shop’s daily series does not include another’s', async () => {
  _setShop('s2', 'Rival', hashToken('x'));
  await insertReceipt({
    shopId: 's2', tillId: 't', provider: 'generic', providerTxnId: 'other',
    amountPence: 100, currency: 'GBP', items: [],
  });
  const days = await dailyReceiptCounts('s1', 7);
  assert.equal(days.reduce((a, d) => a + d.count, 0), 0);
});

/* ---------------------------------------------------------- the ring --- */

test('the ring shows the real collection rate', async () => {
  for (const t of ['a', 'b', 'c', 'd']) await add(t);
  await claimLatestForTill('s1', 'till1', 999999);
  await claimLatestForTill('s1', 'till1', 999999);

  const html = await dash();
  assert.match(html, /class="pct">50%</);
  assert.match(html, /2 of 4 receipts collected/);
});

test('a shop with no receipts shows an empty ring, not a crash or NaN', async () => {
  const html = await dash();
  assert.match(html, /class="pct">0%</);
  assert.ok(!html.includes('NaN'));
});

test('the ring is drawn as a real arc proportional to the rate', async () => {
  for (const t of ['a', 'b', 'c', 'd']) await add(t);
  await claimLatestForTill('s1', 'till1', 999999);

  const html = await dash();
  const dash1 = Number(html.match(/stroke-dasharray="([\d.]+)"/)[1]);
  const offset = Number(html.match(/stroke-dashoffset="([\d.]+)"/)[1]);
  // 1 of 4 collected: three quarters of the circle should remain unfilled.
  assert.ok(Math.abs(offset / dash1 - 0.75) < 0.02, `expected ~0.75, got ${offset / dash1}`);
});

/* --------------------------------------------------------- the chart --- */

test('the chart draws one bar per day', async () => {
  const html = await dash();
  assert.equal((html.match(/class="bar/g) ?? []).length, 14);
});

test('every bar carries its own figure for hover and screen readers', async () => {
  await add('x1');
  const html = await dash();
  assert.match(html, /title="[^"]+: 1 receipt"/);
  assert.match(html, /title="[^"]+: 0 receipts"/);
});

test('the chart states what it shows rather than a conclusion', async () => {
  const html = await dash();
  assert.match(html, /Receipts per day/);
  assert.match(html, /Last 14 days/);
});

test('figures without a real denominator are tiles, not rings', async () => {
  // Only the collection rate has a limit to measure against; inventing a target
  // for the others to draw a ring would be dishonest.
  const html = await dash();
  assert.equal((html.match(/class="ring"/g) ?? []).length, 1);
  assert.match(html, /Receipts issued<\/div>/);
  assert.match(html, /Value covered<\/div>/);
});

/* ---------------------------------------------------- section colour --- */

test('each stat tile carries its own hue', async () => {
  const html = await dash();
  assert.match(html, /class="tile blue"/);
  assert.match(html, /class="tile green"/);   // money
  assert.match(html, /class="tile purple"/);
});

test('tile numbers stay in text ink rather than the tile hue', async () => {
  // A coloured number loses contrast and makes the figure harder to read; the
  // icon beside it carries the identity instead.
  const html = await dash();
  assert.match(html, /\.tile \.n\{[^}]*color:var\(--ink\)/);
});

test('sections are accented by what they are about, not for variety', async () => {
  const html = await dash();
  assert.match(html, /card acc-blue"><h2>[^<]*<svg[\s\S]{0,400}?Receipts per day/);
  assert.match(html, /card acc-amber"><h2>[\s\S]{0,400}?Devices waiting/);
  assert.match(html, /card acc-green"><h2>[\s\S]{0,400}?Payment providers/);
});

test('section headings carry an icon', async () => {
  const html = await dash();
  assert.match(html, /class="hIco"/);
});
