// Cards E to K, second round.
import { COMBAT_PHASE } from '../engine/game.ts';
import { activate, canPayOther, castFree, copySpell, counter, encode, legalTargets, NO_CHARS, payMana, solve, sorcerySpeed, targetsExist, targetSpecs } from '../engine/cast.ts';
import { modFns } from '../engine/lib.ts';
import { manaValue, parseCost } from '../engine/mana.ts';
import type { Ab, Gen, Op } from '../engine/types.ts';
import type { Game } from '../engine/game.ts';
import { castNow, fx, num, test } from './functions.ts';
import { act, ANY, ETB, fix, MY, OPPONENT, peek, PLAYER, rule, spell, stat, THEIR, trig, YARD } from './script.ts';
import { companion, CREATURE, cubeCards, deckOf, HANDLERS, keyword, matches, putBack, read, refs, run, say, token, upTo } from './shared.ts';
import { attempt, chapter, firebending, SELF_CAST, twoPiles } from './shared2.ts';

// ---- the nerfed cards of the cube's history ----
fx('nerfDeck', function* (g, ctx, _a) {
  const game = g.s.players[ctx.ctrl].game;
  game.nerfed = g.mix([...(game.nerfed ?? []), ...NERFED]);
  g.log(`${g.who(ctx.ctrl)} gets a second deck of ${game.nerfed.length} nerfed cards`);
  if (!g.s.effects.some(e => e.rule === 'insteadOfDraw' && e.ctrl === ctx.ctrl && e.args?.nerfed)) g.effect({ src: ctx.src, ctrl: ctx.ctrl, until: 'game', rule: 'insteadOfDraw', args: { nerfed: true, may: true, do: [{ op: 'call', fn: 'drawNerfed' }] } });
});
fx('drawNerfed', function* (g, ctx) {
  const me = g.s.players[ctx.ctrl], deck = me.game.nerfed as string[];
  if (!deck.length || !(yield* g.confirm(ctx.ctrl, `Draw from the nerfed deck instead (${deck.length} cards)?`, ctx.src, 'optional'))) return;
  const id = g.add(deck.shift()!, ctx.ctrl, 'hand', { seen: 1 << ctx.ctrl });
  me.game.drewElse = true;
  me.turn.draws = (me.turn.draws ?? 0) + 1; (me.turn.drawn ??= []).push(id);
  g.emit({ e: 'draw', p: ctx.ctrl, obj: id, n: me.turn.draws });
});
export const NERFED: string[] = []; // filled in by load.ts
fix('Curator of Broken Timelines', { 'When this creature enters': trig('enters', ETB, [{ op: 'call', fn: 'nerfDeck' }]) });

