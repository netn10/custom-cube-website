// Builds the definition of every card and token: compiled rules text, or a hand-written script.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Ab, Condition, Def } from '../engine/types.ts';
import { BASIC_LAND_TYPES, defs, makeDef, type RawCard } from '../engine/lib.ts';
import { compile, line, normalize } from '../engine/compile.ts';
import { buildWilderness } from './functions.ts';
import { patch, scripts } from './script.ts';
import './batch1.ts';
import './batch2.ts';
import './batch3.ts';
import { NERFED } from './batch4.ts';
import './batch5.ts';
import './batch6.ts';
import './batch7.ts';
import './tokens.ts';
import './ask.ts';
import { extras } from './extras.ts';

export interface CardData extends RawCard { id: string; face?: string; back?: boolean; rarity: string; archetypes: string[] }
export { scripts };

const DATA = join(import.meta.dirname, '..', 'data');
const read = <T>(file: string): T => JSON.parse(readFileSync(join(DATA, file), 'utf8'));
export const cards = read<CardData[]>('cards.json');
export const tokens = read<RawCard[]>('tokens.json');

const ROMAN: Record<string, number> = { I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6 };
const when = (ab: Ab, iff: Condition): Ab => {
  // Keywords can't carry a condition, so they become "this has <keyword>".
  if (ab.k === 'kw') return { k: 'static', affects: { ref: 'this' }, mod: { kw: { [ab.kw!]: 1 } }, iff };
  return { ...ab, iff: ab.iff ? { all: [ab.iff, iff] } : iff };
};

/** The abilities of one face, half or door. */
function face(name: string, type: string, text: string): { abilities: Ab[]; problems: string[] } {
  const spell = /Instant|Sorcery/.test(type);
  const lines = patch(name, normalize(text, name)).split('\n').map(l => l.trim()).filter(Boolean);
  const abilities: Ab[] = [], problems: string[] = [];
  let iff: Condition | undefined, chunk: string[] = [];
  const flush = () => {
    if (!chunk.length) return;
    const c = compile(name, chunk.join('\n'), spell);
    abilities.push(...(iff ? c.abilities.map(a => when(a, iff!)) : c.abilities));
    problems.push(...c.problems);
    chunk = [];
  };
  for (const l of lines) {
    let m: RegExpMatchArray | null;
    if ((m = l.match(/^LEVEL (\d+)(?:-(\d+)|\+)$/))) {
      flush();
      iff = { all: [{ amt: [{ v: 'counters:level' }, '>=', Number(m[1])] }, ...(m[2] ? [{ amt: [{ v: 'counters:level' }, '<=', Number(m[2])] }] : [])] };
    } else if (iff && (m = l.match(/^(\d+)\/(\d+)$/))) abilities.push({ k: 'static', affects: { ref: 'this' }, mod: { setPT: [Number(m[1]), Number(m[2])] }, iff });
    else if (/Class/.test(type) && (m = l.match(/^(.+): Level (\d)$/))) {
      flush();
      const n = Number(m[2]);
      abilities.push({ k: 'act', cost: { mana: m[1] }, sorcery: true, iff: { amt: [{ v: 'mem:level' }, '=', n === 2 ? 0 : n - 1] }, do: [{ op: 'call', fn: 'classLevel', args: { n } }], text: l });
      iff = { amt: [{ v: 'mem:level' }, '>=', n] };
    } else if (/Saga/.test(type) && (m = l.match(/^((?:[IV]+)(?:, [IV]+)*) — (.+)$/))) {
      flush();
      try {
        for (const roman of m[1].split(', ')) {
          const n = ROMAN[roman];
          for (const ab of line(`When ~ enters, ${m[2][0].toLowerCase()}${m[2].slice(1)}`, name)) abilities.push({ ...ab, on: 'lore', when: { self: true, n: ['=', n] }, args: { chapter: n }, text: m[2] });
        }
      } catch (e) { problems.push(`${l}  <- ${(e as Error).message}`); }
    } else chunk.push(l);
  }
  flush();
  return { abilities, problems };
}

interface Part { name: string; cost: string; type: string; text: string }

