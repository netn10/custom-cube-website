// Works out what every object currently is, by applying continuous effects in
// the order the rules give: copies, control, types, colours, abilities, then
// power and toughness.
import type { Ab, Chars, Ctx, Def, Mod, Obj } from './types.ts';
import type { Game } from './game.ts';
import { amt, hasType, holds, lookup, matches } from './query.ts';
import { BASIC_LAND_TYPES, landAbility, modFns } from './lib.ts';
import { counterAbilities, keywordAbilities } from './keywords.ts';
import { manaValue } from './mana.ts';

const CIPHER: Ab = { k: 'trig', key: 'cipher', text: 'Cast a copy of the encoded card', on: 'combatDamagePlayer', when: { self: true }, do: [{ op: 'castEncoded' }] };

/** An ability that is active right now, and who it belongs to. */
export interface Active { ab: Ab; src: number; ctrl: number; args?: any; x?: number; vars?: Record<string, any>; effect?: number }

export interface Snapshot {
  chars: Map<number, Chars>;
  rules: Map<string, Active[]>;
  trigs: Map<string, Active[]>;
}

const uniq = <T>(xs: T[]) => [...new Set(xs)];
const number = (s: string | undefined) => (s !== undefined && /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : 0);

/** What is printed on it, before any effects. Combined creatures add their parts together. */
export function printed(g: Game, o: Obj): Chars {
  if (o.facedown && o.zone === 'battlefield') {
    const ch = blank();
    Object.assign(ch, { types: ['Creature'], power: 2, toughness: 2, printed: true });
    if (o.facedown === 'cloak') ch.abilities.push({ k: 'kw', kw: 'ward', kwCost: { mana: '{2}' } });
    return ch;
  }
  const parts = o.defs.map(key => g.def(key));
  const ch = fromDef(parts[0]);
  for (const d of parts.slice(1)) {
    const more = fromDef(d);
    ch.names.push(...more.names);
    ch.cost += more.cost;
    ch.colors += more.colors;
    ch.text += '\n' + more.text;
    ch.supers = uniq([...ch.supers, ...more.supers]);
    ch.types = uniq([...ch.types, ...more.types]);
    ch.subs = uniq([...ch.subs, ...more.subs]);
    ch.abilities = [...ch.abilities, ...more.abilities];
    ch.power += more.power;
    ch.toughness += more.toughness;
    ch.printed ||= more.printed;
  }
  const spell = o.zone === 'stack' || o.zone === 'battlefield';
  ch.mv = o.defs.reduce((n, key) => n + valueOf(g.def(key), o, spell), 0);
  ch.colors = uniq([...ch.colors]).join('');
  for (const m of o.mods ?? []) applyAll(g, o, ch, m, { src: o.id, ctrl: o.ctrl, vars: {} });
  return ch;
}

function valueOf(d: Def, o: Obj, spell: boolean): number {
  if (d.isBack && d.back) return manaValue(d.cost || o.mem.frontCost || '');
  return manaValue(d.cost, spell ? o.mem.x ?? 0 : 0, spell ? o.mem.y ?? 0 : 0);
}

function blank(): Chars {
  return { name: '', names: [], cost: '', mv: 0, colors: '', supers: [], types: [], subs: [], everyCreatureType: false,
    abilities: [], kw: {}, power: 0, toughness: 0, custom: false, flavor: false, text: '', printed: false };
}

function fromDef(d: Def): Chars {
  return { ...blank(), name: d.name, names: [d.name], cost: d.cost, colors: d.colors, supers: [...d.supers], types: [...d.types],
    subs: [...d.subs], abilities: [...d.abilities], power: number(d.power), toughness: number(d.toughness),
    custom: d.custom, flavor: d.flavor, text: d.text, printed: d.power !== undefined };
}

