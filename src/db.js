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
const mem = { receipts: [], providers: new Map(), tills: new Map() };

export function resetMemory() {
  mem.receipts = [];
  mem.providers = new Map();
  mem.tills = new Map();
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
  if (!sb) return;
  const { error } = await sb.rpc('note_unmapped_device', {
    p_shop: shopId,
    p_provider: provider,
    p_ref: deviceRef,
  });
  if (error) console.error('noteUnmappedDevice failed', error);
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
