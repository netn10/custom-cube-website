// Cards that ask an AI for their rules text. The engine asks with a `text` decision; whoever runs the game
// gets the answer from the local model, checks it with `check`, and sends it back. Anything the engine can't
// read falls back to a stock answer, so a game never gets stuck on a bad reply.
import { compile, cost, instructions, line, normalize } from '../engine/compile.ts';
import { mayPay } from '../engine/effects.ts';
import { counter, castFree } from '../engine/cast.ts';
import { manaValue } from '../engine/mana.ts';
import type { Ab, Ctx, Def, Gen, Op, TargetSpec } from '../engine/types.ts';
import type { Game } from '../engine/game.ts';
import { fx, num } from './functions.ts';
import { ETB, fix, rule, spell, trig } from './script.ts';
import { companion, deckOf, refs, run } from './shared.ts';
import { SELF_CAST } from './shared2.ts';

export type AskKind = 'effect' | 'ability' | 'charm' | 'pact' | 'card' | 'companion';
/** What the model has to fill in for each kind of question. */
export const SHAPES: Record<AskKind, Record<string, string>> = {
  effect: { text: 'one effect that happens now, in Magic rules wording' },
  ability: { text: 'exactly one triggered, activated or static ability, in Magic rules wording' },
  charm: { options: 'a list of effects, each in Magic rules wording' },
  pact: { price: 'a mana cost such as {3}{B}', effect: 'one strong effect, in Magic rules wording' },
  card: { name: 'card name', type: 'type line', text: 'rules text', power: 'only for creatures', toughness: 'only for creatures' },
  companion: { text: 'one deck-building condition' },
};
type Mode = { text: string; targets: TargetSpec[]; do: Op[] };
interface Answer { mode?: Mode; modes?: Mode[]; abilities?: Ab[]; price?: string; card?: any; condition?: string }

const words = (s: unknown) => normalize(String(s ?? '').trim(), '').split('\n').filter(Boolean).join(' ');
function effect(text: unknown): Mode {
  const t = words(text);
  if (!t) throw new Error('empty text');
  const got = instructions(t, '');
  if (!got.do.length) throw new Error(`"${t}" does nothing`);
  return { text: t, targets: got.targets, do: got.do };
}
/** Turn an answer into something the engine can run. Throws with the reason when it can't. */
export function understand(kind: AskKind, a: any, more: { n?: number; cost?: string } = {}): Answer {
  if (!a || typeof a !== 'object') throw new Error('the answer is not a JSON object');
  switch (kind) {
    case 'effect': return { mode: effect(a.text) };
    case 'charm': {
      if (!Array.isArray(a.options) || a.options.length !== (more.n ?? 3)) throw new Error(`"options" must be a list of exactly ${more.n ?? 3} effects`);
      return { modes: a.options.map(effect) };
    }
    case 'pact': {
      const price = String(a.price ?? '').match(/(?:\{[0-9WUBRG]\})+/)?.[0];
      if (!price) throw new Error('"price" must be a mana cost such as {3}{B}');
      cost(price, '');
      return { price, mode: effect(a.effect) };
    }
    case 'ability': {
      const t = words(a.text), got = line(t, '');
      if (!got.length || got.some(x => x.k === 'spell')) throw new Error(`"${t}" is not an ability of a permanent`);
      return { abilities: got.map(x => ({ ...x, text: x.text ?? t })) };
    }
    case 'card': {
      const name = String(a.name ?? '').trim().slice(0, 60), type = String(a.type ?? '').trim(), creature = /Creature/.test(type);
      if (!name) throw new Error('the card needs a name');
      if (!/Artifact|Creature|Enchantment|Instant|Sorcery/.test(type) || /Land|Planeswalker|Battle|Saga|Class|Room/.test(type)) throw new Error('the type must be an artifact, creature, enchantment, instant or sorcery');
      if (creature && !(/^\d+$/.test(String(a.power)) && /^\d+$/.test(String(a.toughness)))) throw new Error('a creature needs numbers for power and toughness');
      const text = String(a.text ?? '').trim(), isSpell = /Instant|Sorcery/.test(type), got = compile(name, normalize(text, name), isSpell);
      if (got.problems.length) throw new Error(`could not read: ${got.problems.join(' | ')}`);
      if (isSpell && !got.abilities.some(x => x.k === 'spell')) throw new Error('the spell does nothing');
      if (/\bAura\b/.test(type) && !got.abilities.some(x => x.kw === 'enchant')) throw new Error('an Aura needs "Enchant creature"');
      return { card: { raw: { name, cost: more.cost ?? '', type, text, custom: true, ...(creature && { power: String(a.power), toughness: String(a.toughness) }) }, abilities: got.abilities } };
    }
    case 'companion': { const t = String(a.text ?? '').trim(); if (!deckTest(t)) throw new Error('not one of the conditions that can be checked'); return { condition: t }; }
  }
}
/** Why an answer can't be used, or null when it can. */
export function check(kind: AskKind, a: any, more: { n?: number; cost?: string } = {}): string | null {
  try { understand(kind, a, more); return null; } catch (e) { return (e as Error).message; }
}

