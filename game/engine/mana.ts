// Mana costs, and working out which lands to tap to pay them.

export const COLORS = ['W', 'U', 'B', 'R', 'G'] as const;

/** One mana in a player's pool. */
export interface Unit {
  c: string;        // W U B R G or C
  src?: number;     // permanent that made it
  only?: any;       // what it may be spent on
  tag?: string;     // 'combat': lasts until end of combat
  keep?: boolean;   // doesn't empty as steps end
  then?: any;       // what happens when it is spent
}

/** One symbol to pay. `colors` lists what can pay it; '*' means anything. */
export interface Pip {
  colors: string;
  generic?: number; // {2/W}: this much generic instead
  life?: number;    // {W/P}: this much life instead
}

export interface Cost {
  pips: Pip[];
  generic: number;
  x: number;        // how many {X} symbols
  y: number;
  off?: number;     // reductions left over once the generic part is gone; they still apply to X
}

/** A permanent that could be tapped for mana. Each option is the mana it makes. */
export interface Source {
  id: number;
  key: string;
  options: string[][];
  penalty: number;  // higher = use later (costs life, sacrifices itself...)
  colored?: boolean; // can't pay for generic mana
}

export interface Payment {
  floating: number[];                                // indexes into the pool
  taps: { id: number; key: string; option: string[] }[];
  life: number;
}

/** The same few costs are read over and over, so remember them. */
const memo = <T>(read: (text: string) => T) => { const known = new Map<string, T>(); return (text: string): T => { let v = known.get(text); if (v === undefined) { v = read(text); if (known.size < 5000) known.set(text, v); } return v; }; };
const symbolsOf = memo((text: string): readonly string[] => [...text.matchAll(/\{([^}]*)\}/g)].map(m => m[1]));
const readCost = memo(read);
/** A fresh copy each time: callers add to it and take away from it. */
export function parseCost(text: string): Cost { const c = readCost(text); return { ...c, pips: c.pips.map(p => ({ ...p })) }; }

function read(text: string): Cost {
  const cost: Cost = { pips: [], generic: 0, x: 0, y: 0 };
  for (const s of symbolsOf(text)) {
    if (/^\d+$/.test(s)) cost.generic += Number(s);
    else if (s === '½') cost.generic += 0.5;
    else if (s === 'X') cost.x++;
    else if (s === 'Y') cost.y++;
    else if (/^[WUBRGC]$/.test(s)) cost.pips.push({ colors: s });
    else if (/^[WUBRGC]\/[WUBRGC]$/.test(s)) cost.pips.push({ colors: s[0] + s[2] });
    else if (/^\d\/[WUBRG]$/.test(s)) cost.pips.push({ colors: s[2], generic: Number(s[0]) });
    else if (/^[WUBRG]\/P$/.test(s)) cost.pips.push({ colors: s[0], life: 2 });
    else throw new Error(`Unknown mana symbol {${s}}`);
  }
  return cost;
}

