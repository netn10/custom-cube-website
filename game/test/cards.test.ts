import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defs } from '../engine/lib.ts';
import { HANDLERS } from '../engine/effects.ts';
import { amountFns, effectFns, filterFns, modFns } from '../engine/lib.ts';
import { load, scripts } from '../cards/load.ts';
load();

test('every fixed line exists on its card', () => {
  const unused = [...scripts].flatMap(([name, s]) => Object.keys(s.lines ?? {}).filter(k => !s.used?.has(k)).map(k => `${name}: ${k}`));
  assert.deepEqual(unused, []);
});

test('a spell has one set of instructions', () => {
  const two = [...defs.values()].filter(d => d.abilities.filter(a => a.k === 'spell' && !a.args?.how).length > 1).map(d => d.name);
  assert.deepEqual(two, []);
});

test('every instruction and function a card uses exists', () => {
  const missing = new Set<string>();
  const visit = (v: any, card: string) => {
    if (!v || typeof v !== 'object') return;
    if (typeof v.op === 'string' && !HANDLERS[v.op]) missing.add(`${card}: instruction ${v.op}`);
    if (v.op === 'call' && !effectFns.has(v.fn)) missing.add(`${card}: effect ${v.fn}`);
    else if (v.op === undefined && typeof v.fn === 'string' && !amountFns.has(v.fn) && !filterFns.has(v.fn) && !effectFns.has(v.fn) && !modFns.has(v.fn)) missing.add(`${card}: function ${v.fn}`);
    for (const x of Object.values(v)) visit(x, card);
  };
  for (const d of defs.values()) visit(d.abilities, d.name);
  assert.deepEqual([...missing], []);
});

test('no card asks for a misread type or still holds the "~" that stands for its name', () => {
  const types = new Set(['Permanent', 'Historic', 'Basic', 'Legendary', 'Snow', 'Egg', 'Sheep']), bad: string[] = [];
  for (const d of defs.values()) for (const t of [...d.types, ...d.subs, ...d.supers]) types.add(t);
  const visit = (v: any, card: string, key = ''): void => {
    if (typeof v === 'string') { if (v.includes('~') && !['text', 'prompt', 'key', 'why'].includes(key)) bad.push(`${card}: ${v}`); return; }
    if (Array.isArray(v)) { for (const x of v) { if (['all', 't', 'not'].includes(key) && typeof x === 'string' && !types.has(x)) bad.push(`${card}: type ${x}`); visit(x, card, key); } return; }
    if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) visit(x, card, k);
  };
  for (const d of defs.values()) visit(d.abilities, d.name);
  assert.deepEqual(bad, []);
});
