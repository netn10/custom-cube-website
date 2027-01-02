// Measures how fast games run without any of the checks the fuzzer adds. Usage: node scripts/speed.ts [games]
import { Game } from '../engine/game.ts';
import { cards, load } from '../cards/load.ts';
import { defs } from '../engine/lib.ts';
import { randomAnswer, rng } from '../bot/random.ts';
load();
const games = Number(process.argv[2] ?? 30), pool = cards.filter(c => !c.back);
const LAND: Record<string, string> = { W: 'Plains', U: 'Island', B: 'Swamp', R: 'Mountain', G: 'Forest' };
const t0 = performance.now(); let steps = 0, turns = 0;
for (let seed = 1; seed <= games; seed++) {
  const rnd = rng(seed), deck = () => { const cs = [...'WUBRG'].sort(() => rnd() - 0.5).slice(0, 2), fit = pool.filter(c => [...defs.get(`card:${c.name}`)!.colors].every(x => cs.includes(x))); return { name: cs.join(''), cards: [...Array.from({ length: 23 }, () => `card:${fit[Math.floor(rnd() * fit.length)].name}`), ...Array.from({ length: 17 }, (_, i) => `card:${LAND[cs[i % 2]]}`)] }; };
  const g = Game.start([deck(), deck()], seed);
  let n = 0;
  while (!g.over && g.s.turn < 60 && n < 20000) { const t = g.tick(); let r = t.next(); while (!r.done) { n++; r = t.next(randomAnswer(r.value, rnd)); } }
  steps += n; turns += g.s.turn;
}
const s = (performance.now() - t0) / 1000;
console.log(`${games} games, ${turns} turns, ${steps} decisions in ${s.toFixed(1)} s: ${(steps / s).toFixed(0)} decisions/s, ${(s / games * 1000).toFixed(0)} ms per game`);