// ---- deck conditions ----
const COLORS: Record<string, string> = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' };
/** "Each nonland card in your starting deck has mana value 3 or less." */
export function deckTest(text: string): ((deck: Def[]) => boolean) | null {
  const m = text.replace(/\.$/, '').match(/^Each (nonland|creature|land|artifact|enchantment|instant|sorcery)? ?card in your starting deck (.+)$/i);
  if (!m) return null;
  const which = (m[1] ?? 'nonland').toLowerCase(), cap = which[0].toUpperCase() + which.slice(1);
  const of = (d: Def) => (which === 'nonland' ? !d.types.includes('Land') : d.types.includes(cap));
  let t: RegExpMatchArray | null, ok: ((d: Def) => boolean) | undefined;
  if ((t = m[2].match(/^has mana value (\d+) or (less|greater)$/i))) { const n = Number(t[1]), less = /less/i.test(t[2]); ok = d => (less ? manaValue(d.cost) <= n : manaValue(d.cost) >= n); }
  else if ((t = m[2].match(/^has an? (odd|even) mana value$/i))) { const odd = /odd/i.test(t[1]); ok = d => (manaValue(d.cost) % 2 === 1) === odd; }
  else if ((t = m[2].match(/^is (?:an? )?(non-custom|custom)(?: card)?$/i))) { const c = t[1].toLowerCase() === 'custom'; ok = d => d.custom === c; }
  else if ((t = m[2].match(/^is (\w+)(?:(?:,| or|, or| and\/or) (\w+))?$/i)) && t[1].toLowerCase() in COLORS && (!t[2] || t[2].toLowerCase() in COLORS)) { const cs = [t[1], t[2]].filter(Boolean).map(x => COLORS[x.toLowerCase()]); ok = d => cs.some(c => d.colors.includes(c)); }
  return ok ? deck => deck.every(d => !of(d) || ok!(d)) : null;
}

