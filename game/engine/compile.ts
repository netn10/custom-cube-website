// Turns Magic rules text into instructions the engine can run.
// It is strict: a line is either understood completely or reported as a problem.
import type { Ab, Amt, Condition, CostSpec, Filter, Mod, Op, TargetSpec } from './types.ts';
import { BASIC_LAND_TYPES, TYPES } from './lib.ts';
import { manaValue } from './mana.ts';

// ---- words ----

const NUMBERS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, thirteen: 13, fifteen: 15, twenty: 20, thirty: 30 };
const COLOR: Record<string, string> = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' };
export const KEYWORDS = ['flying', 'first strike', 'double strike', 'deathtouch', 'haste', 'hexproof', 'indestructible', 'lifelink', 'menace', 'reach', 'trample',
  'vigilance', 'defender', 'flash', 'prowess', 'berserk', 'formation', 'unity', 'infect', 'shroud', 'skulk', 'convoke', 'delve', 'improvise', 'storm', 'cipher',
  'rebound', 'undying', 'persist', 'decayed', 'changeling', 'exalted', 'devoid', 'debtouch', 'curiosity', 'machine intelligence', 'start your engines!', 'ascend', 'split second'];
const KW = KEYWORDS.join('|').replace('!', '!?');
const NUM = String.raw`(?:a|an|one|two|three|four|five|six|seven|eight|nine|ten|twelve|thirteen|fifteen|twenty|thirty|X|\d+|that many|twice that many)`;
const num = (w: string): Amt => {
  const k = w.trim();
  if (k === 'X') return { v: 'x' };
  if (/^that many$/i.test(k)) return { v: 'n' };
  if (/^twice that many$/i.test(k)) return { v: 'n', mul: 2 };
  const n = NUMBERS[k.toLowerCase()] ?? Number(k);
  if (Number.isNaN(n)) throw new Unknown(`number "${w}"`);
  return n;
};

class Unknown extends Error {}
const fail = (what: string): never => { throw new Unknown(what); };

const SINGULAR: Record<string, string> = { elves: 'Elf', wolves: 'Wolf', dwarves: 'Dwarf', sorceries: 'Sorcery', faeries: 'Faerie', zombies: 'Zombie', plains: 'Plains', mercenaries: 'Mercenary', wizards: 'Wizard', ninjas: 'Ninja', phyrexian: 'Phyrexian' };
const singular = (w: string) => SINGULAR[w.toLowerCase()] ?? w.replace(/s$/, '');
const capital = (w: string) => w[0].toUpperCase() + w.slice(1);

// ---- context ----

/** What "it" and "that player" mean at this point of the text, and the targets so far. */
interface Cx { targets: TargetSpec[]; it: string; player: string; name: string; counter?: boolean; kind?: string; x?: Amt }
const context = (name: string, more: Partial<Cx> = {}): Cx => ({ targets: [], it: 'this', player: 'event.p', name, ...more });

// ---- noun phrases ----

const TYPE_WORD = new RegExp(`^(${TYPES.join('|')}|Permanent|Historic|Vehicle|Equipment|Aura|Mount|Extension|Role|Room|Saga)s?$`, 'i');