// ---- E ----
fix('Eidolon of Creation', { '{R}, {T}, Discard a card': act({ mana: '{R}', tap: true, discard: { n: 1 } }, [{ op: 'exile', on: 'target0' }, { op: 'copyToken', of: 'exiled', n: 1, mods: [{ setTypes: ['Enchantment'] }], sacAt: 'end' }], { targets: [{ f: YARD('Creature') }] }) });
const crewedBy = (key: string, name: string) => num(key, (g, c) => { const crew = g.s.objs[c.src]?.mem.crew; return crew?.turn === g.s.turn && crew.ids.some((id: number) => g.s.objs[id] && g.chars(id).names.includes(name)); });
crewedBy('aramCrewed', 'Aram, Lockloft Co-Ace'); crewedBy('dannaCrewed', 'Danna, Lockloft Ace');
const animate: Op = { op: 'mod', on: 'this', mod: { addTypes: ['Artifact', 'Creature'] }, until: 'eot' };
const copied = (fn: string, op: Op): Op[] => [animate, op, { op: 'if', cond: { fn }, then: [op] }]; // a copy of the ability does the same thing again
fix("El-Argint, Aram's Masterpiece", { '{3}{G}': act({ mana: '{3}{G}' }, copied('aramCrewed', { op: 'when', until: 'eot', trig: trig('combatDamagePlayer', { obj: MY('Vehicle') }, [{ op: 'counters', on: 'target0', kind: '+1/+1', n: { v: 'n' } }], { targets: [{ f: { t: ['Creature', 'Vehicle'], ctrl: 'you' } }], text: 'Put that many +1/+1 counters on target creature or Vehicle you control.' }) })) });
fix("El-Verde, Danna's Masterpiece", { '{2}{W}': act({ mana: '{2}{W}' }, copied('dannaCrewed', { op: 'when', until: 'eot', trig: trig('attacks', { obj: MY('Vehicle') }, [{ op: 'counters', all: { t: ['Creature', 'Vehicle'], ctrl: 'you' }, kind: '+1/+1', n: 1 }], { text: 'Put a +1/+1 counter on each creature and Vehicle you control.' }) })) });
test('inYard', (_g, o) => o.zone === 'graveyard');
const yardDiscount = (n: number) => [rule('spellCost', { who: 'you', from: ['graveyard'], n }), rule('abilityCost', { who: 'you', f: { fn: 'inYard' }, n })];
fix('Ela, She Who Defies Destiny', { Requiem: trig('gyChange', { p: 'you' }, [{ op: 'counters', on: 'this', kind: 'level', n: { v: 'n' } }]), 'Spells you cast and abilities you activate from your graveyard cost {1}': yardDiscount(1), 'Spells you cast and abilities you activate from your graveyard cost {3}': yardDiscount(3) });
const TITANS = ['Emrakul, Disturbing Reality', 'Kozilek, Unfathomable Truth', 'Ulamog, Eternal Consumer'];
export const titans = (g: Game, p: number) => TITANS.map(n => g.controls(p).find(id => g.s.objs[id].owner === p && g.chars(id).names.includes(n))).filter((x): x is number => x !== undefined);
num('haveTitans', (g, c) => titans(g, c.ctrl).length === 3);
fx('meldTitans', function* (g, ctx) { const out = yield* g.moveAll(titans(g, ctx.ctrl), 'exile'); if (out.length === 3) yield* g.combine(out, { ctrl: ctx.ctrl, defs: ['token:The Three'] }); });
fix('Emrakul, Disturbing Reality', { 'When you cast this spell': trig('cast', ETB, [{ op: 'conjure', who: 'targetP0', name: 'Confusion', n: 30, to: 'library', shuffle: true }], { ...SELF_CAST, targets: [OPPONENT] }), 'At the beginning of your end step': trig('step:end', { p: 'you' }, [{ op: 'call', fn: 'meldTitans' }], { iff: { fn: 'haveTitans' } }) });
const activated = (g: Game, id: number): Ab[] => g.def(g.s.objs[id].orig).abilities.filter(a => a.k === 'act' && !a.zone && !a.loyalty);
modFns.set('yardAbilities', (g, _o, ch, ctx) => { ch.abilities = [...ch.abilities, ...g.s.zones.graveyard[ctx.ctrl].filter((id: number) => g.def(g.s.objs[id].orig).types.includes('Creature')).flatMap((id: number) => activated(g, id))]; });
fix('Equenaut Coordinators', { 'As long as this creature is on the battlefield': stat({ ref: 'this' }, { fn: 'yardAbilities' }) });
num('fourthSpell', g => (g.s.players[0].turn.casts ?? 0) + (g.s.players[1].turn.casts ?? 0) === 4);
fix("Erayo's Gift", { 'Whenever the fourth spell of a turn': trig('cast', { fn: 'fourthSpell' }, [{ op: 'draw', who: 'each', n: 4 }], { limit: 'game' }) }); // flipped, it has no more abilities
num('creaturesPlusVehicles', (g, c) => g.controls(c.ctrl, { all: ['Creature'] }).length + g.controls(c.ctrl, { all: ['Vehicle'] }).length);
fx('counterItem', function* (g, ctx) { const item = g.s.stack.find(i => i.id === ctx.ev?.item); if (item?.obj !== undefined) yield* counter(g, item.obj); else if (item) { g.s.stack.splice(g.s.stack.indexOf(item), 1); g.touch(); } });
fix("Erni's Secret Identity", { 'Living metal': stat({ ref: 'this' }, { addTypes: ['Creature'] }, { iff: { yourTurn: true } }), "Erni's power and toughness": { k: 'static', cda: true, mod: { setPT: [{ fn: 'creaturesPlusVehicles' }, { fn: 'creaturesPlusVehicles' }] } }, 'Whenever Erni becomes the target': trig('targeted', ETB, [{ op: 'call', fn: 'counterItem' }, { op: 'draw', n: 1 }, { op: 'transform', on: 'this' }], { limit: 'turn' }) });
fix('Erni, Shy Dreamer', { 'More Than Meets the Eye': keyword('alternative', { args: { how: { name: 'Converted', cost: { mana: '{1}{G}' }, defs: ["card:Erni's Secret Identity"] } } }), 'Whenever you cast a Vehicle spell': trig('cast', { p: 'you', obj: { all: ['Vehicle'] } }, [{ op: 'draw', n: 1 }, { op: 'transform', on: 'this' }]) });
fix('Escape from the Underworld', { 'Create a Map token': '', 'Return target creature card': spell([{ f: { ...YARD('Creature'), mv: ['<=', { v: 'tokenNames' }] } }], [{ op: 'modes', modes: [{ text: 'Create a Map token', do: [{ op: 'token', token: 'Map', n: 1 }] }, { text: 'Create a 0/1 white Goat', do: say('Create a 0/1 white Goat creature token.') }] }, { op: 'move', on: 'target0', to: 'battlefield' }]) });
fix('Escaping Bolt', { '~ deals 3 damage': '', 'If a card left your graveyard': spell([ANY], [{ op: 'damage', n: 3, to: 'target0' }, { op: 'copySpell', on: 'self', n: 1, iff: { amt: [{ v: 'turn:leftGraveyard' }, '>', 0], not: { var: 'copy' } } }]) }); // the copy doesn't copy itself again
num('firstNoncreature', (g, c) => (g.s.players[c.ev?.p ?? 0].turn.castList ?? []).filter((x: any) => !x.types.includes('Creature')).length === 1);
fix('Esper Sentinel', { 'Whenever an opponent casts': trig('cast', { p: 'opp', obj: { not: ['Creature'] }, fn: 'firstNoncreature' }, [{ op: 'unless', who: 'event.p', cost: { mana: { n: { v: 'power', of: 'this' } } }, prompt: 'Pay so your opponent does not draw a card?', do: [{ op: 'draw', n: 1 }] }]) });
fx('resonate', function* (g, ctx) {
  const [id] = refs(g, 'event', ctx), p = ctx.ctrl;
  if (g.s.objs[id]?.zone !== 'battlefield') return;
  const can = g.chars(id).abilities.map((a, i) => ({ a, i })).filter(({ a }) => a.k === 'act' && !a.zone && !a.loyalty && canPayOther(g, p, { ...a.cost!, mana: undefined, tap: undefined }, { src: id, ctrl: p, vars: {} }) && (a.modes || targetsExist(g, a.targets, { src: id, ctrl: p, vars: {} })));
  if (!can.length) return;
  const pick = yield* g.option(p, [...can.map(x => x.a.text ?? 'Ability'), 'None'], `Activate an ability of ${g.chars(id).name} for free?`, id);
  if (pick < can.length) yield* attempt(g, () => activate(g, p, id, can[pick].i, true));
});
fix('Essence Resonator', { 'Whenever an artifact or creature you control enters': trig('enters', { obj: { t: ['Artifact', 'Creature'], ctrl: 'you' } }, [{ op: 'call', fn: 'resonate' }]) });
fix('Ethereal Blacksmith', { '{2/W}, {T}, Discard a card': act({ mana: '{2/W}', tap: true, discard: { n: 1 } }, [{ op: 'conjure', name: 'Ethereal Armor', n: 1, to: 'battlefield', attachTo: 'target0' }], { sorcery: true, targets: [{ f: MY('Creature') }] }) });
test('sharesColorWithSpell', (g, _o, c, ch) => { const [id] = refs(g, 'event', c); return id !== undefined && [...g.chars(id).colors].some(x => ch.colors.includes(x)); });
fix('Everything is a Conspiracy', { "You can't cast more than one": rule('cantCast', { who: 'you', after: { n: 1 } }), 'Noncreature spells you cast have conspire': trig('cast', { p: 'you', obj: { not: ['Creature'] } }, [{ op: 'may', cost: { tapOthers: { f: { ...MY('Creature'), fn: 'sharesColorWithSpell' }, n: 2 } }, prompt: 'Conspire: tap two creatures that share a color with this spell to copy it?', do: [{ op: 'copySpell', on: 'event', n: 1 }] }], { zone: 'command' }) });
fx('thirdTime', function* (g, ctx) {
  const mem = g.s.objs[ctx.src].mem, n = mem.evoked?.turn === g.s.turn ? mem.evoked.n + 1 : 1;
  mem.evoked = { turn: g.s.turn, n };
  const text = "Whenever you sacrifice a token, create a tapped token that's a copy of it.";
  if (n === 3) yield* run(g, [{ op: 'emblem', text, abilities: [trig('sacrifice', { p: 'you', obj: { token: true } }, [{ op: 'copyToken', of: 'event', n: 1, tapped: true }], { text })] }], ctx);
});
fix('Evoker of Unbound Potential', { '{2}{R}: Create a token': act({ mana: '{2}{R}' }, [{ op: 'copyToken', of: 'target0', n: 1 }, { op: 'sacrifice', on: 'made' }, { op: 'call', fn: 'thirdTime' }], { targets: [{ f: YARD('Creature') }] }) });
fix('Extract DNA', { 'Target creature you control deals damage': spell([{ f: MY('Creature') }, { f: { t: ['Creature', 'Planeswalker'], ctrl: 'opp' } }], [{ op: 'damage', src: 'target0', n: { v: 'power', of: 'target0' }, to: 'target1' }, { op: 'if', cond: { var: 'excess' }, then: [{ op: 'experiment', n: { v: 'var:excess' } }] }]) });
fix('Extraterrestrial Entity', { '{X}: Until end of turn': act({ mana: '{X}' }, [{ op: 'mod', all: { t: ['Artifact', 'Creature'], ctrl: 'you' }, mod: { addTypes: ['Creature'], setPT: [{ v: 'x' }, { v: 'x' }], allCreatureTypes: true }, until: 'eot' }]) });

