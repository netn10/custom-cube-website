// The game itself: zones, events, damage, and the turn structure.
//
// run() is a generator that yields a Decision whenever a player has to choose
// and continues with the answer. Between two calls of tick() nothing is
// half-finished, so that is when a game can be copied.
import type { Op, Ab, Chars, Condition, Ctx, Decision, Def, Effect, Filter, GameEvent, Gen, Mod, Obj, PlayerState, State, TargetId, Zone } from './types.ts';
import { defs, makeDef, mergeMods, type RawCard } from './lib.ts';
import { amt, compare, hasType, holds, matches } from './query.ts';
import { compute, offField, type Active, type Snapshot } from './layers.ts';
import { MOST_COUNTERS, MOST_REPEATS } from './keywords.ts';
import * as cast from './cast.ts';
import * as combat from './combat.ts';
import { run } from './effects.ts';

export const TURN = ['untap', 'upkeep', 'draw', 'main1', 'combat', 'attack', 'block', 'firstDamage', 'damage', 'endCombat', 'main2', 'end', 'cleanup'];
export const COMBAT_PHASE = TURN.slice(4, 10);

const MOST_TOKENS = 250;

export interface Deck { name: string; cards: string[]; sideboard?: string[] }
export interface MoveOptions {
  ctrl?: number; tapped?: boolean; bottom?: boolean; counters?: Record<string, number>; facedown?: string;
  mods?: Mod[]; defs?: string[]; attacking?: TargetId; cast?: boolean; castFromHand?: boolean; mem?: Record<string, any>; on?: number; reason?: string; seen?: number;
}

const count = (o: Record<string, any>, key: string, n = 1) => { o[key] = (o[key] ?? 0) + n; };

export class Game {
  s: State;
  snap: Snapshot | null = null;
  constructor(s: State) { this.s = s; }

  static start(decks: [Deck, Deck], seed: number, cube: string[] = []): Game {
    const player = (d: Deck): PlayerState => ({ name: d.name, life: 20, poison: 0, pool: [], counters: {}, tax: 0, landsPlayed: 0, maxHand: 7, turn: {}, lastTurn: {}, game: {} });
    const s: State = {
      rng: seed >>> 0, nextId: 1, clock: 1, turn: 0, active: 0, step: 'start', steps: [], extraTurns: [], priority: 0, passes: 0, phaseStart: true,
      players: decks.map(player), objs: {}, zones: { library: [[], []], hand: [[], []], graveyard: [[], []] },
      battlefield: [], exile: [], command: [], outside: [[], []], stack: [], effects: [], triggers: [], attackers: [], defs: {}, cube, log: [],
    };
    const g = new Game(s);
    decks.forEach((d, p) => {
      for (const key of d.cards) g.add(key, p, hasConspiracy(g.def(key)) ? 'command' : g.def(key).supers.includes('Celestial') ? 'outside' : 'library');
      s.players[p].game.wholePool = !d.sideboard?.length; s.players[p].game.deckSize = d.cards.length;
      for (const key of d.sideboard ?? []) g.add(key, p, 'outside');
      g.shuffle(p);
    });
    s.active = g.random(2);
    return g;
  }

  // ---- copying ----

  clone(): Game { return new Game(cloneState(this.s)); }

  // ---- looking things up ----

  def(key: string): Def {
    const d = this.s.defs[key] ?? defs.get(key);
    if (!d) throw new Error(`Unknown card "${key}"`);
    return d;
  }
  touch() { this.snap = null; }
  get now(): Snapshot { return this.snap ?? compute(this); }
  chars(id: number): Chars {
    const o = this.s.objs[id];
    if (o.last) return o.last;
    const snap = this.now;
    return snap.chars.get(id) ?? offField(this, o, snap);
  }
  kw(id: number, k: string) { return this.chars(id).kw[k] ?? 0; }
  is(id: number, t: string) { return hasType(this.chars(id), t); }
  rules(name: string): Active[] { return (this.now.rules.get(name) ?? []).filter(r => holds(this, r.ab.iff, this.ctxOf(r))); }
  /** Rules changes with this name that cover the given object. */
  rulesFor(name: string, id: number): Active[] {
    return this.rules(name).filter(r => (r.args?.objs ? r.args.objs.includes(id)
      : r.ab.affects ? matches(this, this.s.objs[id], r.ab.affects, this.ctxOf(r)) : r.src === id));
  }
  ctxOf(r: Active): Ctx { return { src: r.src, ctrl: r.ctrl, x: r.x, vars: r.vars ?? {} }; }
  isToken(o: Obj) { return !!o.token || (o.zone === 'battlefield' && this.s.effects.length + this.s.battlefield.length > 0 && !!this.snap?.rules.get('allTokens')?.length && this.chars(o.id).types.includes('Creature')); }
  inZone(z: Zone): number[] {
    const s = this.s;
    if (z === 'library' || z === 'hand' || z === 'graveyard') return [...s.zones[z][0], ...s.zones[z][1]];
    if (z === 'stack') return s.stack.flatMap(i => (i.obj === undefined ? [] : [i.obj]));
    if (z === 'outside') return s.outside.flat();
    return z === 'gone' ? [] : [...s[z]];
  }
  /** Follow a card that has moved since. */
  follow(id: number): number { let o = this.s.objs[id]; while (o?.next !== undefined) o = this.s.objs[o.next]; return o?.id ?? id; }
  controls(p: number, f: Filter = {}): number[] {
    const ctx: Ctx = { src: -1, ctrl: p, vars: {} };
    return this.s.battlefield.filter(id => this.s.objs[id].ctrl === p && matches(this, this.s.objs[id], f, ctx));
  }
  get over() { return this.s.winner !== undefined; }

  /** Who answers this player's questions: usually the player, unless someone controls them this turn. */
  decider(p: number): number { const c = this.s.players[p].game.puppet; return c && c.turn === this.s.turn ? c.by : p; }

  // ---- randomness ----

