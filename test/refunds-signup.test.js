import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';

delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_SERVICE_KEY;
process.env.SESSION_SECRET = 'test-session-secret';
process.env.PUBLIC_BASE_URL = 'https://tapreceipt.example';
process.env.TR_NO_SWEEP = '1';

const { createApp } = await import('../src/app.js');
const { resetMemory, _setShop, _setProvider, _setTillMapping } = await import('../src/db.js');
const { hashToken } = await import('../src/auth.js');
const { _resetRateLimiter } = await import('../src/ratelimit.js');
const { adyenSignedString } = await import('../src/providers/adyen.js');

let server, base;
before(() => {
  server = createApp().listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const TOKEN = 'dashboard-token';
beforeEach(() => {
  resetMemory();
  _resetRateLimiter();
  _setShop('s1', 'Corner Shop', hashToken(TOKEN));
});

const genericSig = (body, secret) => createHmac('sha256', secret).update(body).digest('hex');

const postGeneric = (payload, secret = 'sec', shop = 's1') => {
  const body = JSON.stringify(payload);
  return fetch(`${base}/webhook/generic/${shop}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-tapreceipt-signature': genericSig(body, secret) },
    body,
  });
};

const receiptHtmlFor = async (shop = 's1', till = 'till1') => {
  const tap = await fetch(`${base}/r/${shop}/${till}`, { redirect: 'manual' });
  assert.equal(tap.status, 302, 'expected a receipt to claim');
  return (await fetch(base + tap.headers.get('location'))).text();
};

/* ---------------------------------------------------------- refunds --- */

test('a full refund is shown on the receipt', async () => {
  _setProvider('s1', 'generic', 'sec');
  await postGeneric({ transactionId: 'p1', tillId: 'till1', amountPence: 1000, items: [] });
  const r = await postGeneric({ type: 'refund', originalTransactionId: 'p1', amountPence: 1000 });
  assert.equal((await r.json()).refunded, true);

  const html = await receiptHtmlFor();
  assert.match(html, /Refunded in full/);
});

test('a partial refund shows the amount refunded', async () => {
  _setProvider('s1', 'generic', 'sec');
  await postGeneric({ transactionId: 'p2', tillId: 'till1', amountPence: 1000, items: [] });
  await postGeneric({ type: 'refund', originalTransactionId: 'p2', amountPence: 250 });

  const html = await receiptHtmlFor();
  assert.match(html, /Partially refunded/);
  assert.match(html, /£2\.50 of £10\.00/);
});

test('two partial refunds accumulate and cap at the original amount', async () => {
  _setProvider('s1', 'generic', 'sec');
  await postGeneric({ transactionId: 'p3', tillId: 'till1', amountPence: 1000, items: [] });
  await postGeneric({ type: 'refund', originalTransactionId: 'p3', amountPence: 600 });
  await postGeneric({ type: 'refund', originalTransactionId: 'p3', amountPence: 900 });

  const html = await receiptHtmlFor();
  assert.match(html, /Refunded in full/); // capped, not £15.00 of £10.00
});

test('a refund for an unknown payment is acknowledged, not an error', async () => {
  _setProvider('s1', 'generic', 'sec');
  const res = await postGeneric({ type: 'refund', originalTransactionId: 'never-seen', amountPence: 100 });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).refunded, false);
});

test('an unsigned refund is rejected', async () => {
  _setProvider('s1', 'generic', 'sec');
  await postGeneric({ transactionId: 'p4', tillId: 'till1', amountPence: 1000, items: [] });
  const body = JSON.stringify({ type: 'refund', originalTransactionId: 'p4', amountPence: 1000 });
  const res = await fetch(`${base}/webhook/generic/s1`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-tapreceipt-signature': genericSig(body, 'WRONG') },
    body,
  });
  assert.equal(res.status, 401);

  const html = await receiptHtmlFor();
  assert.doesNotMatch(html, /Refunded/);
});

test('stripe charge.refunded maps back to its payment intent', async () => {
  _setProvider('s1', 'stripe', 'whsec_x');
  _setTillMapping('s1', 'stripe', 'SR-1', 'till1');

  const send = (payload) => {
    const body = JSON.stringify(payload);
    const t = Math.floor(Date.now() / 1000);
    return fetch(`${base}/webhook/stripe/s1`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'stripe-signature': `t=${t},v1=${createHmac('sha256', 'whsec_x').update(`${t}.${body}`).digest('hex')}`,
      },
      body,
    });
  };

  await send({
    type: 'payment_intent.succeeded',
    data: { object: { id: 'pi_9', amount: 800, currency: 'gbp', metadata: { till_id: 'SR-1' } } },
  });
  const r = await send({
    type: 'charge.refunded',
    data: { object: { id: 'ch_1', payment_intent: 'pi_9', amount_refunded: 800 } },
  });
  assert.equal((await r.json()).refunded, true);
  assert.match(await receiptHtmlFor(), /Refunded in full/);
});

test('adyen REFUND maps back via originalReference', async () => {
  const KEY = '44782DEF547AAA06C910C43932B1EB0C71FC68D9D0C057550C48EC2ACF6BA056';
  _setProvider('s1', 'adyen', KEY);
  _setTillMapping('s1', 'adyen', 'P400-1', 'till1');

  const send = (item) => {
    const sig = createHmac('sha256', Buffer.from(KEY, 'hex'))
      .update(adyenSignedString(item), 'utf8')
      .digest('base64');
    return fetch(`${base}/webhook/adyen/s1`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        live: 'false',
        notificationItems: [
          { NotificationRequestItem: { ...item, additionalData: { hmacSignature: sig, terminalId: 'P400-1' } } },
        ],
      }),
    });
  };

  const payment = {
    pspReference: 'PSP-1',
    merchantAccountCode: 'M',
    merchantReference: 'ref-1',
    amount: { value: 500, currency: 'GBP' },
    eventCode: 'AUTHORISATION',
    success: 'true',
  };
  await send(payment);
  await send({ ...payment, pspReference: 'PSP-2', originalReference: 'PSP-1', eventCode: 'REFUND' });

  assert.match(await receiptHtmlFor(), /Refunded in full/);
});

/* -------------------------------------------------------- dashboard --- */

test('recent receipts appear on the dashboard with their status', async () => {
  _setProvider('s1', 'generic', 'sec');
  await postGeneric({ transactionId: 'd1', tillId: 'till1', amountPence: 1234, items: [] });
  await postGeneric({ type: 'refund', originalTransactionId: 'd1', amountPence: 1234 });

  const login = await fetch(`${base}/admin/s1/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ token: TOKEN }),
    redirect: 'manual',
  });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const html = await (await fetch(`${base}/admin/s1`, { headers: { cookie } })).text();

  assert.match(html, /Recent receipts/);
  assert.match(html, /£12\.34/);
  assert.match(html, /Refunded/);
});

