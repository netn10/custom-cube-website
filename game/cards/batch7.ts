// Cards T to Z, second round.
import { castCopy, encode } from '../engine/cast.ts';
import { line } from '../engine/compile.ts';
import { modFns } from '../engine/lib.ts';
import { manaValue } from '../engine/mana.ts';
import type { Ab, Filter, Op } from '../engine/types.ts';
import type { Game } from '../engine/game.ts';
import { fx, num, test } from './functions.ts';
import { act, ETB, fix, MY, OPPONENT, peek, PLAYER, rule, spell, stat, THEIR, trig, YARD } from './script.ts';
import { companion, CREATURE, cubeCards, deckOf, draftOnly, keyword, putBack, refs, run, say, token, upTo } from './shared.ts';
import { chapter, SELF_CAST } from './shared2.ts';
import { crew, IS, pickOne, upkeep } from './batch6.ts';

// ---- T, part 2 ----
num('otherEnchMv', (g, c) => g.controls(c.ctrl, { all: ['Enchantment'] }).filter(id => id !== c.src).reduce((t, id) => t + g.chars(id).mv, 0));
fix('Titan of Stars Aligned', { "This creature's power and toughness": { k: 'static', cda: true, mod: { setPT: [{ fn: 'otherEnchMv' }, { fn: 'otherEnchMv' }] } } });
const big = rule('spellCost', { who: 'you', f: { mv: ['>=', 6] }, n: 1 });
fix("Titan's Proving Grounds", { 'Spells you cast with mana value 6': big });
modFns.set('ownMv', (_g, _o, ch) => { ch.power = ch.toughness = ch.mv; ch.printed = true; });
const sung: Ab['mod'] = { loseAll: true, addTypes: ['Creature'], fn: 'ownMv' }, silent: Filter = { all: ['Artifact'], not: ['Creature'] };
fx('echo', function* (g, ctx) { g.effect({ src: ctx.src, ctrl: ctx.ctrl, until: 'eot', affects: silent, mod: sung }); });
fix("Titania's Song", { 'Each noncreature artifact': [stat(silent, sung), trig('leaves', ETB, [{ op: 'call', fn: 'echo' }])] });
fix('Tongue in Cheek', { "Look at target opponent's hand": spell([OPPONENT], [...peek({ not: ['Land'] }, true), { op: 'exile', on: 'taken' }, { op: 'mayPlay', who: 'owner:exiled', on: 'exiled', until: 'game', how: { name: 'Permission', extra: { mana: '{2}' } } }]) });
fix('Tormenting Decision', { 'Each opponent loses 3 life': spell([], [{ op: 'unless', who: 'opp', cost: { discard: { n: 1 }, or: [{ sac: { f: { not: ['Land'] }, n: 1 } }] }, prompt: 'Discard a card or sacrifice a nonland permanent instead of losing 3 life?', do: [{ op: 'lose', who: 'who', n: 3 }] }]) });
test('unblocked', (g, o) => g.s.attackers.some((a: any) => a.id === o.id && !a.blocked && !a.blockers.length));
num('sneakTime', (g, c) => g.s.active === c.ctrl && g.s.step === 'block');
const edict = (...types: string[]): Op => ({ op: 'sacrifice', who: 'targetP0', f: { t: types }, n: 1 });
fix('Total Sabotage', { 'Sneak {1}{B}{B}': keyword('alternative', { iff: { fn: 'sneakTime' }, args: { how: { name: 'Sneak', flash: true, cost: { mana: '{1}{B}{B}', returnHand: { f: { ctrl: 'you', fn: 'unblocked' }, n: 1 } } } } }), 'Target player sacrifices': spell([PLAYER], [{ op: 'if', cond: { fn: 'secondOfName' }, then: [edict('Creature'), edict('Enchantment'), edict('Vehicle')], else: [edict('Creature', 'Enchantment', 'Vehicle')] }]) });
fx('underworld', function* (g, ctx) {
  const crewed = g.s.objs[ctx.src].mem.crew, p = ctx.ctrl;
  const out = crewed?.turn === g.s.turn ? yield* g.moveAll(crewed.ids.filter((id: number) => g.s.objs[id]?.zone === 'battlefield'), 'exile') : [];
  const able = g.s.zones.graveyard[p].filter(id => g.is(id, 'Creature')), n = Math.min(crewed?.turn === g.s.turn ? crewed.ids.length : 0, able.length);
  yield* g.moveAll(yield* g.pick(p, able, n, n, `Return ${n} creature${n === 1 ? '' : 's'} to the battlefield`, ctx.src, 'reanimate'), 'battlefield', { ctrl: p });
  yield* g.moveAll(out, 'graveyard');
});
fix('Train to the Underworld', { 'Whenever this Vehicle attacks': trig('attacks', ETB, [{ op: 'call', fn: 'underworld' }]) });
const daydream = (zone: 'hand' | 'graveyard') => act({ mana: '{2}' }, [{ op: 'move', on: 'this', to: 'battlefield' }], { zone, sorcery: true, iff: { amt: [{ v: 'cardTypes' }, '>=', 4] } });
fix("Traveler's Imaginarium", { Delirium: [daydream('hand'), daydream('graveyard')] });
fix('Treasury Catacomb', { '{4}, {T}: The next spell': act({ mana: '{4}', tap: true }, [{ op: 'rule', rule: 'spellsHave', until: 'eot', affects: { ctrl: 'you' }, args: { kw: ['delve'], nextSpell: true } }], { args: { delve: true } }) });
num('bothIfBlue', (_g, c) => ((c.vars.spent ?? '').split('U').length > 2 ? 2 : 1));
fix('Treetop Rascal', { 'Whenever this creature attacks, you may pay': trig('attacks', ETB, [{ op: 'may', cost: { mana: '{2}{W}' }, prompt: 'Pay {2}{W}?', do: [{ op: 'reflex', text: 'Treetop Rascal', choose: { min: { fn: 'bothIfBlue' }, max: { fn: 'bothIfBlue' } }, modes: [{ text: 'Tap target creature and put a stun counter on it', targets: [CREATURE], do: [{ op: 'tap', on: 'target0' }, { op: 'counters', on: 'target0', kind: 'stun', n: 1 }] }, { text: 'Untap target creature and put a vitality counter on it', targets: [CREATURE], do: [{ op: 'untap', on: 'target0' }, { op: 'counters', on: 'target0', kind: 'vitality', n: 1 }] }] }] }]), '• Tap target creature': '', '• Untap target creature': '', 'If {U}{U} was spent': '' });
fx('triggerHappy', function* (g, ctx) {
  const [id] = refs(g, 'target0', ctx), able = g.chars(id).abilities.filter(a => a.k === 'trig' && !a.mana);
  if (!able.length) return;
  const ab = able[able.length > 1 ? yield* g.option(ctx.ctrl, able.map(a => a.text ?? 'A triggered ability'), 'Which ability triggers?', ctx.src) : 0], toOpp = /damagePlayer|combatDamage/i.test(ab.on ?? '');
  g.s.triggers.push({ ab, src: id, ctrl: ctx.ctrl, ev: { e: ab.on!, obj: id, p: toOpp ? 1 - ctx.ctrl : ctx.ctrl, n: 1 } });
});
fix('Trigger Happy', { 'Choose a triggered ability': spell([{ f: { fn: 'hasTrigger' } }], [{ op: 'call', fn: 'triggerHappy' }]) });
test('hasTrigger', (_g, _o, _c, ch) => ch.abilities.some(a => a.k === 'trig'));
fx('pairUp', function* (g, ctx) {
  const p = ctx.ctrl, x = ctx.x ?? 0, pool = () => [...g.s.zones.hand[p], ...g.s.zones.graveyard[p]].filter(id => g.is(id, 'Creature'));
  const [a] = yield* g.pick(p, pool().filter(id => pool().some(y => y !== id && g.chars(id).mv + g.chars(y).mv <= x)), 0, 1, `First creature (total mana value ${x} or less)`, ctx.src, 'reanimate');
  if (a === undefined) return;
  const [b] = yield* g.pick(p, pool().filter(id => id !== a && g.chars(a).mv + g.chars(id).mv <= x), 1, 1, 'Second creature', ctx.src, 'reanimate');
  const two = yield* g.moveAll([a, b], 'battlefield', { ctrl: p });
  if (two.length === 2) { g.s.objs[two[0]].mem.paired = two[1]; g.s.objs[two[1]].mem.paired = two[0]; }
});
const partner = (g: Game, o: any) => { const x = g.s.objs[o.mem.paired]; return x && x.zone === 'battlefield' && x.ctrl === o.ctrl && x.mem.paired === o.id ? x.id : undefined; };
test('paired', (g, o) => o.zone === 'battlefield' && partner(g, o) !== undefined);
fx('heartbreak', function* (g, ctx) { const [id] = refs(g, 'it', ctx), other = partner(g, g.s.objs[id]); if (other !== undefined && (yield* g.confirm(ctx.ctrl, `Sacrifice ${g.chars(other).name} to save ${g.chars(id).name}?`, ctx.src, 'sacrifice'))) { yield* g.sacrifice(ctx.ctrl, [other]); g.s.objs[id].damage = 0; g.s.objs[id].deathtouched = false; } else yield* g.move(id, 'graveyard', { reason: 'destroy' }); });
fix('Trillia, Godmother of Broken Hearts', { '{X}, {T}': act({ mana: '{X}', tap: true }, [{ op: 'call', fn: 'pairUp' }]), 'If a paired creature': rule('insteadOfDying', { do: [{ op: 'call', fn: 'heartbreak' }] }, { affects: { ...MY('Creature'), fn: 'paired' } }) });
test('faceUp', (_g, o) => !o.facedown);
fix('True Face of Divinity', { 'Whenever a face-up creature': trig('dies', { obj: { all: ['Creature'], ctrl: 'you', owner: 'you', fn: 'faceUp' } }, [{ op: 'cloak', on: 'event.now' }]) });
fix('Truths Unspoken', { 'Search your library': spell([OPPONENT], [{ op: 'search', n: 4, to: 'exile', reveal: true, differentNames: true }, { op: 'pick', who: 'targetP0', from: 'it', f: {}, n: 2, as: 'secrets', prompt: 'Choose two cards to keep from them; you may play those', why: 'search' }, { op: 'call', fn: 'unspoken' }, { op: 'mayPlay', who: 'targetP0', on: 'secrets', until: 'game', how: { name: 'Permission', anyColor: true } }]) });
fx('unspoken', function* (g, ctx) { yield* g.moveAll(refs(g, 'it', ctx).filter(id => !(ctx.vars.secrets ?? []).includes(id)), 'hand', { seen: 3 }); });
num('evenCustom', (g, c) => { const d = deckOf(g, c).filter(x => !x.types.includes('Land')); return d.filter(x => x.custom).length * 2 === d.length; });
num('castBothKinds', (g, c) => { const l = g.s.players[c.ctrl].turn.castList ?? []; return l.some((x: any) => x.custom) && l.some((x: any) => !x.custom); });
fix('Tsuriai of Perfect Balance', { Companion: companion('evenCustom'), 'At the beginning of your end step': trig('step:end', { p: 'you' }, [{ op: 'exile', on: 'target0' }, { op: 'may', prompt: 'Return it to the battlefield?', do: [{ op: 'move', on: 'exiled', to: 'battlefield', ctrl: 'owner' }] }], { iff: { fn: 'castBothKinds' }, targets: [{ f: { not: ['Land'] } }] }) });
const twin: Op[] = [{ op: 'copyToken', of: 'event', n: 1, tapped: true, attacking: true, sacAt: 'end' }];
fix('Twinsoul Oread', { 'Whenever this creature or enchanted': [trig('attacks', ETB, twin), trig('attacks', { attached: true }, twin)] });
fix('Twisted Piñata', { '{2}: Target creature': act({ mana: '{2}' }, [{ op: 'rule', rule: 'mustAttack', on: 'target0', until: 'eot' }], { targets: [{ f: THEIR('Creature') }] }) });
fix('Two with Nothing', { 'Discard your hand': spell([], [{ op: 'if', cond: { fn: 'secondOfName' }, then: [{ op: 'discard', who: 'each', all: true }], else: [{ op: 'discard', all: true }] }]) });

