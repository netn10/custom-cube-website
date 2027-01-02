// What the keywords and cube mechanics do when they need more than plain instructions.
import type { Ab, Ctx, Gen, Op } from '../engine/types.ts';
import type { Game } from '../engine/game.ts';
import { amountFns, effectFns, filterFns } from '../engine/lib.ts';
import { amt, cardTypes, holds, matches, players, refs } from '../engine/query.ts';
import { Cancel, castSpell, payMana, solve, NO_CHARS, legalTargets, type How } from '../engine/cast.ts';
import { HANDLERS, mayPay, run } from '../engine/effects.ts';
import { cloneState } from '../engine/game.ts';
import { extraCounterAbilities } from '../engine/keywords.ts';
import { parseCost } from '../engine/mana.ts';
import { instructions } from '../engine/compile.ts';

type Fx = (g: Game, ctx: Ctx, args: any) => Gen<any>;
export const fx = (name: string, fn: Fx, can?: (g: Game, ctx: Ctx) => boolean) => { effectFns.set(name, can ? Object.assign(fn, { can }) : fn); };
export const num = (name: string, fn: (g: Game, ctx: Ctx) => number | boolean) => { amountFns.set(name, (g, c) => Number(fn(g, c))); };
export const test = (name: string, fn: Parameters<typeof filterFns.set>[1]) => { filterFns.set(name, fn); };

const me = (g: Game, ctx: Ctx) => g.s.players[ctx.ctrl];
const here = (g: Game, ctx: Ctx) => g.s.objs[ctx.src];
const onField = (g: Game, id: number) => g.s.objs[id]?.zone === 'battlefield';

/** Cast a card during an effect, paying for it. Undone if it can't be paid for. */
export function* castNow(g: Game, p: number, id: number, how?: How, part?: number): Gen<boolean> {
  const save = cloneState(g.s), log = [...g.s.log];
  try { yield* castSpell(g, p, id, part, how); return true; } catch (e) {
    if (!(e instanceof Cancel)) throw e;
    save.log = log; g.s = save; g.touch();
    return false;
  }
}

// ---- keywords ----

num('evoked', (g, c) => here(g, c)?.mem.cast?.how === 'Evoke');
num('offspring', (g, c) => here(g, c)?.mem.cast?.offspring ?? 0);
num('squad', (g, c) => here(g, c)?.mem.cast?.squad ?? 0);
num('kicked', (g, c) => (c.vars.kicker ?? here(g, c)?.mem.cast?.kicker ?? 0) > 0);
num('miracle', (_g, c) => c.ev?.obj === c.src && c.ev?.n === 1);
num('earthbentLeft', (_g, c) => c.ev?.obj === c.vars.it?.[0]);
num('graveyardsAndExile', g => g.s.zones.graveyard[0].length + g.s.zones.graveyard[1].length + g.s.exile.length);
test('ofTargetPlayer', (_g, o, ctx) => (ctx.targets ?? []).flat().some(t => 'p' in t && t.p === o.owner));