/* ----------------------------------------------------- landing/signup --- */

test('the landing page replaces "Cannot GET /"', async () => {
  const res = await fetch(`${base}/`);
  assert.equal(res.status, 200);
  assert.match(await res.text(), /Digital receipts/);
});

test('signup creates a shop, shows the token once, and signs the owner in', async () => {
  const res = await fetch(`${base}/signup`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ name: "Mike's Corner Shop!", email: 'a@b.com' }),
  });
  assert.equal(res.status, 201);
  const html = await res.text();
  assert.match(html, /mikes-corner-shop/); // slug, not the raw name
  assert.match(html, /can't be shown again or recovered/);

  const cookie = res.headers.get('set-cookie').split(';')[0];
  const dash = await fetch(`${base}/admin/mikes-corner-shop`, { headers: { cookie } });
  assert.equal(dash.status, 200);
});

test('a duplicate shop name gets a distinct id rather than colliding', async () => {
  const signup = () =>
    fetch(`${base}/signup`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ name: 'Duplicate Shop' }),
    });
  const a = await (await signup()).text();
  const b = await (await signup()).text();
  assert.match(a, /duplicate-shop/);
  assert.match(b, /duplicate-shop-[0-9a-f]{4}/);
});

test('signup requires a name', async () => {
  const res = await fetch(`${base}/signup`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ name: '   ' }),
  });
  assert.equal(res.status, 400);
});

test('signup is rate limited', async () => {
  let last;
  for (let i = 0; i < 7; i++) {
    last = await fetch(`${base}/signup`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ name: `Shop ${i}` }),
    });
  }
  assert.equal(last.status, 429);
  assert.ok(last.headers.get('retry-after'));
});

test('signup escapes a name containing HTML', async () => {
  const res = await fetch(`${base}/signup`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ name: '<script>alert(1)</script>Shop' }),
  });
  const html = await res.text();
  assert.ok(!html.includes('<script>alert(1)'));
});
