// Makes a bot from a short name: random, hand (the hand-written judge) or the file of a trained network.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { handValue } from './features.ts';
import { loadJudge, useRatings } from './judge.ts';
import { Net } from './net.ts';
import { Bot, type Player, type Value } from './search.ts';
import { randomAnswer, rng } from './random.ts';

const loaded = new Map<string, Value>(), RATINGS = fileURLToPath(new URL('./trained/ratings.json', import.meta.url));
/** A trained bot's way of judging positions, from its file: tuned weights or a network. */
export function loadValue(file: string): Value {
  let v = loaded.get(file); if (v) return v;
  if (existsSync(RATINGS)) useRatings(JSON.parse(readFileSync(RATINGS, 'utf8')));
  v = 'w' in JSON.parse(readFileSync(file, 'utf8')) ? loadJudge(file) : Net.load(file).value; loaded.set(file, v); return v;
}
export function makePlayer(what: string, seed: number): Player {
  const [name, budget] = what.replace(/[+!]/g, '').split('@'), ahead = what.split('+').length - 1, plays = what.includes('!'); // "hand+!@40": look through the opponent's next turn (++ for two), playing cards on the way, 40 tries
  if (name === 'random') { const r = rng(seed); return { answer: (_l, _g, d) => randomAnswer(d, r) }; }
  if (name !== 'hand' && !existsSync(name)) throw new Error(`no bot called ${name}`);
  const value = name === 'hand' ? handValue : loadValue(name);
  return new Bot({ value, budget: Number(budget ?? 24), seed, ahead, plays, ms: 4000 });
}
