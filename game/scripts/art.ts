// Chooses pictures for what the cube's own files don't picture: basic lands and the plain tokens cards describe
// ("a 1/1 white Soldier"). The cube's own token pictures come first, then Scryfall's. Writes data/art.json.
// Usage: node scripts/art.ts   Run it again after changing the cube.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { load, tokens as drawn } from '../cards/load.ts';
import { defs } from '../engine/lib.ts';
import { tokenKey } from '../server/art.ts';
load();
interface Want { name: string; type: string; colors: string; pt: string }
const wants = new Map<string, Want>(), num = (v: any) => (v === undefined || typeof v === 'object' ? '' : String(v));
const add = (t: any) => { if (!t?.name || /^(Emblem|Game)$/.test(t.name)) return; const colors = [...(t.colors ?? [])].join(''), pt = t.power === undefined ? '' : num(t.power) === '' || num(t.toughness) === '' ? '*' : `${num(t.power)}/${num(t.toughness)}`, w = { name: t.name, type: t.type ?? '', colors, pt }; wants.set(tokenKey(w.name, w.pt, colors), w); };
// Tokens in compiled rules, wherever they are nested.
const seen = new Set<any>(), walk = (v: any) => { if (!v || typeof v !== 'object' || seen.has(v)) return; seen.add(v); if (v.token && typeof v.token === 'object') add(v.token); for (const x of Object.values(v)) walk(x); };
for (const d of defs.values()) walk(d);
// And in cards written by hand.
for (const f of readdirSync('cards').filter(x => x.endsWith('.ts'))) for (const m of readFileSync(`cards/${f}`, 'utf8').matchAll(/token\([^,()]+, '([^']+)', '([^']+)', '([WUBRG]*)', (-?\d+|[^,]+), (-?\d+|[^,)]+)/g)) add({ name: m[1], type: m[2], colors: m[3].split(''), power: /^-?\d+$/.test(m[4]) ? m[4] : {}, toughness: /^-?\d+$/.test(m[5]) ? m[5] : {} });
add({ name: 'Orc Army', type: 'Creature — Orc Army', colors: ['B'], power: '0', toughness: '0' });

// The cube's own pictures: "1/1 blue and black Faerie" is the same token as a Faerie with that size and those colors.
interface Pic { name: string; pt: string; colors: string; kinds: string[]; image: string }
const sort = (c: Iterable<string>) => [...c].sort().join(''), low = (x: string) => x.replace(/[‘’]/g, "'").toLowerCase(), kindsOf = (type: string) => (type.split(/—|\/\//)[1] ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean);
const own: Pic[] = drawn.filter(t => t.image).map(t => ({ name: low(t.name.replace(/^\S+\/\S+ /, '').replace(/^(?:(?:white|blue|black|red|green|colorless|and) )+/, '').replace(/: X$/, '')), pt: t.power === undefined ? '' : `${t.power}/${t.toughness}`, colors: sort(t.colors ?? []), kinds: kindsOf(t.type), image: t.image! }));

const ask = async (q: string, unique: string): Promise<any[]> => {
  const all: any[] = []; let url: string | undefined = `https://api.scryfall.com/cards/search?${new URLSearchParams({ q, unique, order: 'released' })}`;
  while (url) { await new Promise(r => setTimeout(r, 150)); const r: Response = await fetch(url, { headers: { 'User-Agent': 'CubeArt/1.0', Accept: 'application/json' } }); if (!r.ok) throw new Error(`Scryfall answered ${r.status} for ${q}`); const j: any = await r.json(); all.push(...j.data); url = j.has_more ? j.next_page : undefined; }
  return all;
};
const basics: Record<string, string[]> = {};
for (const name of ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest']) {
  const all = (await ask(`!"${name}" t:basic lang:en game:paper is:hires -is:funny -is:oversized`, 'art')).map(c => c.image_uris?.large).filter(Boolean) as string[];
  basics[name] = all.sort(() => Math.random() - 0.5).slice(0, 60); console.log(`${name}: ${basics[name].length} of ${all.length} printings`);
}
const pool: Pic[] = (await ask('t:token lang:en -is:funny -t:emblem -t:dungeon', 'art')).flatMap(c => (c.card_faces?.[0]?.image_uris ? c.card_faces : [{ ...c, ...c.card_faces?.[0], image_uris: c.image_uris }]).map((f: any) => ({
  name: low(f.name ?? ''), pt: f.power === undefined ? '' : `${f.power}/${f.toughness}`, colors: sort(f.colors ?? c.colors ?? []), kinds: kindsOf(f.type_line ?? c.type_line ?? ''), image: f.image_uris?.large })).filter((x: Pic) => x.image && x.name));
console.log(pool.length, 'token pictures at Scryfall');

const pictures: Record<string, string> = {}, put = (p: Pic) => { pictures[tokenKey(p.name, p.pt, p.colors)] ??= p.image; }; own.forEach(put); pool.forEach(put);
for (const w of wants.values()) {
  const key = tokenKey(w.name, w.pt, w.colors), name = low(w.name), colors = sort(w.colors), kinds = kindsOf(w.type), last = kinds.at(-1);
  if (pictures[key] || basics[w.name]) continue;
  const all = (k: string[]) => k.every(x => kinds.includes(x)) && k.length === kinds.length, tries: [string, Pic[], (p: Pic) => boolean][] = [
    ['the cube’s, same name', own, p => p.name === name || name.startsWith(p.name + ':')], ['same name and colors', pool, p => p.name === name && p.colors === colors], ['same name', pool, p => p.name === name],
    ['the cube’s, same kind and colors', own, p => p.name === last && p.colors === colors], ['same kinds and colors', pool, p => all(p.kinds) && p.colors === colors], ['same kind and colors', pool, p => p.kinds.includes(last!) && p.colors === colors], ['same kind', pool, p => p.kinds.includes(last!)], ['the cube’s, same kind', own, p => p.kinds.includes(last!)]];
  const hit = tries.map(([how, from, ok]) => ({ how, p: from.filter(ok).sort((a, b) => +(b.colors === colors) - +(a.colors === colors))[0] })).find(x => x.p);
  if (hit) pictures[key] = hit.p.image; console.log(hit ? `${key}: ${hit.how} (${hit.p.name} ${hit.p.pt} ${hit.p.colors})` : `NO PICTURE ${key}`);
}
writeFileSync('data/art.json', JSON.stringify({ basics, tokens: pictures }, null, 1)); console.log(wants.size, 'tokens in the cube’s rules,', Object.keys(pictures).length, 'pictures in all');
