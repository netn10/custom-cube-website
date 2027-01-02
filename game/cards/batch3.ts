// Cards A to E, second round: text that needs its own code.
import { COMBAT_PHASE } from '../engine/game.ts';
import { castCopy, castFree, retarget } from '../engine/cast.ts';
import { fx, num, test } from './functions.ts';
import { act, ANY, ETB, fix, MY, OPPONENT, peek, rule, spell, stat, THEIR, trig, YARD } from './script.ts';
import { amt, companion, CREATURE, cubeCards, deckOf, demonstrate, draftOnly, HANDLERS, keyword, matches, putBack, read, refs, run, say, suspend, swapDoors, token, unearth, upTo } from './shared.ts';

const KINDS = ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Planeswalker'];

fix('Abstruse Appropriation', { 'Exile target nonland permanent': spell([{ f: { not: ['Land'] } }], [{ op: 'exile', on: 'target0' }, { op: 'mayPlay', on: 'exiled', until: 'game', lands: false, how: { anyColor: 'colorless' } }]) });
fix("Agatha's Soul Cauldron", { 'You may spend mana as though': rule('anyColorAbilities', {}, { affects: MY('Creature') }), 'Creatures you control with +1/+1 counters': stat({ ...MY('Creature'), counter: '+1/+1' }, { fn: 'exiledAbilities' }),
  '{T}: Exile target card': act({ tap: true }, [{ op: 'exile', on: 'target0', link: true }, { op: 'call', fn: 'keep', args: { from: 'exiled', f: { all: ['Creature'] }, as: 'creature' } }, { op: 'if', cond: { var: 'creature' }, then: [{ op: 'reflex', targets: [{ f: MY('Creature') }], do: [{ op: 'counters', on: 'target0', kind: '+1/+1', n: 1 }] }] }], { targets: [{ f: { zone: 'graveyard' } }] }) });
fix('Agent of Acquisitions', { 'Draft this card': draftOnly(), 'Instead of drafting': draftOnly() });
num('akulDeck', (g, c) => deckOf(g, c).every(d => d.types.includes('Land') || /sacrifice|token/i.test(d.text)));
fix('Akul, Dirtiest Gun in the Junction', { Companion: companion('akulDeck') });
fx('giveSpell', function* (g, ctx) {
  const item = g.s.stack.find(i => i.id === ctx.ev?.item), t = ctx.targets?.[0]?.[0];
  if (!item || !t || !('p' in t)) return;
  item.ctrl = t.p; if (item.obj !== undefined) g.s.objs[item.obj].ctrl = t.p;
  g.touch();
  if (item.targets.flat().length && (yield* g.confirm(t.p, `Choose new targets for ${g.chars(item.src).name}?`, item.src, 'retarget'))) yield* retarget(g, t.p, item);
});
fix('Altruistic Channeler', { '{T}: Add {W}{W}{W}': act({ tap: true }, [{ op: 'mana', options: [['W', 'W', 'W']], only: { spell: {} }, then: { when: {}, targets: [OPPONENT], do: [{ op: 'call', fn: 'giveSpell' }] } }], { mana: true }) });
fx('gainCipher', function* (g, ctx) {
  const item = g.s.stack.find(i => i.id === ctx.ev?.item);
  if (!item?.obj || g.kw(item.obj, 'cipher')) return;
  (g.s.objs[item.obj].mem.kw ??= []).push('cipher');
  item.vars.encodeOnly = [ctx.src]; item.vars.encodeStrict = true;
  g.touch();
});
fix('Anhelo, Dashing Artist', { 'Whenever you cast an instant or sorcery spell from your hand': trig('cast', { p: 'you', obj: { t: ['Instant', 'Sorcery'] }, is: { from: 'hand' } }, [{ op: 'call', fn: 'gainCipher' }]),
  '{3}{U}{B}{R}': act({ mana: '{3}{U}{B}{R}' }, [{ op: 'mod', on: 'this', mod: { kw: { 'cant be blocked': 1 } }, until: 'eot' }, { op: 'when', until: 'eot', trig: trig('attacks', ETB, [{ op: 'untap', on: 'this' }], { text: 'Untap Anhelo.' }) }, { op: 'extraPhase', now: true, steps: COMBAT_PHASE }]) });
fix('Animar, Corrupted Essence', { 'Once during each of your turns': rule('mayCast', { zone: 'graveyard', f: { not: ['Creature'], mv: ['<=', { v: 'power', of: 'this' }] }, how: { name: 'Animar', once: 'animar', after: 'exile' } }, { iff: { yourTurn: true } }) });
fix('Anzrag', { 'All creatures able to block': rule('lure', {}, { affects: { ref: 'this' } }), 'Discard your hand': act({ discardHand: true }, [{ op: 'if', cond: { var: 'discarded' }, then: [{ op: 'mod', on: 'this', mod: { kw: { hexproof: 1, indestructible: 1 } }, until: 'eot' }] }, { op: 'tap', on: 'this' }]) });
fix('Arboria Survivalist', { 'Whenever you activate an ability': trig('activate', { p: 'you', obj: { all: ['Artifact'], other: true } }, [{ op: 'exile', on: 'event', link: true }]),
  'Whenever this creature attacks': trig('attacks', ETB, [{ op: 'pick', from: 'mem.exiled', f: { fn: 'inExile' }, n: 1, as: 'model', prompt: 'Copy which card?' }, { op: 'copyToken', of: 'model', n: 1 }]) });
