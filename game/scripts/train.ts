// Trains the bot by playing against itself. Each round: play many games, learn from who won, and keep the new
// network only if it beats the old one. Also works out how good each card is, for drafting and deck building.
// Usage: node scripts/train.ts [rounds] [games a round] [threads]    Continues from bot/trained/best.json if it exists.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { isMainThread, parentPort, Worker } from 'node:worker_threads';
import { load } from '../cards/load.ts';
import { Game } from '../engine/game.ts';
import { play } from '../bot/search.ts';
import { makePlayer } from '../bot/players.ts';
import { encode, type Encoded } from '../bot/features.ts';
import { Net, type Sample } from '../bot/net.ts';
import { randomDecks, type Ratings } from '../bot/decks.ts';
import { rng } from '../bot/random.ts';
import { serialize } from 'node:v8';
load();
const DIR = 'bot/trained', BEST = `${DIR}/best.json`, RATINGS = `${DIR}/ratings.json`;
interface Job { seed: number; one: string; two: string; slip: number; ratings: Ratings; noise: number; record: boolean; seat?: number }
interface Done { winner: number; turns: number; path: [Encoded, number][][]; drawn: string[][]; error?: string }

if (!isMainThread) {
  parentPort!.on('message', (j: Job) => {
    const rnd = rng(j.seed * 7907 + 13), g = Game.start(randomDecks(rng(j.seed * 977), j.ratings, j.noise), j.seed), path: Done['path'] = [[], []];
    const bots = [makePlayer(`${j.one}+`, j.seed), makePlayer(`${j.two}+`, j.seed + 5e5)] as any[];
    for (const b of bots) if ('slip' in b) b.slip = j.slip;
    const seats: [any, any] = j.seat ? [bots[1], bots[0]] : [bots[0], bots[1]];
    // Learn from the positions the bot judges its moves by: with look-ahead, those are after the opponent's next turn.
    if (j.record) seats.forEach((b, p) => { b.record = (h: Game, v: number) => { if (rnd() < 0.45) path[p].push([encode(h, p), v]); }; });
    try {
      const winner = play(g, seats);
      const drawn: string[][] = [[], []];
      if (j.record) for (const o of Object.values(g.s.objs)) if (!o.token && o.orig.startsWith('card:') && o.zone !== 'library' && o.zone !== 'gone' && o.zone !== 'outside') drawn[o.owner].push(o.orig.slice(5));
      parentPort!.postMessage({ winner, turns: g.s.turn, path, drawn } satisfies Done);
    } catch (e) { parentPort!.postMessage({ winner: -1, turns: 0, path: [[], []], drawn: [[], []], error: (e as Error).stack?.split('\n').slice(0, 3).join(' ') } satisfies Done); }
  });
} else await main();

