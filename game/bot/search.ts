// The bot: try each sensible move in a copy of the game, see where it leads, and keep the best.
import type { Decision } from '../engine/types.ts';
import { cloneState, Game } from '../engine/game.ts';
import { candidates, develop, policy } from './policy.ts';
import { rng } from './random.ts';

export type Value = (g: Game, p: number) => number;
export interface BotOptions { value: Value; budget?: number; worlds?: number; slip?: number; seed?: number; /** How many of the opponent's turns to look through. */ ahead?: boolean | number; /** Let both sides play cards while looking ahead. */ plays?: boolean; /** Most milliseconds for one decision. */ ms?: number }

/** What has happened since the game could last be copied. Shared by everyone at the table. */
export class TickLog {
  base: Game; answers: any[] = []; pinned = new Set<number>();
  constructor(g: Game) { this.base = new Game(cloneState(g.s)); }
  /** Cards named in a question or an answer keep their identity when hidden cards are shuffled. */
  note(d: Decision, answer: any) { this.answers.push(answer); const see = (v: any): void => { if (typeof v === 'number') this.pinned.add(v); else if (v && typeof v === 'object') Object.values(v).forEach(see); }; see(answer); see(d.options); }
}

const COMBAT = new Set(['attack', 'block', 'firstDamage', 'damage']);
const sig = (d: Decision) => `${d.type}|${d.prompt}|${JSON.stringify(d.options ?? '')}`;

/** Deal out the cards this player can't see again, so that the bot doesn't peek. */
function hide(g: Game, p: number, pinned: Set<number>, rnd: () => number) {
  const s = g.s, bit = 1 << p;
  for (const q of [0, 1]) {
    const ids = [...s.zones.library[q], ...(q === p ? [] : s.zones.hand[q])].filter(id => !((s.objs[id].seen ?? 0) & bit) && !pinned.has(id));
    for (let i = ids.length - 1; i > 0; i--) {
      const a = s.objs[ids[i]], b = s.objs[ids[Math.floor(rnd() * (i + 1))]];
      [a.card, b.card] = [b.card, a.card]; [a.orig, b.orig] = [b.orig, a.orig]; [a.defs, b.defs] = [b.defs, a.defs];
    }
  }
  g.touch();
}

interface Step { sig: string; answer: any; options: any[] }
interface Tried { v: number; line: Step[]; plan: any[] }

export class Bot {
  value: Value; budget: number; worlds: number; slip: number; ahead: number; plays: boolean; ms: number; rnd: () => number;
  sims = 0;
  /** For training: sees the position each decision was judged by, and its value. */
  record?: (g: Game, v: number) => void;
  /** For training: now and then sees where two different choices would lead, from the same spot with the same luck. */
  compare?: { often: number; see: (a: Game, b: Game, p: number) => void }; private caught?: Game;
  private plan: Step[] = []; private log?: TickLog; private used: Record<string, number> = {}; private usedTurn = -1; private moves = 0;
  constructor(o: BotOptions) { this.value = o.value; this.budget = o.budget ?? 24; this.worlds = o.worlds ?? 1; this.slip = o.slip ?? 0; this.ahead = Number(o.ahead ?? 0); this.plays = o.plays ?? false; this.ms = o.ms ?? Infinity; this.rnd = rng(o.seed ?? 1); }

