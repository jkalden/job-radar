// Reduces a job link to a stable form: the same posting should always give
// the same URL, and nothing that identifies a click or a person is kept.
//
// Parsed by hand on purpose: the n8n Code node sandbox has no `URL` and no
// `URLSearchParams` (see getNativeVariables in n8n's js-task-runner).

const TRACKING_PARAMS = new Set([
  'gclid',
  'fbclid',
  'msclkid',
  'dclid',
  'yclid',
  'igshid',
  'mc_cid',
  'mc_eid',
  '_hsenc',
  '_hsmi',
  'ref',
  'refid',
  'referrer',
  'trk',
  'trackingid',
  'source',
  'src',
  'gh_src',
  'lever-source',
]);

//                  scheme       authority   path      query          fragment
const URL_PARTS = /^(https?):\/\/([^/?#]*)([^?#]*)(?:\?([^#]*))?(?:#.*)?$/i;
const HOST_LABEL = '[\\p{L}\\p{N}](?:[\\p{L}\\p{N}-]*[\\p{L}\\p{N}])?';
const HOST = new RegExp(`^${HOST_LABEL}(?:\\.${HOST_LABEL})*$`, 'u');

function paramName(pair) {
  const name = pair.split('=', 1)[0].replace(/\+/g, ' ');
  try {
    return decodeURIComponent(name).toLowerCase();
  } catch {
    return name.toLowerCase();
  }
}

function isTracking(name) {
  return name.startsWith('utm_') || TRACKING_PARAMS.has(name);
}

/** The lowercased host of an http(s) link, without port, or null. */
export function hostOf(url) {
  return /^https?:\/\/([^/?#:]+)/i.exec(String(url ?? ''))?.[1]?.toLowerCase() ?? null;
}

/**
 * Returns the cleaned URL, or null when the input is not an http(s) URL.
 * Removes credentials, the fragment and tracking parameters, sorts the
 * remaining parameters and drops a trailing slash.
 */
export function canonicalUrl(raw) {
  if (typeof raw !== 'string') return null;
  const input = raw.trim();
  if (/\s/.test(input)) return null;
  const match = URL_PARTS.exec(input);
  if (!match) return null;

  const scheme = match[1].toLowerCase();
  // Everything before the last "@" is "user:password": never keep it.
  const authority = match[2].slice(match[2].lastIndexOf('@') + 1).toLowerCase();
  const [, host, port] = /^(.*?)(?::(\d*))?$/.exec(authority);
  if (!HOST.test(host)) return null;
  const defaultPort = scheme === 'https' ? '443' : '80';
  const hostAndPort = port && port !== defaultPort ? `${host}:${port}` : host;

  const path = match[3].replace(/\/+$/, '') || '/';

  const query = (match[4] ?? '')
    .split('&')
    .filter((pair) => pair !== '' && !isTracking(paramName(pair)))
    .map((pair) => [paramName(pair), pair])
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, pair]) => pair);

  return `${scheme}://${hostAndPort}${path}${query.length > 0 ? `?${query.join('&')}` : ''}`;
}
