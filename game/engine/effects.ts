// The instructions cards are written in. Each handler carries out one of them.
import type { Ab, Amt, Ctx, Effect, Filter, Gen, Mod, Op, Ref, TargetId, Zone } from './types.ts';
import type { Game, MoveOptions } from './game.ts';
import { amt, find, holds, lookup, matches, players, refs } from './query.ts';
import { effectFns, defs, type RawCard } from './lib.ts';
import { MOST_COUNTERS, MOST_REPEATS } from './keywords.ts';
import * as cast from './cast.ts';
import { parseCost } from './mana.ts';
import { combatPower } from './combat.ts';

type Handler = (g: Game, op: Op, ctx: Ctx) => Gen<any>;

/** Objects an instruction is about: a reference, several references, or everything matching a filter. */
function objects(g: Game, op: Op, ctx: Ctx, key = 'on'): number[] {
  const on = op[key];
  const ids = on === undefined ? (op.all ? find(g, op.all, ctx) : []) : [on].flat().flatMap((r: Ref) => refs(g, r, ctx));
  return [...new Set(ids)].filter(id => g.s.objs[id]);
}
const who = (g: Game, op: Op, ctx: Ctx, otherwise = 'you') => players(g, op.who ?? otherwise, ctx);
const store = (op: Op, ctx: Ctx, ids: any) => { ctx.vars[op.as ?? 'it'] = ids; };
const nameOf = (g: Game, id: number) => g.chars(id).name;

export function* run(g: Game, ops: Op[], ctx: Ctx): Gen {
  for (const op of ops) {
    if (g.over) return;
    if (op.iff && !holds(g, op.iff, ctx)) continue;
    const handler = HANDLERS[op.op];
    if (!handler) throw new Error(`Unknown instruction "${op.op}"`);
    yield* handler(g, op, ctx);
  }
}

/** Offer a player the chance to pay. Returns whether they did. */
export function* mayPay(g: Game, p: number, cost: any, ctx: Ctx, prompt: string, forced = false): Gen<boolean> {
  const mana = cost.mana ? cast.totalText(g, cost.mana, { ...ctx, ctrl: p }) : null;
  const rest = { ...cost, mana: undefined, or: undefined };
  const inner: Ctx = { ...ctx, ctrl: p };
  const ch: any = cost.waterbend ? { kw: { waterbend: 1 } } : cast.NO_CHARS;
  const ways: any[] = [];
  if ((!mana || cast.solve(g, p, mana, {}, ch, {})) && cast.canPayOther(g, p, rest, inner)) ways.push(cost);
  for (const o of cost.or ?? []) if (cast.canPayOther(g, p, { ...o, mana: undefined }, inner) && (!o.mana || cast.solve(g, p, parseCost(o.mana), {}, cast.NO_CHARS, {}))) ways.push(o);
  if (!ways.length || !(yield* g.confirm(p, prompt, ctx.src, 'pay'))) return false;
  const way = ways.length === 1 ? ways[0] : ways[yield* g.option(p, ways.map(describeCost), 'How do you want to pay?', ctx.src)];
  try {
    if (way.mana) {
      const spent = yield* cast.payMana(g, p, way === cost ? mana! : parseCost(way.mana), {}, ch, {});
      ctx.vars.spent = spent.map(u => u.c).join('');
      if (forced) g.emit({ e: 'paidForced', p, n: spent.length });
    }
    yield* cast.payOther(g, p, way === cost ? rest : { ...way, mana: undefined }, inner);
    for (const k of ['sacrificed', 'discarded', 'exiled']) if (inner.vars[k]) ctx.vars[k] = inner.vars[k];
  } catch (e) { if (e instanceof cast.Cancel) return false; throw e; }
  return true;
}
const describeCost = (c: any) => [typeof c.mana === 'object' ? 'the mana' : c.mana, c.life && `${typeof c.life === 'number' ? c.life : 'X'} life`, c.sac && 'sacrifice', c.discard && 'discard', c.exileGy && 'exile from graveyard', c.tapOthers && 'tap', c.fn && !c.mana && 'the cost'].filter(Boolean).join(', ');

const nextEnd = { k: 'trig', on: 'step:end' } as const;
const AT: Record<string, any> = {
  end: nextEnd, yourEnd: { ...nextEnd, when: { p: 'you' } }, endCombat: { k: 'trig', on: 'step:endCombat' },
  upkeep: { k: 'trig', on: 'step:upkeep', when: { p: 'you' } }, combat: { k: 'trig', on: 'step:combat', when: { p: 'you' } },
};

/** Set up something to happen later, remembering what it is about. */
function delay(g: Game, ctx: Ctx, at: string | Partial<Ab>, ops: Op[], more: Partial<Effect> = {}, text = 'Delayed effect') {
  const trig: Ab = { ...(typeof at === 'string' ? AT[at] : at), do: ops, text };
  g.effect({ src: ctx.src, ctrl: ctx.ctrl, until: 'game', trig, once: true, x: ctx.x, vars: { ...ctx.vars, targets: ctx.targets }, ...more });
}

function spec(g: Game, op: Op, ctx: Ctx): { key: string; mods: Mod[] } {
  const t = op.token, mods: Mod[] = [];
  if (typeof t === 'string') return { key: defs.has(`token:${t}`) ? `token:${t}` : t, mods };
  const raw: RawCard & { abilities?: Ab[]; kw?: string[] } = { ...t };
  for (const k of ['power', 'toughness'] as const) if (t[k] !== undefined && typeof t[k] !== 'string') raw[k] = String(amt(g, t[k], ctx));
  delete raw.abilities;
  return { key: g.invent(raw, t.abilities ?? []), mods };
}

/** What a copied permanent looks like: its printed values plus "except" changes. */
function copyOf(g: Game, id: number) {
  const o = g.s.objs[id];
  return { defs: o.zone === 'gone' && o.defs.length === 0 ? [o.orig] : [...o.defs], mods: o.mods ?? [], orig: o.token ? o.orig : g.def(o.orig).isBack ? o.orig : o.orig };
}

