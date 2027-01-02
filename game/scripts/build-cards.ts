// Collects the current version of every cube card and token into game/data/.
// Cards replaced by a newer version (see "_supersedes") are left out.
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..', '..', 'backend', 'public', 'Cube');
const out = join(import.meta.dirname, '..', 'data');
const batches = ['First', 'Second', 'Third', 'Forth', 'Fifth', 'Sixth'].map(n => `${n} Batch`);
for (const dir of readdirSync(root)) {
  if (existsSync(join(root, dir, 'json', 'cards.json')) && !batches.includes(dir)) batches.push(dir);
}

const read = (batch: string, file: string): any[] => {
  const path = join(root, batch, 'json', file);
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : [];
};

const all = batches.flatMap(b => read(b, 'cards.json'));
const replaced = new Set<string>(all.flatMap(c => c._supersedes ?? []));
const cards = all.filter(c => !replaced.has(c.id)).map(c => ({
  id: c.id,
  name: c.name,
  cost: c.manaCost ?? '',
  type: c.type ?? '',
  text: c.text ?? '',
  power: c.power,
  toughness: c.toughness,
  loyalty: c.loyalty,
  colors: c.colors ?? [],
  custom: !!c.custom,
  rarity: c.rarity,
  archetypes: c.archetypes ?? [],
  flavor: !!c.flavorText,
  face: c.relatedFace,
  back: !!c.facedown,
  image: c.imageUrl,
}));
cards.sort((a, b) => (a.name < b.name ? -1 : 1));

const names = new Set<string>();
for (const c of cards) {
  if (names.has(c.name)) throw new Error(`Two current cards are both named ${c.name}`);
  names.add(c.name);
}

// Later batches redraw older tokens, so the last one with the same rules wins.
const tokens = new Map<string, any>();
for (const t of batches.flatMap(b => read(b, 'tokens.json'))) {
  const key = [t.name, t.type, t.power, t.toughness, [...(t.colors ?? [])].sort().join('')].join('|');
  tokens.set(key, {
    name: t.name, type: t.type, text: t.text ?? (t.abilities ?? []).join('\n'),
    power: t.power, toughness: t.toughness, colors: t.colors ?? [], image: t.imageUrl,
  });
}

writeFileSync(join(out, 'cards.json'), JSON.stringify(cards, null, 1));
writeFileSync(join(out, 'tokens.json'), JSON.stringify([...tokens.values()], null, 1));
console.log(`${cards.length} cards, ${tokens.size} tokens`);
