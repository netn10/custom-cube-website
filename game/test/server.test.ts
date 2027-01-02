import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import WebSocket from 'ws';
import { randomAnswer, rng } from '../bot/random.ts';
import { Game } from '../engine/game.ts';
import { load } from '../cards/load.ts';
import { view } from '../server/view.ts';
import { Draft } from '../server/draft.ts';
import { randomDecks } from '../bot/decks.ts';
load();

test('a player never receives the cards the opponent holds, or the order of a library', () => {
  for (let s = 1; s <= 8; s++) {
    const rnd = rng(s), g = Game.start(randomDecks(rng(s * 31)), s); let looks = 0;
    for (let n = 0; n < 400 && !g.over; n++) {
      const t = g.tick(); let r = t.next(); while (!r.done) r = t.next(randomAnswer(r.value, rnd));
      if (n % 10) continue;
      for (const p of [0, 1]) {
        const v = view(g, p, 0), text = JSON.stringify({ ...v, log: [] });
        for (const id of [...g.s.zones.hand[1 - p], ...g.s.zones.library[0], ...g.s.zones.library[1]]) if (!((g.s.objs[id].seen ?? 0) & (1 << p)) && !g.rules('seeTop').length) { assert.ok(!text.includes(`"id":${id},`), `seed ${s}: player ${p} can see object ${id}`); looks++; }
      }
    }
    assert.ok(looks > 100);
  }
});

test('a draft gives everyone 45 cards and the bots playable decks', () => {
  const d = new Draft(5, {}); while (!d.done) assert.ok(d.pick(d.pack[0]));
  assert.deepEqual(d.taken.map(t => t.length), Array(8).fill(45));
  assert.equal(new Set(d.taken.flat()).size, 360);
  for (const b of [...d.botDecks(), d.suggestion()]) assert.ok(b.cards.length >= 40, `${b.cards.length} cards`);
});

test('whole matches can be played over the network, against a bot and against a person', { timeout: 110_000 }, async () => {
  const port = 4491, srv = spawn(process.execPath, ['server/main.ts'], { env: { ...process.env, PORT: String(port), PACE: '0' } });
  let out = ''; srv.stdout.on('data', x => { out += x; }); srv.stderr.on('data', x => { out += x; });
  try {
    for (let i = 0; i < 100 && !out.includes('game server'); i++) await new Promise(r => setTimeout(r, 100));
    /** Plays by answering at random until the match is over. */
    const client = (seed: number, open: (send: (m: any) => void, m: any) => void) => new Promise<any>((done, bad) => {
      const ws = new WebSocket(`ws://localhost:${port}`), rnd = rng(seed), send = (m: any) => ws.send(JSON.stringify(m)); let asked = 0;
      ws.on('error', bad);
      ws.on('message', data => {
        const m = JSON.parse(String(data)); open(send, m);
        if (m.t === 'error') bad(new Error(`${m.text}\n${out}`));
        if (m.t === 'over') { ws.close(); done({ ...m, asked }); }
        if (m.t !== 'ask') return;
        asked++; const d = m.ask; let a = randomAnswer(d, rnd);
        if (d.type === 'priority') { a = d.options.indexOf(a); if (a < 0) a = d.options.findIndex((o: any) => o.type === 'pass'); }
        if (asked > 500) return send({ t: 'concede' });
        send({ t: 'answer', n: d.n, a });
      });
    });
    let code: (c: string) => void; const room = new Promise<string>(r => { code = r; });
    const bot = client(1, (send, m) => { if (m.t === 'hello') send({ t: 'bot', level: 'easy', deck: 'surprise' }); });
    const host = client(2, (send, m) => { if (m.t === 'hello') send({ t: 'host', deck: 'surprise' }); if (m.t === 'room') code(m.code); });
    const guest = client(3, async (send, m) => { if (m.t === 'hello') send({ t: 'join', deck: 'surprise', code: await room }); });
    const [a, b, c] = await Promise.all([bot, host, guest]);
    assert.ok(a.asked > 5 && b.asked > 5);
    assert.deepEqual([b.you, c.you, b.winner === c.winner], [0, 1, true]);
  } finally { srv.kill(); }
});
