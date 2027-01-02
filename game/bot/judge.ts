// The judge: a weighted sum of what matters in a position. The weights were set by hand, then tuned by self-play.
import { readFileSync } from 'node:fs';
import type { Game } from '../engine/game.ts';
import { cardIndex, encode, SIDE, type Encoded } from './features.ts';

/** name, starting weight, how far one tuning step may look */
export const WEIGHTS: [string, number, number][] = [
  ['life, counting less the more you have', 1.6, 0.5], ['being nearly dead', -3, 1], ['cards in hand', 1.1, 0.35], ['lands', 0.9, 0.3], ['worth of permanents', 0.75, 0.25],
  ['poison', -6, 2], ['debt', -3, 1], ['empty library', -3, 1], ['lands stuck in hand', -0.8, 0.3], ['could win by attacking', 4, 1.5], ['could lose to an attack', -4, 1.5], ['my turn', 0.4, 0.4],
  ['power', 0, 0.15], ['evasive power', 0, 0.2], ['loyalty', 0, 0.2], ['untapped creatures', 0, 0.35], ['untapped lands', 0, 0.15], ['creatures', 0, 0.35], ['cheap spells in hand', 0, 0.3],
  ['how good the cards on the table are', 0, 0.5], ['how good the cards in hand are', 0, 0.5], ['their life after my attack', 0, 1.5], ['my life after their attack', 0, 1.5],
];
export const START = WEIGHTS.map(w => w[1]);

let rated: Float32Array | undefined;
/** How good each card has proved in self-play. */
export function useRatings(r: Record<string, number>) { const ix = cardIndex(); rated = new Float32Array(ix.size); for (const [k, v] of Object.entries(r)) { const i = ix.get(`card:${k}`); if (i !== undefined) rated[i] = v; } }

export function look(e: Encoded, out = new Float64Array(WEIGHTS.length)): Float64Array {
  const d = e.dense, G = 2 * SIDE, side = (i: number, by: number) => (d[i] - d[SIDE + i]) * by, sum = (b: number[]) => { let n = 0; if (rated) for (const i of b) n += rated[i]; return n; };
  out[0] = side(1, 5); out[1] = side(2, 1); out[2] = side(5, 7); out[3] = Math.min(d[8] * 8, 7) - Math.min(d[SIDE + 8] * 8, 7); out[4] = side(25, 25); out[5] = side(3, 1); out[6] = side(4, 1);
  out[7] = (d[6] < 0.3 ? 1 : 0) - (d[SIDE + 6] < 0.3 ? 1 : 0); out[8] = d[G + 11] * 4; out[9] = d[G + 6]; out[10] = d[G + 7]; out[11] = d[G] ? 1 : -1;
  out[12] = side(12, 15); out[13] = side(15, 8); out[14] = side(23, 10); out[15] = side(20, 6); out[16] = side(10, 8); out[17] = side(11, 6); out[18] = d[G + 10] * 5;
  out[19] = sum(e.bags[0]) - sum(e.bags[1]); out[20] = sum(e.bags[2]); out[21] = -d[G + 4]; out[22] = d[G + 5];
  return out;
}
export const judge = (w: ArrayLike<number>) => { const x = new Float64Array(WEIGHTS.length); return (g: Game, p: number): number => { look(encode(g, p), x); let s = 0; for (let i = 0; i < x.length; i++) s += x[i] * w[i]; return 1 / (1 + Math.exp(-0.16 * s)); }; };
export const loadJudge = (file: string) => judge(JSON.parse(readFileSync(file, 'utf8')).w);
