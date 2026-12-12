import { createClient } from '@supabase/supabase-js';
import { randomUUID, randomBytes } from 'node:crypto';

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

// Alphabet omits 0/O/1/I/L/U: codes get read aloud and typed into a search box,
// so look-alikes cost more than the extra entropy would gain.
const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ';

export function generateReceiptCode(random = Math.random) {
  let out = '';
  for (let i = 0; i < 8; i++) {
    out += CODE_ALPHABET[Math.floor(random() * CODE_ALPHABET.length)];
    if (i === 3) out += '-';
  }
  return out;
}

const sb =
  process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_KEY
    ? createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY, {
        auth: { persistSession: false },
      })
    : null;

export const usingSupabase = Boolean(sb);

// In-memory store used when Supabase isn't configured (local dev + tests).
const mem = {
  receipts: [],
  providers: new Map(),
  tills: new Map(),
  shops: new Map(),
  unmapped: new Map(),
  blocks: new Map(),
  logos: new Map(),
  tokens: new Map(),
  audit: [],
  recovery: new Map(),
  styles: new Map(),
  cards: new Map(),
  collisions: new Map(),
  groups: new Map(),
};

export function resetMemory() {
  brandingCache.clear();
  logoCache.clear();
  mem.logos = new Map();
  mem.tokens = new Map();
  mem.audit = [];
  mem.recovery = new Map();
  mem.styles = new Map();
  mem.receipts = [];
  mem.providers = new Map();
  mem.tills = new Map();
  mem.shops = new Map();
  mem.unmapped = new Map();
  mem.blocks = new Map();
  mem.cards = new Map();
  mem.collisions = new Map();
  mem.groups = new Map();
}

/** Test/dev helper: create a shop in memory. */
export function _setShop(shopId, name, adminTokenHash = null, claimWindowSeconds = null, extra = {}) {
  mem.shops.set(shopId, {
    shop_id: shopId,
    name,
    admin_token_hash: adminTokenHash,
    claim_window_seconds: claimWindowSeconds,
    ...extra,
  });
  // Mirrors the SQL migration, which carries the existing single token across
  // as the owner's named token.
  if (adminTokenHash) {
    const id = randomUUID();
    mem.tokens.set(id, {
      id, shop_id: shopId, label: 'Owner', token_hash: adminTokenHash,
      created_at: new Date().toISOString(), last_used_at: null, revoked_at: null,
    });
  }
}

/** Test/dev helper: configure a provider for a shop in memory. */
export function _setProvider(shopId, provider, signingSecret, config = {}) {
  mem.providers.set(`${shopId}:${provider}`, { signingSecret, config, enabled: true });
}

/** Test/dev helper: map a provider device ref to a till in memory. */
export function _setTillMapping(shopId, provider, deviceRef, tillId) {
  mem.tills.set(`${shopId}:${provider}:${deviceRef}`, tillId);
}

const toApi = (r) =>
  r && {
    id: r.id,
    shopId: r.shop_id,
    tillId: r.till_id,
    provider: r.provider,
    amountPence: r.amount_pence,
    currency: r.currency,
    items: r.items ?? [],
    code: r.code ?? null,
    createdAt: r.created_at,
    expiresAt: r.expires_at,
    claimedAt: r.claimed_at ?? null,
    deliveredAt: r.delivered_at ?? null,
    payment: r.payment ?? null,
    refundedAt: r.refunded_at ?? null,
    refundedPence: r.refunded_pence ?? null,
  };

/**
 * Returns { signingSecret, config } for a shop+provider, or null if not set up.
 */
export async function getProviderConfig(shopId, provider) {
  if (!sb) {
    const row = mem.providers.get(`${shopId}:${provider}`);
    if (row?.enabled) return { signingSecret: row.signingSecret, config: row.config ?? {} };
    if (shopId === 'demo' && provider === 'generic' && process.env.DEV_WEBHOOK_SECRET) {
      return { signingSecret: process.env.DEV_WEBHOOK_SECRET, config: {} };
    }
    return null;
  }
  const { data, error } = await sb
    .from('shop_providers')
    .select('signing_secret, config, enabled')
    .eq('shop_id', shopId)
    .eq('provider', provider)
    .maybeSingle();
  if (error) throw error;
  if (!data || !data.enabled) return null;
  return { signingSecret: data.signing_secret, config: data.config ?? {} };
}

/** Maps a provider's device/terminal id to a TapReceipt till id. */
export async function resolveTillId(shopId, provider, deviceRef) {
  if (!deviceRef) return null;
  if (!sb) return mem.tills.get(`${shopId}:${provider}:${deviceRef}`) ?? null;
  const { data, error } = await sb
    .from('till_mappings')
    .select('till_id')
    .eq('shop_id', shopId)
    .eq('provider', provider)
    .eq('device_ref', deviceRef)
    .maybeSingle();
  if (error) throw error;
  return data?.till_id ?? null;
}

/** Remembers a device id we couldn't map, so setup can offer it as a choice. */
export async function noteUnmappedDevice(shopId, provider, deviceRef) {
  if (!deviceRef) return;
  if (!sb) {
    const key = `${shopId}:${provider}:${deviceRef}`;
    const row = mem.unmapped.get(key);
    mem.unmapped.set(key, {
      shop_id: shopId,
      provider,
      device_ref: deviceRef,
      seen_count: (row?.seen_count ?? 0) + 1,
      last_seen: new Date().toISOString(),
    });
    return;
  }
  const { error } = await sb.rpc('note_unmapped_device', {
    p_shop: shopId,
    p_provider: provider,
    p_ref: deviceRef,
  });
  if (error) console.error('noteUnmappedDevice failed', error);
}

/**
 * Records a refund against the original payment. Refund amounts accumulate, so a
 * second partial refund adds to the first. Returns true if a receipt was found.
 */
