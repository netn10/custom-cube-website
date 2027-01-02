import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../engine/game.ts';
import { defs } from '../engine/lib.ts';
import { run } from '../engine/effects.ts';
import { instructions } from '../engine/compile.ts';
import * as cast from '../engine/cast.ts';
import { load } from '../cards/load.ts';
import { DUNGEONS, SPECIAL_ROOMS } from '../cards/functions.ts';
import { check, deckTest, STOCK, type AskKind } from '../cards/ask.ts';
load();

const deck = { name: 'test', cards: Array.from({ length: 40 }, () => 'card:Plains') };
type Answer = (q: any) => any;
const first: Answer = q => (q.type === 'choose' ? q.options.slice(0, Math.max(q.min, 1)) : q.type === 'yesno' ? true : q.type === 'number' ? q.max : q.type === 'priority' ? { type: 'pass' } : q.type === 'attack' || q.type === 'block' ? [] : q.type === 'targets' ? q.options[0].slice?.(0, 1) ?? [q.options[0]] : q.type === 'text' ? null : 0);
function finish(gen: Generator<any, any, any>, answer: Answer = first) { let r = gen.next(); while (!r.done) r = gen.next(answer(r.value)); return r.value; }
const table = () => { const g = Game.start([deck, deck], 1); while (g.s.step !== 'main1') finish(g.tick()); g.s.active = 0; g.s.priority = 0; for (const p of [0, 1]) for (const id of [...g.s.zones.hand[p]]) finish(g.move(id, 'library') as any); return g; };
const put = (g: Game, name: string, p = 0, kind = 'card'): number => finish(g.move(g.add(`${kind}:${name}`, p, 'outside'), 'battlefield', { ctrl: p }) as any);
/** Play on until nothing is waiting to happen. */
const settle = (g: Game, answer: Answer = first) => { let n = 0; do finish(g.tick(), answer); while ((g.s.stack.length || g.s.triggers.length) && ++n < 60); };
const castFree = (g: Game, name: string, p: number, answer: Answer = first) => { finish(cast.castFree(g, p, g.add(`card:${name}`, p, 'hand')) as any, answer); settle(g, answer); };
const names = (g: Game, ids: number[]) => ids.map(id => g.chars(id).name).sort();
const count = (g: Game, name: string, p?: number) => g.s.battlefield.filter(id => g.chars(id).name === name && (p === undefined || g.s.objs[id].ctrl === p)).length;
const pt = (g: Game, id: number) => [g.chars(id).power, g.chars(id).toughness];

test('every dungeon room can be read', () => {
  for (const d of Object.values(DUNGEONS)) for (const r of d.rooms) if (!SPECIAL_ROOMS[r.text]) assert.ok(instructions(r.text, r.name).do.length, `${d.name}: ${r.name}`);
});

test('every stock answer for the AI cards works', () => {
  for (const [kind, list] of Object.entries(STOCK)) for (const a of list) assert.equal(check(kind as AskKind, a, { n: a.options?.length }), null, `${kind} ${JSON.stringify(a)}`);
});

test('bad model answers are refused with a reason', () => {
  assert.match(check('effect', { text: 'Win the lottery tomorrow.' })!, /\S/);
  assert.match(check('charm', { options: ['Draw a card.'] }, { n: 3 })!, /exactly 3/);
  assert.match(check('ability', { text: 'Destroy target creature.' })!, /not an ability|\S/);
  assert.match(check('card', { name: 'X', type: 'Creature — Cat', text: 'Flying' })!, /power and toughness/);
  assert.equal(deckTest('Each nonland card in your starting deck costs nothing'), null);
});

test('a charm written by the model can be cast, and its chosen mode happens', () => {
  const g = table();
  castFree(g, 'Impossible Charm', 0, q => (q.type === 'text' ? { options: ['You gain 9 life.', 'Draw two cards.', 'Each opponent loses 4 life.'] } : q.type === 'choose' || q.type === 'option' ? (q.type === 'option' ? 2 : [q.options[2]]) : first(q)));
  assert.deepEqual([g.s.players[0].life, g.s.players[1].life], [20, 16]);
});

test('The Custom Cube swaps the first spell for one the model wrote', () => {
  const g = table(); put(g, 'The Custom Cube');
  castFree(g, 'Ponder', 0, q => (q.type === 'text' ? { name: 'Test Bear', type: 'Creature — Bear', text: 'Trample', power: 5, toughness: 4 } : first(q)));
  const bear = g.s.battlefield.find(id => g.chars(id).name === 'Test Bear')!;
  assert.deepEqual([...pt(g, bear), g.kw(bear, 'trample')], [5, 4, 1]);
  assert.deepEqual(names(g, g.s.zones.graveyard[0]), ['Ponder']);
});

