import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../engine/game.ts';
import { defs } from '../engine/lib.ts';
import { run } from '../engine/effects.ts';
import { load } from '../cards/load.ts';
load();

const deck = { name: 'test', cards: Array.from({ length: 40 }, () => 'card:Plains') };
type Answer = (q: any) => any;
function finish(gen: Generator<any, any, any>, answer: Answer = q => assert.fail(`unexpected question: ${q.prompt}`)) { let r = gen.next(); while (!r.done) r = gen.next(answer(r.value)); return r.value; }
const table = () => Game.start([deck, deck], 1);
const put = (g: Game, name: string, p = 0): number => finish(g.move(g.add(`card:${name}`, p, 'outside'), 'battlefield', { ctrl: p }) as any);
/** Resolve a card's spell, or its nth triggered or activated ability. */
const go = (g: Game, name: string, ctx: any = {}, answer?: Answer, pick = (a: any) => a.k === 'spell') =>
  finish(run(g, defs.get(`card:${name}`)!.abilities.find(pick)!.do!, { src: ctx.src ?? g.add(`card:${name}`, 0, 'stack'), ctrl: 0, vars: {}, ...ctx }) as any, answer);
const names = (g: Game, ids: number[]) => ids.map(id => g.chars(id).name).sort();

test('Academy Manufactor turns one Treasure into one of each', () => {
  const g = table(); put(g, 'Academy Manufactor');
  finish(g.createTokens(0, 'token:Treasure', 1) as any);
  assert.deepEqual(names(g, g.s.battlefield), ['Academy Manufactor', 'Clue', 'Food', 'Treasure']);
});

test('Biorhythm sets each life total to that player\'s creature count', () => {
  const g = table(); put(g, 'Citadel Preacher'); put(g, 'Esper Sentinel'); put(g, 'Citadel Preacher', 1);
  go(g, 'Biorhythm');
  assert.deepEqual(g.s.players.map(p => p.life), [2, 1]);
});

test('Chaos Warp shuffles the permanent away and its owner gets a land from the top', () => {
  const g = table(), victim = put(g, 'Citadel Preacher', 1), before = g.s.zones.library[1].length;
  go(g, 'Chaos Warp', { targets: [[{ o: victim }]] });
  assert.equal(g.s.zones.library[1].length, before); // one in, one out
  assert.equal(g.s.battlefield.length, 1);
  assert.equal(g.s.objs[g.s.battlefield[0]].ctrl, 1);
});

test('Hermit Druid keeps the first basic land and mills what was above it', () => {
  const g = table(), druid = put(g, 'Hermit Druid');
  for (const n of ['Chaos Warp', 'Biorhythm']) { const id = g.add(`card:${n}`, 0, 'library'); const lib = g.s.zones.library[0]; lib.splice(lib.indexOf(id), 1); lib.unshift(id); }
  const hand = g.s.zones.hand[0].length;
  go(g, 'Hermit Druid', { src: druid }, undefined, a => a.k === 'act');
  assert.equal(g.s.zones.hand[0].length, hand + 1);
  assert.deepEqual(names(g, g.s.zones.graveyard[0]), ['Biorhythm', 'Chaos Warp']);
});

test('All Must Be Perfected gives each controller an Incubator as big as their creature', () => {
  const g = table(); put(g, 'Citadel Preacher'); put(g, 'Esper Sentinel', 1);
  go(g, 'All Must Be Perfected');
  const made = g.s.battlefield.map(id => [g.s.objs[id].ctrl, g.s.objs[id].counters['+1/+1']]).sort();
  assert.deepEqual(made, [[0, 2], [1, 1]]);
});

test('Ethersworn Canonist stops a second nonartifact spell only', () => {
  const g = table(); put(g, 'Ethersworn Canonist');
  const r = g.rules('cantCast');
  assert.equal(r.length, 1);
  assert.deepEqual(r[0].args.after, { n: 1, f: { not: ['Artifact'] } });
});

test('Force of Will can be cast by exiling a blue card and paying 1 life', () => {
  const how = defs.get('card:Force of Will')!.abilities.find(a => a.kw === 'alternative')!.args.how;
  assert.deepEqual(how.cost, { life: 1, exileHand: { f: { c: 'U' }, n: 1 } });
});
