// Cards A to I whose text needs help in one place.
import { cardTypes, matches, refs } from '../engine/query.ts';
import { run } from '../engine/effects.ts';
import { fx, num, test } from './functions.ts';
import { act, CHARIOT, ETB, fix, MY, OPPONENT, PLAYER, rule, spell, THEIR, trig, YARD } from './script.ts';

// ---- shared pieces ----
num('otherNoncreature', (g, c) => (g.s.players[c.ctrl].turn.castList ?? []).filter((x: any) => !x.types.includes('Creature')).length - 1);
num('excess', (_, c) => c.ev?.excess ?? 0);
num('chandra', (g, c) => (c.vars.discarded ?? []).reduce((n: number, id: number) => n + (g.chars(id).colors.includes('G') ? 2 : 1), 0));
num('landGap', (g, c) => { const lands = (p: number): number => g.controls(p, { all: ['Land'] }).length; return Math.max(0, lands(1 - c.ctrl) - lands(c.ctrl)); });
num('artifactPairs', (g, c) => Math.floor(g.s.zones.graveyard[c.ctrl].filter(id => g.is(id, 'Artifact')).length / 2));
num('milledLand', (g, c) => (c.ev?.library ?? []).some((id: number) => g.is(id, 'Land')));
test('sacrificedThisTurn', (g, o) => g.s.players.some((p: any) => (p.turn.sacrificedCards ?? []).some((id: number) => g.follow(id) === o.id)));
/** Repeat as often as the player likes. */
fx('again', function* (g, ctx, { ops, prompt }) { do yield* run(g, ops, ctx); while (!g.over && (yield* g.confirm(ctx.ctrl, prompt, ctx.src, 'repeat'))); });
/** Of these objects, only the ones that match. */
fx('keep', function* (g, ctx, { from, f, as }) { ctx.vars[as] = refs(g, from, ctx).filter(id => matches(g, g.s.objs[id], f, ctx)); });
fx('drawUpTo', function* (g, ctx, { n }) { yield* g.draw(ctx.ctrl, yield* g.number(ctx.ctrl, 0, n, 'Draw how many cards?', ctx.src)); });
fx('lifeBecomes', function* (g, _ctx, { f }) {
  for (const p of [g.s.active, 1 - g.s.active]) { const to = g.controls(p, f).length, now = g.s.players[p].life; if (to > now) g.gainLife(p, to - now); else yield* g.loseLife(p, now - to); }
});
fx('apocalypse', function* (g) {
  const order = [g.s.active, 1 - g.s.active];
  for (const p of order) yield* g.discard(p, [...g.s.zones.hand[p]]);
  for (const p of order) yield* g.draw(p, cardTypes(g, [p]));
});
fx('doublePool', function* (g, ctx) { const pool = g.s.players[ctx.ctrl].pool; pool.push(...pool.map(u => ({ ...u }))); });
fx('millExtra', function* (g, ctx, { min }) { for (const t of ctx.targets?.[0] ?? []) if ('p' in t) yield* g.mill(t.p, Math.max(0, g.s.zones.library[t.p].length - min)); });

// ---- cards ----
fix('2B, Reflection of Humanity', { 'Whenever you cast a noncreature spell': trig('cast', { p: 'you', obj: { not: ['Creature'] } }, [{ op: 'mod', on: 'this', mod: { pt: [{ fn: 'otherNoncreature' }, { fn: 'otherNoncreature' }] }, until: 'eot' }]) });
fix('Academy Manufactor', { 'If you would create': rule('tokenAlso', { kinds: ['Clue', 'Food', 'Treasure'] }) });
fix('Ad Infinitum', { 'Discard your hand': spell([], [{ op: 'call', fn: 'again', args: { prompt: 'Repeat: discard your hand, draw seven, take 7 damage?', ops: [{ op: 'discard', all: true }, { op: 'draw', n: 7 }, { op: 'damage', n: 7, who: 'you' }] } }]) });
fix('Aetherborn Tutor', { 'Search your library': spell([], [{ op: 'search', n: 1, f: { not: ['Land'], mv: ['<=', { v: 'tokenNames' }] }, reveal: true }]) });
fix('All Must Be Perfected', { 'Destroy all creatures': spell([], [{ op: 'destroy', all: { all: ['Creature'] } }, { op: 'each', on: 'destroyed', do: [{ op: 'incubate', who: 'ctrl:it', n: { v: 'power', of: 'it' } }] }]) });
fix('All in Good Fun', { 'Whenever a permanent an opponent controls': trig('damaged', { obj: { ctrl: 'opp' }, fn: 'excess' }, [{ op: 'token', token: 'Spike', n: { fn: 'excess' } }]) });
fix("Artist's Talent", { 'If a source you control would deal noncombat': rule('damageAdd', { n: 2, noncombat: true }) });
fix('Astral Projection', { 'Exile target creature': spell([{ f: { all: ['Creature'] } }], [{ op: 'exile', on: 'target0' },
  { op: 'copyToken', of: 'target0', who: 'ctrl:target0', n: 1, mods: [{ setPT: [1, 1], addSubs: ['Mind'], kw: { flying: 1 } }] },
  { op: 'token', who: 'ctrl:target0', n: 1, token: { name: 'Body', type: 'Creature — Body', colors: [], power: { v: 'power', of: 'target0' }, toughness: { v: 'toughness', of: 'target0' } } }]) });