function applyTypes(ch: Chars, m: Mod) {
  const wasLand = ch.types.includes('Land');
  if (m.setTypes) { ch.types = [...m.setTypes]; if (!m.setSubs) ch.subs = ch.subs.filter(s => keepsSub(s, ch.types)); }
  if (m.removeTypes) { ch.types = ch.types.filter(t => !m.removeTypes!.includes(t)); ch.subs = ch.subs.filter(s => keepsSub(s, ch.types)); }
  if (m.addTypes) ch.types = uniq([...ch.types, ...m.addTypes]);
  if (m.setSubs) {
    ch.subs = [...m.setSubs];
    ch.everyCreatureType = false;
    // Becoming a basic land type replaces the land's abilities.
    if ((wasLand || m.setTypes?.includes('Land')) && m.setSubs.some(s => s in BASIC_LAND_TYPES)) { ch.abilities = []; ch.kw = {}; }
  }
  if (m.addSubs) ch.subs = uniq([...ch.subs, ...m.addSubs]);
  if (m.allCreatureTypes) ch.everyCreatureType = true;
  if (m.removeSupers) ch.supers = ch.supers.filter(s => !m.removeSupers!.includes(s));
  if (m.addSupers) ch.supers = uniq([...ch.supers, ...m.addSupers]);
  if (m.setName) { ch.name = m.setName; ch.names = [m.setName]; }
}

const SUB_TYPE: Record<string, string> = { Vehicle: 'Artifact', Equipment: 'Artifact', Extension: 'Artifact', Aura: 'Enchantment',
  Saga: 'Enchantment', Room: 'Enchantment', Class: 'Enchantment', Role: 'Enchantment', Clue: 'Artifact', Food: 'Artifact', Treasure: 'Artifact' };
function keepsSub(sub: string, types: string[]) {
  if (sub in BASIC_LAND_TYPES) return types.includes('Land');
  if (sub in SUB_TYPE) return types.includes(SUB_TYPE[sub]);
  return types.includes('Creature') || types.includes('Kindred');
}

function applyColors(ch: Chars, m: Mod) {
  if (m.setColors !== undefined) ch.colors = m.setColors;
  if (m.addColors) ch.colors = uniq([...ch.colors, ...m.addColors]).join('');
}

function applyAbilities(g: Game, o: Obj, ch: Chars, m: Mod, ctx: Ctx) {
  if (m.loseAll) { ch.abilities = []; ch.kw = {}; }
  for (const k of m.lose ?? []) { delete ch.kw[k]; ch.abilities = ch.abilities.filter(a => a.kw !== k); }
  for (const [k, n] of Object.entries(m.kw ?? {})) ch.kw[k] = (ch.kw[k] ?? 0) + n;
  if (m.grant) ch.abilities = [...ch.abilities, ...m.grant];
  if (m.fn) lookup(modFns, m.fn)(g, o, ch, ctx);
}

function applySetPT(g: Game, ch: Chars, m: Mod, ctx: Ctx) {
  if (!m.setPT) return;
  if (m.setPT[0] !== null) ch.power = amt(g, m.setPT[0], ctx);
  if (m.setPT[1] !== null) ch.toughness = amt(g, m.setPT[1], ctx);
  ch.printed = true;
}

function applyPT(g: Game, ch: Chars, m: Mod, ctx: Ctx) {
  if (m.pt) { ch.power += amt(g, m.pt[0], ctx); ch.toughness += amt(g, m.pt[1], ctx); }
  if (m.doublePower) ch.power *= 2;
}

function applyAll(g: Game, o: Obj, ch: Chars, m: Mod, ctx: Ctx) {
  applyTypes(ch, m); applyColors(ch, m); applyAbilities(g, o, ch, m, ctx); applySetPT(g, ch, m, ctx); applyPT(g, ch, m, ctx);
}

/** Basic land types bring their mana ability along. */
function addLandAbilities(ch: Chars) {
  if (!ch.types.includes('Land') || !ch.subs.some(s => s in BASIC_LAND_TYPES)) return;
  for (const [type, c] of Object.entries(BASIC_LAND_TYPES)) {
    if (hasType(ch, type) && !ch.abilities.some(a => a.key === `land${c}`)) ch.abilities = [...ch.abilities, landAbility(type)];
  }
}