export function manaValue(text: string, x = 0, y = 0): number {
  let total = 0;
  for (const s of symbolsOf(text)) {
    if (/^\d+$/.test(s)) total += Number(s);
    else if (s === '½') total += 0.5;
    else if (s === 'X') total += x;
    else if (s === 'Y') total += y;
    else if (/^\d\//.test(s)) total += Number(s[0]);
    else total += 1;
  }
  return total;
}

export function costColors(text: string): string[] {
  const all = symbolsOf(text).join('');
  return COLORS.filter(c => all.includes(c));
}

const SEARCH_LIMIT = 20000;

/** What convoke, improvise and delve make: it only pays for generic mana. */
export const GENERIC_ONLY = '~';

/**
 * Find a way to pay. Floating mana is used first, then sources in order of
 * penalty, then the least flexible ones, so a dual land is kept over a basic.
 * `lifePips` is how many {W/P}-style symbols the player chose to pay with life.
 */
export function solvePayment(
  cost: Cost, pool: Unit[], sources: Source[],
  opts: { anyColor?: boolean | 'colorless'; lifePips?: number; x?: number; y?: number } = {},
): Payment | null {
  let life = 0;
  let toLife = opts.lifePips ?? 0;
  const colored: Pip[] = [];
  for (const pip of cost.pips) {
    if (pip.life && toLife > 0) { life += pip.life; toLife--; } else colored.push(pip);
  }
  const generic = Math.max(0, Math.ceil(cost.generic) + cost.x * (opts.x ?? 0) + cost.y * (opts.y ?? 0) - (cost.off ?? 0));

  const flexibility = (s: Source) => new Set(s.options.flat()).size;
  const order = [...sources].sort((a, b) =>
    a.penalty - b.penalty || flexibility(a) - flexibility(b) || a.id - b.id);
  const canPay = (pip: Pip, c: string) =>
    pip.colors === '*' || pip.colors.includes(c) || (!!opts.anyColor && pip.colors !== 'C' && c !== GENERIC_ONLY && (opts.anyColor !== 'colorless' || c === 'C'));

  // Hardest symbols first: fewest sources able to pay them.
  const supply = (pip: Pip) =>
    pool.filter(u => canPay(pip, u.c)).length +
    order.filter(s => s.options.some(o => o.some(c => canPay(pip, c)))).length;
  colored.sort((a, b) => Number(!!a.generic) - Number(!!b.generic) || supply(a) - supply(b));

  const available = pool.length + order.reduce((n, s) => n + Math.max(0, ...s.options.map(o => o.length)), 0);
  if (available < colored.length + generic) return null;

  const mana: { c: string; from: number; used: boolean; colored?: boolean }[] = pool.map((u, i) => ({ c: u.c, from: i, used: false, colored: u.only?.colored }));
  const tapped = new Set<Source>();
  const taps: Payment['taps'] = [];
  let steps = 0;

  // Any mana pays for generic, so what is left after the symbols needs no search.
  const payGeneric = (need: number): boolean => {
    const free = mana.filter(m => !m.used && !m.colored), rest = order.filter(s => !tapped.has(s) && !s.colored);
    const best = (s: Source) => s.options.reduce((a, b) => (b.length > a.length ? b : a), s.options[0]);
    if (free.length + rest.reduce((n, s) => n + best(s).length, 0) < need) return false;
    for (const m of free) { if (!need) return true; m.used = true; need--; }
    for (const s of rest) {
      if (!need) break;
      const option = best(s);
      tapped.add(s);
      taps.push({ id: s.id, key: s.key, option });
      for (const c of option) { mana.push({ c, from: -1, used: need > 0 }); if (need > 0) need--; }
    }
    return true;
  };

  const pay = (queue: Pip[], i: number, generic: number): boolean => {
    if (i === queue.length) return payGeneric(generic);
    if (++steps > SEARCH_LIMIT) return false;
    const pip = queue[i];

    const triedColor = new Set<string>();
    for (const m of mana) {
      if (m.used || !canPay(pip, m.c) || triedColor.has(m.c)) continue;
      triedColor.add(m.c);
      m.used = true;
      if (pay(queue, i + 1, generic)) return true;
      m.used = false;
    }

    const triedSource = new Set<string>();
    for (const s of order) {
      if (tapped.has(s)) continue;
      const kind = `${s.penalty}:${s.options.map(o => o.join('')).join('/')}`;
      if (triedSource.has(kind)) continue;
      triedSource.add(kind);
      for (const option of s.options) {
        const at = option.findIndex(c => canPay(pip, c));
        if (at < 0) continue;
        tapped.add(s);
        taps.push({ id: s.id, key: s.key, option });
        const before = mana.length;
        option.forEach((c, j) => mana.push({ c, from: -1, used: j === at, colored: s.colored }));
        if (pay(queue, i + 1, generic)) return true;
        mana.length = before;
        taps.pop();
        tapped.delete(s);
      }
    }

    return pip.generic ? pay(queue, i + 1, generic + pip.generic) : false;
  };

  if (!pay(colored, 0, generic)) return null;
  return { floating: mana.filter(m => m.used && m.from >= 0).map(m => m.from), taps, life };
}
