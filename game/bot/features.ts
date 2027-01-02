// Turns a position into numbers, seen from one player's side and using only what that player may know.
import { defs } from '../engine/lib.ts';
import type { Game } from '../engine/game.ts';
import { worth } from './policy.ts';

export const SIDE = 26, GLOBAL = 16, DENSE = 2 * SIDE + GLOBAL, BAGS = 5;
/** Card groups: my board, their board, my hand, my graveyard, their graveyard. The number says which table they share. */
export const TABLE = [0, 0, 1, 2, 2];

let index: Map<string, number> | undefined;
export function cardIndex(): Map<string, number> { return index ??= new Map([...defs.keys()].filter(k => !k.startsWith('made:')).sort().map((k, i) => [k, i])); }

/** `prior` is the hand-written guess, before squashing; the network learns what to add to it. */
export interface Encoded { dense: Float32Array; bags: number[][]; prior: number }

const BEFORE_COMBAT = new Set(['untap', 'upkeep', 'draw', 'main1', 'combat']);

function side(g: Game, p: number, out: Float32Array, at: number, bag: number[]) {
  const s = g.s, me = s.players[p], f = (v: number) => { out[at++] = v; };
  let lands = 0, open = 0, n = 0, power = 0, tough = 0, ready = 0, fly = 0, big = 0, link = 0, touch = 0, tokens = 0, walls = 0, art = 0, ench = 0, loyal = 0, mv = 0, value = 0;
  const ix = cardIndex();
  for (const id of s.battlefield) {
    const o = s.objs[id];
    if (o.ctrl !== p) continue;
    const ch = g.chars(id), i = ix.get(o.defs[0]);
    if (i !== undefined) bag.push(i);
    if (ch.types.includes('Land')) { lands++; if (!o.tapped) open++; }
    if (ch.types.includes('Creature')) {
      const pw = Math.max(0, Math.min(40, ch.power)) * (ch.kw['double strike'] ? 2 : 1);
      n++; power += pw; tough += Math.max(0, Math.min(40, ch.toughness)); big = Math.max(big, pw);
      if (!ch.kw.defender) ready += pw;
      if (ch.kw.flying || ch.kw['cant be blocked']) fly += pw;
      if (ch.kw.lifelink) link += pw;
      if (ch.kw.deathtouch) touch++;
      if (!o.tapped) walls++;
    } else if (ch.types.includes('Artifact')) art++; else if (ch.types.includes('Enchantment')) ench++;
    if (o.token) tokens++;
    loyal += o.counters.loyalty ?? 0;
    if (!ch.types.includes('Land')) { mv += ch.mv; value += worth(g, id); }
  }
  const life = Math.max(0, Math.min(60, me.life));
  f(life / 20); f(Math.log2(life + 1) / 5); f(life <= 5 ? 1 - life / 6 : 0); f(me.poison / 10); f((me.counters.debt ?? 0) / 10);
  f(s.zones.hand[p].length / 7); f(Math.min(10, s.zones.library[p].length) / 10); f(Math.min(30, s.zones.graveyard[p].length) / 20);
  f(lands / 8); f(Math.min(lands, 4) / 4); f(open / 8); f(n / 6); f(power / 15); f(tough / 15); f(ready / 12); f(fly / 8); f(big / 8); f(link / 8); f(touch / 4); f(tokens / 8); f(walls / 6);
  f(art / 5); f(ench / 5); f(loyal / 10); f(mv / 20); f(value / 25);
  return { ready, life, fly, walls };
}

export function encode(g: Game, p: number): Encoded {
  const s = g.s, q = 1 - p, dense = new Float32Array(DENSE), bags: number[][] = [[], [], [], [], []], ix = cardIndex();
  const a = side(g, p, dense, 0, bags[0]), b = side(g, q, dense, SIDE, bags[1]);
  let at = 2 * SIDE; const f = (v: number) => { dense[at++] = v; };
  const mine = s.active === p, early = BEFORE_COMBAT.has(s.step), lands = dense[8] * 8;
  f(mine ? 1 : 0); f(mine && early ? 1 : 0); f(!mine && early ? 1 : 0); f(Math.min(s.turn, 30) / 15);
  f(Math.max(-1, Math.min(1, (b.life - a.ready) / 20))); f(Math.max(-1, Math.min(1, (a.life - b.ready) / 20)));
  f(a.ready >= b.life && !b.walls ? 1 : 0); f(b.ready >= a.life && !a.walls ? 1 : 0); f(a.fly >= b.life ? 1 : 0); f(b.fly >= a.life ? 1 : 0);
  let cheap = 0, land = 0, cost = 0, creatures = 0;
  for (const id of s.zones.hand[p]) {
    const ch = g.chars(id), i = ix.get(s.objs[id].defs[0]);
    if (i !== undefined) bags[2].push(i);
    if (ch.types.includes('Land')) land++; else { cost += ch.mv; if (ch.mv <= lands) cheap++; if (ch.types.includes('Creature')) creatures++; }
  }
  f(cheap / 5); f(land / 4); f(cost / 20); f(creatures / 4); f(s.monarch === p ? 1 : s.monarch === q ? -1 : 0); f(land && lands < 4 ? 1 : 0);
  [p, q].forEach((x, k) => { for (const id of s.zones.graveyard[x]) { const i = ix.get(s.objs[id].orig); if (i !== undefined) bags[3 + k].push(i); } });
  return { dense, bags, prior: prior(dense) };
}

/** A hand-written guess at who is winning. Training starts from this. */
function prior(d: Float32Array): number {
  const side = (k: number) => {
    const v = (i: number) => d[k * SIDE + i];
    return 1.6 * v(1) * 5 - 3 * v(2) + v(5) * 7 * 1.1 + Math.min(v(8) * 8, 7) * 0.9 + v(25) * 25 * 0.75 - v(3) * 6 - v(4) * 3 - (v(6) < 0.3 ? 3 : 0);
  };
  const x = side(0) - side(1) - d[2 * SIDE + 11] * 4 * 0.8 + d[2 * SIDE + 6] * 4 - d[2 * SIDE + 7] * 4 + (d[2 * SIDE] ? 0.4 : -0.4);
  return x * 0.16;
}
export const handValue = (g: Game, p: number): number => 1 / (1 + Math.exp(-encode(g, p).prior));