fix('Arcane Heist', { 'You may cast target': spell([{ f: { t: ['Instant', 'Sorcery'], zone: 'graveyard', owner: 'opp' } }], [{ op: 'castFree', on: 'target0', may: true, how: { after: 'exile' } }]) });
const scrap = { t: ['Artifact', 'Creature'], zone: 'graveyard' as const, owner: 'you' as const };
fix('Armix of the Scrapped Past', { 'Armix gets': stat({ ref: 'this' }, { pt: [{ count: { ...scrap, fn: 'hasActivated' } }, { count: { ...scrap, fn: 'hasActivated' } }] }), 'During your turn': rule('activeInGraveyard', {}, { affects: scrap, iff: { yourTurn: true } }) });
fix('Artistic Strike', { 'This spell deals 3 damage': spell([{ ...ANY, f: { any: [ANY.f, { fn: 'onStack' }] }, zones: ['battlefield', 'stack'] }], [{ op: 'damage', n: 3, to: 'target0' }]) });
fix('Ash Blossoms', { 'Whenever a creature you control enters this turn': spell([], [{ op: 'when', until: 'eot', trig: trig('enters', { obj: MY('Creature') }, [{ op: 'counters', on: 'event', kind: '+1/+1', n: 1 }, { op: 'mod', on: 'event', mod: { kw: { haste: 1 } }, until: 'eot' }], { text: 'Put a +1/+1 counter on it and it gains haste.' }) }, ...say('Create a 1/1 green Mountain Dryad land creature token.')]), 'Create a 1/1 green': '' });
fix('Aspiring Speedbrooder', { 'Level up': act({ tapOthers: { f: { all: ['Creature'] }, power: 2 } }, [{ op: 'counters', on: 'this', kind: 'level', n: 1 }], { sorcery: true }) });
const drawOnHit = trig('combatDamagePlayer', ETB, [{ op: 'draw', n: 1 }], { text: 'Whenever this creature deals combat damage to a player, draw a card.' });
fix('Astral Force', { '{2}{U}': act({ mana: '{2}{U}' }, [{ op: 'mod', on: 'this', mod: { addTypes: ['Creature'], addSubs: ['Monk'], setPT: [1, 1], kw: { prowess: 1 }, grant: [drawOnHit] }, until: 'eot' }]) });
fix('Atlas of Lost Dreams', { 'At the start of the game': rule('gameStart', { zone: ['library', 'hand'], do: [{ op: 'may', prompt: 'Reveal Atlas of Lost Dreams to conjure Vault of Broken Dreams into your library?', do: [{ op: 'reveal', on: 'this' }, { op: 'conjure', name: 'Vault of Broken Dreams', n: 1, to: 'library', shuffle: true }] }] }) });
fx('crewCopies', function* (g, ctx) {
  const crew = g.s.objs[ctx.src].mem.crew;
  ctx.vars.riders = crew?.turn === g.s.turn ? [...new Set(crew.ids as number[])].filter(id => g.s.objs[id] && !g.isToken(g.s.objs[id])) : [];
  yield* run(g, [{ op: 'copyToken', of: 'riders', n: 1 }], ctx);
});
fix('Awakened Totem-Treant', { 'Whenever this Vehicle attacks': trig('attacks', ETB, [{ op: 'call', fn: 'crewCopies' }]) });
fix("Baldur's Gate Wilderness", Object.fromEntries(['Crash Landing', 'Goblin Camp', 'Emerald Grove', "Auntie's Teahouse", 'Defiled Temple', 'Mountain Pass', 'Ebonlake Grotto', 'Grymforge', 'Githyanki Crèche', 'Last Light Inn', 'Reithwin Tollhouse', 'Moonrise Towers', 'Gauntlet of Shar', "Balthazar's Lab", 'Circus of the Last Days', 'Undercity Ruins', 'Steel Watch Foundry', "Ansur's Sanctum", 'Temple of Bhaal'].map(x => [x, '']))); // the rooms themselves are in functions.ts
fix("Bant's Finest", { 'Whenever a creature you control attacks alone': trig('attackAlone', { p: 'you' }, [{ op: 'may', cost: { mana: '{1}{U}{U}' }, prompt: 'Pay {1}{U}{U} for a full-size copy? Otherwise the token is 1/1.', do: [{ op: 'copyToken', of: 'event', n: 1, tapped: true, attacking: true }], else: [{ op: 'copyToken', of: 'event', n: 1, tapped: true, attacking: true, mods: [{ setPT: [1, 1] }] }] }]) });
num('baraDeck', (g, c) => { const d = deckOf(g, c), n = (f: (x: any) => boolean) => d.filter(f).length; return n(x => x.subs.includes('Vehicle')) > n(x => x.types.includes('Creature')); });
num('withVehicle', (g, c) => (c.ev?.objs ?? []).includes(c.src) && c.ev!.objs.some((id: number) => id !== c.src && g.is(id, 'Vehicle')));
fix('Bara-Loca, Good-Luck Omen', { Companion: companion('baraDeck'), 'Whenever ~ and at least one Vehicle attack': trig('attackWith', { p: 'you', fn: 'withVehicle' }, [{ op: 'token', token: 'Crystal Ship', n: 1 }]) });
test('sharesOwner', (g, o, c) => { const [a] = refs(g, 'target0', c); return a === undefined || (a !== o.id && g.s.objs[a].owner === o.owner); });
fx('mutate', function* (g, ctx, { top, under }) {
  const a = refs(g, top, ctx), b = refs(g, under, ctx);
  if (!a.length || !b.length) return;
  yield* g.combine([...a, ...b], { mods: [{ fn: 'onlyTop' }] });
});
fix('Be as One', { 'Put target creature over or under': spell([CREATURE, { f: { all: ['Creature'], fn: 'sharesOwner' }, note: 'Choose another creature with the same owner' }], [{ op: 'modes', modes: [{ text: 'The first creature goes on top', do: [{ op: 'call', fn: 'mutate', args: { top: 'target0', under: 'target1' } }] }, { text: 'The second creature goes on top', do: [{ op: 'call', fn: 'mutate', args: { top: 'target1', under: 'target0' } }] }] }]) });
fix('Beastie Within', { 'This spell costs {2} less': rule('selfCost', { n: 2, byTarget: { t: ['Permanent'], ctrl: 'opp' } }) });
const MOXEN = ['Mox Pearl', 'Mox Sapphire', 'Mox Jet', 'Mox Ruby', 'Mox Emerald'];
num('fiveMoxen', (g, c) => { const paid = new Set((c.vars.paidBy ?? []).map((id: number) => g.chars(id).name)); return MOXEN.every(n => paid.has(n)); });
fix('Behold the Lost Treasures', { 'Conjure the Five Moxen': spell([], [...MOXEN.map(name => ({ op: 'conjure', name, n: 1, to: 'library' })), { op: 'shuffle' }, { op: 'draw', n: 1 }]), 'Draw a card': '',
  '{W}{U}{B}{R}{G}': act({ mana: '{W}{U}{B}{R}{G}', exileThis: true }, [{ op: 'draw', n: 5 }, { op: 'if', cond: { fn: 'fiveMoxen' }, then: [{ op: 'win' }] }], { zone: 'graveyard' }) });
