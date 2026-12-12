import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseLayout, cleanAlign, cleanLabel, labelFor, alignFor,
  brandingFingerprint, LABELS, InvalidBranding, cleanPromoSlot,
} from '../src/branding.js';
import { receiptPage } from '../src/views.js';

const receipt = {
  id: 'x', code: 'AB-CD', tillId: 't', currency: 'GBP', amountPence: 452,
  createdAt: '2026-12-10T12:00:00.000Z', expiresAt: '2027-01-09T12:00:00.000Z',
  items: [{ name: 'Milk', unitPence: 135, qty: 1 }],
};
const render = (branding) => receiptPage(receipt, 'Corner Shop', branding);

/* ------------------------------------------------- defaults are null --- */

test('a default alignment or label stores as nothing', () => {
  // So a shop that has never opened these keeps the fingerprint it had before
  // the fields existed, and does not start showing as an edited style.
  assert.equal(cleanAlign('centre', 'alignShopName'), null);
  assert.equal(cleanAlign('left', 'alignShopName'), 'left');
  assert.equal(cleanLabel('BALANCE DUE', 'labelTotal'), null);
  assert.equal(cleanLabel('  TOTAL   TO  PAY ', 'labelTotal'), 'TOTAL TO PAY');
});

test('an untouched layout does not change the fingerprint', () => {
  const before = brandingFingerprint({ accentColour: '#1a6fa8' });
  const after = brandingFingerprint({ accentColour: '#1a6fa8', ...parseLayout({}) });
  assert.equal(before, after);
});

test('a changed label does change the fingerprint', () => {
  // Otherwise an edited receipt would still claim to be the saved style.
  assert.notEqual(
    brandingFingerprint({ labelTotal: null }),
    brandingFingerprint({ labelTotal: 'TOTAL TO PAY' }),
  );
});

test('an over-long label is refused with a readable message', () => {
  assert.throws(
    () => cleanLabel('x'.repeat(LABELS.labelTotal.max + 1), 'labelTotal'),
    (e) => e instanceof InvalidBranding && /Total must be \d+ characters/.test(e.message),
  );
});

/* ------------------------------------------------------- the toggles --- */

test('ticked means shown, and the stored field is the opposite', () => {
  const all = parseLayout({ layoutForm: '1', show_hideItemCount: '1', show_hideCode: '1',
    show_hideKeep: '1', show_hideTime: '1' });
  assert.deepEqual(
    [all.hideItemCount, all.hideCode, all.hideKeep, all.hideTime],
    [null, null, null, null],
  );
});

test('unticking one hides only that one', () => {
  const some = parseLayout({ layoutForm: '1', show_hideItemCount: '1' });
  assert.equal(some.hideItemCount, null);
  assert.equal(some.hideCode, true);
});

test('a post without the layout form leaves every toggle alone', () => {
  // An unticked checkbox sends nothing, so without this marker a post that
  // simply omitted this section would read as "hide everything".
  const partial = parseLayout({ labelTotal: 'TOTAL' });
  assert.equal(partial.hideCode, undefined);
  assert.equal(partial.hideItemCount, undefined);
});

/* ----------------------------------------------------- on the receipt --- */

test('the standard wording is unchanged when nothing is set', () => {
  const html = render({});
  assert.match(html, /class="balance"[^>]*><td colspan="\d+">BALANCE DUE/);
  assert.match(html, /Number of items:/);
  assert.match(html, /Receipt no\./);
});

test('custom wording replaces the standard wording outright', () => {
  const html = render({ labelTotal: 'TOTAL TO PAY', labelCode: 'Ref' });
  assert.match(html, /class="balance"[^>]*><td colspan="\d+">TOTAL TO PAY/);
  // Scoped to the table cell: the save-as-image script carries the default
  // labels too, and is overridden there by the shop's.
  assert.ok(!/<td colspan="\d+">BALANCE DUE/.test(html));
  assert.match(html, /class="code">Ref /);
});

test('the VAT rate is substituted into custom VAT wording', () => {
  const html = render({ vatRate: 20, labelVat: 'VAT ({rate}%) included' });
  assert.match(html, /VAT \(20%\) included/);
});

test('alignment is applied per block', () => {
  const html = render({ alignShopName: 'left', alignFooter: 'right' });
  assert.match(html, /class="shop" style="text-align:left"/);
  assert.match(html, /class="pad mid" style="text-align:right"/);
});