export async function markRefunded(provider, providerTxnId, refundPence) {
  if (!sb) {
    const row = mem.receipts.find(
      (r) => r.provider === provider && r.provider_txn_id === providerTxnId,
    );
    if (!row) return false;
    row.refunded_pence = Math.min(row.amount_pence, (row.refunded_pence ?? 0) + refundPence);
    row.refunded_at = new Date().toISOString();
    return true;
  }
  const { data, error } = await sb
    .from('receipts')
    .select('id, amount_pence, refunded_pence')
    .eq('provider', provider)
    .eq('provider_txn_id', providerTxnId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return false;

  const total = Math.min(data.amount_pence, (data.refunded_pence ?? 0) + refundPence);
  const up = await sb
    .from('receipts')
    .update({ refunded_pence: total, refunded_at: new Date().toISOString() })
    .eq('id', data.id);
  if (up.error) throw up.error;
  return true;
}

/** How long after a payment a tap can still claim it, per shop. */
export async function getClaimWindowSeconds(shopId) {
  const fallback = Number(process.env.CLAIM_WINDOW_SECONDS ?? 25);
  if (!sb) {
    const s = mem.shops.get(shopId);
    return s?.claim_window_seconds ?? fallback;
  }
  const { data, error } = await sb
    .from('shops')
    .select('claim_window_seconds')
    .eq('shop_id', shopId)
    .maybeSingle();
  if (error) throw error;
  return data?.claim_window_seconds ?? fallback;
}

/** Written only when the guard blocks someone, so this stays small. */
export async function noteClaimBlock(shopId, tillId) {
  if (!sb) {
    const key = `${shopId}:${tillId}`;
    const row = mem.blocks.get(key) ?? { shop_id: shopId, till_id: tillId, blocked_count: 0 };
    row.blocked_count += 1;
    row.last_at = new Date().toISOString();
    mem.blocks.set(key, row);
    return;
  }
  const { error } = await sb.rpc('note_claim_block', { p_shop: shopId, p_till: tillId });
  if (error) console.error('noteClaimBlock failed', error);
}

export async function listClaimBlocks(shopId) {
  if (!sb) return [...mem.blocks.values()].filter((b) => b.shop_id === shopId);
  const { data, error } = await sb
    .from('claim_blocks')
    .select('till_id, blocked_count, last_at, day')
    .eq('shop_id', shopId)
    .order('last_at', { ascending: false })
    .limit(10);
  if (error) throw error;
  return data;
}

/* ------------------------------------------------------------ dashboard --- */

export async function listRecentReceipts(shopId, limit = 25) {
  if (!sb) {
    return mem.receipts
      .filter((r) => r.shop_id === shopId)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, limit)
      .map(toApi);
  }
  const { data, error } = await sb
    .from('receipts')
    .select('*')
    .eq('shop_id', shopId)
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) throw error;
  return data.map(toApi);
}

/** Creates a shop. Returns null if the id is taken. */
export async function createShop({ shopId, name, email, adminTokenHash, webhookSecret }) {
  if (!sb) {
    if (mem.shops.has(shopId)) return null;
    mem.shops.set(shopId, { shop_id: shopId, name, admin_token_hash: adminTokenHash });
    return { shopId, name };
  }
  const { data, error } = await sb
    .from('shops')
    .insert({
      shop_id: shopId,
      name,
      email: email ?? null,
      webhook_secret: webhookSecret,
      admin_token_hash: adminTokenHash,
      created_via: 'signup',
    })
    .select('shop_id, name')
    .single();
  if (error?.code === '23505') return null; // id already taken
  if (error) throw error;
  return { shopId: data.shop_id, name: data.name };
}

