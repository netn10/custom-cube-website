// Questions about the game: does this object match, how much is X, is this true?
import type { Amt, Chars, Cmp, Condition, Ctx, Filter, Obj, Ref, TargetId } from './types.ts';
import type { Game } from './game.ts';
import { amountFns, filterFns, TYPES, PERMANENT_TYPES } from './lib.ts';

export function compare(a: number, op: Cmp, b: number): boolean {
  switch (op) {
    case '<=': return a <= b;
    case '>=': return a >= b;
    case '<': return a < b;
    case '>': return a > b;
    case '=': return a === b;
    case 'odd': return a % 2 === 1;
    case 'even': return a % 2 === 0;
  }
}

const CARD_TYPES = new Set(TYPES);
const SUPERTYPES = new Set(['Legendary', 'Basic', 'Snow', 'Mono', 'Celestial']);
const NON_CREATURE_SUBS = new Set(['Aura', 'Equipment', 'Vehicle', 'Saga', 'Room', 'Class', 'Role', 'Clue', 'Food',
  'Treasure', 'Blood', 'Map', 'Junk', 'Spike', 'Scroll', 'Extension', 'Plains', 'Island', 'Swamp', 'Mountain',
  'Forest', 'Cave', 'Lesson', 'Siege', 'Incubator', 'Powerstone', 'Software', 'Beyblade', 'Adventure', 'Dungeon']);

/** Card data mixes straight and curly quotes. */
const plain = (s: string) => s.replace(/[‘’]/g, "'");

/** Does it have this type, subtype or supertype? "Permanent", "Historic" and "Spell" work too. */
export function hasType(ch: Chars, t: string): boolean {
  if (CARD_TYPES.has(t)) return ch.types.includes(t);
  if (SUPERTYPES.has(t)) return ch.supers.includes(t);
  if (t === 'Permanent') return ch.types.some(x => PERMANENT_TYPES.includes(x));
  if (t === 'Historic') return ch.supers.includes('Legendary') || ch.types.includes('Artifact') || ch.subs.includes('Saga');
  return ch.subs.includes(t) || (ch.everyCreatureType && !NON_CREATURE_SUBS.has(t));
}

export function matches(g: Game, o: Obj, f: Filter, ctx: Ctx, ch: Chars = g.chars(o.id)): boolean {
  if (f.ctrl && (f.ctrl === 'you') !== (o.ctrl === ctx.ctrl)) return false;
  if (f.owner && (f.owner === 'you') !== (o.owner === ctx.ctrl)) return false;
  if (f.other && o.id === ctx.src) return false;
  if (f.token !== undefined && f.token !== g.isToken(o)) return false;
  if (f.t && !f.t.some(t => hasType(ch, t))) return false;
  if (f.all && !f.all.every(t => hasType(ch, t))) return false;
  if (f.not && f.not.some(t => hasType(ch, t))) return false;
  if (f.kw && !ch.kw[f.kw]) return false;
  if (f.nokw && ch.kw[f.nokw]) return false;
  if (f.c && ![...f.c].some(c => ch.colors.includes(c))) return false;
  if (f.noc && [...f.noc].some(c => ch.colors.includes(c))) return false;
  if (f.ncolors && !compare(ch.colors.length, ...f.ncolors)) return false;
  if (f.custom !== undefined && f.custom !== ch.custom) return false;
  if (f.flavor !== undefined && f.flavor !== ch.flavor) return false;
  if (f.tapped !== undefined && f.tapped !== !!o.tapped) return false;
  if (f.attacking !== undefined && f.attacking !== g.s.attackers.some(a => a.id === o.id)) return false;
  if (f.blocking !== undefined && f.blocking !== g.s.attackers.some(a => a.blockers.includes(o.id))) return false;
  if (f.counter && !(f.counter === 'any' ? Object.values(o.counters).some(n => n > 0) : o.counters[f.counter] > 0)) return false;
  if (f.name && !ch.names.some(n => plain(n) === plain(f.name!))) return false;
  if (f.text && !ch.text.toLowerCase().includes(f.text.toLowerCase())) return false;
  if (f.attachedTo && !refs(g, f.attachedTo, ctx).includes(o.on ?? -1)) return false;
  if (f.ref && !refs(g, f.ref, ctx).includes(o.id)) return false;
  if (f.mv && !compare(ch.mv, f.mv[0], amt(g, f.mv[1], ctx))) return false;
  if (f.pow && !compare(ch.power, f.pow[0], amt(g, f.pow[1], ctx))) return false;
  if (f.tou && !compare(ch.toughness, f.tou[0], amt(g, f.tou[1], ctx))) return false;
  if (f.any && !f.any.some(x => matches(g, o, x, ctx, ch))) return false;
  if (f.fn && !lookup(filterFns, f.fn)(g, o, ctx, ch)) return false;
  return true;
}