// ---- F ----
fx('backTransformed', function* (g, ctx) { const back = g.def(g.s.objs[ctx.src].defs[0]).back, now = yield* g.move(ctx.src, 'exile'); if (now !== undefined && back) yield* g.move(now, 'battlefield', { ctrl: ctx.ctrl, defs: [back] }); });
fix('Fable of the Mirror-Breaker', { 'II —': chapter(2, [{ op: 'discard', n: 2, may: true }, { op: 'draw', n: { v: 'var:discarded' } }]), 'III —': chapter(3, [{ op: 'call', fn: 'backTransformed' }]) });
num('otherArtifactsMv', (g, c) => g.controls(c.ctrl, { all: ['Artifact'] }).filter(id => id !== c.src).reduce((t, id) => t + g.chars(id).mv, 0));
fx('exileArtifacts', function* (g, ctx) {
  const [card] = refs(g, 'target0', ctx), need = card === undefined ? 0 : g.chars(card).mv, mine = g.controls(ctx.ctrl, { all: ['Artifact'] }).filter(id => id !== ctx.src);
  const picks: number[] = [], sum = () => picks.reduce((t, id) => t + g.chars(id).mv, 0);
  do picks.push(...(yield* g.pick(ctx.ctrl, mine.filter(x => !picks.includes(x)), 1, 1, `Exile artifacts with total mana value ${need} (${sum()} so far)`, ctx.src, 'sacrifice'))); while (sum() < need && picks.length < mine.length);
  yield* g.moveAll(picks, 'exile');
}, (g, ctx) => g.controls(ctx.ctrl, { all: ['Artifact'] }).some(id => id !== ctx.src));
fix('Fabrication Foundry', { '{T}: Add {W}': act({ tap: true }, [{ op: 'mana', options: [['W']], only: { spell: { all: ['Artifact'] }, ability: { all: ['Artifact'] } } }], { mana: true }), '{2}{W}, {T}, Exile one or more': act({ mana: '{2}{W}', tap: true, fn: 'exileArtifacts' }, [{ op: 'move', on: 'target0', to: 'battlefield' }], { sorcery: true, targets: [{ f: { ...YARD('Artifact'), mv: ['<=', { fn: 'otherArtifactsMv' }] } }] }) });
export const WORTHY = { all: ['Creature', 'Legendary'], not: ['Villain'], c: 'RW' };
fix('Fall From Grace', { 'Destroy target worthy': spell([{ f: WORTHY }], [{ op: 'destroy', on: 'target0' }]) });
const mvOf = (n: number) => ({ amt: [{ v: 'mv', of: 'target0' }, '<=', n] });
fix('Fatal Push', { 'Destroy target creature': spell([CREATURE], [{ op: 'destroy', on: 'target0', iff: { or: [mvOf(2), { all: [mvOf(4), { amt: [{ v: 'turn:permanentsLeft' }, '>', 0] }] }] } }]), Revolt: '' });
fx('helpX', function* (g, ctx) {
  const item = g.s.stack.find(i => i.id === ctx.ev?.item), p = 1 - ctx.ctrl;
  let max = 0;
  while (max < 20 && solve(g, p, parseCost(`{${max + 1}}`), {}, NO_CHARS, {})) max++;
  const n = item && max ? yield* g.number(p, 0, max, `X is ${item.x ?? 0}. Pay how much more to raise it?`, ctx.src) : 0;
  if (!item || !n) return;
  yield* payMana(g, p, parseCost(`{${n}}`), {}, NO_CHARS, {});
  item.x = (item.x ?? 0) + n; g.s.objs[item.obj!].mem.x = item.x; g.touch();
});
fix('Fear of Mana Flood', { 'Each player may help': trig('cast', ETB, [{ op: 'call', fn: 'helpX' }], SELF_CAST) });
fix('Fear of Mana Screw', { 'Whenever a player taps a land': trig('tapForMana', { is: { land: true, nth: 1 } }, [{ op: 'mana', who: 'event.p', any: true, n: 1 }, { op: 'counters', on: 'event', kind: 'stun', n: 1 }], { mana: true }) });
fix('Fear of Technology', { 'Activated abilities of artifacts': rule('abilityCost', { f: { t: ['Artifact', 'Enchantment'] }, n: -1 }), "ChatGPT can't be used": rule('askToll', { n: 1 }) });
num('playedFromHand', (g, c) => g.s.objs[c.src]?.mem.playedFrom === 'hand');
fix('Fetching Garden', { '~ enters tapped': rule('entersTapped', {}, { iff: { fn: 'playedFromHand' } }) });
fix('Firebending Mastery', { 'Each creature you control': stat(MY('Creature'), { grant: [firebending({ v: 'power', of: 'this' })] }) });
fix('Flames of Revolution', { 'Whenever a nontoken enchantment': trig('dies', { obj: { all: ['Enchantment'], token: false, owner: 'you' } }, [{ op: 'may', who: 'targetP0', prompt: 'Take 3 damage so that enchantment stays in the graveyard?', do: [{ op: 'damage', n: 3, who: 'targetP0' }], else: [{ op: 'move', on: 'event.now', to: 'hand' }] }], { targets: [OPPONENT] }) });
fix('Fleeting Promises', { 'Return any number of target enchantments': spell([upTo(99, { all: ['Enchantment'] })], [{ op: 'bounce', on: 'target0' }, { op: 'call', fn: 'keep', args: { from: 'returned', f: { owner: 'you' }, as: 'mine' } }, { op: 'draw', n: { v: 'var:mine' } }, token({ v: 'var:mine' }, 'Insect', 'Creature — Insect', 'U', 1, 1, [keyword('flying')])]) });
fix('Fleeting Thoughts', { 'Reveal cards from the top': spell([], [{ op: 'until', n: 3, f: { not: ['Land'] } }, { op: 'airbend', on: 'found' }, { op: 'bottom', on: 'rest', random: true }]) });
fx('castForLife', function* (g, ctx) {
  const able = g.s.zones.hand[ctx.ctrl].filter(id => !g.is(id, 'Land') && g.chars(id).mv < g.s.players[ctx.ctrl].life);
  const [id] = yield* g.pick(ctx.ctrl, able, 0, 1, 'Cast a spell by paying life equal to its mana value?', ctx.src, 'castFree');
  if (id !== undefined) yield* castNow(g, ctx.ctrl, id, { name: 'Forbidden Knowledge', cost: { life: { v: 'mv' } } });
});
fix('Forbidden Knowledge', { 'Exile your hand': spell([], [{ op: 'exile', all: { zone: 'hand', owner: 'you' } }, { op: 'search', n: { v: 'var:exiled' }, f: {}, to: 'hand' }, { op: 'if', cond: { fn: 'secondOfName' }, then: [{ op: 'call', fn: 'castForLife' }] }]) });
num('noManaSpent', (_g, c) => !c.vars.spent);
fix('Force of Greed', { 'Search your library for a card': spell([], [{ op: 'search', n: 1, f: {}, reveal: true }, { op: 'lose', n: { v: 'mv', of: 'it' }, iff: { fn: 'noManaSpent' } }]) });
fix('Fracture the Timeline', { 'Exile all nonland permanents': spell([], [{ op: 'set', as: 'all_', objs: { not: ['Land'] } }, { op: 'call', fn: 'suspend', args: { n: 2, from: 'all_' } }]) });
num('turnNow', g => g.s.turn); num('laterTurn', (g, c) => g.s.turn > (c.vars.turn0 ?? 0));
fix('Fragments of Potential', { 'Create three Shard': spell([], [{ op: 'token', token: 'Shard', n: 3 }, { op: 'set', as: 'turn0', n: { fn: 'turnNow' } }, { op: 'delay', at: { k: 'trig', on: 'step:end', when: { p: 'you', fn: 'laterTurn' } }, do: [{ op: 'sacrifice', on: 'made' }], text: 'Sacrifice those Shards.' }]) });
fix('Fresh Start', { 'As you take a mulligan': rule('mulliganExile') });
fx('shufflePile', function* (g, ctx, { pile }) { ctx.vars[pile] = g.mix([...refs(g, pile, ctx)]); });
fix('From the Shadows They Come', { 'Exile target card from your graveyard': spell([{ f: YARD() }, { f: { zone: 'graveyard', owner: 'opp' } }], [{ op: 'exile', on: ['target0', 'target1'], as: 'pile' }, { op: 'call', fn: 'shufflePile', args: { pile: 'pile' } }, { op: 'cloak', on: 'pile' }]) });

