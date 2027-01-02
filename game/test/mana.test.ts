import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCost, manaValue, solvePayment, type Source } from '../engine/mana.ts';

let next = 1;
const land = (colors: string, penalty = 0): Source =>
  ({ id: next++, key: 'tap', options: [...colors].map(c => [c]), penalty });
const rock = (...mana: string[]): Source => ({ id: next++, key: 'tap', options: [mana], penalty: 0 });
const pay = (cost: string, sources: Source[], opts = {}, pool: any[] = []) =>
  solvePayment(parseCost(cost), pool, sources, opts);

test('mana value counts X, hybrid and phyrexian symbols', () => {
  assert.equal(manaValue('{X}{2}{W/U}{G/P}', 3), 7);
  assert.equal(manaValue('{2/W}{2/U}'), 4);
});
test('a dual land is not wasted on the wrong colour', () => {
  const sources = [land('WU'), land('W')];
  assert.equal(pay('{W}{U}', sources)?.taps.length, 2);
});
test('basics are tapped before flexible lands', () => {
  const dual = land('WU'), basic = land('W');
  assert.deepEqual(pay('{W}', [dual, basic])?.taps.map(t => t.id), [basic.id]);
});
test('extra mana from one source pays for other symbols', () => {
  assert.equal(pay('{2}{R}', [rock('C', 'C'), land('R')])?.taps.length, 2);
});
test('unpayable costs are refused', () => {
  assert.equal(pay('{U}{U}', [land('U'), land('R')]), null);
  assert.equal(pay('{C}', [land('R')], { anyColor: true }), null);
});
test('phyrexian mana can be paid with life', () => {
  const p = pay('{1}{B/P}{B/P}', [land('R')], { lifePips: 2 });
  assert.equal(p?.life, 4);
});
test('two-generic hybrid falls back to generic mana', () => {
  assert.equal(pay('{2/W}{2/U}', [land('W'), land('R'), land('R')])?.taps.length, 3);
});
test('floating mana is spent first', () => {
  const p = pay('{1}{R}', [land('R')], {}, [{ c: 'G' }]);
  assert.deepEqual([p?.floating, p?.taps.length], [[0], 1]);
});
test('a hopeless payment with many lands is refused quickly', () => {
  const start = performance.now();
  assert.equal(pay('{W}{W}{W}{8}', [land('W'), land('W'), ...Array.from({ length: 14 }, () => land('UBRG'))]), null);
  assert.ok(performance.now() - start < 250);
});