  random(n: number): number {
    let t = (this.s.rng = (this.s.rng + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n);
  }
  mix<T>(xs: T[]): T[] {
    for (let i = xs.length - 1; i > 0; i--) { const j = this.random(i + 1); [xs[i], xs[j]] = [xs[j], xs[i]]; }
    return xs;
  }
  shuffle(p: number) { const lib = this.mix(this.s.zones.library[p]); for (const id of lib) this.s.objs[id].seen = 0; }

  log(text: string) { this.s.log.push(text); }
  who(p: number) { return this.s.players[p].name; }

  // ---- asking players ----

  *pick(p: number, ids: number[], min: number, max: number, prompt: string, src?: number, why = 'good'): Gen<number[]> {
    max = Math.min(max, ids.length); min = Math.min(min, max);
    if (max === 0 || (min === max && ids.length === max)) return ids.slice(0, max);
    const answer: number[] = yield { type: 'choose', player: p, prompt, options: ids, min, max, src, why };
    return answer;
  }
  *confirm(p: number, prompt: string, src?: number, why = 'good'): Gen<boolean> { return yield { type: 'yesno', player: p, prompt, src, why }; }
  *option(p: number, options: string[], prompt: string, src?: number): Gen<number> {
    return options.length === 1 ? 0 : yield { type: 'option', player: p, prompt, options, src };
  }
  *number(p: number, min: number, max: number, prompt: string, src?: number): Gen<number> {
    return max <= min ? min : yield { type: 'number', player: p, prompt, min, max, src };
  }

  // ---- making and moving objects ----

  add(key: string, owner: number, zone: Zone, more: Partial<Obj> = {}): number {
    const s = this.s, id = s.nextId++;
    s.objs[id] = { id, card: id, defs: [key], orig: key, owner, ctrl: owner, zone, ts: s.clock++, counters: {}, mem: {}, ...more };
    this.place(s.objs[id]);
    return id;
  }
  private place(o: Obj, bottom = false) {
    const s = this.s;
    if (o.zone === 'library') { if (bottom) s.zones.library[o.owner].push(o.id); else s.zones.library[o.owner].unshift(o.id); }
    else if (o.zone === 'hand' || o.zone === 'graveyard') s.zones[o.zone][o.owner].push(o.id);
    else if (o.zone === 'outside') s.outside[o.owner].push(o.id);
    else if (o.zone !== 'stack' && o.zone !== 'gone') s[o.zone].push(o.id);
    this.touch();
  }
  private remove(o: Obj) {
    const s = this.s, z = o.zone;
    const from = z === 'library' || z === 'hand' || z === 'graveyard' ? s.zones[z][o.owner] : z === 'outside' ? s.outside[o.owner] : z === 'stack' || z === 'gone' ? [] : s[z];
    const i = from.indexOf(o.id);
    if (i >= 0) from.splice(i, 1);
  }

  *move(id: number, to: Zone, opts: MoveOptions = {}): Gen<number | undefined> { return (yield* this.moveAll([id], to, opts))[0]; }

  /** Move objects at the same time. Returns what they became; nothing for those that no longer exist. */
  *moveAll(ids: number[], to: Zone, opts: MoveOptions = {}): Gen<number[]> {
    const s = this.s, before = this.now;
    const entering: { old: Obj; o: Obj }[] = [], left: { old: Obj; o?: Obj; to: Zone }[] = [];
    for (const id of new Set(ids)) {
      const old = s.objs[id];
      if (!old || old.zone === 'gone') continue;
      if (old.zone === 'battlefield' && this.rulesFor('cantLeave', id).length) continue;
      if (old.zone === 'exile' && this.rules('cantLeaveExile').length) continue;
      old.last = this.chars(id);
      const dest = this.destination(old, to);
      const cards = [{ card: old.card, orig: old.orig, owner: old.owner, token: old.token }, ...(dest === 'battlefield' ? [] : old.under ?? [])];
      this.remove(old);
      cards.forEach((c, i) => {
        const stays = dest === 'battlefield' || dest === 'stack' || !(c.token || old.isCopy) || (c.token && s.players[c.owner].game.tokensAreCards && dest !== 'library');
        const o: Obj = {
          id: s.nextId++, card: c.card, orig: c.orig, owner: c.owner, ctrl: dest === 'battlefield' || dest === 'stack' ? opts.ctrl ?? c.owner : c.owner,
          defs: dest === 'battlefield' || dest === 'stack' ? opts.defs ?? (old.zone === 'stack' || old.token ? old.defs : [c.orig]) : [c.orig],
          zone: dest, ts: s.clock++, counters: dest !== 'battlefield' && i === 0 ? { ...opts.counters } : {}, mem: { ...opts.mem, came: s.turn, cameFrom: old.zone }, seen: dest === 'hand' || dest === 'library' ? (opts.seen ?? (dest === 'hand' ? (old.seen ?? 0) | (1 << c.owner) | (old.zone === 'library' ? 0 : 3) : old.zone === 'library' ? old.seen : 3)) : 3,
        };
        if (c.token) o.token = true;
        if (old.isCopy) { if (dest === 'battlefield') o.token = true; else o.isCopy = true; }
        if (old.token && old.mods && dest !== 'battlefield') o.mods = old.mods;
        if (dest === 'battlefield') { o.mods = [...(old.zone === 'stack' ? old.mods ?? [] : []), ...(opts.mods ?? [])]; if (old.under) o.under = old.under; }
        if (opts.facedown) { o.facedown = opts.facedown; o.seen = opts.seen ?? 1 << o.ctrl; }
        if (i === 0) { old.next = o.id; old.zone = 'gone'; old.goneTurn = s.turn; }
        s.objs[o.id] = o;
        if (!stays) { o.zone = 'gone'; o.last = old.last; o.goneTurn = s.turn; } else if (dest === 'battlefield') entering.push({ old, o }); else this.place(o, opts.bottom || (dest === 'library' && dest !== to));
        left.push({ old, o: stays ? o : undefined, to: dest });
      });
      this.touch();
    }

    for (const { old, o } of entering) yield* this.enter(old, o, opts);

    // Look at the board as it was before for things leaving, and as it is now for the rest.
    if (this.origin.size > 4000) for (const id of this.origin.keys()) if (!s.objs[id]) this.origin.delete(id);
    const gy: { in: number[]; out: number[] }[] = [{ in: [], out: [] }, { in: [], out: [] }];
    for (const { old, o, to } of left) {
      const from = entering.find(e => e.old === old) ? old.zone : undefined;
      const origin = this.origin.get(old.id) ?? 'gone'; void from;
      if (origin === 'battlefield') {
        const ev = { obj: old.id, p: old.ctrl, to, now: o?.id, reason: opts.reason };
        this.emit({ e: 'leaves', ...ev }, before);
        if (to === 'graveyard') { this.emit({ e: 'dies', ...ev }, before); if (old.last!.types.includes('Creature')) count(s.players[old.ctrl].turn, 'creaturesDied'); }
        count(s.players[old.ctrl].turn, 'permanentsLeft');
      }
      if (to === 'graveyard' && o) { gy[o.owner].in.push(o.id); this.emit({ e: 'toGraveyard', obj: o.id, old: old.id, p: o.owner, from: origin }); }
      if (origin === 'graveyard') { gy[old.owner].out.push(old.id); count(s.players[old.owner].turn, 'leftGraveyard'); }
      if (to === 'exile' && o) this.emit({ e: 'exiled', obj: o.id, old: old.id, p: o.owner, from: origin });
      if (to === 'hand' && o) this.emit({ e: 'toHand', obj: o.id, p: o.owner, from: origin });
    }
    gy.forEach((c, p) => {
      if (c.in.length) this.emit({ e: 'gyIn', p, n: c.in.length, objs: c.in, library: c.in.filter(id => this.cameFrom(id) === 'library') });
      if (c.in.length + c.out.length) this.emit({ e: 'gyChange', p, n: c.in.length + c.out.length, out: c.out.length, objs: [...c.in, ...c.out] });
    });
    for (const { old, o } of entering) {
      if (o.zone !== 'battlefield') continue;
      this.emit({ e: 'enters', obj: o.id, p: o.ctrl, from: this.origin.get(old.id), cast: !!opts.cast, fromHand: !!opts.castFromHand });
      if (this.is(o.id, 'Land')) this.emit({ e: 'landfall', obj: o.id, p: o.ctrl });
    }
    return left.flatMap(l => (l.o && l.o.zone !== 'gone' ? [l.o.id] : []));
  }
  private origin = new Map<number, Zone>();
  cameFrom(id: number): Zone | undefined { for (const o of Object.values(this.s.objs)) if (o.next === id) return this.origin.get(o.id); }

  /** Combine objects into one. The first one already on the battlefield stays; otherwise the first one moves there. */
  *combine(ids: number[], opts: MoveOptions = {}): Gen<number | undefined> {
    const s = this.s, left: number[][] = [[], []];
    ids = [...new Set(ids)].filter(id => s.objs[id] && !['gone', 'stack'].includes(s.objs[id].zone));
    if (!ids.length) return undefined;
    const base = ids.find(id => s.objs[id].zone === 'battlefield') ?? ids[0], rest = ids.filter(id => id !== base);
    const faces = (id: number) => (s.objs[id].zone === 'battlefield' ? s.objs[id].defs : [s.objs[id].orig]);
    const defs = opts.defs ?? ids.flatMap(faces), under = [...(s.objs[base].under ?? [])];
    for (const id of rest) {
      const o = s.objs[id];
      o.last = this.chars(id);
      if (o.zone === 'graveyard') { left[o.owner].push(id); count(s.players[o.owner].turn, 'leftGraveyard'); }
      this.remove(o);
      under.push({ card: o.card, orig: o.orig, owner: o.owner, token: o.token }, ...(o.under ?? []));
      o.zone = 'gone'; o.goneTurn = s.turn; o.next = base;
      s.attackers = s.attackers.filter(a => a.id !== id);
    }
    const o = s.objs[base];
    o.under = under;
    this.touch();
    let now: number | undefined = base;
    if (o.zone === 'battlefield') { o.defs = defs; if (opts.mods) o.mods = [...(o.mods ?? []), ...opts.mods]; o.ts = s.clock++; this.touch(); } else now = yield* this.move(base, 'battlefield', { ...opts, defs });
    left.forEach((out, p) => { if (out.length) this.emit({ e: 'gyChange', p, n: out.length, out: out.length, objs: out }); });
    return now;
  }

  /** Effects that send a card somewhere else than expected. */
  private destination(o: Obj, to: Zone): Zone {
    this.origin.set(o.id, o.zone);
    if (to === 'graveyard') {
      if (o.zone === 'battlefield' && o.counters.finality > 0) return 'exile';
      if (o.mem.exileIfLeaves) return 'exile';
    } else if (o.zone === 'battlefield' && o.mem.exileIfLeaves && to !== 'exile') return 'exile';
    if ((to === 'graveyard' || to === 'exile') && this.s.players[o.owner].game.commanders?.includes(o.card)) return 'command';
    for (const r of this.rulesFor('goesTo', o.id)) if (r.args.from.includes(to) && r.args.to !== to) return r.args.to;
    return to;
  }

  /** Put an object onto the battlefield, applying everything that changes how it enters. */
  private *enter(old: Obj, o: Obj, opts: MoveOptions): Gen {
    const s = this.s;
    o.since = s.turn; o.ctrl0 = o.ctrl;
    if (opts.tapped) o.tapped = true;
    if (opts.on !== undefined) o.on = opts.on;
    Object.assign(o.counters, opts.counters);
    const front = this.def(o.defs[0]), other = front.back && this.def(front.back);
    if (other && !opts.cast && !opts.defs && !o.facedown && !front.isBack && other.abilities.some(a => a.rule === 'entersEitherSide') && (yield* this.confirm(o.ctrl, `Have it enter as ${other.name}?`, o.id, 'otherSide'))) { o.defs = [other.key]; this.touch(); }
    if (!o.facedown) {
      const ctx: Ctx = { src: o.id, ctrl: o.ctrl, x: o.mem.x, vars: { cast: opts.cast, from: this.origin.get(old.id) } };
      const own = (rule: string) => this.chars(o.id).abilities.filter(a => a.k === 'static' && a.rule === rule && holds(this, a.iff, ctx));
      for (const a of own('copyAs')) yield* run(this, a.args.do, ctx);
      this.touch();
      for (const a of own('asEnters')) yield* run(this, a.args.do, ctx);
      this.touch();
      if (own('entersTapped').length || this.rulesFor('otherEnterTapped', o.id).length) o.tapped = true;
      for (const a of own('entersWith')) yield* this.addCounters(o.id, a.args.kind, amt(this, a.args.n, ctx), true);
      for (const r of this.rulesFor('otherEnterWith', o.id)) if (r.src !== o.id) yield* this.addCounters(o.id, r.args.kind, amt(this, r.args.n, this.ctxOf(r)), true);
      const ch = this.chars(o.id), d = this.def(o.defs[0]);
      if (d.loyalty && ch.types.includes('Planeswalker')) yield* this.addCounters(o.id, 'loyalty', d.loyalty, true);
      if (d.loyalty && ch.types.includes('Battle')) yield* this.addCounters(o.id, 'defense', d.loyalty, true);
      if (ch.types.includes('Battle')) o.mem.protector ??= ch.subs.includes('Siege') ? 1 - o.ctrl : o.ctrl;
      if (ch.subs.includes('Saga')) o.counters.lore = 1;
      if (ch.subs.includes('Aura') && o.on === undefined) {
        const spot = this.auraSpots(o);
        const chosen = yield* this.pick(o.ctrl, spot, 1, 1, `Choose what ${ch.name} enchants`, o.id);
        if (!chosen.length) { o.zone = 'graveyard'; this.place(o); return; }
        o.on = chosen[0];
      }
    }
    this.place(o);
    if (opts.attacking) { o.tapped = opts.tapped ?? true; s.attackers.push({ id: o.id, target: opts.attacking, blockers: [] }); }
    if (o.counters.lore) this.emit({ e: 'lore', obj: o.id, p: o.ctrl, n: 1 });
    void old;
  }

  auraSpots(o: Obj): number[] {
    const e = this.chars(o.id).abilities.find(a => a.kw === 'enchant');
    if (!e) return [];
    const f: Filter = e.args;
    return this.inZone(f.zone ?? 'battlefield').filter(id => id !== o.id && matches(this, this.s.objs[id], f, { src: o.id, ctrl: o.ctrl, vars: {} }));
  }

  // ---- tokens and copies ----

  /** Register a card made up during the game, such as a token an effect describes. */
  invent(raw: RawCard & { kw?: string[] }, abilities: Ab[] = []): string {
    const all: Ab[] = [...(raw.kw ?? []).map((kw): Ab => ({ k: 'kw', kw })), ...abilities];
    const known = raw.text ? undefined : defs.get(`token:${raw.name}`);
    if (known && !all.length && !raw.power) return known.key;
    const key = `made:${JSON.stringify([raw, all])}`;
    this.s.defs[key] ??= { ...makeDef(key, raw, all), token: true };
    return key;
  }

  *createTokens(p: number, key: string, n: number, opts: MoveOptions & { copyOf?: number } = {}): Gen<number[]> {
    let batch: { key: string; n: number; src?: Obj }[] = [{ key, n, src: opts.copyOf === undefined ? undefined : this.s.objs[opts.copyOf] }];
    for (const r of this.rules('tokenAlso')) if (r.ctrl === p) batch = batch.flatMap(b => {
      const d = this.def(b.key);
      return r.args.kinds.some((k: string) => d.subs.includes(k)) ? r.args.kinds.map((k: string) => ({ key: `token:${k}`, n: b.n })) : [b];
    });
    for (const r of this.rules('tokenTimes')) if (r.ctrl === p) for (const b of batch) b.n *= r.args.n;
    // A player can have this many tokens, like on Arena.
    let room = MOST_TOKENS - this.s.battlefield.filter(id => this.s.objs[id].token && this.s.objs[id].ctrl === p).length;
    for (const b of batch) { b.n = Math.max(0, Math.min(b.n, room)); room -= b.n; }
    const made: number[] = [];
    for (const b of batch) for (let i = 0; i < b.n; i++) {
      const id = this.s.nextId++;
      const mods = mergeMods(...(b.src?.mods ?? []), ...(opts.mods ?? []));
      this.s.objs[id] = { id, card: id, orig: b.key, defs: b.src ? [...b.src.defs] : [b.key], owner: p, ctrl: p, zone: 'gone', ts: this.s.clock++, counters: {}, mem: { ...opts.mem }, token: true, seen: 3, mods };
      const o = this.s.objs[id];
      o.zone = 'battlefield';
      yield* this.enter(o, o, opts);
      if (o.zone === 'battlefield') made.push(id);
    }
    for (const id of made) {
      this.emit({ e: 'enters', obj: id, p, from: 'gone' });
      this.emit({ e: 'tokenMade', obj: id, p });
      if (this.is(id, 'Land')) this.emit({ e: 'landfall', obj: id, p });
    }
    if (made.length) { count(this.s.players[p].turn, 'tokens', made.length); this.log(`${this.who(p)} creates ${made.length} ${this.chars(made[0]).name}`); }
    return made;
  }

  // ---- events and triggers ----

  emit(ev: GameEvent, snap: Snapshot = this.now) {
    for (const t of snap.trigs.get(ev.e) ?? []) {
      const ctx: Ctx = { src: t.src, ctrl: t.ctrl, ev, x: t.x, vars: t.vars ?? {} };
      if (!holds(this, t.ab.when, ctx) || !holds(this, t.ab.iff, ctx)) continue;
      const mem = this.s.objs[t.src]?.mem;
      if (t.ab.limit && mem) {
        const key = `used:${t.ab.key ?? t.ab.text}`;
        const used = mem[key]?.turn === this.s.turn || t.ab.limit === 'game' ? mem[key]?.n ?? 0 : 0;
        if (used >= (typeof t.ab.limit === 'number' ? t.ab.limit : 1)) continue;
        mem[key] = { turn: this.s.turn, n: used + 1 };
      }
      if (t.effect !== undefined) {
        const e = this.s.effects.find(x => x.id === t.effect);
        if (!e) continue;
        if (e.once) this.s.effects.splice(this.s.effects.indexOf(e), 1);
      }
      let times = 1;
      for (const r of snap.rules.get('triggerAgain') ?? []) if (r.ctrl === t.ctrl && holds(this, r.args.when, { src: t.src, ctrl: r.ctrl, ev, vars: {} })) times += r.args.n ? amt(this, r.args.n, this.ctxOf(r)) : 1;
      for (let i = 0; i < times; i++) this.s.triggers.push({ ab: t.ab, src: t.src, ctrl: t.ctrl, ev, x: t.x, vars: t.vars });
    }
    if (ev.e !== 'tapped') this.touch();
  }

  effect(e: Partial<Effect> & Pick<Effect, 'src' | 'ctrl' | 'until'>): Effect {
    const made: Effect = { id: this.s.nextId++, ts: this.s.clock++, turn: this.s.turn, ...e };
    this.s.effects.push(made);
    this.touch();
    return made;
  }
  controlChanged(o: Obj, p: number) {
    o.ctrl = p; o.since = this.s.turn;
    this.s.attackers = this.s.attackers.filter(a => a.id !== o.id);
  }

  // ---- basic actions ----

  tap(id: number) {
    const o = this.s.objs[id];
    if (o.tapped || o.zone !== 'battlefield') return false;
    o.tapped = true; this.touch();
    this.emit({ e: 'tapped', obj: id, p: o.ctrl });
    if (o.counters.vitality > 0) { o.counters.vitality--; o.tapped = false; }
    return true;
  }
  untap(id: number) {
    const o = this.s.objs[id];
    if (!o.tapped || o.zone !== 'battlefield') return false;
    if (o.counters.stun > 0) { o.counters.stun--; this.touch(); return false; }
    o.tapped = false; this.touch();
    this.emit({ e: 'untapped', obj: id, p: o.ctrl });
    return true;
  }

  *draw(p: number, n = 1): Gen<number[]> {
    const s = this.s, got: number[] = [];
    n = Math.min(n, s.zones.library[p].length + MOST_REPEATS);
    for (let i = 0; i < n && !this.over; i++) {
      if (this.rules('cantDraw').some(r => !r.args?.exempt?.includes(p) && !(r.args?.ignore && s.players[p].turn[r.args.ignore]))) break;
      const lib = s.zones.library[p];
      const other = this.rules('insteadOfDraw').find(r => r.ctrl === p && (!r.args.empty || !lib.length));
      if (other) { yield* run(this, other.args.do, { ...this.ctxOf(other) }); if (!other.args.may) continue; if (s.players[p].game.drewElse) { s.players[p].game.drewElse = false; continue; } }
      if (!lib.length) { s.players[p].game.drewEmpty = true; break; }
      const id = (yield* this.move(lib[0], 'hand'))!;
      if (this.rules('revealDraws').some(r => r.ctrl !== p)) { s.objs[id].seen = 3; this.log(`${this.who(p)} draws ${this.chars(id).name}`); }
      got.push(id);
      const turn = s.players[p].turn;
      count(turn, 'draws');
      if (s.step === 'draw' && s.active === p) count(turn, 'drawStepDraws');
      (turn.drawn ??= []).push(id);
      this.emit({ e: 'draw', p, obj: id, n: turn.draws, first: s.step === 'draw' && s.active === p && turn.drawStepDraws === 1 });
    }
    return got;
  }

  *discard(p: number, ids: number[]): Gen<number[]> {
    const out: number[] = [];
    for (const id of ids) {
      if (this.s.objs[id].zone !== 'hand') continue;
      const madness = this.chars(id).abilities.find(a => a.kw === 'madness');
      const mana = this.chars(id).cost;
      const now = yield* this.move(id, madness ? 'exile' : 'graveyard', { reason: 'discard' });
      count(this.s.players[p].turn, 'discards');
      if (now !== undefined) out.push(now);
      this.emit({ e: 'discard', p, obj: id, now });
      if (madness && now !== undefined) this.s.triggers.push({ ab: { k: 'trig', text: 'Madness', do: [{ op: 'madness', cost: madness.kwCost ?? { mana } }] }, src: now, ctrl: p, ev: { e: 'discard' } });
    }
    return out;
  }

  *mill(p: number, n: number): Gen<number[]> {
    const ids = yield* this.moveAll(this.s.zones.library[p].slice(0, Math.max(0, n)), 'graveyard', { reason: 'mill' });
    if (ids.length) this.log(`${this.who(p)} mills ${ids.map(id => this.chars(id).name).join(', ')}`);
    return ids;
  }

  *destroy(ids: number[], opts: { noRegen?: boolean } = {}): Gen<number[]> {
    void opts;
    const doomed = ids.filter(id => {
      const o = this.s.objs[id];
      if (o.zone !== 'battlefield' || this.kw(id, 'indestructible')) return false;
      if (o.counters.shield > 0) { o.counters.shield--; this.touch(); return false; }
      return true;
    });
    return yield* this.die(doomed, 'destroy');
  }

  /** Put permanents into the graveyard, letting "if this would die" effects step in. */
  *die(ids: number[], reason: string): Gen<number[]> {
    const gone: number[] = [], normal: number[] = [];
    for (const id of ids) {
      const swap = this.rulesFor('insteadOfDying', id)[0];
      if (swap && this.is(id, 'Creature')) { yield* run(this, swap.args.do, { ...this.ctxOf(swap), vars: { it: [id] } }); if (this.s.objs[id].zone === 'gone') gone.push(id); } else normal.push(id);
    }
    yield* this.moveAll(normal, 'graveyard', { reason });
    return [...gone, ...normal.filter(id => this.s.objs[id].zone === 'gone')];
  }

  *sacrifice(p: number, ids: number[]): Gen<number[]> {
    const mine = ids.filter(id => this.s.objs[id].zone === 'battlefield' && this.s.objs[id].ctrl === p);
    const before = this.now;
    yield* this.moveAll(mine, 'graveyard', { reason: 'sacrifice' });
    for (const id of mine) {
      count(this.s.players[p].turn, 'sacrificed');
      (this.s.players[p].turn.sacrificedCards ??= []).push(id);
      this.emit({ e: 'sacrifice', p, obj: id, now: this.s.objs[id].next }, before);
    }
    return mine;
  }

  *addCounters(id: number, kind: string, n: number, entering = false): Gen {
    const o = this.s.objs[id];
    if (n <= 0 || (!entering && o.zone !== 'battlefield' && o.zone !== 'exile')) return;
    if (o.zone !== 'exile') for (const r of this.rules('counterTimes')) if (r.ctrl === o.ctrl) n *= r.args.n;
    n = Math.min(n, MOST_COUNTERS - (o.counters[kind] ?? 0));
    if (n <= 0) return;
    count(o.counters, kind, n);
    this.touch();
    this.emit({ e: 'counters', obj: id, p: o.ctrl, kind, n });
  }
  removeCounters(id: number, kind: string, n: number): number {
    const o = this.s.objs[id], k = Math.min(n, o.counters[kind] ?? 0);
    if (k > 0) { o.counters[kind] -= k; if (!o.counters[kind]) delete o.counters[kind]; this.touch(); this.emit({ e: 'countersRemoved', obj: id, p: o.ctrl, kind, n: k }); }
    return k;
  }

  gainLife(p: number, n: number) {
    if (n <= 0 || this.rules('noLifeGain').length) return;
    this.s.players[p].life += n; count(this.s.players[p].turn, 'gained', n);
    this.emit({ e: 'gainLife', p, n });
  }
  *loseLife(p: number, n: number, src?: number): Gen<number> {
    if (n <= 0) return 0;
    for (const r of this.rules('onlyEmblemsDrain')) if (r.ctrl !== p && !(src !== undefined && this.s.objs[src]?.mem.emblem)) return 0;
    const shields = this.rules('insteadOfLifeLoss').find(r => r.ctrl === p);
    if (shields) { yield* run(this, shields.args.do, this.ctxOf(shields)); return 0; }
    this.s.players[p].life -= n; count(this.s.players[p].turn, 'lost', n);
    const rival = this.s.players[1 - p];
    if (this.s.active === 1 - p && rival.game.speed >= 1 && rival.game.speed < 4 && !rival.turn.sped) { rival.game.speed++; rival.turn.sped = true; this.touch(); this.log(`${this.who(1 - p)} is now at speed ${rival.game.speed}`); }
    this.emit({ e: 'loseLife', p, n });
    return n;
  }

  /** Damage dealt at the same time. */
  *damage(hits: { src: number; to: TargetId; n: number }[], combat = false): Gen<number> {
    let total = 0;
    const lifelink = new Map<number, number>();
    for (const hit of hits) {
      const src = this.s.objs[hit.src], ch = this.chars(hit.src);
      let n = hit.n, to = hit.to;
      if (n <= 0) continue;
      const prevented = this.rules('preventDamage').find(r => {
        const a = r.args;
        if (a.toObjs && !('o' in to && a.toObjs.includes(to.o))) return false;
        return !a.exceptFrom || !matches(this, src, a.exceptFrom, this.ctxOf(r), ch);
      });
      if (prevented && !(combat && this.rules('cantPrevent').some(r => r.ctrl === src.ctrl))) { if (prevented.args.do) yield* run(this, prevented.args.do, { ...this.ctxOf(prevented), ev: { e: 'prevented', p: src.ctrl, n } }); continue; }
      if (this.protectedFrom(to, src)) continue;
      for (const r of this.rules('damageAdd')) if (r.ctrl === src.ctrl && (!r.args.noncombat || !combat) && ('p' in to ? to.p !== r.ctrl : 'o' in to && this.s.objs[to.o].ctrl !== r.ctrl)) n += r.args.n;
      for (const r of this.rules('damageTimes')) if (r.ctrl === src.ctrl && (!r.args.f || matches(this, src, r.args.f, this.ctxOf(r), ch))) n *= r.args.n;
      to = yield* this.formation(to, n);

      if ('p' in to) {
        const p = to.p, me = this.s.players[p];
        const swap = this.rules('insteadOfDamage').find(r => r.ctrl !== p);
        if (swap) { yield* run(this, swap.args.do, { ...this.ctxOf(swap), ev: { e: 'damagePlayer', p, n } }); continue; }
        if (ch.kw.infect) me.poison += n; else yield* this.loseLife(p, n, hit.src);
        if (combat && ch.kw.toxic) me.poison += ch.kw.toxic;
        count(me.turn, 'damaged', n); if (combat) { count(this.s.players[src.ctrl].turn, 'combatHits'); src.mem.hitPlayer = this.s.turn; } else count(me.turn, 'noncombatDamage', n);
        this.emit({ e: 'damagePlayer', obj: hit.src, p, n, combat });
        if (combat) this.emit({ e: 'combatDamagePlayer', obj: hit.src, p, n });
        if (combat && src.ctrl !== p && this.s.monarch === p) { this.s.monarch = src.ctrl; this.touch(); this.log(`${this.who(src.ctrl)} becomes the monarch`); }
        if (combat && src.ctrl !== p && this.s.initiative === p) this.own(src.ctrl, 'Take the initiative', [{ op: 'initiative' }]);
      } else if ('o' in to) {
        const o = this.s.objs[to.o];
        if (o.zone === 'stack') { yield* this.damageSpell(o, n); continue; }
        if (o.zone !== 'battlefield') continue;
        if (o.counters.shield > 0) { o.counters.shield--; this.touch(); continue; }
        if (o.mem.prevent?.turn === this.s.turn && o.mem.prevent.n > 0) { const k = Math.min(n, o.mem.prevent.n); o.mem.prevent.n -= k; n -= k; if (!n) continue; }
        const tc = this.chars(o.id);
        let excess = 0;
        if (tc.types.includes('Creature')) {
          const need = Math.max(0, (ch.kw.deathtouch ? Math.min(1, this.lethal(o.id)) : this.lethal(o.id)));
          excess = Math.max(0, n - need);
          if (ch.kw.infect) yield* this.addCounters(o.id, '-1/-1', n); else o.damage = (o.damage ?? 0) + n;
          if (ch.kw.deathtouch) o.deathtouched = true;
        }
        if (tc.types.includes('Planeswalker')) { excess = Math.max(excess, n - (o.counters.loyalty ?? 0)); this.removeCounters(o.id, 'loyalty', n); }
        if (tc.types.includes('Battle')) { o.mem.hitBy = src.ctrl; this.removeCounters(o.id, 'defense', n); }
        (src.mem.damagedThisTurn ??= []).push(o.id);
        this.touch();
        this.emit({ e: 'damaged', obj: o.id, p: o.ctrl, n, by: hit.src, combat, excess });
      }
      this.emit({ e: 'dealsDamage', obj: hit.src, p: src.ctrl, n, combat });
      total += n;
      if (ch.kw.lifelink) lifelink.set(src.ctrl, (lifelink.get(src.ctrl) ?? 0) + n);
    }
    for (const [p, n] of lifelink) this.gainLife(p, n);
    return total;
  }

  /** How much more damage would kill it. */
  lethal(id: number): number {
    const ch = this.chars(id);
    const size = this.rules('lethalByPower').some(r => r.ctrl === this.s.objs[id].ctrl) ? ch.power : ch.toughness;
    return size - (this.s.objs[id].damage ?? 0);
  }

  /** Formation: the first damage each turn may be taken by another creature in formation. A player can be in formation too. */
  private *formation(to: TargetId, n: number): Gen<TargetId> {
    if ('s' in to) return to;
    const creature = 'o' in to ? to.o : undefined, me = creature === undefined ? (to as { p: number }).p : this.s.objs[creature].ctrl;
    const mem = creature === undefined ? this.s.players[me].game : this.s.objs[creature].mem;
    if (mem.formation === this.s.turn) return to;
    if (creature === undefined ? !this.rules('playerFormation').some(r => r.ctrl === me) : this.s.objs[creature].zone !== 'battlefield' || !this.kw(creature, 'formation')) return to;
    const others = this.controls(me).filter(id => id !== creature && this.kw(id, 'formation') && this.is(id, 'Creature'));
    if (!others.length) return to;
    mem.formation = this.s.turn;
    const taker = yield* this.pick(me, others, 0, 1, `Formation: have another creature take ${n} damage instead of ${creature === undefined ? 'you' : this.chars(creature).name}?`, creature, 'formation');
    return taker.length ? { o: taker[0] } : to;
  }

  private *damageSpell(o: Obj, n: number): Gen {
    o.damage = (o.damage ?? 0) + n;
    const ch = this.chars(o.id);
    if ((ch.types.includes('Creature') && o.damage >= ch.toughness) || (ch.types.includes('Planeswalker') && o.damage >= (this.def(o.defs[0]).loyalty ?? 0))) yield* cast.counter(this, o.id);
  }

  protectedFrom(to: TargetId, src: Obj, attached = false): boolean {
    if ('p' in to) return this.rules('playerProtection').some(r => r.ctrl === to.p);
    if (!('o' in to)) return false;
    return this.rulesFor('protection', to.o).some(r => !(attached && r.args.keepsEquipment) && matches(this, src, r.args.from, { src: to.o, ctrl: this.s.objs[to.o].ctrl, vars: {} }));
  }

  attach(id: number, on: number) { const o = this.s.objs[id]; if (o.zone !== 'battlefield' || this.s.objs[on]?.zone !== 'battlefield' || id === on) return; o.on = on; o.ts = this.s.clock++; this.touch(); this.emit({ e: 'attached', obj: id, to: on, p: o.ctrl }); }

  // ---- state-based actions ----

  /** Repeat until nothing more happens. Returns whether anything did. */
  *stateBased(): Gen<boolean> {
    let any = false;
    while (!this.over) {
      const s = this.s;
      for (const p of [0, 1]) {
        const me = s.players[p];
        if (!me.lost && this.rules('cantLose').some(r => r.ctrl === p)) continue;
        if (!me.lost && ((me.life <= 0 && !this.rules('noLifeTotal').some(r => r.ctrl === p)) || me.poison >= 10 || me.game.drewEmpty || me.game.loses)) me.lost = me.poison >= 10 ? 'poison' : me.game.drewEmpty ? 'an empty library' : me.game.loses ?? 'damage';
      }
      const lost = [0, 1].filter(p => s.players[p].lost);
      if (lost.length) { s.winner = lost.length === 2 ? -1 : 1 - lost[0]; for (const p of lost) this.log(`${this.who(p)} loses (${s.players[p].lost})`); return true; }

      const dead: number[] = [], destroyed: number[] = [];
      let changed = false;
      const unique = new Map<string, number[]>();
      for (const id of [...s.battlefield]) {
        const o = s.objs[id], ch = this.chars(id);
        if (ch.types.includes('Creature')) {
          if (ch.toughness <= 0) dead.push(id);
          else if ((o.damage ?? 0) > 0 && (this.lethal(id) <= 0 || o.deathtouched)) destroyed.push(id);
        }
        if (ch.types.includes('Planeswalker') && !(o.counters.loyalty > 0)) dead.push(id);
        if (ch.types.includes('Battle') && !(o.counters.defense > 0) && !s.triggers.some(t => t.src === id) && !s.stack.some(i => i.src === id)) { yield* this.defeat(id); changed = true; continue; }
        if (o.counters['+1/+1'] > 0 && o.counters['-1/-1'] > 0) { const n = Math.min(o.counters['+1/+1'], o.counters['-1/-1']); this.removeCounters(id, '+1/+1', n); this.removeCounters(id, '-1/-1', n); changed = true; }
        if (ch.supers.includes('Legendary')) { const key = `${o.ctrl}:${ch.name}`; unique.set(key, [...(unique.get(key) ?? []), id]); }
        if (o.on !== undefined) {
          const host = s.objs[o.on], inYard = host?.zone === 'graveyard';
          const ok = host && (host.zone === 'battlefield' || inYard);
          const aura = ch.subs.includes('Aura');
          if (aura && (!ok || ch.types.includes('Creature') || !this.auraSpots(o).includes(o.on) || this.protectedFrom({ o: o.on }, o))) {
            if (o.mem.bestowed) { o.on = undefined; o.mem.bestowed = false; s.effects = s.effects.filter(e => !(e.src === id && e.args?.bestow)); this.touch(); changed = true; } else dead.push(id);
          } else if (!aura && (!ok || !ch.subs.some(x => x === 'Equipment' || x === 'Extension') || !(this.is(o.on, 'Creature') || ch.subs.includes('Extension')) || (ch.types.includes('Creature') && !ch.kw.reconfigure && !ch.subs.includes('Extension')) || this.protectedFrom({ o: o.on }, o, true))) { o.on = undefined; this.touch(); changed = true; }
          if (ch.subs.includes('Role') && ok) {
            const newer = s.battlefield.some(r => r !== id && s.objs[r].on === o.on && s.objs[r].ctrl === o.ctrl && this.is(r, 'Role') && s.objs[r].ts > o.ts);
            if (newer) dead.push(id);
          }
        } else if (ch.subs.includes('Aura') && !ch.types.includes('Creature')) dead.push(id);
        const last = ch.subs.includes('Saga') ? Math.max(0, ...ch.abilities.map(a => a.args?.chapter ?? 0)) : 0;
        if (last && (o.counters.lore ?? 0) >= last && !s.triggers.some(t => t.src === id) && !s.stack.some(i => i.src === id)) { yield* this.sacrifice(o.ctrl, [id]); changed = true; }
        if (ch.kw['start your engines'] && !s.players[o.ctrl].game.speed) { s.players[o.ctrl].game.speed = 1; this.touch(); }
        if (ch.kw.ascend && !s.players[o.ctrl].game.blessing && this.controls(o.ctrl).length >= 10) { s.players[o.ctrl].game.blessing = true; this.touch(); }
      }
      for (const ids of unique.values()) if (ids.length > 1) {
        const keep = yield* this.pick(s.objs[ids[0]].ctrl, ids, 1, 1, 'Legend rule: choose which one to keep', undefined, 'keep');
        dead.push(...ids.filter(id => !keep.includes(id)));
      }
      const alive = (ids: number[]) => ids.filter(id => s.objs[id].zone === 'battlefield' && !this.rulesFor('cantLeave', id).length);
      if (alive(dead).length) { yield* this.die([...new Set(alive(dead))], 'sba'); changed = true; }
      if (alive(destroyed).length) {
        const before = alive(destroyed).length;
        yield* this.destroy(alive(destroyed));
        for (const id of alive(destroyed)) { s.objs[id].deathtouched = false; if (!this.kw(id, 'indestructible')) s.objs[id].damage = 0; }
        if (alive(destroyed).filter(id => this.kw(id, 'indestructible')).length < before) changed = true;
      }
      if (!changed) return any;
      any = true;
    }
    return any;
  }

  /** A battle that lost its last defense counter: exile it, then cast its other side. */
  private *defeat(id: number): Gen {
    const o = this.s.objs[id], d = this.def(o.defs[0]), by = o.mem.hitBy ?? o.ctrl;
    const winner = this.is(id, 'State') ? this.s.objs[o.on ?? id]?.owner ?? by : this.is(id, 'Siege') || this.is(id, 'Struggle') ? o.ctrl : by;
    this.log(`${d.name} is defeated`);
    const card = yield* this.move(id, 'exile');
    if (card === undefined || !d.back) return;
    if (this.def(d.back).abilities.some(a => a.rule === 'castEitherSide') && (yield* this.confirm(winner, `Cast ${d.name} again instead of ${this.def(d.back).name}?`, card, 'otherSide'))) yield* cast.castFree(this, winner, card, { defs: [d.key] });
    else if (this.def(d.back).types.includes('Land')) yield* this.move(card, 'battlefield', { ctrl: winner, defs: [d.back] });
    else yield* cast.castFree(this, winner, card, { defs: [d.back] });
  }

  // ---- turn structure ----

  *settle(): Gen {
    for (;;) {
      yield* this.stateBased();
      if (this.over || !this.s.triggers.length) return;
      yield* cast.stackTriggers(this);
    }
  }

  *begin(): Gen {
    const s = this.s;
    for (const p of [s.active, 1 - s.active]) yield* this.chooseCompanion(p);
    for (const p of [s.active, 1 - s.active]) yield* this.openingHand(p);
    for (const p of [s.active, 1 - s.active]) for (const id of [...s.zones.hand[p], ...s.zones.library[p], ...s.outside[p], ...s.command]) {
      const o = s.objs[id];
      if (o.owner !== p || o.zone === 'gone') continue;
      for (const a of this.def(o.orig).abilities) if (a.k === 'static' && a.rule === 'gameStart' && [a.args.zone].flat().includes(o.zone)) yield* run(this, a.args.do, { src: id, ctrl: p, vars: {} });
    }
    this.nextTurn(s.active);
  }

  /** A companion waits outside the game if the starting deck meets its condition. */
  private *chooseCompanion(p: number): Gen {
    const s = this.s, game = s.players[p].game;
    const ruleOf = (id: number) => this.def(s.objs[id].orig).abilities.find(a => a.rule === 'companion');
    for (const id of s.outside[p]) { const a = ruleOf(id); if (a?.args.ask) yield* run(this, a.args.ask, { src: id, ctrl: p, vars: {} }); }
    const able = s.outside[p].filter(id => { const a = ruleOf(id); return a && holds(this, { fn: a.args.check }, { src: id, ctrl: p, vars: {} }); });
    const many = s.outside[p].some(id => this.def(s.objs[id].orig).abilities.some(a => a.rule === 'manyCompanions'));
    const options = many && able.length ? s.outside[p].filter(id => ruleOf(id)) : able;
    const picks = yield* this.pick(p, options, 0, many ? options.length : 1, 'Choose your companion', undefined, 'companion');
    for (const id of picks) {
      const name = this.def(s.objs[id].orig).name;
      s.objs[id].mem.companion = name; s.objs[id].seen = 3;
      (game.companions ??= []).push(id); (game.companionNames ??= []).push(name);
      this.log(`${this.who(p)}'s companion is ${name}`);
      const a = ruleOf(id)!;
      if (a.args.do) yield* run(this, a.args.do, { src: id, ctrl: p, vars: {} });
    }
  }

  *openingHand(p: number): Gen {
    const s = this.s, size = 7 - this.rules('smallerHand').filter(r => r.ctrl === p).reduce((n, r) => n + r.args.n, 0);
    for (let taken = 0; ; taken++) {
      yield* this.moveAll(s.zones.library[p].slice(0, size), 'hand');
      const keep = taken >= 6 || !(yield { type: 'yesno', player: p, prompt: taken ? `Mulligan again? You will put ${taken + 1} cards back.` : 'Mulligan this hand?', why: 'mulligan', taken });
      if (keep) {
        const back = yield* this.pick(p, [...s.zones.hand[p]], taken, taken, `Put ${taken} card${taken === 1 ? '' : 's'} on the bottom`, undefined, 'bottom');
        yield* this.moveAll(back, 'library', { bottom: true });
        return;
      }
      if (this.rules('mulliganExile').some(r => r.ctrl === p) && (yield* this.confirm(p, 'Exile your hand instead of shuffling it in?'))) yield* this.moveAll([...s.zones.hand[p]], 'exile');
      else yield* this.moveAll([...s.zones.hand[p]], 'library');
      this.shuffle(p);
    }
  }

  nextTurn(p: number) {
    const s = this.s;
    s.turn++; s.active = p; count(s.players[p].game, 'turns'); s.priority = p; s.passes = 0;
    const mine = s.players[p].game;
    if (mine.puppetNext !== undefined) { mine.puppet = { turn: s.turn, by: mine.puppetNext }; delete mine.puppetNext; }
    for (const me of s.players) { me.lastTurn = me.turn; me.turn = {}; me.landsPlayed = 0; }
    s.effects = s.effects.filter(e => !(e.until === 'yourNext' && e.ctrl === p) && !(e.objs?.length && e.until !== 'eot' && e.objs.every(id => !s.objs[id] || s.objs[id].zone === 'gone')));
    s.steps = this.rules('reversePhases').length
      ? ['end', 'main2', ...COMBAT_PHASE, 'main1', 'untap', 'upkeep', 'draw', 'cleanup'] : [...TURN];
    s.step = s.steps.shift()!; s.phaseStart = true;
    for (const o of Object.values(s.objs)) if (o.zone === 'gone' && s.turn - (o.goneTurn ?? 0) > 3) { delete s.objs[o.id]; this.origin.delete(o.id); }
    this.log(`— Turn ${s.turn}: ${this.who(p)} —`);
    this.touch();
  }

  /** The smallest piece of the game that can be repeated from a copy. */
  *tick(): Gen {
    const s = this.s;
    if (s.step === 'start') return yield* this.begin();
    if (s.phaseStart) { s.phaseStart = false; s.passes = 0; s.priority = s.active; return yield* this.startStep(); }
    yield* this.settle();
    if (this.over) return;
    if ((s.step === 'untap' || s.step === 'cleanup') && !s.stack.length) return yield* this.endStep();
    const p = s.priority;
    const actions = cast.legalActions(this, p);
    const action = yield { type: 'priority', player: p, prompt: 'Your move', options: actions };
    if (action.type !== 'pass') { s.passes = 0; return yield* cast.perform(this, p, action); }
    if (++s.passes < 2) { s.priority = 1 - p; return; }
    s.passes = 0; s.priority = s.active;
    if (s.stack.length) yield* cast.resolveTop(this); else yield* this.endStep();
  }

  *run(): Gen<number> {
    while (!this.over) { yield* this.tick(); if (this.s.turn > 200) this.s.winner = -1; }
    return this.s.winner!;
  }

  /** A triggered ability that comes from the rules instead of from a card. */
  private own(p: number, text: string, ops: Op[]) {
    const src = this.s.command.find(id => this.s.objs[id].mem.rules === p) ?? this.add(this.invent({ name: 'Game', type: '' }), p, 'command', { mem: { rules: p }, seen: 3 });
    this.s.triggers.push({ ab: { k: 'trig', text, do: ops }, src, ctrl: p, ev: { e: 'rules', p } });
  }

  private *startStep(): Gen {
    const s = this.s, p = s.active;
    switch (s.step) {
      case 'untap': {
        if (this.is2DayNight()) this.changeDay();
        if (this.rules('noUntap').length === 0) {
          let ids = this.controls(p).filter(id => s.objs[id].tapped && !this.rulesFor('staysTapped', id).length);
          const lands = ids.filter(id => this.is(id, 'Land'));
          if (lands.length > 1 && this.rules('oneLandUntap').length) { const keep = yield* this.pick(p, lands, 1, 1, 'Untap which land?', undefined, 'untap'); ids = ids.filter(id => !lands.includes(id) || keep.includes(id)); }
          for (const id of ids) this.untap(id);
        }
        return;
      }
      case 'upkeep':
        for (const id of this.controls(p)) if (this.is(id, 'Struggle')) this.removeCounters(id, 'defense', 1);
        break;
      case 'draw':
        if (!(s.turn === 1)) yield* this.draw(p);
        break;
      case 'main1':
        for (const id of this.controls(p, { t: ['Saga'] })) { yield* this.addCounters(id, 'lore', 1); this.emit({ e: 'lore', obj: id, p, n: s.objs[id].counters.lore }); }
        break;
      case 'attack': yield* combat.declareAttackers(this); break;
      case 'block': if (s.attackers.length) yield* combat.declareBlockers(this); break;
      case 'firstDamage': case 'damage': if (s.attackers.length) yield* combat.dealDamage(this, s.step); break;
      case 'cleanup': yield* this.cleanup(); return;
    }
    if (['attack', 'block', 'firstDamage', 'damage'].includes(s.step)) return;
    if (s.step === 'upkeep' && s.initiative === p) this.own(p, 'Initiative: venture into Undercity', [{ op: 'venture', dungeon: 'undercity', n: 1 }]);
    if (s.step === 'end' && s.monarch === p) this.own(p, 'Monarch: draw a card', [{ op: 'draw', n: 1 }]);
    if (s.step === 'end' && s.players[p].counters.debt > 0) this.own(p, 'Debt: pay, or lose life', [{ op: 'call', fn: 'payDebt' }]);
    this.emit({ e: `step:${s.step}`, p });
  }

  /** Skip steps where nothing can happen, and empty mana pools. */
  private *endStep(): Gen {
    const s = this.s;
    for (const p of [0, 1]) {
      const me = s.players[p];
      if (!me.pool.length || this.rules('keepMana').some(r => r.ctrl === p)) continue;
      const lost = me.pool.filter(u => !u.keep).length;
      me.pool = me.pool.filter(u => u.keep);
      if (lost) this.emit({ e: 'manaLost', p, n: lost });
    }
    if (s.step === 'endCombat') {
      s.attackers = []; s.effects = s.effects.filter(e => e.until !== 'eoc'); this.touch();
      for (const me of s.players) me.pool = me.pool.filter(u => u.tag !== 'combat');
    }
    if (s.triggers.length) return;
    if (s.step === 'cleanup' && !s.steps.length) { const p = s.extraTurns.shift() ?? 1 - s.active; this.nextTurn(p); return; }
    const noAttack = s.step === 'attack' && !s.attackers.length;
    if (noAttack && s.steps.includes('endCombat')) while (s.steps[0] !== 'endCombat') s.steps.shift();
    s.step = s.steps.shift() ?? 'cleanup';
    s.phaseStart = true;
  }

  private *cleanup(): Gen {
    const s = this.s, p = s.active, me = s.players[p];
    const over = s.zones.hand[p].length - me.maxHand;
    if (over > 0 && !this.rules('noMaxHand').some(r => r.ctrl === p)) yield* this.discard(p, yield* this.pick(p, [...s.zones.hand[p]], over, over, `Discard down to ${me.maxHand} cards`, undefined, 'discard'));
    for (const id of s.battlefield) { s.objs[id].damage = 0; s.objs[id].deathtouched = false; delete s.objs[id].mem.damagedThisTurn; const was = s.objs[id].mem.revert; if (was) { s.objs[id].defs = was.defs; s.objs[id].mods = was.mods; delete s.objs[id].mem.revert; } }
    s.effects = s.effects.filter(e => !(e.until === 'eot' || (e.until === 'endYourNext' && e.ctrl === p && e.turn < s.turn)));
    for (const q of s.players) q.pool = [];
    this.touch();
  }

  // Day and night change with the number of spells cast last turn.
  private is2DayNight() { return !!this.s.daytime && this.s.turn > 1; }
  private changeDay() {
    const last = this.s.players[1 - this.s.active].lastTurn.casts ?? 0;
    if (this.s.daytime === 'day' && last === 0) this.setDay('night'); else if (this.s.daytime === 'night' && last >= 2) this.setDay('day');
  }
  setDay(t: 'day' | 'night') { if (this.s.daytime === t) return; this.s.daytime = t; this.s.players.forEach(q => { q.turn[`became ${t}`] = 1; }); this.log(`It becomes ${t}`); this.emit({ e: `became:${t}` }); }
}

const hasConspiracy = (d: Def) => d.types.includes('Conspiracy');

/** Copy plain data. Much faster than structuredClone for a state this size. */
function copy(v: any): any {
  if (typeof v !== 'object' || v === null) return v;
  if (Array.isArray(v)) { const out = new Array(v.length); for (let i = 0; i < v.length; i++) out[i] = copy(v[i]); return out; }
  const out: any = {};
  for (const k in v) out[k] = copy(v[k]);
  return out;
}

const SHARED = new Set(['ab', 'mod', 'mods', 'trig', 'affects', 'last', 'do']); // never changed after they are made
function copyObj(o: any) { const out: any = {}; for (const k in o) out[k] = SHARED.has(k) ? o[k] : copy(o[k]); return out; }

export function cloneState(s: State): State {
  const objs: State['objs'] = {};
  for (const id in s.objs) objs[id] = copyObj(s.objs[id]);
  return { ...copy({ ...s, objs: null, effects: null, stack: null, triggers: null, defs: null, cube: null, log: null }), objs,
    effects: s.effects.map(copyObj), stack: s.stack.map(copyObj), triggers: s.triggers.map(copyObj), defs: { ...s.defs }, cube: s.cube, log: [] };
}
export type { Condition, Decision, State };
export { compare };
