// Cards K to S, second round.
import { COMBAT_PHASE } from '../engine/game.ts';
import { castCopy, castFree, counter, encode, Cancel } from '../engine/cast.ts';
import { defs, modFns } from '../engine/lib.ts';
import { line } from '../engine/compile.ts';
import { manaValue } from '../engine/mana.ts';
import type { Ab, Filter, Op, TargetSpec } from '../engine/types.ts';
import type { Game } from '../engine/game.ts';
import { fx, num, test } from './functions.ts';
import { act, ANY, CHARIOT, ETB, fix, MY, OPPONENT, PLAYER, rule, spell, stat, THEIR, trig, YARD } from './script.ts';
import { companion, CREATURE, deckOf, draftOnly, HANDLERS, keyword, putBack, refs, run, say, token, upTo } from './shared.ts';
import { attempt, SELF_CAST, twoPiles } from './shared2.ts';
import { castAny } from './batch4.ts';

/** "You may cast this card from your graveyard using its dash ability." */
const yardVersion = (text: string): Ab => { const a = line(text, '').find(x => x.kw === 'alternative')!; return { ...a, args: { ...a.args, zone: 'graveyard' } }; };
const upkeep = (ops: Op[], more: Partial<Ab> = {}) => trig('step:upkeep', { p: 'you' }, ops, more);
const IS: Filter = { t: ['Instant', 'Sorcery'] };
const mvSum = (g: Game, ids: number[]) => ids.reduce((t, id) => t + g.chars(id).mv, 0);

