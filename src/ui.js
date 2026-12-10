/**
 * The site's visual system, in one place.
 *
 * Every page used to carry its own copy of this stylesheet, which meant "the
 * same style" lasted exactly until someone edited one page. The rules live here
 * now and the page shells import them.
 *
 * Colour is assigned by what a thing IS, not for variety, so a shop learns it
 * once and it holds everywhere:
 *
 *   blue    receipts and the product itself
 *   green   money
 *   purple  the environmental figure
 *   amber   something needs doing
 *   red     something is wrong
 *
 * The three tile hues are validated as a set — they clear the colour-vision and
 * normal-vision separation floors. Teal was the natural choice for the
 * environmental tile and failed twice: it reads grey, and it sits too close to
 * the money green to tell apart. Don't reintroduce it without re-validating.
 */

export const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export const money = (pence) =>
  new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' }).format(pence / 100);

/** Ink, surfaces and the five semantic hues. */
export const TOKENS = `
  :root{
    --ink:#0a1f3c; --ink-soft:#3d5a73; --ink-mute:#6b8296; --ink-faint:#90a4ae;
    --bg:#eaf4fb; --surface:#fff; --line:#eef3f7; --field:#cfdce6;
    --blue:#1a6fa8; --blue-dark:#0d4f7c; --blue-wash:#f5faff; --blue-tint:#e2eef8;
    --green:#2e7d32; --green-wash:#f4faf5; --green-tint:#dfeee2;
    --purple:#7b1fa2; --purple-wash:#faf6fc; --purple-tint:#eee2f4;
    --amber:#f0a000; --amber-ink:#a66a00; --amber-wash:#fff6e5;
    --red:#b3261e; --red-wash:#fdecea;
  }`;

/** Cards, section accents, stat tiles, tables, controls, flashes. */
export const BASE_CSS = `${TOKENS}
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--ink);
       font-family:system-ui,-apple-system,Segoe UI,sans-serif}
  h1{font-size:20px;margin:0 0 2px}
  .sub{color:var(--ink-mute);font-size:13px}
  a{color:var(--blue)}

  nav{display:flex;gap:4px;margin:14px 0 22px;flex-wrap:wrap}
  nav a{padding:8px 15px;border-radius:9px;text-decoration:none;color:var(--ink-soft);
        font-size:14px;font-weight:500}
  nav a.on{background:var(--blue);color:#fff}
  nav a:hover:not(.on){background:#dceaf5}

  .card{background:var(--surface);border-radius:14px;box-shadow:0 4px 18px rgba(13,79,124,.08);
        padding:20px 22px;margin-bottom:18px}
  .card h2{font-size:13px;text-transform:uppercase;letter-spacing:1.2px;color:var(--blue);margin:0 0 14px}
  .card h2 .hIco{vertical-align:-3px;margin-right:7px}
  .card p.hint{color:var(--ink-mute);font-size:13.5px;margin:0 0 16px}

  /* Accents name what the card is about. Blue is the default heading colour, so
     only the stripe is set for it. */
  .card.acc-blue  {border-left:4px solid var(--blue)}
  .card.acc-green {border-left:4px solid var(--green)}
  .card.acc-green  h2{color:var(--green)}
  .card.acc-purple{border-left:4px solid var(--purple)}
  .card.acc-purple h2{color:var(--purple)}
  .card.acc-amber {border-left:4px solid var(--amber)}
  .card.acc-amber  h2{color:var(--amber-ink)}
  .card.acc-red   {border-left:4px solid var(--red)}
  .card.acc-red    h2{color:var(--red)}
  /* Success is the status green, deliberately lighter than the money green so a
     "saved" banner never reads as a figure. */
  .card.acc-ok    {border-left:4px solid #43a047}

  /* Hue carries identity; the icon carries meaning. Numbers keep the text ink so
     they hold their contrast whatever the tile's colour. */
  .tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin-top:4px}
  .tile{border-radius:12px;padding:14px 16px;border:1px solid}
  .tile .ico{width:26px;height:26px;border-radius:8px;display:flex;align-items:center;
             justify-content:center;margin-bottom:9px}
  .tile .n{font-size:23px;font-weight:700;letter-spacing:-.4px;color:var(--ink)}
  .tile .l{font-size:11.5px;color:var(--ink-mute);margin-top:1px}
  .tile.blue  {background:var(--blue-wash);border-color:var(--blue-tint)}
  .tile.blue   .ico{background:var(--blue-tint)}
  .tile.green {background:var(--green-wash);border-color:var(--green-tint)}
  .tile.green  .ico{background:var(--green-tint)}
  .tile.purple{background:var(--purple-wash);border-color:var(--purple-tint)}
  .tile.purple .ico{background:var(--purple-tint)}

  table{width:100%;border-collapse:collapse;font-size:14px}
  td,th{text-align:left;padding:10px 0;border-bottom:1px solid var(--line);vertical-align:middle}
  th{font-size:11px;text-transform:uppercase;letter-spacing:.8px;color:var(--ink-faint);font-weight:600}
  code{background:#f2f7fb;padding:3px 7px;border-radius:5px;font-size:12.5px;word-break:break-all}

  input,select{font:inherit;padding:8px 10px;border:1px solid var(--field);border-radius:8px;background:#fff}
  button{font:inherit;padding:8px 16px;border:0;border-radius:8px;background:var(--blue);color:#fff;cursor:pointer}
  button:hover{background:#15587f}
  button.ghost{background:var(--line);color:var(--ink-soft)}
  button.ghost:hover{background:#dce7ef}
  button.danger{background:var(--red-wash);color:var(--red)}
  button.danger:hover{background:#f9d9d5}

  .row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
  .muted{color:var(--ink-mute);font-size:13px}
  .ok{background:#e8f5e9;color:#1b5e20;padding:11px 15px;border-radius:9px;font-size:14px;margin-bottom:16px}
  .err{background:var(--red-wash);color:var(--red);padding:11px 15px;border-radius:9px;font-size:14px;margin-bottom:16px}
  .warn{background:var(--amber-wash);border-left:4px solid var(--amber);padding:12px 16px;
        border-radius:0 9px 9px 0;font-size:14px}`;

