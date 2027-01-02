// Shows how the compiler reads a line. Usage: node scripts/try.ts "text" ["text"...]
import { instructions, line, normalize } from '../engine/compile.ts';
import { load } from '../cards/load.ts';
load();
for (const t of process.argv.slice(2)) { const s = normalize(t, ''); for (const [k, f] of [['instructions', instructions], ['ability', line]] as const) try { console.log(k, JSON.stringify(f(s, ''))); } catch (e) { console.log(k, 'x', (e as Error).message.slice(0, 120)); } }
