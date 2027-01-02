// Cards S to T, second round.
import { castCopy, castFree, copySpell, NO_CHARS, payMana, solve } from '../engine/cast.ts';
import { counterAbilities } from '../engine/keywords.ts';
import { compile, line } from '../engine/compile.ts';
import { modFns } from '../engine/lib.ts';
import { manaValue, parseCost } from '../engine/mana.ts';
import type { Ab, Def, Filter, Obj, Op, TargetSpec } from '../engine/types.ts';
import type { Game } from '../engine/game.ts';
import { fx, num, test } from './functions.ts';
import { act, ANY, ETB, fix, MY, OPPONENT, peek, PLAYER, rule, spell, stat, THEIR, trig, YARD } from './script.ts';
import { companion, CREATURE, cubeCards, deckOf, demonstrate, draftOnly, keyword, putBack, refs, run, say, token, upTo } from './shared.ts';
import { firebending, SELF_CAST } from './shared2.ts';

export const IS: Filter = { t: ['Instant', 'Sorcery'] };
export const upkeep = (ops: Op[], more: Partial<Ab> = {}) => trig('step:upkeep', { p: 'you' }, ops, more);
/** "Choose one —" on a triggered ability. */
export const pickOne = (t: Ab, modes: [string, Op[], TargetSpec[]?][], max: any = 1): Ab => ({ ...t, choose: { min: max, max }, modes: modes.map(([text, ops, targets]) => ({ text, targets, do: ops })) });
export const crew = (power: number): Ab => act({ tapOthers: { f: { all: ['Creature'] }, power } }, [{ op: 'crew' }], { key: 'crew', text: `Crew ${power}` });
test('stackAbility', () => false); // abilities aren't objects; legalTargets adds them

/** Take a spell off the stack and put it somewhere else. This isn't countering it. The card is `moved`. */
fx('spellTo', function* (g, ctx, { from = 'target0', to, link }) {
  const out: number[] = [];
  for (const id of refs(g, from, ctx)) {
    const at = g.s.stack.findIndex(i => i.obj === id);
    if (at < 0) continue;
    g.s.stack.splice(at, 1); g.touch();
    const now = yield* g.move(id, to, { seen: 3 });
    if (now !== undefined) out.push(now);
  }
  ctx.vars.moved = out;
  if (link) (g.s.objs[ctx.src].mem.exiled ??= []).push(...out);
});
/** Look at the top n, take up to `max` that fit, and put the rest away. */
fx('dig', function* (g, ctx, { n, f = {}, max = 1, rest = 'graveyard', to = 'hand' }) {
  const p = ctx.ctrl, top = g.s.zones.library[p].slice(0, n);
  for (const id of top) g.s.objs[id].seen = (g.s.objs[id].seen ?? 0) | (1 << p);
  const keep = yield* run2(g, ctx, top, f, max);
  yield* g.moveAll(keep, to, { seen: 3, ctrl: to === 'battlefield' ? p : undefined });
  const others = top.filter(id => !keep.includes(id));
  if (rest === 'graveyard') yield* g.moveAll(others, 'graveyard'); else yield* g.moveAll(g.mix(others), 'library', { bottom: true });
});
function* run2(g: Game, ctx: any, top: number[], f: Filter, max: number) {
  const inner = { ...ctx, vars: { ...ctx.vars, top_: top } };
  yield* run(g, [{ op: 'pick', from: 'top_', f, n: max, may: true, as: 'keep_', prompt: max > 1 ? `Take up to ${max} cards` : 'Take a card', why: 'search' }], inner);
  return inner.vars.keep_ as number[];
}
/** Keep only as many of these as fit under a total mana value, in the order chosen. */
fx('capMv', function* (_g, ctx, { from, mv, as }) { const g = _g; let left = mv; ctx.vars[as] = refs(g, from, ctx).filter(id => { const v = g.chars(id).mv; if (v > left) return false; left -= v; return true; }); });