// ---- G ----
fix('Gaea, Root of Machines', { 'As long as you control a nonartifact': stat({ ref: 'this' }, { removeTypes: ['Creature'] }, { iff: { have: [{ ctrl: 'you', not: ['Artifact', 'Land'] }, '>=', 1] } }) });
num('exiledWith', (g, c) => (g.s.objs[c.src]?.mem.exiled ?? []).filter((id: number) => g.s.objs[id]?.zone === 'exile').length);
fix('Garbage Collector', { '{T}: Exile target card': act({ tap: true }, [{ op: 'exile', on: 'target0', link: true }], { targets: [{ f: { zone: 'graveyard' } }] }), '{2}, {T}: Upload X': act({ mana: '{2}', tap: true }, [{ op: 'upload', n: { fn: 'exiledWith' } }]) });
fix('Gaze of Stone', { 'Target player reveals': spell([PLAYER], [...peek({ t: ['Permanent'], mv: ['<=', 3] }, true), { op: 'petrify', on: 'taken' }]) });
fx('agreement', function* (g, ctx) { if ((yield* g.sacrifice(ctx.ctrl, [ctx.src])).length) yield* g.draw(1 - ctx.ev!.p!, 3); });
fix("Gentleman's Agreement", { 'When a player casts a spell': trig('cast', undefined, [{ op: 'call', fn: 'agreement' }]) });
fx('chooseAB', function* (g, ctx) { const big = (yield* g.option(ctx.ctrl, ['A = 2, B = 4', 'A = 4, B = 2'], 'Assign 2 and 4', ctx.src)) === 1; Object.assign(g.s.objs[ctx.src].mem, big ? { A: 4, B: 2 } : { A: 2, B: 4 }); });
fix('Gifted Arithmancer', { 'As this creature enters': [rule('asEnters', { do: [{ op: 'call', fn: 'chooseAB' }] }), { k: 'static', cda: true, mod: { setPT: [{ v: 'mem:A' }, { v: 'mem:B' }] } }], 'A{U}, {T}': act({ mana: '{U}', tap: true }, [{ op: 'learn', n: 1 }], { args: { more: { v: 'mem:A' } } }), 'B{U}, {T}': act({ mana: '{U}', tap: true }, [token(1, 'Fractal', 'Creature — Fractal', 'GU', 0, 0, [], { counters: { '+1/+1': { v: 'mem:B' } } })], { args: { more: { v: 'mem:B' } } }) });
fx('gifts', function* (g, ctx) {
  const p = ctx.ctrl, t = ctx.targets?.[0]?.[0], rival = t && 'p' in t ? t.p : 1 - p;
  let found: number[] = yield* g.pick(p, [...g.s.zones.library[p]], 0, 4, 'Search for up to four cards with different names', ctx.src, 'search');
  found = found.filter((id, i) => found.findIndex(x => g.chars(x).name === g.chars(id).name) === i);
  for (const id of found) g.s.objs[id].seen = 3;
  const away = yield* g.pick(rival, found, Math.min(2, found.length), Math.min(2, found.length), 'Choose two cards to put into the graveyard', ctx.src, 'take');
  yield* g.moveAll(away, 'graveyard'); yield* g.moveAll(found.filter(x => !away.includes(x)), 'hand', { seen: 3 }); g.shuffle(p);
});
fix('Gifts Ungiven', { 'Search your library': spell([OPPONENT], [{ op: 'call', fn: 'gifts' }]) });
const onlyAt = (g: Game, item: any, id: number) => { const t = item?.targets.flat() ?? []; return t.length > 0 && t.every((x: any) => 'o' in x && x.o === id); };
num('targetsOnlyMe', (g, c) => onlyAt(g, g.s.stack.find(i => i.id === c.ev?.item), c.src));
fx('copyForEach', function* (g, ctx) {
  const item = g.s.stack.find(i => i.id === ctx.ev?.item);
  if (!item) return;
  const specs = targetSpecs(g, item), inner = { src: item.src, ctrl: ctx.ctrl, x: item.x, vars: item.vars, item };
  for (const id of g.controls(ctx.ctrl, { all: ['Creature'] })) if (id !== ctx.src && specs.every(s => legalTargets(g, s, inner).some(t => 'o' in t && t.o === id))) {
    const made = yield* copySpell(g, item.id, ctx.ctrl);
    if (made) { made.targets = item.targets.map(ts => ts.map(() => ({ o: id }))); g.touch(); }
  }
});
fix('Glengal, Aether-Splitter', { 'Whenever you cast a spell that targets only ~': trig('cast', { p: 'you', fn: 'targetsOnlyMe' }, [{ op: 'call', fn: 'copyForEach' }]) });
num('wasCreature', (g, c) => g.chars(c.src).types.includes('Creature'));
fix('Glimmer of Freedom', { 'When this creature dies': trig('dies', ETB, [{ op: 'move', on: 'event.now', to: 'battlefield', ctrl: 'owner', mods: [{ setTypes: ['Enchantment'] }] }], { iff: { fn: 'wasCreature' } }) });
num('otherSpells', (g, c) => g.s.players.reduce((t, p) => t + (p.turn.casts ?? 0), 0) - (c.vars.cast ? 1 : 0));
fix('Glisterchrome Elemental', { 'This creature enters with': rule('entersWith', { kind: '+1/+1', n: { fn: 'otherSpells' } }) });
const PEST = token(1, 'Pest', 'Creature — Pest', 'BG', 1, 1, [trig('dies', ETB, [{ op: 'gain', n: 1 }], { text: 'When this token dies, you gain 1 life.' })]);
fix('Gnawing in the Deep', { 'Exile target card from a graveyard': spell([{ f: { zone: 'graveyard' } }], [{ op: 'exile', on: 'target0' }, { op: 'if', cond: { fn: 'targetIsCreature' }, then: [PEST] }]), 'At the beginning of your end step': trig('step:end', { p: 'you' }, [{ op: 'may', cost: { mana: '{2}{B/G}' }, prompt: 'Pay {2}{B/G} to cast Gnawing in the Deep again?', do: [{ op: 'castFree', on: 'this' }] }], { zone: 'graveyard' }) });
test('inThatYard', (g, o, c) => { const [a] = refs(g, 'target0', c); return a === undefined || g.s.objs[a].ctrl === o.owner; });
fx('weld', function* (g, ctx) { const [a] = refs(g, 'target0', ctx), [b] = refs(g, 'target1', ctx); if (a === undefined || b === undefined) return; const p = g.s.objs[a].ctrl; yield* g.sacrifice(p, [a]); yield* g.move(b, 'battlefield', { ctrl: p }); });
fix('Goblin Welder', { '{T}: Choose target artifact': act({ tap: true }, [{ op: 'call', fn: 'weld' }], { targets: [{ f: { all: ['Artifact'] } }, { f: { all: ['Artifact'], zone: 'graveyard', fn: 'inThatYard' } }] }) });
fx('prize', function* (g) { const p = g.s.active; yield* g.moveAll(g.s.zones.library[p].slice(0, 1), 'exile', { counters: { prize: 1 } }); });
fix("Gonti's Nexus", { "At the beginning of each player's upkeep": trig('step:upkeep', undefined, [{ op: 'lose', who: 'active', n: 1 }, { op: 'call', fn: 'prize' }]) });
fix("Inside Gonti's Nexus", { 'You may play cards from exile': rule('mayCast', { zone: 'exile', f: { counter: 'prize' }, lands: true, anyOwner: true, how: { name: 'Nexus' } }), '{T}: Add one mana': act({ tap: true }, [{ op: 'mana', combo: 'WUBRG', n: { count: { zone: 'exile', counter: 'prize' } } }], { mana: true }) });
fx('gorge', function* (g, ctx) {
  const n = ctx.ev?.n ?? 0, able = g.s.battlefield.filter(id => (g.is(id, 'Artifact') || g.is(id, 'Enchantment')) && !g.kw(id, 'indestructible'));
  const gone = yield* g.destroy(yield* g.pick(ctx.ctrl, able, Math.min(n, able.length), Math.min(n, able.length), `Destroy ${n} artifacts and enchantments`, ctx.src, 'destroy'));
  if (gone.length < n) yield* g.sacrifice(ctx.ctrl, [ctx.src]);
});
fix('Gorapede', { 'Whenever this creature deals combat damage': trig('combatDamagePlayer', ETB, [{ op: 'call', fn: 'gorge' }]) });
fix('Gorgon Granite-Collector', { "Whenever a creature you don't control dies": trig('dies', { obj: THEIR('Creature') }, [{ op: 'may', cost: { mana: '{2}{B}' }, prompt: 'Pay {2}{B} to petrify it?', do: [{ op: 'petrify', on: 'event', you: true }] }]) });
fix('Gorgon’s Necklace', { 'Equipped creature has': stat({ ref: 'attached' }, { kw: { deathtouch: 1, lifelink: 1 }, grant: [rule('insteadOfDying', { do: [{ op: 'petrify', on: 'it' }] }, { affects: { ref: 'this' }, text: 'If this creature would die, petrify it instead.' })] }) });
test('dressed', (g, o) => o.defs.length > 1 || g.s.battlefield.some((id: number) => g.s.objs[id].on === o.id && (g.is(id, 'Aura') || g.is(id, 'Equipment'))));
fx('mash', function* (g, ctx) { yield* g.combine(refs(g, 'target0', ctx), { ctrl: ctx.ctrl }); });
fix('Grusilda, Monster Masher', { Combined: stat({ ...MY('Creature'), fn: 'dressed' }, { kw: { menace: 1 } }), '{3}{B}{R}, {T}': act({ mana: '{3}{B}{R}', tap: true }, [{ op: 'call', fn: 'mash' }], { targets: [{ f: { all: ['Creature'], zone: 'graveyard' }, min: 2, max: 2 }] }) });
fx('swanGuard', function* (g, ctx) { g.effect({ src: ctx.src, ctrl: ctx.ctrl, until: 'eot', rule: 'preventDamage', args: { toObjs: refs(g, 'target0', ctx), do: [{ op: 'draw', who: 'event.p', n: { v: 'n' } }] } }); });
fix('Guardian of the Swans', { '{T}: Until end of turn': act({ tap: true }, [{ op: 'call', fn: 'swanGuard' }], { targets: [{ f: { all: ['Creature'], other: true } }] }) });
fx('uncertainPath', function* (g, ctx) {
  yield* HANDLERS.until(g, { op: 'until', n: 5, f: { all: ['Land'] } }, ctx);
  const [mine] = yield* twoPiles(g, ctx, 1 - ctx.ctrl, ctx.ctrl, ctx.vars.found, 'battlefield');
  yield* g.moveAll(mine, 'battlefield', { ctrl: ctx.ctrl, tapped: true }); g.shuffle(ctx.ctrl);
});
fix('Guide of Uncertain Path', { 'When this creature enters': trig('enters', ETB, [{ op: 'call', fn: 'uncertainPath' }]) });
fix('Guilty Gear', { Strive: rule('selfCost', { perTarget: '{2}{B}' }), 'Until end of turn': '', 'Choose any number of target': spell([upTo(99, { t: ['Artifact', 'Creature'], mv: ['<=', 3], zone: 'graveyard', owner: 'you' })], [{ op: 'when', until: 'eot', trig: trig('sacrifice', { p: 'you', obj: { token: true } }, [{ op: 'damage', src: 'event', n: 1, who: 'opp' }], { text: 'It deals 1 damage to each opponent.' }) }, { op: 'copyToken', of: 'target0', n: 1, haste: true, sacAt: 'end' }]) });
const EVEN = { mv: ['even', 0] as [any, any] };
fix("Gyruda's Scion", { "{2}, {T}: Search target opponent's library": act({ mana: '{2}', tap: true }, [{ op: 'search', whose: 'targetP0', n: 1, f: { not: ['Land'], ...EVEN }, to: 'exile' }, { op: 'mayPlay', on: 'it', until: 'game', lands: false, how: { anyColor: true } }], { targets: [OPPONENT] }) });
num('gyrudaDeck', (g, c) => deckOf(g, c).every(d => manaValue(d.cost) % 2 === 0));
fx('gyruda', function* (g, ctx) {
  const all: number[] = [];
  for (const p of [g.s.active, 1 - g.s.active]) all.push(...(yield* g.mill(p, 4)));
  const [id] = yield* g.pick(ctx.ctrl, all.filter(x => g.is(x, 'Creature') && g.chars(x).mv % 2 === 0), 1, 1, 'Put a creature onto the battlefield', ctx.src);
  if (id !== undefined) yield* g.move(id, 'battlefield', { ctrl: ctx.ctrl });
});
fix('Gyruda, Doom of Depths', { Companion: companion('gyrudaDeck'), 'When ~ enters': trig('enters', ETB, [{ op: 'call', fn: 'gyruda' }]) });