fix('Bell of Echoing Possibilities', { 'Artifact and creature cards': stat(scrap, { grant: [unearth('{1}{R}{W}')] }) });
fix('Bendable Lightning', { 'This spell costs {1} more': rule('selfCost', { perTarget: '{1}' }), '~ deals 3 damage divided': spell([{ ...ANY, min: 1, max: 3, divide: 3 }], [{ op: 'damage', n: 3, to: 'target0', divided: true }]) });
fix('Biotransference', { 'Creatures you control are artifacts': [stat(MY('Creature'), { addTypes: ['Artifact'] }), rule('cardsAre', { f: { all: ['Creature'], owner: 'you' }, mod: { addTypes: ['Artifact'] } })] });
fix('Blend In', { 'Enchanted creature loses': stat({ ref: 'attached' }, { loseAll: true, setTypes: ['Creature'], setSubs: ['Citizen'], setColors: 'GW', setPT: [1, 1], setName: 'Face in the Crowd', kw: { hexproof: 1, 'cant be blocked': 1 } }), '{3}: This Aura phases out': act({ mana: '{3}' }, [{ op: 'phaseOut', on: 'this' }], { anyPlayer: true }) });
fx('bellow', function* (g, ctx) {
  const [card] = refs(g, 'discarded', ctx), ids = refs(g, 'target0', ctx);
  if (card === undefined) return;
  const c = g.chars(card);
  g.effect({ src: ctx.src, ctrl: ctx.ctrl, until: 'eot', objs: ids, mod: { pt: [c.power, c.toughness], grant: g.def(g.s.objs[card].orig).abilities.filter(a => a.k !== 'spell' && !a.zone) } });
});
fix('Bloodrush Bellow', { '{4}{R/G}{R/G}': act({ mana: '{4}{R/G}{R/G}', discard: { f: { all: ['Creature'] }, n: 1 } }, [{ op: 'call', fn: 'bellow' }], { targets: [{ f: { all: ['Creature'], attacking: true } }] }) });
fix('Blooming Tender', { '{T}: For each color': act({ tap: true }, [{ op: 'mana', from: 'eachColor' }], { mana: true, iff: { fn: 'hitPlayerNow' } }) });
fx('sacMv', function* (g, ctx, _a) {
  const mine = g.controls(ctx.ctrl, { all: ['Creature'] }), sum = (ids: number[]) => ids.reduce((t, id) => t + g.chars(id).mv, 0);
  let picks: number[] = [];
  while (sum(picks) < 6) { const [id] = yield* g.pick(ctx.ctrl, mine.filter(x => !picks.includes(x)), 1, 1, `Sacrifice creatures with total mana value 6 (${sum(picks)} so far)`, ctx.src, 'sacrifice'); picks = [...picks, id]; }
  ctx.vars.sacrificed = yield* g.sacrifice(ctx.ctrl, picks);
}, (g, ctx) => g.controls(ctx.ctrl, { all: ['Creature'] }).reduce((t, id) => t + g.chars(id).mv, 0) >= 6);
fix('Blue-Eyes White Dragon', { 'As an additional cost': keyword('additional', { kwCost: { fn: 'sacMv' } }) });
fix('Body Inspector', { 'When this creature enters': trig('enters', ETB, [{ op: 'token', token: 'Spike', n: 1 }, { op: 'token', token: 'Spike', n: { v: 'allTurn:creaturesDied' } }]) });
fix('Bohn, Beguiling Balladeer', { 'Each nonland card in your hand': rule('foretell', { f: { not: ['Land'] }, less: 2 }) });
fix("Bolas's Citadel", { 'You may look at the top card': rule('seeTop'), 'You may play lands and cast spells': rule('mayCast', { zone: 'library', lands: true, how: { name: 'Citadel', cost: { life: { v: 'mv' } } } }) });
fix('Booster Tutor', { 'Open a sealed': spell([], [{ op: 'call', fn: 'booster' }]) });
fx('gauntlet', function* (g, ctx) { for (const id of g.controls(1 - ctx.ctrl, { all: ['Creature'] })) { yield* run(g, [{ op: 'fight', a: 'target0', b: 'it' }], { ...ctx, vars: { ...ctx.vars, it: [id] } }); yield* g.stateBased(); } });
fix('Boss Encounter', { 'At the beginning of your next combat': spell([], [{ op: 'delay', at: { k: 'trig', on: 'step:combat', when: { p: 'you' }, targets: [{ f: MY('Creature') }] }, do: [{ op: 'call', fn: 'gauntlet' }], text: 'Target creature you control fights each creature you don\'t control.' }]), 'Suspend 2': suspend(2, '{R}{R}'),
  'Thrilling Preparations': trig('countersRemoved', { self: true, is: { kind: 'time' } }, [{ op: 'exileTop', n: 1, until: 'eot', how: { counters: { '+1/+1': 2 }, countersFor: 'Creature' } }], { zone: 'exile' }) });
