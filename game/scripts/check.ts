// Lists hand-written fixes that never matched a line, and cards of a batch that still can't be read. Usage: node scripts/check.ts cards/batch3.ts
import { readFileSync } from 'node:fs';
import { defs } from '../engine/lib.ts';
import { cards, load, scripts } from '../cards/load.ts';
load();
const text = process.argv[2] ? readFileSync(process.argv[2], 'utf8') : '';
for (const [name, s] of scripts) {
  if (text && !text.includes(`fix('${name}'`) && !text.includes(`fix("${name}"`)) continue;
  for (const k of Object.keys(s.lines ?? {})) if (!s.used?.has(k)) console.log(`UNUSED  ${name}: "${k}"`);
  const d = defs.get(`card:${name}`) ?? [...defs.values()].find(x => x.name === name && x.key.includes('#'));
  if (!d) console.log(`NO CARD ${name}`);
  for (const p of (defs.get(`card:${name}`)?.problems ?? [])) console.log(`UNREAD  ${name}: ${p}`);
}
void cards;
