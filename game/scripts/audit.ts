// Prints cards next to what the engine understood, to compare by eye.
// Usage: node scripts/audit.ts [how many] [seed] | node scripts/audit.ts "Card Name"...
import { readFileSync } from 'node:fs';
import { defs } from '../engine/lib.ts';
import { load } from '../cards/load.ts';
import { rng } from '../bot/random.ts';
load();
const cards = JSON.parse(readFileSync('data/cards.json', 'utf8')), args = process.argv.slice(2);
const rnd = rng(Number(args[1] ?? 1)), named = args.length && !/^\d+$/.test(args[0]);
const pick = named ? cards.filter((c: any) => args.includes(c.name)) : cards.map((c: any) => [rnd(), c]).sort((a: any, b: any) => a[0] - b[0]).slice(0, Number(args[0] ?? 20)).map((x: any) => x[1]);
const brief = (a: any) => { const { text, key, kind, ...rest } = a; return JSON.stringify(rest, (k, v) => (k === 'prompt' || k === 'text' ? undefined : v)).replace(/"(\w+)":/g, '$1:').replace(/"/g, ''); };
for (const c of pick) {
  console.log(`## ${c.name} ${c.cost ?? ''} ${c.type} ${c.power ? `${c.power}/${c.toughness}` : ''}\n${c.text.replace(/\s*\([^)]*\)/g, '')}`);
  let d: any = defs.get(`card:${c.name}`); for (const x of [d, d.back, ...(d.parts ?? [])].filter((x, i, l) => x?.abilities && l.indexOf(x) === i)) for (const a of x.abilities) console.log('  >', brief(a));
}
