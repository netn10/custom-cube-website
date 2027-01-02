// Quick answers by rule of thumb, and short lists of answers worth trying. The search in search.ts tries
// the candidates; this file only has to put sensible ones first.
import type { Decision, Op, TargetId } from '../engine/types.ts';
import type { Game } from '../engine/game.ts';
import type { Attack, Block } from '../engine/combat.ts';

const KW: Record<string, number> = { flying: 1.2, trample: 0.5, haste: 0.3, lifelink: 1, deathtouch: 1, 'first strike': 0.7, 'double strike': 2, vigilance: 0.4, hexproof: 0.8, indestructible: 1.5, menace: 0.6, defender: -1.5, ward: 0.5, reach: 0.2, 'cant be blocked': 1.5 };

/** Roughly how much a permanent is worth, in mana. */
export function worth(g: Game, id: number): number {
  const o = g.s.objs[id], ch = g.chars(id);
  if (o.zone !== 'battlefield') return cardWorth(g, id);
  let v = 0;
  if (ch.types.includes('Creature')) { v += Math.max(0, ch.power) * 0.9 + Math.max(0, ch.toughness) * 0.5 + 0.3; for (const k in KW) if (ch.kw[k]) v += KW[k]; }
  if (ch.types.includes('Land')) v += 2.2;
  if (ch.types.includes('Planeswalker')) v += 2 + (o.counters.loyalty ?? 0) * 0.6;
  const text = ch.abilities.filter(a => a.k !== 'kw' && !a.mana).length;
  v += Math.min(3, text) * (ch.types.includes('Creature') ? 0.5 : 0.9);
  if (!o.token && !ch.types.includes('Land')) v += ch.mv * 0.25;
  if (o.token && !ch.types.includes('Creature')) v += 0.5;
  return v;
}
/** A card in a hand, library or graveyard. */
function cardWorth(g: Game, id: number): number {
  const o = g.s.objs[id], ch = g.chars(id), lands = g.controls(o.owner, { all: ['Land'] }).length;
  if (ch.types.includes('Land')) return lands < 3 ? 6 : lands < 5 ? 3 : 0.8;
  const mv = ch.mv, out = Math.max(0, mv - lands - 1);
  return 2 + Math.min(mv, 7) * 0.7 - out * 0.6 + (ch.types.includes('Creature') ? 0.3 : 0);
}

const HARM = new Set(['destroy', 'exile', 'damage', 'bounce', 'tap', 'sacrifice', 'discard', 'lose', 'control', 'counter', 'petrify', 'goad', 'mill', 'move', 'loseGame', 'counterAbility']);
const HELP = new Set(['counters', 'untap', 'attach', 'draw', 'gain', 'berserk', 'connive', 'explore', 'transform', 'copyToken', 'populate', 'proliferate', 'blink', 'airbend', 'earthbend', 'crew', 'mayPlay', 'castFree', 'search', 'token', 'amass', 'phaseOut', 'copySpell', 'moveCounters', 'incubate', 'scry', 'surveil', 'experiment']);

/** Does this do something bad (-1) or good (1) to the target in this slot? 0 if unclear. */
export function intent(ops: Op[] | undefined, slot: number): number {
  let n = 0;
  const mine = new RegExp(`^(ctrl:|owner:)?targetP?${slot}$`);
  const visit = (op: any) => {
    if (!op || typeof op !== 'object') return;
    if (Array.isArray(op)) { op.forEach(visit); return; }
    if (typeof op.op === 'string') {
      const hit = [op.on, op.to, op.who, op.of, op.a, op.b, op.attachTo].some(x => typeof x === 'string' && mine.test(x));
      if (hit) {
        if (op.op === 'mod') { const m = op.mod ?? {}, pt = m.pt?.map((x: any) => (typeof x === 'number' ? x : x?.mul < 0 ? -1 : 1)); n += m.loseAll || m.lose || (pt && pt[0] + pt[1] < 0) || (m.kw && Object.keys(m.kw).some(k => /^cant /.test(k))) ? -1 : 1; }
        else if (op.op === 'move') n += op.to === 'battlefield' || (op.to === 'hand' && op.ctrl !== 'owner') ? 1 : -1;
        else if (op.op === 'counters') n += /^-|stun|shield/.test(op.kind) && op.kind !== 'shield' ? -1 : 1;
        else if (op.op === 'rule') n += /^cant|must/.test(op.rule) ? -1 : 1;
        else if (HARM.has(op.op)) n -= 1; else if (HELP.has(op.op)) n += 1;
      }
    }
    for (const k of ['do', 'then', 'else']) if (op[k]) visit(op[k]);
  };
  visit(ops);
  return Math.sign(n);
}

