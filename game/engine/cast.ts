// Playing cards: what is legal, choosing targets, paying, casting and resolving.
import type { Ab, Chars, CostSpec, Ctx, Def, Filter, Gen, Mod, Obj, Op, StackItem, TargetId, TargetSpec, Trigger } from './types.ts';
import type { Game } from './game.ts';
import { cloneState } from './game.ts';
import { GENERIC_ONLY, parseCost, solvePayment, type Cost, type Source, type Unit } from './mana.ts';
import { amt, compare, hasType, holds, lookup, matches, sameTarget } from './query.ts';
import { effectFns } from './lib.ts';
import { run } from './effects.ts';

/** A way to cast a card other than simply paying its mana cost. */
export interface How {
  name: string;
  cost?: CostSpec;          // instead of the mana cost
  extra?: CostSpec;         // on top of it
  free?: boolean;
  less?: number;            // generic mana off
  anyColor?: boolean | 'colorless'; // spend mana (or just colorless mana) as any color
  after?: 'exile' | 'hand' | 'bottom';
  flash?: boolean;
  sorcery?: boolean;
  mods?: Mod[];             // changes to the spell and what it becomes
  counters?: Record<string, number>;
  kw?: string[];            // keywords the spell gains
  vars?: Record<string, any>;
  countersFor?: string;     // only if it is one of these
  tapped?: boolean;         // a land enters tapped
  once?: string;            // can be used once a turn, under this name
  defs?: string[];
  x?: number;
}

export type Action =
  | { type: 'pass' }
  | { type: 'land'; id: number; how?: How; part?: number }
  | { type: 'cast'; id: number; part?: number; how?: How }
  | { type: 'activate'; id: number; ab: number }
  | { type: 'special'; id: number; name: string; args?: any }
  | { type: 'concede' };

class Cancel extends Error {}

// ---- mana ----

export type Purpose = { spell?: number; ability?: number };

function mayPay(g: Game, only: any, purpose: Purpose, p: number, src = -1): boolean {
  if (!only) return true;
  const ctx: Ctx = { src, ctrl: p, vars: only.vars ?? {} };
  if (purpose.spell !== undefined && only.spell) return matches(g, g.s.objs[purpose.spell], only.spell, ctx);
  if (purpose.ability !== undefined && only.ability) return matches(g, g.s.objs[purpose.ability], only.ability, ctx);
  return false;
}

/** The mana a mana ability could make now. Each option is a list of colours. */
export function manaOptions(g: Game, ab: Ab, ctx: Ctx): string[][] {
  const op = ab.do![0];
  if (op.op !== 'mana') return [];
  const n = op.n === undefined ? 1 : amt(g, op.n, ctx);
  if (op.any) return [...'WUBRG'].map(c => Array(n).fill(c));
  if (op.combo) return mixes(op.combo, n);
  if (op.from === 'eachColor') return [colorsFrom(g, 'colors', ctx)];
  if (op.from) return colorsFrom(g, op.from, ctx).map(c => Array(n).fill(c));
  return (op.options as string[][]).map(o => (n === 1 ? o : Array(n).fill(o).flat()));
}

/** Every way to pick n colours from these. With a lot of mana, only the ways with one colour. */
function mixes(colors: string, n: number): string[][] {
  if (n <= 0) return [];
  if (n > 4) return [...colors].map(c => Array(n).fill(c));
  let out: string[][] = [[]];
  for (let i = 0; i < n; i++) out = out.flatMap(o => [...colors].filter(c => !o.length || colors.indexOf(c) >= colors.indexOf(o[o.length - 1])).map(c => [...o, c]));
  return out;
}

function colorsFrom(g: Game, from: any, ctx: Ctx): string[] {
  if (from === 'colors') { // one of each colour among your permanents
    return [...new Set(g.controls(ctx.ctrl).flatMap(id => [...g.chars(id).colors]))];
  }
  if (from === 'ownColors') return [...g.chars(ctx.src).colors];
  const out = new Set<string>();
  for (const id of g.s.battlefield) {
    const o = g.s.objs[id];
    if (!g.is(id, 'Land') || (from === 'oppLands') === (o.ctrl === ctx.ctrl)) continue;
    for (const a of g.chars(id).abilities) {
      const op = a.mana && a.do![0];
      if (!op || op.from) continue;
      for (const opt of op.any ? [[...'WUBRG']] : op.options ?? []) for (const c of opt) if (c !== 'C' || from !== 'oppLands') out.add(c);
    }
  }
  return [...out];
}

const simpleCost = (c: CostSpec) => Object.keys(c).every(k => ['tap', 'sacThis', 'life', 'counters'].includes(k));

/** Everything this player could tap for mana while paying. */
export function manaSources(g: Game, p: number, purpose: Purpose, skip: number[] = []): Source[] {
  const out: Source[] = [];
  const stolen = g.rules('tapTheirLands').some(r => r.ctrl === p), locked = g.rules('noLandMana').some(r => r.ctrl !== p);
  for (const id of g.s.battlefield) {
    const o = g.s.objs[id], ch = g.chars(id);
    if (skip.includes(id) || (o.ctrl !== p && !(stolen && ch.types.includes('Land')))) continue;
    if (locked && ch.types.includes('Land')) continue;
    ch.abilities.forEach((ab, i) => {
      if (!ab.mana || ab.k !== 'act' || !simpleCost(ab.cost!) || !canActivate(g, p, id, ab, true)) return;
      const op = ab.do![0];
      if (!mayPay(g, op.only, purpose, p, id)) return;
      const ctx: Ctx = { src: id, ctrl: p, vars: {} };
      const options = manaOptions(g, ab, ctx).filter(o => o.length);
      if (!options.length) return;
      const c = ab.cost!;
      const penalty = (c.sacThis ? 6 : 0) + (c.life ? 2 : 0) + (ab.do!.length > 1 ? 1 : 0) + (ch.types.includes('Creature') ? 1 : 0) + (c.counters ? 3 : 0);
      out.push({ id, key: String(i), options, penalty, ...(op.only?.colored && { colored: true }) });
    });
  }
  return out;
}

/** Creatures, artifacts and graveyard cards that can help pay. */
function helpers(g: Game, p: number, ch: Chars, skip: number[]): Source[] {
  const out: Source[] = [];
  const free = (id: number) => !g.s.objs[id].tapped && !skip.includes(id);
  if (ch.kw.convoke) for (const id of g.controls(p, { t: ['Creature'] })) if (free(id)) out.push({ id, key: 'convoke', options: [[GENERIC_ONLY], ...[...g.chars(id).colors].map(c => [c])], penalty: 2 });
  if (ch.kw.waterbend) for (const id of g.controls(p, { t: ['Creature', 'Artifact'] })) if (free(id)) out.push({ id, key: 'convoke', options: [[GENERIC_ONLY]], penalty: 2 });
  if (ch.kw.improvise) for (const id of g.controls(p, { t: ['Artifact'] })) if (free(id)) out.push({ id, key: 'convoke', options: [[GENERIC_ONLY]], penalty: 1 });
  if (ch.kw.delve) for (const id of g.s.zones.graveyard[p]) if (!skip.includes(id)) out.push({ id, key: 'delve', options: [[GENERIC_ONLY]], penalty: 3 });
  return out;
}

/** A source can only be tapped once, even if it has several mana abilities. */
function solve(g: Game, p: number, cost: Cost, purpose: Purpose, ch: Chars, opts: { anyColor?: boolean | 'colorless'; lifePips?: number; x?: number; y?: number; skip?: number[] }) {
  const pool = g.s.players[p].pool;
  const usable = pool.map((u, i) => ({ u, i })).filter(({ u }) => mayPay(g, u.only, purpose, p, u.src));
  const byId = new Map<number, Source>();
  for (const s of [...manaSources(g, p, purpose, opts.skip), ...helpers(g, p, ch, opts.skip ?? [])]) {
    const had = byId.get(s.id);
    if (!had) byId.set(s.id, { ...s, key: s.options.map(() => s.key).join(',') });
    else if (s.penalty <= had.penalty) { had.options = [...had.options, ...s.options]; had.key += ',' + s.options.map(() => s.key).join(','); had.penalty = Math.max(had.penalty, s.penalty); }
  }
  const sources = [...byId.values()];
  const paid = solvePayment(cost, usable.map(x => x.u), sources, opts);
  if (!paid) return null;
  return {
    life: paid.life,
    floating: paid.floating.map(i => usable[i].i),
    taps: paid.taps.map(t => { const s = byId.get(t.id)!; return { id: t.id, key: s.key.split(',')[s.options.indexOf(t.option)], option: t.option }; }),
  };
}

const NO_CHARS = { kw: {} } as Chars;