export function lookup<T>(table: Map<string, T>, name: string): T {
  const fn = table.get(name);
  if (!fn) throw new Error(`No scripted function called "${name}"`);
  return fn;
}

/** Every object in the filter's zone that matches it. */
export function find(g: Game, f: Filter, ctx: Ctx): number[] {
  return g.inZone(f.zone ?? 'battlefield').filter(id => matches(g, g.s.objs[id], f, ctx));
}

/** The objects a reference points at. Objects that left are still returned, with their last known look. */
export function refs(g: Game, ref: Ref, ctx: Ctx): number[] {
  if (ref === 'this') return [ctx.src];
  if (ref === 'event') return ctx.ev?.obj !== undefined ? [ctx.ev.obj] : [];
  if (ref === 'attached') {
    const on = g.s.objs[ctx.src]?.on;
    return on === undefined ? [] : [on];
  }
  if (ref === 'attachments') return g.s.battlefield.filter(id => g.s.objs[id].on === ctx.src);
  if (ref.startsWith('event.')) return list(ctx.ev?.[ref.slice(6)]);
  if (ref.startsWith('mem.')) return list(g.s.objs[ctx.src]?.mem[ref.slice(4)]);
  const target = /^target(\d+)$/.exec(ref);
  if (target) return ((ctx.targets?.length ? ctx.targets : ctx.vars.targets)?.[Number(target[1])] ?? []).flatMap((t: TargetId) => ('o' in t ? [t.o] : []));
  return list(ctx.vars[ref]);
}
const list = (v: any): number[] => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);

/** The players a reference points at. */
export function players(g: Game, ref: Ref, ctx: Ctx): number[] {
  const you = ctx.ctrl, opp = 1 - you;
  switch (ref) {
    case 'you': return [you];
    case 'opp': return [opp];
    case 'each': return [g.s.active, 1 - g.s.active];
    case 'active': return [g.s.active];
    case 'event.p': return ctx.ev?.p === undefined ? [] : [ctx.ev.p];
  }
  const target = /^targetP(\d+)$/.exec(ref);
  if (target) return (ctx.targets?.[Number(target[1])] ?? []).flatMap(t => ('p' in t ? [t.p] : []));
  const of = /^(ctrl|owner):(.+)$/.exec(ref);
  if (of) return [...new Set(refs(g, of[2], ctx).map(id => (of[1] === 'ctrl' ? g.s.objs[id].ctrl : g.s.objs[id].owner)))];
  const any = /^any(\d+)$/.exec(ref); // the target if it's a player, or else its controller
  if (any) return (ctx.targets?.[Number(any[1])] ?? []).flatMap(t => ('p' in t ? [t.p] : 'o' in t ? [g.s.objs[t.o].ctrl] : []));
  if (ref in ctx.vars) return list(ctx.vars[ref]);
  throw new Error(`Unknown player reference "${ref}"`);
}

export function amt(g: Game, a: Amt | undefined, ctx: Ctx): number {
  if (a === undefined) return 1;
  if (typeof a === 'number') return a;
  let n: number;
  if ('count' in a) n = find(g, a.count, ctx).length;
  else if ('fn' in a) n = lookup(amountFns, a.fn)(g, ctx);
  else n = value(g, a.v, a.of, ctx);
  n = n * (a.mul ?? 1);
  if ('half' in a && a.half) n = a.half === 'up' ? Math.ceil(n / 2) : Math.floor(n / 2);
  return n + (a.add ?? 0);
}

