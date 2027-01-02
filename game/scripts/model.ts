// Asks the local model every kind of question a few times and reports how often its cards can be played.
// Usage: node scripts/model.ts [times each]
import { load } from '../cards/load.ts';
import { askModel, type Ask } from '../server/model.ts';
load();
const QUESTIONS: Ask[] = [
  { kind: 'effect', question: 'My 6 mana Eldrazi did something. Respond with one effect. Nothing else.' },
  { kind: 'ability', question: 'Give my Prompt enchantment token exactly one ability.' },
  { kind: 'charm', n: 3, question: 'Give me exactly one option for three abilities for my Magic the Gathering 3 mana charm. Nothing else.' },
  { kind: 'pact', question: "Give me a Magic the Gathering 'Pact' price to pay next upkeep or lose the game and one ability for this instant. Nothing else." },
  { kind: 'card', cost: '{2}{R}{G}', question: 'Give me exactly one custom Magic: The Gathering spell with mana cost of {2}{R}{G}.' },
  { kind: 'companion', question: 'Give my companion from Magic the Gathering exactly one custom companion condition' },
];
const times = Number(process.argv[2] ?? 3); let good = 0, all = 0;
for (const q of QUESTIONS) for (let i = 0; i < times; i++) {
  const t0 = Date.now(), notes: string[] = [], a = await askModel(q, { log: s => notes.push(s) });
  all++; if (a) good++;
  console.log(`${q.kind.padEnd(9)} ${((Date.now() - t0) / 1000).toFixed(1)} s  ${a ? JSON.stringify(a) : 'NOTHING USABLE'}${notes.length ? `\n            ${notes.join('\n            ')}` : ''}`);
}
console.log(`${good} of ${all} answers can be played`);