/** Pay mana, tapping what the solver picks. Returns what was spent. */
function* payMana(g: Game, p: number, cost: Cost, purpose: Purpose, ch: Chars, opts: Parameters<typeof solve>[5]): Gen<Unit[]> {
  const phyrexian = cost.pips.filter(x => x.life).length;
  let plan = null as ReturnType<typeof solve>;
  if (phyrexian) {
    const possible = Array.from({ length: phyrexian + 1 }, (_, n) => n).filter(n => g.s.players[p].life >= 2 * n && solve(g, p, cost, purpose, ch, { ...opts, lifePips: n }));
    if (!possible.length) throw new Cancel();
    const n = possible[yield* g.option(p, possible.map(k => (k ? `Pay ${2 * k} life` : 'Pay with mana')), 'How do you want to pay the Phyrexian mana?')];
    plan = solve(g, p, cost, purpose, ch, { ...opts, lifePips: n });
  } else plan = solve(g, p, cost, purpose, ch, opts);
  if (!plan) throw new Cancel();
  const me = g.s.players[p], spent: Unit[] = [];
  const used = new Set(plan.floating);
  spent.push(...me.pool.filter((_, i) => used.has(i)));
  me.pool = me.pool.filter((_, i) => !used.has(i));
  for (const t of plan.taps) {
    if (t.key === 'convoke') { g.tap(t.id); spent.push({ c: t.option[0], src: t.id, tag: 'convoke' }); continue; }
    if (t.key === 'delve') { yield* g.move(t.id, 'exile'); spent.push({ c: GENERIC_ONLY, src: t.id, tag: 'delve' }); continue; }
    const before = me.pool.length;
    yield* activateMana(g, p, t.id, Number(t.key), t.option);
    spent.push(...me.pool.splice(before));
  }
  // Anything left over from a source that makes several mana stays in the pool.
  let need = cost.pips.length - 0;
  void need;
  const left = leftovers(cost, spent, opts);
  me.pool.push(...left);
  if (plan.life) yield* g.loseLife(p, plan.life);
  return spent.filter(u => !left.includes(u));
}

/** Mana beyond what the cost needed. */
function leftovers(cost: Cost, spent: Unit[], opts: { anyColor?: boolean | 'colorless'; lifePips?: number; x?: number; y?: number }): Unit[] {
  const rest = [...spent];
  for (let n = spent.length; n > 0; n--) {
    for (let i = rest.length - 1; i >= 0; i--) {
      if (rest[i].tag === 'convoke' || rest[i].tag === 'delve') continue;
      const without = rest.filter((_, j) => j !== i);
      if (solvePayment(cost, without, [], opts)) { rest.splice(i, 1); break; }
    }
  }
  return spent.filter(u => !rest.includes(u));
}

function* activateMana(g: Game, p: number, id: number, index: number, option?: string[]): Gen {
  const ab = g.chars(id).abilities[index], ctx: Ctx = { src: id, ctrl: p, vars: { option } };
  const land = g.is(id, 'Land');
  yield* payOther(g, p, ab.cost!, ctx);
  noteUse(g, id, ab);
  yield* run(g, ab.do!, ctx);
  yield* madeMana(g, p, id, land);
  g.emit({ e: 'activate', obj: id, p, mana: true });
}

/** Tell everyone something was tapped for mana. Abilities that add more mana work at once. */
function* madeMana(g: Game, p: number, id: number, land: boolean): Gen {
  const turn = g.s.players[p].turn;
  if (land) turn.landTaps = (turn.landTaps ?? 0) + 1;
  const before = g.s.triggers.length;
  g.emit({ e: 'tapForMana', obj: id, p, land, nth: turn.landTaps });
  const now = g.s.triggers.slice(before).filter(t => t.ab.mana);
  if (!now.length) return;
  g.s.triggers = g.s.triggers.filter(t => !now.includes(t));
  for (const t of now) yield* run(g, t.ab.do!, { src: t.src, ctrl: t.ctrl, ev: t.ev, vars: {} });
}

// ---- targets ----

export function legalTargets(g: Game, spec: TargetSpec, ctx: Ctx): TargetId[] {
  const out: TargetId[] = [];
  const you = ctx.ctrl;
  if (spec.objects !== false) {
    for (const id of (spec.zones ?? [spec.f.zone ?? 'battlefield']).flatMap(z => g.inZone(z))) {
      const o = g.s.objs[id];
      if (id === ctx.item?.obj || !matches(g, o, spec.f, ctx)) continue;
      if (canTarget(g, o, ctx)) out.push({ o: id });
    }
  }
  if (spec.f.fn === 'stackAbility') for (const it of g.s.stack) if (it.kind === 'ability') out.push({ s: it.id });
  if (spec.player) for (const p of [you, 1 - you]) {
    if (spec.player === 'opp' && p === you) continue;
    if (spec.player === 'you' && p !== you) continue;
    if (p !== you && g.rules('playerHexproof').some(r => r.ctrl === p)) continue;
    if (g.rules('playerProtection').some(r => r.ctrl === p)) continue;
    out.push({ p });
  }
  return out;
}

function canTarget(g: Game, o: Obj, ctx: Ctx): boolean {
  if (o.zone !== 'battlefield') return true;
  const ch = g.chars(o.id);
  if (ch.kw.shroud) return false;
  const source = g.s.objs[ctx.src];
  if (o.ctrl !== ctx.ctrl) {
    if (ch.kw.hexproof) return false;
    if (source) for (const a of ch.abilities) if (a.kw === 'hexproof from' && matches(g, source, a.args, ctx)) return false;
  }
  return !(source && g.protectedFrom({ o: o.id }, source));
}

const range = (g: Game, spec: TargetSpec, ctx: Ctx) => [amt(g, spec.min, ctx), amt(g, spec.max, ctx)] as const;

/** Could all these targets be chosen? */
export function targetsExist(g: Game, specs: TargetSpec[] | undefined, ctx: Ctx): boolean {
  return (specs ?? []).every(spec => { const [min] = range(g, spec, ctx); return min <= 0 || legalTargets(g, spec, ctx).length >= min; });
}

function* chooseTargets(g: Game, p: number, specs: TargetSpec[], ctx: Ctx, divided?: number[]): Gen<TargetId[][]> {
  const chosen: TargetId[][] = [];
  for (const spec of specs) {
    const inner = { ...ctx, targets: chosen };
    const [min, max] = range(g, spec, inner);
    const options = legalTargets(g, spec, inner).filter(t => !(spec.f.other && chosen.flat().some(c => sameTarget(c, t))));
    if (options.length < min) throw new Cancel();
    let picks: TargetId[] = [];
    if (options.length && max > 0) {
      if (options.length === 1 && min === 1) picks = options;
      else picks = yield { type: 'targets', player: p, prompt: spec.note ?? (max > 1 ? `Choose up to ${Math.min(max, options.length)} targets` : 'Choose a target'), options, min, max: Math.min(max, options.length), src: ctx.src, ops: ctx.vars.ops, slot: chosen.length };
      if (!picks) throw new Cancel();
    }
    chosen.push(picks);
    if (spec.divide !== undefined && divided) {
      const total = amt(g, spec.divide, ctx);
      const parts: number[] = picks.length <= 1 ? picks.map(() => total) : yield { type: 'divide', player: p, prompt: `Divide ${total} among the targets`, options: picks, total, src: ctx.src };
      divided.push(...parts);
    }
  }
  return chosen;
}

function announceTargets(g: Game, item: StackItem) {
  for (const t of item.targets.flat()) if ('o' in t) {
    const o = g.s.objs[t.o];
    g.emit({ e: 'targeted', obj: t.o, p: item.ctrl, item: item.id, spell: item.kind === 'spell', by: item.src });
    if (o.ctrl !== item.ctrl || (o.zone === 'graveyard' && o.owner !== item.ctrl)) crime(g, item);
  } else if ('p' in t && t.p !== item.ctrl) crime(g, item);
}
function crime(g: Game, item: StackItem) { if (!item.vars.crime) { item.vars.crime = true; g.emit({ e: 'crime', p: item.ctrl }); } }

// ---- costs other than mana ----

function costTargets(g: Game, p: number, f: Filter, src: number): number[] {
  return g.controls(p).filter(id => matches(g, g.s.objs[id], f, { src, ctrl: p, vars: {} }));
}

export function canPayOther(g: Game, p: number, c: CostSpec, ctx: Ctx): boolean {
  const o = g.s.objs[ctx.src], me = g.s.players[p], hand = g.s.zones.hand[p], gy = g.s.zones.graveyard[p];
  const n = (a: any) => amt(g, a, ctx);
  const inYard = o?.zone === 'graveyard';
  if (c.tap && (o.tapped || (!inYard && g.is(o.id, 'Creature') && o.since === g.s.turn && !g.kw(o.id, 'haste')) || (!inYard && sick(g, o)))) return false;
  if (c.untap && (!o.tapped || sick(g, o))) return false;
  if (c.life !== undefined && me.life < n(c.life)) return false;
  if (c.sac && !c.sac.any && costTargets(g, p, c.sac.f, ctx.src).length < n(c.sac.n)) return false;
  if (c.sacThis && o.zone !== 'battlefield') return false;
  if (c.discard && hand.filter(id => id !== ctx.src && (!c.discard!.f || matches(g, g.s.objs[id], c.discard!.f, ctx))).length < n(c.discard.n)) return false;
  if (c.exileHand && hand.filter(id => id !== ctx.src && matches(g, g.s.objs[id], c.exileHand!.f, ctx)).length < c.exileHand.n) return false;
  if (c.exileGy) {
    const options = gy.filter(id => id !== ctx.src && (!c.exileGy!.f || matches(g, g.s.objs[id], c.exileGy!.f, ctx)));
    if (c.exileGy.mv !== undefined ? options.reduce((t, id) => t + g.chars(id).mv, 0) < c.exileGy.mv : options.length < n(c.exileGy.n)) return false;
  }
  if (c.counters) {
    const from = c.counters.from ? costTargets(g, p, c.counters.from, ctx.src) : [ctx.src];
    const have = from.reduce((t, id) => t + (c.counters!.kind === 'any' ? Object.values(g.s.objs[id].counters).reduce((a, b) => a + b, 0) : g.s.objs[id].counters[c.counters!.kind] ?? 0), 0);
    if (have < n(c.counters.n)) return false;
  }
  if (c.tapOthers) {
    const free = tappable(g, p, c.tapOthers.f, ctx.src, c.tapOthers.power !== undefined);
    if (c.tapOthers.power !== undefined ? free.reduce((t, id) => t + crewPower(g, id), 0) < c.tapOthers.power : free.length < (c.tapOthers.n ?? 1)) return false;
  }
  if (c.returnHand && costTargets(g, p, c.returnHand.f, ctx.src).length < n(c.returnHand.n)) return false;
  if (c.loyalty !== undefined) { const k = typeof c.loyalty === 'number' ? c.loyalty : 0; if (k < 0 && (o.counters.loyalty ?? 0) < -k) return false; }
  if (c.fn && !(lookup(effectFns, c.fn) as any).can?.(g, ctx)) return false;
  return true;
}
const sick = (g: Game, o: Obj) => o.zone === 'battlefield' && g.is(o.id, 'Creature') && o.since === g.s.turn && !g.kw(o.id, 'haste');
const tappable = (g: Game, p: number, f: Filter, src: number, crewing = false) => {
  const only = crewing && g.is(src, 'Vehicle') ? g.rules('onlyCrew').filter(r => r.ctrl === p).map(r => r.src) : [];
  return costTargets(g, p, f, src).filter(id => !g.s.objs[id].tapped && id !== src && (!only.length || only.includes(id)));
};
export function crewPower(g: Game, id: number): number {
  const bonus = g.rulesFor('crewBonus', id).reduce((t, r) => t + r.args.n, 0);
  const tough = g.rulesFor('byToughness', id).length > 0;
  return Math.max(0, tough ? g.chars(id).toughness : g.chars(id).power) + bonus;
}

