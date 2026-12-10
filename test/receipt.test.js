import test from 'node:test';
import assert from 'node:assert/strict';
import { receiptPage } from '../src/views.js';

test('a receipt with no expiry says nothing rather than "Invalid Date"', () => {
  // Printing "Available until Invalid Date" at a shopper is worse than
  // omitting the line, whatever put the receipt in that state.
  const html = receiptPage(
    { id: 'x', code: 'AAAA-BBBB', tillId: 't', currency: 'GBP', amountPence: 100,
      createdAt: new Date().toISOString(), items: [{ name: 'Milk', unitPence: 100, qty: 1 }] },
    'Shop', {},
  );
  assert.ok(!/Invalid Date/.test(html));
  assert.match(html, /Bookmark this page/);
  assert.ok(!/Available until/.test(html));
});

test('a receipt with an expiry still shows it', () => {
  const html = receiptPage(
    { id: 'x', code: 'AAAA-BBBB', tillId: 't', currency: 'GBP', amountPence: 100,
      createdAt: new Date().toISOString(), expiresAt: '2027-01-09T00:00:00.000Z',
      items: [{ name: 'Milk', unitPence: 100, qty: 1 }] },
    'Shop', {},
  );
  assert.match(html, /Available until 9 Jan 2027/);
});
