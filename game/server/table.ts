// One match. Asks people and bots for their decisions, passes for people when they have nothing to do, as
// Magic Arena does, and keeps everybody's screen up to date.
import type { Decision } from '../engine/types.ts';
import type { State } from '../engine/types.ts';
import { cloneState, Game, type Deck } from '../engine/game.ts';
import { policy } from '../bot/policy.ts';
import { TickLog } from '../bot/search.ts';
import { accept, question, stackKey, view } from './view.ts';
import { askModel } from './model.ts';

/** A bot answers at once, or from another thread. */
export interface BotPlayer { answer(log: TickLog, g: Game, d: Decision): any; leave?(): void }
export interface Seat { name: string; send?: (m: any) => void; bot?: BotPlayer; deck: Deck; away?: boolean; stops: Set<string>; full: boolean; yield?: Yield; auto: Set<string> }
/** Passing ahead of time: the whole stack, the rest of this turn, until the opponent does something, or until told to stop. */
export interface Yield { mode: 'stack' | 'turn' | 'action' | 'all'; turn: number; seen: Set<number> }
const MODES = ['stack', 'turn', 'action', 'all'];
export const seat = (name: string, deck: Deck, more: Partial<Seat> = {}): Seat => ({ name, deck, stops: new Set(DEFAULT_STOPS), full: false, auto: new Set(), ...more });
/** Where the game waits for you when you could do something. "my:" is your turn, "their:" the opponent's. */
export const DEFAULT_STOPS = ['my:main1', 'my:main2', 'my:block', 'their:attack', 'their:block', 'their:end'];
const STOP_STEPS = new Set(['upkeep', 'draw', 'main1', 'combat', 'attack', 'block', 'endCombat', 'main2', 'end']);

const wait = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
export interface TableOptions { seed: number; cube: string[]; pace?: number; turnTime?: number; onEnd?: (winner: number) => void; log?: (s: string) => void; model?: typeof askModel }

export class Table {
  g: Game; seats: [Seat, Seat]; over = false;
  private o: TableOptions; private serial = 0; private pending?: { seat: number; d: Decision; n: number; done: (a: any) => void; timer?: NodeJS.Timeout };
  private sent: string[] = ['', '']; private logAt = [0, 0]; private conceded = new Set<number>();
  private log?: TickLog; private by = -1; // who the current piece of the game belongs to, if it began with their move
  private lines = 0; // length of the log when this piece of the game began; copies of the game leave the log out
  private past: { state: State; lines: number; seat: number; secret: string }[] = []; private turnStart?: { turn: number; state: State; lines: number }; private back?: { state: State; lines: number; say: string }; private asksRewind = -1;
  constructor(seats: [Seat, Seat], o: TableOptions) {
    this.seats = seats; this.o = o;
    this.g = Game.start([{ ...seats[0].deck, name: seats[0].name }, { ...seats[1].deck, name: seats[1].name }], o.seed, o.cube);
    for (const p of this.g.s.players) p.game.art = Math.floor(Math.random() * 1e6); // which printing each basic land gets
  }
  private get pace() { return this.o.pace ?? 1; }

  async run() {
    try {
      while (!this.g.over) {
        const { g } = this;
        if (this.turnStart?.turn !== g.s.turn) this.turnStart = { turn: g.s.turn, state: cloneState(g.s), lines: g.s.log.length };
        for (const p of this.conceded) g.s.players[p].lost = 'concession';
        const lines = g.s.log.length, log = new TickLog(g), t = g.tick(); let r = t.next(); this.log = log; this.lines = lines; this.by = -1;
        while (!r.done) {
          const d = r.value as Decision, a = this.conceded.size ? policy(g, d) : await this.ask(log, d);
          if (this.back) break;
          this.remember(log, d, a); log.note(d, a); r = t.next(a);
        }
        if (this.back) { this.restore(); continue; }
        if (this.conceded.size && !g.over) { const loser = [...this.conceded][0]; g.s.winner = 1 - loser; g.s.players[loser].lost = 'concession'; }
        this.update();
      }
    } catch (e) {
      this.o.log?.(`game crashed: ${(e as Error).stack}`);
      for (const s of this.seats) s.send?.({ t: 'error', text: 'The rules engine hit a problem, so this game was stopped and counts as a draw.' });
      this.g.s.winner ??= -1;
    }
    this.over = true;
    this.update(true);
    for (const s of this.seats) s.bot?.leave?.();
    this.o.onEnd?.(this.g.s.winner ?? -1);
  }

  // ---- taking things back ----

