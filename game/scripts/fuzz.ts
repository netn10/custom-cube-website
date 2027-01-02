// Plays many games with random decks and random choices, and reports crashes grouped by cause.
// Usage: node scripts/fuzz.ts [games] [first seed] [card to always include, or "each" to give every card its own game]
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import { defs } from '../engine/lib.ts';
import { Game } from '../engine/game.ts';
import { cards, load } from '../cards/load.ts';
import { randomAnswer, rng } from '../bot/random.ts';
load();
const args = workerData ?? { games: Number(process.argv[2] ?? 200), first: Number(process.argv[3] ?? 1), only: process.argv[4] };
const { games, first, only } = args;
const ok = cards.filter(c => !c.back && !defs.get(`card:${c.name}`)!.problems!.length);
const LAND: Record<string, string> = { W: 'Plains', U: 'Island', B: 'Swamp', R: 'Mountain', G: 'Forest' };
function deck(rnd: () => number, star?: string) {
  const own = star ? [...defs.get(`card:${star}`)!.colors] : [], colors = [...new Set([...own, ...[...'WUBRG'].sort(() => rnd() - 0.5)])].slice(0, Math.max(2, own.length));
  const fits = ok.filter(c => [...defs.get(`card:${c.name}`)!.colors].every(x => colors.includes(x)));
  const list = Array.from({ length: 23 }, () => `card:${fits[Math.floor(rnd() * fits.length)].name}`);
  if (star) list[0] = list[1] = list[2] = list[3] = `card:${star}`;
  const sideboard = Array.from({ length: 8 }, () => `card:${ok[Math.floor(rnd() * ok.length)].name}`);
  if (star && defs.get(`card:${star}`)!.abilities.some(a => a.rule === 'companion')) sideboard.push(`card:${star}`);
  return { name: colors.join(''), cards: [...list, ...Array.from({ length: 17 }, (_, i) => `card:${LAND[colors[i % colors.length]]}`)], sideboard };
}
/** Things that must always be true between actions. */
function check(g: Game) {
  const s = g.s, seen = new Set<number>();
  const visit = (ids: number[], zone: string) => { for (const id of ids) { const o = s.objs[id]; if (!o) throw new Error(`missing object in ${zone}`); if (o.zone !== zone) throw new Error(`object in ${zone} says it is in ${o.zone}`); if (seen.has(id)) throw new Error(`object twice (${zone})`); seen.add(id); } };
  for (const z of ['library', 'hand', 'graveyard'] as const) s.zones[z].forEach(l => visit(l, z));
  visit(s.battlefield, 'battlefield'); visit(s.exile, 'exile');
  for (const p of s.players) if (!Number.isFinite(p.life)) throw new Error('life is not a number');
  for (const id of s.battlefield) { const c = g.chars(id); if (!Number.isFinite(c.power) || !Number.isFinite(c.toughness)) throw new Error(`power or toughness of ${c.name} is not a number`); }
}
// A step that keeps changing the game without end is a loop: stop it where it happens.
let changes = 0;
const touch = Game.prototype.touch;
Game.prototype.touch = function () { if (++changes > 300_000) { changes = 0; throw new Error('endless loop'); } touch.call(this); };
type Found = { n: number; seed: number; stack: string };
type Result = { errors: [string, Found][]; turns: number; done: number; steps: number; wins: Record<string, number> };
function playAll(): Result {
  const errors = new Map<string, Found>();
  let turns = 0, done = 0, steps = 0; const wins: Record<string, number> = {}; 
  for (let seed = first; seed < first + games; seed++) {
    parentPort?.postMessage({ seed });
    const began = Date.now(); let beat = began;
    const rnd = rng(seed);
    const star = only === 'each' ? ok[seed % ok.length].name : only;
    const decks: [any, any] = [deck(rnd, star), deck(rnd)], used = new Set(decks.flatMap(d => [...d.cards, ...d.sideboard]));
    const g = Game.start(decks, seed, ok.map(c => `card:${c.name}`).filter(k => !used.has(k)));
    let n = 0, ticks = 0; const used2: Record<string, number> = {};
    try {
      while (!g.over) {
        if (++ticks % 4 === 0) check(g);
        if (ticks % 200 === 0 && JSON.stringify(g.s).length > 5e6) throw new Error('state too big');
        changes = 0;
      if (Date.now() - beat > 1000) { beat = Date.now(); parentPort?.postMessage({ seed }); if (beat - began > 12_000) throw new Error(`slow game: turn ${g.s.turn}, ${g.s.battlefield.length} permanents, ${n} decisions, state ${JSON.stringify(g.s).length} characters`); }
      const t = g.tick(); let r = t.next();
        while (!r.done) { if (++n > 30000) throw new Error(`too many decisions (${(r.value as any).type}: ${(r.value as any).prompt})`); {
          let a = randomAnswer(r.value, rnd);
          // Some abilities cost nothing and can be used for ever: that is legal, but nobody would.
          if (a?.type === 'activate') { const k = `${g.s.turn}:${a.id}:${a.ab}`; if ((used2[k] = (used2[k] ?? 0) + 1) > 20) a = { type: 'pass' }; }
          r = t.next(a);
        } }
        if (g.s.turn > 80) break;
      }
      done++; turns += g.s.turn; const w = g.s.winner === undefined ? 'long' : g.s.winner === -1 ? 'draw' : 'won'; wins[w] = (wins[w] ?? 0) + 1;
    } catch (e: any) {
      const key = `${e.message}`.slice(0, 160), at = errors.get(key);
      if (at) at.n++; else errors.set(key, { n: 1, seed, stack: (e.stack ?? '').split('\n').slice(1, 6).map((l: string) => l.trim().replace(/file:.*game\//, '')).join(' < ') });
    }
    steps += n;
  }
  return { errors: [...errors], turns, done, steps, wins };
}

if (!isMainThread) parentPort!.postMessage(playAll());
else {
  // Leave most of the machine free for whatever else is running on it.
  const threads = Math.min(12, Math.max(1, availableParallelism() >> 1), games), t0 = Date.now();
  const share = Array.from({ length: threads }, (_, i) => ({ first: first + Math.floor((i * games) / threads), games: Math.floor(((i + 1) * games) / threads) - Math.floor((i * games) / threads), only }));
  // A game that goes quiet is stuck in a loop: name it, and stop that thread.
  const LIMIT = 15_000;
  const results = await Promise.all(share.map(w => new Promise<Result>((ok, bad) => {
    const t = new Worker(new URL(import.meta.url), { workerData: w });
    let seed = w.first, timer: NodeJS.Timeout;
    const watch = () => { clearTimeout(timer); timer = setTimeout(async () => { await t.terminate(); ok({ errors: [[`game never ended (seed ${seed})`, { n: 1, seed, stack: 'stuck without asking anything' }]], turns: 0, done: 0, steps: 0, wins: {} }); }, LIMIT); };
    watch();
    t.on('message', m => { if ('seed' in m) { seed = m.seed; watch(); } else { clearTimeout(timer); ok(m); } });
    t.on('error', bad);
  })));
  const errors = new Map<string, Found>(), wins: Record<string, number> = {}; let turns = 0, done = 0, steps = 0;
  for (const r of results) {
    turns += r.turns; done += r.done; steps += r.steps;
    for (const [k, n] of Object.entries(r.wins)) wins[k] = (wins[k] ?? 0) + n;
    for (const [k, e] of r.errors) { const at = errors.get(k); if (at) at.n += e.n; else errors.set(k, e); }
  }
  for (const [m, e] of [...errors].sort((a, b) => b[1].n - a[1].n).slice(0, 25)) console.log(`${e.n}x ${m}  [seed ${e.seed}]\n     ${e.stack}`);
  console.log(`${done}/${games} games finished, average ${(turns / Math.max(1, done)).toFixed(1)} turns, ${JSON.stringify(wins)}, ${steps} decisions, ${((Date.now() - t0) / 1000).toFixed(1)} s on ${threads} threads, pool ${ok.length} cards`);
}