/** Turn keyword abilities into the numbers and triggers the rest of the engine uses. */
function expandKeywords(ch: Chars) {
  for (const a of ch.abilities) if (a.k === 'kw' && a.kw) ch.kw[a.kw] = (ch.kw[a.kw] ?? 0) + (typeof a.n === 'number' ? a.n : 1);
  if (ch.kw.changeling) ch.everyCreatureType = true;
  if (ch.kw.devoid) ch.colors = '';
}

interface Running { mod: Mod; ctx: Ctx; ts: number; affects?: (o: Obj, ch: Chars) => boolean; ids?: number[] }

const inLayer: Record<string, (m: Mod) => boolean> = {
  control: m => m.controller !== undefined,
  types: m => !!(m.setTypes || m.addTypes || m.removeTypes || m.setSubs || m.addSubs || m.allCreatureTypes || m.removeSupers || m.addSupers || m.setName),
  colors: m => m.setColors !== undefined || !!m.addColors,
  abilities: m => !!(m.loseAll || m.lose || m.kw || m.grant || m.fn),
  set: m => !!m.setPT,
  change: m => !!(m.pt || m.doublePower),
};

export function compute(g: Game): Snapshot {
  const s = g.s;
  const snap: Snapshot = { chars: new Map(), rules: new Map(), trigs: new Map() };
  g.snap = snap; // amounts and filters below read the partly finished result

  const field = s.battlefield.map(id => s.objs[id]);
  for (const o of field) snap.chars.set(o.id, printed(g, o));

  const inCommand = s.command.map(id => s.objs[id]).filter(o => !s.players[o.owner].game.commanders?.includes(o.card)); // commanders do nothing there
  const running = new Map<string, Running>();
  const active = s.effects.filter(e => e.until !== 'whileSrc' || s.objs[e.src]?.zone === 'battlefield');
  for (const e of active) {
    if (!e.mod) continue;
    const ctx: Ctx = { src: e.src, ctrl: e.ctrl, x: e.x, vars: e.vars ?? {} };
    running.set(`e${e.id}`, { mod: e.mod, ctx, ts: e.ts, ids: e.objs, affects: e.affects && ((o, ch) => matches(g, o, e.affects!, ctx, ch)) });
  }
  const gather = () => {
    for (const o of [...field, ...inCommand]) {
      const ch = snap.chars.get(o.id) ?? offField(g, o, snap);
      ch.abilities.forEach((a, i) => {
        if (a.k !== 'static' || !a.mod || a.cda || (a.zone && a.zone !== o.zone) || offZone(a)) return;
        const key = `${o.id}:${a.key ?? i}:${i}`;
        if (running.has(key)) return;
        const ctx: Ctx = { src: o.id, ctrl: o.ctrl, vars: {} };
        if (!holds(g, a.iff, ctx)) return;
        running.set(key, { mod: a.mod, ctx, ts: o.ts, affects: (x, c) => (a.affects ? matches(g, x, a.affects, ctx, c) : x.id === o.id) });
      });
    }
  };

  const layer = (name: string, apply: (o: Obj, ch: Chars, r: Running) => void) => {
    gather();
    const active = [...running.values()].filter(r => inLayer[name](r.mod)).sort((a, b) => a.ts - b.ts);
    for (const r of active) {
      r.ids ??= field.filter(o => r.affects!(o, snap.chars.get(o.id)!)).map(o => o.id);
      for (const id of r.ids) {
        const ch = snap.chars.get(id);
        if (ch) apply(s.objs[id], ch, r);
      }
    }
  };

  // Control is stored on the object, because the rest of the game needs to react when it changes.
  const control = new Map(field.map(o => [o.id, o.ctrl0 ?? o.ctrl]));
  layer('control', (o, _ch, r) => { control.set(o.id, r.mod.controller === -1 ? r.ctx.ctrl : r.mod.controller!); });
  for (const [id, p] of control) if (s.objs[id].ctrl !== p) g.controlChanged(s.objs[id], p);

  layer('types', (_o, ch, r) => applyTypes(ch, r.mod));
  for (const o of field) addLandAbilities(snap.chars.get(o.id)!);
  layer('colors', (_o, ch, r) => applyColors(ch, r.mod));
  for (const o of field) expandKeywords(snap.chars.get(o.id)!);
  layer('abilities', (o, ch, r) => {
    applyAbilities(g, o, ch, r.mod, r.ctx);
    for (const a of r.mod.grant ?? []) if (a.k === 'kw' && a.kw) ch.kw[a.kw] = (ch.kw[a.kw] ?? 0) + (typeof a.n === 'number' ? a.n : 1);
    if (r.mod.kw?.changeling) ch.everyCreatureType = true;
  });
  for (const o of field) counterAbilities(o, snap.chars.get(o.id)!);
  shareAbilities(g, field, snap);

  for (const o of field) definePT(g, o, snap.chars.get(o.id)!);
  layer('set', (_o, ch, r) => applySetPT(g, ch, r.mod, r.ctx));
  for (const o of field) {
    const ch = snap.chars.get(o.id)!;
    const n = (o.counters['+1/+1'] ?? 0) - (o.counters['-1/-1'] ?? 0);
    ch.power += n; ch.toughness += n;
  }
  layer('change', (_o, ch, r) => applyPT(g, ch, r.mod, r.ctx));

  for (const o of field) {
    const ch = snap.chars.get(o.id)!;
    ch.abilities = [...ch.abilities, ...keywordAbilities(ch)];
    if (o.mem.encoded?.length) ch.abilities = [...ch.abilities, CIPHER];
    index(snap, o, ch);
  }
  for (const o of inCommand) index(snap, o, g.chars(o.id));
  for (const id of s.command) if (!inCommand.includes(s.objs[id])) indexOff(g, snap, s.objs[id]); // commanders, if they say so
  for (const zone of ['graveyard', 'hand'] as const) for (const list of s.zones[zone]) for (const id of list) indexOff(g, snap, s.objs[id]);
  for (const id of s.exile) indexOff(g, snap, s.objs[id]);
  for (const list of s.outside) for (const id of list) indexOff(g, snap, s.objs[id]);
  for (const it of s.stack) if (it.obj !== undefined) indexOff(g, snap, s.objs[it.obj]);
  for (const e of active) {
    const base = { src: e.src, ctrl: e.ctrl, x: e.x, vars: e.vars, effect: e.id };
    if (e.rule) push(snap.rules, e.rule, { ...base, ab: { k: 'static', rule: e.rule, args: e.args, affects: e.affects }, args: { ...e.args, objs: e.objs } });
    if (e.trig) push(snap.trigs, e.trig.on!, { ...base, ab: e.trig });
  }
  // Cards elsewhere may have been looked at before all the rules that change them were known.
  if (snap.rules.has('cardsAre') || snap.rules.has('spellsHave')) { const on = new Set(s.battlefield); for (const id of [...snap.chars.keys()]) if (!on.has(id)) snap.chars.delete(id); }
  return snap;
}

