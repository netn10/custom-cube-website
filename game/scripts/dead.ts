// Finds abilities that can never do anything: rules the engine doesn't read, and events nothing announces.
import { readFileSync, readdirSync } from 'node:fs';
import { defs } from '../engine/lib.ts';
import { load } from '../cards/load.ts';
load();
const src = ['engine', 'cards'].flatMap(d => readdirSync(d).map(f => readFileSync(`${d}/${f}`, 'utf8'))), engine = readdirSync('engine').map(f => readFileSync(`engine/${f}`, 'utf8')).join('\n'), all = src.join('\n');
const read = new Set([...engine.matchAll(/(?:rules|rulesFor|own|rules\.get|rules\.has)\('([^']+)'/g), ...engine.matchAll(/rule === '([^']+)'/g)].map(m => m[1]));
const said = new Set([...all.matchAll(/\be: '([^']+)'/g)].map(m => m[1]));
for (const s of ['untap', 'upkeep', 'draw', 'main1', 'combat', 'attack', 'block', 'firstDamage', 'damage', 'endCombat', 'main2', 'end', 'cleanup']) said.add(`step:${s}`);
for (const d of ['day', 'night']) said.add(`became:${d}`);
const bad = new Map<string, Set<string>>(), note = (k: string, c: string) => bad.set(k, (bad.get(k) ?? new Set()).add(c));
const kws = new Set<string>();
const visit = (v: any, card: string) => {
  if (!v || typeof v !== 'object') return;
  if (v.k === 'static' && v.rule && !read.has(v.rule)) note(`rule ${v.rule}`, card);
  if (v.op === 'rule' && !read.has(v.rule)) note(`rule ${v.rule}`, card);
  if (v.k === 'trig' && v.on && !said.has(v.on)) note(`event ${v.on}`, card);
  if (v.k === 'kw') kws.add(v.kw);
  for (const x of Object.values(v)) visit(x, card);
};
for (const d of defs.values()) visit(d.abilities, d.name);
for (const k of kws) if (!all.includes(`kw.${k}`) && !all.includes(`kw['${k}']`) && !all.includes(`'${k}')`) && !new RegExp(`kw === '${k}'|\\['${k}'|^\\s+(?:'${k}'|${k}): `, 'm').test(all)) note(`keyword ${k}`, [...defs.values()].find(d => JSON.stringify(d.abilities).includes(`"kw":"${k}"`))!.name);
for (const [k, c] of bad) console.log(`${k}: ${[...c].slice(0, 6).join(', ')}`);
// Filters that ask for a type nothing has, usually a misread name.
const types = new Set<string>(['Permanent', 'Basic', 'Legendary', 'Snow']);
for (const d of defs.values()) for (const t of [...d.types, ...d.subs, ...d.supers]) types.add(t);
const words = new Map<string, Set<string>>();
const walk = (v: any, card: string, key = '') => {
  if (Array.isArray(v)) { if (['all', 't', 'not'].includes(key)) for (const t of v) if (typeof t === 'string' && !types.has(t)) words.set(t, (words.get(t) ?? new Set()).add(card)); v.forEach(x => walk(x, card)); return; }
  if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, card, k);
};
for (const d of defs.values()) walk(d.abilities, d.name);
for (const [w, c] of words) console.log(`type "${w}" exists on no card: ${[...c].join(', ')}`);
// "~" stands for the card's own name in rules text; left inside an ability it matches nothing.
const tilde = (v: any, card: string): void => { if (typeof v === 'string') { if (v.includes('~')) console.log(`"~" left in ${card}: ${v}`); } else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) if (!['text', 'prompt', 'key', 'why'].includes(k)) tilde(x, card); };
for (const d of defs.values()) tilde(d.abilities, d.name);