// ---- H ----
fx('balance', function* (g, ctx) {
  const order = [g.s.active, 1 - g.s.active];
  const kinds: [string, (p: number) => number[]][] = [['lands', p => g.controls(p, { all: ['Land'] })], ['cards in hand', p => [...g.s.zones.hand[p]]], ['creatures', p => g.controls(p, { all: ['Creature'] })]];
  for (const [what, of] of kinds) {
    const least = Math.min(...order.map(p => of(p).length));
    for (const p of order) {
      const all = of(p), over = all.length - least;
      if (!over) continue;
      const extra = yield* g.number(p, 0, over, `You may keep ${least} ${what}. Tire yourself how many times to keep that many more?`, ctx.src);
      if (extra) yield* run(g, [{ op: 'tire', n: extra }], { ...ctx, ctrl: p });
      const keep = yield* g.pick(p, all, least + extra, least + extra, `Choose ${least + extra} ${what} to keep`, ctx.src, 'keep'), rest = all.filter(x => !keep.includes(x));
      if (what === 'cards in hand') yield* g.discard(p, rest); else yield* g.sacrifice(p, rest);
    }
  }
});
fix('Hang in the Balance', { 'Each player chooses': spell([], [{ op: 'call', fn: 'balance' }]) });
fx('devour', function* (g, ctx, { n }) { const mine = g.controls(ctx.ctrl).filter(id => id !== ctx.src); const gone = yield* g.sacrifice(ctx.ctrl, yield* g.pick(ctx.ctrl, mine, 0, mine.length, 'Devour: sacrifice any number of permanents', ctx.src, 'devour')); yield* g.addCounters(ctx.src, '+1/+1', gone.length * n, true); });
fix('Hatching Ground', { 'Devour permanent 1': rule('asEnters', { do: [{ op: 'call', fn: 'devour', args: { n: 1 } }] }) });
num('sorceryTime', (g, c) => sorcerySpeed(g, c.ctrl));
fx('wheel', function* (g, _c, { n }) { const order = [g.s.active, 1 - g.s.active]; for (const p of order) { yield* g.moveAll([...g.s.zones.hand[p], ...g.s.zones.graveyard[p]], 'library'); g.shuffle(p); } for (const p of order) yield* g.draw(p, n); });
fix('Head Twister', { 'You may cast this spell as though it had flash': keyword('alternative', { args: { how: { name: 'Twisted', flash: true, less: 1, vars: { twisted: 1 } } }, iff: { not: { fn: 'sorceryTime' } } }), 'Each player shuffles': spell([], [{ op: 'if', cond: { var: 'twisted' }, then: [{ op: 'tire', who: 'each', n: 7 }] }, { op: 'call', fn: 'wheel', args: { n: 7 } }]) });
fix("Hedgewitch's Wagon", { 'Whenever this Vehicle attacks': trig('attacks', ETB, [token(1, 'Shapeshifter', 'Land Creature — Plains Island Swamp Mountain Forest Shapeshifter', 'WUBRG', 1, 1, [keyword('changeling')])]) });
test('exiledFromTop', (g, o) => o.zone === 'exile' && o.mem.came === g.s.turn && o.mem.cameFrom === 'library');
fix('High-Octane Mind-Stimulator', { '{R}, {T}: Exile the top card': act({ mana: '{R}', tap: true }, [{ op: 'top', n: 1, as: 'top' }, { op: 'exile', on: 'top', as: 'out' }, { op: 'delay', at: 'yourEnd', do: [{ op: 'call', fn: 'stillExiled', args: { from: 'out' } }], text: "Put it into its owner's graveyard." }]), '{R}, {T}: Choose a card': act({ mana: '{R}', tap: true }, [{ op: 'pick', f: { zone: 'exile', owner: 'you', fn: 'exiledFromTop' }, n: 1, as: 'play', prompt: 'Choose a card you may play this turn' }, { op: 'mayPlay', on: 'play', until: 'eot' }]) });
fx('stillExiled', function* (g, ctx, { from }) { yield* g.moveAll(refs(g, from, ctx).filter(id => g.s.objs[id]?.zone === 'exile'), 'graveyard'); });
num('isAttached', (g, c) => g.s.objs[c.src]?.on !== undefined);
fx('unattach', function* (g, ctx) { g.s.objs[ctx.src].on = undefined; g.touch(); });
const join = (cost: any, text: string): Ab[] => [act(cost, [{ op: 'attach', on: 'this', to: 'target0' }], { sorcery: true, targets: [{ f: { ...MY('Creature'), other: true } }], text: `Reconfigure: ${text} (attach)` }), act(cost, [{ op: 'call', fn: 'unattach' }], { sorcery: true, iff: { fn: 'isAttached' }, text: `Reconfigure: ${text} (unattach)` })];
fix("Himoto, Kaito's Pet", { 'Whenever ~ or equipped creature deals': trig('combatDamagePlayer', { or: [{ self: true }, { attached: true }] }, [{ op: 'top', n: { v: 'n' }, reveal: true, as: 'top' }, { op: 'set', as: 'cost_', n: { v: 'mv', of: 'top' } }, { op: 'move', on: 'top', to: 'hand' }, { op: 'lose', n: { v: 'var:cost_' } }]),
  Reconfigure: [keyword('reconfigure'), stat({ ref: 'this' }, { removeTypes: ['Creature'] }, { iff: { fn: 'isAttached' } }), ...join({ mana: '{2}' }, '{2}'), ...join({ life: 4 }, 'Pay 4 life')] });
