import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { cleanLogoScale } from '../src/branding.js';
import { receiptPage } from '../src/views.js';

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
        headerLines: '12 High Street, Leeds',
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
  assert.match(html, /#7b1fa2/);
  assert.match(html, /Includes VAT at 20%/);
  assert.match(html, /£2\.16/);
  assert.match(html, /GB123456789/);
  assert.match(html, /10% off your next visit/);
  assert.match(html, /Returns within 28 days/);
  assert.match(html, /THANKS FOR SHOPPING WITH US/); // till receipts shout the thank-you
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
  // Uppercased for the till look, but escaped first: &LT; would still decode.
  assert.match(html, /&lt;SCRIPT&gt;/);
  assert.ok(!html.includes('&LT;'), 'entities must not be uppercased');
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

/* ----------------------------------------------------- logo uploads --- */

const { detectImageType, parseLogoUpload, MAX_LOGO_BYTES } = await import('../src/branding.js');

const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(32, 1),
]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(32, 1)]);
const WEBP = Buffer.concat([
  Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.alloc(16),
]);
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

test('image type comes from the bytes, not the declared type', () => {
  assert.equal(detectImageType(PNG), 'image/png');
  assert.equal(detectImageType(JPEG), 'image/jpeg');
  assert.equal(detectImageType(WEBP), 'image/webp');
});

test('SVG is refused — it can carry script and we serve from our own origin', () => {
  assert.equal(detectImageType(SVG), null);
  assert.throws(
    () => parseLogoUpload(`data:image/png;base64,${SVG.toString('base64')}`),
    /PNG, JPEG, GIF or WebP/,
  );
});

test('a file renamed to .png is still judged by its bytes', () => {
  // Browser says image/png; the bytes say otherwise.
  assert.throws(() => parseLogoUpload(`data:image/png;base64,${SVG.toString('base64')}`), InvalidBranding);
});

test('an oversized logo is refused', () => {
  const big = Buffer.concat([PNG, Buffer.alloc(MAX_LOGO_BYTES + 1)]);
  assert.throws(() => parseLogoUpload(big.toString('base64')), /under 256 KB/);
});

test('an empty upload field is simply ignored', () => {
  assert.equal(parseLogoUpload(''), null);
  assert.equal(parseLogoUpload(undefined), null);
});