/** "nontoken creature you control with power 2 or less" -> Filter */
export function noun(text: string, cx: Cx): Filter {
  let s = text.trim();
  const f: Filter = {};
  const ends: [RegExp, (m: RegExpMatchArray) => void][] = [
    [/ (?:that )?you control$/, () => { f.ctrl = 'you'; }],
    [/ (?:that )?you own$/, () => { f.owner = 'you'; }],
    [/ (?:that )?(?:you don't control|an opponent controls|your opponents control|each opponent controls|that player controls|defending player controls)$/, () => { f.ctrl = 'opp'; }],
    [/ (?:on|from) the battlefield$/, () => {}],
    [/ (?:in|from) your graveyard$/, () => { f.zone = 'graveyard'; f.owner = 'you'; }],
    [/ (?:in|from) (?:an opponent's|that player's|their) graveyard$/, () => { f.zone = 'graveyard'; f.owner = 'opp'; }],
    [/ (?:in|from) (?:a graveyard|all graveyards|graveyards|a single graveyard)$/, () => { f.zone = 'graveyard'; }],
    [/ (?:in|from) your hand$/, () => { f.zone = 'hand'; f.owner = 'you'; }],
    [/ with (?:mana value|power|toughness) (\d+|X) or (less|greater)$/, m => { const key = / power/.test(m[0]) ? 'pow' : / tough/.test(m[0]) ? 'tou' : 'mv'; f[key] = [m[2] === 'less' ? '<=' : '>=', num(m[1])]; }],
    [/ with (?:an )?(odd|even) mana values?$/, m => { f.mv = [m[1] as any, 0]; }],
    [/ with mana value (\d+|X)$/, m => { f.mv = ['=', num(m[1])]; }],
    [/ with mana value less than or equal to (.+)$/, m => { f.mv = ['<=', quantity(m[1], cx)]; }],
    [new RegExp(` (?:with|that (?:has|have)) (${KW})$`), m => { f.kw = m[1]; }],
    [/ with the same name$/, () => fail('same name')],
    [/ with mana value equal to (.+)$/, m => { f.mv = ['=', quantity(m[1], cx)]; }],
    [new RegExp(` without (${KW})$`), m => { f.nokw = m[1]; }],
    [/ with an? (\S+(?: \S+)?) counters? on (?:it|them)$/, m => { f.counter = m[1]; }],
    [/ with one or more counters on (?:it|them)$/, () => { f.counter = 'any'; }],
    [/ named (.+)$/, m => { f.name = m[1] === '~' ? cx.name : m[1].replace(/^"|"$/g, ''); }],
    [/ attached to (?:it|~)$/, () => { f.attachedTo = 'this'; }],
  ];
  for (let changed = true; changed;) { changed = false; for (const [re, set] of ends) { const m = s.match(re); if (m) { set(m); s = s.slice(0, m.index); changed = true; } } }

  s = s.replace(/\b(cards?|spells?|permanents?)$/i, w => (/^permanent/i.test(w) ? 'Permanent' : '')).trim();
  s = s.replace(/\bpermanent$/i, 'Permanent');
  const words = s.split(/\s+/).filter(Boolean), types: string[] = [], joined = / (?:or|and|and\/or) |,/.test(s);
  const all: string[] = [];
  for (let w of words) {
    w = w.replace(/,$/, '');
    const low = w.toLowerCase();
    if (['or', 'and', 'and/or', 'a', 'an', 'the'].includes(low)) continue;
    if (low === 'other' || low === 'another') f.other = true;
    else if (/^tokens?$/.test(low)) f.token = true;
    else if (low === 'nontoken') f.token = false;
    else if (low === 'modified') f.fn = 'modified';
    else if (low === 'custom') f.custom = true;
    else if (low === 'non-custom') f.custom = false;
    else if (low === 'attacking') f.attacking = true;
    else if (low === 'blocking') f.blocking = true;
    else if (low === 'tapped') f.tapped = true;
    else if (low === 'untapped') f.tapped = false;
    else if (low === 'multicolored') f.ncolors = ['>=', 2];
    else if (low === 'colorless') f.ncolors = ['=', 0];
    else if (low in COLOR) f.c = (f.c ?? '') + COLOR[low];
    else if (/^non-?\w+/.test(low) && low.replace(/^non-?/, '') in COLOR) f.noc = (f.noc ?? '') + COLOR[low.replace(/^non-?/, '')];
    else if (/^non-?\w/.test(low)) (f.not ??= []).push(capital(singular(w.replace(/^non-?/i, ''))));
    else if (/^(basic|legendary|snow)$/.test(low)) all.push(capital(low));
    else if (TYPE_WORD.test(w)) types.push(capital(singular(low)));
    else if (/^[A-Z][\w'-]+$/.test(w)) types.push(singular(w));
    else fail(`word "${w}" in "${text}"`);
  }
  if (joined) { if (types.length) f.t = types; } else all.push(...types.filter(t => t !== 'Permanent' || types.length === 1));
  if (all.length) f.all = all;
  return f;
}

/** "the number of creatures you control", "its power" -> Amt */
export function quantity(text: string, cx: Cx): Amt {
  const s = text.trim().replace(/^equal to /, '');
  let m: RegExpMatchArray | null;
  if (new RegExp(`^${NUM}$`, 'i').test(s)) return num(s);
  if ((m = s.match(/^(?:an amount equal to )?twice (.+)$/))) return times(quantity(m[1], cx), 2);
  if ((m = s.match(/^(\d+) plus (.+)$/))) return plus(quantity(m[2], cx), Number(m[1]));
  if ((m = s.match(/^(.+) (plus|minus) (\w+)$/))) { const base = quantity(m[1], cx), n = num(m[3]) as number; return plus(base, m[2] === 'plus' ? n : -n); }
  if (/^the number of differently named tokens you control$/.test(s)) return { v: 'tokenNames' };
  if (/^the number of card types among cards in all graveyards$/.test(s)) return { v: 'cardTypes:all' };
  if (/^the number of cards in all graveyards and in exile$/.test(s)) return { fn: 'graveyardsAndExile' };
  if (/^the number of cards in your hand$/.test(s)) return { v: 'hand' };
  if (/^your speed$/.test(s)) return { v: 'speed' };
  if (/^the number of cards in your graveyard$/.test(s)) return { v: 'graveyard' };
  if (/^your life total$/.test(s)) return { v: 'life' };
  if (/^the number of spells you've cast this turn$/.test(s)) return { v: 'turn:casts' };
  if ((m = s.match(/^(?:its|that (?:creature|card|spell|permanent|artifact)'s|~'s|the sacrificed creature's|this creature's|enchanted creature's|equipped creature's) (power|toughness|mana value)$/)))
    return { v: m[1] === 'mana value' ? 'mv' : m[1], of: /^(~|this)/.test(s) ? 'this' : /sacrificed/.test(s) ? 'sacrificed' : /enchanted|equipped/.test(s) ? 'attached' : cx.it };
  if ((m = s.match(/^the number of (\S+) counters on (~|it)$/))) return { v: `counters:${m[1]}` };
  if ((m = s.match(/^your devotion to (\w+)(?: and (\w+))?$/))) return { v: `devotion:${COLOR[m[1]]}${m[2] ? COLOR[m[2]] : ''}` };
  if ((m = s.match(/^the number of (.+?) you control plus the number of (.+?) you control$/))) { const a = noun(`${m[1]} you control`, cx), b = noun(`${m[2]} you control`, cx); return { count: { any: [a, b] } }; }
  if ((m = s.match(/^the (?:total )?number of (.+)$/))) return { count: noun(m[1], cx) };
  return fail(`amount "${text}"`);
}
const times = (a: Amt, k: number): Amt => (typeof a === 'number' ? a * k : { ...a, mul: (a.mul ?? 1) * k, add: (a.add ?? 0) * k } as Amt);
const plus = (a: Amt, k: number): Amt => (typeof a === 'number' ? a + k : { ...a, add: (a.add ?? 0) + k } as Amt);

/** What "for each ..." counts. */
function forEach(text: string, cx: Cx): Amt {
  const s = text.trim();
  if (/^differently named token you control$/.test(s)) return { v: 'tokenNames' };
  if (/^(?:other )?spell you've cast this turn$/.test(s)) return { v: 'turn:casts' };
  if (/^card type among cards in your graveyard$/.test(s)) return { v: 'cardTypes' };
  if (/^basic land type among lands you control$/.test(s)) return { v: 'domain' };
  let m = s.match(/^(\S+) counter on (?:~|it)$/);
  if (m) return { v: `counters:${m[1]}` };
  m = s.match(/^card (discarded|sacrificed|milled|exiled) this way$/);
  if (m) return { v: `var:${m[1]}` };
  return { count: noun(s, cx) };
}

// ---- people and things ----

const PLAYER = String.raw`(?:you|target player|target opponent|each player|each opponent|your opponents|an opponent|that player|they|its controller|its owner|that (?:creature|permanent|spell|artifact)'s controller|the player)`;

function person(text: string | undefined, cx: Cx): string {
  const s = (text ?? 'you').trim().toLowerCase();
  const target = (player: 'any' | 'opp') => { cx.targets.push({ f: {}, player, objects: false }); return (cx.player = `targetP${cx.targets.length - 1}`); };
  if (s === 'you' || s === '') return 'you';
  if (s === 'target player') return target('any');
  if (s === 'target opponent') return target('opp');
  if (s === 'each player') return (cx.player = 'who', 'each');
  if (s === 'each opponent' || s === 'your opponents' || s === 'an opponent') return 'opp';
  if (s === 'that player' || s === 'they' || s === 'the player') return cx.player;
  if (s === 'its controller' || /'s controller$/.test(s)) return (cx.player = `ctrl:${cx.it}`);
  if (s === 'its owner') return (cx.player = `owner:${cx.it}`);
  return fail(`player "${text}"`);
}

type Things = { on?: string; all?: Filter; plural?: boolean };

/** "target creature", "it", "each creature you control" -> what an instruction acts on */
function things(text: string, cx: Cx): Things {
  const s = text.trim();
  let m: RegExpMatchArray | null;
  if (/^(~|this (?:creature|card|artifact|land|enchantment|permanent|vehicle|token|planeswalker|aura|equipment|battle|saga|class|room|mount|extension|spell))$/i.test(s)) return { on: 'this' };
  if (/^(~|this \w+|it|that card) from your graveyard$/i.test(s)) return { on: /^(~|this)/i.test(s) ? 'this' : cx.it };
  if (/^(enchanted|equipped|extended) (creature|permanent|land|artifact)$/i.test(s)) return { on: 'attached' };
  if (/^(it|them|they|itself|those (?:creatures|cards|tokens|permanents)|that (?:creature|card|permanent|token|land|artifact|vehicle|enchantment|aura|spell)|the (?:token|tokens|creature|card|exiled cards?|token))$/i.test(s)) return { on: cx.it };
  if ((m = s.match(new RegExp(`^(?:(another|up to|any number of)? ?(one|two|three|four|X|five)? ?(other )?)?target (.+)$`, 'i')))) {
    const f = noun(m[4], cx);
    if (/^another/i.test(s) || m[3]) f.other = true;
    const any = /^any number/i.test(s), upTo = /^up to/i.test(s);
    const n: Amt = any ? 99 : m[2] ? num(m[2]) : 1;
    if (/ spell$| spells$|^spell$/.test(m[4])) f.zone = 'stack';
    cx.targets.push({ f, min: upTo || any ? 0 : n, max: n });
    cx.it = `target${cx.targets.length - 1}`;
    return { on: cx.it };
  }
  if ((m = s.match(/^(?:each|all|every) (.+)$/i))) return { all: noun(m[1], cx), plural: true };
  if (/^(.+s|.+) (?:you control|you don't control|an opponent controls|your opponents control)$/.test(s) && !/^(a|an|another|one|two|three|X) /i.test(s)) return { all: noun(s, cx), plural: true };
  return fail(`object "${text}"`);
}

// ---- abilities given by effects ----

/** "+2/+2 and gains flying and haste", "has base power and toughness 1/1" -> Mod */
function change(text: string, cx: Cx): Mod {
  const mod: Mod = {};
  let s = text.trim();
  const quoted: string[] = [];
  s = s.replace(/"([^"]+)"/g, (_, q) => `<<${quoted.push(q) - 1}>>`);
  let each: Amt | undefined;
  const per = s.match(/^gets? ([+-]\d+)\/([+-]\d+)((?: and (?:has|have|gains?) [^"]+?)?) for each ([^"]+?)((?: and (?:has|have|gains?) .+)?)$/);
  if (per) { each = forEach(per[4], cx); s = `gets ${per[1]}/${per[2]}${per[3]}${per[5]}`; }
  const where = s.match(/,? where X is ([^"]+)$/);
  const x: Amt = where ? quantity(where[1], cx) : { v: 'x' };
  if (where) s = s.slice(0, where.index);
  for (const part of s.split(/,? and (?=(?:gets?|gains?|has|have|loses?|is|are|isn't|can't|becomes?|attacks?)\b)|, (?=(?:gets?|gains?|has|have|loses?|is|are|isn't|can't|becomes?|attacks?)\b)/)) {
    let m: RegExpMatchArray | null;
    const signed = (v: string): Amt => (/X/.test(v) ? times(x, v.startsWith('-') ? -1 : 1) : each !== undefined ? times(each, Number(v)) : Number(v));
    if ((m = part.match(/^gets? ([+-](?:\d+|X))\/([+-](?:\d+|X))$/))) mod.pt = [signed(m[1]), signed(m[2])];
    else if ((m = part.match(/^(?:has|have) base power and toughness (\d+|X)\/(\d+|X)$/))) mod.setPT = [m[1] === 'X' ? x : Number(m[1]), m[2] === 'X' ? x : Number(m[2])];
    else if (/^loses? all abilities$/.test(part)) mod.loseAll = true;
    else if ((m = part.match(/^loses? (.+)$/))) mod.lose = keywordList(m[1]);
    else if (/^can't be blocked(?: this turn)?$/.test(part)) (mod.kw ??= {})['cant be blocked'] = 1;
    else if (/^can't block(?: this turn)?$/.test(part)) (mod.kw ??= {})['cant block'] = 1;
    else if (/^can't block and can't be blocked$/.test(part)) Object.assign(mod.kw ??= {}, { 'cant block': 1, 'cant be blocked': 1 });
    else if (/^attacks? each combat if able$/.test(part)) (mod.kw ??= {})['must attack'] = 1;
    else if (/^can't attack$/.test(part)) (mod.kw ??= {})['cant attack'] = 1;
    else if (/^(?:is|are)n't (?:a )?creatures?$/.test(part)) mod.removeTypes = ['Creature'];
    else if (/^can't attack or block$/.test(part)) Object.assign(mod.kw ??= {}, { 'cant block': 1, 'cant attack': 1 });
    else if ((m = part.match(/^(?:gains?|has|have) (.+)$/))) for (const piece of m[1].split(/, and |, | and /)) {
      const q = piece.match(/^<<(\d+)>>$/);
      if (q) { const abs = line(quoted[Number(q[1])], cx.name); (mod.grant ??= []).push(...abs); }
      else if (new RegExp(`^(${KW})$`).test(piece)) { const k = piece.replace('!', ''); (mod.kw ??= {})[k] = (mod.kw[k] ?? 0) + 1; }
      else (mod.grant ??= []).push(...(keywordLine(piece, cx.name) ?? fail(`ability "${piece}"`)));
    }
    else if ((m = part.match(/^(?:is|are) (.+) in addition to (?:its|their) other (?:creature )?types$/))) Object.assign(mod, added(m[1]));
    else if ((m = part.match(/^becomes? (.+)$/))) Object.assign(mod, becomes(m[1]));
    else fail(`change "${part}"`);
  }
  return mod;
}
const keywordList = (s: string) => s.split(/, and |, | and /).map(k => (new RegExp(`^(${KW})$`).test(k) ? k : fail(`keyword "${k}"`)));
const added = (s: string): Mod => { const m: Mod = {}; for (const w of s.replace(/^an? /, '').split(/\s+/)) { const t = capital(singular(w)); if (TYPES.includes(t)) (m.addTypes ??= []).push(t); else if (/^[A-Z]/.test(w)) (m.addSubs ??= []).push(t); else fail(`type "${w}"`); } return m; };

/** "a 4/4 artifact creature", "an artifact creature" */
function becomes(text: string): Mod {
  const m = text.match(/^an? (?:(\d+)\/(\d+) )?((?:white|blue|black|red|green|colorless|and|artifact|creature|[A-Z][a-z]+| )+)$/);
  if (!m) return fail(`becoming "${text}"`);
  const mod: Mod = { addTypes: [] };
  if (m[1]) mod.setPT = [Number(m[1]), Number(m[2])];
  for (const w of m[3].trim().split(/\s+/)) {
    if (w === 'and') continue;
    if (w in COLOR) mod.setColors = (mod.setColors ?? '') + COLOR[w];
    else if (w === 'colorless') mod.setColors = '';
    else if (TYPES.includes(capital(w))) mod.addTypes!.push(capital(w));
    else (mod.addSubs ??= []).push(w);
  }
  return mod;
}

// ---- tokens ----

/** "1/1 white Vampire Cleric creature token with flying" */
function token(text: string, cx: Cx): { token: any; more?: Partial<Op> } {
  let s = text.trim(), name: string | undefined;
  const more: Partial<Op> = {};
  const quoted: string[] = [];
  s = s.replace(/"([^"]+)"/g, (_, q) => `<<${quoted.push(q) - 1}>>`);
  let m = s.match(/^(tapped )?(?:and attacking )?(.+?) tokens?(?: named ([^<]+?))?(?: with (.+))?$/);
  if (!m) return fail(`token "${text}"`);
  if (m[1]) more.tapped = true;
  if (/^tapped and attacking/.test(s)) { more.attacking = true; }
  name = m[3];
  const withText = m[4];
  const body = m[2].match(/^(?:legendary )?(-?\d+|X)\/(-?\d+|X) (.+)$/);
  if (!body) {
    if (withText || name) return fail(`token "${text}"`);
    if (!/^[A-Z][\w' -]+$/.test(m[2])) return fail(`token "${text}"`);
    return { token: m[2], more };
  }
  const words = body[3].split(/\s+/), colors: string[] = [], types: string[] = [], subs: string[] = [];
  for (const w of words) {
    if (w === 'and') continue;
    if (w in COLOR) colors.push(COLOR[w]); else if (w === 'colorless') continue;
    else if (TYPES.includes(capital(w))) types.push(capital(w)); else if (/^[A-Z]/.test(w)) subs.push(w); else return fail(`token word "${w}"`);
  }
  const pt = (v: string): any => (v === 'X' ? { v: 'x' } : v);
  const t: any = { name: name ?? subs.join(' '), type: `${/^legendary /.test(m[2]) ? 'Legendary ' : ''}${types.join(' ')} — ${subs.join(' ')}`, colors, power: pt(body[1]), toughness: pt(body[2]) };
  if (withText) {
    const abilities: Ab[] = [];
    for (const piece of withText.split(/, and |, | and /)) {
      const q = piece.match(/^<<(\d+)>>$/);
      abilities.push(...(q ? line(quoted[Number(q[1])], t.name) : keywordLine(piece, t.name) ?? fail(`token ability "${piece}"`)));
    }
    t.abilities = abilities;
  }
  return { token: t, more };
}

// ---- costs ----

export function cost(text: string, name: string): CostSpec {
  const c: CostSpec = {}, cx = context(name);
  for (const raw of text.split(/, (?=\{|[A-Z]|pay |sacrifice |discard |exile |tap |remove |reveal )/)) {
    const s = raw.trim();
    let m: RegExpMatchArray | null;
    if (/^(\{[^}]+\})+$/.test(s)) { const mana = s.replace('{T}', '').replace('{Q}', ''); if (s.includes('{T}')) c.tap = true; if (s.includes('{Q}')) c.untap = true; if (mana) c.mana = (c.mana ?? '') + mana; }
    else if ((m = s.match(/^Pay (\w+) life$/i))) c.life = num(m[1]);
    else if (/^Sacrifice (~|this \w+)$/i.test(s)) c.sacThis = true;
    else if ((m = s.match(new RegExp(`^Sacrifice (${NUM}) (.+)$`, 'i')))) c.sac = { f: noun(`${m[2]}`, cx), n: num(m[1]) };
    else if ((m = s.match(/^Sacrifice another (.+)$/i))) c.sac = { f: { ...noun(m[1], cx), other: true }, n: 1 };
    else if (/^Discard (this card|~)$/i.test(s)) c.discardThis = true;
    else if (/^Discard your hand$/i.test(s)) c.discardHand = true;
    else if ((m = s.match(new RegExp(`^Discard (${NUM}) (.*?)cards?( at random)?$`, 'i')))) c.discard = { n: num(m[1]), ...(m[2] && { f: noun(m[2], cx) }), ...(m[3] && { random: true }) };
    else if (/^Exile (this card|~) from your (graveyard|hand)$/i.test(s)) c.exileThis = true;
    else if ((m = s.match(new RegExp(`^Exile (${NUM}) (other )?(.*?)cards? from your graveyard$`, 'i')))) c.exileGy = { n: num(m[1]), other: true, ...(m[3].trim() && { f: noun(m[3], cx) }) };
    else if (/^Exile (this card|~)$/i.test(s)) c.exileThis = true;
    else if ((m = s.match(/^Collect evidence (\d+)$/i))) c.exileGy = { n: 1, mv: Number(m[1]) };
    else if ((m = s.match(new RegExp(`^Remove (${NUM}) (\\S+(?: \\S+)?) counters? from (?:~|this \\w+)$`, 'i')))) c.counters = { kind: m[2], n: num(m[1]) };
    else if ((m = s.match(/^Remove a counter from (?:an? )(.+)$/i))) c.counters = { kind: 'any', n: 1, from: noun(m[1], cx) };
    else if ((m = s.match(new RegExp(`^Tap (${NUM}) (?:other )?untapped (.+)$`, 'i')))) c.tapOthers = { f: noun(m[2], cx), n: num(m[1]) as number };
    else if (/^Reveal this card from your hand$/i.test(s)) c.reveal = true;
    else if ((m = s.match(new RegExp(`^Return (${NUM}) (.+?) to (?:its|their) owner's hand$`, 'i')))) c.returnHand = { f: noun(m[2], cx), n: num(m[1]) };
    else if ((m = s.match(new RegExp(`^Exile (${NUM}) (.*?)cards? from your hand$`, 'i')))) c.exileHand = { f: m[2].trim() ? noun(m[2], cx) : {}, n: num(m[1]) as number };
    else fail(`cost "${s}"`);
  }
  return c;
}
const isCost = (s: string) => { try { cost(s, ''); return true; } catch { return false; } };

// ---- effects ----

type Rule = [RegExp, (m: RegExpMatchArray, cx: Cx) => Op[] | Op];
const r = (source: string, flags = 'i') => new RegExp(`^${source}$`, flags);
const DUR = String.raw`(?: (?:until end of turn|this turn))`;

const RULES: Rule[] = [
  [r(`(?:(${PLAYER}) )?draws? (${NUM}) cards?`), (m, cx) => ({ op: 'draw', who: person(m[1], cx), n: num(m[2]) })],
  [r(`(?:(${PLAYER}) )?draws? (${NUM}) additional cards?`), (m, cx) => ({ op: 'draw', who: person(m[1], cx), n: num(m[2]) })],
  [r(`(?:(${PLAYER}) )?draws? cards equal to (.+)`), (m, cx) => ({ op: 'draw', who: person(m[1], cx), n: quantity(m[2], cx) })],
  [r(`(?:(${PLAYER}) )?draws? a card for each (.+)`), (m, cx) => ({ op: 'draw', who: person(m[1], cx), n: forEach(m[2], cx) })],
  [r(`(?:(${PLAYER}) )?discards? (?:your|their) hand`), (m, cx) => ({ op: 'discard', who: person(m[1], cx), all: true })],
  [r(`(?:(${PLAYER}) )?discards? (${NUM}) cards?( at random)?`), (m, cx) => ({ op: 'discard', who: person(m[1], cx), n: num(m[2]), random: !!m[3] })],
  [r(`discard any number of cards`), () => ({ op: 'discard', any: true })],
  [r(`(?:(${PLAYER}) )?mills? (${NUM}) cards?`), (m, cx) => ({ op: 'mill', who: person(m[1], cx), n: num(m[2]) })],
  [r(`(?:(${PLAYER}) )?gains? (${NUM}) life`), (m, cx) => ({ op: 'gain', who: person(m[1], cx), n: num(m[2]) })],
  [r(`(?:(${PLAYER}) )?gains? life equal to (.+)`), (m, cx) => ({ op: 'gain', who: person(m[1], cx), n: quantity(m[2], cx) })],
  [r(`(?:(${PLAYER}) )?gains? that much life`), (m, cx) => ({ op: 'gain', who: person(m[1], cx), n: { v: 'n' } })],
  [r(`(?:(${PLAYER}) )?loses? (${NUM}) life`), (m, cx) => ({ op: 'lose', who: person(m[1], cx), n: num(m[2]) })],
  [r(`(?:(${PLAYER}) )?loses? that much life`), (m, cx) => ({ op: 'lose', who: person(m[1], cx), n: { v: 'n' } })],
  [r(`(?:(${PLAYER}) )?loses? life equal to (.+)`), (m, cx) => ({ op: 'lose', who: person(m[1], cx), n: quantity(m[2], cx) })],
  [r(`(you )?(scry|surveil) (${NUM})(?:, where X is (.+))?`), (m, cx) => ({ op: m[2].toLowerCase(), n: m[4] ? quantity(m[4], cx) : num(m[3]) })],
  [r(`shuffle(?: your library)?`), () => ({ op: 'shuffle' })],
  [r(`(?:that player |its owner )shuffles`), (_m, cx) => ({ op: 'shuffle', who: cx.player })],

  [r(`(target (?:player|opponent)) reveals their hand\\. You choose an? (.*?)card from it\\. (?:That player discards|Exile) that card`), (m, cx) => { const who = person(m[1], cx), f = m[2].trim() ? noun(`${m[2].replace(/, /g, ' ')}card`, cx) : {}; return [{ op: 'call', fn: 'revealHand', args: { who } }, { op: 'pick', from: 'hand_', f: { ...f, zone: 'hand' }, n: 1, as: 'taken', prompt: 'Choose a card', why: 'take' }, /Exile that card$/i.test(m[0]) ? { op: 'exile', on: 'taken' } : { op: 'discard', on: 'taken', who }]; }],
  [r(`(target (?:player|opponent)) reveals their hand`), (m, cx) => ({ op: 'call', fn: 'revealHand', args: { who: person(m[1], cx) } })],
  [r(`put (${NUM}) cards from your hand on (?:the )?(top|bottom) of your library(?: in any order)?`), m => [{ op: 'pick', f: { zone: 'hand', owner: 'you' }, n: num(m[1]), as: 'put', prompt: 'Put back on your library', why: 'bottom' }, { op: 'move', on: 'put', to: 'library', ...(m[2] === 'bottom' && { bottom: true }) }]],
  [r(`draw (${NUM}) cards?, then put (?:a card|(${NUM}) cards) from your hand on (top|the bottom) of your library(?: in any order)?`), m => [{ op: 'draw', n: num(m[1]) }, { op: 'pick', f: { zone: 'hand', owner: 'you' }, n: m[2] ? num(m[2]) : 1, as: 'put', prompt: 'Put back on your library', why: 'bottom' }, { op: 'move', on: 'put', to: 'library', ...(/bottom/.test(m[3]) && { bottom: true }) }]],
  [r(`exile (${NUM}|up to \\w+) (.*?)cards? from (a|your) graveyard`), (m, cx) => [{ op: 'pick', f: { ...(m[2].trim() ? noun(`${m[2]}card`, cx) : {}), zone: 'graveyard', ...(m[3] === 'your' && { owner: 'you' }) }, n: num(m[1].replace(/^up to /i, '')), may: /^up to/i.test(m[1]), as: 'exiledCard', prompt: 'Exile from a graveyard', why: 'exileYard' }, { op: 'exile', on: 'exiledCard', link: true }]],
  [r(`exile all graveyards`), () => ({ op: 'exile', all: { zone: 'graveyard' } })],
  [r(`exile (?:your|(target player)'s) graveyard`), (m, cx) => { if (m[1]) { person(m[1], cx); return { op: 'exile', all: { zone: 'graveyard', fn: 'ofTargetPlayer' } }; } return { op: 'exile', all: { zone: 'graveyard', owner: 'you' } }; }],
  // damage
  [r(`(~|it|this spell|this creature|that creature) deals (${NUM}|that much) damage to (.+)`), (m, cx) => damage(m[1], /that much/i.test(m[2]) ? { v: 'n' } : num(m[2]), m[3], cx)],
  [r(`(~|it|this spell) deals damage to (.+?) equal to (.+)`), (m, cx) => damage(m[1], quantity(m[3], cx), m[2], cx)],
  [r(`(~|it|this spell) deals damage equal to (.+?) to (any target|target .+|each .+|that .+|you)`), (m, cx) => damage(m[1], quantity(m[2], cx), m[3], cx)],
  [r(`(target .+?|it|that creature) deals damage equal to its power to (.+)`), (m, cx) => { const a = things(m[1], cx), src = a.on!; return damage(src, { v: 'power', of: src }, m[2], cx, src); }],
  [r(`(~|it|this creature|target creature you control) fights (?:up to one )?(another )?target (.+)`), (m, cx) => { const a = things(m[1], cx).on!, b = things(`${/up to one/.test(m[0]) ? 'up to one ' : ''}target ${m[3]}`, cx); if (m[2]) cx.targets.at(-1)!.f.other = true; return { op: 'fight', a, b: b.on }; }],

  // removal and movement
  [r(`destroy (.+)`), (m, cx) => ({ op: 'destroy', ...things(m[1], cx) })],
  [r(`exile (target player|target opponent)'s graveyard`), (m, cx) => { person(m[1], cx); return { op: 'exile', all: { zone: 'graveyard', fn: 'ofTargetPlayer' } }; }],
  [r(`exile (target .+?|up to .+?) until (?:~|this \\w+) leaves the battlefield`), (m, cx) => ({ op: 'exile', ...things(m[1], cx), until: 'leaves' })],
  [r(`exile (.+?), then return (?:it|that card|them) to the battlefield under (?:its|their) owner'?s?'? control`), (m, cx) => ({ op: 'blink', ...things(m[1], cx) })],
  [r(`exile (target .+|up to .+|another .+|it|~|that .+|all .+|each .+)`), (m, cx) => ({ op: 'exile', ...things(m[1], cx) })],
  [r(`return (up to )?(${NUM}) ((?:\\S+ )*?cards?(?: with [^.]+?)?) from your graveyard to (?:the battlefield( tapped)?|(your hand))(?: with an? (\\S+) counter on it)?`), (m, cx) => [{ op: 'pick', f: { ...noun(m[3], cx), zone: 'graveyard', owner: 'you' }, n: num(m[2]), may: !!m[1], as: 'back', prompt: 'Return which card?', why: 'search' }, { op: 'move', on: 'back', to: m[5] ? 'hand' : 'battlefield', ...(m[4] && { tapped: true }), ...(m[6] && { counters: { [m[6]]: 1 } }) }]],
  [r(`return (.+?) to (?:its|their) owners?'s?'? hands?`), (m, cx) => ({ op: 'bounce', ...things(m[1], cx) })],
  [r(`return (.+?) to your hand`), (m, cx) => ({ op: 'move', to: 'hand', ...things(m[1], cx) })],
  [r(`return (.+?) to the battlefield( tapped)?(?: under (your|its owner's|their owners') control)?(?: with (${NUM}) (\\S+|\\+1/\\+1) counters? on (?:it|each of them))?`), (m, cx) => ({ op: 'move', to: 'battlefield', ...things(m[1], cx), tapped: !!m[2], ctrl: m[3] && m[3] !== 'your' ? 'owner' : 'you', ...(m[4] && { counters: { [m[5]]: num(m[4]) } }) })],
  [r(`put (target .+?) on top of (?:your|its owner's) library`), (m, cx) => ({ op: 'move', to: 'library', ...things(m[1], cx) })],
  [r(`put (target .+?) (?:onto|on) the battlefield under your control`), (m, cx) => ({ op: 'move', to: 'battlefield', ...things(m[1], cx) })],
  [r(`(you )?sacrifice (~|it|that creature|that token|those tokens|the token)`), (m, cx) => ({ op: 'sacrifice', ...things(m[2], cx) })],
  [r(`(?:(${PLAYER}) )?sacrifices? (${NUM}) (.+?)(?: of their choice)?`), (m, cx) => ({ op: 'sacrifice', who: person(m[1], cx), n: num(m[2]), f: noun(m[3], cx) })],

  // permanents
  [r(`(tap|untap) (up to \\w+ target .+|target .+|~|it|all .+|each .+|another .+)`), (m, cx) => ({ op: m[1].toLowerCase(), ...things(m[2], cx) })],
  [r(`untap up to (${NUM}) lands(?: you control)?`), m => [{ op: 'pick', f: { all: ['Land'], tapped: true, ctrl: 'you' }, n: num(m[1]), may: true, as: 'lands', prompt: 'Untap lands' }, { op: 'untap', on: 'lands' }]],
  [r(`put (${NUM}) (\\S+|first strike|double strike) counters? on (.+)`), (m, cx) => { const t = things(m[3].replace(/^each of /, ''), cx); return { op: 'counters', kind: m[2], n: num(m[1]), ...t }; }],
  [r(`put (?:a|one) (\\S+) counter on (.+?) for each (.+)`), (m, cx) => { const t = things(m[2], cx); return { op: 'counters', kind: m[1], n: forEach(m[3], cx), ...t }; }],
  [r(`remove (${NUM}) (\\S+) counters? from (.+)`), (m, cx) => ({ op: 'removeCounters', kind: m[2], n: num(m[1]), ...things(m[3], cx) })],
  [r(`gain control of (.+?)( until end of turn)?`), (m, cx) => ({ op: 'control', ...things(m[1], cx), until: m[2] ? 'eot' : 'game' })],
  [r(`goad (.+)`), (m, cx) => ({ op: 'goad', ...things(m[1], cx) })],
  [r(`transform (~|it|this \\w+)`), (m, cx) => ({ op: 'transform', ...things(m[1], cx) })],
  [r(`attach (~|it|this) to (.+)`), (m, cx) => ({ op: 'attach', on: things(m[1], cx).on, to: things(m[2], cx).on })],
  [r(`until end of turn, (.+?) ((?:gets?|gains?|loses?|becomes?|has|have) .+)`), (m, cx) => { const t = things(m[1], cx); return { op: 'mod', ...t, mod: change(m[2], cx), until: 'eot' }; }],
  [r(`(.+?) (becomes? .+?)(?: in addition to its other types)?${DUR}`), (m, cx) => { const t = things(m[1], cx); return { op: 'mod', ...t, mod: becomes(m[2].replace(/^becomes? /i, '')), until: 'eot' }; }],
  [r(`(.+?) ((?:each )?(?:gets?|gains?|loses? all|can't) .+?) until your next turn`), (m, cx) => { const t = things(m[1].replace(/ each$/, ''), cx); return { op: 'mod', ...t, mod: change(m[2].replace(/^each /, ''), cx), until: 'yourNext' }; }],
  [r(`(.+?) ((?:each )?(?:gets?|gains?|becomes?|loses? all|can't) .+?)${DUR}`), (m, cx) => { const t = things(m[1].replace(/ each$/, ''), cx); return { op: 'mod', ...t, mod: change(m[2].replace(/^each /, ''), cx), until: 'eot' }; }],
  [r(`(.+?) ((?:each )?(?:gets?|gains?) .+?)${DUR} for each (.+)`), (m, cx) => { const t = things(m[1], cx); return { op: 'mod', ...t, mod: change(`${m[2]} for each ${m[3]}`, cx), until: 'eot' }; }],

  // tokens
  [r(`(?:(${PLAYER}) )?creates? (${NUM}) ((?:tapped )?(?:and attacking )?(?:legendary )?[^"]*?tokens?(?: named [^"]+?)?(?: with .+?)?)`), (m, cx) => { const w = person(m[1], cx), t = token(m[3], cx); return it({ op: 'token', who: w, n: num(m[2]), token: t.token, ...t.more }, cx); }],
  [r(`(?:(${PLAYER}) )?creates? a number of (.+?tokens?) equal to (.+)`), (m, cx) => { const w = person(m[1], cx), t = token(m[2], cx); return it({ op: 'token', who: w, n: quantity(m[3], cx), token: t.token, ...t.more }, cx); }],
  [r(`(?:(${PLAYER}) )?creates? a (.+?token(?: with .+?)?) for each (.+)`), (m, cx) => { const w = person(m[1], cx), t = token(m[2], cx); return it({ op: 'token', who: w, n: forEach(m[3], cx), token: t.token, ...t.more }, cx); }],
  [r(`(?:(${PLAYER}) )?creates? (?:a|(two)) (tapped )?tokens? (?:that's a copy|that are copies) of (.+?)(, except .+)?`), (m, cx) => { const w = person(m[1], cx), t = things(m[4], cx); return it({ op: 'copyToken', who: w, n: m[2] ? 2 : 1, of: t.on ?? fail('copy of many'), ...(m[3] && { tapped: true }), ...(m[5] && except(m[5], cx)) }, cx); }],
  [r(`create (${NUM}) (.+?) tokens? attached to (.+)`), (m, cx) => { const to = things(m[3], cx).on ?? fail('attach to many'); return it({ op: 'token', n: num(m[1]), token: m[2].replace(/^(?!.*Role).*$/, x => x), attachTo: to }, cx); }],
  [r(`populate(?: twice)?`), m => (/twice/.test(m[0]) ? [{ op: 'populate' }, { op: 'populate' }] : { op: 'populate' })],
  [r(`investigate`), () => ({ op: 'token', token: 'Clue', n: 1 })],
  [r(`study`), () => ({ op: 'token', token: 'Scroll', n: 1 })],
  [r(`(?:(${PLAYER}) )?incubates? (${NUM})(?:, where X is (.+))?`), (m, cx) => ({ op: 'incubate', who: person(m[1], cx), n: m[3] ? quantity(m[3], cx) : num(m[2]) })],
  [r(`amass Orcs (${NUM})`), m => ({ op: 'amass', n: num(m[1]) })],

  // the library
  [r(`search your library for (?:a|an|up to (${NUM})) (.*?)cards?(| with .+?| and\/or .+?),? (reveal (?:it|them|that card|those cards), )?put (?:it|them|that card|those cards) (into your hand|onto the battlefield(?: tapped)?)(?:, then shuffle)?`), (m, cx) => ({ op: 'search', n: m[1] ? num(m[1]) : 1, f: m[2].trim() || m[3].trim() ? noun(`${m[2]}card${m[3]}`, cx) : {}, to: /hand/.test(m[5]) ? 'hand' : 'battlefield', tapped: /tapped/.test(m[5]), reveal: !!m[4] })],
  [r(`search your library for a (.*?)card, then shuffle and put that card on top`), (m, cx) => ({ op: 'search', n: 1, f: m[1].trim() ? noun(`${m[1]}card`, cx) : {}, to: 'top' })],
  [r(`search your library for up to two basic land cards, reveal those cards, put one onto the battlefield tapped and the other into your hand, then shuffle`), () => ({ op: 'search', n: 2, f: { all: ['Basic', 'Land'] }, split: true, reveal: true })],
  [r(`(its controller|that player) may search their library for a basic land card, put (?:it|that card) onto the battlefield( tapped)?, then shuffle`), (m, cx) => ({ op: 'search', who: person(m[1], cx), may: true, n: 1, f: { all: ['Basic', 'Land'] }, to: 'battlefield', tapped: !!m[2] })],
  [r(`look at the top (${NUM}) cards of your library\\. Put one of them into your hand and the rest on the bottom of your library in (?:any|a random) order`), m => [{ op: 'top', n: num(m[1]), as: 'seen' }, { op: 'pick', from: 'seen', n: 1, as: 'kept', prompt: 'Put one into your hand', why: 'search' }, { op: 'move', on: 'kept', to: 'hand' }, { op: 'call', fn: 'restToBottom' }]],
  [r(`reveal the top card of your library\\. If it's a land card, put it onto the battlefield\\. Otherwise, put (?:it|that card) into your hand`), () => [{ op: 'top', n: 1, reveal: true, as: 'top' }, { op: 'call', fn: 'landOrHand' }]],
  [r(`exile the top (?:card|(${NUM}) cards) of your library\\. (?:Until end of turn, you may play (?:that card|it|those cards|them)|You may play (?:that card|it|those cards|them) this turn)`), m => ({ op: 'exileTop', n: m[1] ? num(m[1]) : 1, until: 'eot' })],
  [r(`(?:(${PLAYER}) )?conjures? (${NUM}) cards? named ([^,]+?) (?:into|onto|on top of) (?:your|their) (library|hand)(, then shuffles?)?`), (m, cx) => ({ op: 'conjure', who: person(m[1], cx), n: num(m[2]), name: m[3], to: m[4].toLowerCase(), shuffle: !!m[5] })],
  [r(`conjure (${NUM}) cards? named (.+?) onto the battlefield`), m => ({ op: 'conjure', n: num(m[1]), name: m[2], to: 'battlefield' })],
  [r(`discover (${NUM})`), m => ({ op: 'discover', n: num(m[1]) })],
  [r(`manifest dread`), (_m, cx) => it({ op: 'manifestDread' }, cx)],

  // spells
  [r(`counter (target .+|that spell|it)`), (m, cx) => { const t = things(m[1], cx); if (cx.targets.length && !/^(that|it)/i.test(m[1])) cx.targets.at(-1)!.f.zone = 'stack'; cx.player = 'spellCtrl'; return { op: 'counter', ...t }; }],
  [r(`counter target activated or triggered ability`), (_m, cx) => { cx.targets.push({ f: { fn: 'stackAbility' } }); return { op: 'counterAbility' }; }],
  [r(`counter (target .+?) unless its controller pays (\\{.+\\})`), (m, cx) => { const t = things(m[1], cx); cx.targets.at(-1)!.f.zone = 'stack'; return { op: 'unless', who: `ctrl:${t.on}`, cost: { mana: m[2] }, prompt: `Pay ${m[2]}?`, do: [{ op: 'counter', on: t.on }] }; }],
  [r(`copy (target .+|it|that spell)`), (m, cx) => { const t = things(m[1], cx); if (/^target/i.test(m[1])) cx.targets.at(-1)!.f.zone = 'stack'; return { op: 'copySpell', on: t.on, n: 1, retarget: true }; }],
  [r(`you may choose (?:a new target|new targets) for (?:the|that) cop(?:y|ies)`), () => []],

  [r(`(.+) unless (that player|its controller|target opponent|a player|an opponent|they|you) pays? (\\{.+\\}|\\d+ life)(?:, where X is (.+))?`), (m, cx) => { const inner = effects(m[1], cx), who = /^(a player|an opponent)$/i.test(m[2]) ? (m[2].toLowerCase() === 'a player' ? 'each' : 'opp') : person(m[2], cx); return { op: 'unless', who, cost: /life/.test(m[3]) ? { life: parseInt(m[3]) } : m[4] ? { mana: { n: quantity(m[4], cx) } } : { mana: m[3] }, prompt: `Pay ${m[3]}?`, do: inner }; }],
  // mana
  [r(`add \\{C\\} to your mana pool`), () => ({ op: 'mana', options: [['C']] })],
  [r(`add (${NUM}) mana in any combination of colors`), m => ({ op: 'mana', any: true, combo: true, n: num(m[1]) })],
  [r(`add ((?:\\{[WUBRGC]\\})+)`), m => ({ op: 'mana', options: [symbols(m[1])] })],
  [r(`add ((?:\\{[WUBRGC]\\}(?:, or |, | or )?)+)`), m => ({ op: 'mana', options: symbols(m[1]).map(c => [c]) })],
  [r(`add (${NUM}) mana of any (?:one )?color`), m => ({ op: 'mana', any: true, n: num(m[1]) })],
  [r(`add (\\{[WUBRGC]\\}) for each (.+)`), (m, cx) => ({ op: 'mana', options: [symbols(m[1])], n: forEach(m[2], cx) })],
  [r(`add one mana of any color that a land an opponent controls could produce`), () => ({ op: 'mana', from: 'oppLands' })],
  [r(`add one mana of any type that a land you control could produce`), () => ({ op: 'mana', from: 'yourLands' })],

  // this cube's own words
  [r(`learn`), () => ({ op: 'learn' })],
  [r(`(?:each player) learns`), () => ({ op: 'learn', who: 'each' })],
  [r(`upload (${NUM})(?: (\\w+) times)?(?:, where X is (.+))?`), (m, cx) => ({ op: 'upload', n: m[3] ? quantity(m[3], cx) : num(m[1]), ...(m[2] && { times: num(m[2]) }) })],
  [r(`upload (${NUM}) for each (.+)`), (m, cx) => ({ op: 'upload', n: num(m[1]), times: forEach(m[2], cx) })],
  [r(`experiment (${NUM})(?:, where X is (.+))?`), (m, cx) => ({ op: 'experiment', n: m[2] ? quantity(m[2], cx) : num(m[1]) })],
  [r(`petrify (.+)`), (m, cx) => ({ op: 'petrify', ...things(m[1], cx) })],
  [r(`tax (\\w+)`), m => ({ op: 'tax', n: num(m[1]) })],
  [r(`tax yourself (\\w+)(?:, where X is (.+))?`), (m, cx) => ({ op: 'tax', who: 'you', n: m[2] ? quantity(m[2], cx) : num(m[1]) })],
  [r(`(?:(${PLAYER}) )?(?:tires? (?:yourself|themselves))(?: (\\d+|twice))?`), (m, cx) => ({ op: 'tire', who: person(m[1], cx), n: m[2] === 'twice' ? 2 : m[2] ? Number(m[2]) : 1 })],
  [r(`(?:(${PLAYER}) )?gets? (${NUM}) (debt|poison) counters?`), (m, cx) => ({ op: 'playerCounters', who: person(m[1], cx), kind: m[3], n: num(m[2]) })],
  [r(`your opponents respect you until the end of your next turn`), () => ({ op: 'rule', rule: 'respect', until: 'endYourNext' })],
  [r(`venture into the dungeon(?: (twice))?`), m => ({ op: 'venture', n: m[1] ? 2 : 1 })],
  [r(`you become the monarch`), () => ({ op: 'monarch' })],
  [r(`that player takes the initiative`), (_m, cx) => ({ op: 'initiative', who: cx.player })],
  [r(`airbend (.+)`), (m, cx) => ({ op: 'airbend', ...things(m[1], cx) })],
  [r(`earthbend (${NUM})`), (m, cx) => { cx.targets.push({ f: { all: ['Land'], ctrl: 'you' } }); cx.it = `target${cx.targets.length - 1}`; return { op: 'earthbend', on: cx.it, n: num(m[1]) }; }],
  [r(`(.+?) explores`), (m, cx) => ({ op: 'explore', ...things(m[1], cx) })],
  [r(`(.+?) connives?`), (m, cx) => ({ op: 'connive', ...things(m[1], cx) })],
  [r(`proliferate`), () => ({ op: 'proliferate' })],
  [r(`(?:(${PLAYER}) )?gets? an emblem with "(.+)"`), (m, cx) => ({ op: 'emblem', who: person(m[1], cx), text: m[2], abilities: line(m[2], 'Emblem') })],
  [r(`you win the game`), () => ({ op: 'win' })],
  [r(`double the number of (\\S+) counters on (.+)`), (m, cx) => ({ op: 'doubleCounters', kind: m[1], ...things(m[2], cx) })],
  [r(`you may put an? (.+? )?card from your hand onto the battlefield`), (m, cx) => [{ op: 'pick', f: { ...noun(`${m[1] ?? ''}card`, cx), zone: 'hand', owner: 'you' }, n: 1, may: true, as: 'put', prompt: 'Put a card onto the battlefield?' }, { op: 'move', on: 'put', to: 'battlefield' }]],
  [r(`mana of any type can be spent to cast (?:it|them|that spell|those spells)`), () => []],
  [r(`they can't be regenerated`), () => []],
];

const symbols = (s: string) => [...s.matchAll(/\{([WUBRGC])\}/g)].map(m => m[1]);
const it = (op: Op, cx: Cx): Op => { cx.it = 'made'; return op; };

function except(text: string, cx: Cx): Partial<Op> {
  const out: Partial<Op> = {}, mod: Mod = {};
  for (const p of text.replace(/^, except /, '').split(/,? and |, /)) {
    let m: RegExpMatchArray | null;
    if (/^(?:it|the token) has haste$/.test(p)) (mod.kw ??= {}).haste = 1;
    else if ((m = p.match(/^it's (\d+)\/(\d+)$/))) mod.setPT = [Number(m[1]), Number(m[2])];
    else if (/^it's not legendary$/.test(p)) mod.removeSupers = ['Legendary'];
    else if ((m = p.match(/^it's (?:an? )?(\w+)(?: in addition to its other types)?$/))) Object.assign(mod, added(capital(m[1])));
    else fail(`exception "${p}"`);
  }
  void cx;
  out.mods = [mod];
  return out;
}

function damage(src: string, n: Amt, to: string, cx: Cx, from?: string): Op[] {
  const base: Op = { op: 'damage', n };
  const s = from ?? (/^(it|that creature)$/i.test(src) ? cx.it : undefined);
  if (s && s !== 'this') base.src = s;
  const one = (text: string): Op => {
    const t = text.trim().toLowerCase();
    let m: RegExpMatchArray | null;
    const target = (spec: TargetSpec) => { cx.targets.push(spec); cx.it = `target${cx.targets.length - 1}`; cx.player = `any${cx.targets.length - 1}`; return { ...base, to: cx.it }; };
    if (t === 'any target') return target({ f: { t: ['Creature', 'Planeswalker', 'Battle'] }, player: 'any' });
    if (t === 'any other target') return target({ f: { t: ['Creature', 'Planeswalker', 'Battle'], other: true }, player: 'any' });
    if (/^target (creature|opponent) or (player|planeswalker)$/.test(t)) return target({ f: { t: t.startsWith('target opp') ? ['Planeswalker'] : t.endsWith('player') ? ['Creature'] : ['Creature', 'Planeswalker'] }, player: t.startsWith('target opp') ? 'opp' : t.endsWith('player') ? 'any' : undefined });
    if (/^target (player|opponent)$/.test(t)) return { ...base, who: person(t, cx) };
    if (t === 'you' || t === 'each player' || t === 'each opponent' || t === 'that player') return { ...base, who: person(t, cx) };
    if ((m = t.match(/^(?:that (?:creature|artifact|permanent)|its)'?s? controller$/))) return { ...base, who: person('its controller', cx) };
    return Object.fromEntries(Object.entries({ ...base, ...rename(things(text, cx)) }).filter(([k]) => k !== 'plural')) as Op;
  };
  const split = to.match(/^(each .+?) and (each .+)$/i);
  return split ? [one(split[1]), one(split[2])] : [one(to)];
}
const rename = (t: Things) => (t.on ? { to: t.on } : t);

/** Conditions after "if" or "as long as". */
function condition(text: string, cx: Cx): Condition {
  const s = text.trim();
  let m: RegExpMatchArray | null;
  if ((m = s.match(new RegExp(`^(you|an opponent) controls? (${NUM}|no) (?:or more )?(.+)$`)))) return { have: [{ ...noun(m[3], cx), ctrl: m[1] === 'you' ? 'you' : 'opp' }, m[2] === 'no' ? '=' : '>=', m[2] === 'no' ? 0 : num(m[2])] };
  if (/^an opponent controls more lands than you$/.test(s)) return { amt: [{ count: { all: ['Land'], ctrl: 'opp' } }, '>', { count: { all: ['Land'], ctrl: 'you' } }] };
  if (/^there are four or more card types among cards in your graveyard$/.test(s)) return { amt: [{ v: 'cardTypes' }, '>=', 4] };
  if ((m = s.match(/^you've cast two or more spells this turn$/))) return { amt: [{ v: 'turn:casts' }, '>=', 2] };
  if (/^(~|this creature|this vehicle|this permanent)('s| is) a creature$/i.test(s)) return { this: { all: ['Creature'] } };
  if (/^(~|it)('s| is) tapped$/.test(s)) return { this: { tapped: true } };
  if (/^(~|it)('s| is) untapped$/.test(s)) return { this: { tapped: false } };
  if (/^it's not a token$/.test(s)) return { this: { token: false } };
  if (/^(~|this creature)'s power is (\d+) or greater$/.test(s)) return { amt: [{ v: 'power' }, '>=', Number(s.match(/(\d+)/)![1])] };
  if (/^a card left your graveyard this turn$/.test(s)) return { amt: [{ v: 'turn:leftGraveyard' }, '>', 0] };
  if (/^~ is in your graveyard$/.test(s)) return { this: { zone: 'graveyard' } };
  if ((m = s.match(/^(you|an opponent|your opponent) (?:has|have) more life than (you|an opponent|your opponent)$/))) return { amt: [{ v: m[1] === 'you' ? 'life' : 'oppLife' }, '>', { v: m[1] === 'you' ? 'oppLife' : 'life' }] };
  if (/^an opponent has more cards in hand than you$/.test(s)) return { amt: [{ v: 'oppHand' }, '>', { v: 'hand' }] };
  if ((m = s.match(/^an opponent controls more (.+?)s? than you$/))) { const f = noun(m[1], cx); return { amt: [{ count: { ...f, ctrl: 'opp' } }, '>', { count: { ...f, ctrl: 'you' } }] }; }
  if (/^it's your turn$/.test(s)) return { yourTurn: true };
  if (/^it's not your turn$/.test(s)) return { yourTurn: false };
  if (/^(it|this spell|~) was kicked$/.test(s)) return { fn: 'kicked' };
  if ((m = s.match(new RegExp(`^you have (${NUM}) or (more|fewer|less) (life|cards in hand|cards in your graveyard)$`)))) return { amt: [{ v: { life: 'life', 'cards in hand': 'hand', 'cards in your graveyard': 'graveyard' }[m[3]]! }, m[2] === 'more' ? '>=' : '<=', num(m[1])] };
  if (/^you are taxed$/.test(s)) return { fn: 'taxed' };
  if (/^you have no cards in hand$/.test(s)) return { amt: [{ v: 'hand' }, '=', 0] };
  if ((m = s.match(new RegExp(`^there are (${NUM}) or more (.*?)cards in your graveyard$`)))) return { have: [{ ...(m[2].trim() ? noun(m[2], cx) : {}), zone: 'graveyard', owner: 'you' }, '>=', num(m[1])] };
  if ((m = s.match(/^your devotion to (.+?) is less than (\w+)$/))) return { amt: [quantity(`your devotion to ${m[1]}`, cx), '<', num(m[2])] };
  if ((m = s.match(new RegExp(`^(?:~|it|this \\w+) has (${NUM}|no) (?:or more )?(\\S+) counters? on it$`)))) return { amt: [{ v: `counters:${m[2]}` }, m[1] === 'no' ? '=' : '>=', m[1] === 'no' ? 0 : num(m[1])] };
  if ((m = s.match(new RegExp(`^you('ve| have|'ve|) (gained|lost) (?:(${NUM}) or more )?life this turn$`)))) return { amt: [{ v: `turn:${m[2]}` }, '>=', m[3] ? num(m[3]) : 1] };
  if (/^an opponent lost life this turn$/.test(s)) return { amt: [{ v: 'oppTurn:lost' }, '>', 0] };
  if (/^you('ve)? attacked this turn$/.test(s)) return { amt: [{ v: 'turn:attacked' }, '>', 0] };
  if (/^you('ve| have) (?:cast|played) another spell this turn$/.test(s)) return { amt: [{ v: 'turn:casts' }, '>=', 2] };
  if ((m = s.match(/^(~|this \w+|it)('s| is| isn't| is not) (attacking|blocking|legendary|an? [\w ]+)$/i))) { const f = noun(m[3].replace(/^an? /, ''), cx), c: Condition = /^(~|this)/i.test(m[1]) || cx.it === 'this' ? { this: f } : { obj: f }; return /n't|not/.test(m[2]) ? { not: c } : c; }
  if (/^you've completed a dungeon$/.test(s)) return { fn: 'completedDungeon' };
  if (/^you haven't completed a dungeon$/.test(s)) return { not: { fn: 'completedDungeon' } };
  return fail(`condition "${text}"`);
}

/** One or more sentences of instructions. */
export function effects(text: string, cx: Cx): Op[] {
  const s = text.trim().replace(/\.$/, '').replace(/^Then /, '');
  if (!s) return [];
  const whole = attempt(cx, () => clause(s, cx));
  if (whole) return whole;
  // "Do this. If you do, do that" and "..., where X is ...".
  const where = s.match(/^([^"]+), where X is ([^".]+)$/i);
  if (where && /\bX\b/.test(where[1])) { const got = attempt(cx, () => { const ops = effects(where[1], cx), n = quantity(where[2], cx); return [{ op: 'set', as: 'X_', n }, ...bindX(ops)]; }); if (got && !cx.targets.some(t => JSON.stringify(t).includes('"v":"x"'))) return got; }
  const errors: string[] = [];
  for (const re of [/\. (?=[A-Z~])/g, /,? then (?=\w)/g, /, and (?=\w)/g, / and (?=\w)/g, /, (?=\w)/g]) {
    for (const at of [...s.matchAll(re)]) {
      if (insideQuotes(s, at.index!)) continue;
      const left = s.slice(0, at.index), right = s.slice(at.index! + at[0].length);
      const both = attempt(cx, () => {
        const a = clause(left, cx);
        // "you gain 1 life and draw a card": the subject carries over.
        const subject = left.match(new RegExp(`^(${PLAYER}) `, 'i'))?.[1];
        const b = attempt(cx, () => effects(right, cx)) ?? (subject && !re.source.startsWith('\\.') ? effects(`${/^target/i.test(subject) ? 'that player' : subject} ${right}`, cx) : effects(right, cx));
        return [...a, ...b];
      }, errors);
      if (both) return both;
    }
  }
  return fail(errors[0] ?? `"${s}"`);
}
/** Make instructions use an X worked out earlier in the sentence. */
const bindX = (ops: Op[]): Op[] => JSON.parse(JSON.stringify(ops).replaceAll('"v":"x"', '"v":"var:X_"'));
const insideQuotes = (s: string, i: number) => (s.slice(0, i).match(/"/g)?.length ?? 0) % 2 === 1;

/** Try something; put the context back if it doesn't work. */
function attempt<T>(cx: Cx, fn: () => T, errors?: string[]): T | null {
  const save = { ...cx, targets: cx.targets.map(t => ({ ...t, f: { ...t.f } })) };
  try { return fn(); } catch (e) {
    if (!(e instanceof Unknown)) throw e;
    errors?.push(e.message);
    Object.assign(cx, save);
    return null;
  }
}

function clause(s: string, cx: Cx): Op[] {
  let m: RegExpMatchArray | null;
  for (const [re, make] of RULES) {
    if (!(m = s.match(re))) continue;
    const got = attempt(cx, () => make(m!, cx));
    if (got) return ([got].flat() as Op[]).map(({ plural, ...op }) => op as Op);
  }
  // "Untap target land, then ..." style wrappers
  if ((m = s.match(/^you may pay (.+?)\. (?:If you do|When you do), (.+)$/i)) && isCost(`Pay ${m[1]}`.replace(/^Pay \{/, '{'))) {
    const inner = effects(m[2], cx);
    return [{ op: 'may', cost: cost(m[1].startsWith('{') ? m[1] : `Pay ${m[1]}`, cx.name), prompt: `Pay ${m[1]}?`, do: inner }];
  }
  if ((m = s.match(/^you may (sacrifice|discard) (.+?)\. If you do, (.+)$/i)) && isCost(`${m[1]} ${m[2]}`)) return [{ op: 'may', cost: cost(capital(`${m[1]} ${m[2]}`), cx.name), prompt: `${capital(m[1])} ${m[2]}?`, do: effects(m[3], { ...cx, targets: cx.targets }) }];
  if ((m = s.match(/^(sacrifice|discard) (.+?)\. If you do, (.+)$/i)) && isCost(`${m[1]} ${m[2]}`)) return [{ op: 'call', fn: 'doThen', args: { cost: cost(capital(`${m[1]} ${m[2]}`), cx.name), do: effects(m[3], cx) } }];
  if ((m = s.match(/^you may (.+)$/i))) return [{ op: 'may', prompt: capital(m[1]) + '?', do: effects(m[1], cx) }];
  if ((m = s.match(/^if (.+?), (.+)$/i))) return [{ op: 'if', cond: condition(m[1], cx), then: effects(m[2], cx) }];
  if ((m = s.match(/^(.+) if (.+)$/i))) { const c = condition(m[2], cx); return [{ op: 'if', cond: c, then: effects(m[1], cx) }]; }
  if ((m = s.match(/^(.+) at the beginning of (the next end step|your next upkeep|your next end step)$/i)) || (m = s.match(/^at the beginning of (the next end step|your next upkeep|your next end step), (.+)$/i))) {
    const at = /^at /i.test(s), when = at ? m[1] : m[2], what = at ? m[2] : m[1];
    return [{ op: 'delay', at: /upkeep/i.test(when) ? 'upkeep' : /your/i.test(when) ? 'yourEnd' : 'end', do: effects(what, cx), text: capital(what) }];
  }
  return fail(`"${s}"`);
}

// ---- triggers ----

type Trig = { on: string; when?: Condition; it?: string; player?: string; zone?: any };
type TrigRule = [RegExp, (m: RegExpMatchArray, cx: Cx) => Trig | Trig[]];
const SELF = '(?:~|this creature|this land|this artifact|this enchantment|this vehicle|this permanent|this token|this planeswalker|this aura|this equipment|this battle|this class|this saga|this room|this mount|this extension|this)';
const own = (m: string, cx: Cx): Condition => (new RegExp(`^${SELF}$`, 'i').test(m) ? { self: true } : /^(enchanted|equipped|extended) (creature|permanent)$/i.test(m) ? { attached: true } : { obj: noun(m.replace(/^(?:a|an|one or more) /, ''), cx) });
const isSelf = (m: string) => new RegExp(`^${SELF}$`, 'i').test(m);
const evIt = (m: string) => (isSelf(m) ? 'this' : 'event');
const STEP: Record<string, string> = { upkeep: 'upkeep', 'end step': 'end', 'draw step': 'draw', 'first main phase': 'main1', 'precombat main phase': 'main1', 'second main phase': 'main2' };

const TRIGGERS: TrigRule[] = [
  [/^(.+) enters or attacks$/, (m, cx) => [{ on: 'enters', when: own(m[1], cx), it: evIt(m[1]) }, { on: 'attacks', when: own(m[1], cx), it: evIt(m[1]) }]],
  [/^(.+) enters or dies$/, (m, cx) => [{ on: 'enters', when: own(m[1], cx), it: evIt(m[1]) }, { on: 'dies', when: own(m[1], cx), it: evIt(m[1]) }]],
  [/^(.+) enters or leaves the battlefield$/, (m, cx) => [{ on: 'enters', when: own(m[1], cx) }, { on: 'leaves', when: own(m[1], cx) }]],
  [/^(.+) attacks or blocks$/, (m, cx) => [{ on: 'attacks', when: own(m[1], cx), it: evIt(m[1]) }, { on: 'blocks', when: own(m[1], cx), it: evIt(m[1]) }]],
  [/^(.+) dies or deals combat damage to a player$/, (m, cx) => [{ on: 'dies', when: own(m[1], cx) }, { on: 'combatDamagePlayer', when: own(m[1], cx) }]],
  [/^(.+?) enters(?: the battlefield)?$/, (m, cx) => ({ on: 'enters', when: own(m[1], cx), it: evIt(m[1]) })],
  [/^(~|this creature) or another (.+) dies$/, (m, cx) => [{ on: 'dies', when: { self: true } }, { on: 'dies', when: { obj: { ...noun(m[2], cx), other: true } }, it: 'event' }]],
  [/^(.+) dies$/, (m, cx) => ({ on: 'dies', when: own(m[1], cx), it: evIt(m[1]) })],
  [/^(.+) is put into a graveyard from the battlefield$/, (m, cx) => ({ on: 'dies', when: own(m[1], cx), it: evIt(m[1]) })],
  [/^(.+) is put into your graveyard$/, (m, cx) => ({ on: 'dies', when: own(m[1], cx), it: evIt(m[1]) })],
  [/^(.+) transforms(?: into ~)?$/, (m, cx) => ({ on: 'transformed', when: own(m[1], cx), it: evIt(m[1]) })],
  [/^(.+) leaves the battlefield$/, (m, cx) => ({ on: 'leaves', when: own(m[1], cx), it: evIt(m[1]) })],
  [/^(.+) attacks alone$/, (m, cx) => ({ on: 'attackAlone', when: { ...own(m[1], cx) }, it: evIt(m[1]) })],
  [/^(.+) attacks?$/, (m, cx) => ({ on: 'attacks', when: own(m[1], cx), it: evIt(m[1]) })],
  [/^(.+) blocks$/, (m, cx) => ({ on: 'blocks', when: own(m[1], cx), it: evIt(m[1]) })],
  [/^(.+) deals combat damage to (?:a player|an opponent|one of your opponents)$/, (m, cx) => ({ on: 'combatDamagePlayer', when: own(m[1], cx), it: evIt(m[1]) })],
  [/^(.+) deals combat damage$/, (m, cx) => ({ on: 'dealsDamage', when: { ...own(m[1], cx), is: { combat: true } }, it: evIt(m[1]) })],
  [/^(.+) is dealt damage$/, (m, cx) => ({ on: 'damaged', when: own(m[1], cx), it: evIt(m[1]) })],
  [/^(.+) becomes tapped$/, (m, cx) => ({ on: 'tapped', when: own(m[1], cx), it: evIt(m[1]) })],
  [/^(.+) becomes the target of a spell$/, (m, cx) => ({ on: 'targeted', when: { ...own(m[1], cx), is: { spell: true } }, it: evIt(m[1]) })],
  [/^(.+) becomes the target of a spell or ability$/, (m, cx) => ({ on: 'targeted', when: own(m[1], cx), it: evIt(m[1]) })],
  [/^you cast your (second|third) spell each turn$/, m => ({ on: 'cast', when: { p: 'you', n: ['=', m[1] === 'second' ? 2 : 3] }, it: 'event' })],
  [/^you cast an? (.+) spell from your hand$/, (m, cx) => ({ on: 'cast', when: { p: 'you', is: { from: 'hand' }, obj: noun(`${m[1]} spell`, cx) }, it: 'event' })],
  [/^you cast (?:a|an) (.*)spell$/, (m, cx) => ({ on: 'cast', when: { p: 'you', ...(m[1].trim() && { obj: noun(`${m[1]}spell`, cx) }) }, it: 'event' })],
  [/^an opponent casts (?:a|an) (.*)spell$/, (m, cx) => ({ on: 'cast', when: { p: 'opp', ...(m[1].trim() && { obj: noun(`${m[1]}spell`, cx) }) }, it: 'event' })],
  [/^an opponent casts their first spell each turn$/, () => ({ on: 'cast', when: { p: 'opp', n: ['=', 1] }, it: 'event' })],
  [/^a player casts (?:a|an) (.*)spell$/, (m, cx) => ({ on: 'cast', when: m[1].trim() ? { obj: noun(`${m[1]}spell`, cx) } : {}, it: 'event' })],
  [/^you cast or copy an instant or sorcery spell$/, () => ({ on: 'castOrCopy', when: { p: 'you', obj: { t: ['Instant', 'Sorcery'] } }, it: 'event' })],
  [/^you (sacrifice|discard) (.+)$/, (m, cx) => ({ on: m[1], when: { p: 'you', ...(!/^a (card|permanent)$/.test(m[2]) && { obj: noun(m[2].replace(/^an? /, ''), cx) }) }, it: 'event' })],
  [/^a player sacrifices a permanent$/, () => ({ on: 'sacrifice', it: 'event' })],
  [/^an opponent discards a card$/, () => ({ on: 'discard', when: { p: 'opp' } })],
  [/^an opponent draws a card$/, () => ({ on: 'draw', when: { p: 'opp' } })],
  [/^you (gain|lose) life$/, m => ({ on: `${m[1]}Life`, when: { p: 'you' } })],
  [/^an opponent is dealt noncombat damage$/, () => ({ on: 'damagePlayer', when: { p: 'opp', is: { combat: false } } })],
  [/^you commit a crime$/, () => ({ on: 'crime', when: { p: 'you' } })],
  [/^a land you control enters$/, () => ({ on: 'landfall', when: { p: 'you' }, it: 'event' })],
  [/^(?:you|one or more) (?:cards )?enter or leave your graveyard$/, () => ({ on: 'gyChange', when: { p: 'you' } })],
  [/^you surveil for the first time each turn$/, () => ({ on: 'surveil', when: { p: 'you', is: { nth: 1 } } })],
  [/^an enchantment you control enters and whenever you fully unlock a Room$/, () => [{ on: 'enters', when: { obj: { all: ['Enchantment'], ctrl: 'you' } } }, { on: 'fullyUnlock', when: { p: 'you' } }]],
  [/^you unlock this door$/, () => ({ on: 'unlock', when: { self: true } })],
  [/^the beginning of (your|each|each player's|each opponent's) (upkeep|end step|draw step|first main phase|precombat main phase|second main phase)$/, m => ({ on: `step:${STEP[m[2]]}`, when: m[1] === 'your' ? { p: 'you' } : m[1] === "each opponent's" ? { p: 'opp' } : undefined })],
  [/^the beginning of the end step$/, () => ({ on: 'step:end' })],
  [/^the beginning of (?:combat on your turn|your combat step)$/, () => ({ on: 'step:combat', when: { p: 'you' } })],
];

function triggered(s: string, name: string): Ab[] | null {
  const m = s.match(/^(?:When|Whenever|At) (.+)$/s);
  if (!m) return null;
  // The event ends at the first comma where both halves make sense.
  const errors: string[] = [];
  for (let at = m[1].indexOf(', '); at >= 0; at = m[1].indexOf(', ', at + 1)) {
    const events = m[1].slice(0, at);
    let body = m[1].slice(at + 2);
    const found: Trig[] = [];
    for (const part of [events, ...(/ and (?:when|whenever|at) /i.test(events) ? [] : [])]) for (const [re, make] of TRIGGERS) {
      const e = part.match(re);
      if (!e) continue;
      const got = attempt(context(name), () => make(e, context(name)), errors);
      if (got) { found.push(...[got].flat()); break; }
    }
    if (!found.length && / and (?:when|whenever|at) /i.test(events)) {
      const halves = events.split(/ and (?:when|whenever|at) /i).map(h => { for (const [re, make] of TRIGGERS) { const e = h.match(re); if (e) { const got = attempt(context(name), () => make(e, context(name))); if (got) return [got].flat(); } } return null; });
      if (halves.every(Boolean)) found.push(...halves.flatMap(h => h!));
    }
    if (!found.length) continue;
    const once = / This ability triggers only (once|twice) each turn\.?$/;
    const limit = body.match(once);
    if (limit) body = body.replace(once, '');
    const out: Ab[] = [];
    try {
      for (const t of found) {
        const cx = context(name, { it: t.it ?? 'this', player: t.player ?? 'event.p' });
        let iff: Condition | undefined, rest = body;
        const c = body.match(/^if (.+?), (.+)$/s);
        if (c) { const ok = attempt(cx, () => condition(c[1], cx)); if (ok) { iff = ok; rest = c[2]; } }
        const optional = rest.match(/^you may (?!pay|sacrifice|discard|put an?\b.* from your hand)(.+)$/s);
        const ops = optional ? effects(optional[1], cx) : effects(rest, cx);
        out.push({ k: 'trig', on: t.on, when: t.when, iff, targets: cx.targets.length ? cx.targets : undefined, do: ops, text: capital(body), ...(optional && { optional: true }), ...(limit && { limit: limit[1] === 'once' ? 'turn' : 2 }) } as Ab);
      }
      return out;
    } catch (e) { if (!(e instanceof Unknown)) throw e; errors.push(e.message); }
  }
  return fail(errors[0] ?? `trigger "${s}"`);
}

// ---- keyword lines ----

const alternative = (name: string, zone: string, costText: string, card: string, more: any = {}): Ab => ({ k: 'kw', kw: 'alternative', args: { zone, how: { name, cost: cost(costText, card), ...more } } });

function keywordLine(s: string, name: string): Ab[] | null {
  if (new RegExp(`^(?:${KW})(?:[,;] (?:and )?(?:${KW}))*$`, 'i').test(s)) return s.split(/[,;] (?:and )?/).map(k => ({ k: 'kw', kw: k.toLowerCase().replace('!', '') }));
  const act = (c: CostSpec, more: Partial<Ab>): Ab => ({ k: 'act', cost: c, text: s, ...more });
  const sorcery = { sorcery: true };
  let m: RegExpMatchArray | null;
  const C = String.raw`((?:\{[^}]+\})+|[^.]+)`;
  const on = (re: string) => (m = s.match(new RegExp(`^${re}$`, 'i')));
  if (on(`Cycling ${C}`)) return [act({ ...cost(m![1], name), discardThis: true }, { zone: 'hand', do: [{ op: 'draw', n: 1 }], key: 'cycling' })];
  if (on(`Basic landcycling ${C}`)) return [act({ ...cost(m![1], name), discardThis: true }, { zone: 'hand', do: [{ op: 'search', n: 1, f: { all: ['Basic', 'Land'] }, reveal: true }], key: 'cycling' })];
  if (on(`Stormcycling ${C}`)) return [act({ ...cost(m![1], name), discardThis: true }, { zone: 'hand', do: [{ op: 'search', n: 1, f: { kw: 'storm' }, reveal: true }], key: 'cycling' })];
  if (on(`Transmute ${C}`)) return [act({ ...cost(m![1], name), discardThis: true }, { zone: 'hand', ...sorcery, do: [{ op: 'search', n: 1, f: { mv: ['=', { v: 'mv' }] }, reveal: true }] })];
  if (on(`Hopping ${C}`)) return [act({ ...cost(m![1], name), exileGy: { n: 3 } }, { zone: 'graveyard', do: [{ op: 'move', on: 'this', to: 'hand' }] })];
  if (on(`Crew (\\d+)(\\. Activate only once each turn)?`)) return [act({ tapOthers: { f: { all: ['Creature'] }, power: Number(m![1]) } }, { do: [{ op: 'crew' }], key: 'crew', ...(m![2] && { limit: 'turn' }) })];
  if (on(`Saddle (\\d+)`)) return [act({ tapOthers: { f: { all: ['Creature'] }, power: Number(m![1]) } }, { ...sorcery, do: [{ op: 'call', fn: 'saddle' }], key: 'saddle' })];
  if (on(`Level up(?:—| )${C}`)) return [act(cost(m![1], name), { ...sorcery, do: [{ op: 'counters', on: 'this', kind: 'level', n: 1 }], key: 'level up' })];
  if (on(`Equip(?:—| )${C}`)) return [act(cost(m![1], name), { ...sorcery, targets: [{ f: { all: ['Creature'], ctrl: 'you' } }], do: [{ op: 'attach', on: 'this', to: 'target0' }], key: 'equip' })];
  if (on(`Extend ${C}`)) return [act(cost(m![1], name), { ...sorcery, targets: [{ f: { t: ['Creature', 'Vehicle'], ctrl: 'you' } }], do: [{ op: 'attach', on: 'this', to: 'target0' }], key: 'extend' })];
  if (on(`Flashback(?:—| )${C}`)) return [alternative('Flashback', 'graveyard', m![1], name, { after: 'exile' })];
  if (on(`Escape(?:—| )${C}`)) return [alternative('Escape', 'graveyard', m![1], name, { vars: { escaped: true } })];
  if (on(`Evoke ${C}`)) return [alternative('Evoke', 'hand', m![1], name), { k: 'trig', on: 'enters', when: { self: true }, iff: { fn: 'evoked' }, text: 'Evoke: sacrifice it', do: [{ op: 'sacrifice', on: 'this' }] }];
  if (on(`(Dash|Blitz) ${C}`)) { const dash = /dash/i.test(m![1]); return [alternative(capital(m![1].toLowerCase()), 'hand', m![2], name, { vars: { onEnter: [{ op: 'call', fn: dash ? 'dashed' : 'blitzed' }] } })]; }
  if (on(`Bestow(?:—| )${C}`)) return [alternative('Bestow', 'hand', m![1], name)];
  if (on(`Overload ${C}`)) return [alternative('Overload', 'hand', m![1], name)];
  if (on(`Spectacle ${C}`)) return [{ ...alternative('Spectacle', 'hand', m![1], name, { vars: { spectacle: true } }), iff: { amt: [{ v: 'oppTurn:lost' }, '>', 0] } }];
  if (on(`Cleave ${C}`)) return [alternative('Cleave', 'hand', m![1], name)];
  if (on(`Harmonize ${C}`)) return [alternative('Harmonize', 'graveyard', m![1], name, { after: 'exile' })];
  if (on(`Madness ${C}`)) return [{ k: 'kw', kw: 'madness', kwCost: cost(m![1], name) }];
  if (on(`Miracle ${C}`)) return [{ k: 'trig', on: 'draw', when: { self: true, fn: 'miracle' }, zone: 'hand', text: 'Miracle', do: [{ op: 'call', fn: 'miracle', args: { cost: cost(m![1], name) } }] }];
  if (on(`(Embalm|Eternalize) ${C}`)) return [act({ ...cost(m![2], name), exileThis: true }, { zone: 'graveyard', ...sorcery, do: [{ op: 'call', fn: m![1].toLowerCase() }] })];
  if (on(`Petrify from your graveyard ${C}`)) return [act({ ...cost(m![1], name), exileThis: true }, { zone: 'graveyard', ...sorcery, do: [{ op: 'copyToken', of: 'this', n: 1, mods: [{ setTypes: ['Artifact'] }] }] })];
  if (on(`(Ninjutsu) ${C}`)) return [act({ ...cost(m![2], name), fn: 'ninjutsu' }, { zone: 'hand', do: [{ op: 'call', fn: 'ninjutsu' }] })];
  if (on(`Ward(?:—| )${C}`)) return [{ k: 'kw', kw: 'ward', kwCost: wardCost(m![1], name) }];
  if (on(`(Kicker|Buyback|Entwine|Replicate|Squad|Offspring) ${C}`)) return extra(capital(m![1].toLowerCase()), cost(m![2], name));
  if (on(`Escalate ${C}`)) return [{ k: 'kw', kw: 'escalate', args: m![1] }];
  if (on(`Aftermath`)) return [{ k: 'kw', kw: 'aftermath' }];
  if (on(`(?:~|Resonance) for (permanents|enchantments)`)) return [{ k: 'static', rule: 'selfCost', args: { n: { fn: `mv of ${m![1].toLowerCase()}` } } }];
  if (on(`Bloodthirst (\\d+)`)) return [{ k: 'static', rule: 'entersWith', iff: { amt: [{ v: 'oppTurn:damaged' }, '>', 0] }, args: { kind: '+1/+1', n: Number(m![1]) } }];
  if (on(`Affinity for (.+)`)) return [{ k: 'static', rule: 'selfCost', args: { n: { count: noun(`${m![1]} you control`, context(name)) } } }];
  if (on(`Mobilize (\\d+)`)) return [{ k: 'kw', kw: 'mobilize', n: Number(m![1]) }];
  if (on(`Toxic (\\d+)`)) return [{ k: 'kw', kw: 'toxic', n: Number(m![1]) }];
  if (on(`Fabricate (\\d+)`)) return [{ k: 'trig', on: 'enters', when: { self: true }, text: s, do: [{ op: 'call', fn: 'fabricate', args: { n: Number(m![1]) } }] }];
  if (on(`Vanishing (\\d+)`)) return [{ k: 'static', rule: 'entersWith', args: { kind: 'time', n: Number(m![1]) } }, { k: 'trig', on: 'step:upkeep', when: { p: 'you' }, text: s, do: [{ op: 'call', fn: 'vanishing' }] }];
  if (on(`Cumulative upkeep ${C}`)) return [{ k: 'trig', on: 'step:upkeep', when: { p: 'you' }, text: s, do: [{ op: 'call', fn: 'cumulativeUpkeep', args: { cost: m![1] } }] }];
  if (on(`Riot`)) return [{ k: 'static', rule: 'asEnters', args: { do: [{ op: 'call', fn: 'riot' }] } }];
  if (on(`Enchant (.+)`)) return [{ k: 'kw', kw: 'enchant', args: noun(m![1], context(name)) }];
  if (on(`Protection from (odd|even) mana values`)) return [{ k: 'static', rule: 'protection', args: { from: { mv: [m![1].toLowerCase(), 0] } } }];
  if (on(`Protection from (.+)`)) return [{ k: 'static', rule: 'protection', args: { from: { any: m![1].split(/,? and from |, from /).map(p => noun(p === 'colorless' || p === 'multicolored' || p in COLOR ? `${p} card` : p, context(name))) } } }];
  if (on(`Hexproof from (\\w+)(?: and from (\\w+))?`)) return [{ k: 'kw', kw: 'hexproof from', args: { c: COLOR[m![1].toLowerCase()] + (m![2] ? COLOR[m![2].toLowerCase()] : '') } }];
  if (on(`Partner with (.+)`)) return [{ k: 'trig', on: 'enters', when: { self: true }, text: s, targets: [{ f: {}, player: 'any', objects: false }], do: [{ op: 'call', fn: 'partner', args: { names: m![1].split(/ and (?=[A-Z~])/).map(n => n.replace('~', name.split(', ')[0])) } }] }];
  if (on(`For Mirrodin!`)) return [{ k: 'trig', on: 'enters', when: { self: true }, text: s, do: [{ op: 'token', n: 1, token: { name: 'Rebel', type: 'Creature — Rebel', colors: ['R'], power: '2', toughness: '2' } }, { op: 'attach', on: 'this', to: 'made' }] }];
  if (on(`Prowess, prowess`)) return [{ k: 'kw', kw: 'prowess', n: 2 }];
  if (on(`You may (.+) rather than pay this spell's mana cost`)) return [{ k: 'kw', kw: 'alternative', args: { zone: 'hand', how: { name: 'Alternative cost', cost: cost(capital(m![1]).replace(/ and (?=exile|sacrifice|discard|return|pay)/, ', '), name) } } }];
  const list = s.split(', ').map(k => (k === s ? null : keywordLine(k, name)));
  if (list.length > 1 && list.every(Boolean)) return list.flatMap(x => x!);
  return null;
}
function wardCost(text: string, name: string): CostSpec {
  const c: CostSpec = {};
  for (const p of text.split(/, /)) { const m = p.match(/^Pay (\d+) life$/i); if (m) c.life = Number(m[1]); else Object.assign(c, cost(p, name)); }
  return c;
}
function extra(kind: string, c: CostSpec): Ab[] {
  const many = kind === 'Replicate' || kind === 'Squad';
  const out: Ab[] = [{ k: 'kw', kw: 'extra', args: { name: kind, cost: c, many } }];
  if (kind === 'Replicate') out.push({ k: 'kw', kw: 'replicate' });
  if (kind === 'Squad' || kind === 'Offspring') out.push({ k: 'trig', on: 'enters', when: { self: true }, iff: { fn: kind.toLowerCase() }, text: kind, do: [{ op: 'copyToken', of: 'this', n: { fn: kind.toLowerCase() }, ...(kind === 'Offspring' && { mods: [{ setPT: [1, 1] }] }) }] });
  return out;
}

// ---- static lines ----

function staticLine(s: string, name: string): Ab[] | null {
  const cx = context(name);
  let m: RegExpMatchArray | null;
  const rule = (x: string, args: any = {}, more: Partial<Ab> = {}): Ab[] => [{ k: 'static', rule: x, args, text: s, ...more }];
  const t = s.replace(/\.$/, '');
  if (/^(~|this \w+) enters(?: the battlefield)? tapped$/i.test(t)) return rule('entersTapped');
  if (/^as (~|this land) enters, you may pay 2 life\. If you don't, it enters tapped$/i.test(t)) return rule('asEnters', { do: [{ op: 'call', fn: 'shockland' }] });
  if ((m = t.match(/^(?:~|this land) enters tapped unless (.+)$/i))) return rule('entersTapped', {}, { iff: { not: condition(m[1], cx) } });
  if ((m = t.match(new RegExp(`^(?:~|this \\w+) enters with (${NUM}) (\\S+) counters? on it$`, 'i')))) return rule('entersWith', { kind: m[2], n: num(m[1]) });
  if ((m = t.match(/^(?:~|this \w+) enters with an? (\S+) counter on it for each (.+)$/i))) return rule('entersWith', { kind: m[1], n: forEach(m[2], cx) });
  if (/^this spell can't be countered$/i.test(t)) return [{ k: 'kw', kw: 'cant be countered' }];
  if ((m = t.match(/^this spell costs \{(\d+|X)\} less to cast for each (.+)$/i))) return rule('selfCost', { n: times(forEach(m[2], cx), Number(m[1])) });
  if ((m = t.match(/^this spell costs \{(\d+)\} less to cast if (?:you have a companion named (.+)|(.+) is your companion)$/i))) return rule('selfCost', { n: Number(m[1]) }, { iff: { companion: m[2] ?? m[3] } });
  if ((m = t.match(/^this spell costs \{X\} less to cast, where X is (.+)$/i))) return rule('selfCost', { n: quantity(m[1], cx) });
  if ((m = t.match(/^(.+?)(?: spells?)? you cast cost \{(\d+|½)\} less to cast$/i))) { const k = m[1].toLowerCase() === 'spells' ? {} : noun(`${m[1]} spell`, cx); return rule('spellCost', { who: 'you', f: k, n: m[2] === '½' ? 0.5 : Number(m[2]) }); }
  if ((m = t.match(/^(?:(.+?) )?spells(?: (your opponents cast))? cost \{(\d+)\} more to cast$/i))) return rule('spellCost', { ...(m[2] && { who: 'opp' }), f: m[1] ? noun(`${m[1]} spell`, cx) : {}, n: -Number(m[3]) });
  if ((m = t.match(/^as an additional cost to cast this spell, (.+)$/i))) return [{ k: 'kw', kw: 'additional', kwCost: cost(capital(m[1]), name) }];
  if (/^you may play an additional land on each of your turns$/i.test(t)) return rule('extraLand');
  if (/^you have no maximum hand size$/i.test(t)) return rule('noMaxHand');
  if (/^you don't lose unspent mana as steps and phases end$/i.test(t)) return rule('keepMana');
  if (/^your opponents respect you(?: (twice))?$/i.test(t)) return rule('respect', { n: /twice/.test(t) ? 2 : 1 });
  if (/^players can't gain life$/i.test(t)) return rule('noLifeGain');
  if ((m = t.match(/^(~|this creature) can't (attack|block|attack or block|be blocked|block and can't be blocked)$/i))) return [{ k: 'static', text: s, mod: change(`can't ${m[2]}`.replace("can't attack$", ''), cx) }];
  if (/^(~|this creature) attacks each combat if able$/i.test(t)) return [{ k: 'kw', kw: 'must attack' }];
  if ((m = t.match(/^(?:~|this creature)'s power and toughness are each equal to (.+)$/i))) { const n = quantity(m[1], cx); return [{ k: 'static', cda: true, mod: { setPT: [n, n] } }]; }
  if ((m = t.match(/^(?:~|this creature)'s (power|toughness) is equal to (.+?)( and its toughness is equal to that number plus 1)?$/i))) { const n = quantity(m[2], cx); return [{ k: 'static', cda: true, mod: { setPT: m[3] ? [n, plus(n, 1)] : m[1] === 'power' ? [n, null] : [null, n] } }]; }
  if ((m = t.match(/^as long as (.+?), (.+)$/i))) { const iff = condition(m[1], cx); const inner = staticLine(m[2].replace(/^it /, '~ '), name); return inner?.map(a => ({ ...a, iff })) ?? null; }
  if ((m = t.match(/^(.+) as long as (.+)$/i))) { const iff = condition(m[2], cx), inner = staticLine(m[1], name); return inner?.map(a => ({ ...a, iff })) ?? null; }
  if ((m = t.match(/^(.+?) ((?:gets?|has|have|can't|is|isn't|are|aren't|loses?|attacks?) .+)$/i))) {
    const mod = change(m[2], cx);
    let affects: Filter;
    if (isSelf(m[1])) affects = { ref: 'this' };
    else if (/^(enchanted|equipped|extended) (creature|permanent|land)$/i.test(m[1])) affects = { ref: 'attached' };
    else if (/^(~|this creature) and (enchanted|equipped) creature(?: each)?$/i.test(m[1])) affects = { any: [{ ref: 'this' }, { ref: 'attached' }] };
    else affects = noun(m[1].replace(/^(each|all) /i, ''), cx);
    return [{ k: 'static', affects, mod, text: s }];
  }
  if (/^you control enchanted creature$/i.test(t)) return [{ k: 'static', affects: { ref: 'attached' }, mod: { controller: -1 } }];
  return null;
}

// ---- whole cards ----

/** Straighten quotes, drop reminder text, and write the card's own name as ~. */
export function normalize(text: string, name: string): string {
  let s = text.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/−/g, '-').replace(/ /g, ' ');
  for (let i = 0; i < 3; i++) s = s.replace(/ ?\([^()]*\)/g, '');
  const plain = name.replace(/[‘’]/g, "'").replace(/[“”]/g, '"');
  const short = [plain, plain.split(', ')[0], plain.split(' // ')[0]].filter(n => n.length > 2);
  for (const n of [...new Set(short)].sort((a, b) => b.length - a.length)) s = s.replace(new RegExp(`(?<![\\w"])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w])`, 'g'), '~');
  return s.replace(/ enters the battlefield/g, ' enters').trim();
}

const FLAVOR_WORDS = /^(?:[A-Z][\w'!?,]*(?: [\w'!?]+){0,5}) — (?=(?:When|Whenever|At|As|If|\{|This|You|\+|Exile|Return|Discard|Sacrifice|~))/;

/** Lines replaced by hand-written abilities: placeholder -> abilities. */
export const patches = new Map<string, Ab[]>();

/** One ability's text. Throws when it can't be understood. */
export function line(text: string, name: string): Ab[] {
  if (patches.has(text)) return patches.get(text)!;
  let s = normalize(text, name).replace(FLAVOR_WORDS, '');
  const kw = attempt(context(name), () => keywordLine(s.replace(/\.$/, ''), name));
  if (kw) return kw;
  s = s.replace(/^((?:[^"]|"[^"]*")*?) where X is ([^.]+)\.$/s, (all: string) => all);
  let m: RegExpMatchArray | null;
  if (/^(When|Whenever|At) /.test(s)) return triggered(s, name)!;
  if ((m = s.match(/^([+-](?:\d+|X)|0): (.+)$/s))) { const cx = context(name); const ops = effects(m[2], cx); const n: Amt = m[1].includes('X') ? { v: 'x', mul: -1 } : Number(m[1]); return [{ k: 'act', cost: { loyalty: n }, loyalty: true, targets: cx.targets, do: ops, text: s }]; }
  const colon = topColon(s);
  if (colon > 0 && isCost(s.slice(0, colon))) return [activated(cost(s.slice(0, colon), name), s.slice(colon + 2), name, s)];
  const errors: string[] = [];
  const stat = attempt(context(name), () => staticLine(s, name), errors);
  if (stat) return stat;
  return fail(errors.at(-1) ?? `"${s}"`);
}
const topColon = (s: string) => { for (let i = s.indexOf(': '); i >= 0; i = s.indexOf(': ', i + 1)) if (!insideQuotes(s, i)) return i; return -1; };

function activated(c: CostSpec, body: string, name: string, text: string): Ab {
  const ab: Ab = { k: 'act', cost: c, text };
  let s = body;
  const take = (re: RegExp, set: (m: RegExpMatchArray) => void) => { const m = s.match(re); if (m) { s = (s.slice(0, m.index) + s.slice(m.index! + m[0].length)).trim(); set(m); } };
  take(/ ?Activate (?:this ability )?only as a sorcery\.?/, () => { ab.sorcery = true; });
  take(/ ?Activate (?:this ability )?only once each turn\.?/, () => { ab.limit = 'turn'; });
  take(/ ?Activate only once\.?/, () => { ab.limit = 'game'; });
  take(/ ?Activate (?:this ability )?only if ([^.]+)\.?/, m => { ab.iff = condition(m[1], context(name)); });
  take(/ ?Any player may activate this ability\.?/, () => { ab.anyPlayer = true; });
  take(/ ?X can't be 0\.?/, () => { ab.args = { ...ab.args, minX: 1 }; });
  let only: any;
  take(/ ?Spend this mana only to cast ([^.]+?)\.?$/, m => { only = spending(m[1]); });
  const cx = context(name, { it: 'this' });
  const op = effects(s, cx);
  if (only) for (const o of op) if (o.op === 'mana') o.only = only;
  ab.do = op;
  if (cx.targets.length) ab.targets = cx.targets;
  if (c.exileThis || c.discardThis) ab.zone = /from your graveyard/.test(text) ? 'graveyard' : 'hand';
  if (/return (?:this card|~) from your graveyard/i.test(body) && !c.exileThis) ab.zone = 'graveyard';
  if (c.reveal) ab.zone = 'hand';
  if (op[0]?.op === 'mana' && !cx.targets.length) ab.mana = true;
  return ab;
}
function spending(text: string): any {
  const cx = context('');
  const both = text.match(/^(.+? spells?) or activate abilities of (.+)$/);
  if (both) return { spell: noun(both[1], cx), ability: noun(both[2], cx) };
  return { spell: /^spells$/.test(text) ? {} : noun(text.replace(/^an? /, ''), cx) };
}

/** Targets and instructions of a sentence that isn't on a card of its own (dungeon rooms, emblems). */
export function instructions(text: string, name: string): { targets: TargetSpec[]; do: Op[] } {
  const cx = context(name), ops = effects(normalize(text, name), cx);
  return { targets: cx.targets, do: ops };
}

export interface Compiled { abilities: Ab[]; problems: string[] }

/** All the abilities of a card (or of one half of a card). */
export function compile(name: string, text: string, spell: boolean): Compiled {
  const lines = normalize(text, name).split('\n').map(l => l.trim()).filter(Boolean);
  const abilities: Ab[] = [], problems: string[] = [], instructions: string[] = [];
  const note = (l: string, e: unknown) => { if (!(e instanceof Unknown)) throw e; problems.push(`${l}  <- ${e.message}`); };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const modal = l.match(/^(?:(When.+?|Whenever.+?|At .+?), )?(?:you may )?choose (one|two|one or more|up to (\w+)|one or both)(?: —|\.)?$/i);
    if (modal) {
      const bullets: string[] = [];
      while (lines[i + 1]?.startsWith('•')) bullets.push(lines[++i].slice(1).trim());
      try {
        const w = modal[2].toLowerCase();
        const modes = bullets.map(b => { const own = patches.get(b)?.[0]; if (own) return { text: own.text!, targets: own.targets, do: own.do! }; const cx = context(name, { it: spell ? 'this' : 'this' }); const text = b.replace(/^[A-Z][\w' ]+ — /, ''); const ops = effects(text, cx); return { text: b, targets: cx.targets, do: ops }; });
        const choose = w === 'one or more' ? { min: 1, max: modes.length } : w === 'one or both' ? { min: 1, max: 2 } : modal[3] ? { min: 0, max: num(modal[3]) } : { min: num(w), max: num(w) };
        if (modal[1]) { const base = triggered(`${modal[1]}, draw a card.`, name)![0]; abilities.push({ ...base, do: undefined, modes, choose, text: l }); } else abilities.push({ k: 'spell', modes, choose });
      } catch (e) { note([l, ...bullets].join(' / '), e); }
      continue;
    }
    if (!spell) { try { abilities.push(...line(l, name)); } catch (e) { note(l, e); } continue; }
    const kw = patches.get(l) ?? attempt(context(name), () => keywordLine(l.replace(/\.$/, ''), name)) ?? (/^(This spell|As an additional)/.test(l) ? attempt(context(name), () => staticLine(l, name)) : null);
    if (kw) abilities.push(...kw); else instructions.push(l);
  }
  if (instructions.length) {
    const cx = context(name), ops: Op[] = [];
    for (const l of instructions) try { ops.push(...effects(l, cx)); } catch (e) { note(l, e); }
    if (ops.length || cx.targets.length) abilities.push({ k: 'spell', targets: cx.targets, do: ops });
  }
  const escalate = abilities.find(a => a.kw === 'escalate'), modal = abilities.findIndex(a => a.k === 'spell' && a.modes);
  if (escalate && modal >= 0) abilities[modal] = { ...abilities[modal], args: { escalate: escalate.args } };
  return { abilities, problems };
}

export const landTypes = BASIC_LAND_TYPES;
export { manaValue, Unknown };
