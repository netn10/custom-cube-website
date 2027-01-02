// Pictures for basic lands and plain tokens, chosen by scripts/art.ts.
import { existsSync, readFileSync } from 'node:fs';
import { register } from './images.ts';

const low = (s: string) => s.replace(/[‘’]/g, "'").toLowerCase();
/** What tells one plain token from another. "*" stands for a size that isn't fixed. */
export const tokenKey = (name: string, pt: string, colors: Iterable<string>) => `${low(name)}|${pt}|${[...colors].sort().join('')}`;

/** Scryfall's pictures are small already and go to the browser as they are. */
const place = (url: string) => (url.includes('scryfall.io/') ? url : register(url));
const FILE = new URL('../data/art.json', import.meta.url), data: { basics: Record<string, string[]>; tokens: Record<string, string> } = existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : { basics: {}, tokens: {} };
const basics = new Map(Object.entries(data.basics).map(([k, v]) => [k, v.map(place)])), exact = new Map<string, string>(), colored = new Map<string, string>(), named = new Map<string, string>();
for (const [k, url] of Object.entries(data.tokens)) { const [name, , colors] = k.split('|'), at = place(url); exact.set(k, at); if (!colored.has(`${name}|${colors}`)) colored.set(`${name}|${colors}`, at); if (!named.has(name)) named.set(name, at); }

/** One of many printings of a basic land. The same card keeps its printing for the whole match. */
export function basicArt(name: string, card: number, match: number): string | undefined { const all = basics.get(name); return all?.[(Math.imul(card + 1, 2654435761) + match >>> 0) % all.length]; }
/** The closest picture: same size and colors, then same colors, then the same name, then the same kind of creature. */
export function tokenArt(t: { name: string; power?: unknown; toughness?: unknown; colors: Iterable<string>; subs: string[] }): string | undefined {
  const c = [...t.colors].sort().join(''), name = low(t.name), fixed = t.power !== undefined && typeof t.power !== 'object';
  const near = (n: string) => colored.get(`${n}|${c}`) ?? named.get(n);
  return exact.get(tokenKey(t.name, t.power === undefined ? '' : fixed ? `${t.power}/${t.toughness}` : '*', c)) ?? near(name) ?? t.subs.map(s => near(low(s))).find(Boolean);
}
