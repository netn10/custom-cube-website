// Attacking, blocking and combat damage.
import type { Ctx, Gen, TargetId } from './types.ts';
import type { Game } from './game.ts';
import { amt, matches, sameTarget } from './query.ts';
import { parseCost } from './mana.ts';
import { NO_CHARS, payMana, solve } from './cast.ts';

export interface Attack { id: number; target: TargetId }
export interface Block { id: number; attacker: number }

export function attackTargets(g: Game, p: number): TargetId[] {
  const out: TargetId[] = [{ p: 1 - p }];
  for (const id of g.s.battlefield) {
    const o = g.s.objs[id];
    if (g.is(id, 'Planeswalker') && o.ctrl !== p) out.push({ o: id });
    else if (g.is(id, 'Battle') && (o.mem.protector !== p || g.is(id, 'Nexus') || g.is(id, 'Boss')) && !g.is(id, 'Struggle')) out.push({ o: id });
    else if (o.ctrl !== p && g.is(id, 'Creature') && g.rules('attackCreatures').length) out.push({ o: id });
  }
  return out;
}

export function canAttack(g: Game, id: number): boolean {
  const o = g.s.objs[id], ch = g.chars(id);
  if (!ch.types.includes('Creature') || o.tapped || ch.kw.defender || ch.kw['cant attack']) return false;
  if (o.since === g.s.turn && !ch.kw.haste) return false;
  return !g.rulesFor('cantAttack', id).length;
}

const mustAttack = (g: Game, id: number) => g.kw(id, 'must attack') > 0 || g.rulesFor('mustAttack', id).length > 0;

/** Generic mana to pay per creature for attacking or blocking this player. */
function toll(g: Game, against: number, kind: 'attack' | 'block'): number {
  let n = 0;
  for (const r of g.rules('respect')) if (r.ctrl === against) n += amt(g, r.args?.n ?? 1, g.ctxOf(r));
  if (kind === 'attack') for (const r of g.rules('attackToll')) if (r.ctrl === against) n += amt(g, r.args.n, g.ctxOf(r));
  return n;
}

function* payToll(g: Game, p: number, n: number): Gen<boolean> {
  if (!n) return true;
  const cost = parseCost(`{${n}}`);
  if (!solve(g, p, cost, {}, NO_CHARS, {})) return false;
  if (!(yield* g.confirm(p, `Pay {${n}} for these creatures?`, undefined, 'toll'))) return false;
  const paid = yield* payMana(g, p, cost, {}, NO_CHARS, {});
  g.emit({ e: 'paidForced', p, n: paid.length });
  return true;
}

export function* declareAttackers(g: Game): Gen {
  const s = g.s, p = s.active;
  const able = g.controls(p).filter(id => canAttack(g, id));
  const targets = attackTargets(g, p);
  if (!able.length) return;
  const must = able.filter(id => mustAttack(g, id));
  const tax = toll(g, 1 - p, 'attack');
  let attacks: Attack[] = (yield { type: 'attack', player: p, prompt: 'Declare attackers', options: able, targets, must, tax }) ?? [];
  attacks = attacks.filter((a, i) => able.includes(a.id) && targets.some(t => sameTarget(t, a.target)) && !('o' in a.target && a.target.o === a.id) && attacks.findIndex(b => b.id === a.id) === i);
  const owed = (a: Attack[]) => tax * a.filter(x => 'p' in x.target).length;
  if (!owed(attacks)) for (const id of must) if (!attacks.some(a => a.id === id)) { if (!tax) attacks.push({ id, target: targets[0] }); }
  if (owed(attacks) && !(yield* payToll(g, p, owed(attacks)))) attacks = attacks.filter(a => !('p' in a.target));
  if (!attacks.length) return;

  for (const a of attacks) s.attackers.push({ ...a, blockers: [] });
  for (const a of attacks) if (!g.kw(a.id, 'vigilance')) g.tap(a.id);
  s.players[p].turn.attacked = true;
  g.touch();
  g.log(`${g.who(p)} attacks with ${attacks.map(a => g.chars(a.id).name).join(', ')}`);
  for (const a of attacks) { s.objs[a.id].mem.attackedTurn = s.turn; g.emit({ e: 'attacks', obj: a.id, p, target: a.target, alone: attacks.length === 1 }); }
  if (attacks.length === 1) g.emit({ e: 'attackAlone', obj: attacks[0].id, p });
  g.emit({ e: 'attackWith', p, n: attacks.length, objs: attacks.map(a => a.id) });
}

export function canBlock(g: Game, id: number, attacker: number): boolean {
  const o = g.s.objs[id], b = g.chars(id), a = g.chars(attacker);
  if (!b.types.includes('Creature') || o.tapped || b.kw['cant block'] || b.kw.decayed) return false;
  if (a.kw['cant be blocked']) return false;
  if (a.kw.flying && !b.kw.flying && !b.kw.reach) return false;
  if (a.kw.skulk && b.power > a.power) return false;
  if (g.rulesFor('cantBlock', id).length) return false;
  const ctx: Ctx = { src: attacker, ctrl: g.s.objs[attacker].ctrl, vars: {} };
  if (g.rulesFor('cantBeBlockedBy', attacker).some(r => matches(g, o, r.args.f, ctx))) return false;
  return !g.protectedFrom({ o: attacker }, o);
}

