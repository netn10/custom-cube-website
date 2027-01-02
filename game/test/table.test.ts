// Passing ahead, taking moves back, and replaying a turn.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { load } from '../cards/load.ts';
import { seat, Table } from '../server/table.ts';
import { policy } from '../bot/policy.ts';
load();
const deck = (...top: string[]) => ({ name: 'x', cards: [...top, ...Array(40).fill('card:Forest')].map(c => (c.includes(':') ? c : `card:${c}`)) });
const lazy = { answer: (_l: any, g: any, d: any) => (d.type === 'priority' ? { type: 'pass' } : policy(g, d)) };

/** A table with one scripted person and a bot that only passes. */
function sit(script: (ask: any, send: (m: any) => void, got: any[]) => any, mine = deck(), full = false) {
  const got: any[] = []; let t!: Table;
  const me = seat('Ann', mine, { full, send: m => { got.push(m); if (m.t === 'ask') setImmediate(() => { const a = script(m.ask, x => t.message(0, x), got); if (a !== undefined) t.message(0, { t: 'answer', n: m.ask.n, a }); }); } });
  t = new Table([me, seat('Bot', deck(), { bot: lazy })], { seed: 5, cube: [], pace: 0 });
  return { t, me, got };
}
const pass = (ask: any) => (ask.type === 'priority' ? ask.options.findIndex((o: any) => o.type === 'pass') : ask.type === 'yesno' ? false : ask.type === 'choose' ? ask.options.slice(0, ask.min) : []);

test('a land drop can be taken back until you pass', { timeout: 20_000 }, async () => {
  let step = 0; const seen: any[] = [];
  const { t } = sit((ask, send) => {
    const land = ask.type === 'priority' ? ask.options.findIndex((o: any) => o.type === 'land') : -1;
    if (step === 0 && land >= 0) { assert.equal(ask.undo, false); step = 1; return land; }
    if (step === 1 && ask.type === 'priority') { seen.push(t.g.s.battlefield.length, ask.undo); step = 2; send({ t: 'undo' }); return undefined; }
    if (step === 2 && ask.type === 'priority') { seen.push(t.g.s.battlefield.length, land >= 0); step = 3; send({ t: 'concede' }); return undefined; }
    return pass(ask);
  });
  await t.run(); assert.deepEqual(seen, [1, true, 0, true]);
});

test('passing for the turn asks nothing more this turn, and passing on and on stops when told to', { timeout: 20_000 }, async () => {
  const turns: number[] = []; let n = 0;
  const { t, me } = sit((ask, send) => {
    if (ask.type !== 'priority') return pass(ask);
    turns.push(t.g.s.turn); n++;
    if (n === 1) { send({ t: 'yield', mode: 'turn' }); return undefined; }
    if (n === 2) { assert.equal(me.yield, undefined); send({ t: 'yield', mode: 'action' }); return undefined; }
    send({ t: 'concede' }); return undefined;
  });
  await t.run(); assert.equal(turns.length, 3); assert.ok(turns[1] > turns[0] && turns[2] > turns[1], turns.join());
});

test('a turn can be replayed from its beginning against a bot', { timeout: 20_000 }, async () => {
  let played = 0, asked = false; const lands: number[] = [];
  const { t } = sit((ask, send) => {
    const land = ask.type === 'priority' ? ask.options.findIndex((o: any) => o.type === 'land') : -1;
    if (land >= 0 && played < 2) { lands.push(t.g.s.battlefield.length); played++; return land; }
    if (played === 1 && !asked && ask.type === 'priority') { asked = true; send({ t: 'rewind' }); return undefined; }
    if (played === 2) { send({ t: 'concede' }); return undefined; }
    return pass(ask);
  });
  await t.run(); assert.deepEqual(lands, [0, 0]); assert.ok(t.g.s.log.some(l => l.includes('replays the turn')));
  assert.ok(t.g.s.log.findIndex(l => l.includes('Turn 1')) >= 0, 'the log before it is kept');
});

const many = (card: string, land: string) => ({ name: 'x', cards: [...Array(20).fill(`card:${card}`), ...Array(20).fill(`card:${land}`)] });
const act = (ask: any, type: string) => (ask.type === 'priority' ? ask.options.findIndex((o: any) => o.type === type) : -1);

test('a spell can be taken back while it is being cast', { timeout: 20_000 }, async () => {
  let seen: any[] = [], tried = false;
  const { t } = sit((ask, send) => {
    const land = act(ask, 'land'), cast = act(ask, 'cast');
    if (tried && ask.type === 'priority') { seen.push(t.g.s.stack.length, t.g.s.zones.hand[0].length, cast >= 0); send({ t: 'concede' }); return undefined; }
    if (land >= 0) return land;
    if (cast >= 0) { seen = [t.g.s.zones.hand[0].length]; return cast; }
    if (seen.length) { assert.ok(ask.undo, `${ask.type} ${ask.prompt} can be taken back`); tried = true; send({ t: 'undo' }); return undefined; }
    return pass(ask);
  }, many('Defend the Rider', 'Forest'));
  await t.run(); assert.equal(seen.length, 4); assert.deepEqual(seen.slice(1), [0, seen[0], true]);
});

test('nothing can be taken back after looking at new cards', { timeout: 20_000 }, async () => {
  let cast = 0; const undo: boolean[] = [];
  const { t } = sit((ask, send) => {
    const land = act(ask, 'land'), c = act(ask, 'cast');
    if (cast) { undo.push(ask.undo); send({ t: 'undo' }); if (undo.length > 2) { send({ t: 'concede' }); return undefined; } return pass(ask); }
    if (land >= 0) return land; if (c >= 0) { cast++; return c; }
    return pass(ask);
  }, many('Opt', 'Island'));
  await t.run(); assert.ok(undo.length > 2); assert.ok(undo.every(x => !x), undo.join()); assert.ok(t.g.s.log.some(l => l.includes('Opt')));
});

test('an ability you always let resolve stops asking', { timeout: 20_000 }, async () => {
  let asked = 0;
  const { t, me } = sit((ask, send, got) => {
    const top = got.filter(m => m.t === 'view').at(-1)?.view.stack.at(-1);
    if (t.g.s.turn > 12) { send({ t: 'concede' }); return undefined; }
    if (top?.key && ask.type === 'priority') { asked++; send({ t: 'auto', key: top.key, on: true }); return undefined; }
    const land = act(ask, 'land'), cast = act(ask, 'cast');
    return land >= 0 ? land : cast >= 0 && !t.g.s.battlefield.some(id => t.g.chars(id).name === 'Planar Geomendesis') ? cast : pass(ask);
  }, many('Planar Geomendesis', 'Plains'), true);
  await t.run(); assert.equal(asked, 1); assert.equal(me.auto.size, 1); assert.ok(t.g.s.turn > 8);
});