fx('encodeTarget', function* (g, ctx) { for (const id of refs(g, 'target0', ctx)) yield* encode(g, ctx.ctrl, id, { encodeStrict: false }); });
fix('House Charm', { '• Create a 3/2': spell([], say('Create a 3/2 blue and black Horror Rogue creature token with flying.')), '• Exile target instant': spell([{ f: { t: ['Instant', 'Sorcery'], zone: 'graveyard', owner: 'opp' } }], [{ op: 'call', fn: 'encodeTarget' }]), '• Each opponent conjures': spell([], [{ op: 'conjure', who: 'opp', name: 'Confusion', n: 6, to: 'library', shuffle: true }]) });
/** Choose a target while something is resolving. */
fx('hitAny', function* (g, ctx, { n }) {
  const options = legalTargets(g, ANY, ctx), picks = yield { type: 'targets', player: ctx.ctrl, prompt: `Deal ${n} damage to any target`, options, min: 1, max: 1, src: ctx.src, ops: [{ op: 'damage', n, to: 'target0' }], slot: 0 };
  yield* g.damage((picks ?? []).map((to: any) => ({ src: ctx.src, to, n })));
});
fix('House Maniac', { 'If you would draw a card while': rule('insteadOfDraw', { empty: true, do: [{ op: 'call', fn: 'hitAny', args: { n: 5 } }] }) });
fix('How Cold of You', { 'This spell costs {2} less': rule('selfCost', { n: 2, byTarget: MY('Creature') }) });
modFns.set('stockAbilities', (g, _o, ch) => { ch.abilities = [...ch.abilities, ...g.s.exile.filter((id: number) => g.s.objs[id].counters.stock > 0 && g.def(g.s.objs[id].orig).types.some((t: string) => t === 'Artifact' || t === 'Creature')).flatMap((id: number) => activated(g, id))]; });
fix("Hugs' Legendary Pile", { '~ has all activated abilities': [stat({ ref: 'this' }, { fn: 'stockAbilities' }), rule('anyColorAbilities', {}, { affects: { ref: 'this' } })] });
num('creatureSpells', (g, c) => (g.s.players[c.ctrl].turn.castList ?? []).filter((x: any) => x.types.includes('Creature')).length);
fix('Hymn of the Wilds', { 'The first creature spell': rule('spellCost', { who: 'you', f: { all: ['Creature'] }, n: 1, when: { amt: [{ fn: 'creatureSpells' }, '=', 0] } }), "You can't cast instant": rule('cantCast', { who: 'you', f: { t: ['Instant', 'Sorcery'] } }) });

// ---- I ----
fx('dontKnow', function* (g, ctx) {
  const lib = g.s.zones.library[ctx.ctrl].filter(id => g.is(id, 'Creature'));
  const [a] = yield* g.pick(ctx.ctrl, lib.filter(id => g.chars(id).custom), 0, 1, 'Search for a custom creature', ctx.src, 'search'), [b] = yield* g.pick(ctx.ctrl, lib.filter(id => !g.chars(id).custom), 0, 1, 'Search for a non-custom creature', ctx.src, 'search');
  if (a !== undefined && b !== undefined) yield* g.combine([a, b], { ctrl: ctx.ctrl });
  g.shuffle(ctx.ctrl);
});
fix("I Don't Know Anymore", { 'Search your library': spell([], [{ op: 'call', fn: 'dontKnow' }]) });
/** Cast any number of these cards without paying, one after another. */
export function* castAny(g: Game, p: number, ids: number[], src: number): Gen { for (;;) { const able = ids.filter(id => g.s.objs[id] && !['gone', 'stack', 'battlefield'].includes(g.s.objs[id].zone) && !g.is(id, 'Land')), [id] = yield* g.pick(p, able, 0, 1, 'Cast one without paying its mana cost?', src, 'castFree'); if (id === undefined) return; yield* castFree(g, p, id); ids = ids.filter(x => x !== id); } }
fx('illGotten', function* (g, ctx) {
  let x = 3;
  if (ctx.vars.from !== 'hand') { const yard = [...g.s.zones.graveyard[ctx.ctrl]]; x = (yield* g.moveAll(yield* g.pick(ctx.ctrl, yard, 0, yard.length, 'Exile any number of cards from your graveyard', ctx.src, 'exileYard'), 'exile')).length; }
  const t = ctx.targets?.[0]?.[0], p = t && 'p' in t ? t.p : 1 - ctx.ctrl, out = yield* g.moveAll(g.s.zones.library[p].slice(0, x), 'exile');
  yield* castAny(g, ctx.ctrl, out.filter(id => g.chars(id).mv <= x), ctx.src);
});
fix('Ill-Gotten Wealth', { 'If you cast this spell from your hand': '', 'Target opponent exiles': spell([OPPONENT], [{ op: 'call', fn: 'illGotten' }]) });
fx('fromCube', function* (g, ctx, { n, to = 'exile', as = 'cube_' }) { const ids = cubeCards(g, ctx.ctrl, n); putBack(g, [], ids); ctx.vars[as] = yield* g.moveAll(ids, to, { ctrl: ctx.ctrl, seen: 3 }); g.log(`From the cube: ${ids.map(id => g.chars(id).name).join(', ')}`); });
fix('Impulse of the Beyond', { 'Exile three random cards': spell([], [{ op: 'call', fn: 'fromCube', args: { n: 3 } }, { op: 'mayPlay', on: 'cube_', until: 'eot' }]) });
num('dropSite', (g, c) => g.controls(c.ctrl, { all: ['Creature'] }).some(id => g.s.objs[id].mem.encoded?.length || g.s.objs[id].mem.hitPlayer === g.s.turn));
fix('Inconspicuous Drop-Site', { 'This land enters tapped unless': rule('entersTapped', {}, { iff: { not: { fn: 'dropSite' } } }) });
fx('inklined', function* (g, ctx) {
  const t = ctx.targets?.[0]?.[0];
  if (!t || !('p' in t)) return;
  const ids = g.controls(t.p).flatMap(id => [...(g.s.objs[id].mem.encoded ?? []), ...(g.s.objs[id].mem.exiled ?? [])]).filter(id => g.s.objs[id]?.zone === 'exile');
  ctx.vars.n_ = (yield* g.moveAll(ids, 'graveyard')).length;
});
const inkling = (n: any) => token(n, 'Inkling', 'Creature — Inkling', 'WB', 2, 1, [keyword('flying')]);
fix('Inklined to Stop', { 'Put each card encoded': spell([PLAYER], [{ op: 'call', fn: 'inklined' }, inkling({ v: 'var:n_' })]) });
fx('idea', function* (g, ctx) {
  for (const id of refs(g, 'made', ctx)) { g.s.objs[id].mem.idea = refs(g, 'it', ctx); g.effect({ src: ctx.src, ctrl: ctx.ctrl, until: 'whileObj', objs: [id], mod: { grant: [trig('dies', ETB, [{ op: 'move', on: 'mem.idea', to: 'hand' }], { text: 'When this token dies, put the exiled card into your hand.' })] } }); }
});
fix('Inkredible Idea', { 'Search your library': spell([], [{ op: 'search', n: 1, f: {}, to: 'exile', facedown: 'exile' }, inkling(1), { op: 'call', fn: 'idea' }]) });
fx('oneCounter', function* (g, ctx, { kind }) { const [a] = refs(g, 'target0', ctx), [b] = refs(g, 'target1', ctx); if (a === undefined || b === undefined) return; if (g.removeCounters(a, kind, 1)) yield* g.addCounters(b, kind, 1); });
fix('Instruments of the Trine', { '{3}{W}{B}, {T}': act({ mana: '{3}{W}{B}', tap: true }, [{ op: 'call', fn: 'oneCounter', args: { kind: 'finality' } }, { op: 'set', as: 'pair', ref: 'target0' }, { op: 'set', as: 'pair2', ref: 'target1' }, { op: 'modes', modes: [{ text: 'Destroy the first creature', do: [{ op: 'destroy', on: 'pair' }] }, { text: 'Destroy the second creature', do: [{ op: 'destroy', on: 'pair2' }] }] }], { targets: [{ f: MY('Creature') }, { f: { all: ['Creature'], other: true } }] }) });
const wakeUp = { op: 'untap', all: { t: ['Artifact', 'Creature'], ctrl: 'you' } };
fix('Invigorating Roil', { 'Untap all artifacts and creatures': [spell([], [wakeUp]), { ...spell([{ f: MY('Land') }], [wakeUp, { op: 'untap', on: 'target0' }, { op: 'counters', on: 'target0', kind: '+1/+1', n: 3 }, { op: 'mod', on: 'target0', mod: { addTypes: ['Creature'], addSubs: ['Elemental'], setPT: [0, 0], kw: { haste: 1 } }, until: 'whileObj' }]), args: { how: 'Awaken' } }], 'Awaken 3': keyword('alternative', { args: { how: { name: 'Awaken', cost: { mana: '{G}{G}' } } } }) });
fx('glurg', function* (g, ctx) {
  const o = g.s.objs[ctx.src], x = ctx.x ?? 0, able = g.s.battlefield.filter(id => id !== o.id && g.is(id, 'Creature'));
  const ids = yield* g.pick(ctx.ctrl, able, 0, Math.min(x, able.length), `Enter as a copy of up to ${x} different creatures`, ctx.src, 'copy');
  if (!ids.length) return;
  o.defs = ids.flatMap(id => g.s.objs[id].defs); o.mods = ids.length === 1 ? [...(g.s.objs[ids[0]].mods ?? [])] : []; g.touch();
});
fix('It Came from Planet Glurg', { 'You may have ~ enter': rule('copyAs', { do: [{ op: 'call', fn: 'glurg' }] }) });
fx('demolish', function* (g, ctx) {
  while (g.s.objs[ctx.src].zone === 'battlefield' && !g.over) {
    const [foe] = yield* g.pick(ctx.ctrl, g.s.battlefield.filter(id => id !== ctx.src && g.is(id, 'Creature')), 1, 1, 'Choose a creature to fight', ctx.src, 'destroy');
    if (foe === undefined) return;
    ctx.vars.foe = [foe];
    yield* run(g, [{ op: 'fight', a: 'this', b: 'foe' }], ctx); yield* g.stateBased();
    if (g.s.objs[foe].zone === 'battlefield') return;
  }
});
fix('It That Demolishes Societies', { 'When ~ enters, choose another creature': trig('enters', ETB, [{ op: 'call', fn: 'demolish' }]) });
fix('It of Earthly and Divine', { 'You may have this creature enter on this side': rule('entersEitherSide') });
fx('truths', function* (g, ctx) {
  const p = ctx.ctrl, free = g.s.players[p].life <= 5;
  const able = [...g.s.outside[p], ...g.s.exile.filter(id => g.s.objs[id].owner === p && !g.s.objs[id].facedown)];
  const [id] = yield* g.pick(p, able, 1, 1, 'Choose a card you own from outside the game or from exile', ctx.src, 'search');
  if (id === undefined) return;
  if (free && !g.is(id, 'Land') && (yield* g.confirm(p, `Cast ${g.chars(id).name} without paying its mana cost?`, id, 'castFree')) && (yield* castFree(g, p, id))) return;
  yield* g.move(id, 'hand', { seen: 3 });
});
fix('It of Incomprehensible Truths', { 'At the beginning of your upkeep': trig('step:upkeep', { p: 'you' }, [{ op: 'call', fn: 'truths' }]), 'Fateful hour': '' });