fx('shockland', function* (g, ctx) {
  if (me(g, ctx).life >= 2 && (yield* g.confirm(ctx.ctrl, 'Pay 2 life to have it enter untapped?', ctx.src, 'shock'))) yield* g.loseLife(ctx.ctrl, 2, ctx.src);
  else here(g, ctx).tapped = true;
});
fx('riot', function* (g, ctx) {
  if ((yield* g.option(ctx.ctrl, ['+1/+1 counter', 'Haste'], 'Riot', ctx.src)) === 0) yield* g.addCounters(ctx.src, '+1/+1', 1, true);
  else g.effect({ src: ctx.src, ctrl: ctx.ctrl, until: 'whileObj', objs: [ctx.src], mod: { kw: { haste: 1 } } });
});
fx('fabricate', function* (g, ctx, { n }) {
  if (onField(g, ctx.src) && (yield* g.option(ctx.ctrl, [`${n} +1/+1 counter${n > 1 ? 's' : ''}`, `${n} Servo${n > 1 ? 's' : ''}`], 'Fabricate', ctx.src)) === 0) yield* g.addCounters(ctx.src, '+1/+1', n);
  else yield* run(g, [{ op: 'token', n, token: { name: 'Servo', type: 'Artifact Creature — Servo', power: '1', toughness: '1' } }], ctx);
});
fx('vanishing', function* (g, ctx) {
  if (!onField(g, ctx.src) || !here(g, ctx).counters.time) return;
  g.removeCounters(ctx.src, 'time', 1);
  if (!here(g, ctx).counters.time) yield* g.sacrifice(ctx.ctrl, [ctx.src]);
});
fx('cumulativeUpkeep', function* (g, ctx, { cost }) {
  if (!onField(g, ctx.src)) return;
  yield* g.addCounters(ctx.src, 'age', 1);
  const mana = String(cost).repeat(here(g, ctx).counters.age);
  if (!(yield* mayPay(g, ctx.ctrl, { mana }, ctx, `Pay cumulative upkeep ${mana}?`))) yield* g.sacrifice(ctx.ctrl, [ctx.src]);
});
fx('dashed', function* (g, ctx) {
  g.effect({ src: ctx.src, ctrl: ctx.ctrl, until: 'whileObj', objs: [ctx.src], mod: { kw: { haste: 1 } } });
  yield* run(g, [{ op: 'delay', at: 'end', do: [{ op: 'bounce', on: 'this' }], text: 'Return it to its owner\'s hand' }], ctx);
});
fx('blitzed', function* (g, ctx) {
  const drew: Ab = { k: 'trig', on: 'dies', when: { self: true }, text: 'When this dies, draw a card.', do: [{ op: 'draw', n: 1 }] };
  g.effect({ src: ctx.src, ctrl: ctx.ctrl, until: 'whileObj', objs: [ctx.src], mod: { kw: { haste: 1 }, grant: [drew] } });
  yield* run(g, [{ op: 'delay', at: 'end', do: [{ op: 'sacrifice', on: 'this' }], text: 'Sacrifice it' }], ctx);
});
fx('partner', function* (g, ctx, { names }) {
  const p = ctx.targets?.[0]?.flatMap(t => ('p' in t ? [t.p] : []))[0] ?? ctx.ctrl;
  for (const name of names as string[]) {
    const plain = (s: string) => s.replace(/[‘’]/g, "'").toLowerCase();
    const found = g.s.zones.library[p].filter(id => plain(g.chars(id).name) === plain(name) || g.def(g.s.objs[id].orig).parts?.some(x => plain(x.name) === plain(name)));
    const [id] = yield* g.pick(p, found, 0, 1, `Put ${name} into your hand?`, ctx.src, 'search');
    if (id !== undefined) yield* g.move(id, 'hand', { seen: 3 });
  }
  g.shuffle(p);
});
fx('miracle', function* (g, ctx, { cost }) {
  if (here(g, ctx).zone !== 'hand') return;
  if (solve(g, ctx.ctrl, parseCost(cost.mana ?? ''), { spell: ctx.src }, g.chars(ctx.src), {}) && (yield* g.confirm(ctx.ctrl, `Cast ${g.chars(ctx.src).name} for ${cost.mana}?`, ctx.src, 'castFree'))) yield* castNow(g, ctx.ctrl, ctx.src, { name: 'Miracle', cost });
});
const revive = (mods: any) => function* (g: Game, ctx: Ctx): Gen { yield* HANDLERS.copyToken(g, { op: 'copyToken', of: 'this', n: 1, mods: [mods] }, ctx); };
fx('embalm', revive({ setColors: 'W', addSubs: ['Zombie'] }));
fx('eternalize', revive({ setColors: 'B', addSubs: ['Zombie'], setTypes: ['Creature'], setPT: [4, 4] }));
fx('ninjutsu', function* (g, ctx) {
  const hitters = g.s.attackers.filter(a => a.blocked === false && g.s.objs[a.id].ctrl === ctx.ctrl && onField(g, a.id));
  if (!ctx.item && !ctx.vars.ninja) { // paying
    const [id] = yield* g.pick(ctx.ctrl, hitters.map(a => a.id), 1, 1, 'Return an unblocked attacker to your hand', ctx.src, 'bounceOwn');
    ctx.vars.ninja = g.s.attackers.find(a => a.id === id)!.target;
    yield* g.move(id, 'hand');
  } else if (here(g, ctx).zone === 'hand') {
    const now = yield* g.move(ctx.src, 'battlefield', { ctrl: ctx.ctrl, tapped: true, attacking: ctx.vars.ninja });
    const a = g.s.attackers.find(x => x.id === now);
    if (a) a.blocked = false;
  }
}, (g, ctx) => ['block', 'firstDamage', 'damage'].includes(g.s.step) && g.s.attackers.some(a => a.blocked === false && g.s.objs[a.id].ctrl === ctx.ctrl && onField(g, a.id)));
HANDLERS.crew = function* (g: Game, _op: Op, ctx: Ctx): Gen {
  if (!onField(g, ctx.src)) return;
  const o = here(g, ctx);
  o.mem.crew = { turn: g.s.turn, ids: [...(o.mem.crew?.turn === g.s.turn ? o.mem.crew.ids : []), ...(ctx.vars.tapped ?? [])] };
  g.effect({ src: ctx.src, ctrl: ctx.ctrl, until: 'eot', objs: [ctx.src], mod: { addTypes: ['Creature'] } });
  g.emit({ e: 'crewed', obj: ctx.src, p: ctx.ctrl, by: ctx.vars.tapped ?? [] });
};
fx('saddle', function* (g, ctx) { if (onField(g, ctx.src)) { here(g, ctx).mem.saddled = g.s.turn; here(g, ctx).mem.saddlers = ctx.vars.tapped; g.touch(); } });
num('taxed', (g, c) => g.s.players[c.ctrl].tax > 0);
num('saddled', (g, c) => here(g, c)?.mem.saddled === g.s.turn);
fx('classLevel', function* (g, ctx, { n }) { if (onField(g, ctx.src)) { here(g, ctx).mem.level = n; g.touch(); g.emit({ e: 'classLevel', obj: ctx.src, p: ctx.ctrl, n }); } });

