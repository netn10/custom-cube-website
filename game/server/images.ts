// Small copies of the card pictures. The originals are about 4.5 MB each, far too heavy for a table full of cards,
// so each one is fetched once, shrunk to two sizes, and kept in data/images.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { rename, writeFile } from 'node:fs/promises';
import type { ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const DIR = fileURLToPath(new URL('../data/images/', import.meta.url)), SIZES = { s: 360, l: 744 } as const;
const JOBS = Number(process.env.IMAGE_JOBS) || 6; // pictures fetched and shrunk at once
type Size = keyof typeof SIZES;
const urls = new Map<string, string>();
/** The address of a picture on this server: "/img/<id>", to which the browser adds "-s.webp" or "-l.webp". */
export function register(url: string): string { const id = createHash('sha1').update(url).digest('hex').slice(0, 14); urls.set(id, url); return `/img/${id}`; }

const file = (id: string, s: Size) => `${DIR}${id}-${s}.webp`, making = new Map<string, Promise<void>>(), line: (() => void)[] = []; let busy = 0;
sharp.cache(false); sharp.concurrency(1);
async function make(id: string) {
  if (busy >= JOBS) await new Promise<void>(r => line.push(r)); busy++;
  try {
    const r = await fetch(urls.get(id)!, { signal: AbortSignal.timeout(60_000) }); if (!r.ok) throw new Error(`status ${r.status}`);
    const raw = Buffer.from(await r.arrayBuffer()); mkdirSync(DIR, { recursive: true });
    for (const s of Object.keys(SIZES) as Size[]) { const out = await sharp(raw).resize({ width: SIZES[s], withoutEnlargement: true }).webp({ quality: s === 's' ? 78 : 84 }).toBuffer(), tmp = `${file(id, s)}.${process.pid}.tmp`; await writeFile(tmp, out); await rename(tmp, file(id, s)); }
  } finally { busy--; line.shift()?.(); }
}
/** Have both sizes of this picture ready. */
export function prepare(path: string | undefined): Promise<void> {
  const id = path?.split('/').pop() ?? ''; if (!urls.has(id) || existsSync(file(id, 'l'))) return Promise.resolve();
  let p = making.get(id); if (!p) making.set(id, p = make(id).finally(() => making.delete(id))); return p;
}
export const allPictures = () => [...urls.keys()].map(id => `/img/${id}`);

/** Answer a browser's request for a picture. True if it was one. */
export function serve(path: string, res: ServerResponse): boolean {
  const m = path.match(/^\/img\/([0-9a-f]{14})-([sl])\.webp$/); if (!m) return false;
  const [, id, s] = m as unknown as [string, string, Size], url = urls.get(id);
  if (!url) { res.writeHead(404); res.end(); return true; }
  prepare(`/img/${id}`).then(() => { const b = readFileSync(file(id, s)); res.writeHead(200, { 'content-type': 'image/webp', 'content-length': b.length, 'cache-control': 'public, max-age=31536000, immutable', 'access-control-allow-origin': '*' }); res.end(b); })
    .catch(() => { res.writeHead(302, { location: url, 'access-control-allow-origin': '*' }); res.end(); }); // better a heavy picture than none
  return true;
}
