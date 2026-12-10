import test from 'node:test';
import assert from 'node:assert/strict';
import { brandingFingerprint, activeStyleId } from '../src/branding.js';
import { createApp } from '../src/app.js';
import { _setShop, resetMemory, saveStyle, listStyles } from '../src/db.js';
import { hashToken } from '../src/auth.js';

let server, base, cookie;
test.before(async () => {
  process.env.SESSION_SECRET = 'styles-test';
  process.env.TR_NO_SWEEP = '1';
  resetMemory();
  _setShop('st1', 'Style Shop', hashToken('tok'));
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  const res = await fetch(`${base}/admin/st1/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ token: 'tok' }),
    redirect: 'manual',
  });
  cookie = res.headers.get('set-cookie').split(';')[0];
});
test.after(() => server?.close());

const design = () => fetch(`${base}/admin/st1/branding`, { headers: { cookie } }).then((r) => r.text());
const save = (body) =>
  fetch(`${base}/admin/st1/branding`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie },
    body: new URLSearchParams(body),
    redirect: 'manual',
  });

/* --------------------------------------------------- the comparison --- */

test('a missing field and an empty one are the same design', async () => {
  assert.equal(
    brandingFingerprint({ shopName: 'X', promoUrl: '' }),
    brandingFingerprint({ shopName: 'X' }),
  );
});

test('a changed field makes a different design', async () => {
  assert.notEqual(
    brandingFingerprint({ accentColour: '#fff' }),
    brandingFingerprint({ accentColour: '#000' }),
  );
});

test('header line order counts, because it is printed in that order', async () => {
  assert.notEqual(
    brandingFingerprint({ headerLines: ['a', 'b'] }),
    brandingFingerprint({ headerLines: ['b', 'a'] }),
  );
});

test('no saved style matching the live design means none is active', async () => {
  assert.equal(activeStyleId({ accentColour: '#111' }, [{ id: 'a', branding: { accentColour: '#222' } }]), null);
});

/* -------------------------------------------------------- the page --- */

test('the style in use is marked on the page', async () => {
  await save({ shopName: 'Style Shop', accentColour: '#1a6fa8', returnsPolicy: 'Within 28 days' });
  const branding = { shopName: 'Style Shop', accentColour: '#1a6fa8', returnsPolicy: 'Within 28 days' };
  await saveStyle('st1', 'Everyday', branding);
  const html = await design();
  assert.match(html, /Everyday<\/strong>\s*<span class="badge">In use<\/span>/);
});

test('editing away from a style drops the badge and says so', async () => {
  // A stored "last applied" pointer would still be claiming Everyday here.
  await save({ shopName: 'Style Shop', accentColour: '#b3261e', returnsPolicy: 'Within 28 days' });
  const html = await design();
  assert.ok(!/class="badge">In use/.test(html), 'no style should be marked in use');
  assert.match(html, /does not match any saved\s+style/i);
});

test('applying a style marks it in use again', async () => {
  const everyday = (await listStyles('st1')).find((s) => s.name === 'Everyday');
  await fetch(`${base}/admin/st1/branding/styles/${everyday.id}/apply`, {
    method: 'POST', headers: { cookie }, redirect: 'manual',
  });
  const html = await design();
  assert.match(html, /Everyday<\/strong>\s*<span class="badge">In use<\/span>/);
  assert.ok(!/does not match any saved\s+style/i.test(html));
});

test('only one style is ever marked in use', async () => {
  const branding = { shopName: 'Style Shop', accentColour: '#1a6fa8', returnsPolicy: 'Within 28 days' };
  await saveStyle('st1', 'Identical twin', branding);
  const html = await design();
  assert.equal((html.match(/class="badge">In use/g) ?? []).length, 1);
});

test('the in-use style cannot be applied again', async () => {
  const html = await design();
  assert.match(html, /<button type="submit" class="ghost" disabled>In use<\/button>/);
});