// ---- common sentences ----

fx('restToBottom', function* (g, ctx) { yield* g.moveAll(g.mix((ctx.vars.seen as number[]).filter(id => g.s.objs[id].zone === 'library')), 'library', { bottom: true }); });
fx('landOrHand', function* (g, ctx) { for (const id of ctx.vars.top as number[]) yield* g.move(id, g.is(id, 'Land') ? 'battlefield' : 'hand', { ctrl: ctx.ctrl }); });
fx('doThen', function* (g, ctx, { cost, do: then }) {
  // "Discard a card. If you do, ..." isn't optional, but may be impossible.
  const { canPayOther, payOther } = yield* ways();
  if (!canPayOther(g, ctx.ctrl, cost, ctx)) return;
  yield* payOther(g, ctx.ctrl, cost, ctx);
  yield* run(g, then, ctx);
});
import * as castModule from '../engine/cast.ts';
function* ways(): Gen<typeof castModule> { return castModule; }

// ---- The Experiment ----

const EXPERIMENTS: [string, string, number][] = [['graft', 'Graft', 1], ['trample', 'Trample', 1], ['vigilance', 'Vigilance', 1], ['+1/+1', '+1/+1', 2], ['shield', 'Shield', 2],
  ['hexproof', 'Hexproof', 3], ['draw-power', '"Tap: draw cards equal to its power"', 4], ['double', '"Upkeep: double its counters"', 5]];
