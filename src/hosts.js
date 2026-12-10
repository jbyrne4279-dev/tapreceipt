/**
 * Per-shop subdomains.
 *
 * A phone's NFC banner shows the domain and nothing else — not the path, not
 * the shop name, not a title. So `cornershop.tapreceipt.uk` puts the shop's own
 * name in front of the customer at the exact moment they decide whether to
 * tap, and a generic host asks them to override an instinct they were right to
 * learn. This is a conversion lever, not decoration.
 *
 * All of it is inert until ROOT_DOMAIN is set: with no root domain configured
 * every URL is built exactly as before, so nothing changes until the DNS and
 * the wildcard certificate actually exist.
 */

/** The configured root domain, lower-cased and without a leading dot. */
export const rootDomain = () =>
  (process.env.ROOT_DOMAIN ?? '').trim().toLowerCase().replace(/^\.+/, '').replace(/\.+$/, '');

/**
 * Subdomains a shop may not take.
 *
 * `www` and `api` would shadow the service itself. The rest are the names
 * browsers, mail and certificate authorities treat specially — a shop called
 * "Mail" taking `mail.` would quietly break the root domain's email.
 */
const RESERVED = new Set([
  'www', 'api', 'app', 'admin', 'dashboard', 'mail', 'smtp', 'imap', 'pop',
  'ns', 'ns1', 'ns2', 'mx', 'ftp', 'cdn', 'static', 'assets', 'status',
  'help', 'support', 'docs', 'blog', 'shop', 'test', 'staging', 'dev',
  'localhost', 'autodiscover', 'autoconfig', '_domainkey', 'dmarc',
]);

const SUBDOMAIN_RE = /^[a-z0-9]([a-z0-9-]{1,30}[a-z0-9])$/;

export class InvalidSubdomain extends Error {}

/**
 * Validates a shop's chosen subdomain.
 *
 * Deliberately stricter than DNS: no leading or trailing hyphen, no double
 * hyphen (which is how punycode encodes an internationalised name and would
 * confuse a certificate), 3 to 32 characters.
 */
export function cleanSubdomain(raw) {
  const v = String(raw ?? '').trim().toLowerCase();
  if (!v) return null;
  if (!SUBDOMAIN_RE.test(v)) {
    throw new InvalidSubdomain(
      'Use 3 to 32 letters, numbers or hyphens, starting and ending with a letter or number.',
    );
  }
  if (v.includes('--')) {
    throw new InvalidSubdomain('Two hyphens in a row are not allowed.');
  }
  if (RESERVED.has(v)) {
    throw new InvalidSubdomain('That name is reserved. Please choose another.');
  }
  return v;
}

/**
 * The host a shop's customer-facing links should use.
 *
 * Falls back to the request's own host whenever a root domain is not
 * configured or the shop has no subdomain, so a half-finished setup serves
 * working links rather than links to a host that does not resolve.
 */
export function hostForShop(shop, fallbackHost) {
  const root = rootDomain();
  if (!root || !shop?.subdomain) return fallbackHost;
  return `${shop.subdomain}.${root}`;
}

/**
 * The shop a request's Host header points at, or null.
 *
 * Only ever returns a name for a direct child of the root domain: a deeper
 * host such as `a.b.tapreceipt.uk` is not a shop, and treating it as one would
 * let a wildcard certificate cover names nobody registered.
 */
export function shopFromHost(host) {
  const root = rootDomain();
  if (!root || !host) return null;
  const name = String(host).toLowerCase().split(':')[0];
  if (!name.endsWith(`.${root}`)) return null;
  const label = name.slice(0, -(root.length + 1));
  if (!label || label.includes('.')) return null;
  if (RESERVED.has(label)) return null;
  return label;
}
