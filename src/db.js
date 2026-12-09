import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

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
};

export function resetMemory() {
  mem.receipts = [];
  mem.providers = new Map();
  mem.tills = new Map();
  mem.shops = new Map();
  mem.unmapped = new Map();
}

/** Test/dev helper: create a shop in memory. */
export function _setShop(shopId, name, adminTokenHash = null) {
  mem.shops.set(shopId, { shop_id: shopId, name, admin_token_hash: adminTokenHash });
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
    createdAt: r.created_at,
    expiresAt: r.expires_at,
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

/* ------------------------------------------------------------ dashboard --- */

export async function getShop(shopId) {
  if (!sb) {
    const s = mem.shops.get(shopId);
    return s ? { shopId: s.shop_id, name: s.name, adminTokenHash: s.admin_token_hash } : null;
  }
  const { data, error } = await sb
    .from('shops')
    .select('shop_id, name, admin_token_hash')
    .eq('shop_id', shopId)
    .maybeSingle();
  if (error) throw error;
  return data ? { shopId: data.shop_id, name: data.name, adminTokenHash: data.admin_token_hash } : null;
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
      amount_pence: r.amountPence,
      currency: r.currency,
      items: r.items,
      created_at: new Date(now).toISOString(),
      claimed_at: null,
      expires_at: new Date(now + THIRTY_DAYS_MS).toISOString(),
    };
    mem.receipts.push(row);
    return { receipt: toApi(row), duplicate: false };
  }

  const { data, error } = await sb
    .from('receipts')
    .insert({
      shop_id: r.shopId,
      till_id: r.tillId,
      provider: r.provider,
      provider_txn_id: r.providerTxnId,
      amount_pence: r.amountPence,
      currency: r.currency,
      items: r.items,
    })
    .select()
    .single();
  if (error?.code === '23505') return { receipt: null, duplicate: true };
  if (error) throw error;
  return { receipt: toApi(data), duplicate: false };
}

/** Hands the newest unclaimed receipt at a till to one tapper, or null. */
export async function claimLatestForTill(shopId, tillId, windowSeconds) {
  if (!sb) {
    const cutoff = Date.now() - windowSeconds * 1000;
    const row = mem.receipts
      .filter(
        (x) =>
          x.shop_id === shopId &&
          x.till_id === tillId &&
          !x.claimed_at &&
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