export function* payOther(g: Game, p: number, c: CostSpec, ctx: Ctx): Gen {
  if (!canPayOther(g, p, c, ctx)) throw new Cancel();
  const o = g.s.objs[ctx.src], n = (a: any) => amt(g, a, ctx);
  if (c.tap) { if (o.zone === 'graveyard') o.tapped = true; else g.tap(o.id); }
  if (c.untap) g.untap(o.id);
  if (c.loyalty !== undefined) { const k = n(c.loyalty); if (k > 0) yield* g.addCounters(o.id, 'loyalty', k); else if (g.removeCounters(o.id, 'loyalty', -k) < -k) throw new Cancel(); }
  if (c.life !== undefined) yield* g.loseLife(p, n(c.life), ctx.src);
  if (c.counters) {
    const k = n(c.counters.n);
    if (c.counters.from) {
      const from = costTargets(g, p, c.counters.from, ctx.src).filter(id => Object.values(g.s.objs[id].counters).some(v => v > 0));
      const [id] = yield* g.pick(p, from, 1, 1, 'Remove a counter from', ctx.src, 'removeCounter');
      const kinds = Object.keys(g.s.objs[id].counters).filter(x => g.s.objs[id].counters[x] > 0);
      g.removeCounters(id, kinds[yield* g.option(p, kinds, 'Which counter?')], k);
      ctx.vars.paidFrom = [id];
    } else g.removeCounters(ctx.src, c.counters.kind, k);
  }
  if (c.tapOthers) {
    const { power } = c.tapOthers, free = tappable(g, p, c.tapOthers.f, ctx.src, power !== undefined);
    let picks: number[];
    if (power !== undefined) {
      picks = yield { type: 'choose', player: p, prompt: `Tap creatures with total power ${power} or more`, options: free, min: 0, max: free.length, src: ctx.src, why: 'crew', power };
      if (!picks || picks.reduce((t, id) => t + crewPower(g, id), 0) < power) throw new Cancel();
    } else picks = yield* g.pick(p, free, c.tapOthers.n ?? 1, c.tapOthers.n ?? 1, 'Choose what to tap', ctx.src, 'tap');
    for (const id of picks) g.tap(id);
    ctx.vars.tapped = picks;
  }
  if (c.sac) {
    const options = costTargets(g, p, c.sac.f, ctx.src), k = c.sac.any ? 0 : n(c.sac.n);
    const picks = yield* g.pick(p, options, k, c.sac.any ? options.length : k, 'Choose what to sacrifice', ctx.src, 'sacrifice');
    if (picks.length < k) throw new Cancel();
    ctx.vars.sacrificed = yield* g.sacrifice(p, picks);
  }
  const hand = () => g.s.zones.hand[p].filter(id => id !== ctx.src);
  if (c.discardHand) ctx.vars.discarded = yield* g.discard(p, hand());
  if (c.discard) {
    const options = hand().filter(id => !c.discard!.f || matches(g, g.s.objs[id], c.discard!.f, ctx)), k = n(c.discard.n);
    const picks = c.discard.random ? g.mix(options).slice(0, k) : yield* g.pick(p, options, k, k, 'Choose what to discard', ctx.src, 'discard');
    ctx.vars.discarded = yield* g.discard(p, picks);
  }
  if (c.exileHand) ctx.vars.exiled = yield* g.moveAll(yield* g.pick(p, hand().filter(id => matches(g, g.s.objs[id], c.exileHand!.f, ctx)), c.exileHand.n, c.exileHand.n, 'Choose what to exile', ctx.src, 'discard'), 'exile');
  if (c.exileGy) {
    const options = g.s.zones.graveyard[p].filter(id => id !== ctx.src && (!c.exileGy!.f || matches(g, g.s.objs[id], c.exileGy!.f, ctx)));
    let picks: number[];
    if (c.exileGy.mv !== undefined) {
      picks = yield { type: 'choose', player: p, prompt: `Exile cards with total mana value ${c.exileGy.mv} or more`, options, min: 1, max: options.length, src: ctx.src, why: 'evidence', mv: c.exileGy.mv };
      if (!picks || picks.reduce((t, id) => t + g.chars(id).mv, 0) < c.exileGy.mv) throw new Cancel();
    } else picks = yield* g.pick(p, options, n(c.exileGy.n), n(c.exileGy.n), 'Choose cards to exile from your graveyard', ctx.src, 'exileOwn');
    ctx.vars.exiled = yield* g.moveAll(picks, 'exile');
  }
  if (c.returnHand) { const k = n(c.returnHand.n); ctx.vars.returned = yield* g.moveAll(yield* g.pick(p, costTargets(g, p, c.returnHand.f, ctx.src), k, k, 'Choose what to return to your hand', ctx.src, 'bounceOwn'), 'hand'); }
  if (c.fn) yield* lookup(effectFns, c.fn)(g, ctx, {});
  if (c.discardThis) yield* g.discard(p, [ctx.src]);
  if (c.exileThis) yield* g.move(ctx.src, 'exile');
  if (c.sacThis) yield* g.sacrifice(p, [ctx.src]);
}

// ---- what a player may do ----

const TIMING_STEPS = ['main1', 'main2'];
export const sorcerySpeed = (g: Game, p: number) => g.s.active === p && TIMING_STEPS.includes(g.s.step) && !g.s.stack.length;

export function canActivate(g: Game, p: number, id: number, ab: Ab, forMana = false): boolean {
  const o = g.s.objs[id], ctx: Ctx = { src: id, ctrl: p, vars: {} };
  if ((ab.sorcery || ab.loyalty) && !sorcerySpeed(g, p)) return false;
  if (ab.loyalty && o.mem.loyaltyTurn === g.s.turn) return false;
  if (!holds(g, ab.iff, ctx)) return false;
  if (ab.limit) { const u = o.mem[`used:${ab.key ?? ab.text}`]; if (u && (ab.limit === 'game' || u.turn === g.s.turn) && u.n >= (typeof ab.limit === 'number' ? ab.limit : 1)) return false; }
  if (!forMana && splitSecond(g)) return false;
  return canPayOther(g, p, { ...ab.cost!, mana: undefined }, { ...ctx, x: ab.cost!.mana?.includes('X') || hasX(ab) ? 1 : 0 });
}
const hasX = (ab: Ab) => JSON.stringify(ab.cost ?? {}).includes('"v":"x"');

function noteUse(g: Game, id: number, ab: Ab) {
  const mem = g.s.objs[id].mem;
  if (ab.limit) { const key = `used:${ab.key ?? ab.text}`, same = mem[key]?.turn === g.s.turn || ab.limit === 'game'; mem[key] = { turn: g.s.turn, n: (same ? mem[key]?.n ?? 0 : 0) + 1 }; }
  if (ab.loyalty) mem.loyaltyTurn = g.s.turn;
}

/** The def being cast: one half of a split card, an adventure, or the whole card. */
export function partDef(g: Game, id: number, part?: number, how?: How): Def {
  const d = g.def((how?.defs ?? g.s.objs[id].defs)[0]);
  return part === undefined ? d : d.parts![part];
}