function push<T>(map: Map<string, T[]>, key: string, value: T) {
  const at = map.get(key);
  if (at) at.push(value); else map.set(key, [value]);
}

function index(snap: Snapshot, o: Obj, ch: Chars) {
  for (const ab of ch.abilities) {
    if (ab.zone && ab.zone !== o.zone) continue;
    if (ab.k === 'static' && ab.rule) push(snap.rules, ab.rule, { ab, src: o.id, ctrl: o.ctrl, args: ab.args });
    if (offZone(ab)) push(snap.rules, 'cardsAre', { ab: { ...ab, rule: 'cardsAre' }, src: o.id, ctrl: o.ctrl, args: { f: ab.affects, mod: ab.mod } });
    if (ab.k === 'trig') push(snap.trigs, ab.on!, { ab, src: o.id, ctrl: o.ctrl });
  }
}

/** "Cards in your graveyard have ..." changes cards that aren't on the battlefield. */
const offZone = (a: Ab) => a.k === 'static' && !!a.mod && !!a.affects?.zone && a.affects.zone !== 'battlefield';

/** Cards outside the battlefield only matter if they have an ability that works there. */
function indexOff(g: Game, snap: Snapshot, o: Obj) {
  if (!o.defs.some(key => g.def(key).abilities.some(a => a.zone === o.zone))) return;
  for (const ab of g.chars(o.id).abilities) {
    if (ab.zone !== o.zone) continue;
    if (ab.k === 'static' && ab.rule) push(snap.rules, ab.rule, { ab, src: o.id, ctrl: o.owner, args: ab.args });
    if (ab.k === 'trig') push(snap.trigs, ab.on!, { ab, src: o.id, ctrl: o.owner });
  }
}