  /** Play out the rest of this step with these answers, and judge the result. */
  private sim(log: TickLog, p: number, plan: any[], seed: number): Tried {
    this.sims++;
    const g = new Game(cloneState(log.base.s)), line: Step[] = [], rnd = rng(seed);
    hide(g, p, log.pinned, rnd);
    try {
      const t = g.tick(); let r = t.next(), i = 0;
      while (!r.done) {
        const d = r.value as Decision; let a: any;
        if (i === log.answers.length) g.s.rng = Math.floor(rnd() * 4294967296); // the dice from here on are a guess, not the real ones
        if (i < log.answers.length) a = log.answers[i];
        else if (g.decider(d.player) !== p) a = policy(g, d);
        else { const k = line.length, options = k < plan.length ? [] : d.type === 'priority' ? [{ type: 'pass' }] : candidates(g, d, 6); a = k < plan.length ? plan[k] : options[0]; line.push({ sig: sig(d), answer: a, options }); }
        if (d.undone) return { v: -1, line, plan };
        if (++i > log.answers.length + 80) throw new Error(`endless: ${d.prompt}`); // "repeat this process" answered the same way for ever
        r = t.next(a);
      }
      for (let n = 0; n < 60 && !g.over && (g.s.stack.length || g.s.triggers.length || COMBAT.has(g.s.step) || (g.s.phaseStart && g.s.step === 'endCombat')); n++) { const u = g.tick(); let q = u.next(); while (!q.done) q = u.next(policy(g, q.value as Decision)); }
      if (this.ahead && !g.over) {
        // Finish the turn and the opponent's next one with simple attacks and blocks, to see what comes back.
        const until = log.base.s.turn + (log.base.s.active === p ? 1 : 0) + 2 * (this.ahead - 1), answer = this.plays ? develop : policy; let tries = 0;
        for (let n = 0; n < 90 * this.ahead && !g.over && g.s.turn <= until && !(g.s.turn === until && g.s.step === 'end'); n++) { const u = g.tick(); let q = u.next(); while (!q.done) { if (++tries > 600) throw new Error('endless look-ahead'); q = u.next(answer(g, q.value as Decision)); } }
      }
      if (g.over) return { v: g.s.winner === p ? 1 : g.s.winner === -1 ? 0.4 : 0, line, plan };
      this.caught = g;
      return { v: this.value(g, p), line, plan };
    } catch (e) { if (process.env.BOT_DEBUG) console.log('sim failed:', (e as Error).stack?.split('\n').slice(0, 4).join(' ').slice(0, 400), JSON.stringify(plan).slice(0, 200)); return { v: -1, line, plan }; }
  }

  private judge(log: TickLog, p: number, plan: any[], seed: number): Tried {
    const first = this.sim(log, p, plan, seed);
    if (this.worlds === 1 || first.v < 0) return first;
    let v = first.v; const full = first.line.map(x => x.answer);
    for (let i = 1; i < this.worlds; i++) { const t = this.sim(log, p, full, seed + i * 7919); v += t.v < 0 ? first.v : t.v; }
    return { ...first, v: v / this.worlds };
  }

  /** Moments when it is worth thinking about doing something. At other times, pass. */
  private busy(g: Game, p: number): boolean {
    const s = g.s, top = s.stack.at(-1);
    if (top) return top.ctrl !== p;
    if (s.active === p) return s.step === 'main1' || s.step === 'main2' || s.step === 'block';
    return s.step === 'end' || ((s.step === 'attack' || s.step === 'block') && s.attackers.length > 0);
  }

