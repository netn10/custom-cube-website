// Trains the judge's weights on "what if". While the bot plays itself, some decisions are stopped and two of the
// choices are played out to the end by quick rules, from the same spot with the same luck. Where one choice wins and the
// other loses, the weights learn to like what the winning one had more of. (Fitting to who won whole games was tried
// first: it named winners better and played much worse, because what winners have is often not what made them win.)
// Usage: node scripts/fit.ts [minutes] [threads] [file to start from, or "start"] [file to write]
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { load } from '../cards/load.ts';
import { cloneState, Game } from '../engine/game.ts';
import type { Decision } from '../engine/types.ts';
import { develop } from '../bot/policy.ts';
import { Bot, play } from '../bot/search.ts';
import { encode } from '../bot/features.ts';
import { judge, look, START, useRatings, WEIGHTS } from '../bot/judge.ts';
import { randomDecks } from '../bot/decks.ts';
import { rng } from '../bot/random.ts';
const DIR = 'bot/trained', N = WEIGHTS.length, K = 0.16, PLAYOUTS = 4;

/** Play on by quick rules. Who wins; after 24 more turns nobody does. */
function finish(from: Game, seed: number): number {
  const g = new Game(cloneState(from.s)), last = g.s.turn + 24; g.s.rng = seed; let n = 0;
  while (!g.over && g.s.turn < last) { const t = g.tick(); let r = t.next(); while (!r.done) { if (++n > 6000) return -1; r = t.next(develop(g, r.value as Decision)); } }
  return g.s.winner ?? -1;
}

if (!isMainThread) {
  load(); const ratings = existsSync(`${DIR}/ratings.json`) ? JSON.parse(readFileSync(`${DIR}/ratings.json`, 'utf8')) : {}; useRatings(ratings); const value = judge(workerData.w);
  for (let seed = workerData.seed; ; seed++) {
    const rows: number[][] = [], rnd = rng(seed * 31); let asked = 0;
    const see = (a: Game, b: Game, p: number) => { asked++; const x = look(encode(a, p)), y = look(encode(b, p)), d = Array.from(x, (v, i) => v - y[i]); if (d.every(v => Math.abs(v) < 1e-9)) return; for (let k = 0; k < PLAYOUTS; k++) { const s = Math.floor(rnd() * 4294967296); try { const i = finish(a, s) === p, j = finish(b, s) === p; if (i !== j) rows.push([i ? 1 : 0, ...d]); } catch { /* leave it out */ } } };
    const bot = (p: number) => { const b = new Bot({ value, budget: 16, ahead: true, slip: 0.1, seed: seed * 2 + p, ms: 2000 }); b.compare = { often: 0.3, see }; return b; };
    try { play(Game.start(randomDecks(rng(seed * 977), ratings, 1.5), seed), [bot(0), bot(1)], undefined, 30); } catch { /* keep what there is */ }
    parentPort!.postMessage({ rows, asked });
  }
} else {
  const minutes = Number(process.argv[2] ?? 8), threads = Number(process.argv[3] ?? 20), from = process.argv[4] ?? 'start', to = process.argv[5] ?? `${DIR}/fit.json`;
  const w0: number[] = from === 'start' ? START : JSON.parse(readFileSync(from, 'utf8')).w, data: number[][][] = []; let asked = 0;
  const say = (s: string) => { const l = `${new Date().toTimeString().slice(0, 8)} fit: ${s}`; console.log(l); appendFileSync(`${DIR}/judge-log.txt`, `${l}\n`); };
  const base = Math.floor(Date.now() / 1000) % 1e6 * 1000, team = Array.from({ length: threads }, (_, i) => { const w = new Worker(new URL(import.meta.url), { workerData: { w: w0, seed: base + i * 100_000 } }); w.on('message', m => { asked += m.asked; if (m.rows.length) data.push(m.rows); }); w.on('error', e => say(`worker: ${e.message}`)); return w; });
  await new Promise(r => setTimeout(r, minutes * 60_000)); await Promise.all(team.map(w => w.terminate()));
  const cut = Math.floor(data.length * 0.85), train = data.slice(0, cut).flat(), test = data.slice(cut).flat();
  const loss = (rows: number[][], w: ArrayLike<number>, by = 1) => { let l = 0, hit = 0; for (const r of rows) { let s = 0; for (let i = 0; i < N; i++) s += w[i] * r[i + 1]; const p = Math.min(0.999, Math.max(0.001, 1 / (1 + Math.exp(-K * by * s)))); l -= Math.log(r[0] ? p : 1 - p); hit += p === 0.5 ? 0.5 : (p > 0.5 ? 1 : 0) === r[0] ? 1 : 0; } return [l / rows.length, hit / rows.length]; };
  const scale = [0.1, 0.2, 0.3, 0.45, 0.6, 0.8, 1, 1.3, 1.7, 2.2].reduce((a, b) => (loss(train, w0, b)[0] < loss(train, w0, a)[0] ? b : a)), prior = w0.map(x => x * scale);
  let w = [...prior]; // Newton's method, held near the starting weights until there is enough evidence
  for (let it = 0; it < 12; it++) {
    const H = Array.from({ length: N }, () => new Float64Array(N)), G = new Float64Array(N);
    for (const r of train) { let s = 0; for (let i = 0; i < N; i++) s += w[i] * r[i + 1]; const p = 1 / (1 + Math.exp(-K * s)), e = (r[0] - p) * K, h = p * (1 - p) * K * K; for (let i = 0; i < N; i++) { const x = r[i + 1]; if (!x) continue; G[i] += e * x; for (let j = 0; j < N; j++) H[i][j] += h * x * r[j + 1]; } }
    for (let i = 0; i < N; i++) { const pull = 2 / WEIGHTS[i][2] ** 2; G[i] -= pull * (w[i] - prior[i]); H[i][i] += pull; }
    const M = H.map((row, i) => [...row, G[i]]);
    for (let i = 0; i < N; i++) { let b = i; for (let k = i + 1; k < N; k++) if (Math.abs(M[k][i]) > Math.abs(M[b][i])) b = k; [M[i], M[b]] = [M[b], M[i]]; for (let k = 0; k < N; k++) if (k !== i) { const f = M[k][i] / M[i][i]; for (let j = i; j <= N; j++) M[k][j] -= f * M[i][j]; } }
    w = w.map((x, i) => x + M[i][N] / M[i][i]);
  }
  const [a, ah] = loss(test, w0, scale), [b, bh] = loss(test, w);
  say(`${asked} decisions played out, ${train.length + test.length} times the choice decided the game. On decisions kept aside: right choice ${(ah * 100).toFixed(1)}% -> ${(bh * 100).toFixed(1)}%, error ${a.toFixed(4)} -> ${b.toFixed(4)} (chance: 0.6931)`);
  WEIGHTS.forEach(([n], i) => console.log(`  ${n}: ${w0[i].toFixed(2)} -> ${(w[i] / scale).toFixed(2)}`));
  const file = (v: number[]) => JSON.stringify({ w: v.map(x => +x.toFixed(4)), decisions: asked, names: WEIGHTS.map(x => x[0]) }, null, 1);
  writeFileSync(to, file(w)); writeFileSync(to.replace('.json', '-half.json'), file(w.map((x, i) => (x + prior[i]) / 2)));
  process.exit(0);
}