function definePT(g: Game, o: Obj, ch: Chars) {
  for (const a of ch.abilities) if (a.cda && a.mod?.setPT) applySetPT(g, ch, a.mod, { src: o.id, ctrl: o.ctrl, vars: {} });
}

/** Unity and machine intelligence: permanents sharing their activated abilities. */
function shareAbilities(g: Game, field: Obj[], snap: Snapshot) {
  const share = (kw: string, type: string, givesTo: (token: boolean) => boolean) => {
    for (const p of [0, 1]) {
      const mine = field.filter(o => o.ctrl === p && snap.chars.get(o.id)!.types.includes(type));
      const givers = mine.filter(o => snap.chars.get(o.id)!.kw[kw] && !g.isToken(o));
      const given = new Map(givers.map(o => [o.id, snap.chars.get(o.id)!.abilities.filter(a => a.k === 'act')]));
      for (const o of mine) {
        if (!givesTo(g.isToken(o))) continue;
        const ch = snap.chars.get(o.id)!;
        for (const [id, abs] of given) if (id !== o.id) ch.abilities = [...ch.abilities, ...abs];
      }
    }
  };
  share('unity', 'Creature', token => token);
  share('machine intelligence', 'Artifact', token => !token);
}

/** A card that isn't on the battlefield: what's printed, plus effects that reach other zones. */
export function offField(g: Game, o: Obj, snap: Snapshot): Chars {
  const ch = printed(g, o);
  addLandAbilities(ch);
  expandKeywords(ch);
  snap.chars.set(o.id, ch);
  for (const r of snap.rules.get('cardsAre') ?? []) {
    const ctx: Ctx = { src: r.src, ctrl: r.ctrl, vars: {} };
    if (r.args.f.zone && r.args.f.zone !== o.zone) continue;
    if (!holds(g, r.ab.iff, ctx) || !matches(g, o, r.args.f, ctx, ch)) continue;
    applyAll(g, o, ch, r.args.mod, ctx);
    if (r.args.mod.kw?.changeling) ch.everyCreatureType = true;
  }
  for (const k of o.mem.kw ?? []) ch.kw[k] = 1;
  if (o.zone !== 'library') for (const r of snap.rules.get('spellsHave') ?? []) {
    const ctx: Ctx = { src: r.src, ctrl: r.ctrl, x: r.x, vars: r.vars ?? {} };
    if (!holds(g, r.ab.iff, ctx) || (r.args.objs ? !r.args.objs.includes(o.id) : !matches(g, o, r.ab.affects ?? {}, ctx, ch))) continue;
    for (const k of r.args.kw ?? []) ch.kw[k] = (ch.kw[k] ?? 0) + 1;
    if (r.args.grant) ch.abilities = [...ch.abilities, ...r.args.grant];
  }
  for (const e of g.s.effects) if (e.mod && e.objs?.includes(o.id)) applyAll(g, o, ch, e.mod, { src: e.src, ctrl: e.ctrl, x: e.x, vars: e.vars ?? {} });
  definePT(g, o, ch);
  return ch;
}
