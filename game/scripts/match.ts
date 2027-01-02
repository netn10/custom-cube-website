// Lets two bots play each other. Every pair of decks is played twice with the seats swapped, so neither bot gets the better decks.
// Usage: node scripts/match.ts [bot] [bot] [pairs] [threads]   bots: random, hand, or a network file; add @60 for a bigger budget
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { load } from '../cards/load.ts';
import { Game } from '../engine/game.ts';
import { play } from '../bot/search.ts';
import { makePlayer } from '../bot/players.ts';
import { randomDecks } from '../bot/decks.ts';
import { rng } from '../bot/random.ts';
load();
const a = workerData ?? { one: process.argv[2] ?? 'hand', two: process.argv[3] ?? 'random', pairs: Number(process.argv[4] ?? 24), first: 1 };
if (!isMainThread) {
  for (let i = a.first; i < a.first + a.pairs; i++) {
    const decks = randomDecks(rng(i * 977), {}, 1);
    for (const seat of [0, 1]) {
      parentPort!.postMessage({ start: `deck pair ${i} seat ${seat}` });
      const t0 = Date.now(), g = Game.start(decks, i), players = [makePlayer(a.one, i), makePlayer(a.two, i + 5e5)];
      let w = -1, err = ''; try { w = play(g, (seat ? [players[1], players[0]] : players) as any); } catch (e) { err = (e as Error).stack!.split('\n').slice(0, 3).join(' '); }
      parentPort!.postMessage({ win: w === -1 ? 0.5 : w === seat ? 1 : 0, ms: Date.now() - t0, turns: g.s.turn, sims: players.map(p => (p as any).sims ?? 0), err });
    }
  }
} else {
  const threads = Math.min(Number(process.argv[5] ?? 14), a.pairs), out: any[] = [], t0 = Date.now();
  await Promise.all(Array.from({ length: threads }, (_, i) => new Promise<void>((ok, bad) => {
    const from = Math.floor((i * a.pairs) / threads), to = Math.floor(((i + 1) * a.pairs) / threads);
    const w = new Worker(new URL(import.meta.url), { workerData: { ...a, first: from + 1, pairs: to - from } }); let now = '', timer: NodeJS.Timeout;
    const watch = () => { clearTimeout(timer); timer = setTimeout(() => { console.log(`STUCK for 40 s: ${now}`); w.terminate(); }, 40_000); };
    watch(); w.on('message', m => { watch(); if (m.start) now = m.start; else out.push(m); }); w.on('error', bad); w.on('exit', () => { clearTimeout(timer); ok(); });
  })));
  const n = out.length, avg = (f: (x: any) => number) => out.reduce((s, x) => s + f(x), 0) / n, p = avg(x => x.win);
  for (const e of new Set(out.filter(x => x.err).map(x => x.err))) console.log('ERROR', e);
  console.log(`${a.one} wins ${(p * 100).toFixed(1)}% ± ${(196 * Math.sqrt(p * (1 - p) / n)).toFixed(1)} against ${a.two}: ${n} games, ${avg(x => x.turns).toFixed(1)} turns, ${(avg(x => x.ms) / 1000).toFixed(1)} s a game, ${avg(x => x.sims[0]).toFixed(0)} tries a game, ${((Date.now() - t0) / 1000).toFixed(0)} s in all`);
}
