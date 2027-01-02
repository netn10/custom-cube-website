// A draft of the cube with seven bots: three packs of fifteen, pick one and pass the rest.
import { defs } from '../engine/lib.ts';
import { build, castableIn, landColors, pool, type Ratings } from '../bot/decks.ts';
import { rng } from '../bot/random.ts';

export const SEATS = 8, PACKS = 3, PACK = 15;
/** How much a bot wants a card: how good it is, and whether it fits the colours taken so far. */
export function appeal(name: string, taken: string[], ratings: Ratings): number {
  const d = defs.get(`card:${name}`)!, n = taken.length, r = ratings[name] ?? 0;
  if (d.types.includes('Land')) { const c = landColors(d); const fit = taken.filter(t => { const x = defs.get(`card:${t}`)!.colors; return x && [...x].every(k => c.includes(k)); }).length; return c.length >= 2 ? r + 0.02 * fit - 0.3 : r - 0.6; }
  const pair = bestPair(taken, ratings);
  const fits = !pair || castableIn(d, pair);
  return r + (d.types.includes('Creature') ? 0.15 : 0) + (fits ? 0 : -Math.min(2.5, 0.08 * n)) - (d.colors.length > 2 ? 0.6 : d.colors.length === 2 ? 0.2 : 0);
}
function bestPair(taken: string[], ratings: Ratings): string | null {
  if (taken.length < 3) return null;
  let best = '', top = -Infinity;
  for (const pair of ['WU', 'WB', 'WR', 'WG', 'UB', 'UR', 'UG', 'BR', 'BG', 'RG']) { let s = 0; for (const t of taken) { const d = defs.get(`card:${t}`)!; if (!d.types.includes('Land') && castableIn(d, pair)) s += 0.5 + (ratings[t] ?? 0); } if (s > top) { top = s; best = pair; } }
  return best;
}

export class Draft {
  packs: string[][] = []; taken: string[][] = Array.from({ length: SEATS }, () => []); round = 0; rest: string[]; private ratings: Ratings; private rnd: () => number;
  constructor(seed: number, ratings: Ratings) {
    this.ratings = ratings; this.rnd = rng(seed);
    this.rest = pool().map(c => c.name);
    for (let i = this.rest.length - 1; i > 0; i--) { const j = Math.floor(this.rnd() * (i + 1)); [this.rest[i], this.rest[j]] = [this.rest[j], this.rest[i]]; }
    this.open();
  }
  private open() { this.packs = Array.from({ length: SEATS }, () => this.rest.splice(0, PACK)); }
  get done() { return this.round >= PACKS; }
  /** The pack you will see after this pick, so that its pictures can be made ready. */
  get coming() { return this.packs[this.round % 2 === 0 ? SEATS - 1 : 1] ?? []; }
  get pack() { return this.packs[0] ?? []; }
  /** The person (seat 0) takes a card; the bots take theirs and every pack moves on. */
  pick(name: string): boolean {
    if (this.done || !this.pack.includes(name)) return false;
    this.packs.forEach((pack, i) => {
      const choice = i === 0 ? name : pack.map(c => [c, appeal(c, this.taken[i], this.ratings) + (this.rnd() - 0.5) * 0.3] as const).reduce((a, b) => (b[1] > a[1] ? b : a))[0];
      pack.splice(pack.indexOf(choice), 1); this.taken[i].push(choice);
    });
    const left = this.round % 2 === 0;
    this.packs = this.packs.map((_, i) => this.packs[(i + (left ? SEATS - 1 : 1)) % SEATS]);
    if (!this.packs[0].length) { this.round++; if (!this.done) this.open(); }
    return true;
  }
  /** The decks the seven bots made. */
  botDecks() { return this.taken.slice(1).map((t, i) => build(t, this.ratings, `Bot ${i + 1}`)); }
  suggestion() { return build(this.taken[0], this.ratings, 'Draft deck'); }
}