/** Split cards, Rooms and adventures: the separately castable pieces. `main` is the rest of the card. */
function pieces(c: CardData): { parts: Part[]; main: string } | null {
  const text = c.text ?? '', types = c.type.split(' // ');
  if (c.name.includes(' // ')) {
    const names = c.name.split(' // '), costs = (c.cost ?? '').split(' // ');
    const parts: Part[] = names.map((name, i) => ({ name, cost: costs.length > 1 ? costs[i] : '', type: types[i] ?? types[0], text: '' }));
    let at = -1;
    for (const l of text.split('\n')) {
      const i = names.findIndex(n => l === n || (l.startsWith(`${n} {`) && /^(\{[^}]+\})+$/.test(l.slice(n.length + 1))));
      if (i >= 0) { at = i; if (l !== names[i]) parts[i].cost = l.slice(names[i].length + 1); } else if (l !== '//' && !/^Fuse\b/.test(l) && at >= 0) parts[at].text += `${l}\n`;
    }
    return { parts, main: /^Fuse\b/m.test(text) ? 'Fuse' : '' };
  }
  if (c.name === 'Class Room Adventure') { // three parts on one card
    const parts: Part[] = [];
    for (const l of text.split('\n')) {
      const m = l.match(/^(Class|Room|Adventure) ((?:\{[^}]+\})+)$/);
      if (m) parts.push({ name: m[1], cost: m[2], type: m[1] === 'Adventure' ? 'Sorcery — Adventure' : c.type, text: '' });
      else if (parts.length && l !== 'Sorcery — Adventure' && l !== '—') parts[parts.length - 1].text += `${l}\n`;
    }
    return { parts, main: '' };
  }
  const adventure = text.match(/^(.+?) ((?:\{[^}]+\})+)\n((?:Instant|Sorcery) — Adventure)\n([\s\S]+?)\n—\n([\s\S]*)$/);
  if (adventure) return { parts: [{ name: adventure[1], cost: adventure[2], type: adventure[3], text: adventure[4] }], main: adventure[5] };
  return null;
}

/** Work out a definition. Keeps going when text can't be read, and says so in `problems`. */
export function define(key: string, c: CardData | (RawCard & Partial<CardData>)): Def {
  const s = scripts.get(c.name), split = pieces(c as CardData);
  const got = s?.abilities ? { abilities: s.abilities, problems: [] } : face(c.name, c.type, split ? split.main.replace(/^Fuse\b.*$/m, '') : c.text ?? '');
  const d = makeDef(key, { ...c, cost: split && c.name.includes(' // ') ? '' : c.cost }, got.abilities);
  d.problems = got.problems;
  if (split) {
    if (split.main === 'Fuse') d.abilities.push({ k: 'kw', kw: 'fuse' });
    d.parts = split.parts.map((p, i) => {
      const ps = scripts.get(p.name), part = ps?.abilities ? { abilities: ps.abilities, problems: [] } : face(p.name, p.type, p.text);
      const room = /Room/.test(c.type);
      if (!s?.abilities) d.problems!.push(...part.problems);
      const pd = makeDef(`${key}#${i}`, { ...c, name: p.name, cost: p.cost, type: p.type, text: p.text, colors: [] }, room ? part.abilities.map(a => (a.on === 'unlock' ? { ...a, when: { ...a.when, is: { part: i } } } : a)) : part.abilities);
      defs.set(pd.key, pd);
      return pd;
    });
    if (/Room/.test(c.type)) for (const set of subsets(d.parts.length)) {
      const open = set.map(i => d.parts![i]);
      defs.set(`${key}#doors:${set.join('')}`, { ...d, key: `${key}#doors:${set.join('')}`, name: open.map(x => x.name).join(' // ') || c.name, abilities: open.flatMap(x => x.abilities) });
    }
  }
  return d;
}
const subsets = (n: number) => Array.from({ length: 1 << n }, (_, bits) => Array.from({ length: n }, (_, i) => i).filter(i => bits & (1 << i)));

let loaded = false;
export function load(): void {
  if (loaded) return;
  loaded = true;
  for (const [land, color] of Object.entries(BASIC_LAND_TYPES)) defs.set(`card:${land}`, makeDef(`card:${land}`, { name: land, type: `Basic Land — ${land}`, text: `({T}: Add {${color}}.)` }));
  for (const t of tokens) defs.set(`token:${t.name}`, { ...define(`token:${t.name}`, t), token: true });
  defs.set('token:Verdani Shieldmate', { ...defs.get('token:Vernadi Shieldmate')!, key: 'token:Verdani Shieldmate', name: 'Verdani Shieldmate' }); // the card and its token spell it differently
  for (const c of cards) defs.set(`card:${c.name}`, define(`card:${c.name}`, c));
  NERFED.push(...cards.filter(c => /nerf/i.test(c.image ?? '') && !c.back).map(c => `card:${c.name}`));
  for (const x of extras) defs.set(`extra:${x.name}`, define(`extra:${x.name}`, x));
  buildWilderness(cards.find(c => c.name === "Baldur's Gate Wilderness")?.text ?? '');
  for (const c of cards) if (c.face && defs.has(`card:${c.face}`)) { const d = defs.get(`card:${c.name}`)!; d.back = `card:${c.face}`; d.isBack = !!c.back; }
}