export function* declareBlockers(g: Game): Gen {
  const s = g.s, p = 1 - s.active;
  const options = g.controls(p).map(id => ({ id, can: s.attackers.filter(a => canBlock(g, id, a.id)).map(a => a.id) })).filter(x => x.can.length);
  if (options.length) {
    const tax = toll(g, s.active, 'block');
    const must = options.filter(x => x.can.some(a => g.rulesFor('lure', a).length)).map(x => x.id);
    let blocks: Block[] = (yield { type: 'block', player: p, prompt: 'Declare blockers', options, must, tax }) ?? [];
    blocks = blocks.filter((b, i) => options.find(x => x.id === b.id)?.can.includes(b.attacker) && blocks.findIndex(c => c.id === b.id) === i);
    for (const id of must) if (!blocks.some(b => b.id === id)) blocks.push({ id, attacker: options.find(x => x.id === id)!.can.find(a => g.rulesFor('lure', a).length)! });
    // Menace needs two blockers.
    blocks = blocks.filter(b => !g.kw(b.attacker, 'menace') || blocks.filter(c => c.attacker === b.attacker).length >= 2);
    if (tax && blocks.length && !(yield* payToll(g, p, tax * blocks.length))) blocks = [];
    for (const b of blocks) s.attackers.find(a => a.id === b.attacker)!.blockers.push(b.id);
    g.touch();
    if (blocks.length) g.log(`${g.who(p)} blocks with ${blocks.map(b => `${g.chars(b.id).name} (${g.chars(b.attacker).name})`).join(', ')}`);
    for (const b of blocks) g.emit({ e: 'blocks', obj: b.id, p, attacker: b.attacker });
  }
  for (const a of s.attackers) { a.blocked = a.blockers.length > 0; g.emit({ e: a.blocked ? 'becomesBlocked' : 'unblocked', obj: a.id, p: s.active }); }
}

/** How often a creature deals damage in the first-strike step and in the normal one. */
function strikes(g: Game, id: number, step: string): number {
  const ch = g.chars(id);
  const bySpeed = g.rulesFor('strikesBySpeed', id).length ? g.s.players[g.s.objs[id].ctrl].game.speed ?? 0 : 0;
  if (bySpeed) return step === 'firstDamage' ? Math.max(1, bySpeed - 1) : bySpeed >= 2 ? 1 : 0;
  if (ch.kw['double strike']) return 1;
  return (step === 'firstDamage') === !!ch.kw['first strike'] ? 1 : 0;
}

export function combatPower(g: Game, id: number): number {
  const ch = g.chars(id);
  if (ch.subs.includes('Boss')) return g.s.objs[id].counters.defense ?? 0;
  return Math.max(0, g.rulesFor('byToughness', id).length ? ch.toughness : ch.power);
}

export function* dealDamage(g: Game, step: string): Gen {
  const s = g.s;
  const fighters = s.attackers.flatMap(a => [a.id, ...a.blockers]).filter(id => s.objs[id].zone === 'battlefield');
  const rounds = Math.max(0, ...fighters.map(id => strikes(g, id, step)));
  for (let round = 0; round < rounds; round++) {
    const hits: { src: number; to: TargetId; n: number }[] = [];
    for (const a of s.attackers) {
      const here = s.objs[a.id].zone === 'battlefield';
      const blockers = a.blockers.filter(b => s.objs[b].zone === 'battlefield');
      if (here && strikes(g, a.id, step) > round) hits.push(...(yield* assign(g, a, blockers)));
      for (const b of blockers) if (here && strikes(g, b, step) > round) hits.push({ src: b, to: { o: a.id }, n: combatPower(g, b) });
    }
    yield* g.damage(hits, true);
    if (round + 1 < rounds) yield* g.stateBased();
    if (g.over) return;
  }
}

function* assign(g: Game, a: { id: number; target: TargetId; blocked?: boolean }, blockers: number[]): Gen<{ src: number; to: TargetId; n: number }[]> {
  const power = combatPower(g, a.id), ch = g.chars(a.id), ctrl = g.s.objs[a.id].ctrl;
  const alive = 'p' in a.target || ('o' in a.target && g.s.objs[a.target.o].zone === 'battlefield');
  if (power <= 0) return [];
  if (!a.blocked) return alive ? [{ src: a.id, to: a.target, n: power }] : [];
  const need = blockers.map(b => Math.max(0, ch.kw.deathtouch ? Math.min(1, g.lethal(b)) : g.lethal(b)));
  const spare = power - need.reduce((x, y) => x + y, 0);
  const through = ch.kw.trample && alive;
  if (!blockers.length) return through ? [{ src: a.id, to: a.target, n: power }] : [];
  if (blockers.length === 1) {
    const over = through ? Math.max(0, spare) : 0;
    return [{ src: a.id, to: { o: blockers[0] }, n: power - over }, ...(over ? [{ src: a.id, to: a.target, n: over }] : [])];
  }
  // Kill blockers in order by default; the attacker may divide it differently.
  let left = power;
  const suggested = need.map(n => { const k = Math.min(n, left); left -= k; return k; });
  if (!through) suggested[suggested.length - 1] += left;
  const over = through ? left : 0;
  const options: TargetId[] = blockers.map(o => ({ o }));
  const parts: number[] = (yield { type: 'divide', player: ctrl, prompt: `Divide ${power - over} damage from ${ch.name}`, options, total: power - over, suggested, src: a.id, combat: true }) ?? suggested;
  const ok = parts.length === options.length && parts.every(n => n >= 0) && parts.reduce((x, y) => x + y, 0) === power - over;
  return [...options.map((to, i) => ({ src: a.id, to, n: (ok ? parts : suggested)[i] })), ...(over ? [{ src: a.id, to: a.target, n: over }] : [])];
}