function* makeTokens(g: Game, op: Op, ctx: Ctx, p: number, n: number, key: string, extra: MoveOptions & { copyOf?: number } = {}): Gen<number[]> {
  const opts: any = { ...extra };
  if (op.tapped) opts.tapped = true;
  if (op.attacking) { opts.attacking = g.s.attackers.find(a => a.id === ctx.src)?.target ?? { p: 1 - p }; opts.tapped = true; }
  if (op.counters) opts.counters = Object.fromEntries(Object.entries(op.counters).map(([k, v]) => [k, amt(g, v as Amt, ctx)]));
  const made = yield* g.createTokens(p, key, n, opts);
  if (op.haste) for (const id of made) g.effect({ src: ctx.src, ctrl: p, until: 'game', objs: [id], mod: { kw: { haste: 1 } } });
  if (op.sacAt) delay(g, { ...ctx, vars: { it: made } }, op.sacAt, [{ op: 'sacrifice', on: 'it' }], {}, 'Sacrifice the tokens');
  if (op.exileAt) delay(g, { ...ctx, vars: { it: made } }, op.exileAt, [{ op: 'exile', on: 'it' }], {}, 'Exile the tokens');
  if (op.attachTo) { const [host] = refs(g, op.attachTo, ctx); if (host !== undefined) for (const id of made) g.attach(id, host); }
  return made;
}

/** Look through a library for cards. */
function* search(g: Game, op: Op, ctx: Ctx, p: number): Gen<number[]> {
  const owner = op.whose ? players(g, op.whose, ctx)[0] : p;
  const inner: Ctx = { ...ctx, ctrl: p };
  const lib = g.s.zones.library[owner].filter(id => matches(g, g.s.objs[id], op.f ?? {}, inner));
  const n = amt(g, op.n, ctx);
  let picks: number[] = yield* g.pick(p, lib, 0, n, `Search for ${n === 1 ? 'a card' : `up to ${n} cards`}`, ctx.src, 'search');
  if (op.differentNames) picks = picks.filter((id, i) => picks.findIndex(x => nameOf(g, x) === nameOf(g, id)) === i);
  if (op.reveal) { for (const id of picks) g.s.objs[id].seen = 3; if (picks.length) g.log(`${g.who(p)} finds ${picks.map(id => nameOf(g, id)).join(', ')}`); }
  return picks;
}

const impulse = (g: Game, ctx: Ctx, p: number, ids: number[], until: Effect['until'], how: any = {}, lands = true) => {
  if (ids.length) g.effect({ src: ctx.src, ctrl: p, until, rule: 'mayCast', objs: ids, args: { how: { name: 'Permission', ...how }, lands } });
};

const petrified: Mod = { setTypes: ['Artifact'] };

