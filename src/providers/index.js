import { generic } from './generic.js';
import { stripe } from './stripe.js';
import { square } from './square.js';
import { adyen } from './adyen.js';

export { BadPayload, validateNormalised, validateRefund } from './shared.js';

/**
 * Each adapter implements:
 *   verify({ rawBody, body, headers, secret, config }) -> boolean
 *   parse({ body, config }) -> { kind:'ignore' } | { kind:'payment', ... }
 *
 * Adding a provider means adding one file here — nothing else changes.
 */
export const providers = { generic, stripe, square, adyen };

export const listProviders = () =>
  Object.entries(providers).map(([id, p]) => ({
    id,
    label: p.label,
    secretLabel: p.secretLabel,
    requiredConfig: p.requiredConfig ?? [],
    defaultConfig: p.defaultConfig ?? {},
  }));
