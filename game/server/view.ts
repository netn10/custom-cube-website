// What one player is allowed to see, as plain data for the browser. Nothing hidden may leave through here.
import { readFileSync } from 'node:fs';
import type { Ab, Decision, Obj } from '../engine/types.ts';
import type { Game } from '../engine/game.ts';
import type { Action } from '../engine/cast.ts';
import { abilityCost } from '../engine/cast.ts';
import { basicArt, tokenArt } from './art.ts';
import { register } from './images.ts';

const images = new Map<string, string>();
const read = (f: string) => JSON.parse(readFileSync(new URL(`../data/${f}`, import.meta.url), 'utf8'));
for (const c of read('cards.json')) if (c.image) images.set(`card:${c.name}`, register(c.image));
for (const t of read('tokens.json')) if (t.image) images.set(`token:${t.name}`, register(t.image));
const plain = new Map([...images].map(([k, v]) => [k.replace(/[‘’]/g, "'").toLowerCase(), v]));
/** Inline tokens ("a 1/1 white Soldier") have no card of their own; use one with the same name if there is one. */
export const imageOf = (key: string, name: string) => images.get(key) ?? plain.get(`token:${name.replace(/[‘’]/g, "'").toLowerCase()}`) ?? plain.get(`card:${name.replace(/[‘’]/g, "'").toLowerCase()}`);

/** The picture of this very card: basics each have their own printing, plain tokens the closest one there is. */
function pictureOf(g: Game, o: Obj): string | undefined {
  const d = g.def(o.defs[0]), key = o.defs[0];
  return images.get(key) ?? (d.types.includes('Land') ? basicArt(d.name, o.card, g.s.players[o.owner].game.art ?? 0) : undefined) ?? (d.token || o.token ? tokenArt(d) : undefined) ?? imageOf(key, d.name);
}
/** Every basic land picture this match can show. */
export const basicsIn = (g: Game) => Object.values(g.s.objs).filter(o => g.def(o.orig).supers.includes('Basic')).map(o => pictureOf(g, o));

export interface CardView {
  id: number; name: string; zone: string; ctrl: number; owner: number; img?: string; cost?: string; type?: string; text?: string;
  p?: number; t?: number; basePT?: string; damage?: number; tapped?: boolean; sick?: boolean; token?: boolean; counters?: Record<string, number>; kw?: string[]; on?: number;
  hidden?: boolean; note?: string; creature?: boolean; land?: boolean; loyalty?: number; attacking?: boolean; colors?: string;
}
const SHOW_KW = ['flying', 'first strike', 'double strike', 'deathtouch', 'haste', 'hexproof', 'indestructible', 'lifelink', 'menace', 'reach', 'trample', 'vigilance', 'defender', 'ward', 'prowess', 'shroud', 'skulk', 'berserk', 'formation', 'unity', 'infect', 'cant block', 'cant attack', 'cant be blocked'];

export function canSee(g: Game, o: Obj, p: number): boolean {
  const bit = 1 << p;
  if ((o.seen ?? 0) & bit) return true;
  if (o.facedown) return o.zone === 'battlefield' && o.ctrl === p;
  if (['battlefield', 'graveyard', 'stack', 'exile', 'command'].includes(o.zone)) return true;
  if (o.zone === 'hand' || o.zone === 'outside') return o.owner === p;
  if (o.zone === 'library') return g.s.zones.library[o.owner][0] === o.id && g.rules('seeTop').some(r => r.args?.all || (r.ctrl === p && o.owner === p));
  return false;
}

