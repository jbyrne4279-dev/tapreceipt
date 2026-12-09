# TapReceipt backend (MVP)

Payment system -> webhook -> receipt stored -> customer taps NFC card at the till -> receipt page.

## Flow

1. **Payment succeeds.** Your POS/payment system POSTs to `/webhook/generic/<shopId>` with an HMAC-SHA256 signature of the raw body in the `x-tapreceipt-signature` header.
2. **Customer taps the till's NFC card.** The card holds `https://<your-domain>/r/<shopId>/<tillId>`. The server hands the newest unclaimed receipt at that till (within `CLAIM_WINDOW_SECONDS`) to that tap, once, and redirects to `/receipt/<uuid>`.
3. **Receipt page** is a permanent, unguessable URL, valid 30 days. The customer bookmarks it.

## Run locally (no accounts needed)

    npm install
    cp .env.example .env
    npm test          # 8 end-to-end tests, in-memory storage
    npm run dev       # shop "demo", secret from DEV_WEBHOOK_SECRET

## Go live

1. Create a Supabase project, run `supabase/schema.sql` in the SQL editor.
2. Insert a shop: `insert into shops (shop_id, name, webhook_secret) values ('shop123', 'My Shop', '<long random string>');`
3. Deploy this folder to Railway; set `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `PUBLIC_BASE_URL`.
4. Encode each card (NFC Tools app) with `https://<domain>/r/shop123/till1`, `till2`, ...

## Known limits (deliberate for MVP)

- Matching is "newest unclaimed payment at this till". Two payments within seconds of each other at one till can be swapped between customers. Fix later with a per-transaction signal from the POS.
- Only the `generic` webhook adapter exists. SumUp/Square/Stripe/Adyen adapters should be written against each provider's real webhook docs (`src/providers.js`).
- No rate limiting or retailer dashboard yet.