export async function shopIdExists(shopId) {
  if (!sb) return mem.shops.has(shopId);
  const { data, error } = await sb
    .from('shops')
    .select('shop_id')
    .eq('shop_id', shopId)
    .maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

export async function getShop(shopId) {
  if (!sb) {
    const s = mem.shops.get(shopId);
    return s
      ? { shopId: s.shop_id, name: s.name, adminTokenHash: s.admin_token_hash,
          demoMode: Boolean(s.demo_mode), subdomain: s.subdomain ?? null }
      : null;
  }
  const { data, error } = await sb
    .from('shops')
    .select('shop_id, name, admin_token_hash, demo_mode, subdomain')
    .eq('shop_id', shopId)
    .maybeSingle();
  if (error) throw error;
  return data
    ? { shopId: data.shop_id, name: data.name, adminTokenHash: data.admin_token_hash,
        demoMode: Boolean(data.demo_mode), subdomain: data.subdomain ?? null }
    : null;
}

// Receipt pages are read far more often than shop names change.
const nameCache = new Map();

export async function getShopName(shopId) {
  const hit = nameCache.get(shopId);
  if (hit && Date.now() - hit.at < 5 * 60 * 1000) return hit.name;
  const shop = await getShop(shopId).catch(() => null);
  const name = shop?.name ?? null;
  nameCache.set(shopId, { name, at: Date.now() });
  return name;
}

export async function listTills(shopId) {
  if (!sb) {
    return [...new Set([...mem.tills.entries()]
      .filter(([k]) => k.startsWith(`${shopId}:`))
      .map(([, v]) => v))].sort();
  }
  const { data, error } = await sb.from('till_mappings').select('till_id').eq('shop_id', shopId);
  if (error) throw error;
  return [...new Set(data.map((r) => r.till_id))].sort();
}

export async function listUnmappedDevices(shopId) {
  if (!sb) {
    return [...mem.unmapped.values()].filter((d) => d.shop_id === shopId);
  }
  const { data, error } = await sb
    .from('unmapped_devices')
    .select('provider, device_ref, seen_count, last_seen')
    .eq('shop_id', shopId)
    .order('last_seen', { ascending: false });
  if (error) throw error;
  return data;
}

export async function listShopProviders(shopId) {
  if (!sb) {
    return [...mem.providers.entries()]
      .filter(([k]) => k.startsWith(`${shopId}:`))
      .map(([k, v]) => ({ provider: k.split(':')[1], enabled: v.enabled }));
  }
  const { data, error } = await sb
    .from('shop_providers')
    .select('provider, enabled')
    .eq('shop_id', shopId)
    .order('provider');
  if (error) throw error;
  return data;
}

/** Receipt counts for the dashboard. */
export async function getShopStats(shopId) {
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  if (!sb) {
    const rows = mem.receipts.filter((r) => r.shop_id === shopId && r.created_at >= since);
    return {
      count: rows.length,
      claimed: rows.filter((r) => r.claimed_at).length,
      totalPence: rows.reduce((a, r) => a + r.amount_pence, 0),
    };
  }
  const { data, error } = await sb
    .from('receipts')
    .select('amount_pence, claimed_at')
    .eq('shop_id', shopId)
    .gte('created_at', since);
  if (error) throw error;
  return {
    count: data.length,
    claimed: data.filter((r) => r.claimed_at).length,
    totalPence: data.reduce((a, r) => a + r.amount_pence, 0),
  };
}

export async function addTillMapping(shopId, provider, deviceRef, tillId) {
  if (!sb) {
    mem.tills.set(`${shopId}:${provider}:${deviceRef}`, tillId);
    mem.unmapped.delete(`${shopId}:${provider}:${deviceRef}`);
    return;
  }
  const up = await sb
    .from('till_mappings')
    .upsert({ shop_id: shopId, provider, device_ref: deviceRef, till_id: tillId });
  if (up.error) throw up.error;
  const del = await sb
    .from('unmapped_devices')
    .delete()
    .eq('shop_id', shopId)
    .eq('provider', provider)
    .eq('device_ref', deviceRef);
  if (del.error) throw del.error;
}

/** Inserts a receipt. Idempotent on (provider, provider_txn_id). */
export async function insertReceipt(r) {
  if (!sb) {
    const dup = mem.receipts.find(
      (x) => x.provider === r.provider && x.provider_txn_id === r.providerTxnId,
    );
    if (dup) return { receipt: toApi(dup), duplicate: true };
    const now = Date.now();
    const row = {
      id: randomUUID(),
      shop_id: r.shopId,
      till_id: r.tillId,
      provider: r.provider,
      provider_txn_id: r.providerTxnId,
      device_ref: r.deviceRef ?? null,
      payment: r.payment ?? null,
      amount_pence: r.amountPence,
      currency: r.currency,
      items: r.items,
      created_at: new Date(now).toISOString(),
      code: generateReceiptCode(),
      claimed_at: null,
      refunded_at: null,
      refunded_pence: null,
      expires_at: new Date(now + THIRTY_DAYS_MS).toISOString(),
    };
    mem.receipts.push(row);
    return { receipt: toApi(row), duplicate: false };
  }

  const row = {
    shop_id: r.shopId,
    till_id: r.tillId,
    provider: r.provider,
    provider_txn_id: r.providerTxnId,
    amount_pence: r.amountPence,
    currency: r.currency,
    items: r.items,
  };

  // Two unique constraints can raise 23505 here: the (provider, provider_txn_id)
  // dedupe we want, and the receipt code, which the database generates. Treating
  // a code collision as a duplicate payment would silently drop a real receipt,
  // so check which one it actually was rather than guessing from the error.
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data, error } = await sb.from('receipts').insert(row).select().single();
    if (!error) return { receipt: toApi(data), duplicate: false };
    if (error.code !== '23505') throw error;

    const { data: existing, error: lookupError } = await sb
      .from('receipts')
      .select('id')
      .eq('provider', r.provider)
      .eq('provider_txn_id', r.providerTxnId)
      .maybeSingle();
    if (lookupError) throw lookupError;
    if (existing) return { receipt: null, duplicate: true };
    // No such transaction, so it was a code collision: let the default try again.
  }
  throw new Error('could not allocate a unique receipt code');
}

/** Hands the newest unclaimed receipt at a till to one tapper, or null. */
/**
 * How long a claim may go undelivered before the receipt is released.
 *
 * Longer than any page load that is going to succeed, so a receipt is never
 * taken back from the phone already showing it.
 */
export const UNDELIVERED_GRACE_MS = 45_000;

export async function claimLatestForTill(shopId, tillId, windowSeconds) {
  if (!sb) {
    const cutoff = Date.now() - windowSeconds * 1000;
    // A claim with no delivery after 45 seconds is treated as failed: the
    // redirect evidently never reached the phone, so the receipt goes back.
    const stale = Date.now() - UNDELIVERED_GRACE_MS;
    const row = mem.receipts
      .filter(
        (x) =>
          x.shop_id === shopId &&
          x.till_id === tillId &&
          (!x.claimed_at
            || (!x.delivered_at && new Date(x.claimed_at).getTime() < stale)) &&
          new Date(x.created_at).getTime() > cutoff,
      )
      .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
    if (!row) return null;
    row.claimed_at = new Date().toISOString();
    return toApi(row);
  }
  const { data, error } = await sb.rpc('claim_latest_receipt', {
    p_shop: shopId,
    p_till: tillId,
    p_window_seconds: windowSeconds,
  });
  if (error) throw error;
  return data?.id ? toApi(data) : null;
}

/** Returns { receipt, expired } — receipt is null if unknown. */
export async function getReceipt(id) {
  let row;
  if (!sb) {
    row = mem.receipts.find((x) => x.id === id);
  } else {
    const { data, error } = await sb.from('receipts').select('*').eq('id', id).maybeSingle();
    if (error) throw error;
    row = data;
  }
  if (!row) return { receipt: null, expired: false };
  const expired = new Date(row.expires_at).getTime() < Date.now();
  return { receipt: toApi(row), expired };
}

/** Test helper for in-memory mode. */
export function _expireInMemory(id) {
  const row = mem.receipts.find((x) => x.id === id);
  if (row) row.expires_at = new Date(Date.now() - 1000).toISOString();
}

/* --------------------------------------------- connections management --- */

/** Full till mappings, including each provider's own device reference. */
export async function listTillMappings(shopId) {
  if (!sb) {
    return [...mem.tills.entries()]
      .filter(([k]) => k.startsWith(`${shopId}:`))
      .map(([k, tillId]) => {
        const [, provider, ...rest] = k.split(':');
        return { provider, device_ref: rest.join(':'), till_id: tillId };
      })
      .sort((a, b) => a.till_id.localeCompare(b.till_id));
  }
  const { data, error } = await sb
    .from('till_mappings')
    .select('provider, device_ref, till_id')
    .eq('shop_id', shopId)
    .order('till_id');
  if (error) throw error;
  return data;
}