export function card(g: Game, id: number, p: number): CardView {
  const o = g.s.objs[id], known = canSee(g, o, p), base = { id, zone: o.zone, ctrl: o.ctrl, owner: o.owner };
  if (!known && o.zone !== 'battlefield' && o.zone !== 'stack') return { ...base, name: 'Hidden card', hidden: true };
  const ch = g.chars(id), d = g.def(o.defs[0]), field = o.zone === 'battlefield', creature = ch.types.includes('Creature');
  const counters = Object.fromEntries(Object.entries(o.counters).filter(([, n]) => n > 0));
  const notes: string[] = [...(o.mem.asked ?? [])];
  if (o.defs.length > 1) notes.push(`Combined: ${ch.names.join(' + ')}`);
  if (o.facedown && known) notes.push(`Face down: ${g.def(o.orig).name}`);
  if (o.mem.agenda && o.owner === p) notes.push(`Secretly named: ${o.mem.agenda}`);
  if (o.mem.chosen && typeof o.mem.chosen === 'string') notes.push(`Chosen: ${o.mem.chosen}`);
  return {
    ...base, name: ch.name || (o.facedown ? 'Face-down creature' : d.name), img: o.facedown && field ? undefined : pictureOf(g, o), cost: ch.cost, colors: ch.colors,
    type: [[...ch.supers, ...ch.types].join(' '), ch.subs.join(' ')].filter(Boolean).join(' — '), text: o.facedown && field ? '' : d.text,
    ...((creature || ch.printed) && { p: ch.power, t: ch.toughness, basePT: d.power !== undefined ? `${d.power}/${d.toughness}` : undefined }),
    ...(o.damage && { damage: o.damage }), ...(o.tapped && { tapped: true }), ...(field && creature && o.since === g.s.turn && !ch.kw.haste && { sick: true }), ...(o.token && { token: true }),
    ...(Object.keys(counters).length && { counters }), kw: field ? SHOW_KW.filter(k => ch.kw[k]) : [], ...(o.on !== undefined && { on: o.on }), creature, land: ch.types.includes('Land'),
    ...(ch.types.includes('Planeswalker') && { loyalty: o.counters.loyalty ?? 0 }), ...(notes.length && { note: notes.join('\n') }), ...(g.s.attackers.some(a => a.id === id) && { attacking: true }),
  };
}

/** The same ability of the same card, so that a player can let it resolve every time. */
export const stackKey = (g: Game, it: { src: number; ab: Ab }) => `${g.chars(it.src).name}|${it.ab.text ?? it.ab.key ?? ''}`;

/** Everything on the table from this player's chair. */
export function view(g: Game, p: number, logFrom: number) {
  const s = g.s, see = (ids: number[]) => ids.map(id => card(g, id, p)), libTop = (q: number) => { const id = s.zones.library[q][0]; return id !== undefined && canSee(g, s.objs[id], p) ? card(g, id, p) : undefined; };
  return {
    you: p, turn: s.turn, active: s.active, step: s.step, priority: s.priority, winner: s.winner, monarch: s.monarch, initiative: s.initiative, daytime: s.daytime,
    players: s.players.map((x, q) => ({
      name: x.name, life: x.life, poison: x.poison, counters: Object.fromEntries(Object.entries(x.counters).filter(([, n]) => n)), pool: x.pool.map(u => u.c), hand: s.zones.hand[q].length, library: s.zones.library[q].length, top: libTop(q),
      graveyard: see(s.zones.graveyard[q]), lost: x.lost, speed: x.game.speed, lands: x.landsPlayed,
    })),
    hand: see(s.zones.hand[p]), shown: see(s.zones.hand[1 - p].filter(id => canSee(g, s.objs[id], p))),
    battlefield: see(s.battlefield), exile: see(s.exile), command: see(s.command.filter(id => s.objs[id].mem.rules === undefined)), companions: see(s.outside[p].filter(id => s.objs[id].mem.companion || s.players[p].game.companions?.includes(id))),
    stack: s.stack.map(it => ({ id: it.id, ctrl: it.ctrl, kind: it.kind, card: card(g, it.obj ?? it.src, p), text: it.kind === 'ability' ? it.ab.text ?? '' : '', ...(it.kind === 'ability' && { key: stackKey(g, it) }), targets: it.targets.flat(), x: it.x })),
    attackers: s.attackers.map(a => ({ id: a.id, target: a.target, blockers: a.blockers })),
    log: s.log.slice(logFrom), logFrom,
  };
}
export type View = ReturnType<typeof view>;

const words = (ab: Ab | undefined) => (ab?.text ?? '').replace(/~/g, 'this').trim();
/** What a button for this action should say. */
export function actionLabel(g: Game, p: number, a: Action): string {
  if (a.type === 'pass') return 'Pass'; if (a.type === 'concede') return 'Concede';
  const ch = g.chars(a.id);
  if (a.type === 'land') return `Play ${ch.name}${a.how?.name ? ` (${a.how.name})` : ''}`;
  if (a.type === 'cast') {
    const parts = g.def(g.s.objs[a.id].orig).parts, name = a.part !== undefined && parts?.[a.part] ? parts[a.part].name : ch.name;
    return `Cast ${name}${a.how && a.how.name !== 'Free' ? ` (${a.how.name}${a.how.cost?.mana ? ` ${a.how.cost.mana}` : ''}${a.how.free ? ', free' : ''})` : ''}`;
  }
  if (a.type === 'activate') {
    const ab = ch.abilities[a.ab], text = words(ab);
    if (text) return text;
    const c = ab.cost?.mana ? abilityCost(g, p, a.id, ab, { src: a.id, ctrl: p, vars: {} }) : undefined;
    return `${ab.key === 'crew' ? 'Crew' : ab.key ?? 'Use ability'}${c ? ` (${ab.cost!.mana})` : ''}`;
  }
  return ({ turnUp: 'Turn face up', unlock: 'Unlock door', foretell: 'Foretell', companion: 'Put companion into your hand' } as Record<string, string>)[a.name] ?? a.args?.text ?? a.name;
}