  answer(log: TickLog, g: Game, d: Decision): any {
    const p = g.decider(d.player);
    if (this.log !== log) { this.log = log; this.plan = []; }
    const next = this.plan.shift();
    if (next && next.sig === sig(d)) return next.answer;
    this.plan = [];
    if (d.undone) return 0;

    let list = candidates(g, d, 8);
    if (d.type === 'priority') {
      if (list.length < 2 || !this.busy(g, p)) return { type: 'pass' };
      if (this.usedTurn !== g.s.turn) { this.usedTurn = g.s.turn; this.used = {}; this.moves = 0; }
      if (this.moves >= 40) return { type: 'pass' }; // going round in circles
      list = list.filter(a => a.type === 'pass' || (this.used[JSON.stringify(a)] ?? 0) < 4);
      if (list.length > 12) { const keep = list.filter(a => a.type !== 'activate'), rest = list.filter(a => a.type === 'activate'); while (keep.length < 14 && rest.length) keep.push(...rest.splice(Math.floor(this.rnd() * rest.length), 1)); list = keep; }
    }
    if (list.length < 2 && d.type !== 'attack' && d.type !== 'block') return list[0];

    const seed = Math.floor(this.rnd() * 1e9), tried: Tried[] = [];
    let left = this.budget; const stop = Date.now() + this.ms, late = () => tried.length > 0 && Date.now() > stop;
    const run = (plan: any[]) => { left--; const t = this.judge(log, p, plan, seed); tried.push(t); return t; };
    for (const a of list) {
      if (late()) break;
      let best = run([a]);
      // Try other targets and modes for this move.
      for (let depth = 1; depth <= 2 && left > 0; depth++) {
        const step = best.line[depth];
        if (!step) break;
        const before = best.line.slice(0, depth).map(x => x.answer);
        for (const o of step.options.slice(1, 5)) { if (left <= -this.budget || late()) break; const t = run([...before, o]); if (t.v > best.v) best = t; }
      }
    }
    let best = tried.reduce((a, b) => (b.v > a.v ? b : a));
    if (d.type === 'attack' || d.type === 'block') best = this.improve(d, best, run, late);
    if (d.type === 'priority') {
      const pass = tried.find(t => t.plan[0].type === 'pass');
      if (pass && best.v < pass.v + 0.002) best = pass;
    }
    if (this.slip && this.rnd() < this.slip) { const fine = tried.filter(t => t.v >= 0 && t.v > best.v - 0.15); if (fine.length) best = fine[Math.floor(this.rnd() * fine.length)]; }
    if (best.v < 0) return list.find(a => a?.type === 'pass') ?? policy(g, d);
    if (this.compare && this.rnd() < this.compare.often) {
      const ok = tried.filter(t => t.v > 0 && t.v < 1).sort((a, b) => b.v - a.v).slice(0, 6), i = Math.floor(this.rnd() * ok.length), k = Math.floor(this.rnd() * (ok.length - 1)), two = ok.length > 1 ? [ok[i], ok[k < i ? k : k + 1]] : [];
      const [a, b] = two.map(t => { this.caught = undefined; this.sim(log, p, t.line.map(x => x.answer), seed); return this.caught as Game | undefined; }); this.caught = undefined;
      if (a && b) this.compare.see(a, b, p);
    }
    if (this.record && best.plan.length) { this.caught = undefined; const again = this.sim(log, p, best.line.map(x => x.answer), seed); if (this.caught && again.v >= 0) this.record(this.caught, again.v); }
    const answer = best.plan[0];
    if (d.type === 'priority' && answer.type !== 'pass') { const k = JSON.stringify(answer); this.moves++; this.used[k] = (this.used[k] ?? 0) + 1; }
    this.plan = best.line.slice(1);
    return answer;
  }

  /** Add or take away one attacker or blocker at a time while it helps. */
  private improve(d: Decision, best: Tried, run: (plan: any[]) => Tried, late: () => boolean): Tried {
    const o = d.options as any[];
    for (const x of o.slice(0, 12)) {
      const now = best.plan[0] as any[], id = typeof x === 'number' ? x : x.id, without = now.filter(a => a.id !== id);
      const other: any[][] = d.type === 'attack'
        ? (now.length !== without.length ? [without] : d.targets.slice(0, 3).map((target: any) => [...now, { id, target }]))
        : [...(now.length !== without.length ? [without] : []), ...x.can.slice(0, 4).filter((a: number) => !now.some(b => b.id === id && b.attacker === a)).map((attacker: number) => [...without, { id, attacker }])];
      for (const a of other) { if (late()) return best; const t = run([a]); if (t.v > best.v + 1e-6) best = t; }
    }
    return best;
  }
}

/** Anything that can sit at the table. */
export interface Player { answer(log: TickLog, g: Game, d: Decision): any }

/** Play a game to the end. `watch` sees every quiet moment. */
export function play(g: Game, players: [Player, Player], watch?: (g: Game) => void, maxTurns = 60): number {
  let seen = '';
  while (!g.over && g.s.turn <= maxTurns) {
    const log = new TickLog(g), t = g.tick(); let r = t.next();
    while (!r.done) {
      const d = r.value as Decision;
      if (watch && d.type === 'priority' && !g.s.stack.length) { const now = `${g.s.turn}${g.s.step}`; if (now !== seen && ['main1', 'main2', 'end'].includes(g.s.step)) { seen = now; watch(g); } }
      const a = players[g.decider(d.player)].answer(log, g, d);
      log.note(d, a); r = t.next(a);
    }
  }
  return g.s.winner ?? -1;
}