export async function removeTillMapping(shopId, provider, deviceRef) {
  if (!sb) {
    mem.tills.delete(`${shopId}:${provider}:${deviceRef}`);
    return;
  }
  const { error } = await sb
    .from('till_mappings')
    .delete()
    .eq('shop_id', shopId)
    .eq('provider', provider)
    .eq('device_ref', deviceRef);
  if (error) throw error;
}

export async function upsertShopProvider(shopId, provider, signingSecret, config = {}) {
  if (!sb) {
    mem.providers.set(`${shopId}:${provider}`, { signingSecret, config, enabled: true });
    return;
  }
  const { error } = await sb
    .from('shop_providers')
    .upsert({ shop_id: shopId, provider, signing_secret: signingSecret, config, enabled: true });
  if (error) throw error;
}

export async function setProviderEnabled(shopId, provider, enabled) {
  if (!sb) {
    const row = mem.providers.get(`${shopId}:${provider}`);
    if (row) row.enabled = enabled;
    return;
  }
  const { error } = await sb
    .from('shop_providers')
    .update({ enabled })
    .eq('shop_id', shopId)
    .eq('provider', provider);
  if (error) throw error;
}

export async function removeShopProvider(shopId, provider) {
  if (!sb) {
    mem.providers.delete(`${shopId}:${provider}`);
    return;
  }
  const { error } = await sb
    .from('shop_providers')
    .delete()
    .eq('shop_id', shopId)
    .eq('provider', provider);
  if (error) throw error;
}

export async function setClaimWindowSeconds(shopId, seconds) {
  if (!sb) {
    const s = mem.shops.get(shopId);
    if (s) s.claim_window_seconds = seconds;
    return;
  }
  const { error } = await sb
    .from('shops')
    .update({ claim_window_seconds: seconds })
    .eq('shop_id', shopId);
  if (error) throw error;
}

/** Receipt branding, stored per shop as JSON. */
export async function getBranding(shopId) {
  if (!sb) return mem.shops.get(shopId)?.branding ?? {};
  const { data, error } = await sb
    .from('shops')
    .select('branding')
    .eq('shop_id', shopId)
    .maybeSingle();
  if (error) throw error;
  return data?.branding ?? {};
}

export async function setBranding(shopId, branding) {
  if (!sb) {
    const s = mem.shops.get(shopId);
    if (s) s.branding = branding;
    brandingCache.delete(shopId);
    return;
  }
  const { error } = await sb.from('shops').update({ branding }).eq('shop_id', shopId);
  if (error) throw error;
  brandingCache.delete(shopId);
}

// Receipt pages are read far more often than branding changes.
const brandingCache = new Map();

export async function getBrandingCached(shopId) {
  const hit = brandingCache.get(shopId);
  if (hit && Date.now() - hit.at < 5 * 60 * 1000) return hit.branding;
  const branding = await getBranding(shopId).catch(() => ({}));
  brandingCache.set(shopId, { branding, at: Date.now() });
  return branding;
}

/* ------------------------------------------------------------- logos --- */

export async function setLogo(shopId, { contentType, base64, etag }) {
  if (!sb) {
    mem.logos.set(shopId, { content_type: contentType, logo_base64: base64, etag });
    logoCache.delete(shopId);
    return;
  }
  const { error } = await sb
    .from('shop_logos')
    .upsert({ shop_id: shopId, content_type: contentType, logo_base64: base64, etag });
  if (error) throw error;
  logoCache.delete(shopId);
}

export async function deleteLogo(shopId) {
  if (!sb) {
    mem.logos.delete(shopId);
    logoCache.delete(shopId);
    return;
  }
  const { error } = await sb.from('shop_logos').delete().eq('shop_id', shopId);
  if (error) throw error;
  logoCache.delete(shopId);
}

const logoCache = new Map();

/** Returns { contentType, buffer, etag } or null. Cached: receipts are read often. */
export async function getLogo(shopId) {
  const hit = logoCache.get(shopId);
  if (hit && Date.now() - hit.at < 5 * 60 * 1000) return hit.logo;

  let row;
  if (!sb) {
    row = mem.logos.get(shopId);
  } else {
    const { data, error } = await sb
      .from('shop_logos')
      .select('content_type, logo_base64, etag')
      .eq('shop_id', shopId)
      .maybeSingle();
    if (error) throw error;
    row = data;
  }
  const logo = row
    ? {
        contentType: row.content_type,
        buffer: Buffer.from(row.logo_base64, 'base64'),
        etag: row.etag,
      }
    : null;
  logoCache.set(shopId, { logo, at: Date.now() });
  return logo;
}

/** Finds receipts by reference code within one shop. Prefix match, case-insensitive. */
export async function findReceiptsByCode(shopId, query) {
  const q = String(query ?? '').trim().toUpperCase().replace(/\s+/g, '');
  if (!q) return [];
  if (!sb) {
    return mem.receipts
      .filter((r) => r.shop_id === shopId && (r.code ?? '').replace('-', '').startsWith(q.replace('-', '')))
      .map(toApi);
  }
  const { data, error } = await sb
    .from('receipts')
    .select('*')
    .eq('shop_id', shopId)
    .ilike('code', `${q}%`)
    .limit(50);
  if (error) throw error;
  return data.map(toApi);
}

/* ------------------------------------------------- data protection --- */

/**
 * Hard-deletes receipts past their expiry.
 *
 * Expiry previously only hid a receipt; the row stayed forever. A receipt is a
 * purchase record tied to a time and place, so "we keep it 30 days" has to mean
 * the data is gone, not merely unreachable.
 */
export async function purgeExpiredReceipts(now = new Date()) {
  if (!sb) {
    const before = mem.receipts.length;
    mem.receipts = mem.receipts.filter((r) => new Date(r.expires_at) >= now);
    return before - mem.receipts.length;
  }
  const { data, error } = await sb
    .from('receipts')
    .delete()
    .lt('expires_at', now.toISOString())
    .select('id');
  if (error) throw error;
  return data.length;
}