const LOW = /^(discard|sacrifice|sacrificeMore|exileYard|bottom|exileOwn|bounceOwn|devour|memorize|process|evidence|removeCounter|crew|dredge)$/;
const TAKE = /^(destroy|exile|bounce|take|tap)$/;
const byWorth = (g: Game, ids: number[], sign = 1) => ids.map(id => [id, sign * (g.s.objs[id] ? worth(g, id) : 0)] as const).sort((a, b) => b[1] - a[1]).map(x => x[0]);
const key = (x: any) => JSON.stringify(x);

/** Answers worth trying, best guess first. */
export function candidates(g: Game, d: Decision, limit = 8): any[] {
  const p = d.player, o = d.options ?? [];
  const list: any[] = [];
  const add = (...xs: any[]) => { for (const x of xs) if (list.length < limit && !list.some(y => key(y) === key(x))) list.push(x); };
  switch (d.type) {
    case 'priority': return o;
    case 'yesno': {
      if (d.why === 'mulligan') return [mulligan(g, p, d.taken ?? 0)];
      if (d.why === 'repeat') add(false, true); else add(true, false);
      return list;
    }
    case 'number': add(d.max, d.min); if (d.max! - d.min! > 1) add(Math.round((d.max! + d.min!) / 2)); if (d.max! - d.min! > 3) add(d.min! + 1, d.max! - 1); return list;
    case 'option': for (let i = 0; i < o.length; i++) add(i); return list;
    case 'text': return [null];
    case 'order': return [o.slice()];
    case 'divide': {
      if (d.suggested) return [d.suggested];
      const even = o.map(() => 1), one = o.map(() => 1); let left = d.total - o.length;
      one[0] += left; for (let i = 0; left > 0; left--, i++) even[i % o.length]++;
      add(one, even); return list;
    }
    case 'targets': {
      const s = intent(d.ops, d.slot ?? 0), value = (t: TargetId) => {
        if ('p' in t) return (t.p === p ? 1 : -1) * (s || -1) * (4 + (t.p !== p && s < 0 ? Math.max(0, 8 - g.s.players[t.p].life) : 0));
        if (!('o' in t)) return 0;
        const w = g.s.objs[t.o] ? worth(g, t.o) : 1, side = g.s.objs[t.o]?.ctrl === p ? 1 : -1;
        return s ? side * s * w : w * (side < 0 ? 1 : 0.6);
      };
      const sorted = o.map((t: TargetId) => [t, value(t)] as const).sort((a, b) => b[1] - a[1]), min = d.min ?? 1, max = d.max ?? 1;
      if (max > 1) { const good = sorted.filter(x => x[1] > 0).slice(0, max).map(x => x[0]); while (good.length < min) { const t = sorted.find(x => !good.includes(x[0])); if (!t) break; good.push(t[0]); } add(good); }
      for (const [t] of sorted) { if (min <= 1) add([t]); else break; }
      if (!min) { if (sorted[0][1] <= 0) list.unshift([]); else { if (list.length >= limit) list.pop(); add([]); } }
      if (!list.length) add(sorted.slice(0, min).map(x => x[0]));
      return list;
    }
    case 'choose': {
      const min = d.min ?? 0, max = Math.min(d.max ?? o.length, d.repeat ? 99 : o.length), why = d.why ?? 'good';
      if (why === 'mode') {
        if (d.repeat) { for (const i of o) add(Array(max).fill(i)); return list; }
        if (max === 1) { for (const i of o) add([i]); if (!min) add([]); return list; }
        for (let i = 0; i < o.length; i++) add(Array.from({ length: max }, (_, k) => o[(i + k) % o.length]).sort());
        if (min < max) for (const i of o) add([i]);
        return list;
      }
      if (why === 'crew') { // smallest team that is enough
        const team: number[] = []; let n = 0;
        for (const id of byWorth(g, o, -1)) { if (n >= d.power) break; if (g.chars(id).power > 0) { team.push(id); n += g.chars(id).power; } }
        return [n >= d.power ? team : []];
      }
      if (why === 'evidence') { const pick: number[] = []; let n = 0; for (const id of byWorth(g, o, -1)) { if (n >= d.mv) break; pick.push(id); n += g.chars(id).mv; } return [pick]; }
      if (why === 'scry' || why === 'surveil') {
        const lands = g.controls(p, { all: ['Land'] }).length + g.s.zones.hand[p].filter(id => g.is(id, 'Land')).length;
        const bad = o.filter(id => (g.is(id, 'Land') ? lands >= 6 : lands < 3 && g.chars(id).mv > 2));
        add(bad, [], o.slice()); for (const id of o) add([id]); return list;
      }
      if (why === 'formation') { const t = byWorth(g, o, -1); add([], [t[0]]); return list; }
      const own = (id: number) => g.s.objs[id]?.ctrl === p;
      const sorted = LOW.test(why) ? byWorth(g, o, -1) : TAKE.test(why) ? [...byWorth(g, o.filter(id => !own(id))), ...byWorth(g, o.filter(own), -1)] : byWorth(g, o);
      if (LOW.test(why)) { add(sorted.slice(0, min)); if (min < max) add(sorted.slice(0, min + 1), sorted.slice(0, max)); }
      else { add(sorted.slice(0, max)); if (min < max) add(sorted.slice(0, min)); }
      if (max === 1 || min === 1) for (const id of sorted) add([id]);
      else if (sorted.length > max) add([...sorted.slice(0, max - 1), sorted[max]], sorted.slice(1, max + 1));
      return list;
    }
    case 'attack': return [attackPlan(g, d), [], ...(o.length > 1 ? [o.map(id => ({ id, target: d.targets[0] }))] : [])];
    case 'block': return [blockPlan(g, d), []];
  }
}

