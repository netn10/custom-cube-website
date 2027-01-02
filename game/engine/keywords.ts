// What keywords do. Flying, trample and similar are only flags that combat and
// damage look at; the ones here are short for a triggered ability.
import type { Ab, Chars, Obj } from './types.ts';

/** Counters that give an ability of the same name. */
const KEYWORD_COUNTERS = ['flying', 'first strike', 'double strike', 'deathtouch', 'haste', 'hexproof', 'indestructible',
  'lifelink', 'menace', 'reach', 'trample', 'vigilance', 'prowess', 'berserk', 'exalted', 'infect'];

/** Abilities given by other counters. With several counters, a function makes one ability that acts for all of them. */
export const extraCounterAbilities: Record<string, Ab | ((n: number) => Ab)> = {};

/** Doubling can make more counters than could ever matter. Numbers stop here, and nothing repeats more often than this. */
export const MOST_COUNTERS = 1e9, MOST_REPEATS = 250;
const times = <T>(n: number, one: () => T): T[] => Array.from({ length: Math.min(n, MOST_REPEATS) }, one);

export function counterAbilities(o: Obj, ch: Chars) {
  for (const [kind, n] of Object.entries(o.counters)) {
    if (n <= 0) continue;
    if (KEYWORD_COUNTERS.includes(kind)) ch.kw[kind] = (ch.kw[kind] ?? 0) + n;
    else if (kind.startsWith('toxic ')) ch.kw.toxic = (ch.kw.toxic ?? 0) + n * Number(kind.slice(6));
    else if (kind.startsWith('ward ')) {
      const cost = kind.slice(5);
      const ab: Ab = { k: 'kw', kw: 'ward', kwCost: cost.startsWith('{') ? { mana: cost } : { life: Number(cost) } };
      ch.abilities = [...ch.abilities, ...times(n, () => ab)];
    } else if (extraCounterAbilities[kind]) {
      const ab = extraCounterAbilities[kind];
      ch.abilities = [...ch.abilities, typeof ab === 'function' ? ab(n) : ab];
    }
  }
}

const self = { self: true };
const trig = (key: string, on: string, when: any, op: any, more: Partial<Ab> = {}): Ab =>
  ({ k: 'trig', key, on, when, do: Array.isArray(op) ? op : [op], text: key, ...more });

const TRIGGERED: Record<string, (n: number) => Ab[]> = {
  prowess: n => times(n, () => trig('Prowess', 'cast', { p: 'you', obj: { not: ['Creature'] } },
    { op: 'mod', on: 'this', mod: { pt: [1, 1] }, until: 'eot' })),
  exalted: n => times(n, () => trig('Exalted', 'attackAlone', { p: 'you' },
    { op: 'mod', on: 'event', mod: { pt: [1, 1] }, until: 'eot' })),
  berserk: () => [trig('Berserk', 'attacks', self, { op: 'berserk', on: 'this' })],
  decayed: () => [trig('Decayed', 'attacks', self, { op: 'delay', at: 'endCombat', do: [{ op: 'sacrifice', on: 'this' }] })],
  undying: () => [trig('Undying', 'dies', self, { op: 'comeBack', counter: '+1/+1' })],
  persist: () => [trig('Persist', 'dies', self, { op: 'comeBack', counter: '-1/-1' })],
  curiosity: n => times(n, () => trig('Curiosity', 'damagePlayer', { self: true, p: 'opp' }, { op: 'draw', n: 1 }, { optional: true })),
  debtouch: () => [trig('Debtouch', 'combatDamagePlayer', self, { op: 'playerCounters', who: 'event.p', kind: 'debt', n: { v: 'n' } })],
  mobilize: n => [trig('Mobilize', 'attacks', self,
    { op: 'token', token: { name: 'Warrior', type: 'Creature — Warrior', colors: 'R', power: '1', toughness: '1' }, n, tapped: true, attacking: true, sacAt: 'end' })],
  melee: () => [],
};

/** The triggered abilities behind the keywords this object has. */
export function keywordAbilities(ch: Chars): Ab[] {
  const out: Ab[] = [];
  for (const [kw, n] of Object.entries(ch.kw)) if (n > 0 && TRIGGERED[kw]) out.push(...TRIGGERED[kw](n));
  for (const a of ch.abilities) {
    if (a.kw === 'ward') out.push(trig('Ward', 'targeted', { self: true, p: 'opp' }, { op: 'ward', cost: a.kwCost }));
  }
  return out;
}