// ---- U, V ----
fx('feast', function* (g, ctx) { const t = ctx.targets?.[0]?.[0]; if (t && 'p' in t && g.s.objs[ctx.src].zone === 'battlefield') yield* g.combine([ctx.src, ...g.s.exile.filter(id => g.s.objs[id].owner === t.p && !g.s.objs[id].facedown && g.is(id, 'Permanent'))]); });
fx('combinnihilate', function* (g, ctx, { n }) {
  const [p] = g.s.attackers.filter(a => a.id === ctx.src).map(a => ('p' in a.target ? a.target.p : 1 - ctx.ctrl)), able = p === undefined ? [] : g.controls(p), k = Math.min(n, able.length);
  if (p !== undefined && g.s.objs[ctx.src].zone === 'battlefield') yield* g.combine([ctx.src, ...(yield* g.pick(p, able, k, k, `Choose ${k} permanents to be combined with ${g.chars(ctx.src).name}`, ctx.src, 'sacrifice'))]);
});
fix('Ulamog, Eternal Consumer', { 'When you cast this spell': trig('cast', ETB, [{ op: 'exile', on: 'target0' }], { ...SELF_CAST, targets: [{ f: {}, min: 2, max: 2 }] }), 'When ~ enters': trig('enters', ETB, [{ op: 'call', fn: 'feast' }], { targets: [OPPONENT] }), 'Combinnihilator 4': trig('attacks', ETB, [{ op: 'call', fn: 'combinnihilate', args: { n: 4 } }]) });
const TYPES = ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Instant', 'Land', 'Planeswalker', 'Sorcery'];
fx('chooseType', function* (g, ctx) { g.s.objs[ctx.src].mem.type = TYPES[yield* g.option(ctx.ctrl, TYPES, 'Choose a card type', ctx.src)]; g.touch(); });
test('ofChosenType', (g, _o, c, ch) => ch.types.includes(g.s.objs[c.src]?.mem.type));
const asType = rule('asEnters', { do: [{ op: 'call', fn: 'chooseType' }] });
fix("Umori's Glittering-Cavern", { 'As ~ enters': asType, '{T}: Add one mana of any color': act({ tap: true }, [{ op: 'mana', any: true, n: 1, only: { spell: { fn: 'ofChosenType' } } }], { mana: true }), '{2}{B/G}{B/G}, {T}': act({ mana: '{2}{B/G}{B/G}', tap: true }, [{ op: 'move', on: 'target0', to: 'library' }], { targets: [{ f: { zone: 'graveyard', owner: 'you', fn: 'ofChosenType' } }], args: { less: { iff: { companion: 'Umori, the Collector' }, n: 2 } } }) });
num('umoriDeck', (g, c) => { const d = deckOf(g, c).filter(x => !x.types.includes('Land')); return TYPES.some(t => d.every(x => x.types.includes(t))); });
fix('Umori, the Collector', { Companion: companion('umoriDeck'), 'As ~ enters': asType, 'Spells you cast of the chosen type': rule('spellCost', { who: 'you', f: { fn: 'ofChosenType' }, n: 1 }) });
fix('Underworld Breach', { 'Each nonland card in your graveyard': rule('mayCast', { zone: 'graveyard', f: { not: ['Land'] }, how: { name: 'Escape', extra: { exileGy: { n: 3 } } } }), 'At the beginning of the end step': trig('step:end', undefined, [{ op: 'sacrifice', on: 'this' }]) });
test('sameYard', (g, o, c) => { const first = c.targets?.[0]?.[0]; return !first || !('o' in first) || g.s.objs[first.o].owner === o.owner; });
const hauled = { v: 'mem:exiled' };
fix('Unlicensed Hearse', { '{T}: Exile up to two': act({ tap: true }, [{ op: 'exile', on: ['target0', 'target1'], link: true }], { targets: [upTo(1, { zone: 'graveyard' }), upTo(1, { zone: 'graveyard', other: true, fn: 'sameYard' })] }), "~'s power and toughness": { k: 'static', cda: true, mod: { setPT: [hauled, hauled] } } });
fx('creativity', function* (g, ctx) {
  const first = yield* g.option(ctx.ctrl, ['Add {R} per custom permanent, exile a card per non-custom one', 'Add {R} per non-custom permanent, exile a card per custom one'], 'Fill in the blanks', ctx.src);
  const count = (custom: boolean) => g.controls(ctx.ctrl, { not: ['Land'], token: false, custom }).length;
  for (let i = 0; i < count(first === 0); i++) g.s.players[ctx.ctrl].pool.push({ c: 'R', src: ctx.src });
  yield* run(g, [{ op: 'exileTop', n: count(first !== 0), until: 'eot' }], ctx);
});
fix('Unlock Creativity', { 'Fill in the blanks': spell([], [{ op: 'call', fn: 'creativity' }]), 'Add {R} for each': '', 'Exile the top card': '' });
fix('Unlucky Strike', { 'At the beginning of your upkeep': upkeep([{ op: 'sacrifice', on: 'this' }, { op: 'damage', n: 13, who: 'opp' }], { iff: { amt: [{ v: 'graveyard' }, '=', 13] } }), '{2}{R}, Exile a card': act({ mana: '{2}{R}', exileGy: { n: 1 } }, [{ op: 'damage', n: 1, who: 'opp' }]) });
fx('exileMine', function* (g, ctx) { yield* g.moveAll(yield* g.pick(ctx.ctrl, g.controls(ctx.ctrl, { all: ['Creature'] }), 1, 1, 'Exile a creature you control', ctx.src, 'sacrifice'), 'exile'); }, (g, ctx) => g.controls(ctx.ctrl, { all: ['Creature'] }).length > 0);
const wish = (f: Filter, mods: any[]): Op[] => [{ op: 'pick', f: { ...f, zone: 'outside', owner: 'you' }, n: 1, may: true, as: 'wished', prompt: 'Choose a card you own from outside the game', why: 'search' }, { op: 'move', on: 'wished', to: 'battlefield', mods }];
fix('Unnatural Selection', { 'As an additional cost': keyword('additional', { kwCost: { fn: 'exileMine' } }), 'You may reveal an artifact': spell([], wish({ t: ['Artifact', 'Creature'] }, [{ setColors: '', addTypes: ['Creature'], addSubs: ['Eldrazi'], setPT: [1, 21] }])), 'After the game ends': '' });
fix('Unveil the Future', { 'Prevent all damage': spell([], [{ op: 'rule', rule: 'preventDamage', until: 'eot', args: { exceptFrom: { ctrl: 'you', counter: 'any' } } }, { op: 'experiment', n: 3 }]), 'Experiment 3': '' });
const STONE: Filter = { ctrl: 'you', owner: 'you', all: ['Artifact'], name: 'The Mightstone and Weakstone' };
fx('meldUrza', function* (g, ctx) { const stone = g.controls(ctx.ctrl).find(id => g.chars(id).name === STONE.name && g.s.objs[id].owner === ctx.ctrl), me = g.s.objs[ctx.src]; if (stone === undefined || me.zone !== 'battlefield' || me.owner !== ctx.ctrl) return; yield* g.combine(yield* g.moveAll([ctx.src, stone], 'exile'), { ctrl: ctx.ctrl }); });
fix('Urza, Lord Protector', { '{7}: If you both own': act({ mana: '{7}' }, [{ op: 'call', fn: 'meldUrza' }], { sorcery: true, iff: { have: [STONE, '>=', 1] } }) });
fix('Vehicles Need It', { 'Put an artifact card you own': spell([], wish({ all: ['Artifact'] }, [{ setTypes: ['Kindred', 'Artifact'], setSubs: ['Angel', 'Vehicle'], setPT: [4, 4], kw: { flying: 1 }, grant: [crew(3)] }])) });
fix('Vessel of the Cycle', { '{T}: If this permanent is a creature': act({ tap: true }, [{ op: 'if', cond: { this: { all: ['Creature'] } }, then: [{ op: 'sacrifice', f: { all: ['Creature'] }, n: 1 }] }, { op: 'mana', options: [['B', 'B']] }], { mana: true }) });
const churn: Op[] = [{ op: 'discard', n: { v: 'toughness' } }, { op: 'draw', n: { v: 'power' } }];
fx('titanform', function* (g, ctx) { yield* castCopy(g, ctx.ctrl, ctx.src, { mods: [{ addSubs: ['Eldrazi'], setPT: [8, 8] }] }); });
fix('Visionary of Unfathomable Sights', { 'Titanform {7}': act({ mana: '{7}', exileThis: true }, [{ op: 'call', fn: 'titanform' }], { zone: 'hand', sorcery: true }), 'Whenever this creature enters or attacks': [trig('enters', ETB, churn), trig('attacks', ETB, churn)], 'When this creature enters or attacks': [trig('enters', ETB, churn), trig('attacks', ETB, churn)] });
num('oneOrBoth', (g, c) => (g.s.objs[c.src]?.mem.attackedTurn === g.s.turn ? 2 : 1));
const RIDES: Filter = { t: ['Creature', 'Vehicle'] };
fix('Vitu-Ghazi Colossus', { 'At the beginning of your second main phase': pickOne(trig('step:main2', { p: 'you' }, []), [['Creature and Vehicle spells you cast this turn have convoke', [{ op: 'rule', rule: 'spellsHave', until: 'eot', affects: { ...RIDES, ctrl: 'you' }, args: { kw: ['convoke'] } }]], ['Look at the top card any time and cast creature and Vehicle spells from the top of your library', [{ op: 'rule', rule: 'seeTop', until: 'eot' }, { op: 'rule', rule: 'mayCast', until: 'eot', args: { zone: 'library', f: RIDES, how: { name: 'Vitu-Ghazi' } } }]]], { fn: 'oneOrBoth' }), '• Creature and Vehicle': '', '• Until end of turn': '' });
fx('giveEmbalm', function* (g, ctx) { for (const id of refs(g, 'target0', ctx)) g.effect({ src: ctx.src, ctrl: ctx.ctrl, until: 'eot', objs: [id], mod: { grant: line(`Embalm ${g.chars(id).cost || '{0}'}`, '') } }); });
fix('Vizier of Second Glory', { 'When this creature enters': trig('enters', ETB, [{ op: 'call', fn: 'giveEmbalm' }], { targets: [{ f: YARD('Creature') }] }) });
fix('Vizkopa Bank Manager', { '{2}: Target player gains': act({ mana: '{2}' }, [{ op: 'control', on: 'this', who: 'targetP0' }], { targets: [PLAYER] }), 'Whenever an opponent casts their first': trig('cast', { p: 'opp', n: ['=', 1] }, [{ op: 'may', who: 'event.p', cost: { mana: '{1}' }, prompt: 'Pay {1} to draw a card? If you don\'t, you get a debt counter.', do: [{ op: 'draw', who: 'event.p', n: 1 }], else: [{ op: 'counters', on: 'this', kind: '+1/+1', n: 1 }, { op: 'playerCounters', who: 'event.p', kind: 'debt', n: 1 }] }]) });
num('eventOnBoard', (g, c) => c.ev?.obj !== undefined && g.s.objs[c.ev.obj]?.zone === 'battlefield');
fix('Volgoth, Plaything Ripper', { Companion: companion('always', [{ op: 'conjure', name: "Squee's Toy", n: 8, to: 'library', shuffle: true }]), 'Whenever you activate an ability': trig('activate', { p: 'you', is: { mana: false }, obj: { all: ['Artifact'] }, fn: 'eventOnBoard' }, [{ op: 'may', prompt: 'Sacrifice that artifact to draw a card and copy the ability?', why: 'sacrifice', do: [{ op: 'sacrifice', on: 'event' }, { op: 'draw', n: 1 }, { op: 'copySpell', on: 'event', n: 1 }] }]) });
const oil = { v: 'counters:oil' };
fix("Vorinclex's Motorworks", { 'At the beginning of combat': trig('step:combat', { p: 'you' }, [{ op: 'counters', on: 'this', kind: 'oil', n: 1 }, token(1, 'Vehicle', 'Artifact — Vehicle', 'G', oil, oil, [keyword('trample'), keyword('haste'), crew(1)])]) });
fix('Vraska, the Coiling Usurper', { 'Whenever a creature deals combat damage': trig('damaged', { self: true, is: { combat: true } }, [{ op: 'petrify', on: 'event.by' }]) });