/** One quick answer, used inside the bot's look-ahead. */
export function policy(g: Game, d: Decision): any {
  if (d.type === 'priority') return { type: 'pass' };
  return candidates(g, d, 1)[0];
}

/** The same, but in its own main phase it also plays a land and its most expensive spells, as a person would. */
export function develop(g: Game, d: Decision): any {
  if (d.type !== 'priority') return policy(g, d);
  const s = g.s, p = g.decider(d.player); if (s.active !== p || s.stack.length || (s.step !== 'main1' && s.step !== 'main2')) return { type: 'pass' };
  let best: any, top = 0;
  for (const a of d.options as any[]) {
    if (a.type === 'pass' || a.type === 'activate' || a.id === undefined) continue;
    const ch = g.chars(a.id), v = ch.types.includes('Land') ? 100 : s.objs[a.id].zone !== 'hand' ? 0 : ch.mv + (ch.types.includes('Creature') ? 0.5 : 0.1);
    if (v > top) { top = v; best = a; }
  }
  return best ?? { type: 'pass' };
}

function mulligan(g: Game, p: number, taken: number): boolean {
  const hand = g.s.zones.hand[p], lands = hand.filter(id => g.is(id, 'Land')).length;
  if (taken >= 2) return false;
  const cheap = hand.filter(id => !g.is(id, 'Land') && g.chars(id).mv <= 3).length;
  return lands < 2 || lands > 5 || (lands === 2 && cheap < 2);
}

// ---- combat ----

