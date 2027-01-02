// Prints the log of one game. Usage: node scripts/watch.ts [bot] [bot] [seed]
import { load } from '../cards/load.ts';
import { Game } from '../engine/game.ts';
import { play, type Player } from '../bot/search.ts';
import { randomDecks } from '../bot/decks.ts';
import { rng } from '../bot/random.ts';
import { makePlayer } from '../bot/players.ts';
load();
const [a = 'hand', b = 'random', seed = '1'] = process.argv.slice(2), n = Number(seed);
const g = Game.start(randomDecks(rng(n * 977), {}, 1), n);
const say = (p: Player, i: number): Player => ({ answer(l, h, d) { const x = p.answer(l, h, d); if (d.type !== 'priority' || (x.type !== 'pass')) console.log(`   [${i}] ${d.type} ${d.prompt.slice(0, 50)} (${d.options?.length ?? ''}) -> ${JSON.stringify(x).slice(0, 90)}${x?.id ? ' ' + h.chars(x.id).name : ''}`); return x; } });
const log = g.log.bind(g); (g as any).log = (s: string) => { console.log(s); log(s); };
play(g, [say(makePlayer(a, n), 0), say(makePlayer(b, n + 5e5), 1)], h => console.log(`-- turn ${h.s.turn} ${h.s.step} active ${h.s.active}: life ${h.s.players.map(p => p.life).join('/')} hands ${h.s.zones.hand.map(x => x.length).join('/')} boards ${[0, 1].map(p => h.controls(p).filter(i => !h.is(i, 'Land')).map(i => h.chars(i).name).join(', ')).join(' | ')}`));
console.log('winner', g.s.winner);