test('a block left at centre emits no inline style', () => {
  // Keeps the markup byte-identical for a shop that has not touched layout.
  const html = render({ alignShopName: 'centre' });
  assert.ok(!/class="shop" style=/.test(html));
});

test('hidden blocks are left off entirely, not just styled away', () => {
  const html = render({ hideItemCount: true, hideCode: true, hideKeep: true });
  assert.ok(!/class="count"/.test(html));
  assert.ok(!/class="code"/.test(html));
  assert.ok(!/Bookmark this page/.test(html));
});

test('hiding the date removes it from the header', () => {
  assert.ok(!/10 Dec 2026/.test(render({ hideTime: true })));
  assert.match(render({}), /10 Dec 2026/);
});

/* ------------------------------------------- the saved image matches --- */

test('custom wording reaches the saved image, not just the page', () => {
  // The image is what the customer keeps; it saying BALANCE DUE while the page
  // says TOTAL TO PAY would be worse than not offering the download.
  const html = render({ labelTotal: 'TOTAL TO PAY', hideItemCount: true });
  assert.match(html, /"total":"TOTAL TO PAY"/);
  assert.match(html, /"itemCount":true/);
});

/* -------------------------------------------------------- escaping --- */

test('a label cannot inject markup', () => {
  const html = render({ labelTotal: '<img src=x onerror=alert(1)>' });
  assert.ok(!/<img src=x/.test(html));
  assert.match(html, /&lt;img src=x/);
});

test('an alignment value cannot be anything but the three allowed', () => {
  assert.equal(cleanAlign('justify', 'alignShopName'), null);
  assert.equal(cleanAlign('right;color:red', 'alignShopName'), null);
});

test('a bad stored alignment cannot reach the style attribute', () => {
  // The value is interpolated into style="text-align:…" unescaped, so it has
  // to be safe by construction, not merely validated on the way in.
  assert.equal(alignFor({ alignShopName: 'nonsense' }, 'alignShopName'), 'center');
  assert.equal(alignFor({ alignShopName: 'red" onload="x' }, 'alignShopName'), 'center');
  const html = render({ alignShopName: 'right" onload="alert(1)' });
  assert.ok(!/text-align:[^"]*onload/.test(html), 'must not break out of the style attribute');
  assert.ok(!/class="shop" style=/.test(html), 'a bad value falls back to the default');
});

/* ---------------------------------------------- where the offer sits --- */

const promoAt = (promoSlot) => {
  const html = render({ promoText: '10% off your next visit', promoSlot });
  const p = html.indexOf('class="promo"');
  if (p < 0) return 'missing';
  const balance = html.indexOf('class="balance"');
  const count = html.indexOf('class="count"');
  const acts = html.indexOf('class="acts"');
  if (p < balance) return 'top';
  if (p < count) return 'afterTotal';
  if (p < acts) return 'bottom';
  return 'off the end';
};

test('the offer sits above the items unless moved', () => {
  assert.equal(promoAt(undefined), 'top');
  assert.equal(promoAt('top'), 'top');
});

test('the offer can be moved under the total or to the very bottom', () => {
  assert.equal(promoAt('afterTotal'), 'afterTotal');
  assert.equal(promoAt('bottom'), 'bottom');
});

test('the offer appears exactly once wherever it is put', () => {
  // The three slots are separate places in the template; a mistake there would
  // print the offer twice rather than fail.
  for (const slot of ['top', 'afterTotal', 'bottom']) {
    const html = render({ promoText: '10% off', promoSlot: slot });
    assert.equal((html.match(/class="promo"/g) ?? []).length, 1, slot);
  }
});

test('an unknown slot falls back rather than dropping the offer', () => {
  // Silently losing a shop's offer is worse than putting it in the usual place.
  assert.equal(promoAt('nonsense'), 'top');
  assert.equal(promoAt(''), 'top');
});

test('no offer text means no offer box in any slot', () => {
  for (const slot of ['top', 'afterTotal', 'bottom']) {
    assert.ok(!/class="promo"/.test(render({ promoSlot: slot })));
  }
});

test('the default slot stores as nothing', () => {
  assert.equal(cleanPromoSlot('top'), null);
  assert.equal(cleanPromoSlot('bottom'), 'bottom');
  assert.equal(cleanPromoSlot('junk'), null);
});
