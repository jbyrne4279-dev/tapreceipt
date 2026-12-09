import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';

delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_SERVICE_KEY;

const { createApp } = await import('../src/app.js');
const { resetMemory, _setProvider, _setTillMapping } = await import('../src/db.js');
const { adyenSignedString } = await import('../src/providers/adyen.js');

let server, base;
before(() => {
  server = createApp().listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());
beforeEach(() => resetMemory());

const post = (path, body, headers) =>
  fetch(base + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body,
  });

/* ---------------------------------------------------------------- Adyen --- */

// Published test vector from Adyen's "Verify HMAC signatures" docs page.
const ADYEN_DOC_KEY = '44782DEF547AAA06C910C43932B1EB0C71FC68D9D0C057550C48EC2ACF6BA056';
const ADYEN_DOC_ITEM = {
  pspReference: '7914073381342284',
  merchantAccountCode: 'TestMerchant',
  merchantReference: 'TestPayment-1407325143704',
  amount: { value: 1130, currency: 'EUR' },
  eventCode: 'AUTHORISATION',
  success: 'true',
};
const ADYEN_DOC_SIG = 'coqCmt/IZ4E3CzPvMY8zTjQVL5hYJUiBRg8UU+iCWo0=';

test('adyen signed string matches the documented example', () => {
  assert.equal(
    adyenSignedString(ADYEN_DOC_ITEM),
    '7914073381342284::TestMerchant:TestPayment-1407325143704:1130:EUR:AUTHORISATION:true',
  );
});

test('adyen signature matches the documented example', () => {
  const sig = createHmac('sha256', Buffer.from(ADYEN_DOC_KEY, 'hex'))
    .update(adyenSignedString(ADYEN_DOC_ITEM), 'utf8')
    .digest('base64');
  assert.equal(sig, ADYEN_DOC_SIG);
});

test('adyen escapes colons inside values', () => {
  const s = adyenSignedString({ ...ADYEN_DOC_ITEM, merchantReference: 'a:b' });
  assert.ok(s.includes('a\\:b'));
});

const adyenBody = (item, sig) =>
  JSON.stringify({
    live: 'false',
    notificationItems: [
      { NotificationRequestItem: { ...item, additionalData: { hmacSignature: sig, terminalId: 'P400-123' } } },
    ],
  });

test('adyen: verified AUTHORISATION is stored and returns [accepted]', async () => {
  _setProvider('s1', 'adyen', ADYEN_DOC_KEY);
  _setTillMapping('s1', 'adyen', 'P400-123', 'till1');
  const res = await post('/webhook/adyen/s1', adyenBody(ADYEN_DOC_ITEM, ADYEN_DOC_SIG));
  assert.equal(res.status, 201);
  assert.equal(await res.text(), '[accepted]');

  const tap = await fetch(`${base}/r/s1/till1`, { redirect: 'manual' });
  assert.equal(tap.status, 302);
  const html = await (await fetch(base + tap.headers.get('location'))).text();
  assert.match(html, /€11\.30/);
});

test('adyen: tampered amount fails verification', async () => {
  _setProvider('s1', 'adyen', ADYEN_DOC_KEY);
  const tampered = { ...ADYEN_DOC_ITEM, amount: { value: 999999, currency: 'EUR' } };
  const res = await post('/webhook/adyen/s1', adyenBody(tampered, ADYEN_DOC_SIG));
  assert.equal(res.status, 401);
});

test('adyen: unsuccessful authorisation is ignored, not stored', async () => {
  _setProvider('s1', 'adyen', ADYEN_DOC_KEY);
  _setTillMapping('s1', 'adyen', 'P400-123', 'till1');
  const item = { ...ADYEN_DOC_ITEM, success: 'false' };
  const sig = createHmac('sha256', Buffer.from(ADYEN_DOC_KEY, 'hex'))
    .update(adyenSignedString(item), 'utf8')
    .digest('base64');
  assert.equal((await post('/webhook/adyen/s1', adyenBody(item, sig))).status, 200);
  assert.equal((await fetch(`${base}/r/s1/till1`, { redirect: 'manual' })).status, 404);
});

/* --------------------------------------------------------------- Stripe --- */

const stripeBody = (overrides = {}) =>
  JSON.stringify({
    type: 'payment_intent.succeeded',
    data: {
      object: {
        id: 'pi_123',
        amount: 1297,
        amount_received: 1297,
        currency: 'gbp',
        metadata: { till_id: 'SR-7', items: '[{"name":"Flat white","qty":1,"unitPence":320}]' },
        ...overrides,
      },
    },
  });

const stripeSig = (body, secret, t = Math.floor(Date.now() / 1000)) =>
  `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}`;

test('stripe: valid signature stores the payment with line items', async () => {
  _setProvider('s1', 'stripe', 'whsec_test');
  _setTillMapping('s1', 'stripe', 'SR-7', 'till1');
  const body = stripeBody();
  const res = await post('/webhook/stripe/s1', body, {
    'stripe-signature': stripeSig(body, 'whsec_test'),
  });
  assert.equal(res.status, 201);

  const tap = await fetch(`${base}/r/s1/till1`, { redirect: 'manual' });
  const html = await (await fetch(base + tap.headers.get('location'))).text();
  assert.match(html, /Flat white/);
  assert.match(html, /£12\.97/);
});