  /** Everything nobody should learn and then take back: libraries, the other hand, what has been looked at, and the dice. */
  private secret(s: State, p: number) { const ids = [...s.zones.library[0], ...s.zones.library[1], ...s.zones.hand[1 - p]]; return JSON.stringify([s.rng, ids, ids.map(id => s.objs[id].seen ?? 0)]); }
  private remember(log: TickLog, d: Decision, a: any) {
    const p = this.g.decider(d.player);
    if (!log.answers.length) this.by = d.type === 'priority' ? p : -1;
    else if (p !== this.by) this.by = -1;
    if (d.type !== 'priority') { if (!log.answers.length) this.past = []; return; }
    if (a?.type === 'pass') this.past = []; else this.past.push({ state: log.base.s, lines: this.lines, seat: p, secret: this.secret(log.base.s, p) });
  }
  /** The moment this player may go back to, if nothing was learned and nobody else moved since. */
  private undoTo(p: number): { state: State; lines: number } | undefined {
    const q = this.pending, log = this.log; if (!q || q.seat !== p || !log) return undefined;
    const last = this.past.at(-1); if (!last || last.seat !== p || last.secret !== this.secret(this.g.s, p)) return undefined;
    if (log.answers.length ? this.by !== p : q.d.type !== 'priority' || this.g.s.stack.length) return undefined;
    if (q.d.type !== 'priority' && !q.d.labels && (q.d.options ?? []).some((o: any) => typeof o === 'number' && this.g.s.objs[o]?.zone === 'library')) return undefined;
    return last;
  }
  private restore() {
    const { state, lines, say } = this.back!, log = this.g.s.log.slice(0, lines); this.back = undefined; this.past = []; this.asksRewind = -1;
    this.g = new Game(cloneState(state)); this.g.s.log = log; if (say) this.g.s.log.push(say);
    this.logAt = [0, 0]; this.sent = ['', '']; this.update(true);
  }
  private goBack(to: { state: State; lines: number }, say: string) { this.back = { state: to.state, lines: to.lines, say }; this.pending?.done(undefined); }

  private settings(p: number) { const s = this.seats[p]; s.send?.({ t: 'settings', stops: [...s.stops], full: s.full, yield: s.yield?.mode ?? null, auto: [...s.auto] }); }

  /** Send the table to everyone who hasn't seen it like this yet. */
  update(force = false) {
    this.seats.forEach((s, p) => {
      if (!s.send || s.away) return;
      const v = view(this.g, p, this.logAt[p]), text = JSON.stringify(v);
      if (text === this.sent[p] && !force) return;
      this.sent[p] = text; this.logAt[p] = this.g.s.log.length;
      s.send({ t: 'view', view: v });
    });
  }
  /** Someone came back: show them everything again. */
  resume(p: number) {
    this.seats[p].away = false; this.logAt[p] = Math.max(0, this.g.s.log.length - 60); this.update(true);
    this.settings(p);
    const q = this.pending; if (q?.seat === p) this.seats[p].send?.({ t: 'ask', ask: this.put(p, q.d, q.n) });
  }
  private put(p: number, d: Decision, n: number) { return { ...question(this.g, d, p, n), undo: !!this.undoTo(p), left: this.o.turnTime }; }

  private async ask(log: TickLog, d: Decision): Promise<any> {
    const { g } = this, p = g.decider(d.player), s = this.seats[p];
    if (d.type === 'text') {
      this.update();
      for (const x of this.seats) x.send?.({ t: 'writing', text: d.prompt, by: s.name });
      const a = await (this.o.model ?? askModel)({ kind: d.model.kind, question: d.prompt, n: d.model.n, cost: d.model.cost }, { log: this.o.log });
      for (const x of this.seats) x.send?.({ t: 'written', ok: !!a });
      return a;
    }
    if (s.bot) return this.askBot(s, log, d);
    if (d.type === 'priority') {
      const pass = this.autoPass(p, d);
      if (pass !== null) { if (pass) { this.update(); await wait(pass * this.pace); } return { type: 'pass' }; }
    }
    if (d.undone) { s.send?.({ t: 'note', text: d.prompt }); return 0; }
    return this.askPerson(p, d);
  }

  private async askBot(s: Seat, log: TickLog, d: Decision) {
    const t0 = Date.now(), { g } = this, top = g.s.stack.at(-1), p = g.decider(d.player);
    if (top || d.type !== 'priority') this.update();
    const a = await s.bot!.answer(log, g, d), shown = d.type === 'attack' || d.type === 'block' ? a.length : d.type === 'priority' ? a.type !== 'pass' : false;
    // Give people time to see what is going on.
    const pause = shown ? 500 : d.type === 'priority' && top && top.ctrl !== p ? 250 : 0;
    if (pause) { this.update(); await wait(Math.max(0, pause * this.pace - (Date.now() - t0))); }
    return a;
  }