extraCounterAbilities.graft = n => ({ k: 'trig', on: 'enters', when: { obj: { all: ['Creature'], other: true } }, iff: { amt: [{ v: 'counters:+1/+1' }, '>', 0] }, text: 'Graft: move a +1/+1 counter onto that creature', do: [{ op: 'call', fn: 'graft', args: { n } }] });
fx('graft', function* (g, ctx, { n }) { // one trigger for all its graft counters, each of which may move one
  const from = g.s.objs[ctx.src], to = refs(g, 'event', ctx)[0] as number;
  if (from?.zone !== 'battlefield' || g.s.objs[to]?.zone !== 'battlefield') return;
  const most = Math.min(n, from.counters['+1/+1'] ?? 0);
  const k = yield* g.number(ctx.ctrl, 0, most, `Graft: move how many +1/+1 counters onto ${g.chars(to).name}?`, ctx.src);
  if (k > 0) { g.removeCounters(ctx.src, '+1/+1', k); yield* g.addCounters(to, '+1/+1', k); }
});
extraCounterAbilities['draw-power'] = { k: 'act', cost: { tap: true }, text: '{T}: Draw cards equal to this creature\'s power.', do: [{ op: 'draw', n: { v: 'power', of: 'this' } }] };
extraCounterAbilities.double = n => ({ k: 'trig', on: 'step:upkeep', when: { p: 'you' }, text: 'Double the number of counters on this creature.', do: [{ op: 'doubleAll', on: 'this', times: Math.min(n, 64) }] });
fx('experiment', function* (g, ctx, { n }) {
  const p = ctx.ctrl, pool = g.s.players[p].counters;
  if (n <= 0) return;
  pool.experiment = (pool.experiment ?? 0) + n;
  const mine = () => g.controls(p).filter(id => g.chars(id).names.includes('The Experiment') || g.chars(id).name === 'The Experiment');
  if (!mine().length) yield* g.createTokens(p, 'token:The Experiment', 1);
  while (pool.experiment > 0 && mine().length) {
    const options = EXPERIMENTS.filter(e => e[2] <= pool.experiment);
    const i = yield { type: 'option', player: p, prompt: `The Experiment: spend your ${pool.experiment} counter${pool.experiment > 1 ? 's' : ''}`, options: [...options.map(e => `${e[1]} (${e[2]})`), 'Keep the rest'], src: mine()[0], why: 'experiment', kinds: options.map(e => e[0]) };
    if (i >= options.length) break;
    const [kind, , price] = options[i];
    pool.experiment -= price;
    yield* g.addCounters(mine()[0], kind, 1);
  }
});

// ---- dungeons ----

