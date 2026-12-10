import test from 'node:test';
import assert from 'node:assert/strict';
import { request as httpRequest } from 'node:http';
import { cleanSubdomain, shopFromHost, hostForShop, InvalidSubdomain } from '../src/hosts.js';

const withRoot = (root, fn) => {
  const prev = process.env.ROOT_DOMAIN;
  process.env.ROOT_DOMAIN = root;
  try { return fn(); } finally {
    if (prev === undefined) delete process.env.ROOT_DOMAIN;
    else process.env.ROOT_DOMAIN = prev;
  }
};

/* ------------------------------------------------------ inert by default --- */

test('with no root domain configured nothing changes', () => {
  // The DNS and the wildcard certificate have to exist first; until then every
  // URL must be built exactly as it was.
  withRoot('', () => {
    assert.equal(hostForShop({ subdomain: 'cornershop' }, 'fallback.example'), 'fallback.example');
    assert.equal(shopFromHost('cornershop.tapreceipt.uk'), null);
  });
});

test('a shop with no subdomain falls back to the service host', () => {
  // A half-finished setup must serve working links, not links to a host that
  // does not resolve.
  withRoot('tapreceipt.uk', () => {
    assert.equal(hostForShop({ subdomain: null }, 'fallback.example'), 'fallback.example');
    assert.equal(hostForShop({ subdomain: 'cornershop' }, 'fallback.example'), 'cornershop.tapreceipt.uk');
  });
});

/* ------------------------------------------------------------ validation --- */

test('a sensible name is accepted and lower-cased', () => {
  assert.equal(cleanSubdomain('Corner-Shop'), 'corner-shop');
  assert.equal(cleanSubdomain('  CornerShop '), 'cornershop');
});

test('names that would break DNS or certificates are refused', () => {
  for (const bad of ['ab', '-lead', 'trail-', 'has space', 'UPPER_SCORE', 'x'.repeat(33)]) {
    assert.throws(() => cleanSubdomain(bad), InvalidSubdomain, bad);
  }
});

test('a double hyphen is refused', () => {
  // That is how punycode encodes an internationalised name; a certificate
  // authority may read xn-- as something it is not.
  assert.throws(() => cleanSubdomain('my--shop'), InvalidSubdomain);
});

test('names that would shadow the service or its mail are refused', () => {
  for (const reserved of ['www', 'api', 'admin', 'mail', 'mx', 'support', 'status']) {
    assert.throws(() => cleanSubdomain(reserved), InvalidSubdomain, reserved);
  }
});

test('an empty value clears the subdomain rather than failing', () => {
  assert.equal(cleanSubdomain(''), null);
  assert.equal(cleanSubdomain(null), null);
});

/* -------------------------------------------------------- host matching --- */

test('only a direct child of the root domain names a shop', () => {
  withRoot('tapreceipt.uk', () => {
    assert.equal(shopFromHost('cornershop.tapreceipt.uk'), 'cornershop');
    assert.equal(shopFromHost('cornershop.tapreceipt.uk:443'), 'cornershop');
    // A deeper host is not a shop; treating it as one would let a wildcard
    // certificate cover names nobody registered.
    assert.equal(shopFromHost('a.b.tapreceipt.uk'), null);
    assert.equal(shopFromHost('tapreceipt.uk'), null);
  });
});

test('a lookalike domain never matches', () => {
  withRoot('tapreceipt.uk', () => {
    assert.equal(shopFromHost('evil.com'), null);
    assert.equal(shopFromHost('cornershop.tapreceipt.uk.evil.com'), null);
    assert.equal(shopFromHost('nottapreceipt.uk'), null);
  });
});

test('a reserved host never resolves to a shop', () => {
  withRoot('tapreceipt.uk', () => {
    assert.equal(shopFromHost('www.tapreceipt.uk'), null);
  });
});

/* -------------------------------------------- one shop's card on another --- */

/** fetch() refuses to set a Host header, so these go out over raw http. */
function getWithHost(port, path, host) {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      { host: '127.0.0.1', port, path, method: 'GET', headers: { Host: host } },
      (res) => { res.resume(); resolve({ status: res.statusCode }); },
    );
    req.on('error', reject);
    req.end();
  });
}

test('a card is refused when the host names a different shop', async () => {
  const prev = process.env.ROOT_DOMAIN;
  process.env.ROOT_DOMAIN = 'tapreceipt.uk';
  process.env.SESSION_SECRET = 'sub-test';
  process.env.TR_NO_SWEEP = '1';
  const { createApp } = await import('../src/app.js');
  const { _setShop, _setSubdomain, resetMemory, insertReceipt, issueCard } = await import('../src/db.js');
  const { hashToken } = await import('../src/auth.js');
  resetMemory();
  _setShop('shop-a', 'Shop A', hashToken('a'));
  _setShop('shop-b', 'Shop B', hashToken('b'));
  _setSubdomain('shop-a', 'shopa');
  _setSubdomain('shop-b', 'shopb');
  const card = (await issueCard('shop-a', 'till-1')).card;
  await insertReceipt({ shopId: 'shop-a', tillId: 'till-1', provider: 'generic',
    providerTxnId: 'x', amountPence: 100, currency: 'GBP', items: [] });

  const server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  const { port } = server.address();

  try {
    // Shop A's card served from Shop B's hostname: the customer would see Shop
    // B's name in the banner and then open Shop A's receipt.
    const wrong = await getWithHost(port, `/r/shop-a/till-1/${card.card_id}`, 'shopb.tapreceipt.uk');
    assert.equal(wrong.status, 404);

    const right = await getWithHost(port, `/r/shop-a/till-1/${card.card_id}`, 'shopa.tapreceipt.uk');
    assert.equal(right.status, 302);
  } finally {
    server.close();
    if (prev === undefined) delete process.env.ROOT_DOMAIN;
    else process.env.ROOT_DOMAIN = prev;
  }
});