// ---- W ----
const lonely = { have: [{ ctrl: 'you', name: 'Wailbounder' }, '=', 0] }, grief: Op[] = [{ op: 'exile', on: 'this' }];
fix('Wailbounder', { 'When this creature enters': trig('enters', ETB, [{ op: 'move', on: 'target0', to: 'battlefield' }, { op: 'mod', on: 'it', until: 'whileObj', mod: { grant: [trig('leaves', undefined, grief, { iff: lonely, text: 'When you control no permanents named Wailbounder, exile this creature.' })] } }, { op: 'if', cond: lonely, then: [{ op: 'delay', at: 'end', do: [], text: '' }, { op: 'exile', on: 'it' }] }], { targets: [{ f: YARD('Creature') }] }) });
fx('otherSideUp', function* (g, ctx, { counters }) { const now = ctx.ev?.now, back = g.def(g.s.objs[ctx.src].orig).back; if (now !== undefined && back && g.s.objs[now].zone === 'graveyard') yield* g.move(now, 'battlefield', { defs: [back], counters }); });
fix('Walker of Good and Evil', { 'When this creature dies': trig('dies', ETB, [{ op: 'call', fn: 'otherSideUp', args: { counters: { finality: 1 } } }]) });
fix('Walker of the Finest Things', { 'Remove X +1/+1 counters': act({ counters: { kind: '+1/+1', n: { v: 'x' } } }, [{ op: 'mill', n: { v: 'x' } }, { op: 'mill', n: { v: 'x' } }, { op: 'pick', f: { ...YARD('Permanent'), mv: ['=', { v: 'x' }] }, n: 1, as: 'finest', prompt: 'Return a permanent card to the battlefield', why: 'reanimate' }, { op: 'move', on: 'finest', to: 'battlefield' }], { args: { minX: 1 } }) });
fix('Waterbending Mastery', { 'Spells you cast and abilities': [rule('allWaterbend'), rule('spellsHave', { kw: ['waterbend'] }, { affects: { ctrl: 'you' } })] });
fx('allOne', function* (g, ctx) { const ids = g.s.battlefield.filter(id => g.is(id, 'Creature')); yield* g.combine(yield* g.moveAll(ids, 'exile'), { ctrl: ctx.ctrl }); });
fix('We Are All One', { 'Each player exiles all creatures': spell([], [{ op: 'call', fn: 'allOne' }]) });
fix('Well-Balanced Account', { 'Whenever you lose life from your debt': trig('debtLoss', { p: 'you' }, [{ op: 'draw', n: { v: 'n' } }]) });
fix('What Argoth Had', { 'Flashback {1}{G}': [...line('Flashback {1}{G}', ''), keyword('alternative', { args: { zone: 'graveyard', how: { name: 'Flashback', after: 'exile', cost: { exileGy: { f: { all: ['Artifact'] }, n: 1 } } } } })] });
const dryad = say('Create a 1/1 green Forest Dryad land creature token.')[0];
fx('argothReturns', function* (g, ctx) { const ids = g.s.battlefield.filter(id => !g.is(id, 'Creature') && !g.is(id, 'Land')), by = [0, 1].map(p => ids.filter(id => g.s.objs[id].ctrl === p)); yield* g.moveAll(ids, 'exile'); for (const p of [ctx.ctrl, 1 - ctx.ctrl]) yield* run(g, [{ ...dryad, n: by[p].filter(id => g.s.objs[id].zone === 'gone').length }], { ...ctx, ctrl: p }); });
fix('What Nature Giveth', { 'Exile all noncreature': spell([], [{ op: 'call', fn: 'argothReturns' }]) });
fix('Where Dreams Once Drifted', { Landstorm: trig('landPlayed', ETB, [{ op: 'copyToken', of: 'this', n: { v: 'allTurn:casts' } }], { text: 'Landstorm' }), 'This land enters tapped': [rule('entersTapped'), rule('entersWith', { kind: 'stun', n: 1 })] });
fix('Where Lies Hide', { 'When you unlock this door': trig('unlock', ETB, [{ op: 'exile', on: 'target0', link: true }], { targets: [{ f: { all: ['Creature'], other: true }, min: 0, max: 3, zones: ['battlefield', 'graveyard'] }] }), 'When this Room leaves': trig('leaves', ETB, [{ op: 'pick', from: 'mem.exiled', f: { fn: 'inExile' }, n: 99, as: 'back_' }, { op: 'move', on: 'back_', to: 'hand' }]) });
test('exiledWithMine', (g, o, c) => o.zone === 'exile' && g.controls(c.ctrl).some((id: number) => Object.entries(g.s.objs[id].mem).some(([k, v]) => ['exiled', 'inside', 'encoded'].includes(k) && Array.isArray(v) && v.includes(o.id))));
fix('Where Truth Reveals', { 'You may cast cards exiled': rule('mayCast', { zone: 'exile', anyOwner: true, f: { fn: 'exiledWithMine' }, how: { name: 'Truth', anyColor: true } }) });
fx('abduct', function* (g, ctx) {
  const [id] = refs(g, 'target0', ctx);
  if (id === undefined) return;
  const [note] = yield* g.createTokens(g.s.objs[id].owner, 'token:Ransom Note', 1);
  if (note !== undefined && g.s.objs[note].zone === 'battlefield') g.effect({ src: note, ctrl: ctx.ctrl, until: 'whileSrc', objs: [id], mod: { controller: ctx.ctrl } });
});
fix('Who Could It Be?', { 'Gain control of target creature': spell([{ f: THEIR('Creature') }], [{ op: 'call', fn: 'abduct' }]) });
fx('wildGuess', function* (g, ctx) {
  const p = ctx.ctrl, type = TYPES[yield* g.option(p, TYPES, 'Choose a card type', ctx.src)], names = [...new Set(g.s.zones.library[p].map(id => g.chars(id).name))].sort();
  if (!names.length) return;
  const name = names[yield* g.option(p, names, 'Choose a card name', ctx.src)];
  g.shuffle(p);
  const [top] = g.s.zones.library[p];
  g.s.objs[top].seen = 3; g.log(`${g.who(p)} guessed ${type}, ${name}. Revealed: ${g.chars(top).name}`);
  if (g.chars(top).name === name && !g.is(top, 'Land')) yield* run(g, [{ op: 'castFree', on: 'hit_', may: true }], { ...ctx, vars: { hit_: [top] } }); else if (g.is(top, type)) yield* g.draw(p);
});
fix('Wild Guess', { 'Choose a card type': spell([], [{ op: 'call', fn: 'wildGuess' }]) });
fix('Wisened Stomper', { 'Whenever you cast a noncreature spell': pickOne(trig('cast', { p: 'you', obj: { not: ['Creature'] } }, [], { iff: { this: { attacking: true } } }), [['Tap target creature and put a stun counter on it', [{ op: 'tap', on: 'target0' }, { op: 'counters', on: 'target0', kind: 'stun', n: 1 }], [CREATURE]], ['Untap target creature and put a +1/+1 counter on it', [{ op: 'untap', on: 'target0' }, { op: 'counters', on: 'target0', kind: '+1/+1', n: 1 }], [CREATURE]]]), '• Tap target creature': '', '• Untap target creature': '' });
fix('Witness Protection', { 'Enchanted creature loses all': stat({ ref: 'attached' }, { loseAll: true, setTypes: ['Creature'], setSubs: ['Citizen'], setColors: 'GW', setPT: [1, 1], setName: 'Legitimate Businessperson' }) });
num('convokedBy', (g, c) => g.s.objs[c.src]?.mem.cast?.convoked?.length ?? 0);
fix('Woodlings Shepherd', { 'When this creature enters': trig('enters', ETB, [{ ...say('Create a 1/1 green Saproling creature token.')[0], n: { fn: 'convokedBy' } }]) });
num('wholePool', (g, c) => !!g.s.players[c.ctrl].game.wholePool);
const anyMana = act({ tap: true }, [{ op: 'mana', any: true, n: 1 }], { mana: true, text: '{T}: Add one mana of any color.' });
fix('Worldknit', { 'As long as every card': stat(MY('Land'), { grant: [anyMana] }, { iff: { fn: 'wholePool' } }) });
fix('Worldwake', { 'Return all land cards': spell([], [{ op: 'move', all: YARD('Land'), to: 'battlefield' }, { op: 'counters', all: { ctrl: 'you', t: ['Creature', 'Land'] }, kind: '+1/+1', n: 1 }, { op: 'pick', f: MY('Land'), n: 99, may: true, as: 'awake', prompt: 'Choose lands to become 0/0 Elementals', why: 'animate' }, { op: 'mod', on: 'awake', mod: { addTypes: ['Creature'], addSubs: ['Elemental'], setPT: [0, 0] }, until: 'whileObj' }, { op: 'mod', all: MY('Creature'), mod: { kw: { haste: 1 } }, until: 'eot' }]) });
fix('Written in the Stars', { 'You may look at the top card': rule('seeTop'), 'You may cast enchantment spells': rule('mayCast', { zone: 'library', f: { all: ['Enchantment'] }, how: { name: 'Stars' } }) });