interface Room { name: string; text: string; next: number[] }
const room = (name: string, text: string, ...next: number[]): Room => ({ name, text, next });
export const DUNGEONS: Record<string, { name: string; rooms: Room[] }> = {
  mine: { name: 'Lost Mine of Phandelver', rooms: [room('Cave Entrance', 'Scry 1.', 1, 2), room('Goblin Lair', 'Create a 1/1 red Goblin creature token.', 3, 4), room('Mine Tunnels', 'Create a Treasure token.', 4, 5), room('Storeroom', 'Put a +1/+1 counter on target creature.', 6), room('Dark Pool', 'Each opponent loses 1 life and you gain 1 life.', 6), room('Fungi Cavern', 'Target creature gets -4/-0 until your next turn.', 6), room('Temple of Dumathoin', 'Draw a card.')] },
  undercity: { name: 'Undercity', rooms: [room('Secret Entrance', 'Search your library for a basic land card, reveal it, put it into your hand, then shuffle.', 1, 2), room('Forge', 'Put two +1/+1 counters on target creature.', 3, 4), room('Lost Well', 'Scry 2.', 4, 5), room('Trap!', 'Target player loses 5 life.', 6), room('Arena', 'Goad target creature.', 6, 7), room('Stash', 'Create a Treasure token.', 7), room('Archives', 'Draw a card.', 8), room('Catacombs', 'Create a 4/1 black Skeleton creature token with menace.', 8), room('Throne of the Dead Three', '*throne')] },
  wilderness: { name: "Baldur's Gate Wilderness", rooms: [] },
};
/** Rooms of Baldur's Gate Wilderness, row by row. Each leads to the rooms below it. */
const WILD = [['Crash Landing'], ['Goblin Camp', 'Emerald Grove'], ["Auntie's Teahouse", 'Defiled Temple', 'Mountain Pass'], ['Ebonlake Grotto', 'Grymforge', 'Githyanki Crèche'], ['Last Light Inn', 'Reithwin Tollhouse'], ['Moonrise Towers', 'Gauntlet of Shar', "Balthazar's Lab"], ['Circus of the Last Days', 'Undercity Ruins', 'Steel Watch Foundry', "Ansur's Sanctum"], ['Temple of Bhaal']];
export function buildWilderness(text: string) {
  const found = new Map(text.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').split('\n').map(l => l.split(' — ')).filter(x => x.length > 1).map(([n, ...rest]) => [n, rest.join(' — ')] as const));
  const starts: number[] = []; let n = 0;
  for (const row of WILD) { starts.push(n); n += row.length; }
  DUNGEONS.wilderness.rooms = WILD.flatMap((row, r) => row.map((name, i) => {
    const below = WILD[r + 1];
    const next = !below ? [] : below.map((_, j) => j).filter(j => { const a = i / row.length, b = (i + 1) / row.length, c = j / below.length, d = (j + 1) / below.length; return a < d - 1e-9 && c < b - 1e-9; }).map(j => starts[r + 1] + j);
    return room(name, WILD_SCRIPT[name] ?? found.get(name) ?? '', ...next);
  }));
}
const WILD_SCRIPT: Record<string, string> = { Grymforge: 'Goad up to one target creature an opponent controls.', 'Githyanki Crèche': '*creche', 'Reithwin Tollhouse': '*tollhouse', 'Moonrise Towers': '*towers', 'Circus of the Last Days': '*circus', "Ansur's Sanctum": '*sanctum', 'Mountain Pass': 'You may put a land card from your hand onto the battlefield.' };
export const SPECIAL_ROOMS: Record<string, { targets?: any[]; do: Op[] }> = {
  '*throne': { do: [{ op: 'call', fn: 'throne' }] },
  '*creche': { targets: [{ f: { all: ['Creature'], ctrl: 'you' }, min: 0, max: 3, divide: 3 }], do: [{ op: 'call', fn: 'dividedCounters', args: { kind: '+1/+1' } }] },
  '*tollhouse': { do: [{ op: 'call', fn: 'tollhouse' }] },
  '*towers': { do: [{ op: 'rule', rule: 'spellCost', until: 'eot', args: { who: 'you', f: { t: ['Instant', 'Sorcery'] }, n: 3 } }] },
  '*circus': { do: [{ op: 'call', fn: 'circus' }] },
  '*sanctum': { do: [{ op: 'top', n: 4, reveal: true, as: 'four' }, { op: 'set', as: 'total', n: { v: 'mv', of: 'four' } }, { op: 'move', on: 'four', to: 'hand' }, { op: 'lose', who: 'opp', n: { v: 'var:total' } }] },
};
fx('circus', function* (g, ctx) {
  const mine = g.s.players[ctx.ctrl].game.commanders ?? [], ids = [...g.s.battlefield, ...g.s.command].filter(id => g.s.objs[id].owner === ctx.ctrl && mine.includes(g.s.objs[id].card));
  ctx.vars.picked = yield* g.pick(ctx.ctrl, ids, 1, 1, 'Copy which commander?', ctx.src, 'copy');
  if (ids.length) yield* run(g, [{ op: 'copyToken', of: 'picked', n: 1, mods: [{ removeSupers: ['Legendary'] }] }], ctx);
});
fx('throne', function* (g, ctx) {
  yield* run(g, [{ op: 'top', n: 10, reveal: true, as: 'seen' }, { op: 'pick', from: 'seen', f: { all: ['Creature'], zone: 'library' }, n: 1, as: 'king', prompt: 'Put a creature onto the battlefield', why: 'search' },
    { op: 'move', on: 'king', to: 'battlefield', counters: { '+1/+1': 3 }, as: 'kings' }, { op: 'shuffle' }], ctx);
  const ids = refs(g, 'kings', ctx);
  if (ids.length) g.effect({ src: ctx.src, ctrl: ctx.ctrl, until: 'yourNext', objs: ids, mod: { kw: { hexproof: 1 } } });
});
fx('dividedCounters', function* (g, ctx, { kind }) { let i = 0; for (const t of ctx.targets?.flat() ?? []) { if ('o' in t) yield* g.addCounters(t.o, kind, ctx.divided?.[i] ?? 1); i++; } });
fx('venture', function* (g, ctx, { dungeon }) {
  const game = me(g, ctx).game;
  let at = game.dungeon as { id: string; room: number } | undefined;
  if (at) {
    const next = DUNGEONS[at.id].rooms[at.room].next;
    at = game.dungeon = { id: at.id, room: next[yield* g.option(ctx.ctrl, next.map(i => `${DUNGEONS[at!.id].rooms[i].name}: ${label(DUNGEONS[at!.id].rooms[i])}`), 'Choose the next room', ctx.src)] };
  } else {
    const ids = dungeon ? [dungeon] : ['mine', ...(g.controls(ctx.ctrl).some(id => g.chars(id).subs.includes('Dungeon')) ? ['wilderness'] : [])];
    at = game.dungeon = { id: ids[ids.length - 1 > 0 ? yield* g.option(ctx.ctrl, ids.map(i => DUNGEONS[i].name), 'Choose a dungeon', ctx.src) : 0], room: 0 };
  }
  const d = DUNGEONS[at!.id], r = d.rooms[at!.room];
  g.log(`${g.who(ctx.ctrl)} enters ${r.name} (${d.name})`);
  const body = SPECIAL_ROOMS[r.text] ?? instructions(r.text, r.name);
  g.s.triggers.push({ ab: { k: 'trig', text: `${r.name}: ${label(r)}`, targets: body.targets, do: body.do }, src: ctx.src, ctrl: ctx.ctrl, ev: { e: 'venture', p: ctx.ctrl } });
  if (!r.next.length) { game.dungeon = undefined; game.dungeons = (game.dungeons ?? 0) + 1; g.touch(); g.emit({ e: 'dungeonDone', p: ctx.ctrl }); }
});
const label = (r: Room) => ({ '*throne': 'Reveal ten cards; put a creature onto the battlefield with three +1/+1 counters', '*creche': 'Distribute three +1/+1 counters', '*tollhouse': 'Roll 2d4 and create that many Treasures', '*towers': 'Instants and sorceries cost {3} less this turn', '*circus': 'Copy a legendary creature you control', '*sanctum': 'Take the top four cards; opponents lose life equal to their mana value' }[r.text] ?? r.text);
num('completedDungeon', (g, c) => (me(g, c).game.dungeons ?? 0) > 0);

// ---- debt ----

fx('payDebt', function* (g, ctx) {
  const p = ctx.ctrl, c = g.s.players[p].counters;
  let max = 0;
  while (max < (c.debt ?? 0) && solve(g, p, parseCost(`{${max + 1}}`), {}, NO_CHARS, {})) max++;
  const n = max ? yield* g.number(p, 0, max, `Pay off how many of your ${c.debt} debt counters?`, undefined) : 0;
  if (n) { yield* payMana(g, p, parseCost(`{${n}}`), {}, NO_CHARS, {}); c.debt -= n; g.emit({ e: 'paidForced', p, n }); g.emit({ e: 'debtPaid', p, n, left: c.debt }); }
  if (c.debt > 0) { const lost = yield* g.loseLife(p, c.debt); if (lost > 0) g.emit({ e: 'debtLoss', p, n: lost }); }
});

export { amt, cardTypes, holds, matches, players, refs, legalTargets, me, here, onField };

fx('revealHand', function* (g, ctx, { who }) {
  const [p] = players(g, who, ctx);
  if (p === undefined) return;
  ctx.vars.hand_ = [...g.s.zones.hand[p]];
  for (const id of ctx.vars.hand_ as number[]) g.s.objs[id].seen = 3;
  g.log(`${g.who(p)} reveals ${(ctx.vars.hand_ as number[]).map(id => g.chars(id).name).join(', ') || 'an empty hand'}`);
});
test('modified', (g, o) => Object.values(o.counters).some(n => n > 0) || g.s.battlefield.some((id: number) => g.s.objs[id].on === o.id && (g.is(id, 'Equipment') || (g.is(id, 'Aura') && g.s.objs[id].ctrl === o.ctrl))));
