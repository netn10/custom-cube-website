// Tunes the judge's weights by self-play. Each pair of games: nudge every weight a little one way or the other, let
// that version play its mirror image with the same decks from both seats, and lean towards the winner.
// Usage: node scripts/evolve.ts [minutes] [threads]    Continues from bot/trained/judge.json if it exists.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { isMainThread, parentPort, Worker } from 'node:worker_threads';
import { load } from '../cards/load.ts';
import { Game } from '../engine/game.ts';
import { Bot, play } from '../bot/search.ts';
import { judge, START, useRatings, WEIGHTS } from '../bot/judge.ts';
import { randomDecks } from '../bot/decks.ts';
import { rng } from '../bot/random.ts';
load();
const DIR = 'bot/trained', FILE = `${DIR}/judge.json`, ratings = existsSync(`${DIR}/ratings.json`) ? JSON.parse(readFileSync(`${DIR}/ratings.json`, 'utf8')) : {};
useRatings(ratings);
interface Job { seed: number; a: number[]; b: number[] }

if (!isMainThread) {
  parentPort!.on('message', (j: Job) => {
    const decks = randomDecks(rng(j.seed * 977), ratings, 1.5); let win = 0, n = 0;
    for (const seat of [0, 1]) {
      const bot = (w: number[], s: number) => new Bot({ value: judge(w), budget: 24, ahead: true, seed: s }), x = bot(j.a, j.seed), y = bot(j.b, j.seed + 5e5);
      try { const w = play(Game.start(decks, j.seed), seat ? [y, x] : [x, y]); win += w === -1 ? 0.5 : w === seat ? 1 : 0; n++; } catch { /* leave this game out */ }
    }
    parentPort!.postMessage({ win, n });
  });
} else {
  const [minutes = 20, threads = 16] = process.argv.slice(2).map(Number), end = Date.now() + minutes * 60_000, old = existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : { w: [...START], pairs: 0 };
  let w: number[] = old.w, pairs: number = old.pairs, serial = 0; const mean = [...w]; mkdirSync(DIR, { recursive: true });
  const say = (s: string) => { const l = `${new Date().toTimeString().slice(0, 8)} ${s}`; console.log(l); appendFileSync(`${DIR}/judge-log.txt`, `${l}\n`); };
  const rnd = rng(Date.now() % 1e9), workers: { w: Worker; done?: (r: { win: number; n: number } | null) => void; timer?: NodeJS.Timeout }[] = [];
  const spawn = (i: number) => { const k = { w: new Worker(new URL(import.meta.url)) } as (typeof workers)[number]; workers[i] = k; k.w.on('message', m => { clearTimeout(k.timer); k.done?.(m); }); k.w.on('error', e => { say(`worker: ${e.message}`); clearTimeout(k.timer); spawn(i); k.done?.(null); }); };
  for (let i = 0; i < threads; i++) spawn(i);
  const run = (i: number, j: Job) => new Promise<{ win: number; n: number } | null>(done => { const k = workers[i]; k.done = done; k.timer = setTimeout(() => { void k.w.terminate(); spawn(i); done(null); }, 60_000); k.w.postMessage(j); });
  const duel = async (a: number[], b: number[], n: number, seed: number) => { let win = 0, games = 0, at = 0; await Promise.all(workers.map(async (_, i) => { while (at < n) { const r = await run(i, { seed: seed + at++, a, b }); if (r) { win += r.win; games += r.n; } } })); const p = win / games; return `${(p * 100).toFixed(1)}% ± ${(196 * Math.sqrt(p * (1 - p) / games)).toFixed(1)} of ${games}`; };
  let next = Date.now() + 5 * 60_000;
  while (Date.now() < end) {
    const stop = Math.min(end, next);
    await Promise.all(workers.map(async (_, i) => {
      while (Date.now() < stop) {
        const e = WEIGHTS.map(() => (rnd() < 0.5 ? 1 : -1)), r = await run(i, { seed: 9_000_000 + pairs * 3 + serial++ * 7, a: w.map((x, k) => x + e[k] * WEIGHTS[k][2]), b: w.map((x, k) => x - e[k] * WEIGHTS[k][2]) });
        if (!r?.n) continue;
        const step = 0.03 / (1 + pairs / 1500) ** 0.6, d = r.win / r.n - 0.5; pairs++;
        w = w.map((x, k) => x + 2 * step * d * e[k] * WEIGHTS[k][2]);
        for (let k = 0; k < w.length; k++) mean[k] += (w[k] - mean[k]) * 0.002;
      }
    }));
    writeFileSync(FILE, JSON.stringify({ w: w.map(x => +x.toFixed(4)), pairs, names: WEIGHTS.map(x => x[0]) }, null, 1));
    say(`${pairs} pairs; against the starting weights ${await duel(w, START, 150, 77_000_000 + pairs)}`); next = Date.now() + 5 * 60_000;
  }
  WEIGHTS.forEach(([n, s], k) => say(`  ${n}: ${s} -> ${w[k].toFixed(2)}`)); process.exit(0);
}