/** Erases a shop and everything belonging to it. Returns receipts removed. */
export async function eraseShop(shopId) {
  if (!sb) {
    const n = mem.receipts.filter((r) => r.shop_id === shopId).length;
    mem.receipts = mem.receipts.filter((r) => r.shop_id !== shopId);
    mem.shops.delete(shopId);
    for (const map of [mem.providers, mem.tills, mem.unmapped, mem.blocks, mem.logos]) {
      for (const k of [...map.keys()]) if (k.startsWith(`${shopId}:`) || k === shopId) map.delete(k);
    }
    brandingCache.delete(shopId);
    logoCache.delete(shopId);
    return n;
  }
  const { data, error } = await sb.from('receipts').delete().eq('shop_id', shopId).select('id');
  if (error) throw error;
  // The rest cascade from shops; logos, providers, mappings and blocks all
  // reference it with on delete cascade.
  const { error: shopError } = await sb.from('shops').delete().eq('shop_id', shopId);
  if (shopError) throw shopError;
  brandingCache.delete(shopId);
  logoCache.delete(shopId);
  return data.length;
}

/** Hours since the last receipt, or null if there has never been one. */
export async function hoursSinceLastReceipt(shopId) {
  let latest;
  if (!sb) {
    latest = mem.receipts
      .filter((r) => r.shop_id === shopId)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))[0]?.created_at;
  } else {
    const { data, error } = await sb
      .from('receipts')
      .select('created_at')
      .eq('shop_id', shopId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    latest = data?.created_at;
  }
  if (!latest) return null;
  return (Date.now() - new Date(latest).getTime()) / 3600000;
}

/** Test helper: backdate a receipt in memory. */
export function _setCreatedAt(id, iso) {
  const row = mem.receipts.find((x) => x.id === id);
  if (row) row.created_at = iso;
}

/* --------------------------------------------------- access tokens --- */

/** Finds a live token by its hash, across all shops. Returns null if revoked. */
export async function findToken(shopId, tokenHash) {
  if (!sb) {
    const t = [...mem.tokens.values()].find(
      (x) => x.shop_id === shopId && x.token_hash === tokenHash && !x.revoked_at,
    );
    return t ? { id: t.id, label: t.label, role: t.role ?? 'owner' } : null;
  }
  const { data, error } = await sb
    .from('shop_tokens')
    .select('id, label, role, revoked_at')
    .eq('shop_id', shopId)
    .eq('token_hash', tokenHash)
    .is('revoked_at', null)
    .maybeSingle();
  if (error) throw error;
  return data ? { id: data.id, label: data.label, role: data.role ?? 'owner' } : null;
}

export async function touchToken(id) {
  if (!sb) {
    const t = mem.tokens.get(id);
    if (t) t.last_used_at = new Date().toISOString();
    return;
  }
  await sb.from('shop_tokens').update({ last_used_at: new Date().toISOString() }).eq('id', id);
}

export async function createToken(shopId, label, tokenHash, role = 'owner') {
  const id = randomUUID();
  const safeRole = role === 'staff' ? 'staff' : 'owner';
  if (!sb) {
    mem.tokens.set(id, {
      id, shop_id: shopId, label, token_hash: tokenHash, role: safeRole,
      created_at: new Date().toISOString(), last_used_at: null, revoked_at: null,
    });
    return { id, label };
  }
  const { data, error } = await sb
    .from('shop_tokens')
    .insert({ shop_id: shopId, label, token_hash: tokenHash, role: safeRole })
    .select('id, label, role')
    .single();
  if (error) throw error;
  return data;
}

export async function listTokens(shopId) {
  if (!sb) {
    return [...mem.tokens.values()]
      .filter((t) => t.shop_id === shopId && !t.revoked_at)
      .map((t) => ({ id: t.id, label: t.label, role: t.role ?? 'owner',
                     created_at: t.created_at, last_used_at: t.last_used_at }));
  }
  const { data, error } = await sb
    .from('shop_tokens')
    .select('id, label, role, created_at, last_used_at')
    .eq('shop_id', shopId)
    .is('revoked_at', null)
    .order('created_at');
  if (error) throw error;
  return data;
}

/** Revokes a token. Refuses to remove the last one, which would lock the shop out. */
export async function revokeToken(shopId, id) {
  // Counting all tokens would let the last owner be revoked as long as a staff
  // token existed — locking the shop out of its own settings for good, since
  // staff cannot issue tokens.
  const live = await listTokens(shopId);
  const target = live.find((t) => t.id === id);
  const owners = live.filter((t) => (t.role ?? 'owner') === 'owner');
  if (target && (target.role ?? 'owner') === 'owner' && owners.length <= 1) {
    return { ok: false, reason: 'last_token' };
  }
  if (!live.some((t) => t.id === id)) return { ok: false, reason: 'not_found' };

  if (!sb) {
    const t = mem.tokens.get(id);
    if (t) t.revoked_at = new Date().toISOString();
    return { ok: true };
  }
  const { error } = await sb
    .from('shop_tokens')
    .update({ revoked_at: new Date().toISOString() })
    .eq('shop_id', shopId)
    .eq('id', id);
  if (error) throw error;
  return { ok: true };
}

/* ------------------------------------------------------- audit log --- */

export async function audit(shopId, actor, action, detail = {}) {
  if (!sb) {
    mem.audit.push({ shop_id: shopId, actor, action, detail, at: new Date().toISOString() });
    return;
  }
  const { error } = await sb.from('audit_log').insert({ shop_id: shopId, actor, action, detail });
  if (error) console.error('audit failed', error); // never block the action itself
}

export async function listAudit(shopId, limit = 100) {
  if (!sb) {
    return mem.audit.filter((a) => a.shop_id === shopId).slice(-limit).reverse();
  }
  const { data, error } = await sb
    .from('audit_log')
    .select('actor, action, detail, at')
    .eq('shop_id', shopId)
    .order('at', { ascending: false })
    .limit(limit);
  if (error) throw error;
  return data;
}

/* -------------------------------------------------------- recovery --- */

export async function createRecovery(shopId, tokenHash, expiresAt) {
  if (!sb) {
    mem.recovery.set(tokenHash, { shop_id: shopId, expires_at: expiresAt, used_at: null });
    return;
  }
  const { error } = await sb
    .from('recovery_tokens')
    .insert({ shop_id: shopId, token_hash: tokenHash, expires_at: expiresAt });
  if (error) throw error;
}