  /** Null to stop and ask; otherwise how many milliseconds to show the table before passing. */
  private autoPass(p: number, d: Decision): number | null {
    const { g } = this, s = this.seats[p], st = g.s, top = st.stack.at(-1), can = d.options!.length > 1;
    const y = s.yield;
    if (y) {
      const fresh = st.stack.some(i => i.ctrl !== p && !y.seen.has(i.id));
      const done = y.mode === 'stack' ? !top || fresh : y.mode === 'turn' ? st.turn !== y.turn : y.mode === 'action' && (fresh || (st.active !== p && st.attackers.length > 0 && st.step === 'attack') || (st.active === p && st.turn !== y.turn));
      if (!done) return top ? 200 : 0;
      s.yield = undefined; this.settings(p);
    }
    if (top?.kind === 'ability' && s.auto.has(stackKey(g, top))) return 200;
    if (s.full && STOP_STEPS.has(st.step)) return null;
    if (top) {
      if (top.ctrl === p) return 350;
      return can ? null : 1100;
    }
    const key = `${st.active === p ? 'my' : 'their'}:${st.step}`;
    if (st.active === p && st.step === 'main1' && s.stops.has(key)) return null; // your turn always waits for you
    if (!can || !s.stops.has(key)) return st.attackers.length && st.step === 'block' ? 500 : 0;
    if ((st.step === 'attack' || st.step === 'block') && !st.attackers.length) return 0;
    return null;
  }

  private askPerson(p: number, d: Decision): Promise<any> {
    const s = this.seats[p], n = ++this.serial;
    this.update();
    return new Promise(done => {
      const q: NonNullable<Table['pending']> = { seat: p, d, n, done: a => { clearTimeout(q.timer); this.pending = undefined; done(a); } };
      if (this.o.turnTime) q.timer = setTimeout(() => { s.send?.({ t: 'note', text: 'Time is up, so the game moved on for you.' }); q.done(policy(this.g, d)); }, this.o.turnTime);
      this.pending = q;
      s.send?.({ t: 'ask', ask: this.put(p, d, n) });
      this.seats[1 - p].send?.({ t: 'waiting', name: s.name, left: this.o.turnTime });
    });
  }

  /** A message from a player during the match. */
  message(p: number, m: any) {
    const s = this.seats[p], q = this.pending;
    if (m.t === 'answer') {
      if (!q || q.seat !== p || m.n !== q.n) return; // too late, the game has moved on
      const r = accept(q.d, m.a);
      if ('bad' in r) { s.send?.({ t: 'note', text: r.bad }); s.send?.({ t: 'ask', ask: this.put(p, q.d, q.n) }); return; }
      q.done(r.ok);
    } else if (m.t === 'stops' && Array.isArray(m.stops)) { s.stops = new Set(m.stops.filter((x: any) => typeof x === 'string' && /^(my|their):\w+$/.test(x)).slice(0, 30)); s.full = !!m.full; }
    else if (m.t === 'yield') {
      s.yield = MODES.includes(m.mode) ? { mode: m.mode, turn: this.g.s.turn, seen: new Set(this.g.s.stack.map(i => i.id)) } : undefined;
      this.settings(p); this.reconsider(p);
    } else if (m.t === 'auto') {
      if (m.key === null) s.auto.clear(); else if (typeof m.key === 'string' && s.auto.size < 200) { if (m.on) s.auto.add(m.key); else s.auto.delete(m.key); }
      this.settings(p); this.reconsider(p);
    } else if (m.t === 'undo') { const to = this.undoTo(p); if (to) this.goBack(to, ''); else s.send?.({ t: 'note', text: 'That can no longer be taken back' }); }
    else if (m.t === 'rewind' && this.turnStart && !this.over) {
      const foe = this.seats[1 - p], say = `${s.name} replays the turn`;
      if (foe.bot) this.goBack(this.turnStart, say); else { this.asksRewind = p; foe.send?.({ t: 'rewindAsk', name: s.name }); s.send?.({ t: 'note', text: `Asked ${foe.name} to replay the turn` }); }
    } else if (m.t === 'rewindReply' && this.asksRewind === 1 - p && this.turnStart) {
      this.asksRewind = -1;
      if (m.ok) this.goBack(this.turnStart, `${this.seats[1 - p].name} replays the turn`); else this.seats[1 - p].send?.({ t: 'note', text: `${s.name} wants to play on` });
    }
    else if (m.t === 'concede') { this.conceded.add(p); if (q) q.done(policy(this.g, q.d)); }
  }
  /** New passing settings may answer the question that is open now. */
  private reconsider(p: number) { const q = this.pending; if (q?.seat === p && q.d.type === 'priority' && (this.seats[p].yield || this.seats[p].auto.size) && this.autoPass(p, q.d) !== null) q.done({ type: 'pass' }); }
}
