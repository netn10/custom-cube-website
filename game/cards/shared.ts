// Pieces that many hand-written cards share.
import type { Ab, Ctx, Def, Filter, Gen, Op, TargetSpec } from '../engine/types.ts';
import type { Game } from '../engine/game.ts';
import { amt, matches, refs } from '../engine/query.ts';
import { delay, HANDLERS, run } from '../engine/effects.ts';
import { castFree, unlock } from '../engine/cast.ts';
import { instructions, line } from '../engine/compile.ts';
import { modFns, type RawCard } from '../engine/lib.ts';
import { printed } from '../engine/layers.ts';
import { fx, num, test } from './functions.ts';
import { act, rule, trig } from './script.ts';

/** Instructions and abilities in plain card wording. Fails while loading if the compiler can't read them. */
export const say = (text: string): Op[] => instructions(text, '').do;
export const read = (text: string): Ab => line(text, '')[0];

/** Text that only matters while drafting, or with more than two players. It does nothing in a game. */
export const draftOnly = (): Ab => rule('draftOnly');
export const companion = (check: string, ops?: Op[]): Ab => rule('companion', { check, ...(ops && { do: ops }) });
/** The printed cards of the deck this player started with. */
export const deckOf = (g: Game, c: Ctx): Def[] => [...g.s.zones.library[c.ctrl], ...g.s.zones.hand[c.ctrl]].map(id => g.def(g.s.objs[id].orig));
export const unearth = (mana: string): Ab => act({ mana }, [{ op: 'move', on: 'this', to: 'battlefield', kw: { haste: 1 }, mem: { exileIfLeaves: true }, later: { at: 'end', do: [{ op: 'exile', on: 'it' }] } }], { zone: 'graveyard', sorcery: true, text: `Unearth ${mana}` });
/** "You may copy this spell. If you do, an opponent copies it too." */
export const demonstrate = (f: Filter, more: any = {}): Ab => trig('cast', { p: 'you', obj: f, ...more }, [{ op: 'may', prompt: 'Demonstrate: copy this spell? Your opponent copies it too.', do: [{ op: 'copySpell', on: 'event', n: 1 }, { op: 'copySpell', on: 'event', who: 'opp', n: 1 }] }], { text: 'Demonstrate' });
export const loot: Op[] = [{ op: 'draw', n: 1 }, { op: 'discard', n: 1 }];
export const token = (n: any, name: string, type: string, colors: string, power: any, toughness: any, abilities: Ab[] = [], more: any = {}): Op => ({ op: 'token', n, token: { name, type, colors: [...colors], power: typeof power === 'number' ? String(power) : power, toughness: typeof toughness === 'number' ? String(toughness) : toughness, abilities }, ...more });
export const keyword = (kw: string, more: Partial<Ab> = {}): Ab => ({ k: 'kw', kw, ...more });
export const CREATURE: TargetSpec = { f: { all: ['Creature'] } };
export const upTo = (n: any, f: Filter, more: Partial<TargetSpec> = {}): TargetSpec => ({ f, min: 0, max: n, ...more });
export const EOT = { until: 'eot' };

test('inExile', (_g, o) => o.zone === 'exile');
test('onStack', (_g, o) => o.zone === 'stack');
test('diedThisTurn', (g, o) => o.mem.came === g.s.turn && o.mem.cameFrom === 'battlefield');
test('cameThisTurn', (g, o) => o.mem.came === g.s.turn);
test('hasActivated', (g, o) => g.def(o.orig).abilities.some((a: Ab) => a.k === 'act'));
num('hitPlayerNow', (g, c) => g.s.objs[c.src]?.mem.hitPlayer === g.s.turn);
num('myMvs', (g, c) => new Set(g.controls(c.ctrl, { all: ['Creature'] }).map(id => g.chars(id).mv)).size);
num('attachedVehicle', (g, c) => { const on = g.s.objs[c.src]?.on; return on !== undefined && g.is(on, 'Vehicle'); });
for (const kind of ['permanents', 'enchantments']) num(`mv of ${kind}`, (g, c) => g.controls(c.ctrl, kind === 'permanents' ? {} : { all: ['Enchantment'] }).reduce((t, id) => t + g.chars(id).mv, 0));

const activated = (g: Game, id: number): Ab[] => g.def(g.s.objs[id].orig).abilities.filter(a => a.k === 'act' && !a.zone && !a.loyalty);
/** Has the activated abilities of the creature cards exiled with the source. */
modFns.set('exiledAbilities', (g: Game, _o, ch, ctx) => { ch.abilities = [...ch.abilities, ...((g.s.objs[ctx.src]?.mem.exiled ?? []) as number[]).filter(id => g.s.objs[id]?.zone === 'exile' && g.def(g.s.objs[id].orig).types.includes('Creature')).flatMap(id => activated(g, id))]; });
modFns.set('topAbilities', (g, _o, ch, ctx) => { const [top] = g.s.zones.library[ctx.ctrl]; if (top !== undefined && g.def(g.s.objs[top].orig).types.includes('Creature')) ch.abilities = [...ch.abilities, ...activated(g, top)]; });
/** Mutate: only the top creature's characteristics, with everyone's abilities. */
modFns.set('onlyTop', (g, o, ch) => { const { abilities: _, text: __, names: ___, ...top } = printed(g, { ...o, defs: [o.defs[0]], mods: [] }); void _; void __; void ___; Object.assign(ch, top); });