/** Every way this card could be cast right now, before checking mana and targets. */
export function waysToCast(g: Game, p: number, id: number): { part?: number; how?: How; land?: boolean }[] {
  const o = g.s.objs[id], ch = g.chars(id), d = g.def(o.defs[0]);
  const out: { part?: number; how?: How; land?: boolean }[] = [];
  const whole = (how?: How) => {
    if (d.parts) d.parts.forEach((x, i) => { if (x.types.length && !(x.abilities.some(a => a.kw === 'aftermath') && o.zone !== 'graveyard')) out.push({ part: i, how, land: x.types.includes('Land') }); });
    if (!d.parts || (d.types.length && d.parts.length === 1)) out.push({ how, land: ch.types.includes('Land') });
  };
  if (o.zone === 'hand' && o.owner === p) whole();
  if (o.zone === 'graveyard' && o.owner === p) d.parts?.forEach((x, i) => { if (x.abilities.some(a => a.kw === 'aftermath')) out.push({ part: i, how: { name: 'Aftermath', after: 'exile' } }); });
  if (o.owner === p) for (const a of ch.abilities) if (a.kw === 'alternative' && (a.args.zone ?? 'hand') === o.zone && holds(g, a.iff, { src: id, ctrl: p, vars: {} })) out.push({ how: a.args.how });
  if (o.zone === 'hand' && o.owner === p && d.parts && d.abilities.some(a => a.kw === 'fuse')) out.push({ how: { name: 'Fuse', cost: { mana: d.parts.map(x => x.cost).join('') }, defs: d.parts.map(x => x.key) } });
  if (o.zone === 'command' && g.s.players[p].game.commanders?.includes(o.card)) whole({ name: 'Commander', extra: { mana: `{${2 * (g.s.players[p].game.commanderCasts?.[o.card] ?? 0)}}` } });
  for (const r of g.rules('mayCast')) {
    if (r.ctrl !== p && !r.args.anyone) continue;
    const a = r.args, how: How = a.how ?? { name: 'Permission' };
    if (a.notBefore > g.s.turn) continue;
    if (how.once && g.s.players[p].turn[how.once]) continue;
    if (a.objs ? !a.objs.includes(id) : !(o.zone === a.zone && (a.zone !== 'library' || g.s.zones.library[p][0] === id) && (a.anyOwner || o.owner === p) && matches(g, o, a.f ?? {}, g.ctxOf(r), ch))) continue;
    if (a.linked && !g.s.objs[r.src].mem[a.linked]?.includes(id)) continue;
    const before = out.length;
    if (a.main && !d.cost && d.parts) d.parts.forEach((x, i) => { if (!x.subs.includes('Adventure')) out.push({ part: i, how }); });
    else if (a.main) out.push({ how }); else if (a.asLand) { if (!ch.types.includes('Land')) out.push({ how, land: true }); continue; } else whole(how);
    if (!a.lands) for (let i = out.length - 1; i >= before; i--) if (out[i].land) out.splice(i, 1);
    if (a.landsOnly) for (let i = out.length - 1; i >= before; i--) if (!out[i].land) out.splice(i, 1);
  }
  return out;
}

const castable = (g: Game, p: number): number[] => {
  const ids = new Set([...g.s.zones.hand[p], ...g.s.zones.graveyard[p]]);
  for (const c of g.s.players[p].game.commanders ?? []) { const id = g.s.command.find(x => g.s.objs[x].card === c); if (id !== undefined) ids.add(id); }
  for (const r of g.rules('mayCast')) if (r.ctrl === p || r.args.anyone) {
    if (r.args.objs) for (const id of r.args.objs) { if (g.s.objs[id] && !['gone', 'battlefield', 'stack'].includes(g.s.objs[id].zone)) ids.add(id); }
    else if (r.args.zone === undefined) continue;
    else if (r.args.zone === 'library') { if (g.s.zones.library[p].length) ids.add(g.s.zones.library[p][0]); }
    else for (const id of g.inZone(r.args.zone)) ids.add(id);
  }
  return [...ids];
};

export function mayCastSpell(g: Game, p: number, id: number, d: Def, how?: How): boolean {
  const ch = charsOfPart(g, id, d), o = g.s.objs[id], ctx: Ctx = { src: id, ctrl: p, vars: {} };
  if (splitSecond(g)) return false;
  for (const r of g.rules('cantCast')) {
    const a = r.args;
    if (a.who === 'you' ? r.ctrl !== p : a.who === 'opp' ? r.ctrl === p : false) continue;
    if (a.f && !matches(g, o, a.f, { ...g.ctxOf(r), ctrl: p }, ch)) continue;
    if (a.after) { const n = (g.s.players[p].turn.castList ?? []).filter((c: any) => !a.after.f || typeMatch(c, a.after.f)).length; if (n < a.after.n) continue; }
    if (a.when && !holds(g, a.when, { ...g.ctxOf(r), ctrl: p, vars: { spell: [id] } })) continue;
    return false;
  }
  const fast = d.types.includes('Instant') || ch.kw.flash || how?.flash || g.rules('flashFor').some(r => r.ctrl === p && matches(g, o, r.args.f, ctx, ch));
  return (!!fast && !how?.sorcery) || sorcerySpeed(g, p);
}
const typeMatch = (c: { types: string[] }, f: Filter) => (!f.not || !f.not.some(t => c.types.includes(t))) && (!f.t || f.t.some(t => c.types.includes(t)));

/** Characteristics of the chosen half of a card. */
function charsOfPart(g: Game, id: number, d: Def): Chars {
  const ch = g.chars(id);
  if (g.def(g.s.objs[id].defs[0]) === d) return ch;
  const kw: Record<string, number> = {};
  for (const a of d.abilities) if (a.kw) kw[a.kw] = 1;
  return { ...ch, name: d.name, names: [d.name], cost: d.cost, colors: d.colors, types: d.types, subs: d.subs, supers: d.supers, abilities: d.abilities, kw, text: d.text };
}

/** Additional costs a player may choose to pay, such as kicker. */
interface Extra { name: string; cost: CostSpec; many?: boolean; max?: number }
const extrasOf = (ch: Chars): Extra[] => ch.abilities.filter(a => a.kw === 'extra').map(a => a.args);
const requiredOf = (ch: Chars): CostSpec[] => ch.abilities.filter(a => a.kw === 'additional').map(a => a.kwCost!);

/** The mana cost after every increase and reduction. */
export function totalCost(g: Game, p: number, id: number, ch: Chars, base: string, ctx: Ctx, how?: How, added: string[] = []): { cost: Cost; life: number } {
  const extraTargets = Math.max(0, (ctx.targets?.flat().length ?? 1) - 1);
  const strive = ch.abilities.filter(a => a.rule === 'selfCost' && a.args.perTarget).map(a => String(a.args.perTarget).repeat(extraTargets));
  const cost = parseCost(base + added.join('') + strive.join(''));
  let less = how?.less ?? 0, more = g.s.players[p].tax, life = 0;
  const o = g.s.objs[id];
  const count = (r: any, c: Ctx) => amt(g, r.n ?? 1, c);
  for (const a of ch.abilities) if (a.rule === 'selfCost' && !a.args.perTarget && holds(g, a.iff, ctx) && aimedAt(g, a.args.byTarget, ctx)) { const n = count(a.args, ctx); if (n >= 0) less += n; else more -= n; }
  for (const r of g.rules('spellCost')) {
    const a = r.args;
    if (a.who === 'you' ? r.ctrl !== p : a.who === 'opp' ? r.ctrl === p : false) continue;
    if (a.f && !matches(g, o, a.f, { ...g.ctxOf(r), ctrl: p, src: r.src }, ch)) continue;
    if (a.from && !a.from.includes(ctx.vars.from ?? o.zone)) continue;
    if (a.when && !holds(g, a.when, { ...g.ctxOf(r), ctrl: p, vars: { spell: [id] } })) continue;
    const n = count(a, { ...g.ctxOf(r), ctrl: a.perCaster ? p : r.ctrl, vars: { spell: [id] } });
    if (a.life) life += a.life; else if (n >= 0) less += n; else more -= n;
  }
  cost.off = Math.max(0, less - more - cost.generic);
  cost.generic = Math.max(0, cost.generic + more - less);
  return { cost, life };
}

/** For costs that depend on the target. Before targets are chosen, any possible target will do. */
function aimedAt(g: Game, f: Filter | undefined, ctx: Ctx): boolean {
  if (!f) return true;
  const ids = ctx.targets ? ctx.targets.flat().flatMap(t => ('o' in t ? [t.o] : [])) : [...g.s.battlefield];
  return ids.some(id => matches(g, g.s.objs[id], f, ctx));
}

/** Can this be cast and paid for? X counts as zero. */
export function affordable(g: Game, p: number, id: number, d: Def, how?: How): boolean {
  const ch0 = charsOfPart(g, id, d), ch = how?.kw ? { ...ch0, kw: { ...ch0.kw, ...Object.fromEntries(how.kw.map(k => [k, 1])) } } : ch0;
  const ctx: Ctx = { src: id, ctrl: p, x: how?.x ?? 0, vars: { ...how?.vars, from: g.s.objs[id].zone } };
  for (const c of requiredOf(ch)) if (!canPayOther(g, p, c, ctx)) return false;
  if (how?.extra && !canPayOther(g, p, how.extra, ctx)) return false;
  if (how?.cost && !canPayOther(g, p, how.cost, ctx)) return false;
  const spell = spellAbility(ch.abilities, how);
  if (spell && !spellPossible(g, spell, ctx)) return false;
  const enchant = ch.subs.includes('Aura') || how?.name === 'Bestow' ? ch.abilities.find(a => a.kw === 'enchant')?.args ?? { t: ['Creature'] } : null;
  if (enchant && !targetsExist(g, [{ f: enchant }], ctx)) return false;
  if (how?.free) return true;
  const base = how?.cost ? how.cost.mana ?? '' : d.cost;
  if (!how?.cost && !d.cost) return false;
  const added = requiredOf(ch).map(c => c.mana ?? '').concat(how?.extra?.mana ?? '');
  const { cost, life } = totalCost(g, p, id, ch, base, ctx, how, added);
  const phyrexian = cost.pips.filter(x => x.life).length;
  for (let n = 0; n <= phyrexian; n++) {
    if (g.s.players[p].life < life + 2 * n) break;
    if (solve(g, p, cost, { spell: id }, ch, { anyColor: how?.anyColor, lifePips: n, x: ctx.x, skip: [id] })) return true;
  }
  return false;
}