fix('Asura of Insatiable Ambitions', { 'When this creature enters': trig('enters', ETB, [{ op: 'draw', n: { v: 'turn:sacrificed' } }, { op: 'move', to: 'hand', all: { t: ['Permanent'], zone: 'graveyard', owner: 'you', fn: 'sacrificedThisTurn' } }]) });
fix('Bane of Progress', { 'When this creature enters': trig('enters', ETB, [{ op: 'destroy', all: { t: ['Artifact', 'Enchantment'] } }, { op: 'counters', on: 'this', kind: '+1/+1', n: { v: 'var:destroyed' } }]) });
fix('Battle for Zendikar', { 'When this battle enters': trig('enters', ETB, [{ op: 'set', as: 'mine', objs: MY('Creature') }, { op: 'each', on: 'mine', do: [{ op: 'damage', src: 'it', n: { v: 'power', of: 'it' }, to: 'target0' }] }], { targets: [{ f: THEIR('Creature') }] }) });
fix('Bazaar of the Damned', { 'When this land enters': trig('enters', ETB, [{ op: 'may', cost: { sac: { f: { all: ['Creature'] }, n: 1 } }, prompt: 'Sacrifice a creature?', do: [{ op: 'pick', f: { ...YARD('Creature'), mv: ['=', { v: 'mv', of: 'sacrificed' }] }, n: 1, as: 'back' }, { op: 'move', on: 'back', to: 'hand' }] }]) });
fix('Biorhythm', { "Each player's life total": spell([], [{ op: 'call', fn: 'lifeBecomes', args: { f: { all: ['Creature'] } } }]) });
fix('Blessed Be the Fruition', { 'Each player gets an emblem': '', 'Each opponent draws three': '', 'You may draw up to three cards': spell([], [{ op: 'emblem', who: 'each', text: 'You have no maximum hand size.', abilities: [rule('noMaxHand')] }, { op: 'draw', who: 'opp', n: 3 }, { op: 'call', fn: 'drawUpTo', args: { n: 3 } }]) });
fix('Blessing of Seasons', { 'At the beginning of your first main phase': trig('step:main1', { p: 'you' }, [{ op: 'repeat', n: { v: 'counters:age' }, do: [{ op: 'top', n: 1, reveal: true, as: 'top' }, { op: 'call', fn: 'landOrHand' }] }]) });
fix('Brain-Melting Chalice', { '{4}, {T}': act({ mana: '{4}', tap: true }, [{ op: 'conjure', name: 'Confusion', n: 4, to: 'library', shuffle: true }, { op: 'until', n: 1, f: { name: 'Confusion' } }, { op: 'move', on: 'found', to: 'hand' }, { op: 'move', on: 'rest', to: 'graveyard' }]) });
fix('Chain Lightning', { '~ deals 3 damage': spell([{ f: { t: ['Creature', 'Planeswalker', 'Battle'] }, player: 'any' }], [{ op: 'damage', n: 3, to: 'target0' }, { op: 'may', who: 'any0', cost: { mana: '{R}{R}' }, prompt: 'Pay {R}{R} to copy Chain Lightning?', do: [{ op: 'copySpell', on: 'self', who: 'any0', n: 1 }] }]) });
fix('Chandra, Wildfire Heart', { '+1: Discard your hand': act({ loyalty: 1 }, [{ op: 'discard', all: true }, { op: 'draw', n: { fn: 'chandra' } }], { loyalty: true }) });
fix('Chaos Warp', { 'The owner of target permanent': spell([{ f: { t: ['Permanent'] } }], [{ op: 'move', on: 'target0', to: 'library' }, { op: 'shuffle', who: 'owner:target0' }, { op: 'top', who: 'owner:target0', n: 1, reveal: true, as: 'top' }, { op: 'call', fn: 'keep', args: { from: 'top', f: { t: ['Permanent'] }, as: 'top' } }, { op: 'move', on: 'top', to: 'battlefield', ctrl: 'owner' }]) });
fix('Chorus-Core Integrator', { 'When this Extension enters': trig('enters', ETB, [{ op: 'token', n: 1, token: CHARIOT }, { op: 'attach', on: 'this', to: 'made' }]) });
fix('Chromatic Orb', { '{5}, {T}': act({ mana: '{5}', tap: true }, [{ op: 'call', fn: 'doublePool' }]) });
fix('Chromium Preserver', { '{G}{W}, Sacrifice': act({ mana: '{G}{W}', sacThis: true }, [{ op: 'mod', all: { ctrl: 'you' }, mod: { kw: { hexproof: 1, indestructible: 1 } }, until: 'eot' }], { args: { less: { iff: { this: { all: ['Creature'] } }, pips: 'GW' } } }) });
fix('Citadel Preacher', { 'Whenever you cast your second spell': [
  trig('cast', { p: 'you', n: ['=', 2] }, [{ op: 'counters', on: 'this', kind: '+1/+1', n: 1 }], { text: 'Second spell: put a +1/+1 counter on this creature.' }),
  trig('cast', { p: 'you', n: ['=', 3] }, [{ op: 'untap', on: 'target0' }], { targets: [{ f: MY('Land'), min: 0, max: 2 }], text: 'Third spell: untap up to two target lands you control.' }),
  trig('cast', { p: 'you', n: ['=', 4] }, [{ op: 'draw', n: 2 }], { text: 'Fourth spell: draw two cards.' })] });
