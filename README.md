# TapReceipt backend

Payment succeeds -> provider webhook -> receipt stored -> customer taps the till's
NFC card -> receipt page.

## Flow

1. **Payment succeeds.** The payment provider POSTs to `/webhook/<provider>/<shopId>`.
   TapReceipt verifies the signature using that provider's own scheme.
2. **Customer taps the card.** The card holds `https://<domain>/r/<shopId>/<tillId>`.
   The newest unclaimed receipt at that till (within `CLAIM_WINDOW_SECONDS`) is handed
   to that tap, once, and redirects to `/receipt/<uuid>`.
3. **Receipt page** is a permanent, unguessable URL, valid 30 days.

## Supported providers

| Provider  | Signature scheme | Till identified by |
|-----------|------------------|--------------------|
| `generic` | hex HMAC-SHA256 of the raw body, `x-tapreceipt-signature` | `tillId` in the body |
| `stripe`  | `Stripe-Signature: t=…,v1=…`, HMAC-SHA256 over `{t}.{body}`, 5-min replay window | `metadata.till_id` |
| `square`  | base64 HMAC-SHA256 over `notificationUrl + body`, `x-square-hmacsha256-signature` | `device_details.device_id`, else `location_id` |
| `adyen`   | base64 HMAC-SHA256 over 8 colon-joined item fields, in `additionalData.hmacSignature` | `additionalData.terminalId` |
| `eposnow` | **inbound Basic Auth** — Epos Now does not sign webhooks | `DeviceId` |

Adding a provider is one file in `src/providers/` plus a line in `index.js`.
Nothing else changes.

### Epos Now, and why it is the odd one out

The payment providers tell you an amount; the EPOS tells you what was bought. Epos Now is
therefore the first connection that yields an itemised receipt rather than a total.

It also breaks two assumptions the other adapters share:

- **No signature.** Epos Now's docs describe no HMAC and state that a device's access
  credentials are "not currently used for Webhooks". What it does offer is Basic Auth
  credentials it sends *to* your endpoint, so that is what we verify. This is a shared bearer
  credential, not a signature: replayable by anyone who captures it, and only acceptable over
  TLS. It is weaker than every other connection here.
- **Ambiguous amounts.** `Amount` is typed as a bare `number` with no stated unit, so each shop
  chooses decimal or minor units when connecting. Guessing wrong is a 100x error on every
  receipt, so a value that contradicts the setting is refused rather than converted. Verify it
  against the first real transaction.

Line item field names are undocumented, so extraction is tolerant: several plausible names are
accepted and anything unrecognisable is skipped, leaving a total-only receipt rather than an
invented one. If the webhook body turns out to carry only an id rather than the transaction,
that is refused with a clear message instead of storing a £0.00 receipt — supporting it would
need an authenticated API fetch that is not built yet.

**Line items are optional.** Card terminals usually report only a total — itemised
lines come from the EPOS, not the payment processor. Receipts without lines show the
total only. Stripe carries lines if you put them in `metadata.items`; the `generic`
format takes them directly.

## Self-service signup

`/` is a landing page and `/signup` creates a shop: it slugs the name into a shop id,
mints a dashboard token (shown once, only its hash stored), and signs the owner in.
Rate limited to 5 per hour per IP — per process, so with several instances the
effective limit multiplies. There is no email verification yet.

## Refunds

Each adapter maps its provider's refund event back to the original payment:
Stripe `charge.refunded` via `payment_intent`, Square `refund.*` via `payment_id`,
Adyen `REFUND` via `originalReference`. Partial refunds accumulate and cap at the
original amount; the receipt then shows "Refunded in full" or the part refunded.
A refund for a payment TapReceipt never saw is acknowledged rather than erroring,
since the shop may have installed TapReceipt after that sale.

## The shop website

Shops sign in at `/admin/<shopId>` and manage everything themselves:

- **Overview** — receipts issued and collected, CO2 not printed, recent receipts, blocked claim attempts.
- **Connections** — connect, pause or disconnect each payment provider, with its webhook URL
  shown ready to paste. Secrets are write-only: saved, never rendered back.
- **NFC cards** — terminals appear here the first time they report a payment, so nobody has to
  hunt for a device id. Link one to a till and get the URL to encode, plus a QR of the same link
  for testing without a card.
- **Receipts** — every receipt, openable to see exactly what the customer saw, with provider,
  terminal, collection and refund state. Scoped by shop: a valid session cannot reach another
  shop's receipt even with a correct id.