// ---- J ----
fx('taxis', function* (g, ctx) {
  const p = ctx.ctrl, picks: number[] = [], names = new Set<string>();
  for (;;) { const [id] = yield* g.pick(p, g.controls(p, { token: true }).filter(x => !names.has(g.chars(x).name)), 0, 1, `Sacrifice differently named tokens (${picks.length} so far)`, ctx.src, 'sacrificeMore'); if (id === undefined) break; picks.push(id); names.add(g.chars(id).name); }
  if (!picks.length) return;
  const x = (yield* g.sacrifice(p, picks)).length, me = g.s.attackers.find(a => a.id === ctx.src);
  const [id] = yield* g.pick(p, g.s.zones.hand[p].filter(c => g.is(c, 'Creature') && g.chars(c).mv <= x), 0, 1, `Put a creature with mana value ${x} or less onto the battlefield attacking`, ctx.src);
  if (id === undefined) return;
  const now = yield* g.move(id, 'battlefield', { ctrl: p, tapped: true, attacking: me?.target ?? { p: 1 - p } });
  if (now === undefined) return;
  g.effect({ src: ctx.src, ctrl: p, until: 'whileObj', objs: [now], mod: { grant: [trig('dies', ETB, [{ op: 'draw', n: 1 }], { text: 'When this creature dies, draw a card.' })] } });
  yield* run(g, [{ op: 'delay', at: 'end', do: [{ op: 'sacrifice', on: 'it' }], text: 'Sacrifice that creature.' }], { ...ctx, vars: { it: [now] } });
});
fix('Jaxis Taxis', { 'Whenever this Vehicle attacks': trig('attacks', ETB, [{ op: 'call', fn: 'taxis' }]) });
const symbols = (cost: string) => [...cost.matchAll(/\{[^}]+\}/g)].map(m => m[0]), plain = (cost: string) => new Set(symbols(cost)).size === symbols(cost).length;
test('noDouble', (_g, _o, _c, ch) => plain(ch.cost));
fix("Jegantha's Presence", { 'Spells you cast with no more than one': rule('spellCost', { who: 'you', f: { fn: 'noDouble' }, n: 2 }) });
num('jeganthaDeck', (g, c) => deckOf(g, c).every(d => plain(d.cost)));
fix('Jegantha, the Wellspring', { Companion: companion('jeganthaDeck'), '{T}: Add {W}{U}{B}{R}{G}': act({ tap: true }, [{ op: 'mana', options: [['W', 'U', 'B', 'R', 'G']], only: { colored: true, spell: {}, ability: {} } }], { mana: true }) });
num('bothKinds', (g, c) => { const l = g.s.players[c.ctrl].turn.castList ?? []; return l.some((x: any) => x.types.includes('Creature')) && l.some((x: any) => !x.types.includes('Creature')); });
fix('Jeskai Monastery', { '{T}: Add {U}, {R}, or {W}': [act({ tap: true }, [{ op: 'mana', options: [['U'], ['R'], ['W']] }], { mana: true, iff: { not: { fn: 'bothKinds' } }, text: '{T}: Add {U}, {R}, or {W}.' }), act({ tap: true }, [{ op: 'mana', options: [['U', 'R', 'W']] }], { mana: true, iff: { fn: 'bothKinds' }, text: '{T}: Add {U}{R}{W}.' })] });
fix('Journey to the Core', { 'At the beginning of your upkeep': trig('step:upkeep', { p: 'you' }, [{ op: 'mill', n: 2 }, { op: 'pick', from: 'milled', f: { all: ['Historic'] }, n: 1, may: true, as: 'kept', prompt: 'Put a historic card into your hand?', why: 'search' }, { op: 'move', on: 'kept', to: 'hand' }]), 'If you would draw a card while': rule('insteadOfDraw', { empty: true, do: [{ op: 'win' }] }) });
num('spellTargetsMe', (g, c) => !!g.s.stack.find(i => i.obj === c.ev?.obj)?.targets.flat().some(t => 'o' in t && t.o === c.src));
fix('Jungle Sanctifier', { '{T}: Add {G}': act({ tap: true }, [{ op: 'mana', options: [['G']], then: { when: { fn: 'spellTargetsMe' }, targets: [upTo(1, { t: ['Artifact', 'Enchantment'], mv: ['<=', { v: 'power', of: 'this', add: 1 }] })], do: [{ op: 'counters', on: 'this', kind: '+1/+1', n: 1 }, { op: 'destroy', on: 'target0' }] } }], { mana: true }) });