/** Consumes a recovery token. Single use: a second attempt fails. */
export async function useRecovery(tokenHash) {
  if (!sb) {
    const row = mem.recovery.get(tokenHash);
    if (!row || row.used_at || new Date(row.expires_at) < new Date()) return null;
    row.used_at = new Date().toISOString();
    return { shopId: row.shop_id };
  }
  const { data, error } = await sb
    .from('recovery_tokens')
    .select('shop_id, expires_at, used_at')
    .eq('token_hash', tokenHash)
    .maybeSingle();
  if (error) throw error;
  if (!data || data.used_at || new Date(data.expires_at) < new Date()) return null;

  const { error: upError } = await sb
    .from('recovery_tokens')
    .update({ used_at: new Date().toISOString() })
    .eq('token_hash', tokenHash)
    .is('used_at', null);
  if (upError) throw upError;
  return { shopId: data.shop_id };
}

export async function findShopByEmail(email) {
  if (!sb) {
    return [...mem.shops.values()].find((s) => s.email && s.email.toLowerCase() === email)?.shop_id ?? null;
  }
  const { data, error } = await sb
    .from('shops')
    .select('shop_id')
    .ilike('email', email)
    .maybeSingle();
  if (error) throw error;
  return data?.shop_id ?? null;
}

/* --------------------------------------------------- subscription --- */

export async function getSubscription(shopId) {
  if (!sb) {
    const s = mem.shops.get(shopId);
    return s
      ? {
          plan: s.plan ?? 'starter',
          status: s.subscription_status ?? 'trialing',
          trialEndsAt: s.trial_ends_at ?? new Date(Date.now() + 30 * 864e5).toISOString(),
        }
      : null;
  }
  const { data, error } = await sb
    .from('shops')
    .select('plan, subscription_status, trial_ends_at')
    .eq('shop_id', shopId)
    .maybeSingle();
  if (error) throw error;
  return data
    ? { plan: data.plan, status: data.subscription_status, trialEndsAt: data.trial_ends_at }
    : null;
}

/* --------------------------------------------------- receipt styles --- */

export async function listStyles(shopId) {
  if (!sb) {
    return [...mem.styles.values()]
      .filter((s) => s.shop_id === shopId)
      .sort((a, b) => a.created_at.localeCompare(b.created_at))
      .map((s) => ({ id: s.id, name: s.name, branding: s.branding }));
  }
  const { data, error } = await sb
    .from('receipt_styles')
    .select('id, name, branding')
    .eq('shop_id', shopId)
    .order('created_at');
  if (error) throw error;
  return data;
}

export async function getStyle(shopId, id) {
  if (!sb) {
    const s = mem.styles.get(id);
    return s && s.shop_id === shopId ? { id: s.id, name: s.name, branding: s.branding } : null;
  }
  const { data, error } = await sb
    .from('receipt_styles')
    .select('id, name, branding')
    .eq('shop_id', shopId)
    .eq('id', id)
    .maybeSingle();
  if (error) throw error;
  return data;
}

/** Creates or replaces a named style. Saving the same name again overwrites it. */
export async function saveStyle(shopId, name, branding) {
  if (!sb) {
    const existing = [...mem.styles.values()].find((s) => s.shop_id === shopId && s.name === name);
    if (existing) {
      existing.branding = branding;
      return { id: existing.id, name };
    }
    const id = randomUUID();
    mem.styles.set(id, {
      id, shop_id: shopId, name, branding, created_at: new Date().toISOString(),
    });
    return { id, name };
  }
  const { data, error } = await sb
    .from('receipt_styles')
    .upsert({ shop_id: shopId, name, branding }, { onConflict: 'shop_id,name' })
    .select('id, name')
    .single();
  if (error) throw error;
  return data;
}

export async function deleteStyle(shopId, id) {
  if (!sb) {
    const s = mem.styles.get(id);
    if (s && s.shop_id === shopId) mem.styles.delete(id);
    return;
  }
  const { error } = await sb
    .from('receipt_styles')
    .delete()
    .eq('shop_id', shopId)
    .eq('id', id);
  if (error) throw error;
}

