import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cleanTheme, parsePromotions, brandingFingerprint, InvalidBranding,
} from '../src/branding.js';
import { receiptPage } from '../src/views.js';

const receipt = {
  id: 'x', code: '8K4M-PQ2T', tillId: 't', currency: 'GBP', amountPence: 575,
  createdAt: '2026-12-12T12:00:00.000Z', expiresAt: '2027-01-11T12:00:00.000Z',
  items: [{ name: 'Milk', unitPence: 135, qty: 1 }],
};
const render = (branding) => receiptPage(receipt, 'Corner Shop', branding);

/* ------------------------------------------------------------- theme --- */

test('modern is the default and stores as nothing', () => {
  assert.equal(cleanTheme('modern'), null);
  assert.equal(cleanTheme('classic'), 'classic');
  assert.equal(cleanTheme('junk'), null);
});

test('the modern theme overrides the classic rules rather than losing to them', () => {
  // The variant CSS has to come last in the stylesheet. Injected first, the
  // base .paper rule won on specificity order and the receipt stayed
  // monospace while every string assertion still passed.
  const html = render({});
  const style = html.slice(html.indexOf('<style>'), html.indexOf('</style>'));
  assert.ok(style.lastIndexOf('SF Pro Text') > style.lastIndexOf('ui-monospace'),
    'the modern font must be declared after the monospace one');
});

test('the classic theme keeps the till look', () => {
  // Checked against the stylesheet, not the whole page: the canvas script
  // carries both font stacks whatever the theme, and asserting on the page
  // would pass or fail for the wrong reason.
  const html = render({ theme: 'classic' });
  const style = html.slice(html.indexOf('<style>'), html.indexOf('</style>'));
  assert.match(style, /ui-monospace/);
  assert.ok(!/SF Pro Text/.test(style));
});

test('prices line up without monospace', () => {
  // Tabular numerals are what let a proportional font keep a price column
  // readable; without them the modern theme would look ragged.
  const html = render({});
  const style = html.slice(html.indexOf('<style>'), html.indexOf('</style>'));
  assert.match(style, /tabular-nums/);
});

test('an unknown theme renders as modern rather than unstyled', () => {
  const html = render({ theme: 'nonsense' });
  const style = html.slice(html.indexOf('<style>'), html.indexOf('</style>'));
  assert.match(style, /SF Pro Text/);
});

test('the saved image follows the theme of the page', () => {
  // A modern receipt downloading as a monospace one is the same mismatch as
  // custom labels not reaching the image.
  assert.match(render({}), /"theme":"modern"/);
  assert.match(render({ theme: 'classic' }), /"theme":"classic"/);
});

/* -------------------------------------------------------- promotions --- */

test('up to three promotions are shown', () => {
  const html = render({ promotions: [
    { title: 'One', detail: 'a', url: null, image: null },
    { title: 'Two', detail: null, url: null, image: null },
  ] });
  assert.equal((html.match(/class="promoItem"/g) ?? []).length, 2);
});

test('a fourth promotion is dropped, not rendered', () => {
  // A receipt that is mostly advertising stops being a receipt.
  const four = Array.from({ length: 4 }, (_, i) => ({ title: `P${i}`, detail: null, url: null, image: null }));
  assert.equal((render({ promotions: four }).match(/class="promoItem"/g) ?? []).length, 3);
  assert.equal(parsePromotions({ promoItemTitle: ['a', 'b', 'c', 'd'] }).length, 3);
});

test('a blank name drops that row without shifting the others', () => {
  const parsed = parsePromotions({
    promoItemTitle: ['Bakery', '   ', 'Coffee'],
    promoItemDetail: ['fresh', 'ignored', 'hot'],
  });
  assert.deepEqual(parsed.map((p) => p.title), ['Bakery', 'Coffee']);
  assert.deepEqual(parsed.map((p) => p.detail), ['fresh', 'hot']);
});

test('a promotion image does not leak the receipt to its host', () => {
  // The whole claim is that nothing about the shopper is collected; a
  // supplier's image server should not learn which receipt was opened when.
  const html = render({ promotions: [{ title: 'X', detail: null, url: null, image: 'https://img.test/a.png' }] });
  assert.match(html, /referrerpolicy="no-referrer"/);
});