/* --------------------------------------------------------------- icons --- */

const PATHS = {
  receipt: '<path d="M5 3v18l2.5-1.5L10 21l2.5-1.5L15 21l2.5-1.5L20 21V3H5z"/><path d="M9 8h7M9 12h7"/>',
  pound: '<path d="M16 6.5A3.5 3.5 0 0 0 9 8v4.5"/><path d="M7 12.5h6"/><path d="M7 18h11"/>',
  leaf: '<path d="M4 20c0-8 6-14 16-15 0 10-5 16-12 16-2 0-4-.4-4-1z"/><path d="M4 20c3-5 7-8 11-9.5"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  plug: '<path d="M9 2v6M15 2v6"/><path d="M6 8h12v3a6 6 0 0 1-12 0V8z"/><path d="M12 17v5"/>',
  card: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20"/>',
  shield: '<path d="M12 2l8 4v6c0 5-3.4 8.9-8 10-4.6-1.1-8-5-8-10V6l8-4z"/>',
  users: '<circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><path d="M16 5.5a3 3 0 0 1 0 5.6"/><path d="M18 14.6c1.8.8 3 2.5 3 4.4"/>',
  cog: '<circle cx="12" cy="12" r="3.2"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M19.1 4.9L17 7M7 17l-2.1 2.1"/>',
  brush: '<path d="M4 20c2.5 1 5-.5 5-3 0-1.4-1-2.5-2.5-2.5S4 15.6 4 17v3z"/><path d="M9.5 14.5 19 5a2.1 2.1 0 0 0-3-3L6.5 11.5"/>',
  lock: '<rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
  life: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3.6"/><path d="M5.6 5.6l3.9 3.9M14.5 14.5l3.9 3.9M18.4 5.6l-3.9 3.9M9.5 14.5l-3.9 3.9"/>',
  question: '<circle cx="12" cy="12" r="9"/><path d="M9.3 9.2A2.8 2.8 0 0 1 14.8 10c0 1.9-2.8 2.3-2.8 4"/><path d="M12 17.2h.01"/>',
  book: '<path d="M4 4.5A1.5 1.5 0 0 1 5.5 3H19v16H5.5A1.5 1.5 0 0 0 4 20.5z"/><path d="M4 17.5h15"/>',
  bolt: '<path d="M13 2 4 14h7l-1 8 9-12h-7l1-8z"/>',
};

/** A stroke icon sized for a stat tile, in an explicit colour. */
export const icon = (name, stroke) =>
  `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="${stroke}" stroke-width="2"
     stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[name] ?? ''}</svg>`;

/** A smaller icon for a section heading; inherits the heading's colour. */
export const hIcon = (name) =>
  `<svg class="hIco" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
     stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[name] ?? ''}</svg>`;

const TILE_STROKE = { blue: '#1a6fa8', green: '#2e7d32', purple: '#7b1fa2' };

/** A stat tile. `tone` is one of blue / green / purple. */
export const tile = (iconName, value, label, tone = 'blue') =>
  `<div class="tile ${tone}"><div class="ico">${icon(iconName, TILE_STROKE[tone] ?? TILE_STROKE.blue)}</div>
     <div class="n">${esc(value)}</div><div class="l">${esc(label)}</div></div>`;

/** A section card: accent + heading icon + body. */
export const card = (accent, iconName, heading, body) =>
  `<div class="card acc-${accent}"><h2>${hIcon(iconName)}${esc(heading)}</h2>${body}</div>`;

/**
 * The URL to encode on a till's NFC card.
 *
 * Built in one place because it is shown on two pages, and a shop encoding the
 * dashboard's version while the cards page shows another would get a card that
 * skips the card-id checks — the exact silent mis-encode this is meant to stop.
 * The two-segment form is only for tills issued before cards carried ids.
 */
export const cardUrl = (baseUrl, shopId, tillId, card) =>
  card?.card_id
    ? `${baseUrl}/r/${shopId}/${tillId}/${card.card_id}`
    : `${baseUrl}/r/${shopId}/${tillId}`;
