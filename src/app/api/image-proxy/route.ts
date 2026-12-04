import { NextRequest, NextResponse } from 'next/server';
import { lookup as dnsLookup, type LookupAddress, type LookupOptions } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';

// Needs Node (not edge): DNS lookups are how private addresses get blocked.
export const runtime = 'nodejs';

const MAX_BYTES = 20 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const TIMEOUT_MS = 15000;

const REQUEST_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36',
  'Accept': 'image/webp,image/apng,image/*,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
  'Referer': 'https://scryfall.com/',
};

// Sent with everything this route returns. The CSP and nosniff stop a proxied
// file from ever running as a page on this origin.
const RESPONSE_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET',
  'Access-Control-Allow-Headers': 'Content-Type',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
};

// Addresses that are not on the public internet: loopback, private networks,
// link-local (cloud metadata), and other reserved ranges. Never fetched.
const blockedAddresses = new BlockList();
const BLOCKED_IPV4: [string, number][] = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24],
  ['224.0.0.0', 4], ['240.0.0.0', 4],
];
// No ::ffff:0:0/96 rule: BlockList applies IPv6 rules to IPv4 addresses through
// that mapping, so it would block every IPv4 host. IPv4-mapped IPv6 addresses
// are already checked against the IPv4 rules above.
const BLOCKED_IPV6: [string, number][] = [
  ['::', 127], // :: and ::1
  ['64:ff9b::', 96], ['100::', 64], ['2001::', 23], ['2001:db8::', 32],
  ['2002::', 16], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8],
];
for (const [net, prefix] of BLOCKED_IPV4) blockedAddresses.addSubnet(net, prefix, 'ipv4');
for (const [net, prefix] of BLOCKED_IPV6) blockedAddresses.addSubnet(net, prefix, 'ipv6');

function isBlocked(address: string, family: number): boolean {
  return blockedAddresses.check(address, family === 6 ? 'ipv6' : 'ipv4');
}

// DNS lookup for the outgoing socket that fails unless every address is public.
// The check happens at connect time on the addresses the socket then uses, so a
// second lookup can't swap in a private address (DNS rebinding).
function publicOnlyLookup(
  hostname: string,
  options: LookupOptions,
  callback: (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void,
): void {
  dnsLookup(hostname, { ...options, all: true, verbatim: true }, (err, addresses) => {
    if (err) return callback(err, '');
    if (!addresses.length || addresses.some(({ address, family }) => isBlocked(address, family))) {
      return callback(Object.assign(new Error(`Refused non-public host: ${hostname}`), { code: 'ENOTPUBLIC' }), '');
    }
    if (options.all) return callback(null, addresses);
    callback(null, addresses[0].address, addresses[0].family);
  });
}

// IP-literal hosts never go through the socket's lookup, so they are checked here.
function isAllowedLiteral(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '');
  const family = isIP(host);
  return family === 0 || !isBlocked(host, family);
}

// One GET with no redirect following; resolves once the response headers arrive.
function getOnce(url: URL, signal: AbortSignal): Promise<http.IncomingMessage> {
  const client = url.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const req = client.get(url, {
      headers: REQUEST_HEADERS,
      lookup: publicOnlyLookup as unknown as LookupFunction,
      signal,
    }, resolve);
    req.on('error', reject);
  });
}

// MIME type of a raster image from its first bytes, else null. Image hosts often
// send application/octet-stream (GitHub release assets do), so the file
// signature decides what is served. SVG is not accepted: it can carry script.
function sniffImageType(bytes: Uint8Array): string | null {
  const ascii = (start: number, length: number) =>
    String.fromCharCode(...Array.from(bytes.subarray(start, start + length)));
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (ascii(0, 8) === '\x89PNG\r\n\x1a\n') return 'image/png';
  if (ascii(0, 6) === 'GIF87a' || ascii(0, 6) === 'GIF89a') return 'image/gif';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') return 'image/webp';
  if (ascii(4, 8) === 'ftypavif' || ascii(4, 8) === 'ftypavis') return 'image/avif';
  if (ascii(0, 2) === 'BM') return 'image/bmp';
  return null;
}

// Fetch a raster image from a public http(s) URL. Redirects are followed by
// hand so every hop is re-checked. Returns null if anything isn't allowed.
async function fetchPublicImage(startUrl: string): Promise<{ body: Uint8Array; type: string } | null> {
  let url = startUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return null;
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (!isAllowedLiteral(parsed.hostname)) return null;

    // The deadline covers the whole hop, body included.
    const response = await getOnce(parsed, AbortSignal.timeout(TIMEOUT_MS));
    const status = response.statusCode ?? 0;

    if (status >= 300 && status < 400) {
      const location = response.headers.location;
      response.resume();
      if (!location) return null;
      url = new URL(location, parsed).toString();
      continue;
    }
    if (status !== 200 || Number(response.headers['content-length']) > MAX_BYTES) {
      response.resume();
      return null;
    }

    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of response) {
      total += (chunk as Buffer).length;
      if (total > MAX_BYTES) {
        response.destroy();
        return null;
      }
      chunks.push(chunk as Buffer);
    }
    const body = Buffer.concat(chunks, total);

    const type = sniffImageType(body);
    return type ? { body, type } : null;
  }
  return null;
}

function placeholder(text: string, maxAge: number): NextResponse {
  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="265" height="370" viewBox="0 0 265 370">
      <rect width="265" height="370" fill="#eee"/>
      <text x="50%" y="50%" font-family="Arial, sans-serif" font-size="14" text-anchor="middle" fill="#888">
        ${text}
      </text>
    </svg>
  `;
  return new NextResponse(svg, {
    status: 200,
    headers: {
      ...RESPONSE_HEADERS,
      'Content-Type': 'image/svg+xml',
      'Cache-Control': `public, max-age=${maxAge}`,
    },
  });
}

export async function GET(request: NextRequest) {
  const imageUrl = request.nextUrl.searchParams.get('url');
  if (!imageUrl) {
    return new NextResponse('No URL provided', { status: 400 });
  }

  try {
    const image = await fetchPublicImage(imageUrl);
    if (!image) return placeholder('Image Not Available', 3600);

    return new NextResponse(Buffer.from(image.body.buffer, image.body.byteOffset, image.body.byteLength), {
      status: 200,
      headers: {
        ...RESPONSE_HEADERS,
        'Content-Type': image.type,
        'Cache-Control': 'public, max-age=86400', // Cache for 24 hours
      },
    });
  } catch (error) {
    console.error('Image proxy error:', error);
    return placeholder('Image Not Available', 3600);
  }
}