test('a promotion link cannot reach back into the page', () => {
  const html = render({ promotions: [{ title: 'X', detail: null, url: 'https://x.test', image: null }] });
  assert.match(html, /rel="noopener nofollow noreferrer"/);
});

test('a bad promotion link names the row it is in', () => {
  // "Offer link must be http or https" gives no clue which of three to fix.
  assert.throws(
    () => parsePromotions({ promoItemTitle: ['a', 'b'], promoItemUrl: ['', 'javascript:alert(1)'] }),
    (e) => e instanceof InvalidBranding && /Promotion 2/.test(e.message),
  );
});

test('promotion text cannot inject markup', () => {
  const html = render({ promotions: [{ title: '<img src=x onerror=1>', detail: null, url: null, image: null }] });
  assert.ok(!/<img src=x/.test(html));
});

test('promotions count toward the style fingerprint', () => {
  // Otherwise an edited receipt would keep claiming to be the saved style.
  assert.notEqual(
    brandingFingerprint({ promotions: [] }),
    brandingFingerprint({ promotions: [{ title: 'New', detail: null, url: null, image: null }] }),
  );
});

test('no promotions means no promotions block at all', () => {
  assert.ok(!/class="promos"/.test(render({})));
});

/* --------------------------------------------- where an image may live --- */

test('a promotion image may be hosted on this site', async () => {
  // Found the hard way: a relative path threw on save, so opening Receipt
  // design and pressing save would have wiped the demo's artwork.
  const { cleanPromoImage } = await import('../src/branding.js');
  assert.equal(cleanPromoImage('/img/promo-bakery.png'), '/img/promo-bakery.png');
  assert.deepEqual(
    parsePromotions({ promoItemTitle: ['Bakery'], promoItemImage: ['/img/promo-bakery.png'] })[0].image,
    '/img/promo-bakery.png',
  );
});

test('a protocol-relative address is not a local path', async () => {
  // "//evil.test/x.png" looks relative and is not.
  const { cleanPromoImage } = await import('../src/branding.js');
  assert.throws(() => cleanPromoImage('//evil.test/x.png'), InvalidBranding);
});

test('an image path cannot smuggle markup', async () => {
  const { cleanPromoImage } = await import('../src/branding.js');
  for (const bad of ['/img/a b.png', '/img/a"onerror=1.png', "/img/a'x.png", '/img/a<b.png']) {
    assert.throws(() => cleanPromoImage(bad), InvalidBranding, bad);
  }
});

test('an absolute https image is still allowed', async () => {
  const { cleanPromoImage } = await import('../src/branding.js');
  assert.equal(cleanPromoImage('https://supplier.test/a.png'), 'https://supplier.test/a.png');
});

/* ----------------------------------------------------------- barcode --- */

test('the barcode is on by default and can be switched off', () => {
  // A paper till receipt carries one, so ours does too unless a shop says not.
  assert.match(render({}), /class="barcode"/);
  assert.ok(!/class="barcode"/.test(render({ hideBarcode: true })));
});

test('the barcode encodes the receipt code and nothing else', () => {
  // It is for a returns desk to scan instead of typing. It is not an
  // exit-gate code: those come from the retailer's own till software.
  const html = render({ hideBarcode: false });
  assert.match(html, /aria-label="Receipt number 8K4M-PQ2T as a barcode"/);
  assert.match(html, /<div class="barcode"[\s\S]{0,120}<svg/);
});

test('a receipt with no code shows no barcode', () => {
  const html = receiptPage({ ...receipt, code: null }, 'Corner Shop', { hideBarcode: false });
  assert.ok(!/class="barcode"/.test(html));
});

test('the barcode is drawn as SVG so it stays sharp and works offline', () => {
  const html = render({ hideBarcode: false });
  const block = html.slice(html.indexOf('class="barcode"'));
  assert.match(block.slice(0, 400), /<svg/);
  assert.ok(!/<img/.test(block.slice(0, 400)), 'a raster would blur and need a second request');
});

test('a barcode that will not render never breaks the receipt', () => {
  // The receipt matters; the barcode is a convenience.
  const html = receiptPage({ ...receipt, code: '\u0000￿' }, 'Corner Shop', { hideBarcode: false });
  assert.match(html, /BALANCE DUE/);
});
