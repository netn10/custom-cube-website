import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../engine/game.ts';
import { defs } from '../engine/lib.ts';
import { run } from '../engine/effects.ts';
import * as cast from '../engine/cast.ts';
import { load } from '../cards/load.ts';
load();

const deck = { name: 'test', cards: Array.from({ length: 40 }, () => 'card:Plains') };
type Answer = (q: any) => any;
const first: Answer = q => (q.type === 'choose' ? q.options.slice(0, Math.max(q.min, 1)) : q.type === 'yesno' ? true : q.type === 'number' ? q.max : 0);
function finish(gen: Generator<any, any, any>, answer: Answer = first) { let r = gen.next(); while (!r.done) r = gen.next(answer(r.value)); return r.value; }
const table = () => { const g = Game.start([deck, deck], 1); for (const p of [0, 1]) for (const id of [...g.s.zones.hand[p]]) finish(g.move(id, 'library') as any); return g; };
const put = (g: Game, name: string, p = 0): number => finish(g.move(g.add(`card:${name}`, p, 'outside'), 'battlefield', { ctrl: p }) as any);
const ability = (name: string, pick: (a: any) => boolean = a => a.k === 'spell') => defs.get(`card:${name}`)!.abilities.find(pick)!;
const go = (g: Game, name: string, ctx: any = {}, answer?: Answer, pick?: (a: any) => boolean) => finish(run(g, ability(name, pick).do!, { src: ctx.src ?? g.add(`card:${name}`, 0, 'outside'), ctrl: 0, vars: {}, ...ctx }) as any, answer);
const names = (g: Game, ids: number[]) => ids.map(id => g.chars(id).name).sort();
/** Put a spell on the stack without paying for it. */
const onStack = (g: Game, name: string, p: number) => { finish(cast.castFree(g, p, g.add(`card:${name}`, p, 'hand')) as any); return g.s.stack.at(-1)!.obj!; };

test('the caster chooses what an opponent discards', () => {
  const g = table();
  for (const n of ['Plains', 'Biorhythm', 'Esper Sentinel', 'Ponder']) g.add(`card:${n}`, 1, 'hand');
  const asked: any[] = [];
  go(g, 'Inquisition of Kozilek', { targets: [[{ p: 1 }]] }, q => { asked.push([q.player, names(g, q.options)]); return [q.options.find((id: number) => g.chars(id).name === 'Ponder')]; });
  assert.deepEqual(asked, [[0, ['Esper Sentinel', 'Ponder']]]); // no land, nothing that costs more than 3
  assert.deepEqual(names(g, g.s.zones.graveyard[1]), ['Ponder']);
});

test('Memory Lapse puts the spell on top of the library, Remand into the hand', () => {
  const g = table();
  go(g, 'Memory Lapse', { targets: [[{ o: onStack(g, 'Biorhythm', 1) }]] });
  assert.equal(g.chars(g.s.zones.library[1][0]).name, 'Biorhythm');
  go(g, 'Remand', { targets: [[{ o: onStack(g, 'Biorhythm', 1) }]] });
  assert.deepEqual(names(g, g.s.zones.hand[1]), ['Biorhythm']);
  assert.equal(g.s.zones.hand[0].length, 1);
  assert.equal(g.s.stack.length, 0);
});

test('Saw in Half leaves two halves, rounded up', () => {
  const g = table(), id = put(g, 'Citadel Preacher', 1);
  go(g, 'Saw in Half', { targets: [[{ o: id }]] });
  assert.deepEqual(g.s.battlefield.map(x => { const c = g.chars(x); return [c.name, g.s.objs[x].ctrl, c.power, c.toughness]; }), [['Citadel Preacher', 1, 1, 2], ['Citadel Preacher', 1, 1, 2]]);
});

test('Ponder puts the cards back in the chosen order', () => {
  const g = table(), lib = g.s.zones.library[0];
  for (const n of ['Biorhythm', 'Remand', 'Chaos Warp']) { const id = g.add(`card:${n}`, 0, 'library'); lib.splice(lib.indexOf(id), 1); lib.unshift(id); }
  const want = ['Remand', 'Biorhythm'];
  go(g, 'Ponder', {}, q => (q.type === 'yesno' ? false : [q.options.find((id: number) => g.chars(id).name === want[0]) ?? q.options[0]].map(x => { want.shift(); return x; })));
  assert.deepEqual(names(g, g.s.zones.hand[0]), ['Remand']);
  assert.deepEqual(lib.slice(0, 2).map(id => g.chars(id).name), ['Biorhythm', 'Chaos Warp']);
});

test('Prettify turns a permanent into a plain 1/1 Druid that makes mana', () => {
  const g = table(), host = put(g, 'Citadel Preacher', 1), aura = g.add('card:Prettify', 0, 'outside');
  finish(g.move(aura, 'battlefield', { ctrl: 0, on: host }) as any);
  const c = g.chars(host);
  assert.deepEqual([c.types, c.subs, c.colors, c.power, c.toughness, c.abilities.length], [['Creature'], ['Druid'], '', 1, 1, 1]);
});

test('Jasconian Isle stays tapped, and Spectacular Pileup beats indestructible', () => {
  const g = table(), isle = put(g, 'Jasconian Isle');
  assert.equal(g.rulesFor('staysTapped', isle).length, 1);
  const land = put(g, 'Plains'), tough = put(g, 'Citadel Preacher', 1);
  g.effect({ src: tough, ctrl: 1, until: 'game', objs: [tough], mod: { kw: { indestructible: 1 } } } as any);
  go(g, 'Spectacular Pileup');
  assert.deepEqual(g.s.battlefield, [land]); // the Isle is a creature itself
});

test('March of the Machine shrinks nonartifact creatures by your artifact count', () => {
  const g = table(), foe = put(g, 'Citadel Preacher', 1);
  go(g, 'March of the Machine', { x: 2 });
  assert.deepEqual([g.chars(foe).power, g.chars(foe).toughness], [0, 1]);
  assert.equal(g.s.battlefield.length, 3);
});

test('a prime total is destroyed, any other survives', () => {
  const g = table(), a = put(g, 'Citadel Preacher', 1), c = g.chars(a), n = c.power + c.toughness + c.mv;
  go(g, 'Run by the Numbers', { targets: [[{ o: a }]] });
  assert.equal(g.s.objs[a].zone === 'battlefield', ![2, 3, 5, 7, 11, 13].includes(n));
});