const HANDLERS: Record<string, Handler> = {
  // ---- flow ----
  *call(g, op, ctx) { return yield* lookup(effectFns, op.fn)(g, ctx, op.args ?? {}); },
  *if(g, op, ctx) { yield* run(g, holds(g, op.cond, ctx) ? op.then : op.else ?? [], ctx); },
  *may(g, op, ctx) {
    for (const p of who(g, op, ctx)) {
      const yes = op.cost ? yield* mayPay(g, p, op.cost, ctx, op.prompt ?? 'Pay?') : yield* g.confirm(p, op.prompt ?? 'Do this?', ctx.src, op.why ?? 'optional');
      yield* run(g, yes ? op.do : op.else ?? [], ctx);
    }
  },
  *unless(g, op, ctx) { // "... unless they pay"
    for (const p of who(g, op, ctx)) if (!(yield* mayPay(g, p, op.cost, ctx, op.prompt ?? 'Pay to prevent this?', p !== ctx.ctrl))) yield* run(g, op.do, { ...ctx, vars: { ...ctx.vars, who: [p] } });
  },
  *repeat(g, op, ctx) { const n = Math.min(amt(g, op.n, ctx), MOST_REPEATS); for (let i = 0; i < n; i++) yield* run(g, op.do, { ...ctx, vars: { ...ctx.vars, i } }); },
  *each(g, op, ctx) { for (const id of objects(g, op, ctx)) yield* run(g, op.do, { ...ctx, vars: { ...ctx.vars, it: [id] } }); },
  *eachPlayer(g, op, ctx) { for (const p of who(g, op, ctx, 'each')) yield* run(g, op.do, { ...ctx, vars: { ...ctx.vars, who: [p] } }); },
  *pick(g, op, ctx) { // choose without targeting
    for (const p of who(g, op, ctx)) {
      const inner = { ...ctx, ctrl: p }, options = op.from ? refs(g, op.from, ctx).filter(id => g.s.objs[id] && matches(g, g.s.objs[id], op.f ?? {}, inner)) : find(g, op.f, inner);
      const max = Math.min(options.length, amt(g, op.n, ctx));
      store(op, ctx, yield* g.pick(p, options, op.may ? 0 : max, max, op.prompt ?? 'Choose', ctx.src, op.why ?? 'good'));
    }
  },
  *set(g, op, ctx) { ctx.vars[op.as] = op.objs ? objects(g, { op: '', all: op.objs }, ctx) : op.ref ? refs(g, op.ref, ctx) : amt(g, op.n, ctx); },
  *modes(g, op, ctx) { // choose as it resolves
    const p = who(g, op, ctx)[0], max = op.max ?? 1, min = op.min ?? max;
    const picks: number[] = yield { type: 'choose', player: p, prompt: `Choose ${min === max ? min : `up to ${max}`}`, options: op.modes.map((_: any, i: number) => i), labels: op.modes.map((m: any) => m.text), min, max, src: ctx.src, why: 'mode', modes: op.modes };
    for (const i of picks) yield* run(g, op.modes[i].do, ctx);
  },
  *delay(g, op, ctx) { delay(g, ctx, op.at, op.do, op.more, op.text); },
  *when(g, op, ctx) { g.effect({ src: ctx.src, ctrl: ctx.ctrl, until: op.until ?? 'eot', trig: op.trig, once: op.once, x: ctx.x, vars: { ...ctx.vars, targets: ctx.targets } }); },
  *reflex(g, op, ctx) { g.s.triggers.push({ ab: { k: 'trig', text: op.text ?? 'When you do', targets: op.targets, do: op.do, modes: op.modes, choose: op.choose }, src: ctx.src, ctrl: ctx.ctrl, ev: ctx.ev ?? { e: 'reflex' }, x: ctx.x, vars: { ...ctx.vars } }); },

  // ---- cards and life ----
  *draw(g, op, ctx) { const n = amt(g, op.n, ctx); for (const p of who(g, op, ctx)) store({ op: '', as: op.as ?? 'drawn' }, ctx, yield* g.draw(p, n)); },
  *discard(g, op, ctx) {
    for (const p of who(g, op, ctx)) {
      if (op.on) { ctx.vars[op.as ?? 'discarded'] = yield* g.discard(p, objects(g, op, ctx).filter(id => g.s.zones.hand[p].includes(id))); continue; } // these exact cards
      const hand = g.s.zones.hand[p].filter(id => !op.f || matches(g, g.s.objs[id], op.f, ctx)), n = op.all ? hand.length : Math.min(hand.length, amt(g, op.n, ctx));
      const picks = op.random ? g.mix([...hand]).slice(0, n) : yield* g.pick(p, hand, op.any || op.may ? 0 : n, op.any ? hand.length : n, `Discard ${op.any ? 'any number of cards' : n === 1 ? 'a card' : `${n} cards`}`, ctx.src, 'discard');
      ctx.vars[op.as ?? 'discarded'] = yield* g.discard(p, picks);
    }
  },
  *mill(g, op, ctx) { for (const p of who(g, op, ctx)) ctx.vars[op.as ?? 'milled'] = yield* g.mill(p, amt(g, op.n, ctx)); },
  *gain(g, op, ctx) { for (const p of who(g, op, ctx)) g.gainLife(p, amt(g, op.n, ctx)); },
  *lose(g, op, ctx) { const n = amt(g, op.n, ctx); for (const p of who(g, op, ctx)) yield* g.loseLife(p, n, ctx.src); },
  *scry(g, op, ctx) { for (const p of who(g, op, ctx)) yield* look(g, p, amt(g, op.n, ctx), 'library', ctx.src); },
  *surveil(g, op, ctx) {
    for (const p of who(g, op, ctx)) {
      const n = amt(g, op.n, ctx);
      if (n <= 0) continue;
      yield* look(g, p, n, 'graveyard', ctx.src);
      const t = g.s.players[p].turn; t.surveils = (t.surveils ?? 0) + 1;
      g.emit({ e: 'surveil', p, n, nth: t.surveils });
    }
  },
  *shuffle(g, op, ctx) { for (const p of who(g, op, ctx)) g.shuffle(p); },
  *reveal(g, op, ctx) { const ids = objects(g, op, ctx); for (const id of ids) g.s.objs[id].seen = 3; if (ids.length) g.log(`Revealed: ${ids.map(id => nameOf(g, id)).join(', ')}`); },
  *top(g, op, ctx) { const p = who(g, op, ctx)[0]; store(op, ctx, g.s.zones.library[p].slice(0, amt(g, op.n, ctx))); if (op.reveal) { for (const id of ctx.vars[op.as ?? 'it']) g.s.objs[id].seen = 3; g.log(`${g.who(p)} reveals ${ctx.vars[op.as ?? 'it'].map((id: number) => nameOf(g, id)).join(', ')}`); } },
  *until(g, op, ctx) { // reveal from the top until n cards match
    const p = who(g, op, ctx)[0], found: number[] = [], rest: number[] = [], need = amt(g, op.n, ctx);
    for (const id of g.s.zones.library[p]) { if (found.length >= need) break; g.s.objs[id].seen = 3; (matches(g, g.s.objs[id], op.f, { ...ctx, ctrl: p }) ? found : rest).push(id); }
    g.log(`${g.who(p)} reveals ${[...rest, ...found].length} cards`);
    ctx.vars[op.as ?? 'found'] = found; ctx.vars.rest = rest;
  },
  *bottom(g, op, ctx) { const ids = objects(g, op, ctx); yield* g.moveAll(op.random ? g.mix([...ids]) : ids, 'library', { bottom: true }); },
  *search(g, op, ctx) {
    for (const p of who(g, op, ctx)) {
      if (op.may && !(yield* g.confirm(p, 'Search your library?', ctx.src, 'search'))) continue;
      const picks = yield* search(g, op, ctx, p), owner = op.whose ? players(g, op.whose, ctx)[0] : p;
      if (op.to === 'top') { g.shuffle(owner); yield* g.moveAll(picks, 'library', { seen: op.reveal ? 3 : 1 << p }); store(op, ctx, picks); continue; }
      if (op.split) { // one onto the battlefield, the other into hand
        const first = picks.length > 1 ? yield* g.pick(p, picks, 1, 1, 'Which one goes onto the battlefield?', ctx.src) : picks;
        yield* g.moveAll(first, 'battlefield', { tapped: true, ctrl: p });
        yield* g.moveAll(picks.filter(x => !first.includes(x)), 'hand', { seen: 3 });
      } else store(op, ctx, yield* g.moveAll(picks, op.to ?? 'hand', { tapped: op.tapped, ctrl: op.to === 'battlefield' ? p : undefined, facedown: op.facedown, seen: op.reveal ? 3 : undefined }));
      g.shuffle(owner);
    }
  },
  *conjure(g, op, ctx) { // make a card out of nothing
    const n = amt(g, op.n, ctx), key = cardKey(op.name);
    for (const p of who(g, op, ctx)) {
      const made: number[] = [];
      for (let i = 0; i < Math.min(n, MOST_REPEATS); i++) { const id = g.add(key, p, op.to === 'battlefield' ? 'outside' : op.to ?? 'hand', { seen: op.to === 'library' ? 0 : 3 }); made.push(op.to === 'battlefield' ? (yield* g.move(id, 'battlefield', { ctrl: p, on: op.attachTo ? refs(g, op.attachTo, ctx)[0] : undefined }))! : id); }
      if (op.shuffle) g.shuffle(p);
      store(op, ctx, made);
      if (n) g.log(`${g.who(p)} conjures ${n > 1 ? `${n} copies of ` : ''}${op.name}`);
    }
  },

  // ---- moving things ----
  *move(g, op, ctx) {
    const ids = objects(g, op, ctx), ctrl = op.ctrl === 'owner' ? undefined : op.to === 'battlefield' || op.ctrl ? players(g, op.ctrl ?? 'you', ctx)[0] : undefined;
    const counters = op.counters && Object.fromEntries(Object.entries(op.counters).map(([k, v]) => [k, amt(g, v as Amt, ctx)]));
    const moved = yield* g.moveAll(ids, op.to as Zone, { ctrl, tapped: op.tapped, bottom: op.bottom, counters, mods: op.mods, facedown: op.facedown, mem: op.mem, attacking: op.attacking ? g.s.attackers.find(a => a.id === ctx.src)?.target ?? { p: 1 - ctx.ctrl } : undefined, on: op.attachTo ? refs(g, op.attachTo, ctx)[0] : undefined });
    store(op, ctx, moved);
    if (op.remember) (g.s.objs[g.follow(ctx.src)].mem[op.remember] ??= []).push(...moved);
    if (op.kw) for (const id of moved) g.effect({ src: ctx.src, ctrl: ctx.ctrl, until: op.until ?? 'game', objs: [id], mod: { kw: op.kw } });
    if (op.later) delay(g, { ...ctx, vars: { it: moved } }, op.later.at, op.later.do);
  },
  *destroy(g, op, ctx) { ctx.vars[op.as ?? 'destroyed'] = yield* g.destroy(objects(g, op, ctx)); },
  *exile(g, op, ctx) {
    const moved = yield* g.moveAll(objects(g, op, ctx), 'exile');
    store({ ...op, as: op.as ?? 'exiled' }, ctx, moved);
    const src = g.s.objs[ctx.src];
    if (op.link || op.until) (src.mem[typeof op.link === 'string' ? op.link : 'exiled'] ??= []).push(...moved);
    if (op.until === 'leaves') {
      if (src.zone !== 'battlefield') yield* g.moveAll(moved, 'battlefield');
      else g.effect({ src: ctx.src, ctrl: ctx.ctrl, until: 'game', once: true, vars: { it: moved }, trig: { k: 'trig', on: 'leaves', when: { self: true }, text: 'Return the exiled card', do: [{ op: 'move', on: 'it', to: op.returnTo ?? 'battlefield', ctrl: 'owner' }] } });
    }
  },
  *bounce(g, op, ctx) { ctx.vars.returned = yield* g.moveAll(objects(g, op, ctx), 'hand'); },
  *blink(g, op, ctx) { // exile, then return
    const ids = objects(g, op, ctx), out = yield* g.moveAll(ids, 'exile');
    if (op.at) { delay(g, { ...ctx, vars: { it: out } }, op.at, [{ op: 'move', on: 'it', to: 'battlefield', ctrl: 'owner' }], {}, 'Return the exiled card'); return; }
    store(op, ctx, yield* g.moveAll(out, 'battlefield'));
  },
  *comeBack(g, op, ctx) { // undying and persist
    const old = g.s.objs[ctx.src], now = ctx.ev?.now;
    if (old.counters[op.counter] > 0 || now === undefined || g.s.objs[now].zone !== 'graveyard') return;
    yield* g.move(now, 'battlefield', { counters: { [op.counter]: 1 } });
  },
  *sacrifice(g, op, ctx) {
    if (op.on) { for (const id of objects(g, op, ctx)) yield* g.sacrifice(g.s.objs[id].ctrl, [id]); return; }
    for (const p of who(g, op, ctx)) {
      const inner = { ...ctx, ctrl: p }, options = g.controls(p).filter(id => matches(g, g.s.objs[id], op.f ?? {}, inner));
      const n = op.any ? options.length : Math.min(options.length, op.all ? options.length : amt(g, op.n, ctx));
      const picks = op.all ? options : yield* g.pick(p, options, op.any || op.may ? 0 : n, n, 'Choose what to sacrifice', ctx.src, 'sacrifice');
      ctx.vars[op.as ?? 'sacrificed'] = yield* g.sacrifice(p, picks);
    }
  },

  // ---- damage ----
  *damage(g, op, ctx) {
    const from = op.src ? refs(g, op.src, ctx) : [ctx.src], n = amt(g, op.n, ctx), hits: { src: number; to: TargetId; n: number }[] = [];
    const to: TargetId[] = [];
    if (typeof op.to === 'string' && /^target\d+$/.test(op.to)) to.push(...(ctx.targets?.[Number(op.to.slice(6))] ?? []));
    else if (op.to) to.push(...[op.to].flat().flatMap((r: Ref) => refs(g, r, ctx)).map(o => ({ o })));
    if (op.who) to.push(...players(g, op.who, ctx).map(p => ({ p })));
    if (op.all) to.push(...find(g, op.all, ctx).map(o => ({ o })));
    for (const src of from) to.forEach((t, i) => { if (!('o' in t && g.s.objs[t.o].zone === 'gone')) hits.push({ src, to: t, n: op.divided ? ctx.divided?.[i] ?? 0 : n }); });
    const before = new Map(hits.flatMap(h => ('o' in h.to && g.is(h.to.o, 'Creature') ? [[h.to.o, g.lethal(h.to.o)] as const] : [])));
    ctx.vars.dealt = yield* g.damage(hits);
    ctx.vars.hit = hits.flatMap(h => ('o' in h.to ? [h.to.o] : []));
    ctx.vars.excess = hits.reduce((t, h) => t + ('o' in h.to && before.has(h.to.o) ? Math.max(0, h.n - before.get(h.to.o)!) : 0), 0);
  },
  *fight(g, op, ctx) {
    const [a] = refs(g, op.a, ctx), [b] = refs(g, op.b, ctx);
    if (a === undefined || b === undefined || g.s.objs[a].zone !== 'battlefield' || !['battlefield', 'stack'].includes(g.s.objs[b].zone)) return;
    yield* g.damage([{ src: a, to: { o: b }, n: Math.max(0, g.chars(a).power) }, { src: b, to: { o: a }, n: Math.max(0, g.chars(b).power) }]);
  },

  // ---- permanents ----
  *tap(g, op, ctx) { for (const id of objects(g, op, ctx)) g.tap(id); },
  *untap(g, op, ctx) { for (const id of objects(g, op, ctx)) g.untap(id); },
  *tapOrUntap(g, op, ctx) { for (const id of objects(g, op, ctx)) if ((yield* g.option(ctx.ctrl, ['Tap', 'Untap', 'Neither'], nameOf(g, id), ctx.src)) === 0) g.tap(id); else g.untap(id); },
  *counters(g, op, ctx) {
    const ids = objects(g, op, ctx), n = amt(g, op.n, ctx);
    for (const [i, id] of ids.entries()) yield* g.addCounters(id, op.kind, op.divided ? ctx.divided?.[i] ?? 0 : n);
  },
  *removeCounters(g, op, ctx) {
    for (const id of objects(g, op, ctx)) for (const k of op.kind === 'any' ? Object.keys(g.s.objs[id].counters) : [op.kind]) g.removeCounters(id, k, op.n === undefined ? Infinity : amt(g, op.n, ctx));
  },
  *moveCounters(g, op, ctx) { // all counters from one or more permanents onto another
    const [to] = refs(g, op.to, ctx);
    if (to === undefined) return;
    for (const id of objects(g, op, ctx)) if (id !== to) for (const [k, n] of Object.entries(g.s.objs[id].counters)) { g.removeCounters(id, k, n); yield* g.addCounters(to, k, n); }
  },
  *doubleCounters(g, op, ctx) { for (const id of objects(g, op, ctx)) for (const [k, n] of Object.entries(g.s.objs[id].counters)) if (!op.kind || op.kind === k) yield* g.addCounters(id, k, n); },
  /** Several doublings one after another. Each also gets any "twice that many counters" effect. */
  *doubleAll(g, op, ctx) {
    const more = g.rules('counterTimes').filter(r => r.ctrl === ctx.ctrl).reduce((x, r) => x * r.args.n, 1);
    for (const id of objects(g, op, ctx)) for (const [k, n] of Object.entries(g.s.objs[id].counters)) yield* g.addCounters(id, k, Math.min(MOST_COUNTERS, (n * ((1 + more) ** op.times - 1)) / more));
  },
  *proliferate(g, op, ctx) {
    const ids = g.s.battlefield.filter(id => Object.values(g.s.objs[id].counters).some(n => n > 0));
    for (const id of yield* g.pick(ctx.ctrl, ids, 0, ids.length, 'Proliferate: choose permanents', ctx.src, 'proliferate')) for (const k of Object.keys(g.s.objs[id].counters)) yield* g.addCounters(id, k, 1);
    for (const p of [0, 1]) { const me = g.s.players[p]; if (me.poison && (p !== ctx.ctrl) && (yield* g.confirm(ctx.ctrl, `Give ${g.who(p)} another poison counter?`, ctx.src))) me.poison++; }
  },
  *mod(g, op, ctx) { // change what something is for a while
    const ids = objects(g, op, ctx);
    const freeze = (v: any): any => (v && typeof v === 'object' ? amt(g, v, ctx) : v);
    const mod: Mod = { ...op.mod };
    if (op.mod.pt) mod.pt = [freeze(op.mod.pt[0]), freeze(op.mod.pt[1])];
    if (op.mod.setPT) mod.setPT = [freeze(op.mod.setPT[0]), freeze(op.mod.setPT[1])];
    if (op.each) { for (const id of ids) yield* HANDLERS.mod(g, { ...op, each: false, on: 'self_', all: undefined }, { ...ctx, vars: { ...ctx.vars, self_: [id] } }); return; }
    if (ids.length) g.effect({ src: ctx.src, ctrl: ctx.ctrl, until: op.until ?? 'eot', objs: ids, mod, x: ctx.x });
  },
  *rule(g, op, ctx) { g.effect({ src: ctx.src, ctrl: op.who ? players(g, op.who, ctx)[0] : ctx.ctrl, until: op.until ?? 'eot', rule: op.rule, objs: op.on ? objects(g, op, ctx) : undefined, affects: op.affects, args: op.args ?? {}, x: ctx.x }); },
  *control(g, op, ctx) { const p = players(g, op.who ?? 'you', ctx)[0]; for (const id of objects(g, op, ctx)) g.effect({ src: ctx.src, ctrl: p, until: op.until ?? 'game', objs: [id], mod: { controller: p } }); },
  *attach(g, op, ctx) { const [id] = refs(g, op.on ?? 'this', ctx), [to] = refs(g, op.to, ctx); if (id !== undefined && to !== undefined) g.attach(id, to); },
  *goad(g, op, ctx) { const ids = objects(g, op, ctx); if (ids.length) g.effect({ src: ctx.src, ctrl: ctx.ctrl, until: 'yourNext', rule: 'mustAttack', objs: ids }); },
  *transform(g, op, ctx) { for (const id of objects(g, op, ctx)) flip(g, id); },
  *phaseOut(g, op, ctx) { // treated as gone until its controller's next untap step
    for (const id of objects(g, op, ctx)) { const o = g.s.objs[id]; g.s.battlefield = g.s.battlefield.filter(x => x !== id); o.zone = 'outside'; g.touch(); g.effect({ src: id, ctrl: o.ctrl, until: 'game', once: true, trig: { k: 'trig', on: 'step:upkeep', when: { p: 'you' }, text: 'Phases in', do: [{ op: 'phaseIn', on: 'this' }] } }); }
  },
  *phaseIn(g, op, ctx) { for (const id of objects(g, op, ctx)) { const o = g.s.objs[id]; if (o.zone === 'outside') { o.zone = 'battlefield'; g.s.battlefield.push(id); g.touch(); } } },

  // ---- tokens ----
  *token(g, op, ctx) {
    const n = amt(g, op.n, ctx), made: number[] = [];
    for (const p of who(g, op, ctx)) { const { key, mods } = spec(g, op, ctx); made.push(...(yield* makeTokens(g, op, ctx, p, n, key, { mods }))); }
    store({ ...op, as: op.as ?? 'made' }, ctx, made);
  },
  *copyToken(g, op, ctx) { // a token that's a copy of something
    const made: number[] = [];
    for (const p of who(g, op, ctx)) for (const id of objects(g, op, ctx, 'of')) made.push(...(yield* makeTokens(g, op, ctx, p, amt(g, op.n, ctx), copyOf(g, id).orig, { copyOf: id, mods: op.mods })));
    store({ ...op, as: op.as ?? 'made' }, ctx, made);
  },
  *populate(g, op, ctx) {
    const options = g.controls(ctx.ctrl, { t: ['Creature'] }).filter(id => g.isToken(g.s.objs[id]));
    const [id] = yield* g.pick(ctx.ctrl, options, 1, 1, 'Populate: choose a creature token', ctx.src);
    (ctx.vars.made ??= []).push(...(id === undefined ? [] : yield* makeTokens(g, op, ctx, ctx.ctrl, 1, g.s.objs[id].orig, { copyOf: id })));
  },
  *amass(g, op, ctx) {
    let [army] = g.controls(ctx.ctrl, { t: ['Army'] });
    if (army === undefined) [army] = yield* g.createTokens(ctx.ctrl, g.invent({ name: 'Orc Army', type: 'Creature — Orc Army', colors: ['B'], power: '0', toughness: '0' }), 1, { counters: { '+1/+1': amt(g, op.n, ctx) } });
    else yield* g.addCounters(army, '+1/+1', amt(g, op.n, ctx));
  },
  *incubate(g, op, ctx) { for (const p of who(g, op, ctx)) yield* g.createTokens(p, 'token:Incubator', 1, { counters: { '+1/+1': amt(g, op.n, ctx) } }); },

  // ---- spells ----
  *counter(g, op, ctx) { ctx.vars.countered = false; for (const id of objects(g, op, ctx)) { ctx.vars.spellCtrl = [g.s.objs[id].ctrl]; ctx.vars.spellMv = g.chars(id).mv; if (yield* cast.counter(g, id, op.to)) { ctx.vars.countered = true; ctx.vars.counteredCard = [g.follow(id)]; } } },
  *counterAbility(g, op, ctx) { const ids = (ctx.targets ?? []).flat().flatMap(t => ('s' in t ? [t.s] : [])).concat(op.item ? [ctx.ev?.item] : []); g.s.stack = g.s.stack.filter(i => !ids.includes(i.id)); g.touch(); },
  *ward(g, op, ctx) { // counter the spell or ability unless its controller pays
    const item = g.s.stack.find(i => i.id === ctx.ev?.item);
    if (!item || (yield* mayPay(g, item.ctrl, op.cost, { ...ctx, ctrl: ctx.ctrl }, `Ward: pay ${describeCost(op.cost)} or your ${item.kind} is countered`, true))) return;
    if (item.obj !== undefined) yield* cast.counter(g, item.obj); else { g.s.stack.splice(g.s.stack.indexOf(item), 1); g.touch(); }
  },
  *copySpell(g, op, ctx) {
    const items = op.on === 'event' ? [ctx.ev?.item] : op.on === 'self' ? [ctx.item?.id] : objects(g, op, ctx).map(id => g.s.stack.find(i => i.obj === id)?.id);
    const p = players(g, op.who ?? 'you', ctx)[0];
    for (const it of items) if (it !== undefined) for (let i = 0, n = Math.min(amt(g, op.n, ctx), MOST_REPEATS); i < n; i++) yield* cast.copySpell(g, it, p, { retarget: op.retarget ?? true });
  },
  *castFree(g, op, ctx) { for (const id of objects(g, op, ctx)) if (!op.may || (yield* g.confirm(ctx.ctrl, `Cast ${nameOf(g, id)} without paying its mana cost?`, id, 'castFree'))) yield* playFree(g, ctx.ctrl, id, op.how); },
  *castCopy(g, op, ctx) { for (const id of objects(g, op, ctx)) if (!op.may || (yield* g.confirm(ctx.ctrl, `Cast a copy of ${nameOf(g, id)}?`, id, 'castFree'))) yield* cast.castCopy(g, ctx.ctrl, id, op.how); },
  *castEncoded(g, _op, ctx) { for (const id of g.s.objs[ctx.src].mem.encoded ?? []) if (g.s.objs[id]?.zone === 'exile' && (yield* g.confirm(ctx.ctrl, `Cast a copy of ${nameOf(g, id)}?`, id, 'castFree'))) yield* cast.castCopy(g, ctx.ctrl, id); },
  *mayPlay(g, op, ctx) { for (const p of who(g, op, ctx)) impulse(g, ctx, p, objects(g, op, ctx), op.until ?? 'eot', op.how, op.lands ?? true); },
  *exileTop(g, op, ctx) { // exile from the top; you may play it for a while
    for (const q of who(g, { ...op, who: op.whose }, ctx)) {
      const ids = yield* g.moveAll(g.s.zones.library[q].slice(0, amt(g, op.n, ctx)), 'exile');
      store({ ...op, as: op.as ?? 'exiled' }, ctx, ids);
      if (ids.length) g.log(`${g.who(q)} exiles ${ids.map(id => nameOf(g, id)).join(', ')}`);
      impulse(g, ctx, ctx.ctrl, ids, op.until ?? 'eot', op.how, op.lands ?? true);
    }
  },
  *madness(g, op, ctx) {
    const o = g.s.objs[ctx.src];
    if (o.zone !== 'exile') return;
    if (g.is(o.id, 'Land')) { if (cast.sorcerySpeed(g, ctx.ctrl) && g.s.players[ctx.ctrl].landsPlayed < 1 && (yield* g.confirm(ctx.ctrl, `Play ${nameOf(g, o.id)}?`, o.id))) { yield* cast.playLand(g, ctx.ctrl, o.id); return; } }
    else if ((yield* g.confirm(ctx.ctrl, `Cast ${nameOf(g, o.id)} for its madness cost?`, o.id, 'castFree')) && (yield* cast.castFree(g, ctx.ctrl, o.id, { name: 'Madness', free: false, cost: op.cost }))) return;
    yield* g.move(ctx.src, 'graveyard');
  },
  *discover(g, op, ctx) {
    for (const p of who(g, op, ctx)) {
      const n = amt(g, op.n, ctx), out: number[] = [];
      let hit: number | undefined;
      while (hit === undefined && g.s.zones.library[p].length) {
        const id = (yield* g.move(g.s.zones.library[p][0], 'exile'))!;
        if (!g.is(id, 'Land') && g.chars(id).mv <= n) hit = id; else out.push(id);
      }
      if (hit !== undefined && !((yield* g.confirm(p, `Cast ${nameOf(g, hit)} without paying its mana cost?`, hit, 'castFree')) && (yield* cast.castFree(g, p, hit)))) yield* g.move(hit, 'hand', { seen: 3 });
      ctx.vars.found = hit === undefined ? [] : [hit];
      if (op.restTo === 'graveyard' && hit !== undefined) yield* g.moveAll(out, 'graveyard');
      else if (op.restTo) { yield* g.moveAll(out, 'library'); g.shuffle(p); } else yield* g.moveAll(g.mix(out), 'library', { bottom: true });
    }
  },

  // ---- mana ----
  *mana(g, op, ctx) {
    const options = cast.manaOptions(g, { k: 'act', do: [op] }, ctx).filter(o => o.length);
    if (!options.length) return;
    for (const p of who(g, op, ctx)) {
      let pick = ctx.vars.option && options.find(o => o.join() === ctx.vars.option.join());
      if (op.combo && !pick) { // any combination of these colours
        pick = [];
        for (let i = 0; i < amt(g, op.n, ctx); i++) pick.push(op.combo[yield* g.option(p, [...op.combo].map(c => `{${c}}`), `Mana ${i + 1}`, ctx.src)]);
      }
      pick ??= options.length === 1 ? options[0] : options[yield* g.option(p, options.map(o => o.map(c => `{${c}}`).join('')), 'Add which mana?', ctx.src)];
      for (const c of pick) g.s.players[p].pool.push({ c, src: ctx.src, ...(op.only && { only: op.only }), ...(op.then && { then: op.then }), ...(op.keep && { keep: true }), ...(op.tag && { tag: op.tag }) });
    }
  },

  // ---- players ----
  *playerCounters(g, op, ctx) { const n = amt(g, op.n, ctx); for (const p of who(g, op, ctx)) { const c = g.s.players[p].counters; if (op.kind === 'poison') g.s.players[p].poison += n; else c[op.kind] = (c[op.kind] ?? 0) + n; if (n > 0) g.emit({ e: 'playerCounters', p, kind: op.kind, n }); } },
  *tax(g, op, ctx) { const n = amt(g, op.n, ctx); for (const p of who(g, op, ctx, 'opp')) g.s.players[p].tax += n; },
  *tire(g, op, ctx) { yield* HANDLERS.conjure(g, { op: 'conjure', name: 'Confusion', n: op.n, who: op.who, to: 'library' }, ctx); },
  *emblem(g, op, ctx) { for (const p of who(g, op, ctx)) { const key = g.invent({ name: op.name ?? 'Emblem', type: '', text: op.text }, op.abilities.map((a: Ab) => ({ ...a, zone: 'command' }))); g.add(key, p, 'command', { mem: { emblem: true }, seen: 3 }); g.log(`${g.who(p)} gets an emblem: ${op.text}`); } },
  *monarch(g, op, ctx) { g.s.monarch = who(g, op, ctx)[0]; g.touch(); },
  *day(g, op) { g.setDay(op.to); },
  *win(g, op, ctx) { if (g.rules('cantLose').some(r => r.ctrl !== who(g, op, ctx)[0])) return; g.s.winner = who(g, op, ctx)[0]; g.log(`${g.who(g.s.winner)} wins the game`); },
  *loseGame(g, op, ctx) { for (const p of who(g, op, ctx)) g.s.players[p].game.loses = op.why ?? 'an effect'; },
  *extraTurn(g, op, ctx) { g.s.extraTurns.unshift(who(g, op, ctx)[0]); },
  *extraPhase(g, op) { const at = g.s.steps.findIndex(x => (op.now ? ['untap', 'main1', 'combat', 'main2', 'end'] : ['main2', 'end']).includes(x)); g.s.steps.splice(at < 0 ? 0 : at, 0, ...op.steps); },
  *flag(g, op, ctx) { for (const p of who(g, op, ctx)) (op.turn ? g.s.players[p].turn : g.s.players[p].game)[op.name] = op.value ?? true; g.touch(); },

  // ---- keyword actions ----
  *berserk(g, op, ctx) {
    for (const id of objects(g, op, ctx)) {
      if (g.s.objs[id].zone !== 'battlefield' || !(yield* g.confirm(ctx.ctrl, `Berserk: double ${nameOf(g, id)}'s power? It is sacrificed at end of turn.`, id, 'berserk'))) continue;
      g.effect({ src: ctx.src, ctrl: ctx.ctrl, until: 'eot', objs: [id], mod: { pt: [g.chars(id).power, 0] } });
      delay(g, { ...ctx, vars: { it: [id] } }, 'end', [{ op: 'sacrifice', on: 'it' }], {}, 'Berserk: sacrifice it');
    }
  },
  *explore(g, op, ctx) {
    for (const id of objects(g, op, ctx)) {
      const p = g.s.objs[id].ctrl, [top] = g.s.zones.library[p];
      if (top === undefined) { yield* g.addCounters(id, '+1/+1', 1); continue; }
      g.s.objs[top].seen = 3; g.log(`${nameOf(g, id)} explores: ${nameOf(g, top)}`);
      if (g.is(top, 'Land')) { yield* g.move(top, 'hand'); continue; }
      yield* g.addCounters(id, '+1/+1', 1);
      if (yield* g.confirm(p, `Put ${nameOf(g, top)} into your graveyard?`, top, 'toGraveyard')) yield* g.move(top, 'graveyard');
    }
  },
  *connive(g, op, ctx) { for (const id of objects(g, op, ctx)) { const p = g.s.objs[id].ctrl; yield* g.draw(p); const inner: Ctx = { ...ctx, ctrl: p, vars: {} }; yield* HANDLERS.discard(g, { op: 'discard', n: 1 }, inner); if (inner.vars.discarded?.some((c: number) => !g.is(c, 'Land'))) yield* g.addCounters(id, '+1/+1', 1); } },
  *learn(g, op, ctx) {
    for (const p of who(g, op, ctx)) for (let i = 0; i < amt(g, op.n, ctx); i++) {
      const lessons = g.s.outside[p].filter(id => { const c = g.chars(id); return c.subs.includes('Lesson') || (op.also && c.types.includes(op.also)) || (g.rules('spellsAreLessons').some(r => r.ctrl === p) && (c.types.includes('Instant') || c.types.includes('Sorcery'))); });
      const ways = [...(lessons.length ? ['Get a Lesson'] : []), ...(g.s.zones.hand[p].length ? ['Discard a card, then draw a card'] : []), 'Neither'];
      const way = ways[yield* g.option(p, ways, 'Learn', ctx.src)];
      if (way === 'Get a Lesson') yield* g.moveAll(yield* g.pick(p, lessons, 1, 1, 'Choose a Lesson', ctx.src), 'hand', { seen: 3 });
      else if (way.startsWith('Discard')) { const inner: Ctx = { ...ctx, ctrl: p, vars: {} }; yield* HANDLERS.discard(g, { op: 'discard', n: 1 }, inner); ctx.vars.discarded = inner.vars.discarded; yield* g.draw(p); }
    }
  },
  *petrify(g, op, ctx) { // exile it; its controller gets a copy that's just an artifact
    for (const id of objects(g, op, ctx)) {
      const o = g.s.objs[id], p = op.you ? ctx.ctrl : o.zone === 'battlefield' || o.zone === 'gone' ? o.ctrl : o.owner;
      const live = o.zone === 'gone' ? g.follow(id) : id, key = copyOf(g, id).orig;
      const moved = yield* g.move(live, 'exile');
      if (moved === undefined && !o.token) continue;
      yield* g.createTokens(p, key, 1, { copyOf: id, mods: [petrified] });
    }
  },
  *upload(g, op, ctx) { const n = amt(g, op.n, ctx); for (let i = 0; i < amt(g, op.times, ctx); i++) yield* g.createTokens(ctx.ctrl, 'token:Memory', 1, { mem: { x: n } }); },
  *experiment(g, op, ctx) { yield* lookup(effectFns, 'experiment')(g, ctx, { n: amt(g, op.n, ctx) }); },
  *venture(g, op, ctx) { for (let i = 0; i < amt(g, op.n, ctx); i++) yield* lookup(effectFns, 'venture')(g, ctx, { dungeon: op.dungeon }); },
  *initiative(g, op, ctx) { const p = who(g, op, ctx)[0]; g.s.initiative = p; g.touch(); yield* lookup(effectFns, 'venture')(g, { ...ctx, ctrl: p }, { dungeon: 'undercity' }); },
  *airbend(g, op, ctx) { for (const id of yield* g.moveAll(objects(g, op, ctx), 'exile')) g.effect({ src: id, ctrl: g.s.objs[id].owner, until: 'game', rule: 'mayCast', objs: [id], args: { how: { name: 'Airbend', cost: { mana: '{2}' } } } }); },
  *earthbend(g, op, ctx) {
    const [id] = objects(g, op, ctx);
    if (id === undefined) return;
    g.effect({ src: ctx.src, ctrl: ctx.ctrl, until: 'whileObj', objs: [id], mod: { addTypes: ['Creature'], setPT: [0, 0], kw: { haste: 1 } } });
    yield* g.addCounters(id, '+1/+1', amt(g, op.n, ctx));
    delay(g, { ...ctx, vars: { it: [id] } }, { k: 'trig', on: 'leaves', when: { fn: 'earthbentLeft' } }, [{ op: 'move', on: 'event.now', to: 'battlefield', tapped: true, ctrl: 'owner' }], {}, 'Return the earthbent land');
  },
  *cloak(g, op, ctx) { const p = players(g, op.who ?? 'you', ctx)[0]; for (const id of objects(g, op, ctx)) yield* g.move(id, 'battlefield', { ctrl: p, facedown: op.manifest ? 'manifest' : 'cloak' }); },
  *manifestDread(g, op, ctx) {
    for (const p of who(g, op, ctx)) {
      const two = g.s.zones.library[p].slice(0, 2);
      const keep = yield* g.pick(p, two, 1, 1, 'Manifest dread: put one onto the battlefield face down', ctx.src);
      const made = yield* g.moveAll(keep, 'battlefield', { facedown: 'manifest', ctrl: p });
      yield* g.moveAll(two.filter(id => !keep.includes(id)), 'graveyard');
      store(op, ctx, made);
    }
  },
  *ask(g, op, ctx) { yield* lookup(effectFns, 'askModel')(g, ctx, op); },
};

