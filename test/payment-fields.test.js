import test from 'node:test';
import assert from 'node:assert/strict';
import { receiptPage } from '../src/views.js';
import { normalisePayment, normaliseItems } from '../src/providers/shared.js';
import { paymentFromCharge } from '../src/providers/stripe.js';

const payment = {
  brand: 'mastercard', funding: 'debit', last4: '8463', entry: 'contactless',
  aid: 'A0000000041010', application: 'Debit Mastercard', accountType: 'checking',
  authCode: '11 - 669354', merchantId: '***30644', terminalId: '****7729',
  reference: 'TRN 788739', method: 'card',
};
const receipt = {
  id: 'x', code: '8K4M-PQ2T', tillId: '00126', currency: 'GBP', amountPence: 800,
  createdAt: '2026-12-11T14:13:16.000Z', expiresAt: '2027-01-10T14:13:16.000Z',
  items: [{ name: 'M PEPPERONI PIZZA', unitPence: 400, qty: 2, vatCode: 'F' }],
  payment,
};
const render = (branding = {}) => receiptPage(receipt, 'Morrisons', branding);

/* --------------------------------- the fields card networks require --- */

test('the AID, application name and account type are on the receipt', () => {
  // Stripe's own documentation lists these as required by card network rules
  // for in-person payments. Without them a retailer cannot use this as its
  // receipt of record, however good the rest of it looks.
  const html = render();
  assert.match(html, /A0000000041010/);
  assert.match(html, /DEBIT MASTERCARD/);
  assert.match(html, /checking/);
});

test('the masked card and how it was read are shown', () => {
  const html = render();
  assert.match(html, /8463/);
  assert.match(html, /CONTACTLESS/);
});

test('the authorisation code and terminal are shown', () => {
  const html = render();
  assert.match(html, /11 - 669354/);
  assert.match(html, /\*\*\*\*7729/);
});

test('a shop can turn the payment block off', () => {
  assert.ok(!/A0000000041010/.test(render({ hidePayment: true })));
});

test('a receipt with no card details simply omits the block', () => {
  const html = receiptPage({ ...receipt, payment: null }, 'Morrisons', {});
  assert.ok(!/class="pay"/.test(html));
  assert.match(html, /BALANCE DUE/);
});

/* ------------------------------------------- never more than paper --- */

test('only the last four digits are ever stored', () => {
  const p = normalisePayment({ last4: '4111111111118463' });
  assert.equal(p.last4, '8463');
});

test('a malformed card number yields nothing rather than a partial', () => {
  assert.equal(normalisePayment({ last4: '12' }).last4, null);
});

test('nothing that could authorise a payment is carried', () => {
  // The EMV values on a paper slip identify a transaction; they do not enable
  // one. Anything outside the known set is dropped on the floor.
  const p = normalisePayment({
    last4: '8463', cvv: '123', pan: '4111111111111111', token: 'tok_live_x',
  });
  assert.deepEqual(Object.keys(p).sort(), [
    'accountType', 'aid', 'application', 'authCode', 'brand', 'entry',
    'funding', 'last4', 'merchantId', 'method', 'reference', 'terminalId',
  ]);
});

test('an empty payment object is null, not a row of blanks', () => {
  assert.equal(normalisePayment({}), null);
});

/* ------------------------------------------------- read from Stripe --- */

test('Stripe Terminal details map onto the receipt fields', () => {
  const p = paymentFromCharge({
    id: 'ch_1', payment_intent: 'pi_1',
    payment_method_details: { card_present: {
      brand: 'mastercard', funding: 'debit', last4: '8463',
      read_method: 'contactless_emv', reader: 'tmr_7FkJ2Qa',
      receipt: {
        dedicated_file_name: 'A0000000041010',
        application_preferred_name: 'Debit Mastercard',
        account_type: 'checking', authorization_code: '669354',
      },
    } },
  });
  assert.equal(p.aid, 'A0000000041010');
  assert.equal(p.entry, 'contactless');
  assert.equal(p.authCode, '669354');
  assert.equal(p.reference, 'pi_1');
});

test('a payment with no card details gives nothing', () => {
  assert.equal(paymentFromCharge({ id: 'ch_1' }), null);
});

/* ------------------------------------------- unit price and VAT code --- */

test('the unit price column is on by default and can be switched off', () => {
  // Paper prints PRICE beside AMOUNT even where the two match.
  assert.match(render(), /class="r unit"/);
  assert.ok(!/class="r unit"/.test(render({ hideUnitPrice: true })));
});

test('a per-line VAT code is shown when the till sends one', () => {
  // It is how a paper receipt marks what was standard-rated, and what a
  // business customer needs in order to reclaim.
  assert.match(render(), /class="vatCode">F</);
});

test('a VAT code is normalised and optional', () => {
  const items = normaliseItems([
    { name: 'Pizza', unitPence: 400, qty: 1, vatCode: 'f' },
    { name: 'Milk', unitPence: 135, qty: 1 },
  ]);
  assert.equal(items[0].vatCode, 'F');
  assert.ok(!('vatCode' in items[1]));
});

test('the no-items row spans the table whether or not the price column is on', () => {
  const bare = { ...receipt, items: [] };
  assert.match(receiptPage(bare, 'M', {}), /colspan="4"/);
  assert.match(receiptPage(bare, 'M', { hideUnitPrice: true }), /colspan="3"/);
});

test('the VAT code is its own column after the amount', () => {
  // Inline in the amount cell it pushed past the card padding and clipped on
  // a 390px phone; as a column the table reserves the width.
  const html = render();
  assert.match(html, /£8\.00<\/td>\s*<td class="vatCode">F<\/td>/);
  assert.ok(!/PEPPERONI PIZZA<\/td>\s*<td class="vatCode"/.test(html));
});

test('the totals line up under the amount column', () => {
  // The label spans everything left of AMOUNT, so the figure sits beneath it
  // rather than in the unit price column.
  const withUnit = render();
  assert.match(withUnit, /class="balance"><td colspan="3">/);
  assert.match(render({ hideUnitPrice: true }), /class="balance"><td colspan="2">/);
});

test('an item with no VAT code renders no empty marker', () => {
  const plain = { ...receipt, items: [{ name: 'Milk', unitPence: 135, qty: 1 }] };
  // Scoped to the markup: the stylesheet names the class regardless.
  assert.ok(!/<td class="vatCode">/.test(receiptPage(plain, 'M', {})));
});
