// Checks that a saved network loads back the same, and shows what it thinks of simple changes to a position.
import { load } from '../cards/load.ts';
import { Net } from '../bot/net.ts';
import { encode, handValue } from '../bot/features.ts';
import { Game } from '../engine/game.ts';
import { randomDecks } from '../bot/decks.ts';
import { rng } from '../bot/random.ts';
import { policy } from '../bot/policy.ts';
load();
const file = process.argv[2], net = file ? Net.load(file) : new Net();
net.save('bot/trained/_t.json'); const again = Net.load('bot/trained/_t.json');
const finish = (x: any, g: Game) => { let r = x.next(); while (!r.done) r = x.next(policy(g, r.value)); return r.value; };
const rows: string[][] = [];
for (let s = 1; s <= 6; s++) {
  const g = Game.start(randomDecks(rng(s * 977)), s); while (!(g.s.turn === 3 && g.s.step === 'main1')) finish(g.tick(), g);
  const p = g.s.active, v = () => [net.value(g, p), handValue(g, p)], show = (x: number[]) => x.map(y => y.toFixed(3)).join('/');
  const row = [show(v())]; if (Math.abs(net.value(g, p) - again.value(g, p)) > 1e-6) console.log('LOADED NETWORK DIFFERS', net.value(g, p), again.value(g, p));
  const land = g.s.zones.hand[p].find(id => g.is(id, 'Land')); if (land) { finish(g.move(land, 'battlefield', { ctrl: p }), g); row.push(`land played ${show(v())}`); }
  const c = g.s.zones.hand[p].find(id => g.is(id, 'Creature')); if (c) { const n = g.chars(c).name; finish(g.move(c, 'battlefield', { ctrl: p }), g); row.push(`${n} ${show(v())}`); }
  g.s.players[1 - p].life -= 5; g.touch(); row.push(`hit for 5 ${show(v())}`); rows.push(row);
}
console.log('network/hand-written judge'); for (const r of rows) console.log(r.join(' | '));
void encode;