// ---- stock answers ----
export const STOCK: Record<AskKind, any[]> = {
  effect: ['Destroy target nonland permanent.', 'Draw two cards.', 'Target opponent discards two cards.', 'Target creature gets -6/-6 until end of turn.', 'You gain 6 life.', 'Create two 2/2 black Zombie creature tokens.'].map(text => ({ text })),
  ability: ['Creatures you control get +1/+1.', 'At the beginning of your upkeep, scry 1.', 'Whenever you cast a noncreature spell, you gain 1 life.', 'At the beginning of your end step, create a Treasure token.', '{2}, Sacrifice ~: Draw a card.', 'Whenever a creature you control dies, each opponent loses 1 life.'].map(text => ({ text })),
  charm: [
    { options: ['Destroy target artifact.', 'Draw a card.', 'Target creature gets +3/+3 until end of turn.', 'You gain 5 life.'] },
    { options: ['Counter target spell.', 'Target creature gets -3/-3 until end of turn.', 'Create a Treasure token.', 'Target opponent discards a card.'] },
    { options: ['~ deals 3 damage to any target.', 'Return target creature to its owner\'s hand.', 'Scry 3.', 'Create a 2/2 black Zombie creature token.'] },
  ],
  pact: [{ price: '{3}{U}{U}', effect: 'Draw three cards.' }, { price: '{3}{B}{B}', effect: 'Destroy target creature.' }, { price: '{4}{R}', effect: '~ deals 5 damage to any target.' }, { price: '{3}{G}{G}', effect: 'Create a 4/4 green Beast creature token.' }],
  card: [{ name: 'Blank Canvas', type: 'Sorcery', text: 'Draw two cards.' }, { name: 'First Draft', type: 'Creature — Golem', text: 'Trample', power: 4, toughness: 4 }, { name: 'Autocomplete', type: 'Instant', text: 'Destroy target nonland permanent.' }, { name: 'Template Engine', type: 'Artifact', text: '{T}: Add one mana of any color.' }],
  companion: [{ text: 'Each nonland card in your starting deck has mana value 4 or less.' }, { text: 'Each nonland card in your starting deck has mana value 2 or greater.' }, { text: 'Each creature card in your starting deck is blue or red.' }],
};

/** Ask, and make sure something usable comes back. Null if the player couldn't pay for using the model. */
function* ask(g: Game, ctx: Ctx, kind: AskKind, question: string, more: { n?: number; cost?: string } = {}): Gen<Answer | null> {
  const p = ctx.ctrl, toll = g.rules('askToll').reduce((n, r) => n + r.args.n, 0);
  if (toll && !(yield* mayPay(g, p, { mana: `{${toll}}` }, ctx, `Pay {${toll}} to ask the model?`))) { g.log(`${g.who(p)} can't ask the model`); return null; }
  let got = yield { type: 'text', player: p, prompt: question, src: ctx.src, model: { kind, question, ...more } };
  if (typeof got === 'string') try { got = JSON.parse(got); } catch { got = null; }
  if (check(kind, got, more) !== null) {
    const list = STOCK[kind].map(s => (kind === 'charm' ? { options: s.options.slice(0, more.n ?? 3) } : s));
    got = list[g.random(list.length)];
    g.log('The model gave no usable answer, so a stock one is used');
  }
  return understand(kind, got, more);
}

fx('askModel', function* (g, ctx, { kind, question, n, choose, repeat }) {
  const a = yield* ask(g, ctx, kind, question, { n });
  if (!a) return;
  if (a.mode) g.log(`The model says: ${a.price ? `${a.price}. ` : ''}${a.mode.text}`);
  if (a.modes) g.log(`The model says: ${a.modes.map(m => m.text).join(' / ')}`);
  if (kind === 'effect' || kind === 'pact') yield* run(g, [{ op: 'reflex', text: a.mode!.text, targets: a.mode!.targets, do: a.mode!.do }], ctx);
  if (kind === 'pact') yield* run(g, [{ op: 'delay', at: 'upkeep', text: `Pay ${a.price} or lose the game.`, do: [{ op: 'unless', cost: { mana: a.price }, prompt: `Pay ${a.price} or lose the game`, do: [{ op: 'loseGame', why: 'an unpaid pact' }] }] }], ctx);
  if (kind === 'charm') yield* run(g, [{ op: 'reflex', text: 'Choose what the model offered', modes: a.modes, choose: { min: choose ?? 1, max: choose ?? 1, repeat } }], ctx);
  if (kind === 'ability') {
    const o = g.s.objs[ctx.src];
    if (!['battlefield', 'command'].includes(o.zone)) return;
    const abs = a.abilities!.map(x => (o.zone === 'command' ? { ...x, zone: 'command' as const } : x));
    (o.mem.asked ??= []).push(...a.abilities!.map(x => x.text));
    g.log(`${g.chars(o.id).name} gains: ${a.abilities!.map(x => x.text).join(' ')}`);
    g.effect({ src: o.id, ctrl: o.ctrl, until: 'whileObj', objs: [o.id], mod: { grant: abs } });
  }
  if (kind === 'companion') { g.s.objs[ctx.src].mem.condition = a.condition; g.log(`${g.chars(ctx.src).name}'s companion condition: ${a.condition}`); }
});