const strikesFirst = (k: Record<string, number>) => !!(k['first strike'] || k['double strike']);
const force = (g: Game, id: number) => { const c = g.chars(id); return Math.max(0, c.power) * (c.kw['double strike'] ? 2 : 1); };
const left = (g: Game, id: number) => g.chars(id).toughness - (g.s.objs[id].damage ?? 0);
/** What happens when these two fight: [attacker dies, blocker dies]. */
function fight(g: Game, a: number, b: number): [boolean, boolean] {
  const x = g.chars(a), y = g.chars(b);
  const kills = (m: typeof x, n: number, h: typeof x) => !h.kw.indestructible && m.power > 0 && (m.power * (m.kw['double strike'] ? 2 : 1) >= n || !!m.kw.deathtouch);
  let aDies = kills(y, left(g, a), x), bDies = kills(x, left(g, b), y);
  if (aDies && bDies) { if (strikesFirst(x.kw) && !strikesFirst(y.kw) && (x.power >= left(g, b) || x.kw.deathtouch)) aDies = false; else if (strikesFirst(y.kw) && !strikesFirst(x.kw) && (y.power >= left(g, a) || y.kw.deathtouch)) bDies = false; }
  return [aDies, bDies];
}

/** Block where it pays; when facing a lethal attack, block whatever it takes. */
export function blockPlan(g: Game, d: Decision): Block[] {
  const p = d.player, free = new Map<number, number[]>((d.options as any[]).map(x => [x.id, x.can]));
  const blocks: Block[] = [], attackers = g.s.attackers.map(a => a.id).sort((a, b) => force(g, b) - force(g, a));
  let coming = g.s.attackers.reduce((n, a) => n + ('p' in a.target && a.target.p === p ? force(g, a.id) : 0), 0);
  const life = g.s.players[p].life, take = (id: number, a: number) => { blocks.push({ id, attacker: a }); free.delete(id); };
  const open = new Set(attackers);
  for (const a of attackers) {
    if (g.kw(a, 'menace')) continue;
    let best: number | undefined, top = 0;
    for (const [id, can] of free) {
      if (!can.includes(a)) continue;
      const [aDies, bDies] = fight(g, a, id), v = (aDies ? worth(g, a) : 0) - (bDies ? worth(g, id) : 0) + force(g, a) * (life <= coming * 2 ? 0.5 : 0.15);
      if (v > top + 1e-9) { top = v; best = id; }
    }
    if (best !== undefined) { take(best, a); open.delete(a); coming -= g.kw(a, 'trample') ? Math.min(force(g, a), left(g, best)) : force(g, a); }
  }
  if (coming >= life) for (const a of open) {
    if (coming < life) break;
    const can = [...free].filter(([, c]) => c.includes(a)).map(x => x[0]), need = g.kw(a, 'menace') ? 2 : 1;
    if (can.length < need) continue;
    for (const id of byWorth(g, can, -1).slice(0, need)) take(id, a);
    coming -= force(g, a);
  }
  return blocks;
}

/** Attack with what gets through or wins its fights, and with everything when that is lethal. */
export function attackPlan(g: Game, d: Decision): Attack[] {
  const p = d.player, foe = 1 - p, target = d.targets[0], all = d.options as number[];
  const walls = g.controls(foe).filter(id => g.is(id, 'Creature') && !g.s.objs[id].tapped);
  const can = (b: number, a: number) => { const x = g.chars(a).kw, y = g.chars(b).kw; return !x['cant be blocked'] && !(x.flying && !y.flying && !y.reach); };
  const power = all.reduce((n, id) => n + force(g, id), 0), loose = all.map(id => force(g, id)).sort((a, b) => a - b).slice(0, Math.max(0, all.length - walls.length)).reduce((a, b) => a + b, 0);
  if (loose >= g.s.players[foe].life || (!walls.length && power > 0)) return all.map(id => ({ id, target }));
  // Keep enough at home not to die next turn.
  const threat = g.controls(foe).filter(id => g.is(id, 'Creature')).reduce((n, id) => n + force(g, id), 0);
  const out = all.filter(id => {
    if (!g.chars(id).power) return false;
    const stops = walls.filter(b => can(b, id));
    return stops.every(b => { const [aDies, bDies] = fight(g, id, b); return !aDies || (bDies && worth(g, b) >= worth(g, id)); });
  });
  const safe = threat >= g.s.players[p].life ? out.filter(id => g.kw(id, 'vigilance')) : out;
  return safe.map(id => ({ id, target }));
}