- **Receipt design** — logo, accent colour, address, phone, VAT rate and number, an offer block,
  returns policy and thank-you message, with a live preview of a sample sale.
- **Settings** — the receipt collection window.

### Receipt layout

Receipts use the classic till layout: centred logo and shop name, centred address, phone, date
and VAT number, then `QTY DESCRIPTION / AMOUNT` columns, `BALANCE DUE`, item count, receipt code
and a centred thank-you. The saved image mirrors it, drawn on a canvas in the same monospace
grid.

One trap worth recording: the thank-you line is shouted, and `esc(text).toUpperCase()` turns
`&lt;` into `&LT;`, which HTML5 still decodes as `<` — defeating the escaping entirely. Uppercase
the raw text first, then escape. There is a test asserting no `&LT;` reaches the page.

### Receipt codes

Every receipt carries a short code such as `K7F2-9QX4`, printed on the receipt and searchable in
the admin panel, so a customer can read one out over a counter. The alphabet omits 0/O/1/I/L/U
because these get misread aloud.

**The code is a reference, not a key.** Viewing a receipt still requires its UUID. Eight
characters would be brute-forceable, so the code must never become the thing that grants access.

The database generates codes by default, which means two unique constraints can raise 23505 on
insert: the `(provider, provider_txn_id)` dedupe and the code. Treating a code collision as a
duplicate payment would silently drop a real receipt, so the insert checks which one it was
rather than inferring it from the error.

### Save and share

The receipt has Share and Save-as-image buttons. Share uses the Web Share API where it exists and
falls back to copying the link. Save draws the receipt on a canvas — no third-party library, and
deterministic output — then downloads it and also shows it inline, because a web page cannot write
to the photo library itself: on Android the download reaches the gallery, on iOS it goes to Files,
and a long-press "Add to Photos" on the inline image is the only route Safari offers. The canvas
only draws logos served from our own origin, since a cross-origin image would taint it and break
the export.

### Logo uploads

Drag-and-drop or file picker, read in the browser and posted as base64. The server identifies the
image from its magic bytes, never the declared type or filename. **SVG is refused**: it can carry
script and is served from our own origin, so a malicious one would execute in the receipt page's
context. Raster formats cannot. Stored logos are served from `/logo/<shopId>` with an ETag.

### Live preview and saved styles

The editor re-renders the preview as you type, debounced at 300 ms. It posts the form to a
preview endpoint and swaps the iframe, rather than rebuilding the receipt in JavaScript, so the
preview and the real receipt cannot drift apart. Saving must reject bad input and previewing must
not — a half-typed `#1a6` would otherwise flash an error on every keystroke — so
`parseBrandingForPreview` falls back to defaults where the strict parser throws. A logo that has
been dropped but not saved is shown from its data URL, re-sniffed each time and never stored.

Shops can keep several named designs and switch between them. The live branding stays in
`shops.branding`, so receipts are unaffected; applying a style copies it across.

Header lines are a free list rather than fixed address and phone fields. `headerLinesOf` folds
the old two fields in when reading, so upgrading does not wipe an existing shop's address.

### Absolute URLs

`baseUrl(req)` prefers `PUBLIC_BASE_URL` but falls back to the request's own host. It must not be
required: unset, QR codes encoded a relative `/receipt/...`, which a phone camera reads as plain
text instead of a link, so the missed-tap QR silently did nothing.

### Branding is untrusted input

Everything on the Receipt design page is typed by a shop and rendered on a page customers open,
so `branding.js` validates on the way in as well as escaping on the way out. Colours must match
a hex pattern and logo URLs must parse as `https:`, because escaping alone does not save a value
interpolated into a style block or an `href` — a `javascript:` URL is still a `javascript:` URL
after HTML-escaping. VAT is extracted from the gross total rather than added to it, since UK
retail prices include it.

## Protecting the tap URL

The card URL is public by design: it's printed on a card on the counter, so anyone can scan it
and try to claim the next customer's receipt. Three things make that impractical rather than
trivial:

1. The collection window defaults to 25 seconds, per shop.
2. The tap URL is rate limited per IP.
3. `claimguard.js` backs off sources that keep missing. A real customer taps once and succeeds;
   someone fishing misses repeatedly, and earns an escalating cooldown. A success clears it.

`TRUST_PROXY` (default 1) tells Express how many proxy hops to trust. It matters: behind
Railway, without it every request looks like one IP and the guards would punish real customers.
Trusting the whole chain instead would let a client forge `X-Forwarded-For` and dodge them.