fix("Bounteous, Mankind's Reach to Heaven", { '{2}{W}{W}, {T}: Return to the battlefield': act({ mana: '{2}{W}{W}', tap: true }, [{ op: 'move', on: 'target0', to: 'battlefield' }], { targets: [{ f: { ...YARD('Permanent'), fn: 'diedThisTurn' } }] }) });
fix('Brewer’s Troubles', { 'When this enchantment enters': trig('enters', ETB, [{ op: 'flag', name: 'tokensAreCards' }]) });
fix('Broken Mirage', { 'You may have this enchantment enter as a copy': rule('copyAs', { do: [{ op: 'call', fn: 'becomeCopy', args: { f: {}, mods: [{ addTypes: ['Enchantment'] }], tokenMods: [{ grant: [trig('step:end', undefined, [{ op: 'sacrifice', on: 'this' }], { text: 'At the beginning of the end step, sacrifice this token.' })] }] } }] }) });
const heat = trig('combatDamagePlayer', ETB, [{ op: 'mana', combo: 'R', n: { v: 'n' }, keep: true }], { text: 'Add that much {R}. You keep it this turn.' });
fix('Burning-Tree Promiser', { 'Whenever this creature deals combat damage': heat, Bloodrush: act({ mana: '{1}{R}{R}', discardThis: true }, [{ op: 'mod', on: 'target0', mod: { pt: [5, 5], grant: [heat] }, until: 'eot' }], { zone: 'hand', targets: [{ f: { all: ['Creature'], attacking: true } }] }) });
fix('Burning-Tree Storyteller', { '{T}: Add {G}{R}': act({ tap: true }, [{ op: 'mana', options: [['G', 'R']], then: { when: { obj: { mv: ['>=', 5] } }, do: [{ op: 'learn' }] } }], { mana: true }) });
fix('Bury the Hatchet', { 'Target opponent reveals': spell([OPPONENT], [...peek({ not: ['Land'] }), { op: 'discard', on: 'taken', who: 'targetP0' }, { op: 'call', fn: 'revealHand', args: { who: 'you' } }, { op: 'pick', who: 'targetP0', from: 'hand_', f: { not: ['Land'] }, n: 1, as: 'mine', prompt: 'Choose a card for your opponent to discard', why: 'take' }, { op: 'discard', on: 'mine' }]) });
num('sharedTypes', (g, c) => { const [id] = refs(g, 'spell', c); const seen = new Set((g.s.objs[c.src]?.mem.exiled ?? []).filter((x: number) => g.s.objs[x]?.zone === 'exile').flatMap((x: number) => g.chars(x).types)); return id === undefined ? 0 : g.chars(id).types.filter(t => seen.has(t)).length; });
fix('Cemetery Prowler', { 'Spells you cast cost {1} less': rule('spellCost', { who: 'you', n: { fn: 'sharedTypes' } }) });
fix('Chorus of the Worldsoul', { 'Play with the top card': rule('seeTop', { all: true }), 'You may cast creature spells': rule('mayCast', { zone: 'library', f: { all: ['Creature'] }, how: { name: 'Worldsoul' } }), 'As long as the top card': stat({ ...MY('Creature'), token: false }, { fn: 'topAbilities' }) });
const island = say('Create a 1/1 green Island Dryad land creature token.');
fix('Claimed by the Muse', { 'Choose one.': { k: 'spell', choose: { min: 1, max: 1 }, modes: [{ text: 'Create an Island Dryad, then counter target spell.', targets: [{ f: { zone: 'stack' } }], do: [...island, { op: 'counter', on: 'target0' }] }, { text: 'Create an Island Dryad, then draw two cards.', do: [...island, { op: 'draw', n: 2 }] }] }, '• Counter target spell': '', '• Draw two cards': '' });
fix('Clans Charm', { '• Target creature you control deals damage': spell([{ f: MY('Creature') }, upTo(2, THEIR('Creature'))], [{ op: 'damage', src: 'target0', n: { v: 'power', of: 'target0' }, to: 'target1' }]), '• Add X mana': spell([], [{ op: 'mana', combo: 'RG', n: { v: 'oppTurn:damaged' } }]), '• Creatures you control gain berserk': spell([], [{ op: 'mod', all: MY('Creature'), mod: { kw: { berserk: 1 } }, until: 'eot' }]) });
fix('Class', { 'Artifact spells you cast have demonstrate': demonstrate({ all: ['Artifact'] }) }); // the three parts of Class Room Adventure
fix('Adventure', { 'Learn about artifacts': spell([], [{ op: 'learn', also: 'Artifact' }]) });
fx('fuseInto', function* (g, ctx) {
  const a = refs(g, 'target0', ctx), b = refs(g, 'target1', ctx);
  if (!a.length || !b.length) return;
  const c = g.def(g.s.objs[a[0]].zone === 'battlefield' ? g.s.objs[a[0]].defs[0] : g.s.objs[a[0]].orig), size = (s?: string) => (Number.isFinite(Number(s)) ? Number(s) : 0);
  yield* g.combine([...a, ...b], { ctrl: ctx.ctrl, mods: [{ setPT: [size(c.power), size(c.toughness)] }] });
});
fix('Cleanser of Imperfections', { '{2}{B}, {T}': act({ mana: '{2}{B}', tap: true }, [{ op: 'call', fn: 'fuseInto' }], { sorcery: true, targets: [{ f: { ...MY('Creature'), not: ['Artifact'] }, zones: ['battlefield', 'graveyard'] }, { f: { ...MY('Artifact'), not: ['Creature'] }, zones: ['battlefield', 'graveyard'] }] }) });
fix('Clockwork Time-Spinner', { 'Reveal this card as you draft': draftOnly(), 'The phases of each': rule('reversePhases'), 'As long as there are more than two players': draftOnly() });
const goyf = [{ v: 'cardTypes:all' }, { v: 'cardTypes:all', add: 1 }] as [any, any];
fix('Clonogoyf', { 'You may have this creature enter as a copy': [rule('copyAs', { do: [{ op: 'call', fn: 'becomeCopy', args: { f: { all: ['Creature'] }, mods: [{ setPT: goyf }] } }] }), { k: 'static', cda: true, mod: { setPT: goyf } }] });
fix('Cogwork Bartender', { 'As you draft this card': draftOnly() });
fix('Cogwork Librarian', { 'Draft this card': draftOnly(), 'As you draft a card': draftOnly() });
fix('Cogwork Phone', { 'Draft this card': draftOnly(), 'Immediately after the draft': draftOnly(), '{T}: Search your library': act({ tap: true }, [{ op: 'search', n: 1, f: { text: 'partner with' }, reveal: true }]) });
fx('castNoted', function* (g, ctx) {
  const noted = g.s.players[ctx.ctrl].game.noted as string | undefined, [id] = noted ? [g.add(noted, ctx.ctrl, 'outside')] : cubeCards(g, ctx.ctrl, 1, d => !d.types.includes('Land') && !!d.cost);
  if (id === undefined) return;
  g.log(noted ? `The noted card is ${g.chars(id).name}` : `No card was noted in a draft, so a random cube card is used: ${g.chars(id).name}`);
  if (yield* g.confirm(ctx.ctrl, `Cast a copy of ${g.chars(id).name} without paying its mana cost?`, id, 'castFree')) yield* castCopy(g, ctx.ctrl, id);
  putBack(g, [id], []);
});
fix('Cogwork Redeemer', { 'Draft this card': draftOnly(), 'As you draft the last card': draftOnly(), 'When this creature enters': trig('enters', ETB, [{ op: 'call', fn: 'castNoted' }]) });
fix('Cogwork Timesplitter', { 'You may reveal this card': draftOnly(), '{2}, {T}': act({ mana: '{2}', tap: true }, [{ op: 'pick', f: { zone: 'hand', owner: 'you' }, n: 99, may: true, as: 'swap', prompt: 'Exile any number of cards', why: 'discard' }, { op: 'exile', on: 'swap' }, { op: 'draw', n: { v: 'var:exiled' } }]) });
fix('Colony Perfector', { 'When this creature transforms': trig('transformed', ETB, [{ op: 'top', n: 1, reveal: true, as: 'top' }, { op: 'call', fn: 'landOrHand' }]) });
fix('Combine Charm', { '• Counter target activated': spell([{ f: { fn: 'stackAbility' } }], [{ op: 'counterAbility' }, { op: 'draw', n: 1 }]), '• Put five +1/+1 counters': spell([CREATURE], [{ op: 'counters', on: 'target0', kind: '+1/+1', n: 5 }, { op: 'mod', on: 'target0', mod: { setPT: [0, 0] }, until: 'eot' }]), '• Experiment 5': spell([], [{ op: 'experiment', n: 5 }]) });
const team = { count: MY('Creature'), mul: 2 };
fix('Conclave Charm', { '• Target creature gets +2/+2': spell([CREATURE], [{ op: 'mod', on: 'target0', mod: { pt: [team, team] }, until: 'eot' }]), '• Until end of turn, spells you cast have convoke': spell([], [{ op: 'rule', rule: 'spellsHave', until: 'eot', affects: { ctrl: 'you' }, args: { kw: ['convoke'] } }]), '• Nontoken creatures': spell([], [{ op: 'mod', all: { ...MY('Creature'), token: false }, mod: { kw: { unity: 1 } }, until: 'eot' }]) });
fix('Constellation — Equi Caelestes', { 'Whenever you draw your fourth card': trig('draw', { p: 'you', n: ['=', 4] }, [{ op: 'move', on: 'this', to: 'battlefield' }, { op: 'pick', f: { zone: 'hand', owner: 'you', not: ['Land'] }, n: 1, may: true, as: 'free', prompt: 'Cast a card without paying its mana cost?', why: 'castFree' }, { op: 'castFree', on: 'free' }], { zone: 'outside', optional: true, iff: { yourTurn: true } }) });
fix('Cosmoceraptos', { 'You may cast enchantment spells': rule('flashFor', { f: { all: ['Enchantment'] } }), 'Whenever this creature attacks': trig('attacks', ETB, [{ op: 'rule', rule: 'spellCost', until: 'eot', args: { who: 'you', n: { count: MY('Enchantment') }, nextSpell: true } }]) });
fix('Crash Bandicoot!', { '{T}{T}{T}{T}{T}': act({ tap: true }, [{ op: 'destroy', on: 'target0' }, { op: 'if', cond: { var: 'destroyed' }, then: [{ op: 'counters', on: 'this', kind: 'shield', n: 1 }] }, { op: 'if', cond: { amt: [{ v: 'counters:shield' }, '>=', 3] }, then: [{ op: 'untap', on: 'this' }, { op: 'rule', rule: 'lure', on: 'this', until: 'eot' }] }], { targets: [{ f: { all: ['Artifact'] } }] }) });
const toll = (who: string) => ({ op: 'unless', who, cost: { sac: { f: { not: ['Land'] }, n: 1 }, or: [{ discard: { n: 1 } }] }, prompt: 'Sacrifice a nonland permanent or discard a card instead of losing 3 life?', do: [{ op: 'lose', who, n: 3 }] });
fix('Creeping Incubator', { 'When this artifact enters': trig('enters', ETB, [toll('targetP0')], { targets: [OPPONENT] }), '{3}{B}{B}: Return this card': act({ mana: '{3}{B}{B}' }, [{ op: 'move', on: 'this', to: 'battlefield', counters: { '+1/+1': 1 } }], { zone: 'graveyard' }) });
fix('Creeping Monstrosity', { 'Whenever this creature deals combat damage': trig('combatDamagePlayer', ETB, [toll('event.p')]) });
fx('chooseKind', function* (g, ctx) { g.s.objs[ctx.src].mem.kind = ['custom', 'non-custom'][yield* g.option(ctx.ctrl, ['Custom', 'Non-custom'], 'Choose custom or non-custom', ctx.src)]; });
test('chosenKind', (g, _o, c, ch) => ch.custom === (g.s.objs[c.src]?.mem.kind === 'custom'));
test('otherKind', (g, _o, c, ch) => ch.custom !== (g.s.objs[c.src]?.mem.kind === 'custom'));
const chosen = { not: ['Land'], token: false, fn: 'chosenKind' };
fix('Cube of Promised Balance', { 'As ~ enters': rule('asEnters', { do: [{ op: 'call', fn: 'chooseKind' }] }), '{T}: Add {W}{B}': act({ tap: true }, [{ op: 'mana', options: [['W', 'B']], only: { spell: { fn: 'otherKind' } } }], { mana: true }), '{2}{W}{B}, {T}': act({ mana: '{2}{W}{B}', tap: true }, [{ op: 'destroy', on: 'target0' }], { targets: [{ f: { ...chosen, other: true } }] }), '{4}{W}{B}, {T}': act({ mana: '{4}{W}{B}', tap: true, sacThis: true }, [{ op: 'destroy', all: chosen }]) });
fx('wheelMinus', function* (g, _ctx, { n }) { for (const p of [g.s.active, 1 - g.s.active]) { const gone = yield* g.discard(p, [...g.s.zones.hand[p]]); yield* g.draw(p, Math.max(0, gone.length - n)); } });
fix('Cult Charm', { '• Up to two target creatures': spell([upTo(2, { all: ['Creature'] })], [{ op: 'mod', on: 'target0', mod: { pt: [3, -3] }, until: 'eot' }]), '• Each player discards': spell([], [{ op: 'call', fn: 'wheelMinus', args: { n: 2 } }]), '• Create three Spike': spell([], [{ op: 'token', token: 'Spike', n: 3 }]) });
const wake = [{ op: 'if', cond: { fn: 'attachedVehicle' }, then: [{ op: 'mod', on: 'attached', mod: { addTypes: ['Artifact', 'Creature'] }, until: 'eot' }] }];
fix('Cybercode Integrator', { '{1}{G}: If extended': act({ mana: '{1}{G}' }, wake) });
fix('Darksteel Integrator', { '{1}{W}: If extended': act({ mana: '{1}{W}' }, wake) });
fix('Dance of Life and Death', { 'Return target creature card': spell([{ f: { ...YARD('Creature'), mv: ['<=', 3] } }], [{ op: 'move', on: 'target0', to: 'battlefield', later: { at: 'end', do: [{ op: 'bounce', on: 'it' }] } }, { op: 'pick', f: { all: ['Creature'], zone: 'hand', owner: 'you', mv: ['<=', 3] }, n: 1, may: true, as: 'put', prompt: 'Put a creature onto the battlefield until end of turn?' }, { op: 'move', on: 'put', to: 'battlefield', later: { at: 'end', do: [{ op: 'sacrifice', on: 'it' }] } }]), 'You may put a creature card': '' });
fx('differentMv', function* (g, ctx) { const ids = refs(g, 'target0', ctx); ctx.vars.kept = ids.filter((id, i) => ids.findIndex(x => g.chars(x).mv === g.chars(id).mv) === i); });
fix('Day of Awakening', { 'Return from your graveyard': spell([{ f: { ...YARD('Creature'), mv: ['<=', { v: 'x' }] }, min: 0, max: 99, note: 'Choose creature cards with different mana values' }], [{ op: 'call', fn: 'differentMv' }, { op: 'move', on: 'kept', to: 'battlefield' }]) });
fix('Deal Broker', { 'Draft this card': draftOnly(), 'Immediately after the draft': draftOnly() });
num('gambled', (g, c) => !!g.s.stack.find(i => i.id === c.ev?.item)?.vars.gamble);
num('gambleLost', (g, c) => (g.s.players[c.ctrl].turn.castList ?? []).filter((x: any) => x.name === c.vars.gname).length < 2);
fx('gamble', function* (g, ctx) { yield* run(g, [{ op: 'delay', at: 'end', do: [{ op: 'if', cond: { fn: 'gambleLost' }, then: [{ op: 'loseGame', why: 'Double or nothing' }] }], text: 'Double or nothing' }], { ...ctx, vars: { gname: g.chars(ctx.ev!.obj!).name } }); });
fix('Dealer of Double and Nothing', { 'You may pay {2} less': [rule('mayCast', { zone: 'hand', how: { name: 'Double or nothing', less: 2, vars: { gamble: true } } }), trig('cast', { p: 'you', fn: 'gambled' }, [{ op: 'call', fn: 'gamble' }])] });
fix('Decorated Sibsig', { '{U}, {T}': act({ mana: '{U}', tap: true }, [{ op: 'moveCounters', on: 'target0', to: 'this' }, { op: 'call', fn: 'takeAttached', args: { from: 'target0', to: 'this' } }], { targets: [{ f: { all: ['Creature'], other: true } }] }),
  Renew: act({ mana: '{3}{U}', exileThis: true }, [{ op: 'counters', on: 'target0', kind: '+1/+1', n: 1 }, { op: 'moveCounters', all: { all: ['Creature'] }, to: 'target0' }, { op: 'call', fn: 'takeAttached', args: { all: { all: ['Creature'] }, to: 'target0' } }], { zone: 'graveyard', sorcery: true, targets: [{ f: MY('Creature') }] }) });
