// Tokens whose text needs code.
import { KEYWORD_ROLES } from './roles.ts';
import { fx, num, test } from './functions.ts';
import { act, ANY, CHARIOT, ETB, fix, MY, PILOT, rule, spell, stat, trig } from './script.ts';
import { refs, run, upTo } from './shared.ts';
import { castCopy } from '../engine/cast.ts';
import type { Ab, Filter } from '../engine/types.ts';
import { upkeep } from './batch6.ts';

for (const [name, c] of Object.entries({ White: 'W', Blue: 'U', Black: 'B', Red: 'R', Green: 'G' })) fix(`${name} Fireworks`, { '{X}, {T}, Sacrifice': act({ mana: '{X}', tap: true, sacThis: true }, [{ op: 'mana', options: [[c]], n: { v: 'x' } }], { mana: true }) });
fix('Chariot', { "This Vehicle's power": CHARIOT.abilities[1] });
fix('Memory', { 'When this enchantment enters': trig('enters', ETB, [{ op: 'call', fn: 'remember1' }]), '{2}, Sacrifice': act({ mana: '{2}', sacThis: true }, [{ op: 'castFree', on: 'mem.exiled', may: true }]) });
fx('remember1', function* (g, ctx) {
  const o = g.s.objs[ctx.src], p = ctx.ctrl, able = [...g.s.zones.hand[p], ...g.s.zones.graveyard[p]].filter(id => (g.is(id, 'Instant') || g.is(id, 'Sorcery')) && g.chars(id).mv <= (o.mem.x ?? 0));
  const out = yield* g.moveAll(yield* g.pick(p, able, 0, 1, `Exile an instant or sorcery card with mana value ${o.mem.x ?? 0} or less`, ctx.src, 'memorize'), 'exile');
  (o.mem.exiled ??= []).push(...out);
});
KEYWORD_ROLES();
const gloom = upkeep([{ op: 'lose', n: 1 }], { text: 'At the beginning of your upkeep, you lose 1 life.' });
fix('Spike', { '{2}, Sacrifice': act({ mana: '{2}', sacThis: true }, [{ op: 'emblem', who: 'targetP0', name: 'Spiked!', text: gloom.text, abilities: [gloom] }], { targets: [{ f: {}, player: 'opp', objects: false }] }) });
fix('The Experiment', Object.fromEntries([1, 2, 3, 4, 5].map(n => [`${'{E}'.repeat(n)}: `, '']))); // its abilities are counters, see functions.ts
const DREAMS = ['Black Lotus', 'Sol Ring', 'Winter Orb', 'Ensnaring Bridge', 'The One Ring', 'Memory Jar', 'Mindslaver', 'Platinum Angel'];
const unchosen = (mem: any) => DREAMS.filter(n => !(mem.chosen ?? []).includes(n));
fx('dream', function* (g, ctx) {
  const mem = g.s.objs[ctx.src].mem, left = unchosen(mem);
  const name = left[yield* g.option(ctx.ctrl, left, 'Choose a card to dream up', ctx.src)];
  (mem.chosen ??= []).push(name);
  const id = g.add(`extra:${name}`, ctx.ctrl, 'exile', { isCopy: true, seen: 3 });
  yield* run(g, [{ op: 'mayPlay', on: 'copy_', until: 'eot', lands: false, how: { name: 'Dream' } }, { op: 'delay', at: { k: 'trig', on: 'step:upkeep' }, do: [{ op: 'call', fn: 'fade' }], text: 'The dream fades' }], { ...ctx, vars: { copy_: [id] } });
});
num('canDream', (g, c) => unchosen(g.s.objs[c.src]?.mem ?? {}).length > 0 && g.s.zones.graveyard[c.ctrl].some(id => g.chars(id).name === 'Atlas of Lost Dreams'));
fix('Vault of Broken Dreams', { '{T}: Choose a card name': act({ tap: true }, [{ op: 'call', fn: 'dream' }], { sorcery: true, iff: { fn: 'canDream' } }), ...Object.fromEntries(DREAMS.map(n => [`• ${n}`, ''])) });
fix('Unidentified Hovership', { 'When this Vehicle enters': trig('enters', ETB, [{ op: 'exile', on: 'target0', link: true }], { targets: [upTo(1, { all: ['Creature'], tou: ['<=', 5] })] }), 'When this Vehicle leaves': trig('leaves', ETB, [{ op: 'manifestDread', who: 'owner:mem.exiled' }]) });
fix('Debt', { 'At the beginning of your end step': '' }); // a rule of the game, see payDebt
fix('1/1 colorless Pilot', { 'This token saddles': PILOT.abilities[0] });
const notSpells: Filter = { all: ['Artifact'] };
fix('Powerstone', { '{T}: Add {C}': act({ tap: true }, [{ op: 'mana', options: [['C']], only: { spell: notSpells, ability: {} } }], { mana: true }) });
fix('Ransom Note', { '{2}, Sacrifice ~': { ...act({ mana: '{2}', sacThis: true }, []), do: undefined, choose: { min: 1, max: 1 }, modes: [{ text: 'Cloak the top card of your library', do: [{ op: 'top', n: 1, as: 'top' }, { op: 'cloak', on: 'top' }] }, { text: 'Goad target creature', targets: [{ f: { all: ['Creature'] } }], do: [{ op: 'goad', on: 'target0' }] }, { text: 'Draw a card', do: [{ op: 'draw', n: 1 }] }] } as Ab, '• Cloak': '', '• Goad': '', '• Draw': '' });
fix('Tax X', { 'The next spell each': '' });
fx('shieldOne', function* (g, ctx) { for (const id of refs(g, 'target0', ctx)) g.s.objs[id].mem.prevent = { turn: g.s.turn, n: (g.s.objs[id].mem.prevent?.turn === g.s.turn ? g.s.objs[id].mem.prevent.n : 0) + 1 }; });
fix("Squee's Toy", { '{T}: Prevent 1 damage': act({ tap: true }, [{ op: 'call', fn: 'shieldOne' }], { targets: [{ f: { all: ['Creature'] } }] }) });
fix('Young Pyromancer', { 'Whenever you cast': 'Whenever you cast an instant or sorcery spell, create a 1/1 red Elemental creature token.' });
fix('Dark Confidant', { 'At the beginning of your upkeep': upkeep([{ op: 'top', n: 1, as: 'seen_', reveal: true }, { op: 'move', on: 'seen_', to: 'hand' }, { op: 'lose', n: { v: 'mv', of: 'seen_' } }]) });
fx('reorder3', function* (g, ctx) { const lib = g.s.zones.library[ctx.ctrl], top = lib.slice(0, 3); for (const id of top) g.s.objs[id].seen = (g.s.objs[id].seen ?? 0) | (1 << ctx.ctrl); const order: number[] = (yield { type: 'order', player: ctx.ctrl, prompt: 'Put them back in any order (first is on top)', options: top, src: ctx.src, cards: true }) ?? top; if (order.length === top.length) lib.splice(0, top.length, ...order); });
fix("Sensei's Divining Top", { '{1}: Look at the top three': act({ mana: '{1}' }, [{ op: 'call', fn: 'reorder3' }]), '{T}: Draw a card': act({ tap: true }, [{ op: 'draw', n: 1 }, { op: 'move', on: 'this', to: 'library' }]) });
const hits = (ops: any[], more: Partial<Ab> = {}) => trig('combatDamagePlayer', { attached: true }, ops, more);
const sword = (a: string, b: string): Ab => stat({ ref: 'attached' }, { pt: [2, 2], grant: [rule('protection', { from: { c: a + b } }, { affects: { ref: 'this' } })] });
fix('Sword of Sinew and Steel', { 'Equipped creature gets': sword('B', 'R'), 'Whenever equipped': hits([{ op: 'destroy', on: ['target0', 'target1'] }], { targets: [upTo(1, { all: ['Planeswalker'] }), upTo(1, { all: ['Artifact'] })] }) });
fix('Sword of Feast and Famine', { 'Equipped creature gets': sword('B', 'G'), 'Whenever equipped': hits([{ op: 'discard', who: 'event.p', n: 1 }, { op: 'untap', all: MY('Land') }]) });
fix('Sword of Forge and Frontier', { 'Equipped creature gets': sword('R', 'G'), 'Whenever equipped': hits([{ op: 'exileTop', n: 2, until: 'eot' }, { op: 'rule', rule: 'extraLand', until: 'eot' }]) });
for (const [name, start] of [['Beauty', '"Everything'], ['Dreamland', '"I\'ve searched'], ['Painting', '"Imagination'], ['Petrified Copy', 'This token can'], ['The Three', 'This is literally']]) fix(name, { [start]: '' }); // flavour
// ---- what the Vault can dream up ----
fix('Winter Orb', { 'As long as ~ is untapped': rule('oneLandUntap', {}, { iff: { this: { tapped: false } } }) });
fix('Ensnaring Bridge', { 'Creatures with power greater': rule('cantAttack', {}, { affects: { all: ['Creature'], pow: ['>', { v: 'hand' }] } }) });
const burden = { v: 'counters:burden' };
fix('The One Ring', { 'When ~ enters': trig('enters', { self: true, is: { cast: true } }, [{ op: 'rule', rule: 'playerProtection', until: 'yourNext' }]), 'At the beginning of your upkeep': upkeep([{ op: 'lose', n: burden }]), '{T}: Put a burden': act({ tap: true }, [{ op: 'counters', on: 'this', kind: 'burden', n: 1 }, { op: 'draw', n: burden }]) });
fix('Memory Jar', { '{T}, Sacrifice': act({ tap: true, sacThis: true }, [{ op: 'call', fn: 'memoryLane' }]) });
fx('enslave', function* (g, ctx) { const t = ctx.targets?.[0]?.[0]; if (t && 'p' in t) g.s.players[t.p].game.puppetNext = ctx.ctrl; });
fix('Mindslaver', { '{4}, {T}, Sacrifice': act({ mana: '{4}', tap: true, sacThis: true }, [{ op: 'call', fn: 'enslave' }], { targets: [{ f: {}, player: 'any', objects: false }] }) });
fix('Platinum Angel', { "You can't lose": rule('cantLose') });
void ANY; void spell; void castCopy;