// ---- S ----
const gain = (as: string, name = 'Permission'): Op[] => [{ op: 'mayPlay', on: 'target0', until: 'eot', lands: false, how: { name, after: 'exile' } }, { op: 'set', as, n: 1 }];
fix('Savvy Seagull', { 'Whenever this creature attacks, choose one': pickOne(trig('attacks', ETB, []), [['Cast a noncreature card from your graveyard this turn', gain('x_'), [{ f: { zone: 'graveyard', owner: 'you', not: ['Creature', 'Land'] } }]], ['Create a Shard token', [{ op: 'token', token: 'Shard', n: 1 }]]]), '• You may cast target': '', '• Create a Shard': '' });
test('castThisTurn', (g, o, c) => (g.s.players[c.ctrl].turn.castList ?? []).some((x: any) => x.card === o.card));
fix('Scute Storm', { '{1}{U}, {T}': act({ mana: '{1}{U}', tap: true }, [{ op: 'move', on: 'target0', to: 'hand' }], { targets: [{ f: { ...IS, zone: 'graveyard', owner: 'you', fn: 'castThisTurn' } }], args: { less: { iff: { have: [{ ctrl: 'you', all: ['Creature'], name: 'Scute Storm' }, '>=', 6] }, n: 1, pips: 'U' } } }), 'As long as you control six': '' });
fix('Selkie Caretaker', { '{G/U}, {Q}': act({ mana: '{G/U}', untap: true }, [{ op: 'mod', on: 'target0', mod: { kw: { hexproof: 1 } }, until: 'eot' }, { op: 'mod', on: 'this', mod: { lose: ['hexproof'] }, until: 'eot' }], { targets: [{ f: { ...MY('Creature'), other: true } }] }) });
fix('Senate Charm', { '• Tap or untap up to three': spell([upTo(3, {})], [{ op: 'tapOrUntap', on: 'target0' }]), '• Return target spell': spell([{ f: { zone: 'stack' } }], [{ op: 'call', fn: 'spellTo', args: { to: 'hand' } }, { op: 'draw', n: 1 }]), '• Tax 3': spell([], [{ op: 'tax', n: 3 }]) });
num('someLeft', (_g, c) => (c.ev?.out ?? 0) > 0);
fix('Seri, Fierce Friend', { 'Whenever a card leaves your graveyard': trig('gyChange', { p: 'you', fn: 'someLeft' }, [{ op: 'damage', n: { count: MY('Dog'), mul: 2 }, who: 'opp' }], { limit: 'turn' }) });
num('iWasMilled', (_g, c) => !!c.ev?.library?.includes(c.src));
fix('Shattering Sound', { 'When this card is put into your graveyard': trig('gyIn', { p: 'you', fn: 'iWasMilled' }, [{ op: 'may', prompt: 'Exile Shattering Sound to destroy an artifact?', do: [{ op: 'exile', on: 'this' }, { op: 'reflex', targets: [{ f: { all: ['Artifact'] } }], do: [{ op: 'destroy', on: 'target0' }, { op: 'damage', n: 3, who: 'ctrl:target0' }] }] }], { zone: 'graveyard' }) });
const team = { t: ['Artifact', 'Creature'] };
fix('Shepherd of the Cycle', { '{2}, {T}': act({ mana: '{2}', tap: true }, [{ op: 'counters', on: 'target0', kind: '+1/+1', n: { count: { ...team, ctrl: 'you' } } }, { op: 'if', cond: { this: { all: ['Artifact'] } }, then: [{ op: 'counters', on: 'target0', kind: '+1/+1', n: { count: { ...team, zone: 'graveyard', owner: 'you' } } }] }], { targets: [CREATURE] }) });
fix('Shila, Mother of the Blood War', { 'When ~ enters': trig('enters', ETB, ['Sword of Sinew and Steel', 'Sword of Feast and Famine', 'Sword of Forge and Frontier'].map(t => ({ op: 'token', token: t, n: 1, attachTo: 'this' }))) });
fx('payAnyRed', function* (g, ctx, { as }) {
  const can = (n: number) => !!solve(g, ctx.ctrl, parseCost('{R}'.repeat(n)), {}, NO_CHARS, {});
  let max = 0;
  while (max < 30 && can(max + 1)) max++;
  const n = max ? yield* g.number(ctx.ctrl, 0, max, 'Pay how much {R}?', ctx.src) : 0;
  if (n) yield* payMana(g, ctx.ctrl, parseCost('{R}'.repeat(n)), {}, NO_CHARS, {});
  ctx.vars[as] = n;
});
fix("Shivvin' Dragon", { 'Whenever this creature attacks': trig('attacks', ETB, [{ op: 'call', fn: 'payAnyRed', args: { as: 'red' } }, { op: 'token', token: 'Shiv', n: { v: 'var:red' } }]) });
const beholdable = (g: Game, ctx: any) => [...g.controls(ctx.ctrl), ...g.s.zones.hand[ctx.ctrl].filter(id => id !== ctx.src)].filter(id => g.chars(id).mv >= 6);
fx('beholdBig', function* (g, ctx) { for (const id of yield* g.pick(ctx.ctrl, beholdable(g, ctx), 1, 1, 'Behold a card with mana value 6 or greater', ctx.src)) { if (g.s.objs[id].zone === 'hand') g.s.objs[id].seen = 3; g.log(`${g.who(ctx.ctrl)} beholds ${g.chars(id).name}`); } }, (g, ctx) => beholdable(g, ctx).length > 0);
fix('Shocking Revelation', { 'As an additional cost': keyword('extra', { args: { name: 'Behold', cost: { fn: 'beholdBig' } } }), 'This spell deals 2 damage': spell([ANY], [{ op: 'damage', n: 2, to: 'target0' }, { op: 'if', cond: { var: 'behold' }, then: [{ op: 'discard', any: true }, { op: 'draw', n: { v: 'var:discarded' } }] }]) });
fix('Show-Off Attitude', { 'Noncreature spells you cast from your hand': [rule('spellCost', { who: 'you', f: { not: ['Creature'] }, from: ['hand'], n: 1 }), demonstrate({ not: ['Creature'] }, { is: { from: 'hand' } })] });
const mine = { v: 'counters:any' };
fix('Siege Engine', { 'Whenever a creature you control enters': trig('enters', { obj: MY('Creature') }, [{ op: 'counters', on: 'this', kind: 'ward {1}', n: 1 }, { op: 'counters', on: 'this', kind: 'ward 2', n: 1 }]), 'Whenever this Vehicle attacks': trig('attacks', ETB, [{ op: 'lose', who: 'opp', n: mine }, { op: 'gain', n: mine }]) });
const indebt: Op[] = [{ op: 'playerCounters', who: 'event.p', kind: 'debt', n: 1 }];
fix('Siyara, Judge of Indulgence', { 'Whenever an opponent casts a spell': [trig('cast', { p: 'opp' }, indebt, { iff: { yourTurn: true }, text: 'They get a debt counter (spell on your turn).' }), trig('draw', { p: 'opp', n: ['=', 2] }, indebt, { text: 'They get a debt counter (second card).' }), trig('tokenMade', { p: 'opp', obj: { all: ['Treasure'] } }, indebt, { text: 'They get a debt counter (Treasure).' })] });
fix('Snapcaster Mage', { 'When ': trig('enters', ETB, [{ op: 'mayPlay', on: 'target0', until: 'eot', how: { name: 'Flashback', after: 'exile' } }], { targets: [{ f: { ...IS, zone: 'graveyard', owner: 'you' } }] }) });
fix('Snow-Tribe Heretic', { 'Firebending X': firebending({ count: { ...MY('Creature'), other: true } }), 'Whenever you lose unspent mana': trig('manaLost', { p: 'you' }, [{ op: 'gain', n: { v: 'n' } }]) });
fix('Song of the Dryads', { 'Enchanted permanent is': stat({ ref: 'attached' }, { setTypes: ['Land'], setSubs: ['Forest'], setColors: '' }) });
num('ownerIsYou', (g, c) => refs(g, 'exiled', c).some(id => g.s.objs[id].owner === c.ctrl));
const dearer = { name: 'Permission', extra: { mana: '{2}' } };
fix('Soul Partition', { 'Exile target nonland permanent': spell([{ f: { not: ['Land'] } }], [{ op: 'exile', on: 'target0' }, { op: 'if', cond: { fn: 'ownerIsYou' }, then: [{ op: 'mayPlay', on: 'exiled', until: 'game' }], else: [{ op: 'mayPlay', who: 'owner:exiled', on: 'exiled', until: 'game', how: dearer }] }]) });
const animate = (on: string): Op[] => [{ op: 'mod', on, mod: { addTypes: ['Creature'] }, until: 'eot' }, { op: 'each', on, do: [{ op: 'if', cond: { not: { fn: 'itVehicle' } }, then: [{ op: 'mod', on: 'it', mod: { setPT: [{ v: 'mv', of: 'it' }, { v: 'mv', of: 'it' }] }, until: 'eot' }] }] }];
num('itVehicle', (g, c) => refs(g, 'it', c).some(id => g.is(id, 'Vehicle')));
const idle: Filter = { ctrl: 'you', all: ['Artifact'], not: ['Creature'] };
fix('Soul-Coder of Yearning Steel', { '{T}: Until end of turn': act({ tap: true }, animate('target0'), { targets: [{ f: idle }] }), '{2}{G}{W}, {T}': act({ mana: '{2}{G}{W}', tap: true }, [{ op: 'set', as: 'arts', objs: idle }, ...animate('arts')]) });
fix('Soul-Value Cage', { 'Whenever a nontoken creature dies': trig('dies', { obj: { all: ['Creature'], token: false } }, [{ op: 'playerCounters', who: 'ctrl:event', kind: 'debt', n: { v: 'mv', of: 'event' } }, { op: 'exile', on: 'event.now', link: true }]), 'Whenever a player removes the last debt': trig('debtPaid', { is: { left: 0 } }, [{ op: 'pick', who: 'event.p', from: 'mem.exiled', f: { all: ['Creature'], fn: 'inExile' }, n: 1, may: true, as: 'freed', prompt: 'Put a creature exiled with Soul-Value Cage onto the battlefield?' }, { op: 'move', on: 'freed', to: 'battlefield', ctrl: 'event.p' }]) });
fx('spareBasics', function* (g, ctx) { const p = ctx.ctrl; for (const name of ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest']) if (!g.s.outside[p].some(id => g.chars(id).name === name)) g.add(`card:${name}`, p, 'outside', { seen: 1 << p }); });
fix("Sovereign's Realm", { 'Your starting deck': [draftOnly(), rule('smallerHand', { n: 2 })], 'Exile a card from your hand': act({ exileHand: { f: {}, n: 1 } }, [{ op: 'call', fn: 'spareBasics' }, { op: 'rule', rule: 'mayCast', until: 'eot', args: { zone: 'outside', f: { all: ['Basic', 'Land'] }, lands: true, landsOnly: true, how: { name: "Sovereign's Realm" } } }], { zone: 'command' }) });
const myHand: Filter = { zone: 'hand', owner: 'you' };
fix('Sow a Better Tomorrow', { 'Exile your hand': spell([], [{ op: 'set', as: 'fields', objs: { ...myHand, all: ['Land'] } }, { op: 'set', as: 'seeds', objs: { ...myHand, not: ['Land'] } }, { op: 'exile', on: 'fields' }, { op: 'call', fn: 'suspend', args: { n: 3, from: 'seeds' } }, { op: 'draw', n: { v: 'var:fields' } }]) });
fx('muted', function* (g, ctx) {
  const [id] = refs(g, 'target0', ctx), p = g.s.objs[id].ctrl, mv = g.chars(id).mv;
  yield* run(g, [{ op: 'call', fn: 'spellTo', args: { to: 'exile' } }], ctx);
  const hit = g.s.zones.library[p].find(x => { g.s.objs[x].seen = 3; return g.chars(x).mv === mv && !g.is(x, 'Land'); });
  if (hit !== undefined) { g.log(`${g.who(p)} reveals ${g.chars(hit).name}`); if (yield* g.confirm(p, `Cast ${g.chars(hit).name} without paying its mana cost?`, hit, 'castFree')) yield* castFree(g, p, hit); }
  g.shuffle(p);
});
fix('Spellsmute', { 'Exile target spell': spell([{ f: { zone: 'stack' } }], [{ op: 'call', fn: 'muted' }]) });
num('theirSpells', (g, c) => { const t = c.targets?.[0]?.[0]; return t && 'p' in t ? g.s.stack.filter(i => i.kind === 'spell' && i.ctrl === t.p).length : 0; });
fix('Spitting Fire', { '~ deals 2 damage': spell([PLAYER], [{ op: 'damage', n: { fn: 'theirSpells', mul: 2 }, who: 'targetP0' }]) });
const sacForB = act({ sacThis: true }, [{ op: 'mana', options: [['B']] }], { mana: true, text: 'Sacrifice this creature: Add {B}.' });
fx('bloodPet', function* (g, ctx) { for (const id of refs(g, 'it', ctx)) { yield* g.addCounters(id, 'null', 1); g.effect({ src: id, ctrl: ctx.ctrl, until: 'whileSrc', affects: { ref: 'this', counter: 'null' }, mod: { setTypes: ['Creature'], setSubs: ['Thrull'], setColors: 'B', setName: 'Blood Pet', setPT: [1, 1], loseAll: true, grant: [sacForB] } }); } });
fix('Spoiled High-Blood', { 'When this creature enters': trig('enters', ETB, [{ op: 'move', on: 'target0', to: 'battlefield' }, { op: 'call', fn: 'bloodPet' }], { targets: [{ f: YARD('Creature') }] }) });
fix('Potential', { '{3}, Sacrifice': act({ mana: '{3}', sacThis: true }, [{ op: 'castFree', on: 'mem.exiled', may: true }]) });
fx('overflow', function* (g, ctx) {
  for (const id of g.s.stack.flatMap(i => (i.obj !== undefined && i.obj !== ctx.src && !g.is(i.obj, 'Creature') ? [i.obj] : []))) {
    yield* run(g, [{ op: 'call', fn: 'spellTo', args: { from: 'one', to: 'exile' } }], { ...ctx, vars: (ctx.vars.inner = { one: [id] }) });
    const gone = ctx.vars.inner.moved as number[];
    yield* g.createTokens(ctx.ctrl, 'token:Potential', 1, { mem: { exiled: gone } });
  }
});
fix('Stack Overflow', { 'For each other noncreature spell': spell([], [{ op: 'call', fn: 'overflow' }]) });
fx('spin', function* (g, ctx) { yield* g.addCounters(ctx.src, 'spin', (ctx.vars.tapped ?? []).reduce((t: number, id: number) => t + Math.max(0, g.chars(id).power), 0)); });
fix('Star Pegasus', { 'Go Shoot!': [act({ tapOthers: { f: { all: ['Creature'] }, n: 1 } }, [{ op: 'call', fn: 'spin' }], { sorcery: true, text: 'Go Shoot! (Tap an untapped creature you control: spin counters equal to its power.)' }), stat({ ref: 'this', counter: 'spin' }, { addTypes: ['Creature'] }), upkeep([{ op: 'removeCounters', on: 'this', kind: 'spin', n: 1 }], { iff: { amt: [{ v: 'counters:spin' }, '>', 0] } })], 'Starblast Attack': trig('attacks', ETB, [{ op: 'may', cost: { mana: '{W}', counters: { kind: 'spin', n: 1 } }, prompt: 'Pay {W} and remove a spin counter for flying?', do: [{ op: 'mod', on: 'this', mod: { kw: { flying: 1 } }, until: 'eot' }] }]) });
fix('Starbound Breach', { 'Target creature gets +3/+3': spell([CREATURE], [{ op: 'mod', on: 'target0', mod: { pt: [3, 3], kw: { flying: 1 } }, until: 'eot' }, { op: 'if', cond: { not: { var: 'buyback' } }, then: [{ op: 'delay', at: 'end', do: [{ op: 'bounce', on: 'target0' }], text: 'Return that creature to its owner\'s hand.' }] }]) });
num('lifeMoved', (g, c) => (g.s.players[c.ctrl].turn.gained ?? 0) + (g.s.players[c.ctrl].turn.lost ?? 0));
fix("Stargazer's Tutor", { 'Search your library': spell([], [{ op: 'search', n: 1, f: { mv: ['<=', { fn: 'lifeMoved' }] }, reveal: true }]) });
/** Roll dice. With an extra die waiting, roll one more and leave one out. */
export function* roll(g: Game, p: number, n: number, sides: number, src: number): Generator<any, number, any> {
  const turn = g.s.players[p].turn, more = turn.extraDie ?? 0, dice = Array.from({ length: n + more }, () => g.random(sides) + 1);
  turn.extraDie = 0;
  for (let i = 0; i < more; i++) dice.splice(yield* g.option(p, dice.map(String), `Rolled ${dice.join(', ')}. Ignore which one?`, src), 1);
  g.log(`${g.who(p)} rolls ${dice.join(', ')}`);
  return dice.reduce((a, b) => a + b, 0);
}
fx('tollhouse', function* (g, ctx) { const n = yield* roll(g, ctx.ctrl, 2, 4, ctx.src); yield* run(g, [{ op: 'token', token: 'Treasure', n }], ctx); });
fx('extraDie', function* (g, ctx) { const t = ctx.targets?.[0]?.[0]; if (t && 'p' in t) { const turn = g.s.players[t.p].turn; turn.extraDie = (turn.extraDie ?? 0) + 1; } });
fix('Sticker Collector', { '{T}: The next time': act({ tap: true }, [{ op: 'call', fn: 'extraDie' }], { targets: [PLAYER] }), 'Stickers are not removed': '' });
fix('Stillmoon Samurai', { 'Norowareshi Mono': 'Whenever this creature deals combat damage to an opponent, you lose that much life.', 'Fangs pierce': '{W/B}: This creature gets +1/+0 until end of turn.', 'Life cascades': '{W/B}{W/B}: This creature gains lifelink until end of turn.', 'Shadows thirst': '{W/B}{W/B}{W/B}: This creature gains double strike until end of turn.' });
const TWELVE = ['flying', 'first strike', 'double strike', 'deathtouch', 'haste', 'hexproof', 'indestructible', 'lifelink', 'menace', 'reach', 'trample', 'vigilance'];
const skilled = (g: Game, id: number) => (g.is(id, 'Creature') ? TWELVE.filter(k => g.kw(id, k)) : []);
num('skilledDead', (g, c) => (c.ev?.objs ?? []).some((id: number) => skilled(g, id).length));
fx('inherit', function* (g, ctx) { const [to] = refs(g, 'target0', ctx); if (to !== undefined) for (const id of ctx.ev?.objs ?? []) for (const k of g.s.objs[id] ? skilled(g, id) : []) yield* g.addCounters(to, k, 1); });
fix('Stoic Strivebonder', { 'Whenever a creature card is put': trig('gyIn', { p: 'you', fn: 'skilledDead' }, [{ op: 'call', fn: 'inherit' }], { targets: [{ f: MY('Creature') }] }) });
fix('Storm Tamer', { 'Each spell a player casts': rule('spellCost', { perCaster: true, n: { v: 'turn:casts', mul: -1 } }) });
fix("Stormchaser's Talent", { 'When this Class becomes level 2': trig('classLevel', { self: true, n: ['=', 2] }, [{ op: 'move', on: 'target0', to: 'hand' }], { targets: [{ f: { ...IS, zone: 'graveyard', owner: 'you' } }] }) });
fix('Submerge into Darkness', { "Search target player's library": spell([PLAYER], [{ op: 'search', whose: 'targetP0', n: 4, to: 'exile' }, { op: 'conjure', who: 'targetP0', name: 'Confusion', n: { v: 'var:it' }, to: 'library', shuffle: true }]) });
const LUCK = ['Blood', 'Clue', 'Food', 'Junk', 'Map', 'Scroll', 'Spike', 'Treasure'];
fx('luck', function* (g, ctx) {
  const guess = LUCK[yield* g.option(ctx.ctrl, LUCK, 'Name a token', ctx.src)], got = LUCK[g.random(LUCK.length)];
  g.log(`${g.who(ctx.ctrl)} names ${guess} and gets ${got}`);
  yield* run(g, [{ op: 'token', token: got, n: guess === got ? 2 : 1 }, ...(guess === got ? [{ op: 'copyToken', of: 'this', n: 1 }] : [])], ctx);
});
fix("Survivalist's Luck", { 'At the beginning of your end step': trig('step:end', { p: 'you' }, [{ op: 'call', fn: 'luck' }]), '[Blood, Clue': '' });
fix('Swarm Charm', { '• Look at the top five': spell([], [{ op: 'call', fn: 'dig', args: { n: 5, f: { t: ['Permanent'] } } }]), '• Destroy all enchantments': spell([], [{ op: 'destroy', all: { all: ['Enchantment'] } }]), '• Petrify target': spell([{ f: { all: ['Creature'] }, zones: ['battlefield', 'graveyard'] }], [{ op: 'petrify', on: 'target0' }]) });
const sword = (from: Filter[], keepsEquipment = true): Ab => stat({ ref: 'attached' }, { pt: [2, 2], grant: [rule('protection', { from: { any: from }, keepsEquipment }, { affects: { ref: 'this' } })] });
fix('Sword of Pauper and King', { 'Equipped creature gets': sword([{ ncolors: ['=', 0] }, { ncolors: ['>=', 2] }]) });
fx('sylvan', function* (g, ctx) {
  const p = ctx.ctrl;
  if (!(yield* g.confirm(p, 'Draw two additional cards?', ctx.src, 'optional'))) return;
  yield* g.draw(p, 2);
  const drawn: number[] = g.s.players[p].turn.drawn ?? [], able = g.s.zones.hand[p].filter(id => drawn.includes(id)), n = Math.min(2, able.length);
  for (const id of yield* g.pick(p, able, n, n, 'Choose two cards drawn this turn', ctx.src, 'discard')) {
    if ((yield* g.option(p, ['Put it on top of your library', 'Tire yourself twice'], g.chars(id).name, ctx.src)) === 0) yield* g.move(id, 'library'); else yield* run(g, [{ op: 'tire', n: 2 }], ctx);
  }
});
fix('Sylvan Wisdom', { 'At the beginning of your draw step': trig('step:draw', { p: 'you' }, [{ op: 'call', fn: 'sylvan' }]) });
fix('Syndicate Charm', { '• Destroy target creature': spell([{ f: { t: ['Creature', 'Enchantment'] } }], [{ op: 'destroy', on: 'target0' }]), '• Return up to four': spell([upTo(4, { ...YARD('Creature'), mv: ['<=', 4] }, { note: 'Return up to four creatures with total mana value 4 or less' })], [{ op: 'call', fn: 'capMv', args: { from: 'target0', mv: 4, as: 'small' } }, { op: 'move', on: 'small', to: 'battlefield' }]), '• Target opponent gets': spell([OPPONENT], [{ op: 'playerCounters', who: 'targetP0', kind: 'debt', n: 4 }, { op: 'gain', n: 4 }]) });

// ---- T, part 1 ----
const either = (...names: string[]): Op => ({ op: 'modes', modes: names.map(t => ({ text: `Create a ${t} token`, do: [{ op: 'token', token: t, n: 1 }] })) });
fix('Taint the Crime Scene', { 'Create your choice': spell([ANY], [either('Blood', 'Clue'), { op: 'damage', n: { v: 'tokenNames' }, to: 'target0' }]) });
fx('tainted', function* (g, ctx) {
  const p = ctx.ctrl, out: number[] = [], name = (id: number) => g.chars(id).name;
  while (g.s.zones.library[p].length) { const id = yield* g.move(g.s.zones.library[p][0], 'exile'); if (id === undefined) break; const twin = out.some(x => name(x) === name(id)); out.push(id); if (twin) break; }
  g.log(`${g.who(p)} exiles ${out.length} cards`);
  ctx.vars.wishes = out.filter(id => out.filter(x => name(x) === name(id)).length === 1);
});
fix('Tainted Wish', { 'Exile the top card': spell([], [{ op: 'call', fn: 'tainted' }, { op: 'mayPlay', on: 'wishes', until: 'endYourNext' }]) });
fix('Take a Loan', { 'Create twice X': spell([], [{ op: 'token', token: 'Treasure', n: { v: 'x', mul: 2 }, tapped: true }, { op: 'playerCounters', kind: 'debt', n: { v: 'x' } }]), 'You get X debt': '' });
const isExperiment = (g: Game, id: number) => g.chars(id).names.includes('The Experiment');
modFns.set('experimentAbilities', (g, o, ch, ctx) => {
  const from = g.s.battlefield.find((id: number) => g.s.objs[id].ctrl === ctx.ctrl && id !== o.id && isExperiment(g, id));
  if (from === undefined || isExperiment(g, o.id)) return;
  const { '+1/+1': _a, shield: _b, ...skills } = g.s.objs[from].counters; void _a; void _b;
  counterAbilities({ ...o, counters: skills }, ch);
});
fix('Talion, the Infinite Progress', { 'Creatures you control have all': stat(MY('Creature'), { fn: 'experimentAbilities' }) });
num('crewPowerNow', (g, c) => { const m = g.s.objs[c.src]?.mem.crew; return m?.turn === g.s.turn ? m.ids.reduce((t: number, id: number) => t + Math.max(0, g.s.objs[id] ? g.chars(id).power : 0), 0) : 0; });
fix('Tankamutatigolem', { 'Whenever this Vehicle attacks': trig('attacks', ETB, [{ op: 'experiment', n: { fn: 'crewPowerNow' } }]) });
const nonC: Filter = { not: ['Creature'] };
fix('Taukai Spellstainer', { 'Noncreature spells you cast': [rule('spellCost', { who: 'you', f: nonC, n: 1 }, { iff: { amt: [{ v: 'turn:gained' }, '>', 0] } }), rule('spellCost', { who: 'you', f: nonC, n: 1 }, { iff: { amt: [{ v: 'turn:lost' }, '>', 0] } })] });
fix("Teferi's Globe of Possibilities", { 'Whenever a player casts their first': trig('cast', { n: ['=', 1] }, [{ op: 'call', fn: 'spellTo', args: { from: 'event', to: 'exile', link: true } }]), 'Whenever a player casts a spell after': trig('cast', { n: ['>', 1] }, [{ op: 'draw', who: 'event.p', n: 1 }]), '{4}{W}{U}, Sacrifice': act({ mana: '{4}{W}{U}', sacThis: true }, [{ op: 'castFree', on: 'mem.exiled', may: true }]) });
num('landless', (g, c) => deckOf(g, c).every(d => !d.types.includes('Land')));
const asLand = (more: Partial<Ab>): Ab => rule('mayCast', { zone: 'hand', f: {}, asLand: true, how: { name: 'As a land', tapped: true, mods: [{ setTypes: ['Land'], setSubs: [], loseAll: true, grant: [act({ tap: true }, [{ op: 'mana', from: 'ownColors', n: 1 }], { mana: true, text: "{T}: Add one mana of any of this land's colors." })] }] } }, more);
fix('Tekikal, Geoshaper of Continents', { Companion: companion('landless'), 'As long as ~ is your commander': [asLand({}), asLand({ zone: 'outside', iff: { mem: 'companion' } }), asLand({ zone: 'command' })] });
num('blessed', (g, c) => !!g.s.players[c.ctrl].game.blessing);
fix('Temur Elevator', { '{T}: Add {G}': act({ tap: true }, [{ op: 'mana', options: [['G'], ['U'], ['R']] }, { op: 'if', cond: { not: { fn: 'blessed' } }, then: [{ op: 'lose', n: 1 }] }], { mana: true }) });
fix('Thalada, Queen of Beasts', { 'Creatures you control have hexproof': stat(MY('Creature'), { kw: { hexproof: 1 } }, { iff: { step: ['combat', 'attack', 'block', 'firstDamage', 'damage', 'endCombat'] } }) });
fix('Thalia, Rebellious Heretic', { 'Noncreature spells cost 2 life': rule('spellCost', { f: nonC, life: 2, n: 0 }) });
fix("Thassa's Enchantress", { 'Ward {X}': keyword('ward', { kwCost: { mana: { n: { v: 'devotion:U' } } as any } }) });
fx('oracle', function* (g, ctx) {
  const p = ctx.ctrl, x = g.s.battlefield.length ? refsDevotion(g, p) : 0, top = g.s.zones.library[p].slice(0, x), size = g.s.zones.library[p].length;
  for (const id of top) g.s.objs[id].seen = (g.s.objs[id].seen ?? 0) | (1 << p);
  const keep = yield* g.pick(p, top, 0, 1, 'Keep a card on top?', ctx.src, 'keep');
  yield* g.moveAll(g.mix(top.filter(id => !keep.includes(id))), 'library', { bottom: true });
  if (x >= size) yield* run(g, [{ op: 'win' }], ctx);
});
const refsDevotion = (g: Game, p: number) => g.controls(p).reduce((t, id) => t + [...g.chars(id).cost.matchAll(/\{([^}]*)\}/g)].filter(m => m[1].includes('U')).length, 0);
fix("Thassa's Oracle", { 'When this creature enters': trig('enters', ETB, [{ op: 'call', fn: 'oracle' }]) });
fix('That Damned Road', { '{T}: Add {R}': act({ tap: true }, [{ op: 'mana', options: [['R'], ['W'], ['B']] }, { op: 'lose', n: 1 }, { op: 'if', cond: { amt: [{ v: 'life' }, '=', 13] }, then: [{ op: 'reflex', text: 'Your life total is exactly 13', targets: [{ f: { t: ['Creature', 'Vehicle'] } }], do: [{ op: 'phaseOut', on: 'target0' }, { op: 'lose', who: 'opp', n: 2 }, { op: 'gain', n: 2 }] }] }], { mana: true }) });
fix('The Bank Robs You', { 'Whenever an opponent removes': trig('debtPaid', { p: 'opp' }, [{ op: 'gain', n: { v: 'n' } }]) });
fx('otterworld', function* (g, ctx) {
  const ids = cubeCards(g, ctx.ctrl, 3, d => !d.types.includes('Creature') && !d.types.includes('Land'));
  for (const id of ids) g.s.objs[id].seen = 3;
  g.log(`Revealed from the cube: ${ids.map(id => g.chars(id).name).join(', ')}`);
  ctx.vars.visions = ids;
});
fx('visionsFade', function* (g, ctx) { const ids = refs(g, 'visions', ctx).filter(id => g.s.objs[id]?.zone === 'outside'); putBack(g, ids, []); });
fix('The Counselor of Otterworld', { '{3}{U}{R}': act({ mana: '{3}{U}{R}' }, [{ op: 'call', fn: 'otterworld' }, { op: 'mayPlay', on: 'visions', until: 'eot', lands: false }, { op: 'mana', options: [['W', 'U', 'B', 'R', 'G']] }, { op: 'delay', at: 'end', do: [{ op: 'call', fn: 'visionsFade' }], text: 'The visions fade' }], { limit: 'game' }) });
fx('crown', function* (g, ctx) { for (const id of refs(g, 'target0', ctx)) { const o = g.s.objs[id], game = g.s.players[o.owner].game; if (!o.token) { (game.commanders ??= []).push(o.card); g.log(`${g.chars(id).name} becomes a commander`); } } });
fix('The Day Is Yours', { 'Target creature you own': spell([{ f: { all: ['Creature'], owner: 'you' } }], [{ op: 'call', fn: 'crown' }, { op: 'draw', n: 1 }]), 'Draw a card': '' });
num('threeBuddies', (g, c) => g.s.outside[c.ctrl].filter(id => g.def(g.s.objs[id].orig).abilities.some(a => a.rule === 'companion')).length >= 3);
test('inCompanionZone', (g, o, c) => o.zone === 'outside' && !!g.s.players[c.ctrl].game.companions?.includes(o.id));
fx('recruit', function* (g, ctx) { for (const id of refs(g, 'target0', ctx)) { const now = yield* g.move(id, 'outside', { seen: 3 }); if (now === undefined) continue; const o = g.s.objs[now], name = g.chars(now).name, game = g.s.players[o.owner].game; o.mem.companion = name; (game.companions ??= []).push(now); (game.companionNames ??= []).push(name); g.log(`${name} joins the companion zone`); } });
fix('The Eludha Prime', { Companion: companion('threeBuddies'), 'As long as ~ is your commander': rule('manyCompanions'), 'You may cast spells from your companion': rule('mayCast', { zone: 'outside', f: { fn: 'inCompanionZone' }, how: { name: 'Companion zone' } }), '{2/W}{2/U}': act({ mana: '{2/W}{2/U}{2/B}{2/R}{2/G}' }, [{ op: 'call', fn: 'recruit' }], { targets: [{ f: { all: ['Creature'], any: [{ zone: undefined, ctrl: 'you', fn: 'onBoard' }, { owner: 'you', fn: 'inYard' }] }, zones: ['battlefield', 'graveyard'] }] }) });
test('onBoard', (_g, o) => o.zone === 'battlefield');
num('basicDeck', (g, c) => deckOf(g, c).every(d => !d.types.includes('Land') || d.supers.includes('Basic')));
fx('monstrosity', function* (g, ctx, { n }) { const o = g.s.objs[ctx.src]; if (o.zone !== 'battlefield' || o.mem.monstrous) return; o.mem.monstrous = true; yield* g.addCounters(o.id, '+1/+1', n); g.emit({ e: 'monstrous', obj: o.id, p: o.ctrl, n }); });
fix('The Fleecetail Wolf', { Companion: companion('basicDeck'), '{W}{U}{B}{R}{G}': act({ mana: '{W}{U}{B}{R}{G}' }, [{ op: 'call', fn: 'monstrosity', args: { n: 5 } }]), 'When ~ becomes monstrous': trig('monstrous', ETB, ['hexproof', 'indestructible', 'trample', 'lifelink'].map(kind => ({ op: 'counters', on: 'this', kind, n: 1 }))) });
fix('The Floor Is Lava', { "At the beginning of each player's upkeep": trig('step:upkeep', undefined, [{ op: 'damage', n: 2, who: 'active' }, { op: 'initiative', who: 'active' }]) });
fix('The Forgotten Parun', { 'When ~ enters': trig('enters', ETB, [{ op: 'exile', all: { zone: 'hand', fn: 'ofTargetPlayer' } }, { op: 'conjure', who: 'targetP0', name: 'Confusion', n: { v: 'var:exiled' } }], { targets: [PLAYER] }) });
fx('ghostSearch', function* (g, ctx) {
  const p = ctx.ctrl, found: number[] = [];
  if (!(yield* g.confirm(p, 'Search for Blend In, Protective Custody and Witness Protection?', ctx.src, 'search'))) return;
  for (const name of ['Blend In', 'Protective Custody', 'Witness Protection']) { const id = [...g.s.zones.graveyard[p], ...g.s.zones.library[p]].find(x => g.chars(x).name === name); if (id !== undefined) found.push(id); }
  yield* g.moveAll(found, 'hand', { seen: 3 }); g.shuffle(p);
  if (found.length) g.log(`${g.who(p)} finds ${found.map(id => g.def(g.s.objs[id].orig).name).join(', ')}`);
});
num('aimsAtCreature', (g, c) => !!g.s.stack.find(i => i.id === c.ev?.item)?.targets.flat().some(t => 'o' in t && g.s.objs[t.o].zone === 'battlefield' && g.is(t.o, 'Creature')));
fix('The Ghost Writer', { 'When ~ enters, you may search': trig('enters', ETB, [{ op: 'call', fn: 'ghostSearch' }]), 'Whenever you cast a spell that targets': trig('cast', { p: 'you', fn: 'aimsAtCreature' }, [{ op: 'draw', n: 1 }]) });
const sheep = { loseAll: true, setTypes: ['Creature'], setSubs: ['Sheep'], setColors: 'G', setPT: [2, 2] as [number, number] };
fx('shear', function* (g, ctx) { const [id] = cubeCards(g, ctx.ctrl, 1, d => d.types.includes('Creature')); if (id === undefined) return; putBack(g, [], [id]); g.log(`Revealed from the cube: ${g.chars(id).name}`); yield* g.move(id, 'battlefield', { ctrl: ctx.ctrl, mods: [sheep] }); });
fix('The Hollow Shepherd', { '{5}, {T}': act({ mana: '{5}', tap: true }, [{ op: 'call', fn: 'shear' }]) });
num('always', () => true);
fx('puppet', function* (g, ctx) { const t = ctx.targets?.[0]?.[0]; if (t && 'p' in t) { g.s.players[ctx.ctrl].game.puppet = { turn: g.s.turn, by: t.p }; g.log(`${g.who(t.p)} controls ${g.who(ctx.ctrl)} this turn`); } });
fix('The Inevitable', { Companion: companion('always', [{ op: 'conjure', name: 'Confusion', n: 10, to: 'library', shuffle: true }]), "~ can't leave": [rule('cantLeave', {}, { affects: { ref: 'this' } }), keyword('must attack')], 'At the beginning of your upkeep': upkeep([{ op: 'call', fn: 'puppet' }], { targets: [OPPONENT] }) });
num('manaSpent', (_g, c) => (c.vars.spent ?? '').length);
fix("The Old Smith's Labor", { 'Create a tapped Treasure': spell([ANY], [{ op: 'token', token: 'Treasure', n: { fn: 'manaSpent' }, tapped: true }, { op: 'token', token: 'Clue', n: { v: 'var:delved' } }, { op: 'damage', n: 3, to: 'target0' }]), 'Create a Clue token': '', 'This spell deals 3': '' });
fix('The Paper Woman', { Requiem: trig('gyChange', { p: 'you' }, [{ op: 'eachPlayer', do: [{ op: 'pick', who: 'who', f: MY('Creature'), n: 1, as: 'paper', prompt: 'Choose a creature to exile', why: 'sacrifice' }, { op: 'if', cond: { var: 'paper' }, then: [{ op: 'exile', on: 'paper' }, { op: 'draw', who: 'who', n: 1 }] }] }]) });
fix('The Pretender', { 'You may have ~ enter': rule('copyAs', { do: [{ op: 'call', fn: 'becomeCopy', args: { f: { all: ['Creature'] }, mods: [{ setName: 'The Experiment', grant: [trig('enters', ETB, [{ op: 'experiment', n: 4 }], { text: 'When this creature enters, experiment 4.' })] }] } }] }) });
fx('agenda', function* (g, ctx) {
  const p = ctx.ctrl, names = [...new Set([...g.s.zones.library[p], ...g.s.zones.hand[p]].filter(id => g.is(id, 'Creature') && g.is(id, 'Legendary')).map(id => g.chars(id).name))].sort();
  if (names.length) g.s.objs[ctx.src].mem.agenda = names[yield* g.option(p, names, 'Hidden agenda: secretly name a legendary creature', ctx.src)];
});
fx('agendaUp', function* (g, ctx) {
  const p = ctx.ctrl, mem = g.s.objs[ctx.src].mem, id = g.s.zones.library[p].find(x => g.chars(x).name === mem.agenda && g.is(x, 'Creature') && g.is(x, 'Legendary'));
  mem.shown = true; g.log(`${g.who(p)} reveals the agenda: ${mem.agenda}`);
  if (id !== undefined) { const now = yield* g.move(id, 'command', { seen: 3 }); if (now !== undefined) (g.s.players[p].game.commanders ??= []).push(g.s.objs[now].card); }
  g.shuffle(p);
});
test('offColor', (g, _o, c, ch) => { const cards: number[] = g.s.players[c.ctrl].game.commanders ?? []; return cards.length > 0 && !cards.some(k => { const o = (Object.values(g.s.objs) as Obj[]).find(x => x.card === k); return o && [...g.def(o.orig).colors].some(x => ch.colors.includes(x)); }); });
fix('The Real Power Behind the Throne', { 'Hidden agenda': rule('gameStart', { zone: 'command', do: [{ op: 'call', fn: 'agenda' }] }), 'When you turn this conspiracy': [rule('special', { do: [{ op: 'call', fn: 'agendaUp' }], when: { all: [{ mem: 'agenda' }, { not: { mem: 'shown' } }] }, text: 'Turn face up' }), rule('cantCast', { who: 'you', f: { fn: 'offColor' } }, { iff: { mem: 'shown' } })] });
test('exiledNow', (g, o) => o.zone === 'exile' && o.mem.came === g.s.turn);
fix('The Remaking of You', { "You may cast cards you've exiled": rule('mayCast', { zone: 'exile', f: { owner: 'you', fn: 'exiledNow' }, how: { name: 'Remaking', anyColor: true } }) });
fix('The Road to Fenara', { 'This enchantment enters from your graveyard': trig('enters', { self: true, is: { from: 'graveyard' } }, ['lifelink', 'finality'].map(kind => ({ op: 'counters', on: 'this', kind, n: 1 }))), 'At the beginning of your upkeep': upkeep([{ op: 'move', on: 'target0', to: 'battlefield', counters: { finality: 1 } }, { op: 'damage', n: { v: 'mv', of: 'target0' }, who: 'you' }], { targets: [{ f: YARD('Creature') }] }) });
test('hasPT', (_g, _o, _c, ch) => ch.printed); test('noPT', (_g, _o, _c, ch) => !ch.printed);
const gadget: Filter = { ctrl: 'you', token: true, all: ['Artifact'], not: ['Vehicle'] };
fix('The Swarm-Speedbrood Agreement', { 'Each non-Vehicle artifact token': [stat({ ...gadget, fn: 'hasPT' }, { addSubs: ['Vehicle'], grant: [crew(3)] }), stat({ ...gadget, fn: 'noPT' }, { addSubs: ['Vehicle'], grant: [crew(3)], setPT: [4, 4] })] });
fix('The Tomb of Aclazotz', { '{T}: You may cast a creature': act({ tap: true }, [{ op: 'rule', rule: 'mayCast', until: 'eot', args: { zone: 'graveyard', f: { all: ['Creature'] }, how: { name: 'Tomb', once: 'tomb', counters: { finality: 1 }, mods: [{ addSubs: ['Vampire'] }] } } }]) });
fix('The Usurper of House Dimir', { 'If you would encode': rule('encodeOnAll') });
num('thirdOfExiled', (_g, c) => Math.floor((c.vars.exiled?.length ?? 0) / 3));
fix('Their Legacy Remembered', { "Exile target player's graveyard": spell([PLAYER], [{ op: 'exile', all: { zone: 'graveyard', fn: 'ofTargetPlayer' } }, { op: 'gain', n: { v: 'var:exiled' } }, { op: 'learn', n: { fn: 'thirdOfExiled' } }]) });
const version = (name: string, mana: string, s: Ab): Ab[] => [keyword('alternative', { args: { how: { name, cost: { mana } } } }), { ...s, args: { how: name } }];
fix('There', { "They're {1}{U}": version("They're", '{1}{U}', spell([upTo(3, { all: ['Creature'] })], [{ op: 'mod', on: 'target0', mod: { kw: { 'cant be blocked': 1 } }, until: 'eot' }])), 'Their {2}{U}': version('Their', '{2}{U}', spell([OPPONENT, { f: MY('Creature') }], [{ op: 'control', on: 'target1', who: 'targetP0' }])) });
fix('There Are Two Wolves Inside You', { 'Destroy target creature': spell([CREATURE], [{ op: 'destroy', on: 'target0' }, ...([['W', 'White Wolf'], ['B', 'Black Wolf']] as const).map(([c, name]): Op => ({ ...token(1, name, 'Legendary Creature — Wolf', c, 2, 2), who: 'ctrl:target0' }))]) });
fx('cipherHere', function* (g, ctx) { const on = g.s.objs[ctx.src].on; for (const id of refs(g, 'target0', ctx)) { const item = g.s.stack.find(i => i.obj === id); if (!item) continue; (g.s.objs[id].mem.kw ??= []).push('cipher'); if (on !== undefined) item.vars.encodeOnly = [on]; g.touch(); } });
fix("Thieves' Masterpiece", { '{U}{B}: Target instant': act({ mana: '{U}{B}' }, [{ op: 'call', fn: 'cipherHere' }], { targets: [{ f: { ...IS, zone: 'stack', ctrl: 'you' } }] }) });
const spread = (g: Game, ids: number[], colors: string): boolean => !colors || ids.some(id => g.chars(id).colors.includes(colors[0]) && spread(g, ids.filter(x => x !== id), colors.slice(1)));
const others = (g: Game, ctx: any) => g.s.zones.hand[ctx.ctrl].filter((id: number) => id !== ctx.src);
fx('exileWGR', function* (g, ctx) {
  let left = others(g, ctx); const out: number[] = [];
  for (const [i, c] of [...'WGR'].entries()) { const able = left.filter((id: number) => g.chars(id).colors.includes(c) && spread(g, left.filter((x: number) => x !== id), 'WGR'.slice(i + 1))); out.push(...(yield* g.pick(ctx.ctrl, able, 1, 1, `Exile a ${{ W: 'white', G: 'green', R: 'red' }[c]} card from your hand`, ctx.src, 'discard'))); left = left.filter((x: number) => !out.includes(x)); }
  yield* g.moveAll(out, 'exile');
}, (g, ctx) => spread(g, others(g, ctx), 'WGR'));
fix("Thrill Force, Kaladesh's Triumph", { 'You may pay 3 life': keyword('alternative', { args: { how: { name: 'Exile three cards', cost: { life: 3, fn: 'exileWGR' } } } }) });
const riders = (mv: any): Filter => ({ ctrl: 'you', t: ['Vehicle', 'Creature'], mv });
fix('Thunderous Velocipede', { 'Each other Vehicle': [rule('otherEnterWith', { kind: '+1/+1', n: 1 }, { affects: riders(['<=', 4]) }), rule('otherEnterWith', { kind: '+1/+1', n: 3 }, { affects: riders(['>', 4]) })] });
fix("Tinkerer's Caravan", { 'Activated abilities of this Vehicle': rule('abilityCost', { who: 'you', f: { ref: 'this' }, n: 1 }, { iff: { this: { all: ['Creature'] } } }) });
void SELF_CAST; void castCopy; void copySpell; void THEIR; void manaValue; void compile; void line; void say; void peek;
export type { Def };