fix('Clutterbrain', { 'Target player mills four cards': '', 'If target player has more cards': spell([PLAYER, PLAYER], [{ op: 'call', fn: 'millExtra', args: { min: 40 } }, { op: 'mill', who: 'targetP1', n: 4 }]) });
fix('Code Monkey', { 'Activated abilities of tokens': rule('abilityCost', { who: 'you', f: { token: true }, n: 1 }) });
fix("Collectomancer's Lab", { 'When this land enters': trig('enters', ETB, [{ op: 'copyToken', of: 'target0', n: 1, sacAt: 'end' }], { optional: true, targets: [{ f: { token: true, ctrl: 'you' } }] }) });
fix('Compleat Mockery', { '{2}: Target opponent gains control': act({ mana: '{2}' }, [{ op: 'control', on: 'this', who: 'targetP0', until: 'game' }], { targets: [OPPONENT], sorcery: true }) });
fix('Conjure from Blood', { 'Populate twice': spell([], [{ op: 'populate' }, { op: 'populate' }, { op: 'lose', n: { v: 'power', of: 'made' } }]) });
fix('Count Your Grains', { 'Draw a card': '', 'Choose an opponent': spell([], [{ op: 'pick', f: { ...MY('Land'), tapped: true }, n: { fn: 'landGap' }, as: 'lands', prompt: 'Untap which lands?' }, { op: 'untap', on: 'lands' }, { op: 'draw', n: 1 }]) });
fix('Cut What Binds', { 'Exile target nonland permanent': spell([{ f: { not: ['Land'] } }], [{ op: 'if', cond: { fn: 'kicked' }, then: [{ op: 'exile', on: 'target0' }], else: [{ op: 'blink', on: 'target0' }] }]) });
fix('Diamond Storm', { 'This spell deals 1 damage': spell([], [{ op: 'damage', n: 1, all: { all: ['Creature'], attacking: true } }, { op: 'token', token: 'Treasure', n: { v: 'var:hit' }, tapped: true }]) });
fix('Disciple of the Vault', { 'Whenever an artifact is put': trig('dies', { obj: { all: ['Artifact'] } }, [{ op: 'lose', who: 'targetP0', n: 1 }], { optional: true, targets: [OPPONENT] }) });
fix("Doomskar's Aftermath", { 'Put a stun counter on each': spell([], [{ op: 'counters', all: THEIR('Land'), kind: 'stun', n: 1 }, { op: 'counters', all: MY('Land'), kind: 'vitality', n: 1 }]) });
fix('Edric, Spymaster of Trest', { 'Whenever a creature deals combat damage': trig('combatDamagePlayer', { p: 'opp', obj: { all: ['Creature'] } }, [{ op: 'may', who: 'ctrl:event', prompt: 'Draw a card?', do: [{ op: 'draw', who: 'ctrl:event', n: 1 }] }]) });
fix('Ethersworn Canonist', { 'Each player who has cast a nonartifact': rule('cantCast', { f: { not: ['Artifact'] }, after: { n: 1, f: { not: ['Artifact'] } } }) });
fix('Everything, at Once', { 'Exile your graveyard': spell([], [{ op: 'exile', all: { zone: 'graveyard', owner: 'you' } }, { op: 'mayPlay', on: 'exiled', until: 'endYourNext' }]) });
fix('Fabled Passage', { '{T}, Sacrifice this land': act({ tap: true, sacThis: true }, [{ op: 'search', n: 1, f: { all: ['Basic', 'Land'] }, to: 'battlefield', tapped: true }, { op: 'if', cond: { have: [MY('Land'), '>=', 4] }, then: [{ op: 'untap', on: 'it' }] }]) });
fix('Fallen Shinobi', { 'Whenever this creature deals combat damage': trig('combatDamagePlayer', ETB, [{ op: 'exileTop', whose: 'event.p', n: 2, until: 'eot', how: { free: true } }]) });
fix('Fear of the Apocalypse', { 'When this creature enters': trig('enters', ETB, [{ op: 'call', fn: 'apocalypse' }]) });
fix('For a Perfect Society', { 'Create an Esper Sentinel': spell([], [{ op: 'token', token: 'card:Esper Sentinel', n: { fn: 'artifactPairs' } }]) });
fix('Gimme That', { 'Create a Treasure token': '', 'Target opponent reveals their hand': spell([OPPONENT], [{ op: 'token', token: 'Treasure', n: 1 }, { op: 'call', fn: 'revealHand', args: { who: 'targetP0' } }, { op: 'pick', from: 'hand_', f: { zone: 'hand', not: ['Land'] }, n: 1, may: true, as: 'taken', prompt: 'Exile a card?', why: 'take' }, { op: 'exile', on: 'taken' }, { op: 'mayPlay', on: 'exiled', until: 'game', lands: false }]) });
fix('Gitaxian Probe', { "Look at target player's hand": spell([PLAYER], [{ op: 'call', fn: 'revealHand', args: { who: 'targetP0' } }, { op: 'draw', n: 1 }]), 'Draw a card': '' });
fix('Growth Charm', { '• Rampant Growth': '• Search your library for a basic land card, put it onto the battlefield tapped, then shuffle.', '• Giant Growth': '• Target creature gets +3/+3 until end of turn.', '• Regrowth': '• Return target card from your graveyard to your hand.' });
fix('Hearthstone Rules', { 'Creatures can attack other creatures': rule('attackCreatures') });
fix('Hedge Shredder', { 'Whenever one or more land cards': trig('gyIn', { p: 'you', fn: 'milledLand' }, [{ op: 'call', fn: 'keep', args: { from: 'event.library', f: { all: ['Land'], zone: 'graveyard' }, as: 'lands' } }, { op: 'move', on: 'lands', to: 'battlefield', tapped: true }]) });
fix('Height Advantage', { 'Lethal damage dealt to creatures you control': rule('lethalByPower') });
fix('Hermit Druid', { '{G}, {T}': act({ mana: '{G}', tap: true }, [{ op: 'until', n: 1, f: { all: ['Basic', 'Land'] } }, { op: 'move', on: 'found', to: 'hand' }, { op: 'move', on: 'rest', to: 'graveyard' }]) });
fix('Hidden Strings', { 'You may tap or untap target permanent': spell([{ f: { t: ['Permanent'] }, min: 2, max: 2 }], [{ op: 'tapOrUntap', on: 'target0' }]) });
fix("Humanity's Determination", { 'Discard any number of cards': spell([], [{ op: 'discard', any: true }, { op: 'draw', n: { v: 'var:discarded', add: 1 } }]) });
fix('I Want It All', { 'Exile your hand and the top seven': spell([], [{ op: 'exile', all: { zone: 'hand', owner: 'you' } }, { op: 'mayPlay', on: 'exiled', until: 'eot' }, { op: 'exileTop', n: 7, until: 'eot' }]) });
fix('Impulsive Choice', { 'Look at the top four cards': spell([], [{ op: 'top', n: 4, as: 'seen' }, { op: 'pick', from: 'seen', n: 1, as: 'kept', prompt: 'Exile one to play later', why: 'search' }, { op: 'exile', on: 'kept' }, { op: 'mayPlay', on: 'exiled', until: 'endYourNext' }, { op: 'call', fn: 'restToBottom' }]) });