const spellAbility = (abs: Ab[], how?: How): Ab | undefined => how?.name === 'Fuse' ? fused(abs) :
  abs.find(a => a.k === 'spell' && a.args?.how === how?.name && how) ?? abs.find(a => a.k === 'spell' && !a.args?.how);

/** Both halves of a split card: every part is a mode, and all of them are chosen. */
function fused(abs: Ab[]): Ab {
  const parts = abs.filter(a => a.k === 'spell');
  return { k: 'spell', modes: parts.map(a => ({ text: a.text ?? 'Half', targets: a.targets, do: a.do ?? [] })), choose: { min: parts.length, max: parts.length } };
}

function spellPossible(g: Game, ab: Ab, ctx: Ctx): boolean {
  if (!ab.modes) return targetsExist(g, ab.targets, ctx);
  const ok = ab.modes.filter(m => targetsExist(g, m.targets, ctx)).length;
  return ab.choose?.repeat ? ok > 0 : ok >= amt(g, ab.choose?.min, ctx);
}

/** A spell with split second is on the stack. */
const splitSecond = (g: Game) => g.s.stack.some(it => it.obj !== undefined && g.kw(it.obj, 'split second') > 0);

export function legalActions(g: Game, p: number): Action[] {
  const out: Action[] = [{ type: 'pass' }];
  const main = sorcerySpeed(g, p);
  const lands = 1 + g.rules('extraLand').filter(r => r.ctrl === p).reduce((n, r) => n + (r.args?.n ?? 1), 0);
  for (const id of castable(g, p)) for (const w of waysToCast(g, p, id)) {
    if (w.land) { if (main && g.s.players[p].landsPlayed < lands) out.push({ type: 'land', id, how: w.how, part: w.part }); continue; }
    const d = partDef(g, id, w.part, w.how);
    if (mayCastSpell(g, p, id, d, w.how) && affordable(g, p, id, d, w.how)) out.push({ type: 'cast', id, part: w.part, how: w.how });
  }
  const sources = [...g.s.battlefield, ...g.s.zones.graveyard[p], ...g.s.zones.hand[p], ...g.s.command];
  for (const id of sources) {
    const o = g.s.objs[id];
    g.chars(id).abilities.forEach((ab, i) => {
      if (ab.k !== 'act' || ((ab.zone ?? 'battlefield') !== o.zone && !(o.zone === 'graveyard' && !ab.zone && g.rulesFor('activeInGraveyard', id).some(r => r.ctrl === p)))) return;
      if (o.ctrl !== p && !ab.anyPlayer) return;
      if (ab.mana && simpleCost(ab.cost!) && ab.do!.length === 1) return; // tapped automatically when paying
      if (abilityPossible(g, p, id, ab)) out.push({ type: 'activate', id, ab: i });
    });
  }
  out.push(...specialActions(g, p, main));
  return out;
}

export function abilityCost(g: Game, p: number, id: number, ab: Ab, ctx: Ctx): Cost {
  const cost = parseCost(ab.cost!.mana ?? '');
  const before = cost.generic + cost.pips.length + cost.x;
  for (const r of g.rules('abilityCost')) {
    const a = r.args;
    if (a.who === 'you' ? r.ctrl !== p : a.who === 'opp' ? r.ctrl === p : false) continue;
    if (a.notMana && ab.mana) continue;
    if (a.f && !matches(g, g.s.objs[id], a.f, { ...g.ctxOf(r), src: r.src })) continue;
    cost.generic = Math.max(a.floor && before > 0 && cost.pips.length + cost.x === 0 ? 1 : 0, cost.generic - amt(g, a.n, g.ctxOf(r)));
  }
  if (ab.args?.more) cost.generic += amt(g, ab.args.more, { ...ctx, ctrl: g.s.objs[id].ctrl });
  if (ab.args?.less && holds(g, ab.args.less.iff, ctx)) {
    cost.generic = Math.max(0, cost.generic - amt(g, ab.args.less.n ?? 0, ctx));
    for (const c of ab.args.less.pips ?? '') { const i = cost.pips.findIndex(x => x.colors.includes(c)); if (i >= 0) cost.pips.splice(i, 1); }
  }
  return cost;
}

const helpFor = (g: Game, p: number, ab?: Ab): Chars => ({ kw: { delve: ab?.args?.delve ? 1 : 0, convoke: g.rules('abilitiesConvoke').some(r => r.ctrl === p) ? 1 : 0, waterbend: g.rules('allWaterbend').some(r => r.ctrl === p) ? 1 : 0 } } as any);

function abilityPossible(g: Game, p: number, id: number, ab: Ab): boolean {
  if (!canActivate(g, p, id, ab)) return false;
  const ctx: Ctx = { src: id, ctrl: p, x: ab.args?.minX ?? 0, vars: {} };
  if (ab.modes ? !spellPossible(g, ab, ctx) : !targetsExist(g, ab.targets, ctx)) return false;
  if (!ab.cost!.mana) return true;
  const cost = abilityCost(g, p, id, ab, ctx);
  const anyColor = g.rulesFor('anyColorAbilities', id).some(r => r.ctrl === p);
  const skip = ab.cost!.tap || ab.cost!.sacThis ? [id] : [];
  for (let n = 0; n <= cost.pips.filter(x => x.life).length; n++) if (solve(g, p, cost, { ability: id }, helpFor(g, p, ab), { anyColor, x: ctx.x, lifePips: n, skip })) return true;
  return false;
}

/** Things that don't use the stack: unlocking doors, foretelling, turning cards face up... */
function specialActions(g: Game, p: number, main: boolean): Action[] {
  const out: Action[] = [];
  const can = (mana: string) => !!solve(g, p, parseCost(mana), {}, NO_CHARS, {});
  for (const id of g.controls(p)) {
    const o = g.s.objs[id];
    if (o.facedown && o.seen !== undefined) { const d = g.def(o.orig); if (d.types.includes('Creature') && d.cost && can(d.cost)) out.push({ type: 'special', id, name: 'turnUp', args: { cost: d.cost } }); }
    if (main && o.mem.doors) g.def(o.orig).parts!.forEach((d, i) => { if (!o.mem.doors.includes(i) && d.types.includes('Enchantment') && can(d.cost)) out.push({ type: 'special', id, name: 'unlock', args: { part: i, cost: d.cost } }); });
  }
  if (g.s.active === p) for (const id of g.s.zones.hand[p]) {
    const f = g.rules('foretell').find(r => r.ctrl === p && matches(g, g.s.objs[id], r.args.f, g.ctxOf(r)));
    if (f && can('{2}')) out.push({ type: 'special', id, name: 'foretell', args: { cost: '{2}', less: f.args.less } });
  }
  for (const buddy of g.s.players[p].game.companions ?? []) if (main && g.s.objs[buddy]?.zone === 'outside' && can('{3}')) out.push({ type: 'special', id: buddy, name: 'companion', args: { cost: '{3}' } });
  for (const r of g.rules('special')) if (r.ctrl === p && (!r.args.main || main) && (!r.args.cost || can(r.args.cost)) && holds(g, r.args.when, g.ctxOf(r))) out.push({ type: 'special', id: r.src, name: 'call', args: r.args });
  return out;
}

// ---- doing it ----

/** Run an action. If it can't be finished, the game goes back to how it was. */
export function* perform(g: Game, p: number, action: Action): Gen {
  const save = cloneState(g.s), log = [...g.s.log];
  try {
    switch (action.type) {
      case 'land': yield* playLand(g, p, action.id, action.how, action.part); break;
      case 'cast': yield* castSpell(g, p, action.id, action.part, action.how); break;
      case 'activate': yield* activate(g, p, action.id, action.ab); break;
      case 'special': yield* special(g, p, action); break;
      case 'concede': g.s.players[p].lost = 'concession'; break;
    }
  } catch (e) {
    if (!(e instanceof Cancel)) throw e;
    save.log = log;
    g.s = save;
    g.touch();
    yield* cancelled(p);
  }
}
/** Lets whoever is answering know the action was undone, so bots don't try it forever. */
function* cancelled(p: number): Gen { yield { type: 'option', player: p, prompt: 'That could not be paid for or had no legal choice, so it was undone.', options: ['OK'], undone: true }; }

export function* playLand(g: Game, p: number, id: number, how?: How, part?: number): Gen<number | undefined> {
  const me = g.s.players[p], o = g.s.objs[id];
  const from = o.zone;
  me.landsPlayed++;
  if (how?.once) me.turn[how.once] = 1;
  if (how?.extra) yield* payOther(g, p, how.extra, { src: id, ctrl: p, vars: {} });
  const bought: Record<string, any> = {};
  for (const e of extrasOf(g.chars(id))) { // such as offspring on a land
    const cost = parseCost(e.cost.mana ?? '');
    if (solve(g, p, cost, {}, NO_CHARS, {}) && (yield* g.confirm(p, `Pay ${e.name} ${e.cost.mana}?`, id, `extra:${e.name}`))) { yield* payMana(g, p, cost, {}, NO_CHARS, {}); (bought.cast ??= {})[e.name.toLowerCase()] = 1; }
  }
  g.log(`${g.who(p)} plays ${partDef(g, id, part, how).name}`);
  const d = partDef(g, id, part, how);
  const now = yield* g.move(id, 'battlefield', { ctrl: p, mods: how?.mods, defs: part !== undefined ? [d.key] : how?.defs, tapped: how?.tapped, mem: { ...how?.vars, ...bought, playedFrom: from, played: true } });
  if (now !== undefined) g.emit({ e: 'landPlayed', obj: now, p });
  return now;
}