async function main() {
  const [rounds = 6, games = 2400, threads = 16] = process.argv.slice(2).map(Number);
  mkdirSync(DIR, { recursive: true });
  const say = (s: string) => { const line = `${new Date().toTimeString().slice(0, 8)} ${s}`; console.log(line); appendFileSync(`${DIR}/log.txt`, `${line}\n`); };

  /** Hand out games to workers; a worker that gets stuck is replaced and its game skipped. */
  const playAll = (jobs: Job[]) => new Promise<(Done | null)[]>(finish => {
    const out: (Done | null)[] = Array(jobs.length).fill(null); let next = 0, open = 0, stuck = 0;
    const start = () => {
      const w = new Worker(new URL(import.meta.url)); let at = -1, timer: NodeJS.Timeout; open++;
      const close = () => { clearTimeout(timer); void w.terminate(); if (!--open) { if (stuck) say(`  ${stuck} games got stuck and were skipped`); finish(out); } };
      const give = () => {
        clearTimeout(timer);
        if (next >= jobs.length) { close(); return; }
        at = next++; w.postMessage(jobs[at]);
        timer = setTimeout(() => { stuck++; say(`  stuck: seed ${jobs[at].seed}`); if (next < jobs.length) start(); close(); }, 45_000);
      };
      w.on('message', (d: Done) => { out[at] = d; give(); }); w.on('error', e => { say(`  worker error: ${e.message}`); if (next < jobs.length) start(); close(); });
      give();
    };
    for (let i = 0; i < Math.min(threads, jobs.length); i++) start();
  });
  const duel = async (one: string, two: string, pairs: number, seed: number, ratings: Ratings) => {
    const jobs = Array.from({ length: pairs * 2 }, (_, i): Job => ({ seed: seed + (i >> 1), one, two, slip: 0, ratings, noise: 1, record: false, seat: i & 1 }));
    const r = await playAll(jobs); let win = 0, n = 0;
    r.forEach((d, i) => { if (!d || d.error) return; n++; win += d.winner === -1 ? 0.5 : d.winner === jobs[i].seat ? 1 : 0; });
    return { rate: win / n, n };
  };
  const pct = (d: { rate: number; n: number }) => `${(d.rate * 100).toFixed(1)}% ± ${(196 * Math.sqrt((d.rate * (1 - d.rate)) / d.n)).toFixed(1)} of ${d.n}`;

  const countFile = `${DIR}/counts.json`;
  const counts: Record<string, [number, number]> = existsSync(countFile) ? JSON.parse(readFileSync(countFile, 'utf8')) : {};
  /** How much more often a deck wins when it draws this card, pulled towards 0 while there are few games. */
  const rate = (): Ratings => Object.fromEntries(Object.entries(counts).map(([k, [w, n]]) => [k, +(((w - n / 2) / (n + 60)) * 10).toFixed(3)]));
  let champion = existsSync(BEST) ? BEST : 'hand', round = existsSync(`${DIR}/log.txt`) ? (readFileSync(`${DIR}/log.txt`, 'utf8').match(/round \d+:/g)?.length ?? 0) : 0;
  let latest = champion; let memory: Sample[][] = [], unseen: Sample[][] = [];
  for (let k = 0; k < rounds; k++) {
    round++;
    const t0 = Date.now(), ratings = rate(), seed = round * 1_000_000;
    const jobs = Array.from({ length: games }, (_, i): Job => ({ seed: seed + i, // The newest network always plays, accepted or not: only its own games can show it which of its new ideas lose.
      one: i % 4 ? latest : champion, two: i % 4 === 3 ? latest : i % 8 === 1 ? 'hand' : champion, slip: 0.1, ratings, noise: i % 3 ? 1.5 : 4, record: true, seat: i & 1 }));
    const played = await playAll(jobs), fresh: Sample[] = [], held: Sample[] = [], errors = new Map<string, number>(); let turns = 0, n = 0;
    const lambda = 1;
    for (const d of played) {
      if (!d) continue;
      if (d.error) { errors.set(d.error, (errors.get(d.error) ?? 0) + 1); continue; }
      n++; turns += d.turns;
      for (const p of [0, 1]) {
        let goal = d.winner === -1 ? 0.5 : d.winner === p ? 1 : 0;
        for (const name of d.drawn[p]) { const c = (counts[name] ??= [0, 0]); c[0] += goal; c[1]++; }
        for (let i = d.path[p].length - 1; i >= 0; i--) { const [x, v] = d.path[p][i]; (n % 12 ? fresh : held).push({ x, y: goal }); goal = lambda * goal + (1 - lambda) * v; }
      }
    }
    for (const [e, c] of errors) say(`  ${c} games crashed: ${e}`);
    const t1 = Date.now();
    if (process.env.KEEP) { writeFileSync(process.env.KEEP, serialize({ fresh, held })); say(`kept ${fresh.length} + ${held.length} positions`); return; }
    memory = [...memory, fresh].slice(-10); unseen = [...unseen, held].slice(-10);
    // Learn from scratch on the last few rounds: quick enough, and it never gets stuck in an old habit.
    const net = new Net(), data = memory.flat();
    net.train(data, { epochs: 4, lr: 3e-4, drop: 0.8, embDecay: 5, held: unseen.flat() });
    const t2 = Date.now(), file = `${DIR}/round${round}.json`, test = net.test(held);
    net.save(file, { round, games: n, samples: data.length }); latest = file;
    const vs = await duel(file, champion, 200, seed + 500_000, ratings), base = champion === 'hand' ? vs : await duel(file, 'hand', 100, seed + 700_000, ratings);
    const better = vs.rate > 0.52;
    say(`round ${round}: ${n} games, ${(turns / n).toFixed(1)} turns, ${data.length} positions; picks the winner ${(test.right * 100).toFixed(1)}%; against the champion ${pct(vs)}; against hand ${pct(base)}; ${better ? 'NEW CHAMPION' : 'champion stays'} (play ${((t1 - t0) / 1000).toFixed(0)} s, learn ${((t2 - t1) / 1000).toFixed(0)} s, test ${((Date.now() - t2) / 1000).toFixed(0)} s)`);
    if (better) { net.save(BEST, { round }); champion = BEST; }
    writeFileSync(countFile, JSON.stringify(counts)); writeFileSync(RATINGS, JSON.stringify(rate()));
  }
}
