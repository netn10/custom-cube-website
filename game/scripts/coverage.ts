// Reports which cards the game can't fully play yet. --list prints every line it can't read.
import { defs } from '../engine/lib.ts';
import { cards, load, scripts } from '../cards/load.ts';
load();
const problems = (name: string) => defs.get(`card:${name}`)!.problems ?? [];
const bad = cards.filter(c => problems(c.name).length);
if (process.argv.includes('--list')) for (const c of bad) console.log(`## ${c.name} | ${c.cost ?? ''} | ${c.type}${c.power !== undefined ? ` | ${c.power}/${c.toughness}` : ''}\n${problems(c.name).map(p => `   ${p}`).join('\n')}`);
// Cards that are one unread line away come first when deciding what to teach the compiler next.
if (process.argv.includes('--reasons')) {
  const why = new Map<string, number>();
  for (const c of bad) for (const p of problems(c.name)) { const k = (p.split('  <- ')[1] ?? p).replace(/"(.{0,38}).*/, '$1'); why.set(k, (why.get(k) ?? 0) + 1); }
  for (const [k, n] of [...why].sort((a, b) => b[1] - a[1]).slice(0, 45)) console.log(n, k);
}
console.log(`${cards.length - bad.length} of ${cards.length} cards fully read, ${bad.length} left (${bad.filter(c => problems(c.name).length === 1).length} of them by a single line), ${scripts.size} hand-written`);