/** Cast a card for free as part of another effect. */
export function* castFree(g: Game, p: number, id: number, how: Partial<How> & { part?: number } = {}): Gen<boolean> {
  const save = cloneState(g.s), log = [...g.s.log];
  try { yield* castSpell(g, p, id, how.part, { name: 'Free', free: true, ...how }); return true; } catch (e) {
    if (!(e instanceof Cancel)) throw e;
    save.log = log; g.s = save; g.touch();
    return false;
  }
}

/** Make a copy of a card and cast the copy. */
export function* castCopy(g: Game, p: number, id: number, how: Partial<How> = {}): Gen<boolean> {
  const o = g.s.objs[id];
  const copy = g.add(o.orig, p, 'exile', { isCopy: true, defs: how.defs ?? [...o.defs], mods: o.mods, seen: 3 });
  const ok = yield* castFree(g, p, copy, how);
  if (!ok) { const c = g.s.objs[copy]; g.s.exile = g.s.exile.filter(x => x !== copy); c.zone = 'gone'; c.goneTurn = g.s.turn; g.touch(); }
  return ok;
}

export function* castSpell(g: Game, p: number, from: number, part?: number, how?: How): Gen {
  const before = g.s.objs[from], zone = before.zone, d = partDef(g, from, part, how);
  const me = g.s.players[p];
  if (how?.once) me.turn[how.once] = (me.turn[how.once] ?? 0) + 1;
  const id = (yield* g.move(from, 'stack', { ctrl: p, defs: part !== undefined ? [d.key] : how?.defs ?? before.defs, mem: { from: zone, how: how?.name, part, frontCost: g.def(before.orig).cost } }));
  if (id === undefined) throw new Cancel('It has to stay where it is');
  const o = g.s.objs[id];
  o.mods = [...(before.mods ?? []), ...(how?.mods ?? [])];
  const item: StackItem = { id: g.s.nextId++, kind: 'spell', obj: id, src: id, ctrl: p, ab: { k: 'spell', do: [] }, targets: [], vars: { ...how?.vars, ...(how?.after && { after: how.after }), from: zone, how: how?.name } };
  g.s.stack.push(item);
  g.touch();
  for (const k of how?.kw ?? []) (o.mem.kw ??= []).push(k);
  g.touch();
  const ch = spellChars(g, id);
  if (how?.name === 'Bestow') item.vars.bestow = true;

  const ctx: Ctx = { src: id, ctrl: p, vars: item.vars, item };
  // X, optional extras, modes and targets are chosen before paying.
  const base = how?.free ? '' : how?.cost ? how.cost.mana ?? '' : d.cost;
  const required = requiredOf(ch), added: string[] = [], others: CostSpec[] = [...required, ...(how?.extra ? [how.extra] : []), ...(how?.cost ? [how.cost] : [])];
  added.push(...required.map(c => c.mana ?? ''), how?.extra?.mana ?? '');
  const payable = (x: number, more: string[] = []) => {
    const t = totalCost(g, p, id, ch, base, { ...ctx, x }, how, [...added, ...more]);
    const pips = t.cost.pips.filter(q => q.life).length;
    for (let n = 0; n <= pips; n++) if (me.life >= t.life + 2 * n && solve(g, p, t.cost, { spell: id }, ch, { anyColor: how?.anyColor, x, lifePips: n })) return true;
    return false;
  };
  const wantsX = /\{X\}/.test(base + added.join('')) || others.some(c => JSON.stringify(c).includes('"v":"x"'));
  if (how?.x !== undefined) ctx.x = how.x;
  else if (wantsX) {
    let max = 0;
    const byLife = others.some(c => JSON.stringify(c.life ?? 0).includes('"x"'));
    while (max < 40 && payable(max + 1) && others.every(c => canPayOther(g, p, { ...c, mana: undefined }, { ...ctx, x: max + 1 })) && !(byLife && max + 1 >= me.life)) max++;
    const min = ch.abilities.some(a => a.rule === 'xNotZero') ? 1 : 0;
    if (max < min) throw new Cancel();
    ctx.x = yield* g.number(p, min, max, `Choose X for ${ch.name}`, id);
  }
  if (/\{Y\}/.test(base)) { let max = 0; while (max < 20 && solve(g, p, parseCost(base), { spell: id }, ch, { x: ctx.x, y: max + 1 })) max++; ctx.y = yield* g.number(p, 0, max, 'Choose Y', id); }
  o.mem.x = item.x = ctx.x; o.mem.y = item.y = ctx.y;

  for (const e of extrasOf(ch)) {
    let n = 0;
    while (n < (e.many ? 20 : 1) && payable(ctx.x ?? 0, [e.cost.mana ?? '']) && canPayOther(g, p, { ...e.cost, mana: undefined }, ctx) && (yield* g.confirm(p, `Pay ${e.name}${e.cost.mana ? ` ${e.cost.mana}` : ''}${n ? ' again' : ''}?`, id, `extra:${e.name}`))) {
      n++; added.push(e.cost.mana ?? ''); others.push(e.cost);
    }
    item.vars[e.name.toLowerCase()] = n;
  }

  const spell = spellAbility(ch.abilities, how);
  if (spell) { item.ab = spell; yield* chooseModes(g, p, item, ctx, added, payable); }
  if (ch.subs.includes('Aura') || item.vars.bestow) {
    const f: Filter = item.vars.bestow ? { t: ['Creature'] } : ch.abilities.find(a => a.kw === 'enchant')!.args;
    item.targets = yield* chooseTargets(g, p, [{ f, note: `Choose what ${ch.name} enchants` }], ctx);
  }
  ctx.targets = item.targets;

  // Pay.
  if (!how?.free || added.some(Boolean)) {
    const t = totalCost(g, p, id, ch, base, ctx, how, added);
    if (how?.free) { t.cost.generic = parseCost(added.join('')).generic; t.life = 0; }
    const spent = yield* payMana(g, p, t.cost, { spell: id }, ch, { anyColor: how?.anyColor, x: ctx.x, y: ctx.y });
    item.vars.spent = spent.filter(u => u.tag !== 'convoke' && u.tag !== 'delve').map(u => u.c).join('');
    item.vars.convoked = spent.filter(u => u.tag === 'convoke').map(u => u.src);
    item.vars.delved = spent.filter(u => u.tag === 'delve').length;
    if (t.life) yield* g.loseLife(p, t.life);
    for (const u of spent) if (u.then?.now && holds(g, u.then.when, { src: u.src!, ctrl: p, ev: { e: 'spent', obj: id, p }, vars: {} })) yield* run(g, u.then.do, { src: u.src!, ctrl: p, ev: { e: 'spent', obj: id, p }, vars: {} });
    for (const u of spent) if (u.then && !u.then.now && holds(g, u.then.when, { src: u.src!, ctrl: p, ev: { e: 'spent', obj: id, p }, vars: {} })) {
      const key = JSON.stringify([u.src, u.then]);
      if (!(item.vars.thens ??= []).includes(key)) { item.vars.thens.push(key); g.s.triggers.push({ ab: { k: 'trig', text: 'When that mana is spent', targets: u.then.targets, do: u.then.do }, src: u.src!, ctrl: p, ev: { e: 'spent', obj: id, p, item: item.id } }); }
    }
  } else item.vars.spent = '';
  if (me.tax && !how?.free) g.emit({ e: 'paidForced', p, n: me.tax, tax: true });
  me.tax = 0;
  if (how?.name === 'Commander') { const c = (me.game.commanderCasts ??= {}); c[o.card] = (c[o.card] ?? 0) + 1; }
  for (const c of others) yield* payOther(g, p, { ...c, mana: undefined }, ctx);
  o.mem.cast = { ...item.vars };
  if (how?.counters && (!how.countersFor || g.is(id, how.countersFor))) o.mem.entersWith = { ...o.mem.entersWith, ...how.counters };
  g.s.effects = g.s.effects.filter(e => !(e.args?.nextSpell && e.ctrl === p));

  // It has been cast.
  const t = me.turn;
  t.casts = (t.casts ?? 0) + 1;
  (t.castList ??= []).push({ name: ch.name, types: [...ch.types], custom: ch.custom, mv: ch.mv, card: o.card });
  const nth = (g.s.players[0].turn.casts ?? 0) + (g.s.players[1].turn.casts ?? 0);
  g.log(`${g.who(p)} casts ${ch.name}${how && !['Free', 'Permission'].includes(how.name) ? ` (${how.name})` : ''}`);
  g.touch();
  g.emit({ e: 'cast', obj: id, p, n: t.casts, nth, item: item.id, from: zone });
  g.emit({ e: 'castOrCopy', obj: id, p });
  announceTargets(g, item);
  const copies: [string, number][] = [['storm', nth - 1], ['replicate', item.vars.replicate ?? 0], ['gravestorm', 0]];
  for (const [kw, n] of copies) for (let i = 0; i < (g.chars(id).kw[kw] ?? 0); i++) if (n > 0) g.s.triggers.push({ ab: { k: 'trig', text: `${kw}: ${n} copies`, do: [{ op: 'copySpell', on: 'event', n, retarget: true }] }, src: id, ctrl: p, ev: { e: 'cast', obj: id, item: item.id } });
}

function spellChars(g: Game, id: number): Chars {
  return g.chars(id); // what the spell gains is worked out there
}