// ---- K, L ----
modFns.set('fromCommand', (_g, _o, ch) => { ch.abilities = ch.abilities.map(a => (a.zone === 'command' ? { ...a, zone: undefined } : a)); });
fix('Kroliz, Conspiracy Nut', { 'At the beginning of your upkeep': upkeep([{ op: 'call', fn: 'kroliz' }]) });
fx('kroliz', function* (g, ctx) {
  const mine = [...g.s.outside[ctx.ctrl], ...g.s.command.filter(id => g.s.objs[id].owner === ctx.ctrl)].filter(id => g.is(id, 'Conspiracy'));
  ctx.vars.plot = yield* g.pick(ctx.ctrl, mine, 0, 1, 'Copy a Conspiracy as an enchantment?', ctx.src);
  yield* run(g, [{ op: 'copyToken', of: 'plot', n: 1, mods: [{ setTypes: ['Enchantment'], fn: 'fromCommand' }] }], ctx);
});
fix('Kuraz, the Boiling Anger', { 'Other creatures have berserk': stat({ all: ['Creature'], other: true }, { kw: { berserk: 1, 'must attack': 1 } }), "Whenever a creature you don't control attacks": trig('attacks', { obj: THEIR('Creature') }, [{ op: 'berserk', on: 'event' }]) });
fx('eachInstead', function* (g, ctx) { for (const id of refs(g, 'target0', ctx)) { const item = g.s.stack.find(i => i.obj === id); if (item) item.vars.eachTarget = true; } });
fix('League Charm', { '• Discard your hand': spell([], [{ op: 'discard', all: true }, { op: 'draw', n: 4 }]), '• Change the text': spell([{ f: { ...IS, zone: 'stack' } }], [{ op: 'call', fn: 'eachInstead' }]), '• Upload 4': spell([], [{ op: 'upload', n: 4, times: 4 }]) });
/** A copy of a card that may be cast for a while. It disappears if it isn't. */
fx('copyToCast', function* (g, ctx, { from }) {
  for (const id of refs(g, from, ctx)) {
    const copy = g.add(g.s.objs[id].orig, ctx.ctrl, 'exile', { isCopy: true, seen: 3 });
    yield* run(g, [{ op: 'mayPlay', on: 'copy_', until: 'eot', lands: false }, { op: 'delay', at: { k: 'trig', on: 'step:upkeep' }, do: [{ op: 'call', fn: 'fade' }], text: 'The copy fades' }], { ...ctx, vars: { copy_: [copy] } });
  }
});
fx('fade', function* (g, ctx) { for (const id of refs(g, 'copy_', ctx)) if (g.s.objs[id]?.zone === 'exile') { g.s.exile = g.s.exile.filter(x => x !== id); g.s.objs[id].zone = 'gone'; g.s.objs[id].goneTurn = g.s.turn; g.touch(); } });
fx('randomCard', function* (g, ctx, { as, f = {} }) { const ids = g.s.zones.graveyard[ctx.ctrl].filter(id => !f.not || !g.is(id, f.not)); ctx.vars[as] = ids.length ? [ids[g.random(ids.length)]] : []; });
fix('Leave No Turn Unstoned', { 'At the beginning of your upkeep': upkeep([{ op: 'call', fn: 'randomCard', args: { as: 'chance' } }, { op: 'exile', on: 'chance' }, { op: 'call', fn: 'copyToCast', args: { from: 'exiled' } }]) });
fix('Leona, the Radiant Dawn', { "If it's neither day nor night": rule('asEnters', { do: [{ op: 'call', fn: 'firstDay', args: { to: 'day' } }] }), 'Whenever it becomes day': trig('became:day', undefined, [{ op: 'tap', all: THEIR('Creature') }]) });
const chefs = (g: Game, p: number) => [...g.controls(p, { all: ['Creature'] }), ...g.s.zones.hand[p].filter((id: number) => g.is(id, 'Creature'))];
fx('chooseChef', function* (g, ctx) { ctx.vars.chef = yield* g.pick(ctx.ctrl, chefs(g, ctx.ctrl), 1, 1, 'Choose a creature you control, or reveal one from your hand', ctx.src, 'power'); for (const id of ctx.vars.chef) if (g.s.objs[id].zone === 'hand') g.s.objs[id].seen = 3; }, (g, ctx) => chefs(g, ctx.ctrl).length > 0);
test('notChef', (_g, o, c) => !(c.vars.chef ?? []).includes(o.id));
const CHEF = keyword('additional', { kwCost: { fn: 'chooseChef' } }), chefPower = { v: 'power', of: 'chef' };
fix('Let Him Cook', { 'As an additional cost': CHEF, '~ deals damage equal': spell([], [{ op: 'damage', n: chefPower, all: { all: ['Creature'], fn: 'notChef' } }, { op: 'when', until: 'eot', trig: trig('dies', { fn: 'wasHit' }, [{ op: 'token', token: 'Food', n: 1 }], { text: 'Create a Food token.' }) }]) });
fix('Savage Clash', { 'As an additional cost': CHEF, '~ deals damage equal': spell([CREATURE], [{ op: 'damage', n: chefPower, to: 'target0' }, { op: 'if', cond: { var: 'excess' }, then: [{ op: 'damage', n: { v: 'var:excess' }, who: 'ctrl:target0' }] }]) });
const flow = (t: string[], ops: Op[], targets: TargetSpec[] = [], text = '') => trig('cast', { p: 'you', obj: { t, not: ['Creature'] } }, ops, { targets, text });
fix('Let the Aether Flow', { 'Whenever you cast a noncreature spell': [flow(['Artifact', 'Enchantment'], [{ op: 'draw', n: 1 }], [], 'Draw a card.'), flow(['Battle', 'Planeswalker'], [{ op: 'destroy', on: 'target0' }], [{ f: { not: ['Creature', 'Land'] } }], 'Destroy target noncreature, nonland permanent.'), flow(['Instant', 'Sorcery'], [{ op: 'counters', on: 'target0', kind: '+1/+1', n: 2 }], [{ f: MY('Creature') }], 'Put two +1/+1 counters on target creature you control.')], '• Artifact or enchantment': '', '• Battle or planeswalker': '', '• Instant or sorcery': '' });
fix('Leyline of Greed', { 'If this card is in your opening hand': rule('gameStart', { zone: 'hand', do: [{ op: 'may', prompt: 'Begin the game with Leyline of Greed on the battlefield?', do: [{ op: 'move', on: 'this', to: 'battlefield' }] }] }), 'Spells you cast cost {1} less': [rule('spellCost', { who: 'you', n: 1 }), rule('spellCost', { who: 'you', life: 1 })] });
/** Put cards that were just destroyed or sacrificed back onto the battlefield. */
fx('returnDead', function* (g, ctx, { from, ctrl }) { const ids = refs(g, from, ctx).map(id => g.follow(id)).filter(id => g.s.objs[id].zone === 'graveyard'); ctx.vars.it = yield* g.moveAll(ids, 'battlefield', { ctrl: ctrl === 'you' ? ctx.ctrl : undefined }); });
fix('Liminal Reverie', { 'If a nonland permanent entering': rule('triggerAgain', { when: { is: { e: 'enters' }, obj: { not: ['Land'] } } }), 'If a nonland permanent leaving': rule('triggerAgain', { when: { obj: { not: ['Land'] }, or: [{ is: { e: 'leaves' } }, { is: { e: 'dies' } }] } }), '{3}: Destroy target nonland permanent': act({ mana: '{3}' }, [{ op: 'destroy', on: 'target0' }, { op: 'call', fn: 'returnDead', args: { from: 'destroyed' } }], { targets: [{ f: { not: ['Land'] } }] }) });
fix('Literally Wedding Ring', { 'As you draft this card': draftOnly() });
fx('mirror', function* (g, ctx) {
  const [id] = refs(g, 'event', ctx);
  if (id === undefined || g.s.objs[id]?.zone !== 'stack') return;
  const { mv, types } = g.chars(id), p = g.s.objs[id].ctrl;
  if (!(yield* counter(g, id)) || !(yield* g.confirm(p, `Search for a card with mana value ${mv} of another type?`, ctx.src, 'search'))) return;
  const found = yield* g.pick(p, g.s.zones.library[p].filter(x => g.chars(x).mv === mv && !g.is(x, 'Land') && !g.chars(x).types.some(t => types.includes(t))), 0, 1, 'Search for a card to cast for free', ctx.src, 'search');
  const out = yield* g.moveAll(found, 'exile');
  g.shuffle(p);
  for (const x of out) if (yield* g.confirm(p, `Cast ${g.chars(x).name} without paying its mana cost?`, x, 'castFree')) yield* castFree(g, p, x);
});
fx('protectSpell', function* (g, ctx) { for (const id of refs(g, 'target0', ctx)) { const item = g.s.stack.find(i => i.obj === id); if (item) item.vars.uncounterable = true; } });
fix('Littjara Mirror-Orb', { 'Whenever a player casts a spell from their hand': trig('cast', { is: { from: 'hand' } }, [{ op: 'call', fn: 'mirror' }]), '{G}{U}, {T}': act({ mana: '{G}{U}', tap: true }, [{ op: 'call', fn: 'protectSpell' }], { targets: [{ f: { zone: 'stack' } }] }) });
test('tougher', (_g, _o, _c, ch) => ch.toughness > ch.power);
fix('Living Driveway', { 'Each creature you control with toughness': rule('byToughness', {}, { affects: { ...MY('Creature'), fn: 'tougher' } }) });
fix("Lorecrafter's Tutor", { 'Search your library': spell([], [{ op: 'search', n: 1, f: { any: [{ all: ['Enchantment'] }, { text: 'surveil' }, { text: 'mill' }] }, reveal: true, to: 'top' }]) });
fix('Lost Media Enthusiast', { Requiem: trig('gyChange', { p: 'you' }, [{ op: 'scry', n: { v: 'n' } }]), '{4}{W}': act({ mana: '{4}{W}' }, [{ op: 'exile', all: { zone: 'graveyard', fn: 'ofTargetPlayer' } }, { op: 'may', prompt: 'Return those cards to the graveyard?', do: [{ op: 'move', on: 'exiled', to: 'graveyard' }] }], { targets: [PLAYER] }) });
const permanent = (d: any) => d.types.some((t: string) => ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Land', 'Planeswalker'].includes(t));
num('lurrusDeck', (g, c) => deckOf(g, c).every(d => !permanent(d) || manaValue(d.cost) <= 2));
fix('Lurrus of the Dream-Den', { Companion: companion('lurrusDeck'), 'Once during each of your turns': rule('mayCast', { zone: 'graveyard', f: { t: ['Permanent'], not: ['Land'], mv: ['<=', 2] }, how: { name: 'Lurrus', once: 'lurrus' } }, { iff: { yourTurn: true } }) });
fx('giveCounter', function* (g, ctx, { kind, to }) { const [id] = refs(g, to, ctx); if (id !== undefined && g.s.objs[id].zone === 'battlefield' && g.removeCounters(ctx.src, kind, 1)) yield* g.addCounters(id, kind, 1); });
fix('Lushwater Monastery', { 'Graft Prowess 1': [rule('entersWith', { kind: 'prowess', n: 1 }), trig('enters', { obj: { all: ['Creature'], other: true } }, [{ op: 'may', prompt: 'Move a prowess counter onto that creature?', do: [{ op: 'call', fn: 'giveCounter', args: { kind: 'prowess', to: 'event' } }] }], { iff: { amt: [{ v: 'counters:prowess' }, '>', 0] } })] });
num('lutriDeck', (g, c) => { const names = deckOf(g, c).filter(d => !d.types.includes('Land')).map(d => d.name); return new Set(names).size === names.length; });
fix('Lutri, the Spellchaser', { Companion: companion('lutriDeck'), 'When ~ enters, if you cast it': trig('enters', { self: true, is: { cast: true } }, [{ op: 'copySpell', on: 'target0', n: 1 }], { targets: [{ f: { ...IS, zone: 'stack', ctrl: 'you' } }] }) });
fx('omit', function* (g, ctx) {
  const t = ctx.targets?.[0]?.[0];
  if (!t || !('p' in t)) return;
  const hand = [...g.s.zones.hand[t.p]], hide = yield* g.pick(t.p, hand, Math.min(2, hand.length), Math.min(2, hand.length), 'Choose two cards to keep hidden', ctx.src, 'keep'), shown = hand.filter(x => !hide.includes(x));
  for (const id of shown) g.s.objs[id].seen = 3;
  g.log(`${g.who(t.p)} reveals ${shown.map(id => g.chars(id).name).join(', ') || 'nothing'}`);
  yield* g.discard(t.p, yield* g.pick(ctx.ctrl, shown.filter(id => !g.is(id, 'Land')), 1, 1, 'Choose a card to discard', ctx.src, 'take'));
});
fix('Lying By Omission', { 'Target player reveals': spell([PLAYER], [{ op: 'call', fn: 'omit' }]) });

// ---- M ----
fix("Maestros' Totally Safe Hideout", { 'Land casualty 2': trig('enters', ETB, [{ op: 'may', cost: { sac: { f: { all: ['Creature'], pow: ['>=', 2] }, n: 1 } }, prompt: 'Sacrifice a creature with power 2 or greater to copy this land?', do: [{ op: 'copyToken', of: 'this', n: 1 }] }]) });
const respect = { v: 'counters:respect' };
fix('March of the Hollowed', { 'Creatures you control get': stat(MY('Creature'), { pt: [respect, respect] }), 'Your opponents respect you': rule('respect', { n: respect }) });
fix('Mardu Phoenix-Blessed', { 'When this creature enters or is put': [trig('enters', ETB, [{ op: 'surveil', n: 1 }]), trig('leaves', { self: true, is: { to: 'hand' } }, [{ op: 'surveil', n: 1 }])], 'You may cast this card from your graveyard': yardVersion('Dash {1}{R}{R}') });
const milled = (name: string, ok: (g: Game, id: number) => boolean) => num(name, (g, c) => (c.ev?.library ?? []).some((id: number) => ok(g, id)));
milled('milledCreature', (g, id) => g.is(id, 'Creature')); milled('milledOther', (g, id) => !g.is(id, 'Creature') && !g.is(id, 'Land'));
fix("Mat'Selesnya Loresinger", { 'Whenever one or more cards are put': [trig('gyIn', { p: 'you', fn: 'milledCreature' }, say('Create a 1/1 green Saproling creature token.'), { text: 'Create a Saproling.' }), trig('gyIn', { p: 'you', fn: 'milledOther' }, [{ op: 'token', token: 'Clue', n: 1 }], { text: 'Create a Clue.' }), trig('gyIn', { p: 'you', fn: 'milledLand' }, [{ op: 'token', token: 'Treasure', n: 1 }], { text: 'Create a Treasure.' })], '• Creature card': '', '• Noncreature, nonland': '', '• Land card': '' });
num('meanMv', (g, c) => { const ids = g.controls(c.ctrl, { not: ['Land'] }); return ids.length ? Math.ceil(mvSum(g, ids) / ids.length) : 0; });
fix('Mean Arithmetic', { 'You scry X': spell([], [{ op: 'set', as: 'mean', n: { fn: 'meanMv' } }, { op: 'scry', n: { v: 'var:mean' } }, { op: 'draw', n: 1 }, token(1, 'Fractal', 'Creature — Fractal', 'GU', 0, 0, [], { counters: { '+1/+1': { v: 'var:mean' } } })]) });
num('crewSize', (_g, c) => ((c.vars.spent ?? '').includes('U') ? 4 : 1));
fix('Meet the Crew', { 'When you cast this spell': trig('cast', ETB, [{ op: 'search', who: 'targetP0', may: true, n: 1, f: { name: 'The Usurper of House Dimir' }, reveal: true }], { ...SELF_CAST, targets: [PLAYER] }), 'Create a 1/1 blue and black': spell([], [token({ fn: 'crewSize' }, 'Rogue', 'Creature — Rogue', 'UB', 1, 1, [keyword('cant block'), keyword('cant be blocked')])]) });
fix('Memories of a Friend', { 'At the beginning of your end step': trig('step:end', { p: 'you' }, [{ op: 'copyToken', of: 'attached', n: 1, mods: [{ setTypes: ['Enchantment'] }] }]) });
fx('memoryLane', function* (g, ctx) {
  const order = [g.s.active, 1 - g.s.active], out: number[][] = [[], []];
  for (const p of order) { out[p] = yield* g.moveAll([...g.s.zones.hand[p]], 'exile'); for (const id of out[p]) { g.s.objs[id].seen = 1 << p; g.s.objs[id].facedown = 'exile'; } }
  for (const p of order) yield* g.draw(p, 7);
  yield* run(g, [{ op: 'delay', at: 'end', do: [{ op: 'discard', who: 'each', all: true }, { op: 'call', fn: 'remember' }], text: 'Discard your hand, then return the exiled cards.' }], { ...ctx, vars: { lane: out.flat() } });
});
fx('remember', function* (g, ctx) { yield* g.moveAll(refs(g, 'lane', ctx).filter(id => g.s.objs[id]?.zone === 'exile'), 'hand'); });
fix('Memory Car', { 'Whenever this Vehicle deals combat damage': trig('combatDamagePlayer', ETB, [{ op: 'call', fn: 'memoryLane' }]) });
fx('memorize', function* (g, ctx) {
  const o = g.s.objs[ctx.src], x = ctx.x ?? o.mem.x ?? 0, able = () => [...g.s.zones.hand[ctx.ctrl], ...g.s.zones.graveyard[ctx.ctrl]].filter(id => (g.is(id, 'Instant') || g.is(id, 'Sorcery')) && !picks.includes(id) && mvSum(g, [...picks, id]) <= x);
  const picks: number[] = [];
  while (picks.length < x) { const [id] = yield* g.pick(ctx.ctrl, able(), 0, 1, `Exile an instant or sorcery card (total mana value ${mvSum(g, picks)} of ${x})`, ctx.src, 'memorize'); if (id === undefined) break; picks.push(id); }
  (o.mem.exiled ??= []).push(...(yield* g.moveAll(picks, 'exile')));
});
fx('castExiledCopies', function* (g, ctx) { for (const id of g.s.objs[ctx.src].mem.exiled ?? []) if (g.s.objs[id]?.zone === 'exile' && !g.is(id, 'Land') && (yield* g.confirm(ctx.ctrl, `Cast a copy of ${g.chars(id).name}?`, id, 'castFree'))) yield* castCopy(g, ctx.ctrl, id); });
fix('Memorydra', { 'When this creature enters': trig('enters', ETB, [{ op: 'call', fn: 'memorize' }]), '{2}, Sacrifice this creature': act({ mana: '{2}', sacThis: true }, [{ op: 'call', fn: 'castExiledCopies' }]) });
fix('Microscope', { '{T}: Target permanent card': act({ tap: true }, [{ op: 'mod', on: 'target0', mod: { addTypes: ['Creature'], addSubs: ['Germ'], addColors: 'B', setPT: [0, 0] }, until: 'eot' }], { targets: [{ f: { all: ['Permanent'], zone: 'graveyard' } }] }) });
fx('mindIf', function* (g, ctx) {
  const t = ctx.targets?.[0]?.[0];
  if (!t || !('p' in t)) return;
  let hidden = [...g.s.zones.hand[t.p]];
  while (hidden.length) {
    const [id] = yield* g.pick(t.p, hidden, 1, 1, 'Reveal a card from your hand', ctx.src, 'discard');
    hidden = hidden.filter(x => x !== id); g.s.objs[id].seen = 3; g.log(`${g.who(t.p)} reveals ${g.chars(id).name}`);
    if (yield* g.confirm(ctx.ctrl, `Have them discard ${g.chars(id).name}? If not, they reveal another card.`, id, 'take')) { yield* g.discard(t.p, [id]); return; }
  }
});
fix('Mind If I Do', { 'Target player reveals': spell([PLAYER], [{ op: 'call', fn: 'mindIf' }]) });
fx('mindMatter', function* (g, ctx) { const top = g.s.zones.library[ctx.ctrl].slice(0, 5), [hand, yard] = yield* twoPiles(g, ctx, ctx.ctrl, 1 - ctx.ctrl, top, 'giveHand'); yield* g.moveAll(hand, 'hand', { seen: 3 }); const gone = yield* g.moveAll(yard, 'graveyard'); yield* run(g, [{ op: 'upload', n: 4, times: gone.length }], ctx); });
fix('Mind or Matter', { 'Reveal the top five cards': spell([], [{ op: 'call', fn: 'mindMatter' }]) });
fix('Mindclogger', { 'Your opponents reveal each card': [rule('revealDraws'), trig('draw', { p: 'opp', obj: { name: 'Confusion' } }, [{ op: 'lose', who: 'event.p', n: 5 }])] });
const boo: Op[] = [{ op: 'token', token: 'Boo', n: 1 }];
num('hamster', (g, c) => refs(g, 'sacrificed', c).some(id => g.chars(id).subs.includes('Hamster')));
fix('Minsc & Boo, Timeless Heroes', { 'When ~ enters and at': [trig('enters', ETB, boo, { optional: true, text: 'Create Boo.' }), upkeep(boo, { optional: true, text: 'Create Boo.' })], '+1:': act({ loyalty: 1 }, [{ op: 'counters', on: 'target0', kind: '+1/+1', n: 3 }], { loyalty: true, targets: [upTo(1, { all: ['Creature'], any: [{ kw: 'trample' }, { kw: 'haste' }] })] }),
  '-2:': act({ loyalty: -2 }, [{ op: 'sacrifice', f: { all: ['Creature'] }, n: 1 }, { op: 'if', cond: { var: 'sacrificed' }, then: [{ op: 'reflex', targets: [ANY], do: [{ op: 'damage', n: { v: 'power', of: 'sacrificed' }, to: 'target0' }, { op: 'if', cond: { fn: 'hamster' }, then: [{ op: 'draw', n: { v: 'power', of: 'sacrificed' } }] }] }] }], { loyalty: true }), '~ can be your commander': rule('canBeCommander') });
fix('Misted Away', { 'Exile target creature': spell([CREATURE], [{ op: 'modes', modes: [{ text: 'Return it now', do: [{ op: 'blink', on: 'target0' }] }, { text: 'Return it at the beginning of the next end step', do: [{ op: 'blink', on: 'target0', at: 'end' }] }] }]) });
fx('mashTwo', function* (g, ctx) { yield* g.combine([...refs(g, 'target0', ctx), ...refs(g, 'target1', ctx)], { ctrl: ctx.ctrl }); });
fix('Monster Mash', { 'Put target custom': spell([{ f: { ...YARD('Creature'), custom: true } }, { f: { ...YARD('Creature'), custom: false } }], [{ op: 'call', fn: 'mashTwo' }]) });
fix('Moonfilch', { "Your opponents can't tap lands": rule('noLandMana', {}, { zone: 'stack' }), 'Until end of turn, you may tap': spell([], [{ op: 'rule', rule: 'tapTheirLands', until: 'eot' }, { op: 'rule', rule: 'noLandMana', until: 'eot' }, { op: 'if', cond: { fn: 'secondOfName' }, then: [{ op: 'untap', all: THEIR('Land') }] }]) });
num('earlyTurn', (g, c) => g.s.active === c.ctrl && (g.s.players[c.ctrl].game.turns ?? 0) <= 3);
fix('Moonlit Lotus', { "You can't cast this spell during": rule('cantCast', { who: 'you', f: { ref: 'this' } }, { zone: 'hand', iff: { fn: 'earlyTurn' } }) });
fx('dredge', function* (g, ctx, { n }) {
  const p = ctx.ctrl, me = g.s.players[p];
  if (me.turn.dredged || g.s.zones.library[p].length < n || !g.s.zones.graveyard[p].length) return;
  const [id] = yield* g.pick(p, [...g.s.zones.graveyard[p]], 0, 1, `Dredge: mill ${n} and return a card instead of drawing?`, ctx.src, 'dredge');
  if (id === undefined) return;
  me.turn.dredged = 1; me.game.drewElse = true;
  yield* g.mill(p, n); yield* g.move(id, 'hand', { seen: 3 });
});
fix('Mosaic of Past Unburied', { 'Cards in your graveyard have dredge': rule('insteadOfDraw', { may: true, do: [{ op: 'call', fn: 'dredge', args: { n: 2 } }] }), 'You may dredge only once': '', 'Instant and sorcery cards you own': rule('spellsAreLessons') });
num('paws4', (g, c) => Math.floor(g.controls.length ? g.s.zones.graveyard[c.ctrl].filter(id => g.is(id, 'Creature')).length / 4 : 0));
fx('mourn', function* (g, ctx) {
  const all = refs(g, 'target0', ctx), paws = g.s.zones.graveyard[ctx.ctrl].filter(id => g.is(id, 'Creature')).length, most = Math.max(0, Math.floor((paws - 4 * all.length) / 2));
  const n = yield* g.number(ctx.ctrl, 0, most, 'Draw how many cards ({P}{P} each)?', ctx.src);
  yield* g.draw(ctx.ctrl, n); yield* g.moveAll(all, 'battlefield', { ctrl: ctx.ctrl });
});
fix('Mourn a Friend', { 'Choose up to X {P}': spell([upTo({ fn: 'paws4' }, YARD('Creature'), { note: 'Return which creatures ({P}{P}{P}{P} each)?' })], [{ op: 'call', fn: 'mourn' }]), '{P}{P}: Draw': '', '{P}{P}{P}{P}: Return': '' });
fix('Mox Amethyst', { 'Adds one mana of any color': act({ tap: true }, [{ op: 'mana', any: true, n: 1 }], { mana: true, iff: { amt: [{ v: 'turn:attacked' }, '>', 0] } }) });
fix('Moxithopter', { '{T}: Add {C}': act({ tap: true }, [{ op: 'mana', options: [['C']] }, { op: 'if', cond: { not: { this: { all: ['Creature'] } } }, then: [{ op: 'counters', on: 'this', kind: 'stun', n: 1 }] }], { mana: true }) });
const VEHICLE = { name: 'Vehicle', type: 'Artifact — Vehicle', colors: [], power: '3', toughness: '2', abilities: [...CHARIOT.abilities.filter(a => a.key === 'crew')] };
const PERKS: [string, Op][] = [['Gift an Island', { op: 'token', who: 'opp', n: 1, token: { name: 'Island', type: 'Basic Land — Island', colors: [] } }], ['Gift a Vehicle', { op: 'token', who: 'opp', n: 1, token: VEHICLE }], ['Gift two Treasures', { op: 'token', who: 'opp', n: 2, token: 'Treasure' }]];
const thanks: Op[] = [{ op: 'token', token: 'Treasure', n: 1 }, token(2, 'Subscriber', 'Creature — Subscriber', '', 1, 1, [keyword('haste')])];
fix('MrBeast', { '~ is gifting tokens': trig('enters', ETB, [{ op: 'modes', min: 0, max: 3, modes: PERKS.map(([text, op]) => ({ text: `${text} (you get a Treasure and two Subscribers)`, do: [op, ...thanks] })) }]), 'Gift an Island': '', 'Gift a Vehicle': '', 'Gift two Treasures': '', 'For each gift': '' });
fix('Muddle with Existence', { '• Until end of turn, cards': spell([], [{ op: 'rule', rule: 'cantLeaveExile', until: 'eot' }]), '• Exile target artifact or enchantment': spell([{ f: { t: ['Artifact', 'Enchantment'] } }], [{ op: 'blink', on: 'target0' }]) });
fx('mulligan', function* (g, ctx) {
  const p = ctx.ctrl, n = (g.s.players[p].game.mulligans = (g.s.players[p].game.mulligans ?? 0) + 1);
  yield* g.moveAll([...g.s.zones.hand[p]], 'library'); g.shuffle(p);
  yield* g.moveAll(g.s.zones.library[p].slice(0, 7), 'hand');
  const back = Math.min(n, g.s.zones.hand[p].length);
  yield* g.moveAll(yield* g.pick(p, [...g.s.zones.hand[p]], back, back, `Put ${back} card${back > 1 ? 's' : ''} on the bottom`, ctx.src, 'bottom'), 'library', { bottom: true });
});
fix('Mulligan', { '~.': spell([], [{ op: 'call', fn: 'mulligan' }]) });
test('vanilla', (_g, _o, _c, ch) => ch.types.includes('Creature') && !ch.abilities.length && !Object.values(ch.kw).some(n => n > 0));
const PLAIN = { ctrl: 'you' as const, any: [{ fn: 'vanilla' }, { all: ['Artifact'], other: true }] };
fix('Muraganda Terra-Sphere', { 'When this Vehicle enters': trig('enters', ETB, [{ op: 'draw', n: { count: PLAIN } }]), 'Whenever this Vehicle attacks': trig('attacks', ETB, [{ op: 'untap', all: PLAIN }]) });

// ---- N ----
test('threatensMe', (g, o, c) => o.zone === 'stack' && !!g.s.stack.find((i: any) => i.obj === o.id)?.targets.flat().some((t: any) => ('p' in t ? t.p === c.ctrl : 'o' in t && g.s.objs[t.o].ctrl === c.ctrl && g.s.objs[t.o].zone === 'battlefield')));
fix('Natural Disagreement', { '• Counter target spell that targets you': spell([{ f: { zone: 'stack', fn: 'threatensMe' } }], [{ op: 'counter', on: 'target0' }]), '• Counter target activated': spell([{ f: { fn: 'stackAbility' } }], [{ op: 'counterAbility' }]), '• Counter target instant or sorcery': spell([{ f: { ...IS, zone: 'stack', ctrl: 'opp', any: [{ text: 'sacrifice' }, { text: 'discard' }] } }], [{ op: 'counter', on: 'target0' }]) });
fix('Necrogenic Face-Gear', { 'Whenever equipped creature dies': { ...trig('dies', { attached: true }, []), choose: { min: 1, max: 1 }, modes: [{ text: 'Lose 2 life, then draw two cards', do: [{ op: 'lose', n: 2 }, { op: 'draw', n: 2 }] }, { text: 'Lose 2 life, then return an artifact card to your hand', targets: [{ f: YARD('Artifact') }], do: [{ op: 'lose', n: 2 }, { op: 'move', on: 'target0', to: 'hand' }] }] }, '• Draw two cards': '', '• Return target artifact card': '' });
fix('New Phyrexia', { 'Whenever you tap an artifact for mana': trig('tapForMana', { p: 'you', obj: { all: ['Artifact'] } }, [{ op: 'mana', any: true, n: 1 }, { op: 'lose', n: 1 }, { op: 'playerCounters', kind: 'poison', n: 1 }], { mana: true }) });
const HUES = ['White', 'Blue', 'Black', 'Red', 'Green'];
fx('fireworks', function* (g, ctx, { n }) {
  const count = n ?? (ctx.vars.how === 'Spectacle' ? ctx.x ?? 0 : 3);
  for (let i = 0; i < count; i++) yield* run(g, [{ op: 'token', token: `${HUES[yield* g.option(ctx.ctrl, HUES, `Firework ${i + 1} of ${count}: choose a color`, ctx.src)]} Fireworks`, n: 1, tapped: true }], ctx);
});
fix('Night to Remember', { 'Create three tapped Firework': spell([], [{ op: 'call', fn: 'fireworks' }, { op: 'draw', n: 1 }]), 'Draw a card': '' });
test('sharesColorWithSrc', (g, _o, c, ch) => [...g.chars(c.src).colors].some(x => ch.colors.includes(x)));
fix('Nightmare Halls', { 'Rather than pay the mana cost': rule('mayCast', { zone: 'hand', anyone: true, how: { name: 'Nightmare Halls', cost: { discard: { f: { other: true, fn: 'sharesColorWithSrc' }, n: 1 } } } }) });
num('teamPower', (g, c) => g.controls(c.ctrl, { all: ['Creature'] }).reduce((t, id) => t + Math.max(0, g.chars(id).power), 0));
fx('destroyUpTo', function* (g, ctx, { from, mv }) { let left = HANDLERS && mvLimit(g, ctx, mv); const ids = refs(g, from, ctx).filter(id => { const v = g.chars(id).mv; if (v > left) return false; left -= v; return true; }); yield* g.destroy(ids); });
const mvLimit = (g: Game, ctx: any, mv: string): number => (mv === 'teamPower' ? g.controls(ctx.ctrl, { all: ['Creature'] }).reduce((t, id) => t + Math.max(0, g.chars(id).power), 0) : 0);
const river = [{ text: 'Create two 1/1 blue Merfolk creature tokens with hexproof.', do: say('Create two 1/1 blue Merfolk creature tokens with hexproof.') }, { text: 'Put a +1/+1 counter on each of up to two target creatures.', targets: [upTo(2, { all: ['Creature'] })], do: [{ op: 'counters', on: 'target0', kind: '+1/+1', n: 1 }] }, { text: 'Destroy any number of target artifacts and/or enchantments with total mana value up to the total power of your creatures.', targets: [upTo(99, { t: ['Artifact', 'Enchantment'], mv: ['<=', { fn: 'teamPower' }] })], do: [{ op: 'call', fn: 'destroyUpTo', args: { from: 'target0', mv: 'teamPower' } }] }];
fix("Nine River's Defense", { 'Choose one. If {U}{U}': [{ k: 'spell', modes: river, choose: { min: 1, max: 1 } }, { k: 'spell', modes: river, choose: { min: 2, max: 2 }, args: { how: 'Two modes' } }, keyword('alternative', { args: { how: { name: 'Two modes', cost: { mana: '{U}{U}{G}' } } } })], '• Create two 1/1 blue': '', '• Put a +1/+1 counter': '', '• Destroy any number': '' });
num('enteredNow', (g, c) => g.s.objs[c.src]?.zone === 'battlefield' && g.s.objs[c.src].since === g.s.turn);
fix('Ninjas of Starry Nights', { 'Whenever this creature deals combat damage': trig('combatDamagePlayer', ETB, [{ op: 'exile', on: 'target0' }, { op: 'mayPlay', on: 'exiled', until: 'eot', lands: false, how: { name: 'Starry Nights', kw: ['cipher'] } }, { op: 'if', cond: { fn: 'enteredNow' }, then: [{ op: 'mayPlay', on: 'exiled', until: 'eot', lands: false, how: { name: 'Starry Nights (life)', kw: ['cipher'], cost: { life: { v: 'mv' } } } }] }], { targets: [{ f: { ...IS, zone: 'graveyard' } }] }) });
fix('Niro, Ascetic Judge', { "At the beginning of each player's upkeep": trig('step:upkeep', undefined, [{ op: 'tax', who: 'active', n: 1 }]), 'Whenever a player pays mana for tax': trig('paidForced', undefined, [{ op: 'draw', who: 'event.p', n: { v: 'n' } }]) });
const ROSES = ['Blood', 'Clue', 'Food', 'Junk', 'Map', 'Scroll', 'Spike', 'Treasure'];
fx('rose', function* (g, ctx) { const mem = g.s.objs[ctx.src].mem, i = mem.rose ?? 0; mem.rose = i + 1; yield* run(g, i < ROSES.length ? [{ op: 'token', token: ROSES[i], n: 1 }] : [{ op: 'loseGame', why: 'No Rose Without Thorns' }], ctx); });
fix('No Rose Without Thorns', { 'At the beginning of your upkeep': upkeep([{ op: 'lose', n: 1 }, { op: 'call', fn: 'rose' }]), '[Blood, Clue': '' });
fix('Not Myself Lately', { 'You may cast this spell transformed': [rule('castEitherSide'), spell([], [{ op: 'draw', n: 3 }])] });
const recall = trig('attacks', ETB, [{ op: 'pick', from: 'mem.exiled', f: { fn: 'inExile' }, n: 1, may: true, as: 'free', prompt: 'Cast the card exiled with it without paying its mana cost?', why: 'castFree' }, { op: 'castFree', on: 'free' }], { text: 'Whenever this token attacks, you may cast the card exiled with it without paying its mana cost.' });
fx('forgotten', function* (g, ctx) { for (const id of g.s.zones.graveyard[ctx.ctrl].filter(x => g.is(x, 'Instant') || g.is(x, 'Sorcery'))) { const now = yield* g.move(id, 'exile'); yield* run(g, [token(1, 'Spirit', 'Creature — Spirit', 'RW', 3, 2, [recall])], ctx); for (const t of refs(g, 'made', ctx)) g.s.objs[t].mem.exiled = [now]; } });
fix('Nothing is Truly Forgotten', { 'For each instant and sorcery card': spell([], [{ op: 'call', fn: 'forgotten' }]) });
const nourish = upkeep([{ op: 'move', on: 'target0', to: 'hand' }], { targets: [{ f: YARD('Creature') }], text: 'At the beginning of your upkeep, return target creature card from your graveyard to your hand.' });
fix('Nourishment for the Puppet', { 'Create a [4/6]': [spell([], [token(1, 'Nourisher', 'Artifact Creature — Treefolk Horror', 'G', 4, 6, [nourish])]), { ...spell([], [{ op: 'token', n: 1, token: { name: 'Nourisher', type: 'Artifact', colors: ['G'], abilities: [nourish] } }]), args: { how: 'Cleave' } }] });
fix('Nyxification', { 'Creatures you control are enchantments': [stat(MY('Creature'), { addTypes: ['Enchantment'] }), rule('cardsAre', { f: { all: ['Creature'], owner: 'you' }, mod: { addTypes: ['Enchantment'] } })], '{2}{U}: Target enchantment': act({ mana: '{2}{U}' }, [{ op: 'mod', on: 'target0', mod: { addTypes: ['Creature'], setPT: [{ v: 'mv', of: 'target0' }, { v: 'mv', of: 'target0' }] }, until: 'eot' }], { targets: [{ f: { all: ['Enchantment'] } }] }) });

// ---- O ----
const TYPES6 = ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Land', 'Planeswalker'], wreck = [{ op: 'destroy', on: TYPES6.map((_, i) => `target${i}`) }], six = { targets: TYPES6.map(t => upTo(1, { all: [t] }, { note: `Destroy up to one ${t.toLowerCase()}` })) };
const big = 'Spells you cast with mana value 6 or greater cost {1} less to cast.';
fix('Obliteration Titan', { '{R}{G}, Reveal this card': act({ mana: '{R}{G}', reveal: true }, [{ op: 'emblem', text: big, abilities: [rule('spellCost', { who: 'you', f: { mv: ['>=', 6] }, n: 1 }, { text: big })] }], { zone: 'hand' }), 'When this creature enters or leaves': [trig('enters', ETB, wreck, six), trig('leaves', ETB, wreck, six)] });
num('oboshDeck', (g, c) => deckOf(g, c).every(d => d.types.includes('Land') || manaValue(d.cost) % 2 === 1));
fix('Obosh, the Preypiercer', { Companion: companion('oboshDeck'), 'If a source you control with an odd': rule('damageTimes', { f: { mv: ['odd', 0] }, n: 2 }) });
fix('Obscura Influencer', { 'Bestow {3}{U} or {W}{B}': [...line('Bestow {3}{U}', ''), ...line('Bestow {W}{B}', '').filter(a => a.kw === 'alternative')], 'At the beginning of combat': trig('step:combat', { p: 'you' }, [{ op: 'connive', on: 'this' }, { op: 'connive', on: 'attached' }]) });
const SKILLS = ['flying', 'first strike', 'double strike', 'deathtouch', 'haste', 'hexproof', 'indestructible', 'lifelink', 'menace', 'reach', 'trample', 'vigilance'];
fix('Odric, Redeemed Cathar', { 'Whenever ~ attacks': trig('attacks', ETB, [{ op: 'move', on: SKILLS.map((_, i) => `target${i}`), to: 'battlefield', tapped: true, attacking: true, later: { at: 'end', do: [{ op: 'sacrifice', on: 'it' }] } }], { targets: SKILLS.map(kw => upTo(1, { ...YARD('Creature'), kw }, { note: `Return a creature with ${kw}` })) }) });
const mercenary = token(1, 'Mercenary', 'Creature — Mercenary', 'R', 1, 1, [act({ tap: true }, [{ op: 'mod', on: 'target0', mod: { pt: [1, 0] }, until: 'eot' }], { sorcery: true, targets: [{ f: MY('Creature') }], text: '{T}: Target creature you control gets +1/+0 until end of turn. Activate only as a sorcery.' })]);
fx('bride', function* (g, ctx) {
  const mem = g.s.objs[ctx.src].mem, used: string[] = mem.bride?.turn === g.s.turn ? mem.bride.used : [], left = ['Blood', 'Treasure', 'Mercenary'].filter(x => !used.includes(x));
  if (!left.length) return;
  const pick = left[yield* g.option(ctx.ctrl, left, 'Create which token?', ctx.src)];
  mem.bride = { turn: g.s.turn, used: [...used, pick] };
  yield* run(g, [pick === 'Mercenary' ? mercenary : { op: 'token', token: pick, n: 1 }], ctx);
});
fix('Olivia, the Bride', { 'Whenever you commit a crime': trig('crime', { p: 'you' }, [{ op: 'call', fn: 'bride' }]) });
fx('ondori', function* (g, ctx) {
  let n = 0, hit: number | undefined;
  while (hit === undefined && g.s.zones.library[ctx.ctrl].length) { const [id] = yield* g.mill(ctx.ctrl, 1); if (id === undefined) { n++; continue; } n++; if (g.is(id, 'Enchantment')) hit = id; }
  yield* run(g, [{ op: 'token', token: 'Treasure', n, tapped: true }], ctx);
  if (hit !== undefined) yield* g.move(hit, 'hand', { seen: 3 });
});
fix('Ondori Shogun', { 'Whenever this creature attacks alone': trig('attackAlone', ETB, [{ op: 'call', fn: 'ondori' }]) });
num('orgleDeck', (g, c) => { const d = deckOf(g, c).filter(x => !x.types.includes('Land')); return d.filter(x => x.types.includes('Creature')).length * 2 === d.length; });
fix('Orgle, the Slippery', { Companion: companion('orgleDeck') });
num('oruDeck', (g, c) => { const mvs = new Set(deckOf(g, c).map(d => manaValue(d.cost))); return [1, 2, 3, 4, 5, 6].every(n => mvs.has(n)); });
fix('Oru, Reality Redefined', { Companion: companion('oruDeck'), 'Spells you cast have flash': rule('flashFor', { f: {} }), 'You may cast nonland permanents': rule('mayCast', { zone: 'battlefield', anyOwner: true, f: { ctrl: 'you', not: ['Land'] }, how: { name: 'Recast' } }) });
fx('forage', function* (g, ctx) {
  const yard = g.s.zones.graveyard[ctx.ctrl].filter(id => id !== ctx.src), food = g.controls(ctx.ctrl, { all: ['Food'] });
  const ways = [...(yard.length >= 3 ? ['Exile three cards from your graveyard'] : []), ...(food.length ? ['Sacrifice a Food'] : [])];
  if (!ways.length) throw new Cancel();
  if (ways[yield* g.option(ctx.ctrl, ways, 'Forage', ctx.src)].startsWith('Exile')) yield* g.moveAll(yield* g.pick(ctx.ctrl, yard, 3, 3, 'Exile three cards', ctx.src, 'exileYard'), 'exile');
  else yield* g.sacrifice(ctx.ctrl, yield* g.pick(ctx.ctrl, food, 1, 1, 'Sacrifice a Food', ctx.src, 'sacrifice'));
}, (g, ctx) => g.s.zones.graveyard[ctx.ctrl].filter(id => id !== ctx.src).length >= 3 || g.controls(ctx.ctrl, { all: ['Food'] }).length > 0);
fix('Osteomancer Adept', { '{T}: Until end of turn': act({ tap: true }, [{ op: 'rule', rule: 'mayCast', until: 'eot', args: { zone: 'graveyard', f: { all: ['Creature'] }, how: { name: 'Forage', extra: { fn: 'forage' }, counters: { finality: 1 } } } }]) });

// ---- P ----
const orLose = (mana: string): Op => ({ op: 'delay', at: 'upkeep', do: [{ op: 'unless', cost: { mana }, prompt: `Pay ${mana} or lose the game`, do: [{ op: 'loseGame', why: 'an unpaid pact' }] }], text: `Pay ${mana} or lose the game.` });
fix('Pact of Abundance', { 'Until end of turn, whenever you cast a spell': spell([], [{ op: 'when', until: 'eot', trig: trig('cast', { p: 'you' }, [{ op: 'draw', n: 1 }, { op: 'pick', f: { all: ['Land'], zone: 'hand', owner: 'you' }, n: 1, may: true, as: 'put', prompt: 'Put a land onto the battlefield?' }, { op: 'move', on: 'put', to: 'battlefield' }], { text: 'Draw a card, then you may put a land onto the battlefield.' }) }, orLose('{4}{G}{U}')]), 'At the beginning of your next upkeep': '' });
fix('Paranormal Conspiracist', { "Each enchantment card you own that isn't": rule('cardsAre', { f: { all: ['Enchantment'], owner: 'you' }, mod: { grant: [keyword('madness')] } }) });
fix('Parting Tears', { 'Counter target spell unless': spell([{ f: { zone: 'stack' } }], [{ op: 'unless', who: 'ctrl:target0', cost: { mana: '{3}', waterbend: true }, prompt: 'Waterbend {3} to save your spell?', do: [{ op: 'counter', on: 'target0' }] }, { op: 'draw', n: 1 }]), 'Draw a card': '' });
fix('Present', { 'After this main phase': spell([], [{ op: 'extraPhase', now: true, steps: ['upkeep'] }]) });
/** Draw a card from an opponent's library. From then on it is treated as your card, so that it can go to your hand. */
fx('drawTheirs', function* (g, ctx) {
  const [id] = g.s.zones.library[1 - ctx.ctrl], out = id === undefined ? undefined : yield* g.move(id, 'exile');
  if (out === undefined) return;
  g.s.objs[out].owner = g.s.objs[out].ctrl = ctx.ctrl;
  yield* g.move(out, 'hand', { seen: 1 << ctx.ctrl });
});
const swindle: Op[] = [{ op: 'may', prompt: "Draw a card from each player's library?", do: [{ op: 'draw', n: 1 }, { op: 'call', fn: 'drawTheirs' }] }];
fix('Phantasmal Scoundrel', { 'Whenever this creature dies or deals': [trig('dies', ETB, swindle), trig('combatDamagePlayer', ETB, swindle)] });
fix('Underworld’s Heist', { 'Target player mills four': spell([PLAYER], [{ op: 'mill', who: 'targetP0', n: 4 }, { op: 'pick', f: { zone: 'graveyard', fn: 'ofTargetPlayer' }, n: 1, as: 'loot_', prompt: 'Exile a card; you may play it', why: 'search' }, { op: 'exile', on: 'loot_' }, { op: 'mayPlay', on: 'exiled', until: 'game', how: { anyColor: true } }]) });
fx('castAdventure', function* (g, ctx) { const key = g.def(g.s.objs[ctx.src].orig).parts?.[0]?.key; if (key) yield* castCopy(g, ctx.ctrl, ctx.src, { defs: [key] }); });
fix('Phenax, First to Escape', { 'Whenever ~ deals combat damage': trig('combatDamagePlayer', ETB, [{ op: 'call', fn: 'castAdventure' }], { optional: true }) });
fx('stealText', function* (g, ctx) {
  for (const id of refs(g, 'target0', ctx)) {
    const abilities = g.s.objs[id].defs.flatMap(k => g.def(k).abilities);
    g.effect({ src: ctx.src, ctrl: ctx.ctrl, until: 'game', objs: [id], mod: { loseAll: true } });
    g.effect({ src: ctx.src, ctrl: ctx.ctrl, until: 'game', objs: [ctx.src], mod: { grant: abilities } });
  }
});
fix('Phoebe, Head of S.N.E.A.K.', { "~ can't be blocked by creatures with flavor": rule('cantBeBlockedBy', { f: { flavor: true } }, { affects: { ref: 'this' } }), '{2}{U}{B}': act({ mana: '{2}{U}{B}' }, [{ op: 'call', fn: 'stealText' }], { targets: [{ f: { all: ['Creature'], other: true } }] }) });
fix('Phylon Rumalos MK. 1', { 'At the beginning of your end step': trig('step:end', { p: 'you' }, [{ op: 'if', cond: { this: { tapped: false } }, then: [{ op: 'counters', on: 'target0', kind: '+1/+1', n: 1 }], else: [{ op: 'draw', who: 'each', n: 1 }] }], { targets: [upTo(1, { ...MY('Creature'), other: true })] }) });
fix('Phyrexian Interpreter', { 'Sacrifice an artifact': act({ sac: { f: { all: ['Artifact'] }, n: 1 } }, [{ op: 'untap', on: 'this' }, { op: 'counters', on: 'this', kind: 'toxic 2', n: 1 }]) });
fx('minion', function* (g, ctx, { mv }) { const keys = [...defs.values()].filter(d => d.key.startsWith('card:') && !d.key.includes('#') && !d.isBack && d.types.includes('Creature') && d.cost && manaValue(d.cost) === mv).map(d => d.key); yield* g.createTokens(ctx.ctrl, keys[g.random(keys.length)], 1); });
fix('Piloted Shredder', { 'When this artifact dies': trig('dies', ETB, [{ op: 'call', fn: 'minion', args: { mv: 2 } }]) });
const TOPPINGS = ['Cheese', 'Dough', 'Tomato'], toppings = (g: Game, p: number) => TOPPINGS.map(t => g.controls(p).find((id: number) => g.chars(id).name === t));
fx('bake', function* (g, ctx) { yield* g.sacrifice(ctx.ctrl, toppings(g, ctx.ctrl).filter((x): x is number => x !== undefined)); }, (g, ctx) => toppings(g, ctx.ctrl).every(x => x !== undefined));
fix('Pizza Oven', { '{T}: Create a Food token': act({ tap: true }, [{ op: 'modes', modes: TOPPINGS.map(t => ({ text: t, do: [{ op: 'token', token: t, n: 1 }] })) }]), '{2/R}, {T}, Sacrifice': act({ mana: '{2/R}', tap: true, fn: 'bake' }, [{ op: 'token', token: 'Pizza', n: 1 }]) });
fix('Planar Geomendesis', { 'At the beginning of your upkeep': upkeep([{ op: 'if', cond: { amt: [{ count: THEIR('Land') }, '>', { count: MY('Land') }] }, then: say('Create a 1/1 green Plains Dryad land creature token.'), else: [{ op: 'surveil', n: 1 }] }]) });
fix('Plesiosplash', { 'You may cast this card from your graveyard': yardVersion('Evoke {2}{R}') });
num('noncreatureBefore', (g, c) => (g.s.players[c.ctrl].turn.castList ?? []).filter((x: any) => !x.types.includes('Creature')).length);
fix('Pod 042, Tactical Support Unit', { 'Each noncreature spell you cast': rule('spellCost', { who: 'you', f: { not: ['Creature'] }, n: { fn: 'noncreatureBefore' } }) });
fx('endure', function* (g, ctx, { n, on }) { for (const id of refs(g, on, ctx)) if ((yield* g.option(ctx.ctrl, [`${n} +1/+1 counter${n > 1 ? 's' : ''}`, `A ${n}/${n} white Spirit`], 'Endure', id)) === 0) yield* g.addCounters(id, '+1/+1', n); else yield* run(g, [token(1, 'Spirit', 'Creature — Spirit', 'W', n, n)], ctx); });
fx('podium', function* (g, ctx) {
  let n = 0;
  for (const id of g.controls(ctx.ctrl, { all: ['Creature'] })) for (const [kind, k] of Object.entries(g.s.objs[id].counters)) { const off = yield* g.number(ctx.ctrl, 0, k, `Remove how many ${kind} counters from ${g.chars(id).name}?`, ctx.src); n += g.removeCounters(id, kind, off); }
  const toks = g.controls(ctx.ctrl, { token: true });
  n += (yield* g.sacrifice(ctx.ctrl, yield* g.pick(ctx.ctrl, toks, 0, toks.length, 'Sacrifice any number of tokens', ctx.src, 'sacrificeMore'))).length;
  ctx.vars.podium = n;
}, () => true);
fix('Podium of the Ancestors', { '{T}: Target creature you control endures': act({ tap: true }, [{ op: 'call', fn: 'endure', args: { n: 1, on: 'target0' } }], { targets: [{ f: MY('Creature') }] }), '{T}, Remove any number': act({ tap: true, fn: 'podium' }, [{ op: 'search', n: 1, f: { all: ['Creature'], mv: ['<=', { v: 'var:podium' }] }, to: 'battlefield' }], { sorcery: true }) });
fx('gun', function* (g, ctx) { for (const id of refs(g, 'target0', ctx)) for (let shots = 0; shots < 200 && g.s.objs[id].zone === 'battlefield'; shots++) { const hp = g.s.objs[id].damage ?? 0; yield* g.damage([{ src: ctx.src, to: { o: id }, n: 1 }]); yield* g.stateBased(); if (g.kw(id, 'indestructible') || (g.s.objs[id].zone === 'battlefield' && (g.s.objs[id].damage ?? 0) === hp && shots > 20)) break; } });
fix('Power Word: Gun', { 'You repeatedly shot': spell([CREATURE], [{ op: 'call', fn: 'gun' }]) });
num('overcrewed', (g, c) => (c.ev?.by ?? []).reduce((t: number, id: number) => t + Math.max(0, g.chars(id).power), 0) > 3);
// A "race" is tracked with a toy. Here the Vehicle wins one by being first over the line: it deals combat damage to a player.
fix('Predictions Obliterator', { Overcrew: trig('crewed', { self: true, fn: 'overcrewed' }, [{ op: 'discard', all: true }, { op: 'draw', n: { v: 'var:discarded' } }]), 'Whenever this Vehicle wins a race': trig('combatDamagePlayer', ETB, [{ op: 'untap', all: MY('Creature') }, { op: 'extraPhase', now: true, steps: COMBAT_PHASE }], { limit: 'turn' }) });
fix('Prepare the Troubles', { 'Until end of turn, whenever you cast': spell([], [{ op: 'rule', rule: 'spellsHave', until: 'eot', affects: { ...IS, ctrl: 'you' }, args: { kw: ['cipher'] } }]) });
fix('Presence of the Minds', { 'Whenever you cast an enchantment spell': trig('cast', { p: 'you', obj: { all: ['Enchantment'] } }, [{ op: 'damage', n: 2, to: 'target0' }], { targets: [ANY] }), 'Each enchantment card in your graveyard': rule('mayCast', { zone: 'graveyard', f: { all: ['Enchantment'] }, how: { name: 'Jump-start', extra: { discard: { n: 1 } }, counters: { finality: 1 } } }) });
fx('untapArtifacts', function* (g) { for (const id of g.s.battlefield.filter(x => g.is(x, 'Artifact'))) g.untap(id); }, () => true);
fix('Preserver of the Flesh', { Ward: keyword('ward', { kwCost: { fn: 'untapArtifacts' } }) });
fix('Preserver of the Moon', { 'When this creature enters': trig('enters', ETB, [{ op: 'exile', on: 'target0', link: 'inside' }], { targets: [{ f: { all: ['Creature'], token: false, other: true } }] }), '{4}, {T}': act({ mana: '{4}', tap: true }, [{ op: 'pick', from: 'mem.inside', f: { all: ['Creature'], fn: 'inExile' }, n: 1, as: 'out', prompt: 'Take which creature out?' }, { op: 'move', on: 'out', to: 'battlefield' }]) });
test('otherThanTarget', (g, o, c) => !refs(g, 'target0', c).includes(o.id));
fx('sacOthers', function* (g, ctx) { const [id] = refs(g, 'target0', ctx), p = g.s.objs[id].ctrl; yield* g.sacrifice(p, g.controls(p, { all: ['Creature'] }).filter(x => x !== id)); });
fix('Problematic Trolley', { 'Whenever this Vehicle attacks': trig('attacks', ETB, [{ op: 'modes', who: 'ctrl:target0', modes: [{ text: 'Sacrifice the chosen creature', do: [{ op: 'sacrifice', on: 'target0' }] }, { text: 'Sacrifice every other creature you control', do: [{ op: 'call', fn: 'sacOthers' }] }] }], { targets: [{ f: THEIR('Creature') }] }) });
fix('Processing Plant', { 'When ~ enters, you may put': trig('enters', ETB, [{ op: 'pick', f: { zone: 'exile', owner: 'opp' }, n: 1, may: true, as: 'proc', prompt: "Put a card from exile into its owner's graveyard to untap this?", why: 'process' }, { op: 'if', cond: { var: 'proc' }, then: [{ op: 'move', on: 'proc', to: 'graveyard' }, { op: 'untap', on: 'this' }], else: [{ op: 'top', who: 'opp', n: 1, as: 'top' }, { op: 'exile', on: 'top' }] }]) });
fx('castCopyOf', function* (g, ctx) { for (const id of refs(g, 'target0', ctx)) { if (yield* g.confirm(ctx.ctrl, `Cast a copy of ${g.chars(id).name} without paying its mana cost?`, id, 'castFree')) yield* castCopy(g, ctx.ctrl, id); if (g.s.objs[id].zone === 'exile') yield* g.move(id, 'graveyard'); } });
fix('Pull from the Static Noise', { 'Whenever a creature you control deals': trig('combatDamagePlayer', { obj: MY('Creature') }, [{ op: 'pick', who: 'event.p', f: { zone: 'hand', owner: 'you' }, n: 1, as: 'lost_', prompt: 'Exile a card from your hand', why: 'discard' }, { op: 'move', on: 'lost_', to: 'exile', counters: { impending: 1 } }]), '{4}{U}{U}': act({ mana: '{4}{U}{U}' }, [{ op: 'call', fn: 'castCopyOf' }], { targets: [{ f: { zone: 'exile', counter: 'impending', not: ['Land'] } }] }) });
fix('Pump and Dump', { 'For each token you control': spell([], [{ op: 'set', as: 'toks', objs: { ctrl: 'you', token: true } }, { op: 'copyToken', of: 'toks', n: 1 }, { op: 'doubleCounters', all: { ctrl: 'you' } }, { op: 'delay', at: 'end', do: [{ op: 'sacrifice', f: { token: true }, all: true }, { op: 'removeCounters', all: { ctrl: 'you' }, kind: 'any' }], text: 'Sacrifice all your tokens and remove all counters.' }]), 'Double the number': '', 'At the beginning of the next end step': '' });
fix('Purito “Vilefingers”', { '{2}{B}{G}, {T}': act({ mana: '{2}{B}{G}', tap: true, sacThis: true }, [{ op: 'move', on: 'target0', to: 'battlefield' }], { sorcery: true, targets: [{ f: { ...YARD('Permanent'), mv: ['<', { v: 'mv', of: 'this' }] } }] }) });
fx('sacNames', function* (g, ctx) {
  const names = new Set<string>(), picks: number[] = [];
  for (;;) { const [id] = yield* g.pick(ctx.ctrl, g.controls(ctx.ctrl, { token: true }).filter(x => !names.has(g.chars(x).name)), 0, 1, `Sacrifice tokens with different names (${picks.length} so far)`, ctx.src, 'sacrificeMore'); if (id === undefined) break; names.add(g.chars(id).name); picks.push(id); }
  ctx.vars.names_ = (yield* g.sacrifice(ctx.ctrl, picks)).length;
}, () => true);
fx('castUpTo', function* (g, ctx, { v }) { const x = ctx.vars[v] ?? 0, p = ctx.ctrl, able = [...g.s.zones.hand[p], ...g.s.zones.graveyard[p]].filter(id => !g.is(id, 'Land') && g.chars(id).mv <= x), [id] = yield* g.pick(p, able, 0, 1, `Cast a spell with mana value ${x} or less for free?`, ctx.src, 'castFree'); if (id !== undefined) yield* castFree(g, p, id); });
fix('Pyrotechnical Cauldron', { '{T}, Pay 1 life': act({ tap: true, life: 1 }, [{ op: 'call', fn: 'fireworks', args: { n: 1 } }]), '{T}, Sacrifice X tokens': act({ tap: true, sacThis: true, fn: 'sacNames' }, [{ op: 'call', fn: 'castUpTo', args: { v: 'names_' } }]) });

// ---- R, S ----
fix('Rabbit Hole', { 'When this enchantment enters': trig('enters', ETB, [{ op: 'mod', on: 'target0', mod: { loseAll: true, setTypes: ['Creature'], setSubs: ['Rabbit'], setColors: 'GW', setPT: [2, 2] }, until: 'whileSrc' }], { targets: [{ f: { not: ['Land'], other: true } }] }) });
const drain = "Your opponents can't lose life except from abilities of emblems.";
fix('Rakdos, Sadism Incarnate', { 'When ~ enters, you get an emblem': trig('enters', ETB, [{ op: 'emblem', text: drain, abilities: [rule('onlyEmblemsDrain', {}, { text: drain })] }]), 'If an opponent would be dealt damage': rule('insteadOfDamage', { do: [{ op: 'token', token: 'Spike', n: { v: 'n' } }] }) });
num('boosters', (g, c) => g.s.players[c.ctrl].game.opened ?? 3); // a draft is three packs
fix('Rat Pack', { "This creature's power and toughness": { k: 'static', cda: true, mod: { setPT: [{ fn: 'boosters' }, { fn: 'boosters' }] } }, '{2}{B}, Discard a card': act({ mana: '{2}{B}', discard: { n: 1 } }, [{ op: 'call', fn: 'booster' }]) });
num('dealtByMe', (g, c) => (g.s.objs[c.src]?.mem.damagedThisTurn ?? []).includes(c.ev?.obj));
fix('Realm Chomper', { 'Whenever a creature dealt damage': trig('dies', { obj: { all: ['Creature'] }, fn: 'dealtByMe' }, [{ op: 'token', token: 'Treasure', n: 1 }]) });
fx('leaveCombat', function* (g, ctx) { const ids = refs(g, 'target0', ctx); g.s.attackers = g.s.attackers.filter(a => !ids.includes(a.id)); g.touch(); });
fix('Recon', { '{0}: Remove target attacking': act({ mana: '{0}' }, [{ op: 'call', fn: 'leaveCombat' }, { op: 'untap', on: 'target0' }], { targets: [{ f: { ...MY('Creature'), attacking: true } }] }) });
fix('Rekindled Growth', { 'Return a card [at random]': [spell([], [{ op: 'call', fn: 'randomCard', args: { as: 'back' } }, { op: 'move', on: 'back', to: 'hand' }]), { ...spell([], [{ op: 'pick', f: YARD(), n: 1, as: 'back', prompt: 'Return which card to your hand?', why: 'search' }, { op: 'move', on: 'back', to: 'hand' }]), args: { how: 'Flashback-Cleave' } }], 'Flashback-Cleave': keyword('alternative', { args: { zone: 'graveyard', how: { name: 'Flashback-Cleave', cost: { mana: '{2}{G}{G}' } } } }) });
/** Become a copy of something until end of turn. The engine puts the old shape back in the cleanup step. */
fx('copyForTurn', function* (g, ctx, { on, of, mods = [] }) { const [id] = refs(g, on, ctx), [m] = refs(g, of, ctx); if (id === undefined || m === undefined || g.s.objs[id].zone !== 'battlefield') return; const o = g.s.objs[id], from = g.s.objs[m]; o.mem.revert ??= { defs: o.defs, mods: o.mods ?? [] }; o.defs = [...from.defs]; o.mods = [...(from.mods ?? []), ...mods]; g.touch(); });
fix('Reshape Your Surroundings', { 'At the beginning of your upkeep': upkeep([{ op: 'earthbend', on: 'target0', n: 1 }, { op: 'if', cond: { var: 'always' }, then: [] }, { op: 'call', fn: 'reshape' }], { targets: [{ f: MY('Land') }, upTo(1, { all: ['Creature'], other: true })] }) });
fx('reshape', function* (g, ctx) { if (refs(g, 'target1', ctx).length && (yield* g.confirm(ctx.ctrl, 'Have that land become a copy of the other creature until end of turn?', ctx.src))) yield* run(g, [{ op: 'call', fn: 'copyForTurn', args: { on: 'target0', of: 'target1', mods: [{ addTypes: ['Land'] }] } }], ctx); });
fx('ripHunt', function* (g, ctx) {
  const p = ctx.ctrl, top = g.s.zones.library[p].slice(0, Math.max(0, g.chars(ctx.src).power)), picks: number[] = [];
  for (const id of top) g.s.objs[id].seen = 3;
  g.log(`${g.who(p)} reveals ${top.map(id => g.chars(id).name).join(', ')}`);
  for (;;) { const powers = picks.map(id => g.chars(id).power), [id] = yield* g.pick(p, top.filter(x => (g.is(x, 'Creature') || g.is(x, 'Vehicle')) && !picks.includes(x) && !powers.includes(g.chars(x).power)), 0, 1, 'Put creatures and Vehicles with different powers into your hand', ctx.src, 'search'); if (id === undefined) break; picks.push(id); }
  yield* g.moveAll(picks, 'hand', { seen: 3 });
  yield* g.moveAll(g.mix(top.filter(x => !picks.includes(x))), 'library', { bottom: true });
});
fix('Rip, Spawn Hunter', { Survival: trig('step:main2', { p: 'you' }, [{ op: 'call', fn: 'ripHunt' }], { iff: { this: { tapped: true } } }) });
fix('Road Kill', { 'You may begin the game with this card': rule('gameStart', { zone: ['library', 'hand'], do: [{ op: 'may', prompt: 'Begin the game with Road Kill in your graveyard? Your opponent investigates.', do: [{ op: 'move', on: 'this', to: 'graveyard' }, { op: 'token', who: 'opp', token: 'Clue', n: 1 }] }] }), Requiem: trig('gyChange', { p: 'you' }, [{ op: 'may', cost: { mana: '{G}{G}' }, prompt: 'Pay {G}{G} to return Road Kill to the battlefield?', do: [{ op: 'move', on: 'this', to: 'battlefield', counters: { finality: 1 } }, { op: 'if', cond: { var: 'it' }, then: [{ op: 'reflex', targets: [upTo(1, { all: ['Vehicle'] })], do: [{ op: 'destroy', on: 'target0' }] }] }] }], { zone: 'graveyard' }) });
fix('Rustborn Lady', { 'Whenever you cast an artifact spell': trig('cast', { p: 'you', obj: { all: ['Artifact'] } }, [{ op: 'sacrifice', f: { all: ['Artifact'] }, n: 1 }, { op: 'if', cond: { var: 'sacrificed' }, then: say('Create two 1/1 green Saproling creature tokens.'), else: [{ op: 'counter', on: 'event' }] }]) });
num('vehiclePower', (g, c) => g.controls(c.ctrl, { all: ['Vehicle'] }).reduce((t, id) => t + (Number(g.def(g.s.objs[id].defs[0]).power) || 0), 0));
fx('sturdySpell', function* (g, ctx) { const o = g.s.objs[ctx.ev!.obj!]; o.mem.entersWith = { ...o.mem.entersWith, indestructible: 1, hexproof: 1 }; });
fix('Saikeiseisha, Reshaper of Boseiju', { 'This spell costs {X} less': rule('selfCost', { n: { fn: 'vehiclePower' } }), '{T}: Add {W}{W}{W}': act({ tap: true }, [{ op: 'mana', options: [['W', 'W', 'W']], then: { now: true, when: { obj: { t: ['Permanent'] } }, do: [{ op: 'call', fn: 'sturdySpell' }] } }], { mana: true }), '{3}: Target artifact': act({ mana: '{3}' }, [{ op: 'if', cond: { fn: 'targetVehicle' }, then: [{ op: 'mod', on: 'target0', mod: { addTypes: ['Creature'] }, until: 'whileObj' }], else: [{ op: 'mod', on: 'target0', mod: { addTypes: ['Creature'], setPT: [4, 4] }, until: 'whileObj' }] }], { targets: [{ f: { all: ['Artifact'] } }] }) });
num('targetVehicle', (g, c) => refs(g, 'target0', c).some(id => g.is(id, 'Vehicle')));
void OPPONENT; void encode; void attempt; void putBack; void castAny;
