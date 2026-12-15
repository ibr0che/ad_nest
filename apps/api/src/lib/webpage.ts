import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { badRequest } from './errors';

/** What is kept of a page: enough to say what the business does, small enough for every prompt. */
export const WEBSITE_TEXT_MAX_CHARS = 3000;
const MAX_BYTES = 1_000_000;
const TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 3;

/** Addresses a customer's website must never resolve to: this machine, private networks, metadata. */
const NOT_PUBLIC = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 3],
] as const) {
  NOT_PUBLIC.addSubnet(net, bits, 'ipv4');
}
for (const [net, bits] of [
  ['::', 128],
  ['::1', 128],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
] as const) {
  NOT_PUBLIC.addSubnet(net, bits, 'ipv6');
}

export type Resolve = (host: string) => Promise<string[]>;
const resolveHost: Resolve = async (host) =>
  (await lookup(host, { all: true, verbatim: true })).map((entry) => entry.address);

/** Refuses an address that is not a plain public web address. */
async function checkPublic(url: URL, resolve: Resolve): Promise<void> {
  const refused = badRequest('AdNest can only read public websites (an https:// address).');
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw refused;
  if (url.username || url.password) throw refused;
  // Web ports only, so this cannot be used to probe other services.
  if (url.port && url.port !== '80' && url.port !== '443') throw refused;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  let addresses: string[];
  try {
    addresses = isIP(host) ? [host] : await resolve(host);
  } catch {
    throw badRequest('AdNest could not find that website. Check the address.');
  }
  if (addresses.length === 0) throw refused;
  for (const address of addresses) {
    if (NOT_PUBLIC.check(address, isIP(address) === 6 ? 'ipv6' : 'ipv4')) throw refused;
  }
}

const ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&apos;': "'",
  '&nbsp;': ' ',
};

/** Title, description and visible text of an HTML page as plain text. Pure. */
export function pageText(html: string): string {
  const decode = (text: string) =>
    text.replace(/&(amp|lt|gt|quot|#39|apos|nbsp);/g, (m) => ENTITIES[m] ?? m);
  const meta =
    html.match(/<meta\s[^>]*name=["']description["'][^>]*content=["']([^"']*)["']/i)?.[1] ??
    html.match(/<meta\s[^>]*content=["']([^"']*)["'][^>]*name=["']description["']/i)?.[1] ??
    '';
  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '';
  const body = html
    .replace(/<(script|style|noscript|svg|template|head)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/(p|div|li|h[1-6]|tr|section|article|header|footer|br)\s*>|<br\s*\/?>/gi, '\n')
    .replace(/<[^>]*>/g, ' ');
  return [title, meta, body]
    .map((part) =>
      decode(part)
        .replace(/[ \t\f\v\u00a0]+/g, ' ')
        .replace(/ ?\n ?/g, '\n')
        .replace(/\n{2,}/g, '\n')
        .trim(),
    )
    .filter(Boolean)
    .join('\n')
    .slice(0, WEBSITE_TEXT_MAX_CHARS)
    .trim();
}

/** The body as text, stopping at MAX_BYTES so a huge page cannot fill memory. */
async function readCapped(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (size < MAX_BYTES) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.length;
  }
  await reader.cancel().catch(() => undefined);
  return new TextDecoder().decode(Buffer.concat(chunks).subarray(0, MAX_BYTES));
}

/**
 * Fetches one public web page once and returns its text. Every redirect is checked again.
 * shortcut: the address is checked, then fetched, so a DNS server that answers differently the
 * second time could get past the check; pin the checked address with an undici dispatcher if
 * pages from unknown owners are ever read without a person pressing the button.
 */
export async function fetchPageText(
  address: string,
  deps: { fetch?: typeof fetch; resolve?: Resolve } = {},
): Promise<string> {
  const doFetch = deps.fetch ?? fetch;
  const resolve = deps.resolve ?? resolveHost;
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    throw badRequest('That website address is not valid.');
  }
  for (let hops = 0; hops <= MAX_REDIRECTS; hops += 1) {
    await checkPublic(url, resolve);
    let response: Response;
    try {
      response = await doFetch(url, {
        redirect: 'manual',
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { accept: 'text/html', 'user-agent': 'AdNestBot (reads one page you asked for)' },
      });
    } catch {
      throw badRequest('AdNest could not open that website. Try again in a minute.');
    }
    const location = response.headers.get('location');
    if (response.status >= 300 && response.status < 400 && location) {
      try {
        url = new URL(location, url);
      } catch {
        throw badRequest('That website sent AdNest somewhere that is not valid.');
      }
      continue;
    }
    if (!response.ok) throw badRequest(`That website answered with an error (${response.status}).`);
    if (!/text\/html|application\/xhtml/i.test(response.headers.get('content-type') ?? '')) {
      throw badRequest('That address is not a web page.');
    }
    const text = pageText(await readCapped(response));
    if (!text) throw badRequest('AdNest found no text on that page.');
    return text;
  }
  throw badRequest('That website sends AdNest around in circles.');
}