**What this does not do.** The guard is in memory, so it resets on deploy and doesn't span
instances, and an attacker who rotates IPs defeats it. It raises the cost; it doesn't close the
hole. Closing it properly needs something only the paying customer knows — the amount, or the
last four digits — which costs the frictionless tap that is the whole point.

## Team access and recovery

Each person who can sign in has their own named token, so someone leaving means revoking theirs
rather than changing a password the whole shop shares. Every change in the dashboard is recorded
against the name on the token used, and shown on the Team page.

The last remaining token cannot be revoked — doing so would lock the shop out permanently with no
way back.

Lost tokens are recovered by email: a single-use link, valid an hour, that issues a new token.
Only hashes are stored, so the old one is genuinely unrecoverable. The response is identical
whether or not the address matches, so the endpoint cannot be used to discover which email belongs
to which shop. Set `RESEND_API_KEY` to send mail; without it the link is logged and the page says
plainly that nothing was sent, rather than pretending to work.

## Subscriptions

`billing.js` holds one deliberate product decision: **when a shop stops paying, their customers'
receipts keep working**, and new ones are still collected. The customer did not fail to pay, and a
receipt records a purchase they already made — breaking those links would punish the wrong person
and destroy trust in the tap. What locks instead is the shop's ability to change things: no new
connections, no new tills, no design changes. There are tests for both halves.

## Data protection

Receipts are purchase records tied to a time and place, so the 30-day promise has to be real:
`npm run purge` hard-deletes receipts past their expiry. **Run it on a schedule** — expiry alone
only hides a receipt, and the row otherwise sits there forever. There is a test asserting that an
expired receipt is still retrievable until purged, which is the gap this closes.

Shops can erase themselves and everything they own from Settings, typing the shop id to confirm.
That is the UK GDPR erasure route, and it takes the receipts with it, so customer links die
immediately. `/privacy` and `/terms` state all of this in plain language.

A receipt holds no name, email, phone or card number — only what the till sent. That is a
consequence of the tap design rather than a policy choice, and it is the strongest privacy
argument the product has.

## Setup

    node scripts/setup.js providers                       # what's supported
    node scripts/setup.js add-shop shop1 "My Shop"
    node scripts/setup.js enable  shop1 stripe secret=whsec_...
    # paste the printed webhook URL into the provider's dashboard,
    # take one test payment, then:
    node scripts/setup.js devices shop1                   # shows the device it saw
    node scripts/setup.js map     shop1 stripe SR-7 till1
    node scripts/setup.js cards   shop1                   # URLs to encode on cards

A verified payment from an unmapped device is **not** stored; it's recorded in
`unmapped_devices` so `devices` can offer it. That's what makes setup self-guiding:
plug in the webhook, take one payment, pick the till.

## Run locally (no accounts needed)

    npm install
    cp .env.example .env
    npm test            # 25 tests, in-memory storage
    npm run dev

## Deploy

1. Run `supabase/schema.sql` in the Supabase SQL editor.
2. Deploy to Railway. Set `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `PUBLIC_BASE_URL`.
   Node 22+ is required (`@supabase/supabase-js` needs native WebSocket).

## Verification

Adyen publishes a worked HMAC example; the test suite checks our implementation
reproduces their signature exactly, rather than only agreeing with itself. Stripe
and Square are tested against signatures built to their documented schemes,
including negative cases: wrong secret, replayed timestamp, wrong notification URL,
and one shop's secret used against another shop.

## Known limits

- **Till matching is time-based.** "Newest unclaimed payment at this till" means two
  payments seconds apart at one till could be swapped between customers. Fine for a
  pilot; fixing it needs a per-transaction signal from the POS.
- **SumUp and Zettle are not implemented.** SumUp's webhook carries only an event type
  and an id, so the amount needs a follow-up authenticated API call. Zettle/PayPal uses
  RSA certificate verification, not a shared secret. Both need their own work.
- **Square line items** need a separate Orders API call; not done.
- No rate limiting and no retailer dashboard yet.

## Retailer dashboard

    node scripts/setup.js dashboard-token <shopId>

Prints a one-time access token and the dashboard URL (`/admin/<shopId>`). Only the
SHA-256 hash is stored, so a lost token is reissued, not recovered.

The dashboard shows receipts issued and collected over 30 days, the CO2 not printed,
every till with the URL to encode on its card, the configured providers with their
webhook URLs, and any device waiting to be mapped — mappable in one click.

Set `SESSION_SECRET` in production. Without it the server generates one per process,
so everyone is signed out on each restart.