function value(g: Game, v: string, of: Ref | undefined, ctx: Ctx): number {
  const sum = (fn: (o: Obj, ch: Chars) => number) =>
    refs(g, of ?? 'this', ctx).reduce((t, id) => t + fn(g.s.objs[id], g.chars(id)), 0);
  const me = g.s.players[ctx.ctrl], other = g.s.players[1 - ctx.ctrl];
  const [name, arg] = v.split(':');
  switch (name) {
    case 'x': return ctx.x ?? g.s.objs[ctx.src]?.mem.x ?? 0;
    case 'y': return ctx.y ?? g.s.objs[ctx.src]?.mem.y ?? 0;
    case 'power': return Math.max(0, sum((_, c) => c.power));
    case 'rawPower': return sum((_, c) => c.power);
    case 'toughness': return Math.max(0, sum((_, c) => c.toughness));
    case 'mv': return sum((_, c) => c.mv);
    case 'counters': return sum(o => (arg === 'any' ? Object.values(o.counters).reduce((x, y) => x + y, 0) : o.counters[arg] ?? 0));
    case 'n': return ctx.ev?.n ?? 0;
    case 'var': return Number(Array.isArray(ctx.vars[arg]) ? ctx.vars[arg].length : ctx.vars[arg] ?? 0);
    case 'mem': { const m = g.s.objs[ctx.src]?.mem[arg]; return Array.isArray(m) ? m.length : Number(m ?? 0); }
    case 'life': return me.life;
    case 'oppLife': return other.life;
    case 'hand': return g.s.zones.hand[ctx.ctrl].length;
    case 'oppHand': return g.s.zones.hand[1 - ctx.ctrl].length;
    case 'library': return g.s.zones.library[ctx.ctrl].length;
    case 'graveyard': return g.s.zones.graveyard[ctx.ctrl].length;
    case 'turn': return Number(me.turn[arg] ?? 0);            // counted this turn for you
    case 'oppTurn': return Number(other.turn[arg] ?? 0);
    case 'allTurn': return Number(me.turn[arg] ?? 0) + Number(other.turn[arg] ?? 0);
    case 'player': return me.counters[arg] ?? 0;
    case 'speed': return me.game.speed ?? 0;
    case 'devotion': return devotion(g, ctx.ctrl, arg);
    case 'tokenNames': return tokenNames(g, ctx.ctrl);
    case 'cardTypes': return cardTypes(g, arg === 'all' ? [0, 1] : [ctx.ctrl]);
    case 'colors': return new Set(g.s.battlefield.filter(id => g.s.objs[id].ctrl === ctx.ctrl).flatMap(id => [...g.chars(id).colors])).size;
    case 'domain': return ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'].filter(t =>
      g.s.battlefield.some(id => g.s.objs[id].ctrl === ctx.ctrl && g.chars(id).types.includes('Land') && hasType(g.chars(id), t))).length;
  }
  throw new Error(`Unknown value "${v}"`);
}

export const tokenNames = (g: Game, p: number) =>
  new Set(g.s.battlefield.filter(id => g.s.objs[id].ctrl === p && g.isToken(g.s.objs[id])).map(id => g.chars(id).name)).size;

export const cardTypes = (g: Game, who: number[]) =>
  new Set(who.flatMap(p => g.s.zones.graveyard[p].flatMap(id => g.chars(id).types))).size;

export function devotion(g: Game, p: number, colors: string): number {
  let n = 0;
  for (const id of g.s.battlefield) {
    if (g.s.objs[id].ctrl !== p) continue;
    for (const m of g.chars(id).cost.matchAll(/\{([^}]*)\}/g)) if ([...colors].some(c => m[1].includes(c))) n++;
  }
  return n;
}

/** Is every part of this condition true? */
export function holds(g: Game, c: Condition | undefined, ctx: Ctx): boolean {
  if (!c) return true;
  const ev = ctx.ev, me = ctx.ctrl;
  for (const [kind, arg] of Object.entries(c)) {
    let ok: boolean;
    switch (kind) {
      // about the event
      case 'self': ok = (ev?.obj === ctx.src) === arg; break;
      case 'obj': ok = ev?.obj !== undefined && matches(g, g.s.objs[ev.obj], arg, ctx); break;
      case 'attached': ok = ev?.obj !== undefined && ev.obj === g.s.objs[ctx.src]?.on; break;
      case 'p': ok = ev?.p !== undefined && (ev.p === me) === (arg === 'you'); break;
      case 'n': ok = compare(ev?.n ?? 0, arg[0], amt(g, arg[1], ctx)); break;
      case 'is': ok = Object.entries(arg).every(([k, v]) => ev?.[k] === v); break;
      // about the game
      case 'yourTurn': ok = (g.s.active === me) === arg; break;
      case 'step': ok = [arg].flat().includes(g.s.step); break;
      case 'have': ok = compare(find(g, arg[0], ctx).length, arg[1], amt(g, arg[2], ctx)); break;
      case 'amt': ok = compare(amt(g, arg[0], ctx), arg[1], amt(g, arg[2], ctx)); break;
      case 'this': ok = !!g.s.objs[ctx.src] && matches(g, g.s.objs[ctx.src], arg, ctx); break;
      case 'not': ok = !holds(g, arg, ctx); break;
      case 'all': ok = arg.every((x: Condition) => holds(g, x, ctx)); break;
      case 'or': ok = arg.some((x: Condition) => holds(g, x, ctx)); break;
      case 'var': ok = !!ctx.vars[arg] && !(Array.isArray(ctx.vars[arg]) && ctx.vars[arg].length === 0); break;
      case 'companion': ok = !!g.s.players[me].game.companions?.some((id: number) => g.s.objs[id]?.mem.companion === arg) || !!g.s.players[me].game.companionNames?.includes(arg); break;
      case 'mem': ok = !!g.s.objs[ctx.src]?.mem[arg]; break;
      case 'fn': ok = !!lookup(amountFns, arg)(g, ctx); break;
      default: throw new Error(`Unknown condition "${kind}"`);
    }
    if (!ok) return false;
  }
  return true;
}

export const sameTarget = (a: TargetId, b: TargetId) => JSON.stringify(a) === JSON.stringify(b);