test('a dropped logo is stored and served from our own origin', async () => {
  const res = await save({ logoData: `data:image/png;base64,${PNG.toString('base64')}` });
  assert.equal(res.status, 302);

  const html = await customerReceipt();
  assert.match(html, /src="\/logo\/s1\?v=/); // our origin, not a third-party URL

  const img = await fetch(`${base}/logo/s1`);
  assert.equal(img.status, 200);
  assert.equal(img.headers.get('content-type'), 'image/png');
  assert.equal(img.headers.get('x-content-type-options'), 'nosniff');
  assert.ok(img.headers.get('etag'));
});

test('an uploaded logo overrides a typed URL', async () => {
  await save({
    logoUrl: 'https://elsewhere.test/logo.png',
    logoData: `data:image/png;base64,${PNG.toString('base64')}`,
  });
  const html = await customerReceipt();
  assert.match(html, /src="\/logo\/s1/);
  assert.ok(!html.includes('elsewhere.test'));
});

test('a logo can be removed', async () => {
  await save({ logoData: `data:image/png;base64,${PNG.toString('base64')}` });
  assert.equal((await fetch(`${base}/logo/s1`)).status, 200);

  await save({ removeLogo: '1' });
  assert.equal((await fetch(`${base}/logo/s1`)).status, 404);
});

test('a matching ETag gets a 304 rather than the bytes again', async () => {
  await save({ logoData: `data:image/png;base64,${PNG.toString('base64')}` });
  const first = await fetch(`${base}/logo/s1`);
  const etag = first.headers.get('etag');
  const second = await fetch(`${base}/logo/s1`, { headers: { 'if-none-match': etag } });
  assert.equal(second.status, 304);
});

test('a bad text field does not leave a half-applied logo', async () => {
  const res = await save({
    accentColour: 'nonsense',
    logoData: `data:image/png;base64,${PNG.toString('base64')}`,
  });
  assert.equal(res.status, 400);
  assert.equal((await fetch(`${base}/logo/s1`)).status, 404);
});

test('one shop cannot fetch a logo for a shop that has none', async () => {
  assert.equal((await fetch(`${base}/logo/s2`)).status, 404);
});

/* ------------------------------------------------- receipt codes --- */

const { generateReceiptCode, findReceiptsByCode, insertReceipt } = await import('../src/db.js');

test('codes avoid characters people misread aloud', () => {
  for (let i = 0; i < 300; i++) {
    const c = generateReceiptCode();
    assert.match(c, /^[23456789ABCDEFGHJKMNPQRSTVWXYZ]{4}-[23456789ABCDEFGHJKMNPQRSTVWXYZ]{4}$/);
    assert.ok(!/[01OILU]/.test(c), `${c} contains an ambiguous character`);
  }
});

test('codes are not obviously repeating', () => {
  const seen = new Set();
  for (let i = 0; i < 500; i++) seen.add(generateReceiptCode());
  assert.ok(seen.size > 495, `only ${seen.size} distinct codes in 500`);
});

test('every new receipt gets a code', async () => {
  const { receipt } = await insertReceipt({
    shopId: 's1', tillId: 'till1', provider: 'generic', providerTxnId: 'code-1',
    amountPence: 500, currency: 'GBP', items: [],
  });
  assert.match(receipt.code, /^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
});

test('the code appears on the customer receipt', async () => {
  const html = await customerReceipt();
  assert.match(html, /Receipt no\./);
});

test('an admin can find a receipt by its code', async () => {
  const { receipt } = await insertReceipt({
    shopId: 's1', tillId: 'till1', provider: 'generic', providerTxnId: 'code-2',
    amountPence: 999, currency: 'GBP', items: [],
  });
  const found = await findReceiptsByCode('s1', receipt.code);
  assert.equal(found.length, 1);
  assert.equal(found[0].id, receipt.id);
});

test('code search is case- and spacing-forgiving', async () => {
  const { receipt } = await insertReceipt({
    shopId: 's1', tillId: 'till1', provider: 'generic', providerTxnId: 'code-3',
    amountPence: 100, currency: 'GBP', items: [],
  });
  assert.equal((await findReceiptsByCode('s1', receipt.code.toLowerCase())).length, 1);
  assert.equal((await findReceiptsByCode('s1', ` ${receipt.code} `)).length, 1);
});

test('code search cannot reach another shop’s receipts', async () => {
  const { receipt } = await insertReceipt({
    shopId: 's1', tillId: 'till1', provider: 'generic', providerTxnId: 'code-4',
    amountPence: 100, currency: 'GBP', items: [],
  });
  assert.deepEqual(await findReceiptsByCode('s2', receipt.code), []);
});

test('an empty search returns nothing rather than everything', async () => {
  assert.deepEqual(await findReceiptsByCode('s1', ''), []);
  assert.deepEqual(await findReceiptsByCode('s1', '   '), []);
});

/* ------------------------------------------- logo upload regressions --- */

const getPage = (path) => fetch(base + path, { headers: { cookie } });

test('after uploading, the editor shows the logo it stored', async () => {
  // It used to render an <img> with no src: the upload had worked, but the
  // drop zone looked empty, so it read as a silent failure.
  await save({ logoData: `data:image/png;base64,${PNG.toString('base64')}` });
  const html = await (await getPage('/admin/s1/branding')).text();
  assert.match(html, /id="logoPreview"[^>]*src="\/logo\/s1\?v=/);
  assert.match(html, /Logo saved/);
});

test('with no logo, the editor shows no broken image', async () => {
  const html = await (await getPage('/admin/s1/branding')).text();
  assert.doesNotMatch(html, /id="logoPreview"[^>]*src=/);
  assert.match(html, /display:none/);
});

test('the preview carries no script, since its iframe is sandboxed', async () => {
  // A sandboxed iframe without allow-scripts blocked it and logged a console
  // error on every render. A preview does not need working buttons.
  const html = await (await getPage('/admin/s1/branding')).text();
  const srcdoc = html.match(/srcdoc="([^"]*)"/)?.[1] ?? '';
  assert.ok(srcdoc.length > 100, 'preview should render');
  assert.ok(!srcdoc.includes('addEventListener'), 'preview must not embed the script');
  assert.match(srcdoc, /disabled/); // buttons shown, but inert
});

test('a real receipt still carries the script', async () => {
  const html = await customerReceipt();
  assert.match(html, /addEventListener/);
  assert.doesNotMatch(html, /id="saveBtn" disabled/);
});

test('an oversized upload answers a browser in HTML, not a JSON blob', async () => {
  // Express rejects the body before any of our code runs; the generic handler
  // used to turn that into {"error":"internal error"}, which reads as a crash.
  const huge = 'x'.repeat(700 * 1024);
  const res = await fetch(`${base}/admin/s1/branding`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/x-www-form-urlencoded', accept: 'text/html' },
    body: new URLSearchParams({ logoData: huge }),
    redirect: 'manual',
  });
  assert.equal(res.status, 413);
  const body = await res.text();
  assert.match(body, /too large/i);
  assert.ok(!body.startsWith('{'), 'a browser should not be shown raw JSON');
});

test('a validation failure says the logo has to be chosen again', async () => {
  const res = await save({
    accentColour: 'not-a-colour',
    logoData: `data:image/png;base64,${PNG.toString('base64')}`,
  });
  assert.equal(res.status, 400);
  assert.match(await res.text(), /choose the file again/i);
});

/* ------------------------------------------------- header lines --- */

const { parseHeaderLines, headerLinesOf, MAX_HEADER_LINES } = await import('../src/branding.js');

test('a shop can have as many header lines as it needs', async () => {
  const body = new URLSearchParams();
  for (const l of ['12 High Street', 'Leeds LS1 1AA', '0113 496 0000', 'Co. No. 12345678']) {
    body.append('headerLines', l);
  }
  const res = await fetch(`${base}/admin/s1/branding`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' },
    body,
    redirect: 'manual',
  });
  assert.equal(res.status, 302);

  const html = await customerReceipt();
  for (const l of ['12 High Street', 'Leeds LS1 1AA', '0113 496 0000', 'Co. No. 12345678']) {
    assert.match(html, new RegExp(l.replace(/\./g, '\\.')));
  }
});

test('blank lines are dropped rather than printed as gaps', () => {
  assert.deepEqual(parseHeaderLines({ headerLines: ['A', '  ', 'B', ''] }), ['A', 'B']);
});

test('too many header lines is refused', () => {
  const many = Array.from({ length: MAX_HEADER_LINES + 1 }, (_, i) => `line ${i}`);
  assert.throws(() => parseHeaderLines({ headerLines: many }), /At most/);
});

test('an over-long header line is refused', () => {
  assert.throws(() => parseHeaderLines({ headerLines: ['x'.repeat(200)] }), /under 80/);
});

test('branding saved before header lines existed still shows its address', () => {
  // Upgrading must not silently wipe a shop's address off its receipts.
  assert.deepEqual(headerLinesOf({ headerLine: '12 High St', phone: '0113 496 0000' }), [
    '12 High St',
    '0113 496 0000',
  ]);
});

test('header lines are escaped on the receipt', async () => {
  await save({ headerLines: '<script>alert(1)</script>' });
  const html = await customerReceipt();
  assert.ok(!html.includes('<script>alert(1)'));
});

/* --------------------------------------- receipt client script --- */

test('the client script reaches the browser with its backslashes intact', async () => {
  // It used to be inlined in a template literal, which ate every backslash:
  // /\s+/ silently became /s+/ and /[\x00-\x1f]/ became /[ -]/, so the filename
  // sanitiser stripped the letter "s" and all the spaces. Nothing threw.
  // It is its own file now, so this asks the server for it as a browser would.
  const html = await customerReceipt();
  const src = html.match(/<script src="(\/receipt-[0-9a-f]+\.js)"/);
  assert.ok(src, 'the receipt should link the script');
  const res = await fetch(`${base}${src[1]}`);
  assert.equal(res.status, 200);
  const js = await res.text();
  assert.match(js, /replace\(\/\\s\+\/g/, 'whitespace regex must survive');
  assert.match(js, /\\x00-\\x1f/, 'control-character range must survive');
  assert.ok(!js.includes('replace(/s+/g'), 'a stripped backslash would match this');

  // Hashed filename, so it is safe to keep for a long time.
  assert.match(res.headers.get('cache-control') || '', /immutable/);
});

test('the receipt names its download after the shop', async () => {
  const html = await customerReceipt();
  const src = html.match(/<script src="(\/receipt-[0-9a-f]+\.js)"/)[1];
  const js = await (await fetch(`${base}${src}`)).text();
  assert.match(js, /parts\.push\('receipt'\)/);
  assert.match(js, /if \(shop\) parts\.push\(shop\)/);
});

test('clicking save no longer leaves a duplicate receipt on the page', async () => {
  const html = await customerReceipt();
  assert.ok(!html.includes('id="saved"'), 'the inline duplicate should be gone');
});

/* ------------------------------------------------------ logo scale --- */

test('the logo scale is clamped rather than rejected', () => {
  // It comes from a slider, so a value outside the range means a stale or
  // hand-edited form, not something worth failing a whole save over.
  assert.equal(cleanLogoScale('10'), 40);
  assert.equal(cleanLogoScale('500'), 200);
  assert.equal(cleanLogoScale('40'), 40);
  assert.equal(cleanLogoScale('200'), 200);
});

test('the default scale is stored as nothing', () => {
  // So a logo nobody has resized keeps the fingerprint it had before this
  // field existed, and does not falsely look like an edited style.
  assert.equal(cleanLogoScale('100'), null);
  assert.equal(cleanLogoScale(''), null);
  assert.equal(cleanLogoScale('nonsense'), null);
});

test('dragging right makes a small logo bigger, not just a large one smaller', () => {
  // max-width alone only shrinks: a logo narrower than the box would ignore
  // the slider entirely when dragged right.
  const at = (logoScale) => receiptPage(
    { id: 'x', code: 'A-B', tillId: 't', currency: 'GBP', amountPence: 100,
      createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 8.64e7).toISOString(),
      items: [{ name: 'Milk', unitPence: 100, qty: 1 }] },
    'Shop', { logoUrl: '/logo/shop', logoScale },
  );
  const widthOf = (html) => Number(/class="logo"[^>]*width:(\d+)px/.exec(html)?.[1]);
  assert.equal(widthOf(at(100)), 170);
  assert.equal(widthOf(at(40)), 68);
  assert.equal(widthOf(at(200)), 340);
  assert.ok(widthOf(at(200)) > widthOf(at(100)), 'bigger must mean bigger');
});

test('the slider is on the design page with its range', async () => {
  const html = await (await getPage('/admin/s1/branding')).text();
  assert.match(html, /id="logoScale"[^>]*min="40"/);
  assert.match(html, /max="200"/);
});
