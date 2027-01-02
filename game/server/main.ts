// The game server: players connect with a WebSocket, pick a deck and an opponent, and play.
// Runs on its own (npm start), or inside the site's server, which calls attach().
// Settings: PORT (4400), MODEL_URL (http://localhost:8080/v1), ALLOW_ORIGIN (comma list; empty allows every site).
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';
import { randomInt, randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { WebSocketServer, type WebSocket } from 'ws';
import { load } from '../cards/load.ts';
import { defs } from '../engine/lib.ts';
import type { Deck } from '../engine/game.ts';
import { build, pool, randomDecks, type Ratings } from '../bot/decks.ts';
import { rng } from '../bot/random.ts';
import { Draft } from './draft.ts';
import { seat, Table, type Seat } from './table.ts';
import { prepare, serve, unpack } from './images.ts';
import { LEVELS, RemoteBot, TRAINED, type Level } from './bots.ts';
import { basicsIn, imageOf } from './view.ts';
load();

const here = (f: string) => new URL(`../${f}`, import.meta.url);
const ratings: Ratings = existsSync(here('bot/trained/ratings.json')) ? JSON.parse(readFileSync(here('bot/trained/ratings.json'), 'utf8')) : {};
const trained = existsSync(TRAINED);
const say = (s: string) => console.log(`${new Date().toISOString().slice(11, 19)} ${s}`);

const BOT_NAMES = ['Brushstroke', 'Cadmium', 'Viridian', 'Linseed', 'Gesso', 'Umber', 'Ochre', 'Madder'];

interface Client { id: string; name: string; ws?: WebSocket; table?: Table; at: 0 | 1; draft?: Draft; decks: Deck[]; deck?: Deck; room?: string; gone?: NodeJS.Timeout; count: number; since: number; foes?: Deck[]; last?: { deck: Deck; level?: Level; foe?: Deck; with?: Client }; again?: boolean }
const clients = new Map<string, Client>(), rooms = new Map<string, Client>(); let queue: Client[] = [];
const AWAY = 120_000, TURN = 120_000, MOST_CLIENTS = 400;

const send = (c: Client, m: any) => { if (c.ws?.readyState === 1) c.ws.send(JSON.stringify(m)); };
const fail = (c: Client, text: string) => send(c, { t: 'note', text });
const lobby = () => { const n = [...clients.values()].filter(c => c.ws).length; for (const c of clients.values()) if (c.ws && !c.table) send(c, { t: 'lobby', online: n, waiting: queue.filter(q => q !== c).length, trained }); };

// ---- decks ----

const byName = new Map<string, string>();
const flat = (s: string) => s.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').toLowerCase().trim();
for (const c of pool()) { byName.set(flat(c.name), c.name); for (const n of c.name.split(' // ')) if (!byName.has(flat(n))) byName.set(flat(n), c.name); }
for (const b of ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest']) byName.set(flat(b), b);

/** "2 Ponder" on each line; everything after an empty line or "Sideboard" is the sideboard. */
export function readList(text: string): { deck?: Deck; problem?: string } {
  const main: string[] = [], side: string[] = [], unknown: string[] = []; let to = main;
  for (const raw of String(text).slice(0, 20_000).split('\n')) {
    const l = raw.trim();
    if (/^(sideboard|companion):?$/i.test(l) || (!l && main.length >= 40)) { to = side; continue; }
    if (!l || /^(deck|\/\/)/i.test(l)) continue;
    const m = l.match(/^(?:(\d+)x?\s+)?(.+?)(?:\s+\([A-Z0-9]+\).*)?$/i)!, name = byName.get(flat(m[2]));
    if (!name) { unknown.push(m[2]); continue; }
    for (let i = 0; i < Math.min(40, Number(m[1] ?? 1)); i++) to.push(`card:${name}`);
  }
  if (unknown.length) return { problem: `Not in the cube: ${unknown.slice(0, 5).join(', ')}${unknown.length > 5 ? ` and ${unknown.length - 5} more` : ''}` };
  if (main.length < 40) return { problem: `A deck needs at least 40 cards; this one has ${main.length}` };
  if (main.length > 250) return { problem: 'A deck can have at most 250 cards' };
  return { deck: { name: 'My deck', cards: main, sideboard: side.slice(0, 60) } };
}
const surprise = (): Deck => randomDecks(rng(randomInt(2 ** 31)), ratings, 0.6, 90)[0];
const deckFor = (c: Client, which: any): Deck | null => {
  if (which === 'draft') { if (c.deck) return c.deck; fail(c, 'Draft a deck first'); return null; }
  if (which && typeof which === 'object' && typeof which.list === 'string') { const r = readList(which.list); if (r.problem) { fail(c, r.problem); return null; } return r.deck!; }
  return surprise();
};

// ---- matches ----

function start(a: Seat, b: Seat, people: Client[]) {
  const used = new Set([...a.deck.cards, ...(a.deck.sideboard ?? []), ...b.deck.cards, ...(b.deck.sideboard ?? [])]), cube = pool().map(c => `card:${c.name}`).filter(k => !used.has(k));
  const table = new Table([a, b], {
    seed: randomInt(2 ** 31), cube, log: say, pace: Number(process.env.PACE ?? 1), turnTime: people.length > 1 ? TURN : undefined,
    onEnd: w => { say(`match over: ${a.name} against ${b.name}, winner ${w === -1 ? 'nobody' : [a, b][w].name}`); for (const c of people) { c.table = undefined; send(c, { t: 'over', winner: w, you: c.at }); if (!c.ws) leave(c); } lobby(); },
  });
  for (const c of people) { c.table = table; c.room = undefined; c.again = false; const mine = (c.at ? b : a).deck; send(c, { t: 'start', you: c.at, names: [a.name, b.name], art: [...new Set([...mine.cards, ...(mine.sideboard ?? [])])].map(k => imageOf(k, k.slice(5))).filter(Boolean) }); }
  for (const d of [a.deck, b.deck]) for (const k of new Set(d.cards)) void prepare(imageOf(k, k.slice(5))).catch(() => {});
  say(`match: ${a.name} against ${b.name}`);
  for (const k of new Set(basicsIn(table.g))) void prepare(k).catch(() => {});
  void table.run();
}
const person = (c: Client, deck: Deck) => seat(c.name, deck, { send: m => send(c, m) });
const unqueue = (c: Client) => { queue = queue.filter(q => q !== c); if (c.room) { rooms.delete(c.room); c.room = undefined; } };

function against(c: Client, deck: Deck, level: Level, foe: Deck = surprise()) {
  c.last = { deck, level, foe };
  const bot = new RemoteBot(level, randomInt(2 ** 31), say), name = BOT_NAMES[randomInt(BOT_NAMES.length)];
  c.at = 0; start(person(c, deck), seat(name, foe, { bot }), [c]);
}
function pair(a: Client, da: Deck, b: Client, db: Deck) { a.last = { deck: da, with: b }; b.last = { deck: db, with: a }; a.at = 0; b.at = 1; start(person(a, da), person(b, db), [a, b]); }
const waitingDeck = new Map<string, Deck>();

// ---- drafts ----

const info = (name: string) => { const d = defs.get(`card:${name}`)!; return { name, img: imageOf(`card:${name}`, name), cost: d.cost || d.parts?.map(p => p.cost).filter(Boolean).join(' // ') || '', type: [[...d.supers, ...d.types].join(' '), d.subs.join(' ')].filter(Boolean).join(' — '), colors: d.colors, land: d.types.includes('Land') }; };
function showDraft(c: Client) {
  const d = c.draft!;
  for (const k of [...d.pack, ...d.coming]) void prepare(imageOf(`card:${k}`, k)).catch(() => {});
  if (!d.done) { send(c, { t: 'draft', round: d.round + 1, pick: 16 - d.pack.length, pack: d.pack.map(info), taken: d.taken[0].map(info) }); return; }
  const s = d.suggestion(); c.foes = d.botDecks();
  send(c, { t: 'build', pool: d.taken[0].map(info), main: s.cards.map(x => x.slice(5)) });
}

function message(c: Client, m: any) {
  switch (m.t) {
    case 'name': c.name = String(m.name ?? '').replace(/[^\p{L}\p{N} ._'-]/gu, '').trim().slice(0, 20) || 'Painter'; send(c, { t: 'named', name: c.name }); return;
    case 'answer': case 'stops': case 'concede': case 'yield': case 'auto': case 'undo': case 'rewind': case 'rewindReply': c.table?.message(c.at, m); return;
  }
  if (c.table) return fail(c, 'Finish or concede your match first');
  switch (m.t) {
    case 'bot': { unqueue(c); const deck = deckFor(c, m.deck), level: Level = m.level in LEVELS ? m.level : 'normal'; if (deck) against(c, deck, level, m.deck === 'draft' && c.foes?.length ? c.foes[randomInt(c.foes.length)] : undefined); return; }
    case 'rematch': {
      const l = c.last; if (!l) return;
      if (l.level) { unqueue(c); against(c, l.deck, l.level, l.foe); return; }
      const other = l.with!;
      if (!other.ws || other.table || other.last?.with !== c) return fail(c, `${other.name} has left`);
      c.again = true; if (other.again) { unqueue(c); unqueue(other); pair(other, other.last.deck, c, l.deck); } else send(other, { t: 'rematchAsk', name: c.name });
      return;
    }
    case 'queue': {
      unqueue(c); const deck = deckFor(c, m.deck); if (!deck) return;
      const other = queue.shift();
      if (other) { const od = waitingDeck.get(other.id)!; waitingDeck.delete(other.id); pair(other, od, c, deck); } else { queue.push(c); waitingDeck.set(c.id, deck); send(c, { t: 'queued' }); }
      lobby(); return;
    }
    case 'host': { unqueue(c); const deck = deckFor(c, m.deck); if (!deck) return; let code = ''; do code = Array.from({ length: 4 }, () => 'ABCDEFGHJKMNPQRSTUVWXYZ'[randomInt(23)]).join(''); while (rooms.has(code)); rooms.set(code, c); c.room = code; waitingDeck.set(c.id, deck); send(c, { t: 'room', code }); return; }
    case 'join': {
      const code = String(m.code ?? '').toUpperCase().trim(), host = rooms.get(code);
      if (!host || host === c) return fail(c, `No open match with the code ${code.slice(0, 8)}`);
      const deck = deckFor(c, m.deck); if (!deck) return;
      unqueue(c); rooms.delete(code); pair(host, waitingDeck.get(host.id)!, c, deck); return;
    }
    case 'cancel': unqueue(c); send(c, { t: 'cancelled' }); lobby(); return;
    case 'draft': unqueue(c); c.draft = new Draft(randomInt(2 ** 31), ratings); c.deck = undefined; showDraft(c); return;
    case 'pick': if (c.draft && !c.draft.done) { if (!c.draft.pick(String(m.name))) fail(c, 'That card is not in this pack'); showDraft(c); } return;
    case 'deck': { // the finished draft deck: names from the pool, plus basic lands
      if (!c.draft?.done || !Array.isArray(m.main)) return;
      const left = [...c.draft.taken[0]], main: string[] = [], basics = new Set(['Plains', 'Island', 'Swamp', 'Mountain', 'Forest']);
      for (const n of m.main.slice(0, 120)) { if (basics.has(n)) { main.push(n); continue; } const i = left.indexOf(n); if (i < 0) return fail(c, `${String(n).slice(0, 40)} is not in your pool`); left.splice(i, 1); main.push(n); }
      if (main.length < 40) return fail(c, `Your deck needs at least 40 cards; it has ${main.length}`);
      c.deck = { name: 'Draft deck', cards: main.map(n => `card:${n}`), sideboard: left.map(n => `card:${n}`) };
      send(c, { t: 'deckSaved', size: main.length }); return;
    }
    case 'check': { const r = readList(m.list); send(c, { t: 'checked', problem: r.problem ?? null, size: r.deck?.cards.length ?? 0 }); return; }
  }
}
void build;

function leave(c: Client) { unqueue(c); waitingDeck.delete(c.id); clearTimeout(c.gone); clients.delete(c.id); }

// ---- connections ----

const allowed = (process.env.ALLOW_ORIGIN ?? '').split(',').map(s => s.trim()).filter(Boolean);
if (process.env.IMAGE_PACK) unpack(process.env.IMAGE_PACK).then(n => say(`${n} pictures unpacked`), e => say(`no picture pack: ${(e as Error).message}`));
/** Answers a web request: a card picture, or a sign of life. */
export function answer(q: IncomingMessage, r: ServerResponse, base = '') { if (serve(new URL(q.url ?? '/', 'http://x').pathname.slice(base.length), r)) return; r.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' }); r.end(JSON.stringify({ ok: true, online: [...clients.values()].filter(c => c.ws).length, trained })); }
const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 }), alive = new WeakSet<WebSocket>();
/** Take live connections to addresses that begin with `base`. Inside the site, only pages of that same site may connect. */
export function attach(server: Server, base = '') {
  server.on('upgrade', (q, socket, head) => {
    const origin = q.headers.origin ?? ''; let same = false; try { same = new URL(origin).host === q.headers.host; } catch { /* no page behind it */ }
    if (!(q.url ?? '/').startsWith(`${base}/`)) { if (base) socket.destroy(); return; }
    if (allowed.length ? !allowed.includes(origin) : base && !same) { socket.end('HTTP/1.1 403 Forbidden\r\n\r\n'); return; }
    wss.handleUpgrade(q, socket, head, ws => wss.emit('connection', ws, q));
  });
}
// Hosts close connections that stay quiet for about a minute, and a lost phone never says goodbye.
setInterval(() => { for (const ws of wss.clients) { if (!alive.has(ws)) { ws.terminate(); continue; } alive.delete(ws); ws.ping(); } }, 25_000).unref();
wss.on('connection', (ws, req) => {
  const key = new URL(req.url ?? '/', 'http://x').searchParams.get('key') ?? '';
  let c = clients.get(key);
  if (c) { clearTimeout(c.gone); if (c.ws && c.ws !== ws) c.ws.close(4000, 'opened somewhere else'); c.ws = ws; }
  else {
    if (clients.size >= MOST_CLIENTS) { ws.close(1013, 'full'); return; }
    c = { id: randomUUID(), name: 'Painter', ws, at: 0, decks: [], count: 0, since: Date.now() }; clients.set(c.id, c);
  }
  const me = c; alive.add(ws); ws.on('pong', () => alive.add(ws));
  send(me, { t: 'hello', key: me.id, name: me.name, playing: !!me.table, hasDeck: !!me.deck });
  if (me.table) { send(me, { t: 'start', you: me.at, names: me.table.seats.map(s => s.name) }); me.table.resume(me.at); } else if (me.draft && !me.deck) showDraft(me);
  lobby();
  ws.on('message', data => {
    if (Date.now() - me.since > 10_000) { me.since = Date.now(); me.count = 0; }
    if (++me.count > 200) { ws.close(1008, 'too many messages'); return; }
    let m: any; try { m = JSON.parse(String(data)); } catch { return; }
    if (!m || typeof m.t !== 'string') return;
    try { message(me, m); } catch (e) { say(`message ${m.t} failed: ${(e as Error).stack}`); fail(me, 'That did not work'); }
  });
  ws.on('close', () => {
    if (me.ws !== ws) return;
    me.ws = undefined; queue = queue.filter(q => q !== me); lobby();
    if (me.table) me.table.seats[me.at].away = true;
    me.gone = setTimeout(() => { if (me.ws) return; if (me.table) me.table.message(me.at, { t: 'concede' }); else leave(me); }, me.table ? AWAY : 30 * 60_000);
  });
  ws.on('error', () => ws.close());
});
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const port = Number(process.env.PORT ?? 4400), server = createServer((q, r) => answer(q, r)); attach(server);
  server.listen(port, () => say(`game server on port ${port}, ${trained ? 'trained bot' : 'untrained bot'}`));
}