/** Choose modes and targets for a spell or ability. */
function* chooseModes(g: Game, p: number, item: StackItem, ctx: Ctx, added: string[], payable?: (x: number, more: string[]) => boolean): Gen {
  const ab = item.ab;
  ctx.vars.ops = undefined;
  if (!ab.modes) { item.divided = []; item.targets = yield* chooseTargets(g, p, ab.targets ?? [], { ...ctx, vars: { ...ctx.vars, ops: ab.do } }, item.divided); ctx.divided = item.divided; return; }
  let min = amt(g, ab.choose?.min, ctx), max = amt(g, ab.choose?.max, ctx);
  if (ctx.vars.entwine) min = max = ab.modes.length;
  const possible = ab.modes.map((m, i) => ({ text: m.text, i })).filter(m => targetsExist(g, ab.modes![m.i].targets, ctx));
  if (possible.length < (ab.choose?.repeat ? 1 : min)) throw new Cancel();
  let chosen: number[] = possible.length === 1 && max === 1 ? [0]
    : yield { type: 'choose', player: p, prompt: min === max ? `Choose ${min}` : `Choose ${min} to ${max}`, options: possible.map((_, i) => i), labels: possible.map(m => m.text), min, max: ab.choose?.repeat ? max : Math.min(max, possible.length), repeat: !!ab.choose?.repeat, src: ctx.src, why: 'mode', modes: possible.map(m => ab.modes![m.i]) };
  if (!chosen) throw new Cancel();
  chosen = chosen.map(i => possible[i].i).sort((a, b) => a - b);
  const escalate = ab.args?.escalate;
  if (escalate) for (let i = 1; i < chosen.length; i++) { added.push(escalate); if (payable && !payable(ctx.x ?? 0, [])) throw new Cancel(); }
  item.modes = chosen; item.targets = []; item.divided = [];
  for (const m of chosen) { const mode = ab.modes[m]; item.targets.push(...(yield* chooseTargets(g, p, mode.targets ?? [], { ...ctx, vars: { ...ctx.vars, ops: mode.do } }, item.divided))); }
  ctx.divided = item.divided;
}

export function* activate(g: Game, p: number, id: number, index: number, free = false): Gen {
  const o = g.s.objs[id];
  let ab = g.chars(id).abilities[index];
  if (free) ab = { ...ab, cost: { ...ab.cost!, mana: undefined, tap: undefined } };
  const ctx: Ctx = { src: id, ctrl: p, vars: {} };
  if (ab.mana && simpleCost(ab.cost!)) { yield* payOther(g, p, ab.cost!, ctx); noteUse(g, id, ab); const land = g.is(id, 'Land'); yield* run(g, ab.do!, ctx); yield* madeMana(g, p, id, land); return; }
  const item: StackItem = { id: g.s.nextId++, kind: 'ability', src: id, ctrl: p, ab, targets: [], vars: ctx.vars };
  const mana = ab.cost!.mana ?? '';
  const skip = ab.cost!.tap || ab.cost!.sacThis ? [id] : [];
  const anyColor = g.rulesFor('anyColorAbilities', id).some(r => r.ctrl === p);
  if (/\{X\}/.test(mana) || hasX(ab)) {
    const cost = abilityCost(g, p, id, ab, ctx);
    let max = 0;
    while (max < 40 && solve(g, p, cost, { ability: id }, helpFor(g, p, ab), { x: max + 1, anyColor, skip }) && canPayOther(g, p, { ...ab.cost!, mana: undefined }, { ...ctx, x: max + 1 })) max++;
    const min = ab.args?.minX ?? 0;
    if (max < min) throw new Cancel();
    ctx.x = item.x = yield* g.number(p, min, max, 'Choose X', id);
  }
  yield* chooseModes(g, p, item, ctx, []);
  noteUse(g, id, ab);
  if (mana) {
    const spent = yield* payMana(g, p, abilityCost(g, p, id, ab, ctx), { ability: id }, helpFor(g, p, ab), { x: ctx.x, anyColor, skip });
    item.vars.spent = spent.map(u => u.c).join('');
    item.vars.paidBy = [...new Set(spent.flatMap(u => (u.src === undefined ? [] : [u.src])))];
  }
  yield* payOther(g, p, { ...ab.cost!, mana: undefined }, ctx);
  item.vars = ctx.vars;
  g.log(`${g.who(p)} activates ${g.chars(id).name}`);
  if (ab.mana) { yield* run(g, ab.do!, { ...ctx, targets: item.targets }); return; }
  g.s.stack.push(item);
  g.touch();
  g.emit({ e: 'activate', obj: id, p, item: item.id, mana: false, name: ab.key, tapped: ctx.vars.tapped });
  announceTargets(g, item);
  void o;
}

function* special(g: Game, p: number, a: Extract<Action, { type: 'special' }>): Gen {
  const o = g.s.objs[a.id];
  if (a.args?.cost) {
    const cost = parseCost(a.args.cost);
    let x = 0, max = 0;
    if (cost.x) { while (max < 20 && solve(g, p, cost, {}, NO_CHARS, { x: max + 1 })) max++; x = yield* g.number(p, 0, max, 'Choose X', a.id); o.mem.x = x; }
    yield* payMana(g, p, cost, {}, NO_CHARS, { x });
  }
  switch (a.name) {
    case 'turnUp': o.facedown = undefined; o.seen = 3; g.touch(); g.log(`${g.who(p)} turns ${g.chars(o.id).name} face up`); g.emit({ e: 'faceUp', obj: o.id, p }); return;
    case 'unlock': yield* unlock(g, o.id, a.args.part); return;
    case 'foretell': { const d = g.def(o.orig); yield* g.move(o.id, 'exile', { facedown: 'exile', seen: 1 << p, mem: { foretold: g.s.turn } }); const now = g.follow(a.id); g.effect({ src: now, ctrl: p, until: 'game', rule: 'mayCast', objs: [now], args: { how: { name: 'Foretell', cost: { mana: reduceGeneric(d.cost, a.args.less) } }, notBefore: g.s.turn + 1 } }); return; }
    case 'companion': { const now = yield* g.move(o.id, 'hand'); g.log(`${g.who(p)} puts their companion into their hand`); void now; return; }
    case 'call': yield* run(g, a.args.do, { src: a.id, ctrl: p, vars: {} });
  }
}
const reduceGeneric = (cost: string, n: number) => cost.replace(/\{(\d+)\}/, (_, k) => (Number(k) > n ? `{${Number(k) - n}}` : ''));

export function* unlock(g: Game, id: number, part: number): Gen {
  const o = g.s.objs[id], d = g.def(g.def(o.orig).key);
  (o.mem.doors ??= []).push(part);
  o.defs = [`${o.orig}#doors:${[...o.mem.doors].sort().join('')}`];
  g.touch();
  g.log(`${g.who(o.ctrl)} unlocks ${d.parts![part].name}`);
  g.emit({ e: 'unlock', obj: id, p: o.ctrl, part });
  if (o.mem.doors.length === d.parts!.filter(x => x.types.includes('Enchantment')).length) g.emit({ e: 'fullyUnlock', obj: id, p: o.ctrl });
}

// ---- the stack ----

/** Put waiting triggered abilities on the stack, the active player's first. */
export function* stackTriggers(g: Game): Gen {
  const s = g.s;
  for (const p of [s.active, 1 - s.active]) {
    let mine = s.triggers.filter(t => t.ctrl === p);
    s.triggers = s.triggers.filter(t => t.ctrl !== p);
    if (mine.length > 1 && new Set(mine.map(t => t.ab.text)).size > 1) {
      const order: number[] = yield { type: 'order', player: p, prompt: 'Choose the order of these triggers (first resolves first)', options: mine.map((_, i) => i), labels: mine.map(t => `${s.objs[t.src] ? g.chars(t.src).name : ''}: ${t.ab.text ?? ''}`), sources: mine.map(t => t.src) };
      if (order) mine = [...order].reverse().map(i => mine[i]);
    }
    for (const t of mine) yield* stackTrigger(g, t);
  }
}

function* stackTrigger(g: Game, t: Trigger): Gen {
  const item: StackItem = { id: g.s.nextId++, kind: 'ability', src: t.src, ctrl: t.ctrl, ab: t.ab, x: t.x, targets: [], vars: { ...t.vars, ev: t.ev }, trig: true };
  const ctx: Ctx = { src: t.src, ctrl: t.ctrl, x: t.x, ev: t.ev, vars: item.vars, item };
  try { yield* chooseModes(g, t.ctrl, item, ctx, []); } catch (e) { if (e instanceof Cancel) return; throw e; }
  if ((t.ab.targets?.length || t.ab.modes) && !item.targets.flat().length && t.ab.targets?.length) return;
  g.s.stack.push(item);
  g.touch();
  announceTargets(g, item);
}

/** Targets that became illegal are dropped. Null if none of them are left. */
function stillLegal(g: Game, item: StackItem, ctx: Ctx): TargetId[][] | null {
  const specs = targetSpecs(g, item);
  if (!item.targets.flat().length) return item.targets;
  const checked = item.targets.map((ts, i) => ts.filter(t => !specs[i] || legalTargets(g, specs[i], { ...ctx, targets: item.targets }).some(x => sameTarget(x, t))));
  return checked.flat().length ? checked : null;
}
export function targetSpecs(g: Game, item: StackItem): TargetSpec[] {
  if (item.vars.bestow) return [{ f: { t: ['Creature'] } }];
  if (item.kind === 'spell' && g.chars(item.obj!).subs.includes('Aura')) return [{ f: g.chars(item.obj!).abilities.find(a => a.kw === 'enchant')!.args }];
  return item.modes ? item.modes.flatMap(m => item.ab.modes![m].targets ?? []) : item.ab.targets ?? [];
}