/** Receipts per day for the last N days, oldest first. Gaps filled with zero. */
export async function dailyReceiptCounts(shopId, days = 14) {
  const since = new Date(Date.now() - (days - 1) * 86400000);
  since.setUTCHours(0, 0, 0, 0);

  let rows;
  if (!sb) {
    rows = mem.receipts
      .filter((r) => r.shop_id === shopId && new Date(r.created_at) >= since)
      .map((r) => r.created_at);
  } else {
    const { data, error } = await sb
      .from('receipts')
      .select('created_at')
      .eq('shop_id', shopId)
      .gte('created_at', since.toISOString());
    if (error) throw error;
    rows = data.map((r) => r.created_at);
  }

  const counts = new Map();
  for (const iso of rows) {
    const key = iso.slice(0, 10);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  // Every day present, including the quiet ones: missing bars would misread as
  // a shorter period rather than a day with no sales.
  const out = [];
  for (let i = 0; i < days; i++) {
    const d = new Date(since.getTime() + i * 86400000);
    const key = d.toISOString().slice(0, 10);
    out.push({ date: key, count: counts.get(key) ?? 0 });
  }
  return out;
}

/* ------------------------------------------------------- till cards --- */

/**
 * One live card per till.
 *
 * The rule is enforced by a partial unique index, not by checking first and
 * inserting after: two people mapping tills at once would both pass the check.
 * Revoked cards keep their rows so that a tap on a replaced card can be told
 * apart from a tap on a card that never existed.
 */
export async function issueCard(shopId, tillId, label = null) {
  const cardId = randomBytes(9).toString('base64url'); // 12 chars, URL-safe
  if (!sb) {
    const live = [...mem.cards.values()].find(
      (c) => c.shop_id === shopId && c.till_id === tillId && !c.revoked_at,
    );
    if (live) return { card: live, alreadyIssued: true };
    const card = {
      shop_id: shopId, till_id: tillId, card_id: cardId, label,
      issued_at: new Date().toISOString(), revoked_at: null,
    };
    mem.cards.set(`${shopId}:${cardId}`, card);
    return { card, alreadyIssued: false };
  }
  const { data, error } = await sb
    .from('till_cards')
    .insert({ shop_id: shopId, till_id: tillId, card_id: cardId, label })
    .select()
    .maybeSingle();
  if (error) {
    // 23505 is the partial unique index refusing a second live card.
    if (error.code === '23505') {
      const existing = await getLiveCard(shopId, tillId);
      return { card: existing, alreadyIssued: true };
    }
    throw error;
  }
  return { card: data, alreadyIssued: false };
}

export async function getLiveCard(shopId, tillId) {
  if (!sb) {
    return [...mem.cards.values()].find(
      (c) => c.shop_id === shopId && c.till_id === tillId && !c.revoked_at,
    ) ?? null;
  }
  const { data, error } = await sb
    .from('till_cards').select('*')
    .eq('shop_id', shopId).eq('till_id', tillId).is('revoked_at', null).maybeSingle();
  if (error) throw error;
  return data ?? null;
}

/** Looks a card up by id. Returns the row even when revoked, so the tap route
 *  can say "replaced" rather than "not recognised". */
export async function getCard(shopId, cardId) {
  if (!sb) return mem.cards.get(`${shopId}:${cardId}`) ?? null;
  const { data, error } = await sb
    .from('till_cards').select('*')
    .eq('shop_id', shopId).eq('card_id', cardId).maybeSingle();
  if (error) throw error;
  return data ?? null;
}

export async function listCards(shopId) {
  if (!sb) {
    return [...mem.cards.values()].filter((c) => c.shop_id === shopId && !c.revoked_at)
      .sort((a, b) => a.till_id.localeCompare(b.till_id));
  }
  const { data, error } = await sb
    .from('till_cards').select('*')
    .eq('shop_id', shopId).is('revoked_at', null).order('till_id');
  if (error) throw error;
  return data;
}

export async function revokeCard(shopId, cardId) {
  const at = new Date().toISOString();
  if (!sb) {
    const c = mem.cards.get(`${shopId}:${cardId}`);
    if (!c || c.revoked_at) return false;
    c.revoked_at = at;
    return true;
  }
  const { data, error } = await sb
    .from('till_cards').update({ revoked_at: at })
    .eq('shop_id', shopId).eq('card_id', cardId).is('revoked_at', null)
    .select().maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

/* ---------------------------------------------- crossed-till checks --- */

/** Terminals already mapped to this till, so the UI can warn before adding another. */
export async function terminalsForTill(shopId, tillId) {
  if (!sb) {
    return [...mem.tills.entries()]
      .filter(([k, v]) => k.startsWith(`${shopId}:`) && v === tillId)
      .map(([k]) => {
        const [, provider, ...rest] = k.split(':');
        return { provider, deviceRef: rest.join(':') };
      });
  }
  const { data, error } = await sb
    .from('till_mappings').select('provider, device_ref')
    .eq('shop_id', shopId).eq('till_id', tillId);
  if (error) throw error;
  return data.map((r) => ({ provider: r.provider, deviceRef: r.device_ref }));
}

/**
 * True when another terminal has filed an unclaimed receipt on this till
 * within the claim window — the configuration actually misbehaving, as opposed
 * to merely looking odd. Two terminals on one till where only one is ever in
 * use is harmless and is not reported.
 */
export async function detectCollision(shopId, tillId, deviceRef, windowSeconds) {
  if (!deviceRef) return null;
  const cutoff = new Date(Date.now() - windowSeconds * 1000).toISOString();
  let other = null;
  if (!sb) {
    const row = mem.receipts.find(
      (x) => x.shop_id === shopId && x.till_id === tillId && !x.claimed_at
        && x.device_ref && x.device_ref !== deviceRef && x.created_at > cutoff,
    );
    other = row?.device_ref ?? null;
  } else {
    const { data, error } = await sb
      .from('receipts').select('device_ref')
      .eq('shop_id', shopId).eq('till_id', tillId).is('claimed_at', null)
      .gt('created_at', cutoff).neq('device_ref', deviceRef).limit(1);
    if (error) throw error;
    other = data?.[0]?.device_ref ?? null;
  }
  if (!other) return null;
  await noteCollision(shopId, tillId, other, deviceRef);
  return { tillId, deviceA: other, deviceB: deviceRef };
}

async function noteCollision(shopId, tillId, deviceA, deviceB) {
  const now = new Date().toISOString();
  if (!sb) {
    const key = `${shopId}:${tillId}`;
    const row = mem.collisions.get(key);
    mem.collisions.set(key, row
      ? { ...row, seen_count: row.seen_count + 1, last_seen: now }
      : { shop_id: shopId, till_id: tillId, device_a: deviceA, device_b: deviceB,
          seen_count: 1, last_seen: now });
    return;
  }
  const { data } = await sb.from('till_collisions').select('seen_count')
    .eq('shop_id', shopId).eq('till_id', tillId).maybeSingle();
  const { error } = await sb.from('till_collisions').upsert({
    shop_id: shopId, till_id: tillId, device_a: deviceA, device_b: deviceB,
    seen_count: (data?.seen_count ?? 0) + 1, last_seen: now,
  });
  if (error) console.error('noteCollision failed', error);
}

export async function listCollisions(shopId) {
  if (!sb) {
    return [...mem.collisions.values()].filter((c) => c.shop_id === shopId);
  }
  const { data, error } = await sb
    .from('till_collisions').select('*').eq('shop_id', shopId).order('last_seen', { ascending: false });
  if (error) throw error;
  return data;
}

export async function clearCollision(shopId, tillId) {
  if (!sb) return mem.collisions.delete(`${shopId}:${tillId}`);
  const { error } = await sb.from('till_collisions').delete()
    .eq('shop_id', shopId).eq('till_id', tillId);
  if (error) throw error;
  return true;
}

/** Test-only: opens the demo till for an in-memory shop. */
export function _setDemoMode(shopId, on = true) {
  const s = mem.shops.get(shopId);
  if (s) s.demo_mode = on;
}

/**
 * How many of the recent receipts arrived with no line items.
 *
 * A shop whose receipts are all totals usually does not know why: its payment
 * provider only ever sees an amount, and the basket exists only if the POS
 * attaches it. Worth saying plainly rather than letting them discover it from
 * a customer.
 */
export async function recentItemCoverage(shopId, limit = 25) {
  let rows;
  if (!sb) {
    rows = mem.receipts
      .filter((r) => r.shop_id === shopId)
      .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
      .slice(0, limit);
  } else {
    const { data, error } = await sb
      .from('receipts').select('items, provider')
      .eq('shop_id', shopId).order('created_at', { ascending: false }).limit(limit);
    if (error) throw error;
    rows = data;
  }
  const real = rows.filter((r) => r.provider !== 'demo');
  if (!real.length) return null;
  const withItems = real.filter((r) => Array.isArray(r.items) && r.items.length).length;
  return { total: real.length, withItems, providers: [...new Set(real.map((r) => r.provider))] };
}

/* ------------------------------------------------------ subdomains --- */

/** The shop that owns a subdomain, or null. */
export async function shopBySubdomain(subdomain) {
  if (!subdomain) return null;
  if (!sb) {
    const s = [...mem.shops.values()].find((x) => x.subdomain === subdomain);
    return s ? s.shop_id : null;
  }
  const { data, error } = await sb
    .from('shops').select('shop_id').eq('subdomain', subdomain).maybeSingle();
  if (error) throw error;
  return data?.shop_id ?? null;
}

/**
 * Claims a subdomain for a shop.
 *
 * The unique index decides, not a check followed by an update: two shops
 * saving the same name at once would both pass a check and the second would
 * silently steal the first's cards.
 */
export async function setSubdomain(shopId, subdomain) {
  if (!sb) {
    const taken = [...mem.shops.values()]
      .some((x) => x.subdomain === subdomain && x.shop_id !== shopId);
    if (subdomain && taken) return { ok: false, reason: 'taken' };
    const s = mem.shops.get(shopId);
    if (s) s.subdomain = subdomain;
    return { ok: true };
  }
  const { error } = await sb.from('shops').update({ subdomain }).eq('shop_id', shopId);
  if (error) {
    if (error.code === '23505') return { ok: false, reason: 'taken' };
    throw error;
  }
  return { ok: true };
}

/** Test-only: backdates a claim so the undelivered grace can be exercised. */
export function _setClaimedAt(receiptId, iso) {
  const row = mem.receipts.find((x) => x.id === receiptId);
  if (row) row.claimed_at = iso;
}

/** Test-only: sets a subdomain on an in-memory shop. */
export function _setSubdomain(shopId, subdomain) {
  const s = mem.shops.get(shopId);
  if (s) s.subdomain = subdomain;
}

/* ---------------------------------------------------------- groups --- */

export async function createGroup(name, tokenHash) {
  const id = randomUUID();
  if (!sb) {
    mem.groups.set(id, { id, name, token_hash: tokenHash, created_at: new Date().toISOString() });
    return { id, name };
  }
  const { data, error } = await sb
    .from('shop_groups').insert({ name, token_hash: tokenHash }).select('id, name').single();
  if (error) throw error;
  return data;
}

export async function findGroupByToken(tokenHash) {
  if (!sb) {
    const g = [...mem.groups.values()].find((x) => x.token_hash === tokenHash);
    return g ? { id: g.id, name: g.name } : null;
  }
  const { data, error } = await sb
    .from('shop_groups').select('id, name').eq('token_hash', tokenHash).maybeSingle();
  if (error) throw error;
  return data ?? null;
}

export async function getGroup(groupId) {
  if (!sb) {
    const g = mem.groups.get(groupId);
    return g ? { id: g.id, name: g.name } : null;
  }
  const { data, error } = await sb
    .from('shop_groups').select('id, name').eq('id', groupId).maybeSingle();
  if (error) throw error;
  return data ?? null;
}

export async function setShopGroup(shopId, groupId) {
  if (!sb) {
    const s = mem.shops.get(shopId);
    if (s) s.group_id = groupId;
    return;
  }
  const { error } = await sb.from('shops').update({ group_id: groupId }).eq('shop_id', shopId);
  if (error) throw error;
}

/** Shop ids in a group. Used to decide whether a group token opens a shop. */
export async function groupShopIds(groupId) {
  if (!groupId) return [];
  if (!sb) {
    return [...mem.shops.values()].filter((s) => s.group_id === groupId).map((s) => s.shop_id);
  }
  const { data, error } = await sb.from('shops').select('shop_id').eq('group_id', groupId);
  if (error) throw error;
  return data.map((r) => r.shop_id);
}

/**
 * Each branch's last 30 days, for the group view.
 *
 * One pass per shop rather than a join: the figures already have a helper that
 * both views share, so a change to what "collected" means cannot drift between
 * the branch dashboard and the group one.
 */
export async function groupSummary(groupId) {
  const ids = await groupShopIds(groupId);
  const rows = [];
  for (const shopId of ids) {
    const [shop, stats] = await Promise.all([getShop(shopId), getShopStats(shopId)]);
    rows.push({
      shopId,
      name: shop?.name ?? shopId,
      count: stats.count,
      claimed: stats.claimed,
      totalPence: stats.totalPence,
      rate: stats.count ? Math.round((stats.claimed / stats.count) * 100) : null,
    });
  }
  return rows.sort((a, b) => b.totalPence - a.totalPence);
}

/**
 * Records that a receipt page actually reached someone.
 *
 * Only the first delivery is stamped: a refresh must not keep pushing the
 * moment forward, or a receipt could never be released after a failed claim.
 */
export async function markDelivered(receiptId) {
  if (!sb) {
    const row = mem.receipts.find((x) => x.id === receiptId);
    if (row && !row.delivered_at) row.delivered_at = new Date().toISOString();
    return;
  }
  const { error } = await sb
    .from('receipts').update({ delivered_at: new Date().toISOString() })
    .eq('id', receiptId).is('delivered_at', null);
  if (error) console.error('markDelivered failed', error);
}