test('split second stops every other spell', () => {
  const g = table();
  g.add('card:Mutagenic Growth', 1, 'hand'); put(g, 'Citadel Preacher', 1);
  const can = () => cast.legalActions(g, 1).some(a => a.type === 'cast');
  assert.equal(can(), true);
  finish(cast.castFree(g, 0, g.add('card:Storm Tamer', 0, 'hand')) as any); g.touch();
  assert.equal(can(), false);
});

test('formation lets a creature take the first damage aimed at you', () => {
  const g = table(), champion = put(g, 'Palisade Champion');
  finish(g.damage([{ src: put(g, 'Citadel Preacher', 1), to: { p: 0 }, n: 3 }]) as any);
  assert.deepEqual([g.s.players[0].life, g.s.objs[champion].damage], [20, 3]);
});

test("Zirda's Joy gives cards in hand cycling", () => {
  const g = table(); put(g, "Zirda's Joy");
  const id = g.add('card:Biorhythm', 0, 'hand');
  assert.equal(g.chars(id).abilities.filter(a => a.k === 'act' && a.zone === 'hand').length, 1);
  assert.equal(g.chars(g.add('card:Biorhythm', 1, 'hand')).abilities.filter(a => a.k === 'act' && a.zone === 'hand').length, 0);
});

test('Mwonvuli Awakened makes one Dryad for each damage', () => {
  const g = table(), m = put(g, 'Mwonvuli Awakened');
  finish(g.damage([{ src: m, to: { p: 1 }, n: 2 }], true) as any); settle(g);
  assert.equal(count(g, 'Forest Dryad', 0), 2);
});

test('Yolov finds his technique', () => {
  const g = table(); g.add('card:Yolov’s Refined Technique', 0, 'library');
  castFree(g, 'Yolov, Biomancy Visionary', 0, q => (q.type === 'targets' ? [{ p: 0 }] : first(q)));
  assert.deepEqual(names(g, g.s.zones.hand[0]), ['Yolov’s Refined Technique']);
});

test('Rakdos turns damage into Spikes', () => {
  const g = table(); put(g, 'Rakdos, Sadism Incarnate');
  finish(g.damage([{ src: put(g, 'Citadel Preacher'), to: { p: 1 }, n: 3 }]) as any); settle(g);
  assert.equal(g.s.players[1].life, 20);
  assert.equal(count(g, 'Spike'), 3);
});

test("Titania's Song lasts until end of turn after it leaves", () => {
  const g = table(), ring = put(g, 'Pizza Oven'), song = put(g, "Titania's Song");
  assert.deepEqual([...pt(g, ring), g.chars(ring).abilities.length], [2, 2, 0]);
  finish(g.move(song, 'graveyard') as any); settle(g);
  assert.deepEqual(pt(g, ring), [2, 2]);
});

test('Lutri, Moxithopter and mana: a tapped Vehicle that is no creature gets a stun counter', () => {
  const g = table(), m = put(g, 'Moxithopter');
  const i = g.chars(m).abilities.findIndex(a => a.mana);
  finish(cast.perform(g, 0, { type: 'activate', id: m, ab: i }) as any);
  assert.equal(g.s.objs[m].counters.stun, 1);
  assert.equal(g.s.players[0].pool.length, 1);
});

test('Cut What Binds returns the permanent when it was not kicked', () => {
  const g = table(); put(g, 'Pizza Oven', 1);
  castFree(g, 'Cut What Binds', 0);
  assert.equal(count(g, 'Pizza Oven', 1), 1);
  assert.equal(g.s.exile.length, 0);
});

test('Hermit Druid stops at the first basic land', () => {
  const g = table(), druid = put(g, 'Hermit Druid'), lib = g.s.zones.library[0];
  for (const n of ['Ponder', 'Biorhythm']) { const id = g.add(`card:${n}`, 0, 'library'); lib.splice(lib.indexOf(id), 1); lib.unshift(id); }
  finish(run(g, g.chars(druid).abilities.find(a => a.k === 'act')!.do!, { src: druid, ctrl: 0, vars: {} }) as any);
  assert.deepEqual([names(g, g.s.zones.hand[0]), names(g, g.s.zones.graveyard[0])], [['Plains'], ['Biorhythm', 'Ponder']]);
});

test('an unpaid pact loses the game', () => {
  const g = table();
  castFree(g, 'Pact of Abundance', 0);
  let n = 0; while (!g.over && ++n < 200) finish(g.tick(), q => (q.type === 'yesno' ? false : first(q)));
  assert.equal(g.s.winner, 1);
});

test('Nadu reveals at most twice a turn for each creature', () => {
  const g = table(), nadu = put(g, 'Nadu, Winged Wisdom');
  for (let i = 0; i < 3; i++) castFree(g, 'Mutagenic Growth', 0, q => (q.type === 'targets' ? [{ o: nadu }] : first(q)));
  assert.equal(count(g, 'Plains', 0), 2);
  assert.deepEqual(pt(g, nadu), [9, 10]);
});