export function* resolveTop(g: Game): Gen {
  const s = g.s, item = s.stack[s.stack.length - 1];
  const ctx: Ctx = { src: item.src, ctrl: item.ctrl, x: item.x, y: item.y, divided: item.divided, ev: item.vars.ev, vars: item.vars, item };
  const legal = stillLegal(g, item, ctx);
  ctx.targets = legal ?? [];
  if (item.vars.eachTarget) ctx.targets = targetSpecs(g, item).map(s => legalTargets(g, s, ctx)); // "target" became "each"
  if (item.kind === 'ability') {
    s.stack.pop(); g.touch();
    if (!legal || !holds(g, item.ab.iff, ctx)) return;
    if (item.ab.optional && !(yield* g.confirm(item.ctrl, `${s.objs[item.src] ? g.chars(item.src).name : ''}: ${item.ab.text ?? 'use this ability?'}`, item.src, 'optional'))) return;
    yield* runItem(g, item, ctx);
    return;
  }

  const o = s.objs[item.obj!], ch = g.chars(o.id);
  const permanent = ch.types.some(t => ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Land', 'Planeswalker'].includes(t));
  if (!legal && !(item.vars.bestow && permanent)) {
    g.log(`${ch.name} has no legal targets left`);
    s.stack.pop(); g.touch();
    yield* g.move(o.id, afterwards(g, item) === 'exile' ? 'exile' : 'graveyard');
    return;
  }
  if (permanent) {
    s.stack.pop(); g.touch();
    const host = legal?.flat()[0];
    const on = (ch.subs.includes('Aura') || item.vars.bestow) && host && 'o' in host ? host.o : undefined;
    const counters = { ...o.mem.entersWith };
    const now = yield* g.move(o.id, 'battlefield', { ctrl: item.ctrl, cast: true, castFromHand: item.vars.from === 'hand', on, counters, mem: { ...o.mem, x: item.x, y: item.y, cast: item.vars } });
    if (now === undefined) return;
    const made = s.objs[now];
    if (on !== undefined && item.vars.bestow) { made.mem.bestowed = true; g.effect({ src: now, ctrl: item.ctrl, until: 'whileObj', objs: [now], args: { bestow: true }, mod: { removeTypes: ['Creature'], addSubs: ['Aura'], grant: [{ k: 'kw', kw: 'enchant', args: { t: ['Creature'] } }] } }); }
    if (g.def(made.orig).subs.includes('Room') && item.vars.from && o.mem.part !== undefined) { made.defs = [made.orig]; yield* unlock(g, now, o.mem.part); }
    for (const op of (item.vars.onEnter ?? []) as Op[]) yield* run(g, [op], { ...ctx, src: now });
    return;
  }

  yield* runItem(g, item, ctx);
  const at = s.stack.indexOf(item);
  if (at >= 0) s.stack.splice(at, 1);
  g.touch();
  if (o.zone !== 'stack') return;
  const to = afterwards(g, item);
  if (g.chars(o.id).kw.cipher && !o.isCopy && !o.token) { if (yield* encode(g, item.ctrl, o.id, item.vars)) return; }
  if (g.chars(o.id).kw.rebound && item.vars.from === 'hand' && !o.isCopy) {
    const now = yield* g.move(o.id, 'exile');
    if (now !== undefined) g.effect({ src: now, ctrl: item.ctrl, until: 'game', once: true, trig: { k: 'trig', on: 'step:upkeep', when: { p: 'you' }, text: 'Rebound', optional: true, do: [{ op: 'castFree', on: 'this' }] } });
    return;
  }
  if (o.mem.part !== undefined && ch.subs.includes('Adventure') && !o.isCopy) {
    const now = yield* g.move(o.id, 'exile');
    if (now !== undefined) g.effect({ src: now, ctrl: item.ctrl, until: 'game', rule: 'mayCast', objs: [now], args: { main: true, how: { name: 'On an adventure' } } });
    return;
  }
  yield* g.move(o.id, to === 'bottom' ? 'library' : to, { bottom: true });
}

function afterwards(g: Game, item: StackItem): 'graveyard' | 'exile' | 'hand' | 'bottom' {
  const how = item.vars.after ?? g.s.objs[item.obj!]?.mem.after;
  if (how) return how;
  if (item.vars.buyback) return 'hand';
  return ['Flashback', 'Escape', 'Jump-start', 'Harmonize', 'Aftermath', 'Flashback-Cleave'].includes(item.vars.how) && item.vars.how !== 'Escape' ? 'exile' : 'graveyard';
}

/** Cipher: exile the card encoded on a creature. */
export function* encode(g: Game, p: number, id: number, vars: Record<string, any> = {}): Gen<boolean> {
  const all = g.rules('encodeOnAll').some(r => r.ctrl === p);
  let hosts = g.controls(p, { t: ['Creature'] });
  if (vars.encodeOnly) hosts = hosts.filter(h => vars.encodeOnly.includes(h)).length ? hosts.filter(h => vars.encodeOnly.includes(h)) : vars.encodeStrict ? [] : hosts;
  const on = all && hosts.length ? ((yield* g.confirm(p, `Encode ${g.chars(id).name} on each of your creatures?`, id)) ? hosts : []) : yield* g.pick(p, hosts, vars.encodeStrict === false ? 1 : 0, 1, `Cipher: encode ${g.chars(id).name} on a creature?`, id, 'encode');
  if (!on.length) return false;
  const now = yield* g.move(id, 'exile');
  if (now === undefined) return false;
  for (const h of on) (g.s.objs[h].mem.encoded ??= []).push(now);
  g.touch();
  return true;
}

export function* runItem(g: Game, item: StackItem, ctx: Ctx): Gen {
  const ab = item.ab;
  if (!item.modes) { yield* run(g, ab.do ?? [], ctx); return; }
  let t = 0, d = 0;
  for (const m of item.modes) {
    const mode = ab.modes![m], specs = mode.targets ?? [];
    const targets = ctx.targets!.slice(t, t + specs.length);
    t += specs.length;
    const parts = specs.reduce((n, sp, i) => n + (sp.divide !== undefined ? targets[i].length : 0), 0);
    if (specs.length && !targets.flat().length && specs.some(sp => amt(g, sp.min, ctx) > 0)) continue;
    yield* run(g, mode.do, { ...ctx, targets, divided: ctx.divided?.slice(d, d + parts) });
    d += parts;
  }
  if (ab.do) yield* run(g, ab.do, ctx);
}

/** Counter a spell. Returns whether it was countered. */
export function* counter(g: Game, id: number, to: 'graveyard' | 'exile' | 'hand' | 'library' = 'graveyard'): Gen<boolean> {
  const at = g.s.stack.findIndex(i => i.obj === id);
  if (at < 0) return false;
  if (g.chars(id).kw['cant be countered'] || g.rulesFor('uncounterable', id).length || g.s.stack[at].vars.uncounterable) return false;
  const item = g.s.stack[at];
  g.log(`${g.chars(id).name} is countered`);
  g.s.stack.splice(at, 1);
  g.touch();
  yield* g.move(id, to === 'graveyard' && afterwards(g, item) === 'exile' ? 'exile' : to, { reason: 'countered' });
  return true;
}

/** Copy a spell on the stack. */
export function* copySpell(g: Game, itemId: number, p: number, opts: { retarget?: boolean; target?: TargetId } = {}): Gen<StackItem | undefined> {
  const from = g.s.stack.find(i => i.id === itemId) ?? undefined;
  if (!from) return undefined;
  const src = from.obj !== undefined ? g.s.objs[from.obj] : undefined;
  let obj: number | undefined;
  if (src) { obj = g.add(src.orig, p, 'stack', { defs: [...src.defs], mods: src.mods, isCopy: true, mem: { ...src.mem }, seen: 3 }); }
  const item: StackItem = { ...from, id: g.s.nextId++, obj, src: obj ?? from.src, ctrl: p, targets: from.targets.map(t => [...t]), vars: { ...from.vars, crime: false, copy: true } };
  g.s.stack.push(item);
  g.touch();
  if (opts.target) item.targets = [[opts.target]];
  else if (opts.retarget && item.targets.flat().length && (yield* g.confirm(p, `Choose new targets for the copy of ${src ? g.chars(src.id).name : 'the ability'}?`, obj ?? from.src, 'retarget'))) yield* retarget(g, p, item);
  if (obj !== undefined) g.emit({ e: 'castOrCopy', obj, p });
  announceTargets(g, item);
  return item;
}

export function* retarget(g: Game, p: number, item: StackItem): Gen {
  const ctx: Ctx = { src: item.src, ctrl: item.ctrl, x: item.x, vars: { ...item.vars, ops: item.ab.do }, item };
  try { item.targets = yield* chooseTargets(g, p, targetSpecs(g, item), ctx); } catch (e) { if (!(e instanceof Cancel)) throw e; }
}

export { compare, hasType, payMana, solve, NO_CHARS, Cancel };

/** A cost whose {X} comes from the effect asking for it, such as "unless that player pays {X}". */
export function totalText(g: Game, mana: string | { n: any }, ctx: Ctx): Cost {
  if (typeof mana !== 'string') return parseCost(`{${Math.max(0, amt(g, mana.n, ctx))}}`);
  const cost = parseCost(mana);
  if (cost.x) { cost.generic += cost.x * (ctx.x ?? 0); cost.x = 0; }
  return cost;
}
