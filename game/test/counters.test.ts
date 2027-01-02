import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../engine/game.ts';
import { load } from '../cards/load.ts';
import { run } from '../engine/effects.ts';
load();

const plains = { name: 'test', cards: Array.from({ length: 40 }, () => 'card:Plains') };
/** Runs a step to its end, answering questions in order. */
function finish<T>(gen: Generator<any, T, any>, answers: any[] = []): T {
  let r = gen.next();
  while (!r.done) { assert.ok(answers.length, `unexpected question: ${JSON.stringify(r.value)}`); r = gen.next(answers.shift()); }
  return r.value;
}
const table = () => Game.start([plains, plains], 1);
const experiment = (g: Game) => (finish(g.createTokens(0, 'token:The Experiment', 1) as any) as number[])[0];
const upkeep = (g: Game, id: number) => {
  const ab = g.chars(id).abilities.find(a => a.on === 'step:upkeep')!;
  finish(run(g, ab.do!, { src: id, ctrl: 0 } as any) as any);
};

test('each double counter doubles everything, one after another', () => {
  const g = table(), id = experiment(g);
  finish(g.addCounters(id, 'double', 1) as any); finish(g.addCounters(id, '+1/+1', 3) as any);
  upkeep(g, id);
  assert.deepEqual({ ...g.s.objs[id].counters }, { double: 2, '+1/+1': 6 });
  upkeep(g, id);
  assert.deepEqual({ ...g.s.objs[id].counters }, { double: 8, '+1/+1': 24 });
});

test('endless doubling stops at a limit and stays fast', () => {
  const g = table(), id = experiment(g);
  for (const k of ['double', 'graft', 'draw-power', '+1/+1', 'prowess']) finish(g.addCounters(id, k, 1) as any);
  const t0 = Date.now();
  for (let i = 0; i < 10; i++) upkeep(g, id);
  assert.equal(g.s.objs[id].counters['+1/+1'], 1e9);
  assert.equal(g.chars(id).power, 1e9 + 1);
  assert.ok(g.chars(id).abilities.length < 300); // prowess counters stay separate triggers, up to 250
  assert.ok(Date.now() - t0 < 1000);
});

test('a player stops at 250 tokens', () => {
  const g = table();
  finish(g.createTokens(0, 'token:Treasure', 1e6) as any);
  assert.equal(g.s.battlefield.length, 250);
});