fix('Deep-Sea Horrors', { 'Whenever this creature deals combat damage': trig('combatDamagePlayer', ETB, [{ op: 'pick', from: 'mem.exiled', f: { fn: 'inExile', not: ['Land'] }, n: 1, may: true, as: 'free', prompt: 'Cast an exiled card for free?', why: 'castFree' }, { op: 'castFree', on: 'free' }]) });
num('typeGap', (g, c) => { const have = (p: number) => new Set(g.controls(p).flatMap(id => g.chars(id).types)), me = have(c.ctrl), they = have(1 - c.ctrl); return KINDS.filter(t => they.has(t) && !me.has(t)).length; });
fix('Deliverer of Angelic Wrath', { 'This spell costs {1} less': rule('selfCost', { n: { fn: 'typeGap' } }), 'Whenever this Vehicle attacks': trig('attacks', ETB, KINDS.map(t => ({ op: 'sacrifice', who: 'opp', f: { all: [t] }, n: 1 }))) });
num('mineDestroyed', (g, c) => refs(g, 'target0', c).some(id => refs(g, 'destroyed', c).includes(id)));
fix('Demonic Junker', { 'When this Vehicle enters': trig('enters', ETB, [{ op: 'destroy', on: ['target0', 'target1'] }, { op: 'if', cond: { fn: 'mineDestroyed' }, then: [{ op: 'counters', on: 'this', kind: '+1/+1', n: 2 }] }], { targets: [upTo(1, MY('Creature')), upTo(1, THEIR('Creature'))] }) });
fx('formula', function* (g, ctx) {
  const ways = [[1, 2, 3], [1, 3, 2], [2, 1, 3], [2, 3, 1], [3, 1, 2], [3, 2, 1]];
  const [n, k, l] = ways[yield* g.option(ctx.ctrl, ways.map(w => `${w[0]} Fractal${w[0] > 1 ? 's' : ''} with ${w[1]} counter${w[1] > 1 ? 's' : ''}, learn ${w[2]}×`), 'Fill in the blanks', ctx.src)];
  yield* run(g, [token(n, 'Fractal', 'Creature — Fractal', 'GU', 0, 0, [], { counters: { '+1/+1': k } }), { op: 'learn', n: l }], ctx);
});
fix('Derive a Formula', { 'Fill in the blanks': '', 'Create _ 0/0': spell([], [{ op: 'call', fn: 'formula' }]) });
test('landWithAbility', (_g, _o, _c, ch) => ch.types.includes('Land') && ch.abilities.some(a => a.k === 'act' && !a.mana));
fix('Destroy the Unnatural', { 'Destroy target artifact': spell([{ f: { any: [{ t: ['Artifact', 'Enchantment'] }, { all: ['Creature'], kw: 'flying' }, { fn: 'landWithAbility' }] } }], [{ op: 'destroy', on: 'target0' }]) });
fix("Detective's Phoenix", { 'You may cast this card from your graveyard': keyword('alternative', { args: { zone: 'graveyard', how: { name: 'Bestow', cost: { mana: '{R}', exileGy: { n: 1, mv: 6, other: true } } } } }) });
fix('Help', { 'Return to your hand all cards': spell([], [{ op: 'move', all: { zone: 'graveyard', owner: 'you', fn: 'cameThisTurn' }, to: 'hand' }]) });
fx('firstDay', function* (g, _ctx, { to }) { if (!g.s.daytime) g.setDay(to); });
fix('Dianna, Scorn of the Moon', { "If it's neither day nor night": rule('asEnters', { do: [{ op: 'call', fn: 'firstDay', args: { to: 'night' } }] }), 'At the beginning of each end step': trig('step:end', undefined, [{ op: 'counters', all: { ...THEIR('Creature'), tapped: true }, kind: '-1/-1', n: 1 }], { iff: { amt: [{ v: 'turn:became night' }, '>', 0] } }) });
fix('Dinokind Regent', { Requiem: trig('gyChange', { p: 'you' }, [{ op: 'counters', on: 'target0', kind: '+1/+1', n: 1 }], { iff: { this: { tapped: true } }, targets: [{ f: MY('Creature') }] }) });
fix('Disturbing Cabinet', { 'When you unlock this door': trig('unlock', ETB, [{ op: 'manifestDread', as: 'it' }, { op: 'tap', on: 'it' }, { op: 'counters', on: 'it', kind: 'stun', n: 1 }]) });
fix('Surgical Room', { 'When you unlock this door': trig('unlock', ETB, [{ op: 'moveCounters', on: 'target0', to: 'target1' }, { op: 'tap', on: 'target1' }], { targets: [CREATURE, { f: { all: ['Creature'], other: true } }] }) });
fix('Domain Expansion', { 'For each basic land type': spell([], ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'].flatMap(t => say(`Create a 1/1 green ${t} Dryad land creature token.`))) });
fix('Domesticated Watercourse', { '{U}{B}: Until end of turn': act({ mana: '{U}{B}' }, [{ op: 'mod', on: 'this', mod: { setTypes: ['Artifact'], setSubs: ['Equipment'], grant: [read('Equip {2}')] }, until: 'eot' }]) });
fx('jolly', function* (g, ctx) {
  const mvs = [...new Set(g.controls(ctx.ctrl, { all: ['Creature'] }).map(id => g.chars(id).mv))];
  yield* HANDLERS.damage(g, { op: 'damage', n: mvs.length, to: 'target0' }, ctx);
  g.effect({ src: ctx.src, ctrl: ctx.ctrl, until: 'yourNext', rule: 'cantCast', args: { who: 'opp', f: { any: mvs.map(n => ({ mv: ['=', n] })) }, when: { yourTurn: true } } });
});
fix('Dream Bullet & Jolly the Johnny', { 'If there are five or more': keyword('alternative', { args: { how: { name: 'Free', free: true } }, iff: { amt: [{ fn: 'myMvs' }, '>=', 5] } }), 'Whenever ~ attacks': trig('attacks', ETB, [{ op: 'call', fn: 'jolly' }], { targets: [{ f: { all: ['Creature'] }, player: 'any' }] }) });
fix('Dreamborn Queen', { '{U}: Return another': act({ mana: '{U}' }, [{ op: 'bounce', on: 'target0' }, { op: 'if', cond: { var: 'returned' }, then: [{ op: 'draw', n: 1 }, { op: 'discard', n: 1 }] }], { targets: [{ f: { ctrl: 'you', other: true } }] }) });
fix('Dreams Can Travel Tonight', { 'Put up to three land cards': spell([], [{ op: 'pick', f: { all: ['Land'], zone: 'hand', owner: 'you' }, n: 3, may: true, as: 'put', prompt: 'Put up to three lands onto the battlefield' }, { op: 'move', on: 'put', to: 'battlefield', later: { at: 'end', do: [{ op: 'bounce', on: 'it' }] } }]) });
fx('setShields', function* (g, ctx) { const ids = yield* g.moveAll(g.s.zones.library[ctx.ctrl].slice(0, 5), 'exile'); for (const id of ids) { g.s.objs[id].seen = 0; g.s.objs[id].facedown = 'exile'; } g.s.objs[ctx.src].mem.shields = ids; });
fx('loseShield', function* (g, ctx) {
  const mem = g.s.objs[ctx.src].mem, left = ((mem.shields ?? []) as number[]).filter(id => g.s.objs[id]?.zone === 'exile');
  if (!left.length) { g.s.players[ctx.ctrl].game.loses = 'no shields left'; return; }
  const [id] = yield* g.pick(ctx.ctrl, left, 1, 1, 'Choose a shield to put into your hand', ctx.src);
  mem.shields = left.filter(x => x !== id);
  g.log(`${g.who(ctx.ctrl)} loses a shield (${left.length - 1} left)`);
  yield* g.move(id, 'hand', { seen: 1 << ctx.ctrl });
});
fix('Duel Masters', { "You don't have a life total": rule('noLifeTotal', {}, { zone: 'command' }), 'At the beginning of the first upkeep': trig('step:upkeep', undefined, [{ op: 'call', fn: 'setShields' }], { zone: 'command', limit: 'game' }), 'If you would lose life': rule('insteadOfLifeLoss', { do: [{ op: 'call', fn: 'loseShield' }] }, { zone: 'command' }) });
fx('dive', function* (g, ctx) {
  const p = ctx.ctrl, types = ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Instant', 'Land', 'Planeswalker', 'Sorcery'];
  let yard = g.mix([...g.s.zones.graveyard[p]]);
  for (let i = 0; i < 2; i++) {
    const t = types[yield* g.option(p, types, 'Choose a card type', ctx.src)], at = yard.findIndex(id => g.is(id, t));
    g.log(`${g.who(p)} digs for ${t}: ${yard.slice(0, at < 0 ? undefined : at + 1).map(id => g.chars(id).name).join(', ')}`);
    if (at >= 0) yield* g.move(yard[at], 'hand', { seen: 3 });
    yard = at < 0 ? [] : yard.slice(at + 1);
  }
});
fix('Dumpster Diving', { 'Turn your graveyard face down': '', 'Choose a card type': spell([], [{ op: 'call', fn: 'dive' }]), 'Turn your graveyard face up': '' });
test('notPaidEcho', (g, o) => !g.s.players[o.ctrl].turn.ignoreEcho);
const ignore = (name: string) => act({ mana: '{0}' }, [{ op: 'flag', name, turn: true, value: 1 }], { anyPlayer: true, args: { more: { count: MY('Enchantment') } }, iff: { amt: [{ v: `turn:${name}` }, '=', 0] }, text: 'Pay {1} for each enchantment its controller controls: ignore this effect until end of turn.' });
fix('Echo Chamber', { "Creatures can't attack": [rule('cantAttack', {}, { affects: { all: ['Creature'], fn: 'notPaidEcho' } }), ignore('ignoreEcho')], '{3}: Lock this door': swapDoors('Echo Chamber') });
fix('Hall of Shame', { "Players can't draw cards": [rule('cantDraw', { ignore: 'ignoreHall' }), ignore('ignoreHall')], '{3}: Lock this door': swapDoors('Hall of Shame') });
void castFree; void amt; void matches; void OPPONENT;
