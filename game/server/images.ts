// Small copies of the card pictures. The originals are about 4.5 MB each, far too heavy for a table full of cards,
// so each one is fetched once, shrunk to two sizes, and kept in data/images.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { rename, writeFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import type { ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const DIR = process.env.IMAGE_DIR ?? fileURLToPath(new URL('../data/images/', import.meta.url)), SIZES = { s: 360, l: 744 } as const;
const JOBS = Number(process.env.IMAGE_JOBS) || 6; // pictures fetched and shrunk at once
type Size = keyof typeof SIZES;
const urls = new Map<string, string>();
/** The address of a picture on this server: "/img/<id>", to which the browser adds "-s.webp" or "-l.webp". */
export function register(url: string): string { const id = createHash('sha1').update(url).digest('hex').slice(0, 14); urls.set(id, url); return `/img/${id}`; }

const file = (id: string, s: Size) => `${DIR}${id}-${s}.webp`, making = new Map<string, Promise<void>>(), line: (() => void)[] = []; let busy = 0;
sharp.cache(false); sharp.concurrency(1);
async function make(id: string, soon: boolean) {
  if (busy >= JOBS) await new Promise<void>(r => (soon ? line.unshift(r) : line.push(r))); busy++;
  try {
    const r = await fetch(urls.get(id)!, { signal: AbortSignal.timeout(60_000) }); if (!r.ok) throw new Error(`status ${r.status}`);
    const raw = Buffer.from(await r.arrayBuffer()); mkdirSync(DIR, { recursive: true });
    for (const s of Object.keys(SIZES) as Size[]) { const out = await sharp(raw).resize({ width: SIZES[s], withoutEnlargement: true }).webp({ quality: s === 's' ? 78 : 84 }).toBuffer(), tmp = `${file(id, s)}.${process.pid}.tmp`; await writeFile(tmp, out); await rename(tmp, file(id, s)); }
  } finally { busy--; line.shift()?.(); }
}
/** Have both sizes of this picture ready. */
export function prepare(path: string | undefined, /** Someone is waiting to see it. */ soon = false): Promise<void> {
  const id = path?.split('/').pop() ?? ''; if (!urls.has(id) || existsSync(file(id, 'l'))) return Promise.resolve();
  let p = making.get(id); if (!p) making.set(id, p = make(id, soon).finally(() => making.delete(id))); return p;
}
/** Fill the folder from a tar file of pictures shrunk earlier (made by scripts/images.ts), so that a fresh machine needn't shrink them. */
export async function unpack(url: string): Promise<number> {
  const r = await fetch(url, { signal: AbortSignal.timeout(300_000) }); if (!r.ok || !r.body) throw new Error(`status ${r.status}`); mkdirSync(DIR, { recursive: true });
  let have: Buffer[] = [], size = 0, count = 0, now: { name: string; size: number } | undefined;
  const take = (n: number) => { const all = Buffer.concat(have); have = [all.subarray(n)]; size -= n; return all.subarray(0, n); };
  for await (const piece of Readable.fromWeb(r.body as any)) {
    have.push(piece as Buffer); size += (piece as Buffer).length;
    for (;;) {
      if (!now) { if (size < 512) break; const h = take(512); if (!h[0]) continue; now = { name: h.toString('latin1', 0, 100).replace(/\0.*$/s, '').replace(/^\.\//, ''), size: parseInt(h.toString('latin1', 124, 136), 8) || 0 }; }
      const room = Math.ceil(now.size / 512) * 512; if (size < room) break;
      const body = take(room).subarray(0, now.size);
      if (/^[0-9a-f]{14}-[sl]\.webp$/.test(now.name) && !existsSync(DIR + now.name)) { const tmp = `${DIR}${now.name}.${process.pid}.tmp`; await writeFile(tmp, body); await rename(tmp, DIR + now.name); count++; }
      now = undefined;
    }
  }
  return count;
}
export const allPictures = () => [...urls.keys()].map(id => `/img/${id}`);

/** Answer a browser's request for a picture. True if it was one. */
export function serve(path: string, res: ServerResponse): boolean {
  const m = path.match(/^\/img\/([0-9a-f]{14})-([sl])\.webp$/); if (!m) return false;
  const [, id, s] = m as unknown as [string, string, Size], url = urls.get(id);
  if (!url) { res.writeHead(404); res.end(); return true; }
  prepare(`/img/${id}`, true).then(() => { const b = readFileSync(file(id, s)); res.writeHead(200, { 'content-type': 'image/webp', 'content-length': b.length, 'cache-control': 'public, max-age=31536000, immutable', 'access-control-allow-origin': '*' }); res.end(b); })
    .catch(() => { res.writeHead(302, { location: url, 'access-control-allow-origin': '*' }); res.end(); }); // better a heavy picture than none
  return true;
}