test('stripe: wrong secret is rejected', async () => {
  _setProvider('s1', 'stripe', 'whsec_test');
  const body = stripeBody();
  const res = await post('/webhook/stripe/s1', body, {
    'stripe-signature': stripeSig(body, 'whsec_WRONG'),
  });
  assert.equal(res.status, 401);
});

test('stripe: replayed old timestamp is rejected', async () => {
  _setProvider('s1', 'stripe', 'whsec_test');
  const body = stripeBody();
  const old = Math.floor(Date.now() / 1000) - 3600;
  const res = await post('/webhook/stripe/s1', body, {
    'stripe-signature': stripeSig(body, 'whsec_test', old),
  });
  assert.equal(res.status, 401);
});

test('stripe: non-payment events are acknowledged but ignored', async () => {
  _setProvider('s1', 'stripe', 'whsec_test');
  const body = JSON.stringify({ type: 'customer.created', data: { object: { id: 'cus_1' } } });
  const res = await post('/webhook/stripe/s1', body, {
    'stripe-signature': stripeSig(body, 'whsec_test'),
  });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).ignored, true);
});

/* --------------------------------------------------------------- Square --- */

const SQUARE_URL = 'https://tapreceipt.example/webhook/square/s1';
const squareBody = (status = 'COMPLETED') =>
  JSON.stringify({
    type: 'payment.updated',
    data: {
      object: {
        payment: {
          id: 'sq_pay_1',
          status,
          amount_money: { amount: 500, currency: 'GBP' },
          device_details: { device_id: 'DEV-99' },
        },
      },
    },
  });

const squareSig = (body, key, url = SQUARE_URL) =>
  createHmac('sha256', key).update(url + body).digest('base64');

test('square: signature covers the notification URL plus body', async () => {
  _setProvider('s1', 'square', 'sqkey', { notificationUrl: SQUARE_URL });
  _setTillMapping('s1', 'square', 'DEV-99', 'till1');
  const body = squareBody();
  const res = await post('/webhook/square/s1', body, {
    'x-square-hmacsha256-signature': squareSig(body, 'sqkey'),
  });
  assert.equal(res.status, 201);
});

test('square: signature over the wrong URL is rejected', async () => {
  _setProvider('s1', 'square', 'sqkey', { notificationUrl: SQUARE_URL });
  const body = squareBody();
  const res = await post('/webhook/square/s1', body, {
    'x-square-hmacsha256-signature': squareSig(body, 'sqkey', 'https://evil.example/hook'),
  });
  assert.equal(res.status, 401);
});

test('square: incomplete payment is ignored', async () => {
  _setProvider('s1', 'square', 'sqkey', { notificationUrl: SQUARE_URL });
  _setTillMapping('s1', 'square', 'DEV-99', 'till1');
  const body = squareBody('PENDING');
  const res = await post('/webhook/square/s1', body, {
    'x-square-hmacsha256-signature': squareSig(body, 'sqkey'),
  });
  assert.equal(res.status, 200);
  assert.equal((await fetch(`${base}/r/s1/till1`, { redirect: 'manual' })).status, 404);
});

/* ------------------------------------------------------- setup behaviour --- */

test('unconfigured provider is rejected before any signature work', async () => {
  const res = await post('/webhook/stripe/s1', stripeBody(), { 'stripe-signature': 't=1,v1=00' });
  assert.equal(res.status, 404);
});

test('verified payment from an unmapped device is reported, not stored', async () => {
  _setProvider('s1', 'stripe', 'whsec_test');
  const body = stripeBody({ metadata: { till_id: 'NEW-READER' } });
  const res = await post('/webhook/stripe/s1', body, {
    'stripe-signature': stripeSig(body, 'whsec_test'),
  });
  assert.equal(res.status, 200);
  const json = await res.json();
  assert.equal(json.stored, false);
  assert.equal(json.reason, 'till_not_mapped');
  assert.equal(json.deviceRef, 'NEW-READER'); // this is what setup shows the retailer
});

test('one shop can run several providers onto different tills', async () => {
  _setProvider('s1', 'stripe', 'whsec_test');
  _setTillMapping('s1', 'stripe', 'SR-7', 'till1');
  _setProvider('s1', 'adyen', ADYEN_DOC_KEY);
  _setTillMapping('s1', 'adyen', 'P400-123', 'till2');

  const body = stripeBody();
  await post('/webhook/stripe/s1', body, { 'stripe-signature': stripeSig(body, 'whsec_test') });
  await post('/webhook/adyen/s1', adyenBody(ADYEN_DOC_ITEM, ADYEN_DOC_SIG));

  assert.equal((await fetch(`${base}/r/s1/till1`, { redirect: 'manual' })).status, 302);
  assert.equal((await fetch(`${base}/r/s1/till2`, { redirect: 'manual' })).status, 302);
});

test("a shop's secret cannot be used against another shop", async () => {
  _setProvider('s1', 'stripe', 'whsec_test');
  _setProvider('s2', 'stripe', 'whsec_other');
  _setTillMapping('s2', 'stripe', 'SR-7', 'till1');
  const body = stripeBody();
  const res = await post('/webhook/stripe/s2', body, {
    'stripe-signature': stripeSig(body, 'whsec_test'),
  });
  assert.equal(res.status, 401);
});
