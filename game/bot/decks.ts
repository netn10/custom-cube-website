// Builds decks the way a drafter would: pick the best colours for a pool of cards, then 16 or 17 lands.
import { defs } from '../engine/lib.ts';
import { cards } from '../cards/load.ts';
import { parseCost } from '../engine/mana.ts';
import type { Def } from '../engine/types.ts';
import type { Deck } from '../engine/game.ts';

export const BASIC: Record<string, string> = { W: 'Plains', U: 'Island', B: 'Swamp', R: 'Mountain', G: 'Forest' };
const BASICS = new Set(Object.values(BASIC));
export type Ratings = Record<string, number>; // by card name, around 0
export const pool = () => cards.filter(c => !c.back && !BASICS.has(c.name));

const costs = (d: Def): string[] => (d.parts?.length && !d.cost ? d.parts.map(x => x.cost) : [d.cost]);
/** Can these colours pay for it? */
export function castableIn(d: Def, colors: string): boolean {
  if (d.types.includes('Land')) return true;
  return costs(d).some(c => { try { return parseCost(c).pips.every(p => p.life || p.generic || p.colors === 'C' ? p.colors !== 'C' : [...p.colors].some(x => colors.includes(x))); } catch { return false; } });
}
/** What a land can make, for choosing which to play. */
export function landColors(d: Def): string {
  const out = new Set<string>(); const text = d.text;
  for (const [c, name] of Object.entries(BASIC)) if (d.subs.includes(name) || text.includes(`{${c}}`)) out.add(c);
  if (/any (?:one )?color/.test(text)) return 'WUBRG';
  return [...out].join('');
}

const PAIRS = ['WU', 'WB', 'WR', 'WG', 'UB', 'UR', 'UG', 'BR', 'BG', 'RG'];
/** A starting guess for cards without a learned rating. */
const guess = (d: Def) => (d.types.includes('Creature') ? 0.15 : 0);

/** The best deck from this pool, and what is left over as its sideboard. */
export function build(names: string[], ratings: Ratings = {}, name = 'Deck', noise: () => number = () => 0): Deck & { colors: string } {
  const list = names.map(n => ({ n, d: defs.get(`card:${n}`)! })).filter(x => x.d).map(x => ({ ...x, r: (ratings[x.n] ?? 0) + guess(x.d) + noise() }));
  const spells = list.filter(x => !x.d.types.includes('Land')), lands = list.filter(x => x.d.types.includes('Land') && !BASICS.has(x.n));
  let best: { score: number; pick: typeof list; colors: string } | undefined;
  for (const colors of PAIRS) {
    const can = spells.filter(x => castableIn(x.d, colors)).sort((a, b) => b.r - a.r), pick: typeof list = [], curve: number[] = [];
    for (const x of can) {
      if (pick.length === 23) break;
      const mv = Math.min(6, parseCost(costs(x.d)[0] || '').generic + parseCost(costs(x.d)[0] || '').pips.length);
      if (mv >= 5 && (curve[9] ?? 0) >= 6) continue; // not too many expensive cards
      curve[9] = (curve[9] ?? 0) + (mv >= 5 ? 1 : 0); pick.push(x);
    }
    for (const x of can) if (pick.length < 23 && !pick.includes(x)) pick.push(x);
    const score = pick.reduce((n, x) => n + x.r, 0) - (23 - pick.length) * 3;
    if (!best || score > best.score) best = { score, pick, colors };
  }
  const { pick, colors } = best!;
  const duals = lands.filter(x => { const c = landColors(x.d); return c.length >= 2 && [...colors].every(k => c.includes(k)); }).sort((a, b) => b.r - a.r).slice(0, 5);
  const need: Record<string, number> = {};
  for (const x of pick) for (const c of costs(x.d)) for (const p of parseCost(c || '').pips) { const fits = [...p.colors].filter(k => colors.includes(k)); for (const k of fits) need[k] = (need[k] ?? 0) + 1 / fits.length; }
  const basics = Math.max(0, 40 - pick.length - duals.length), a = need[colors[0]] ?? 0, b = need[colors[1]] ?? 0;
  const first = a + b ? Math.max(b ? 4 : 0, Math.min(basics - (a && b ? 4 : 0), Math.round((basics * a) / (a + b)))) : basics >> 1;
  const main = [...pick, ...duals];
  const used = new Map<string, number>(); for (const x of main) used.set(x.n, (used.get(x.n) ?? 0) + 1);
  const rest = names.filter(n => { const k = used.get(n) ?? 0; if (k) used.set(n, k - 1); return !k; });
  return { name, colors, cards: [...main.map(x => `card:${x.n}`), ...Array.from({ length: basics }, (_, i) => `card:${BASIC[i < first ? colors[0] : colors[1]]}`)], sideboard: rest.map(n => `card:${n}`) };
}

/** Two decks from two random pools. A big noise makes more different cards get played. */
export function randomDecks(rnd: () => number, ratings: Ratings = {}, noise = 1, size = 70): [Deck, Deck] {
  const all = pool().map(c => c.name);
  for (let i = all.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [all[i], all[j]] = [all[j], all[i]]; }
  const wobble = () => (rnd() + rnd() - 1) * noise;
  return [0, 1].map(i => { const d = build(all.slice(i * size, (i + 1) * size), ratings, `Bot ${i + 1}`, wobble); return { ...d, sideboard: [] }; }) as any;
}
