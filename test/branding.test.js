import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';

delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_SERVICE_KEY;
process.env.SESSION_SECRET = 'test-session-secret';
process.env.PUBLIC_BASE_URL = 'https://tapreceipt.example';
process.env.TR_NO_SWEEP = '1';

const { createApp } = await import('../src/app.js');
const { resetMemory, _setShop, _setProvider, getBranding } = await import('../src/db.js');
const { hashToken } = await import('../src/auth.js');
const { cleanLogoUrl, cleanColour, cleanVatRate, vatFromGross, InvalidBranding } =
  await import('../src/branding.js');

let server, base;
before(() => {
  server = createApp().listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

let cookie;
beforeEach(async () => {
  resetMemory();
  _setShop('s1', 'Corner Shop', hashToken('tok'));
  _setShop('s2', 'Rival Shop', hashToken('other'));
  _setProvider('s1', 'generic', 'sec');
  const res = await fetch(`${base}/admin/s1/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ token: 'tok' }),
    redirect: 'manual',
  });
  cookie = res.headers.get('set-cookie').split(';')[0];
});

const save = (data) =>
  fetch(`${base}/admin/s1/branding`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(data),
    redirect: 'manual',
  });

const customerReceipt = async () => {
  const body = JSON.stringify({ transactionId: `t${Math.random()}`, tillId: 'till1', amountPence: 1297, items: [] });
  await fetch(`${base}/webhook/generic/s1`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-tapreceipt-signature': createHmac('sha256', 'sec').update(body).digest('hex'),
    },
    body,
  });
  const tap = await fetch(`${base}/r/s1/till1`, { redirect: 'manual' });
  return (await fetch(base + tap.headers.get('location'))).text();
};

/* -------------------------------------------------------- validation --- */

test('a javascript: logo URL is refused', () => {
  assert.throws(() => cleanLogoUrl('javascript:alert(1)'), InvalidBranding);
});

test('a data: logo URL is refused', () => {
  assert.throws(() => cleanLogoUrl('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='), InvalidBranding);
});

test('plain http logo URLs are refused so receipts stay secure', () => {
  assert.throws(() => cleanLogoUrl('http://example.com/logo.png'), InvalidBranding);
});

test('an https logo URL is accepted', () => {
  assert.equal(cleanLogoUrl('https://example.com/logo.png'), 'https://example.com/logo.png');
});

test('a colour that is not a hex value is refused', () => {
  assert.throws(() => cleanColour('red; background:url(x)'), InvalidBranding);
  assert.throws(() => cleanColour('#12345'), InvalidBranding);
});

test('a valid hex colour is accepted and normalised', () => {
  assert.equal(cleanColour('#1A6FA8'), '#1a6fa8');
});

test('an out-of-range VAT rate is refused', () => {
  assert.throws(() => cleanVatRate('150'), InvalidBranding);
  assert.throws(() => cleanVatRate('-5'), InvalidBranding);
});

test('VAT is extracted from a gross total, not added to it', () => {
  // £12.97 including 20% VAT: the VAT inside is £2.16, not £2.59.
  assert.equal(vatFromGross(1297, 20), 216);
  assert.equal(vatFromGross(1200, 20), 200);
  assert.equal(vatFromGross(1297, null), null);
});

/* ----------------------------------------------------------- saving --- */

test('branding saves and appears on the customer receipt', async () => {
  assert.equal(
    (
      await save({
        headerLine: '12 High Street, Leeds',
        phone: '0113 496 0000',
        accentColour: '#7b1fa2',
        vatRate: '20',
        vatNumber: 'GB123456789',
        promoText: '10% off your next visit',
        returnsPolicy: 'Returns within 28 days.',
        footerText: 'Thanks for shopping with us.',
      })
    ).status,
    302,
  );

  const html = await customerReceipt();
  assert.match(html, /12 High Street, Leeds/);
  assert.match(html, /0113 496 0000/);
  assert.match(html, /#7b1fa2/);
  assert.match(html, /Includes VAT at 20%/);
  assert.match(html, /£2\.16/);
  assert.match(html, /GB123456789/);
  assert.match(html, /10% off your next visit/);
  assert.match(html, /Returns within 28 days/);
  assert.match(html, /Thanks for shopping with us/);
});

test('a bad field is rejected and the other values are not lost', async () => {
  const res = await save({ accentColour: 'notacolour', headerLine: 'Keep me' });
  assert.equal(res.status, 400);
  const html = await res.text();
  assert.match(html, /hex value/);
  assert.match(html, /Keep me/);
  assert.deepEqual(await getBranding('s1'), {});
});

/* -------------------------------------------------------- injection --- */

test('script tags in branding text cannot execute on the receipt', async () => {
  await save({ footerText: '<script>alert(1)</script>', promoText: '<img src=x onerror=alert(2)>' });
  const html = await customerReceipt();
  assert.ok(!html.includes('<script>alert(1)'));
  assert.ok(!html.includes('<img src=x onerror'));
  assert.match(html, /&lt;script&gt;/);
});

test('a quote in a logo URL cannot break out of the src attribute', async () => {
  // URL parsing percent-encodes the quote, and escaping would catch it anyway.
  // What matters is the outcome: no runnable handler reaches the page.
  const res = await save({ logoUrl: 'https://e.test/a.png" onerror="alert(1)' });
  assert.equal(res.status, 302);

  const html = await customerReceipt();
  assert.ok(!html.includes('" onerror="'), 'quote must not survive unencoded');
  assert.match(html, /a\.png%22/);
});

test('branding text cannot inject into the colour style block', async () => {
  const res = await save({ accentColour: '#fff;}body{display:none}' });
  assert.equal(res.status, 400);
});

/* ------------------------------------------------------- isolation --- */

test('branding is per shop and cannot be set for another shop', async () => {
  const res = await fetch(`${base}/admin/s2/branding`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ footerText: 'hijacked' }),
    redirect: 'manual',
  });
  assert.equal(res.status, 302);
  assert.deepEqual(await getBranding('s2'), {});
});

test('the branding editor requires a session', async () => {
  const res = await fetch(`${base}/admin/s1/branding`, { redirect: 'manual' });
  assert.equal(res.status, 302);
});

test('the preview renders a sample sale', async () => {
  const html = await (await fetch(`${base}/admin/s1/branding`, { headers: { cookie } })).text();
  assert.match(html, /Flat white/);
  assert.match(html, /Preview/);
});