// ---- Y, Z ----
// Lands exiled for a Pokémon can each be tapped once a turn for its abilities.
const energy = (g: Game, ctx: any): number[] => { const m = g.s.objs[ctx.src].mem, used = m.energyUsed?.turn === g.s.turn ? m.energyUsed.ids : []; return (m.energy ?? []).filter((id: number) => g.s.objs[id]?.zone === 'exile' && !used.includes(id)); };
const makes = (g: Game, id: number, c: string) => g.chars(id).abilities.some(a => a.mana && (a.do![0].any || (a.do![0].options ?? []).some((o: string[]) => o.includes(c))));
const zap = (total: number) => [function* (g: Game, ctx: any): Generator<any, void, any> { const free = energy(g, ctx), red = free.find(id => makes(g, id, 'R'))!, ids = [red, ...free.filter(id => id !== red)].slice(0, total), m = g.s.objs[ctx.src].mem; m.energyUsed = { turn: g.s.turn, ids: [...(m.energyUsed?.turn === g.s.turn ? m.energyUsed.ids : []), ...ids] }; }, (g: Game, ctx: any) => energy(g, ctx).length >= total && energy(g, ctx).some(id => makes(g, id, 'R'))] as const;
fx('energy1', zap(1)[0], zap(1)[1]); fx('energy2', zap(2)[0], zap(2)[1]);
num('canCharge', (g, c) => g.s.players[c.ctrl].landsPlayed < 1 && g.s.zones.hand[c.ctrl].some(id => g.is(id, 'Land')));
fx('charge', function* (g, ctx) { const p = ctx.ctrl, [id] = yield* g.pick(p, g.s.zones.hand[p].filter(x => g.is(x, 'Land')), 1, 1, 'Exile a land from your hand as energy', ctx.src, 'discard'); if (id === undefined) return; g.s.players[p].landsPlayed++; const now = yield* g.move(id, 'exile'); if (now !== undefined) (g.s.objs[ctx.src].mem.energy ??= []).push(now); });
fix('Yamper', { 'Pokémon': rule('special', { main: true, when: { fn: 'canCharge' }, do: [{ op: 'call', fn: 'charge' }], text: 'Exile a land from your hand as energy' }), 'Zap —': act({ tap: true, fn: 'energy1' }, [{ op: 'damage', n: 1, to: 'target0' }, { op: 'counters', on: 'target0', kind: 'stun', n: 1 }], { targets: [CREATURE] }), 'Ball Fetch!': act({ tap: true, fn: 'energy2' }, [{ op: 'move', on: 'target0', to: 'hand' }, { op: 'discard', n: 1 }], { targets: [{ f: YARD('Artifact') }] }) });
const fallen = (g: Game, c: any): number => (c.ev?.objs ?? []).filter((id: number) => g.s.objs[id] && g.is(id, 'Creature') && !g.s.objs[id].token && g.s.objs[id].card !== g.s.objs[c.src]?.card).length;
num('fallen', fallen);
fix('Yaszen, Ascendant Commander', { 'Whenever another nontoken creature card': trig('gyIn', { p: 'you', fn: 'fallen' }, [{ ...say('Create a 1/1 red and white Soldier creature token with formation.')[0], n: { fn: 'fallen' } }]) });
fix("Yawgmoth's Testament", { 'Until end of turn, you may play': spell([], [{ op: 'rule', rule: 'mayCast', until: 'eot', args: { zone: 'exile', f: { owner: 'you', fn: 'faceUp' }, lands: true, how: { name: 'Testament' } } }, { op: 'rule', rule: 'goesTo', until: 'eot', affects: { owner: 'you', token: false }, args: { from: ['graveyard', 'exile'], to: 'library' } }]), 'If a card would be put': '' });
fix('Yolov’s Refined Technique', { 'If casting a spell causes': rule('triggerAgain', { when: { is: { e: 'cast' }, this: { all: ['Creature'] } } }), 'Whenever you put one or more counters': trig('counters', { obj: { ...MY('Creature'), name: 'The Experiment' } }, [{ op: 'call', fn: 'spreadCounters' }]) });
fx('spreadCounters', function* (g, ctx) { const kind = (ctx.ev as any)?.kind, n = ctx.ev?.n ?? 0; if (kind && n > 0) for (const id of g.controls(ctx.ctrl, { all: ['Creature'] })) if (id !== ctx.ev!.obj && !g.chars(id).names.includes('The Experiment')) yield* g.addCounters(id, kind, n); });
num('bigDeck', (g, c) => (g.s.players[c.ctrl].game.deckSize ?? 0) >= 60);
const cheaper = (name: string): Ab => rule('selfCost', { n: 2 }, { iff: { companion: name } });
const entering = { is: { e: 'enters' } };
fix("Yorion's Encouragement", { 'This spell costs {2} less': cheaper('Yorion, Sky Nomad'), 'If a permanent entering': [rule('triggerAgain', { when: entering }), rule('triggerAgain', { when: entering }, { iff: { fn: 'bigDeck' } })] });
fix('Yorion, Sky Nomad', { Companion: companion('bigDeck'), 'When ~ enters': trig('enters', ETB, [{ op: 'pick', f: { ctrl: 'you', owner: 'you', not: ['Land'], other: true }, n: 99, may: true, as: 'flock', prompt: 'Exile any number of your other nonland permanents until the end step', why: 'blink' }, { op: 'blink', on: 'flock', at: 'end' }]) });
const STORY = [['Surveil 3', 'Draw a card', 'Gain 6 life'], ['artifacts', 'creatures', 'enchantments'], ['a card named Your Own Story', 'each other permanent card with mana value 2 or less']];
fx('story', function* (g, ctx) { const mem = g.s.objs[ctx.src].mem; mem.story = []; for (const [i, options] of STORY.entries()) mem.story.push(yield* g.option(ctx.ctrl, options, `Fill the blank in chapter ${'I'.repeat(i + 1)}`, ctx.src)); });
fx('tell', function* (g, ctx, { n }) {
  const pick = g.s.objs[ctx.src].mem.story?.[n - 1] ?? 0;
  if (n === 1) return void (yield* run(g, [[{ op: 'surveil', n: 3 }], [{ op: 'draw', n: 1 }], [{ op: 'gain', n: 6 }]][pick], ctx));
  if (n === 2) { const all = [['Artifact'], ['Creature'], ['Enchantment']][pick]; if (g.controls(ctx.ctrl, { all }).length >= 2) yield* run(g, [{ op: 'destroy', all: { all, other: true } }], ctx); return; }
  yield* run(g, [{ op: 'delay', at: 'end', do: [{ op: 'call', fn: 'tellEnd', args: { pick, card: g.s.objs[ctx.src].card } }], text: `Return ${STORY[2][pick]} to your hand.` }], ctx);
});
fx('tellEnd', function* (g, ctx, { pick, card }) {
  const yard = g.s.zones.graveyard[ctx.ctrl], name = 'Your Own Story';
  const ids = pick === 0 ? yard.filter(id => g.chars(id).name === name).slice(0, 1) : yard.filter(id => g.s.objs[id].card !== card && g.is(id, 'Permanent') && g.chars(id).mv <= 2);
  yield* g.moveAll(ids, 'hand', { seen: 3 });
});
fix('Your Own Story', { 'Fill the blanks': rule('asEnters', { do: [{ op: 'call', fn: 'story' }] }), ...Object.fromEntries([1, 2, 3].map(n => [`${'I'.repeat(n)} —`, chapter(n, [{ op: 'call', fn: 'tell', args: { n } }])])) });
fx('encodeOnMe', function* (g, ctx) { for (const id of refs(g, 'target0', ctx)) { const now = yield* g.move(id, 'exile'); if (now !== undefined && g.s.objs[ctx.src].zone === 'battlefield') { (g.s.objs[ctx.src].mem.encoded ??= []).push(now); g.touch(); } } });
fix('ZebZeb, Master Detective', { 'Whenever ~ attacks': trig('attacks', ETB, [{ op: 'may', cost: { sac: { f: { all: ['Clue'] }, n: 1 } }, prompt: 'Sacrifice a Clue to encode a card on ZebZeb?', do: [{ op: 'reflex', targets: [{ f: { ...IS, zone: 'graveyard' } }], do: [{ op: 'call', fn: 'encodeOnMe' }] }] }]) });
fix("Zirda's Joy", { 'This spell costs {2} less': cheaper('Zirda, the Dawnwaker'), 'Cycling {3}, hopping': 'Cycling {3}\nHopping {3}' });
num('zirdaDeck', (g, c) => deckOf(g, c).every(d => !d.types.some(t => ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Land', 'Planeswalker'].includes(t)) || d.supers.includes('Basic') || d.abilities.some(a => a.k === 'act')));
fix('Zirda, the Dawnwaker', { Companion: companion('zirdaDeck'), 'Abilities you activate': rule('abilityCost', { who: 'you', notMana: true, n: 2, floor: true }) });
fx('zixvara', function* (g, ctx) { const x = ctx.x ?? g.s.objs[ctx.src].mem.x ?? 0, y = g.s.objs[ctx.src].mem.y ?? 0, kinds = ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Land', 'Planeswalker'], ids = cubeCards(g, ctx.ctrl, x, d => d.types.some(t => kinds.includes(t)) && manaValue(d.cost) <= y); putBack(g, [], ids); g.log(`Revealed from the cube: ${ids.map(id => g.chars(id).name).join(', ')}`); yield* g.moveAll(ids, 'battlefield', { ctrl: ctx.ctrl }); });
fix("Zix'vara T'zashat", { 'When ~ enters': trig('enters', ETB, [{ op: 'call', fn: 'zixvara' }]) });
num('droveIt', (_g, c) => !!c.ev?.by?.includes(c.src));
fx('driveAll', function* (g, ctx) { for (const id of g.controls(ctx.ctrl, { all: ['Vehicle'] })) if (id !== ctx.ev?.obj) { const m = g.s.objs[id].mem; m.crew = { turn: g.s.turn, ids: [...(m.crew?.turn === g.s.turn ? m.crew.ids : []), ctx.src] }; g.effect({ src: ctx.src, ctrl: ctx.ctrl, until: 'eot', objs: [id], mod: { addTypes: ['Creature'] } }); } });
fix('נהג תורן', { 'This creature is the only': [rule('onlyCrew'), rule('crewBonus', { n: 99 }, { affects: { ref: 'this' } }), trig('crewed', { p: 'you', fn: 'droveIt' }, [{ op: 'call', fn: 'driveAll' }])] });
fix('“Everything Must Go” Season', { 'If an effect would create': rule('tokenTimes', { n: 2 }), 'If an effect would put one or more counters': rule('counterTimes', { n: 2 }), 'At the beginning of each end step': trig('step:end', undefined, [{ op: 'sacrifice', f: { token: true }, all: true }, { op: 'removeCounters', all: { ctrl: 'you' }, kind: 'any' }]) });
fix('Palisade Champion', { 'You have formation': rule('playerFormation') });
fix('Misinformation Spreader', { 'At the beginning of your end step': trig('step:end', { p: 'you' }, [{ op: 'draw', n: { count: { zone: 'graveyard', name: 'Confusion' } } }]) });
void encode; void draftOnly;
