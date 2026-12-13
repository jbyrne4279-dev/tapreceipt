import test from 'node:test';
import assert from 'node:assert/strict';
import { receiptPage } from '../src/views.js';
import { runSaveScript } from './helpers/canvas-stub.js';

/**
 * The receipt is rendered twice: as HTML for the page, and on a canvas for
 * "Save as image". Two renderers drift, and they did — the saved image went
 * on showing the old layout while the page gained a unit price column, VAT
 * codes, card details, a barcode, a returns policy and promotions.
 *
 * This walks the rendered page and asserts every piece of text it shows is
 * reachable from the payload the canvas is drawn from, so a field added to
 * one and not the other fails here rather than in a customer's photo library.
 */

const receipt = {
  id: 'x', code: 'EWPZ-ZANX', tillId: 'till-3', currency: 'GBP', amountPence: 825,
  createdAt: '2026-12-10T13:58:42.000Z', expiresAt: '2027-01-09T13:58:42.000Z',
  items: [
    { name: 'Hovis Soft White 800g', unitPence: 140, qty: 1, vatCode: 'F' },
    { name: 'Andrex Classic Clean 4 Roll', unitPence: 285, qty: 1, vatCode: 'V' },
    // Quantity two, so the unit price and the line amount differ and a missing
    // price column cannot hide behind an identical number.
    { name: 'Semi Skimmed Milk 2 Pint', unitPence: 200, qty: 2, vatCode: 'F' },
  ],
  payment: {
    brand: 'visa', funding: 'credit', last4: '9106', entry: 'contactless',
    aid: 'A0000000031010', accountType: 'credit', authCode: '678628',
    merchantId: '***30644', terminalId: 'tmr_Z8bR4nW', reference: 'pi_demo_0_13',
    method: 'card',
  },
};

// Everything a shop can switch on at once, so no field escapes the walk.
const branding = {
  accentColour: '#1a6fa8', vatRate: 20, vatNumber: '417 2290 55',
  headerLines: ['Corner Shop Retail Ltd', '12 Kirkgate, Leeds LS1 6BY', '0113 496 0188'],
  footerText: 'Thank you for shopping with us',
  returnsPolicy: 'Returns accepted within 28 days with this receipt.',
  promoText: '10% off your next visit before 31 January',
  promotions: [
    { title: 'Fresh bakery', detail: 'Baked in store every morning', image: '/img/promo-bakery.png' },
  ],
  labelTotal: 'BALANCE DUE',
};

/** Visible text of the receipt itself, minus the controls and the toast. */
function visibleText(html) {
  const body = html
    .replace(/<script[\s\S]*?<\/script>/g, '')
    .replace(/<style[\s\S]*?<\/style>/g, '')
    .replace(/<div class="acts">[\s\S]*?<\/div>/g, '')
    .replace(/<div class="toast"[\s\S]*?<\/div>/g, '')
    .replace(/<svg[\s\S]*?<\/svg>/g, '');
  return body
    .replace(/<[^>]+>/g, '\n')
    .split('\n')
    .map((s) => s.replace(/&amp;/g, '&').replace(/&#39;/g, "'")
      .replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

// Money and dates are formatted from numbers at draw time, so they are not in
// the payload as text and nothing here can look for them literally.
const derived = /^[£$€]|^[\d,.]+%?$|^\d{1,2} \w{3} \d{4}|^[^\w]+$/;

test('the saved image draws every field the receipt shows', async () => {
  const html = receiptPage(receipt, 'Corner Shop', branding);
  const { drawn, images } = await runSaveScript(html);
  const painted = drawn.map((t) => t.replace(/\s+/g, ' ').trim());
  const blob = painted.join(' | ').toLowerCase();

  const missing = visibleText(html).filter((line) => {
    if (derived.test(line)) return false;
    return line.split(/\s+/)
      .filter((w) => w.length > 2 && !derived.test(w))
      .some((w) => !blob.includes(w.toLowerCase()));
  });

  assert.deepEqual(missing, [],
    `on the page but not in the saved image:\n  ${missing.join('\n  ')}`);

  // The barcode and the promotion artwork are pictures, not text.
  assert.equal(images.length, 2, 'barcode and promo image should both be drawn');

  // Checked by hand because the sweep above skips both: a VAT code is a single
  // letter, and money is formatted at draw time so it is excluded as derived.
  assert.ok(painted.includes('F') && painted.includes('V'), 'VAT codes drawn');
  assert.ok(painted.includes('£2.00') && painted.includes('£4.00'),
    'the unit price and the line amount are both drawn');
});

test('switching a field off leaves it out of the saved image too', async () => {
  const off = { ...branding, promoText: null, returnsPolicy: null };
  const { drawn } = await runSaveScript(
    receiptPage({ ...receipt, payment: null }, 'Corner Shop',
      { ...off, hideBarcode: true, hideUnitPrice: true }),
  );
  const blob = drawn.join(' | ');
  assert.ok(!blob.includes('Returns accepted'));
  assert.ok(!blob.includes('10% off'));
  assert.ok(!blob.includes('A0000000031010'));
  assert.ok(!/£1\.40 \| £1\.40/.test(blob), 'no unit price column when it is off');
});

test('the shop logo is scaled as the page scales it', async () => {
  // A shop that drags the logo bigger should not get the stock size back in
  // the image it hands a customer.
  const withLogo = (scale) => receiptPage(receipt, 'Corner Shop',
    { ...branding, logoUrl: '/logo/shop1.png', logoScale: scale });
  const big = await runSaveScript(withLogo(200));
  const small = await runSaveScript(withLogo(60));
  const logoOf = (r) => r.images.find((i) => i.src.includes('/logo/'));
  assert.ok(logoOf(big) && logoOf(small), 'the logo should be drawn at both scales');
  assert.ok(logoOf(big).w > logoOf(small).w,
    `a 200% logo should be drawn wider than a 60% one, got ${logoOf(big).w} vs ${logoOf(small).w}`);
});