/** Look at the top cards and put any of them on the bottom (scry) or into the graveyard (surveil). */
function* look(g: Game, p: number, n: number, away: 'library' | 'graveyard', src: number): Gen {
  const ids = g.s.zones.library[p].slice(0, n);
  if (!ids.length) return;
  for (const id of ids) g.s.objs[id].seen = (g.s.objs[id].seen ?? 0) | (1 << p);
  const out: number[] = yield { type: 'choose', player: p, prompt: away === 'library' ? `Scry ${n}: choose cards to put on the bottom` : `Surveil ${n}: choose cards to put into your graveyard`, options: ids, min: 0, max: ids.length, src, why: away === 'library' ? 'scry' : 'surveil' };
  yield* g.moveAll(out, away, { bottom: true });
  const keep = ids.filter(id => !out.includes(id) && g.s.objs[id].zone === 'library');
  if (keep.length > 1) {
    const order: number[] = (yield { type: 'order', player: p, prompt: 'Order the rest (first is on top)', options: keep, src, cards: true }) ?? keep;
    const lib = g.s.zones.library[p];
    if (order.length === keep.length) lib.splice(0, keep.length, ...order);
  }
}

/** Play or cast a card without paying. Lands are put onto the battlefield if one may still be played. */
function* playFree(g: Game, p: number, id: number, how: any): Gen {
  if (!g.chars(id).types.includes('Land')) { yield* cast.castFree(g, p, id, how); return; }
  if (g.s.active === p && g.s.players[p].landsPlayed < 1) yield* cast.playLand(g, p, id);
}

export function flip(g: Game, id: number) {
  const o = g.s.objs[id], d = g.def(o.defs[0]);
  if (!d.back || o.zone !== 'battlefield') return;
  o.defs = [d.back]; o.mem.frontCost ??= d.cost; o.ts = g.s.clock++;
  g.touch();
  g.log(`${d.name} transforms`);
  g.emit({ e: 'transformed', obj: id, p: o.ctrl });
}

export const cardKey = (name: string) => (defs.has(`card:${name}`) ? `card:${name}` : defs.has(`token:${name}`) ? `token:${name}` : `extra:${name}`);
export { HANDLERS, delay, impulse, makeTokens, copyOf, look, combatPower, objects };
export type { Filter };
