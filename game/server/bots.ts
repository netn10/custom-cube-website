// Runs the bots in threads of their own, so that a bot deep in thought never holds up anyone else's match.
import { availableParallelism } from 'node:os';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isMainThread, parentPort, Worker } from 'node:worker_threads';
import type { Decision, State } from '../engine/types.ts';
import { cloneState, Game } from '../engine/game.ts';
import { load } from '../cards/load.ts';
import { policy } from '../bot/policy.ts';
import { Bot, TickLog, type Value } from '../bot/search.ts';
import { handValue } from '../bot/features.ts';
import { loadValue } from '../bot/players.ts';

export const LEVELS = {
  easy: { budget: 6, slip: 0.3, worlds: 1, ahead: false, ms: 1500 },
  normal: { budget: 24, slip: 0.04, worlds: 1, ahead: true, ms: 2500 },
  hard: { budget: 60, slip: 0, worlds: 3, ahead: true, ms: 5000 },
} as const;
export type Level = keyof typeof LEVELS;
export const TRAINED = fileURLToPath(new URL('../bot/trained/best.json', import.meta.url));
/** A bot that hasn't answered by now gets a simple move made for it, and its thread is replaced. */
const PATIENCE = 20_000;

interface Ask { n: number; bot: number; level: Level; seed: number; tick: number; base: State; answers: any[]; pinned: Set<number> }

if (!isMainThread && parentPort) {
  load();
  const value: Value = existsSync(TRAINED) ? loadValue(TRAINED) : handValue;
  const bots = new Map<number, { bot: Bot; tick: number; log: TickLog }>();
  parentPort.on('message', (m: Ask | { drop: number }) => {
    if ('drop' in m) { bots.delete(m.drop); return; }
    let b = bots.get(m.bot);
    if (!b) bots.set(m.bot, b = { bot: new Bot({ value, ...LEVELS[m.level], seed: m.seed }), tick: -1, log: undefined as any });
    if (b.tick !== m.tick) { b.tick = m.tick; b.log = new TickLog(new Game(m.base)); }
    b.log.answers = m.answers; b.log.pinned = m.pinned;
    try {
      const g = new Game(cloneState(m.base)), t = g.tick(); let r = t.next(); for (const a of m.answers) r = t.next(a);
      parentPort!.postMessage({ n: m.n, a: b.bot.answer(b.log, g, r.value as Decision) });
    } catch (e) { parentPort!.postMessage({ n: m.n, error: (e as Error).stack }); }
  });
}

class Desk {
  private w?: Worker; private open = new Map<number, (r: { a?: any; error?: string }) => void>();
  load = 0;
  private start() {
    const w = new Worker(new URL(import.meta.url)); w.unref(); this.w = w;
    w.on('message', (m: { n: number; a?: any; error?: string }) => { const f = this.open.get(m.n); this.open.delete(m.n); f?.(m); });
    w.on('error', e => this.fail(w, String(e)));
    return w;
  }
  private fail(w: Worker, error: string) { if (this.w !== w) return; this.w = undefined; void w.terminate(); const all = [...this.open.values()]; this.open.clear(); for (const f of all) f({ error }); }
  ask(m: Ask): Promise<{ a?: any; error?: string }> {
    const w = this.w ?? this.start();
    return new Promise(done => {
      const t = setTimeout(() => this.fail(w, 'took too long'), PATIENCE);
      this.open.set(m.n, r => { clearTimeout(t); done(r); }); w.postMessage(m);
    });
  }
  drop(bot: number) { this.w?.postMessage({ drop: bot }); }
}

const desks = Array.from({ length: Number(process.env.BOT_THREADS) || Math.max(1, Math.min(6, availableParallelism() - 2)) }, () => new Desk());
let serial = 0;

/** A bot at a table, thinking in another thread. */
export class RemoteBot {
  private id = ++serial; private desk: Desk; private seed: number; private tick = 0; private log?: TickLog; private level: Level; private say: (s: string) => void;
  constructor(level: Level, seed: number, say: (s: string) => void = () => {}) { this.level = level; this.seed = seed; this.say = say; this.desk = desks.reduce((a, b) => (b.load < a.load ? b : a)); this.desk.load++; }
  async answer(log: TickLog, g: Game, d: Decision): Promise<any> {
    if (log !== this.log) { this.log = log; this.tick++; }
    const r = await this.desk.ask({ n: ++serial, bot: this.id, level: this.level, seed: this.seed, tick: this.tick, base: log.base.s, answers: log.answers, pinned: log.pinned });
    if (!r.error) return r.a;
    this.say(`bot gave up on "${d.prompt}": ${r.error}`);
    return policy(g, d);
  }
  leave() { this.desk.load--; this.desk.drop(this.id); }
}