/** Enter as a copy of something. */
fx('becomeCopy', function* (g, ctx, { f, mods = [], tokenMods = [], may = true }) {
  const o = g.s.objs[ctx.src], options = g.inZone(f.zone ?? 'battlefield').filter(id => id !== o.id && matches(g, g.s.objs[id], f, ctx));
  const [id] = yield* g.pick(ctx.ctrl, options, may ? 0 : 1, 1, 'Enter as a copy of what?', ctx.src, 'copy');
  if (id === undefined) return;
  const from = g.s.objs[id];
  o.defs = [...from.defs]; o.mods = [...(from.mods ?? []), ...mods, ...(o.token ? tokenMods : [])];
  g.touch();
});
/** Gain control of everything attached to something and attach it elsewhere. */
fx('takeAttached', function* (g, ctx, { from, all, to }) {
  const hosts = all ? g.s.battlefield.filter(id => matches(g, g.s.objs[id], all, ctx)) : refs(g, from, ctx), [host] = refs(g, to, ctx);
  if (host === undefined) return;
  const ids = g.s.battlefield.filter(id => g.s.objs[id].on !== undefined && hosts.includes(g.s.objs[id].on!) && g.s.objs[id].on !== host);
  if (!ids.length) return;
  yield* run(g, [{ op: 'control', on: 'loose', until: 'game' }], { ...ctx, vars: { loose: ids } });
  for (const id of ids) g.attach(id, host);
});

// ---- suspend ----
export const suspend = (n: number, mana: string, more: Partial<Ab> = {}): Ab => act({ mana }, [{ op: 'call', fn: 'suspend', args: { n } }], { zone: 'hand', sorcery: true, text: `Suspend ${n} — ${mana}`, ...more });
fx('suspend', function* (g, ctx, { n, from = 'this' }) {
  for (const id of refs(g, from, ctx)) {
    const now = yield* g.move(id, 'exile', { counters: { time: n } });
    if (now !== undefined) g.effect({ src: now, ctrl: g.s.objs[now].owner, until: 'game', trig: trig('step:upkeep', { p: 'you' }, [{ op: 'call', fn: 'suspendTick' }], { text: 'Suspend: remove a time counter' }) });
  }
});
fx('suspendTick', function* (g, ctx) {
  const o = g.s.objs[ctx.src];
  if (o?.zone === 'exile' && o.counters.time) {
    g.removeCounters(o.id, 'time', 1);
    if (o.counters.time) return;
    if (g.is(o.id, 'Land')) yield* g.move(o.id, 'battlefield', { ctrl: ctx.ctrl }); else yield* castFree(g, ctx.ctrl, o.id, { name: 'Suspend', vars: { onEnter: [{ op: 'mod', on: 'this', mod: { kw: { haste: 1 } }, until: 'whileObj' }] } });
  }
  g.s.effects = g.s.effects.filter(e => e.src !== ctx.src || !e.trig);
  g.touch();
});

// ---- cards from outside the game ----
/** Show a player random cards from the cube that aren't in this game. */
export function cubeCards(g: Game, p: number, n: number, f: (d: Def) => boolean = () => true): number[] {
  const keys = g.mix(g.s.cube.filter(k => f(g.def(k)))).slice(0, n);
  return keys.map(key => g.add(key, p, 'outside', { seen: 1 << p, mem: { fromCube: true } }));
}
/** Keep some of those cards; the rest go back. */
export function putBack(g: Game, ids: number[], kept: number[]) {
  for (const id of ids) if (!kept.includes(id)) { const o = g.s.objs[id]; g.s.outside[o.owner] = g.s.outside[o.owner].filter(x => x !== id); o.zone = 'gone'; o.goneTurn = g.s.turn; }
  const used = new Set(kept.map(id => g.s.objs[id].orig));
  g.s.cube = g.s.cube.filter(k => !used.has(k));
  g.touch();
}
fx('booster', function* (g, ctx, { n = 15, to = 'hand', as = 'opened' }) {
  const ids = cubeCards(g, ctx.ctrl, n);
  for (const id of ids) g.s.objs[id].seen = 3;
  const game = g.s.players[ctx.ctrl].game; game.opened = (game.opened ?? 3) + 1;
  g.log(`${g.who(ctx.ctrl)} opens a booster: ${ids.map(id => g.chars(id).name).join(', ')}`);
  const kept = yield* g.pick(ctx.ctrl, ids, 1, 1, 'Choose a card from the booster', ctx.src, 'search');
  putBack(g, ids, kept);
  ctx.vars[as] = yield* g.moveAll(kept, to, { ctrl: ctx.ctrl, seen: 3 });
});

// ---- rooms ----
/** "Lock this door and unlock the other door." */
export const swapDoors = (name: string): Ab => act({ mana: '{3}' }, [{ op: 'call', fn: 'swapDoors', args: { name } }], { anyPlayer: true, text: '{3}: Lock this door and unlock the other door. Any player may activate this ability.' });
fx('swapDoors', function* (g, ctx, { name }) {
  const o = g.s.objs[ctx.src], parts = g.def(o.orig).parts ?? [], mine = parts.findIndex(x => x.name === name);
  if (o.zone !== 'battlefield' || !o.mem.doors?.includes(mine)) return;
  o.mem.doors = o.mem.doors.filter((i: number) => i !== mine);
  const other = 1 - mine;
  if (o.mem.doors.includes(other)) { o.defs = [`${o.orig}#doors:${other}`]; g.touch(); } else yield* unlock(g, o.id, other);
});

export { amt, delay, HANDLERS, matches, refs, run };
export type { Ctx, Gen, Op, RawCard };