/** A question for the browser, with any cards it mentions that aren't on the table. */
export function question(g: Game, d: Decision, p: number, n: number) {
  const ids = new Set<number>(), o = d.options ?? [];
  const cards = d.type === 'choose' && !d.labels ? o as number[] : d.type === 'order' && d.cards ? o as number[] : [];
  for (const id of cards) ids.add(id);
  if (d.src !== undefined && g.s.objs[d.src]) ids.add(d.src);
  const { modes: _m, ops: _o, ...rest } = d;
  // Looking through cards for this question is allowed even if they are hidden otherwise.
  const extra = Object.fromEntries([...ids].filter(id => g.s.objs[id]).map(id => { const obj = g.s.objs[id]; if (cards.includes(id) && !canSee(g, obj, p)) { const was = obj.seen; obj.seen = (was ?? 0) | (1 << p); const v = card(g, id, p); obj.seen = was; return [id, v]; } return [id, card(g, id, p)]; }));
  return {
    ...rest, n, model: undefined, cards: extra, isCards: cards.length > 0,
    options: d.type === 'priority' ? (o as Action[]).map(a => ({ type: a.type, id: 'id' in a ? a.id : undefined, label: actionLabel(g, p, a) })) : o,
    ...(d.type === 'targets' && { labels: (o as any[]).map(t => ('p' in t ? g.s.players[t.p].name : 's' in t ? g.chars(g.s.stack.find(i => i.id === t.s)?.src ?? 0)?.name ?? 'Ability' : g.chars(t.o).name)) }),
  };
}
export type Question = ReturnType<typeof question>;

/** Turn a browser's reply into an answer the engine accepts, or say why not. */
export function accept(d: Decision, a: any): { ok: any } | { bad: string } {
  const o = d.options ?? [], same = (x: any, y: any) => JSON.stringify(x) === JSON.stringify(y), bad = (b: string) => ({ bad: b });
  switch (d.type) {
    case 'priority': return Number.isInteger(a) && o[a] ? { ok: o[a] } : bad('That move is not available now');
    case 'yesno': return typeof a === 'boolean' ? { ok: a } : bad('Answer yes or no');
    case 'number': return Number.isInteger(a) && a >= d.min! && a <= d.max! ? { ok: a } : bad(`Choose a number from ${d.min} to ${d.max}`);
    case 'option': return Number.isInteger(a) && a >= 0 && a < o.length ? { ok: a } : bad('Choose one of the options');
    case 'choose': case 'targets': {
      if (!Array.isArray(a)) return bad('Choose from the list');
      const min = d.min ?? 0, max = d.max ?? o.length, picks = a.map(x => o.find(y => same(x, y)));
      if (picks.some(x => x === undefined)) return bad('That is not one of the choices');
      if (!d.repeat && new Set(a.map(x => JSON.stringify(x))).size !== a.length) return bad('Each can be chosen once');
      if (a.length < min || a.length > max) return bad(min === max ? `Choose exactly ${min}` : `Choose ${min} to ${max}`);
      return { ok: picks };
    }
    case 'order': return Array.isArray(a) && a.length === o.length && [...a].sort().join() === [...o].sort().join() ? { ok: a } : bad('Put all of them in order');
    case 'divide': return Array.isArray(a) && a.length === o.length && a.every(n => Number.isInteger(n) && n >= (d.combat ? 0 : 1)) && a.reduce((x, y) => x + y, 0) === d.total ? { ok: a } : bad(`The numbers must add up to ${d.total}`);
    case 'attack': return Array.isArray(a) && a.every(x => x && o.includes(x.id) && d.targets.some((t: any) => same(t, x.target))) ? { ok: a.map(x => ({ id: x.id, target: x.target })) } : bad('That attack is not possible');
    case 'block': return Array.isArray(a) && a.every(x => x && o.some((y: any) => y.id === x.id && y.can.includes(x.attacker))) ? { ok: a.map(x => ({ id: x.id, attacker: x.attacker })) } : bad('That block is not possible');
    case 'text': return { ok: a };
  }
}
