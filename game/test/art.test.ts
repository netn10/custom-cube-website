import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from '../cards/load.ts';
import { Game } from '../engine/game.ts';
import { randomDecks } from '../bot/decks.ts';
import { rng } from '../bot/random.ts';
import { card } from '../server/view.ts';
load();

test('every basic land has a picture of its own and keeps it when it moves', () => {
  const g = Game.start(randomDecks(rng(5), {}, 1), 5); g.s.players[0].game.art = 123;
  const ids = g.s.zones.library[0].filter(id => g.def(g.s.objs[id].orig).supers.includes('Basic')), before = ids.map(id => card(g, id, 0).img);
  for (const id of ids) g.s.objs[id].seen = 3;
  const pics = ids.map(id => card(g, id, 0).img); assert.ok(ids.length > 5); assert.ok(pics.every(Boolean)); assert.ok(new Set(pics).size > ids.length / 2); assert.ok(before.every(b => !b)); // hidden in the library
  const id = ids[0], t = g.move(id, 'battlefield'); let r = t.next(); while (!r.done) r = t.next(0 as never);
  const now = g.s.battlefield.find(x => g.def(g.s.objs[x].orig).supers.includes('Basic'))!; assert.equal(card(g, now, 0).img, pics[0]);
});

test('plain tokens have pictures, also ones only the model would name', () => {
  const g = Game.start(randomDecks(rng(6), {}, 1), 6), pic = (name: string, colors: string[], power: string, toughness: string, type = `Creature — ${name}`) => card(g, g.add(g.invent({ name, type, colors, power, toughness }), 0, 'battlefield', {}), 0).img;
  const faerie = pic('Faerie', ['U', 'B'], '1', '1'), soldier = pic('Soldier', ['W'], '1', '1'), dragon = pic('Dragon', ['R'], '5', '5'), odd = pic('Gribbly', ['G'], '7', '3', 'Creature — Ooze');
  for (const x of [faerie, soldier, dragon, odd]) assert.ok(x); assert.equal(new Set([faerie, soldier, dragon, odd]).size, 4);
});