const P = (s: string) => `Give ${s}`;
const line1 = 'Type the following line';
fix('Impossible Charm', { [line1]: spell([], [{ op: 'ask', kind: 'charm', n: 3, question: P('me exactly one option for three abilities for my Magic the Gathering 3 mana charm. Nothing else.') }]) });
fix('Impossible Confluence', { [line1]: spell([], [{ op: 'ask', kind: 'charm', n: 4, choose: 3, repeat: true, question: P('me exactly four options for four abilities for my Magic the Gathering 5 mana Confluence that should happen now. Nothing else and no flavor words.') }]) });
fix('Impossible Pact', { [line1]: spell([], [{ op: 'ask', kind: 'pact', question: P("me a Magic the Gathering 'Pact' price to pay next upkeep or lose the game and one ability for this instant. Nothing else.") }]), 'At the beginning of your next upkeep': '' });
const prompt: Op = { op: 'token', token: 'Prompt', n: 1 };
num('modelDeck', (g, c) => { const t = g.s.objs[c.src]?.mem.condition; return !!t && !!deckTest(t)?.(deckOf(g, c)); });
const buddy = companion('modelDeck');
fix('Kotodama, Zero-Shot Maverick', { Companion: { ...buddy, args: { ...buddy.args, ask: [{ op: 'ask', kind: 'companion', question: P('my companion from Magic the Gathering exactly one custom companion condition') }] } }, 'At the beginning of your end step': trig('step:end', { p: 'you' }, [prompt]) });
fix('Mega Proompting', { 'Create an enchantment token': spell([], [prompt]) });
fix('Prompt', { 'When this token enters': trig('enters', ETB, [{ op: 'ask', kind: 'ability', question: P('my Prompt enchantment token exactly one ability.') }]) });
fix('Thanks Obama', { 'Before the game starts': rule('gameStart', { zone: 'command', do: [{ op: 'ask', kind: 'ability', question: P('my Magic: The Gathering conspiracy exactly one ability that can affect the game. Nothing else and nothing related to Hidden Agenda.') }] }), '"Give my Magic': '' });
const titan: Op[] = [{ op: 'ask', kind: 'effect', question: 'My 6 mana Eldrazi did something. Respond with one effect. Nothing else.' }];
fix('Titan of Impossibility', { 'Whenever this creature enters': [trig('enters', ETB, titan), trig('attacks', ETB, titan), trig('targeted', { self: true, p: 'opp' }, titan)], '"My 6 mana': '' });
fx('customCube', function* (g, ctx) {
  const [id] = refs(g, 'event', ctx), p = ctx.ctrl;
  if (id === undefined || g.s.objs[id].zone !== 'stack') return;
  const mana = g.chars(id).cost;
  yield* counter(g, id);
  const a = yield* ask(g, ctx, 'card', `Give me exactly one custom Magic: The Gathering spell with mana cost of ${mana || '{0}'}.`, { cost: mana });
  if (!a) return;
  const key = g.invent(a.card.raw, a.card.abilities), made = g.add(key, p, 'exile', { seen: 3 });
  g.log(`The model made ${a.card.raw.name}: ${a.card.raw.type}. ${a.card.raw.text}`);
  if (!(yield* castFree(g, p, made))) yield* g.move(made, 'graveyard');
});
fix('The Custom Cube', { 'Whenever you cast your first spell': trig('cast', { p: 'you', n: ['=', 1] }, [{ op: 'call', fn: 'customCube' }]) });
void SELF_CAST;
