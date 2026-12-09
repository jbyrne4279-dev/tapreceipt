#!/usr/bin/env node
import 'dotenv/config';
import { createClient } from '@supabase/supabase-js';
import { randomBytes, createHash } from 'node:crypto';
import { listProviders, providers } from '../src/providers/index.js';

const { SUPABASE_URL, SUPABASE_SERVICE_KEY, PUBLIC_BASE_URL } = process.env;
const baseUrl = (PUBLIC_BASE_URL ?? 'https://YOUR-DOMAIN').replace(/\/$/, '');

const die = (m) => {
  console.error(m);
  process.exit(1);
};

// Built on first use, so `providers` and the help text work without credentials.
let _sb;
const client = () => {
  if (!_sb) {
    if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
      die('Set SUPABASE_URL and SUPABASE_SERVICE_KEY (in .env or the environment).');
    }
    _sb = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY, { auth: { persistSession: false } });
  }
  return _sb;
};
const sb = new Proxy({}, { get: (_t, prop) => client()[prop].bind(client()) });
const check = ({ error }) => {
  if (error) die(`Supabase error: ${error.message}`);
};

const [cmd, ...args] = process.argv.slice(2);

const commands = {
  async providers() {
    console.log('\nSupported providers:\n');
    for (const p of listProviders()) {
      console.log(`  ${p.id.padEnd(10)} ${p.label}`);
      console.log(`  ${''.padEnd(10)} secret: ${p.secretLabel}`);
      if (p.requiredConfig.length) {
        console.log(`  ${''.padEnd(10)} also needs: ${p.requiredConfig.join(', ')}`);
      }
      console.log();
    }
  },

  async shops() {
    const { data, error } = await sb.from('shops').select('shop_id, name').order('shop_id');
    check({ error });
    if (!data.length) return console.log('No shops yet. Add one with: add-shop <id> "<name>"');
    for (const s of data) console.log(`  ${s.shop_id.padEnd(16)} ${s.name}`);
  },

  async 'add-shop'([shopId, name]) {
    if (!shopId || !name) die('Usage: add-shop <shopId> "<name>"');
    const res = await sb
      .from('shops')
      .insert({ shop_id: shopId, name, webhook_secret: randomBytes(24).toString('hex') });
    check(res);
    console.log(`Added shop "${name}" (${shopId}).`);
    console.log(`Next: enable a provider, e.g.  node scripts/setup.js enable ${shopId} stripe`);
  },

  async enable([shopId, provider, ...rest]) {
    if (!shopId || !provider) die('Usage: enable <shopId> <provider> [key=value ...]');
    const adapter = providers[provider];
    if (!adapter) die(`Unknown provider "${provider}". Run: providers`);

    const config = { ...(adapter.defaultConfig ?? {}) };
    for (const kv of rest) {
      const i = kv.indexOf('=');
      if (i > 0) config[kv.slice(0, i)] = kv.slice(i + 1);
    }

    const webhookUrl = `${baseUrl}/webhook/${provider}/${shopId}`;
    // Square signs the notification URL itself, so default it to the real one.
    if (provider === 'square' && !config.notificationUrl) config.notificationUrl = webhookUrl;

    for (const key of adapter.requiredConfig ?? []) {
      if (!config[key]) die(`${provider} needs ${key}=... on the command line.`);
    }

    // generic is the only provider whose secret we mint; the rest come from the provider.
    let secret = config.secret;
    delete config.secret;
    if (!secret) {
      if (provider === 'generic') secret = randomBytes(24).toString('hex');
      else die(`Pass the provider's own signing secret:  enable ${shopId} ${provider} secret=<value>`);
    }

    const res = await sb
      .from('shop_providers')
      .upsert({ shop_id: shopId, provider, signing_secret: secret, config, enabled: true });
    check(res);

    console.log(`\nEnabled ${adapter.label} for ${shopId}.\n`);
    console.log(`  Webhook URL  ${webhookUrl}`);
    if (provider === 'generic') console.log(`  Shared secret ${secret}`);
    console.log(`\nPaste that URL into the provider's dashboard, then take one test payment and run:`);
    console.log(`  node scripts/setup.js devices ${shopId}\n`);
  },

  async 'dashboard-token'([shopId]) {
    if (!shopId) die('Usage: dashboard-token <shopId>');
    const token = randomBytes(24).toString('base64url');
    const hash = createHash('sha256').update(token, 'utf8').digest('hex');
    check(await sb.from('shops').update({ admin_token_hash: hash }).eq('shop_id', shopId));
    console.log(`\nDashboard for ${shopId}:  ${baseUrl}/admin/${shopId}`);
    console.log(`Access token (shown once):  ${token}\n`);
    console.log('Only the hash is stored, so a lost token has to be reissued, not recovered.\n');
  },

  async devices([shopId]) {
    if (!shopId) die('Usage: devices <shopId>');
    const { data, error } = await sb
      .from('unmapped_devices')
      .select('provider, device_ref, seen_count, last_seen')
      .eq('shop_id', shopId)
      .order('last_seen', { ascending: false });
    check({ error });
    if (!data.length) {
      return console.log('No unmapped devices seen. Take a test payment, then run this again.');
    }
    console.log('\nDevices seen but not yet mapped to a till:\n');
    for (const d of data) {
      console.log(`  ${d.provider.padEnd(8)} ${d.device_ref}   (seen ${d.seen_count}x)`);
      console.log(`           map it:  node scripts/setup.js map ${shopId} ${d.provider} ${d.device_ref} till1\n`);
    }
  },

  async map([shopId, provider, deviceRef, tillId]) {
    if (!shopId || !provider || !deviceRef || !tillId) {
      die('Usage: map <shopId> <provider> <deviceRef> <tillId>');
    }
    check(
      await sb
        .from('till_mappings')
        .upsert({ shop_id: shopId, provider, device_ref: deviceRef, till_id: tillId }),
    );
    check(
      await sb
        .from('unmapped_devices')
        .delete()
        .eq('shop_id', shopId)
        .eq('provider', provider)
        .eq('device_ref', deviceRef),
    );
    console.log(`Mapped ${provider} device ${deviceRef} -> ${tillId}.`);
    console.log(`Encode this on that till's NFC card:\n  ${baseUrl}/r/${shopId}/${tillId}`);
  },

  async cards([shopId]) {
    if (!shopId) die('Usage: cards <shopId>');
    const { data, error } = await sb
      .from('till_mappings')
      .select('till_id')
      .eq('shop_id', shopId);
    check({ error });
    const tills = [...new Set(data.map((r) => r.till_id))].sort();
    if (!tills.length) return console.log('No tills mapped yet. Run: devices ' + shopId);
    console.log('\nURLs to encode on each NFC card:\n');
    for (const t of tills) console.log(`  ${t.padEnd(10)} ${baseUrl}/r/${shopId}/${t}`);
    console.log();
  },
};

const fn = commands[cmd];
if (!fn) {
  console.log(`
TapReceipt setup

  node scripts/setup.js providers
  node scripts/setup.js shops
  node scripts/setup.js add-shop <shopId> "<name>"
  node scripts/setup.js enable   <shopId> <provider> [secret=... key=value ...]
  node scripts/setup.js dashboard-token <shopId>
  node scripts/setup.js devices  <shopId>
  node scripts/setup.js map      <shopId> <provider> <deviceRef> <tillId>
  node scripts/setup.js cards    <shopId>
`);
  process.exit(cmd ? 1 : 0);
}
await fn(args);