// ---- K ----
const ki = (n: number, dmg: number) => act({ mana: '{R}', tap: true, counters: { kind: 'ki', n } }, [{ op: 'damage', n: dmg, to: 'target0' }], { targets: [ANY], text: `{R}, {T}, Remove ${n} ki counter${n > 1 ? 's' : ''}: This creature deals ${dmg} damage to any target.` });
fix('KAMEHAMEHA!', { 'Enchanted creature has haste': stat({ ref: 'attached' }, { kw: { haste: 1 }, grant: [act({ tap: true }, [{ op: 'counters', on: 'this', kind: 'ki', n: 1 }], { text: '{T}: Put a ki counter on this creature.' }), ki(1, 1), ki(3, 10)] }), '• {T}: Put a ki': '', '• {R}, {T}, Remove a ki': '', '• {R}, {T}, Remove three': '' });
fix("Kaheera's Family", { 'Create the following': spell([], [token(1, 'Cat', 'Creature — Cat', 'W', 1, 1, [read('{T}: Surveil 1.')]), token(1, 'Elemental', 'Creature — Elemental', 'U', 1, 1, [keyword('ward', { kwCost: { mana: '{1}' } })]), token(1, 'Nightmare', 'Creature — Nightmare', 'B', 1, 1, [read('{T}: You gain 1 life.')]), token(1, 'Dinosaur', 'Creature — Dinosaur', 'R', 1, 1, [keyword('trample')]), token(1, 'Beast', 'Creature — Beast', 'G', 1, 1, [read('{T}: Target creature gets +1/+1 until end of turn.')])]), '• White Cat': '', '• Blue Elemental': '', '• Black Nightmare': '', '• Red Dinosaur': '', '• Green Beast': '' });
const FAMILY = ['Cat', 'Elemental', 'Nightmare', 'Dinosaur', 'Beast'];
num('kaheeraDeck', (g, c) => deckOf(g, c).every(d => !d.types.includes('Creature') || d.subs.some(s => FAMILY.includes(s)) || d.abilities.some(a => a.kw === 'changeling')));
fix('Kaheera, the Orphanguard', { Companion: companion('kaheeraDeck'), "Each other creature you control that's": stat({ all: ['Creature'], t: FAMILY, ctrl: 'you', other: true }, { pt: [1, 1], kw: { vigilance: 1 } }) });
const sneaky = (g: Game, p: number) => g.s.attackers.filter(a => a.blocked === false && g.s.objs[a.id].ctrl === p && g.s.objs[a.id].zone === 'battlefield');
fx('cipherjutsu', function* (g, ctx) {
  if (!ctx.vars.swap) {
    const [id] = yield* g.pick(ctx.ctrl, sneaky(g, ctx.ctrl).map(a => a.id), 1, 1, 'Exile an unblocked attacker', ctx.src, 'bounceOwn');
    ctx.vars.swap = { target: g.s.attackers.find(a => a.id === id)!.target, card: yield* g.move(id, 'exile') };
  } else if (g.s.objs[ctx.src].zone === 'hand') {
    const now = yield* g.move(ctx.src, 'battlefield', { ctrl: ctx.ctrl, tapped: true, attacking: ctx.vars.swap.target }), a = g.s.attackers.find(x => x.id === now);
    if (a) a.blocked = false;
    if (now !== undefined && g.s.objs[ctx.vars.swap.card]?.zone === 'exile') { (g.s.objs[now].mem.encoded ??= []).push(ctx.vars.swap.card); g.touch(); }
  }
}, (g, ctx) => ['block', 'firstDamage', 'damage'].includes(g.s.step) && sneaky(g, ctx.ctrl).length > 0);
fix('Kami of Cherry Souls', { Cipherjutsu: act({ mana: '{2}{U}{U}', fn: 'cipherjutsu' }, [{ op: 'call', fn: 'cipherjutsu' }], { zone: 'hand', text: 'Cipherjutsu {2}{U}{U}' }) });
const ENCHANTMENTS = { count: MY('Enchantment') }, gift: Op[] = [{ op: 'top', n: 1, reveal: true, as: 'top' }, { op: 'call', fn: 'keep', args: { from: 'top', f: { all: ['Land'] }, as: 'land' } }, { op: 'if', cond: { var: 'land' }, then: [{ op: 'scry', n: ENCHANTMENTS }], else: [{ op: 'damage', n: ENCHANTMENTS, to: 'target0' }] }];
fix("Keranos' Gift to Mankind", { 'At the beginning of your upkeep and whenever': [trig('step:upkeep', { p: 'you' }, gift, { targets: [ANY] }), trig('attacks', ETB, gift, { targets: [ANY] }), trig('blocks', ETB, gift, { targets: [ANY] })], '{5}{U}{R}': act({ mana: '{5}{U}{R}' }, [{ op: 'extraPhase', now: true, steps: ['upkeep', ...COMBAT_PHASE] }], { iff: { yourTurn: true } }) });
fx('uncounterable', function* (g, ctx) { const item = g.s.stack.find(i => i.obj === ctx.ev?.obj); if (item) item.vars.uncounterable = true; });
fix("Keruga's Sage-Crystal", { '{T}: Add {G}{U}': act({ tap: true }, [{ op: 'mana', options: [['G', 'U']], only: { spell: { mv: ['>=', 3] } }, then: { now: true, when: {}, do: [{ op: 'call', fn: 'uncounterable' }] } }], { mana: true }) });
num('kerugaDeck', (g, c) => deckOf(g, c).every(d => d.types.includes('Land') || manaValue(d.cost) >= 3));
fix('Keruga, the Macrosage', { Companion: companion('kerugaDeck') });
test('outclassed', (g, o, _c, ch) => g.controls(o.ctrl, { all: ['Creature'] }).some((id: number) => g.chars(id).power < ch.power));
fix('Kexos, Moriok Betrayer', { 'Each Golem you control': rule('cantAttack', {}, { affects: { ...MY('Golem'), fn: 'outclassed' } }),
  'Artifact cards in your hand': stat({ all: ['Artifact'], zone: 'hand', owner: 'you' }, { grant: [act({ mana: '{1}{G}', discardThis: true }, [{ op: 'counters', on: 'target0', kind: '+1/+1', n: 2 }], { zone: 'hand', targets: [CREATURE], text: 'Reinforce 2—{1}{G}' })] }),
  'Creature cards in your graveyard': stat(YARD('Creature'), { grant: [act({ mana: '{2}{G}', exileThis: true }, [{ op: 'counters', on: 'target0', kind: '+1/+1', n: { v: 'power', of: 'this' } }], { zone: 'graveyard', sorcery: true, targets: [CREATURE], text: 'Scavenge {2}{G}' })] }) });
fix('Marry', { 'Put a +1/+1 counter on each of up to two': spell([upTo(2, { all: ['Creature'] })], [{ op: 'counters', on: 'target0', kind: '+1/+1', n: 1 }, { op: 'untap', on: 'target0' }, { op: 'mod', on: 'target0', mod: { kw: { lifelink: 1 } }, until: 'eot' }]) });
fix('Kill', { 'At the beginning of the next end step': spell([], [{ op: 'delay', at: 'end', do: [{ op: 'may', cost: { sac: { f: { all: ['Creature'] }, n: 1 } }, prompt: 'Sacrifice a creature?', do: [{ op: 'reflex', targets: [CREATURE], do: [{ op: 'destroy', on: 'target0' }, { op: 'draw', n: 1 }] }] }], text: 'You may sacrifice a creature.' }]) });
fx('knives', function* (g, ctx) {
  for (const id of g.controls(ctx.ctrl, { token: true })) {
    const on = g.s.objs[id].on;
    if (on === undefined || !g.is(on, 'Creature') || g.s.objs[on].ctrl === ctx.ctrl) continue;
    const p = g.s.objs[on].ctrl;
    if ((yield* g.sacrifice(ctx.ctrl, [id])).length) yield* g.damage([{ src: id, to: { o: on }, n: 1 }, { src: id, to: { p }, n: 1 }]);
  }
});
fix('Knife to Meet You', { '{2}: Target noncreature token': act({ mana: '{2}' }, [{ op: 'mod', on: 'target0', mod: { addSubs: ['Equipment'] }, until: 'whileObj' }, { op: 'attach', on: 'target0', to: 'target1' }], { targets: [{ f: { token: true, not: ['Creature'], ctrl: 'you' } }, { f: THEIR('Creature') }] }), 'At the beginning of your upkeep': trig('step:upkeep', { p: 'you' }, [{ op: 'call', fn: 'knives' }]) });
fix('Know Thyself', { "X can't be 0": rule('xNotZero'), 'Discover X': spell([], [{ op: 'discover', n: { v: 'x' }, restTo: 'graveyard' }]) });
fx('beyondTruth', function* (g, ctx) {
  const ids = cubeCards(g, ctx.ctrl, 5); putBack(g, [], ids);
  for (const id of ids) g.s.objs[id].seen = 0;
  const out = yield* g.moveAll(ids, 'exile');
  const [mine] = yield* twoPiles(g, ctx, 1 - ctx.ctrl, ctx.ctrl, out, 'castFree', true);
  for (const id of mine) g.s.objs[id].seen = 3;
  yield* castAny(g, ctx.ctrl, mine, ctx.src);
});
fix('Kozilek, Unfathomable Truth', { 'When you cast this spell': trig('cast', ETB, [{ op: 'call', fn: 'beyondTruth' }], SELF_CAST) });
void matches;
