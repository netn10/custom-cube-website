// Hand-written cards. A script usually fixes single lines and leaves the rest of the card to the compiler.
import type { Ab, CostSpec, Filter, Mod, Op, TargetSpec } from '../engine/types.ts';
import { patches } from '../engine/compile.ts';

/**
 * `lines`: start of a line (after normalize, so the card's own name is ~) -> easier wording, or its abilities.
 * `abilities` replaces the whole card.
 */
export interface Script { lines?: Record<string, string | Ab | Ab[]>; abilities?: Ab[]; used?: Set<string> }
export const scripts = new Map<string, Script>();
export const script = (name: string, s: Script) => { if (scripts.has(name)) throw new Error(`Two scripts for ${name}`); scripts.set(name, s); };
/** Fix one line of a card, or all of a spell's instructions. */
export const fix = (name: string, lines: Script['lines']) => script(name, { lines });

/** Put a script's changes into the text. Modes of a charm belong to the line above them. */
export function patch(name: string, text: string): string {
  const s = scripts.get(name);
  if (!s?.lines) return text;
  return text.split('\n').map(l => {
    const key = Object.keys(s.lines!).find(k => l.startsWith(k));
    if (key === undefined) return l;
    (s.used ??= new Set()).add(key);
    const to = s.lines![key];
    if (typeof to === 'string') return to;
    const id = `§${patches.size}`;
    patches.set(id, [to].flat().map(a => ({ text: l, ...a })));
    return l.startsWith('•') ? `• ${id}` : id;
  }).filter(Boolean).join('\n');
}

// Short ways to write abilities.
export const trig = (on: string, when: any, ops: Op[], more: Partial<Ab> = {}): Ab => ({ k: 'trig', on, when, do: ops, ...more });
export const act = (cost: CostSpec, ops: Op[], more: Partial<Ab> = {}): Ab => ({ k: 'act', cost, do: ops, ...more });
export const stat = (affects: Filter, mod: Mod, more: Partial<Ab> = {}): Ab => ({ k: 'static', affects, mod, ...more });
export const rule = (name: string, args: any = {}, more: Partial<Ab> = {}): Ab => ({ k: 'static', rule: name, args, ...more });
export const spell = (targets: TargetSpec[], ops: Op[]): Ab => ({ k: 'spell', targets, do: ops });
export const charm = (...modes: [string, TargetSpec[], Op[]][]): Ab => ({ k: 'spell', modes: modes.map(([text, targets, ops]) => ({ text, targets, do: ops })), choose: { min: 1, max: 1 } });
export const ETB = { self: true };
export const MY = (...all: string[]): Filter => ({ all, ctrl: 'you' });
export const THEIR = (...all: string[]): Filter => ({ all, ctrl: 'opp' });
export const PLAYER: TargetSpec = { f: {}, player: 'any', objects: false }, OPPONENT: TargetSpec = { f: {}, player: 'opp', objects: false };
/** A Vehicle as big as your team. */
export const CHARIOT = { name: 'Chariot', type: 'Artifact — Vehicle', colors: ['G', 'W'], power: '0', toughness: '0', abilities: [act({ tapOthers: { f: { all: ['Creature'] }, power: 1 } }, [{ op: 'crew' }], { key: 'crew', text: 'Crew 1' }),
  { k: 'static', cda: true, mod: { setPT: [{ count: MY('Creature') }, { count: MY('Creature') }] }, text: "This token's power and toughness are each equal to the number of creatures you control." } as Ab] };
/** Crews and saddles as if it were stronger. */
export const PILOT = { name: 'Pilot', type: 'Creature — Pilot', colors: [], power: '1', toughness: '1', abilities: [rule('crewBonus', { n: 2 }, { affects: { ref: 'this' }, text: 'This token saddles Mounts and crews Vehicles as though its power were 2 greater.' })] };
export const ANY: TargetSpec = { f: { t: ['Creature', 'Planeswalker', 'Battle'] }, player: 'any' };
/** "Target player reveals their hand. You choose a card from it." The card is `taken`. */
export const peek = (f: Filter, may = false): Op[] => [{ op: 'call', fn: 'revealHand', args: { who: 'targetP0' } }, { op: 'pick', from: 'hand_', f: { ...f, zone: 'hand' }, n: 1, may, as: 'taken', prompt: 'Choose a card', why: 'take' }];
export const YARD = (...all: string[]): Filter => ({ all, zone: 'graveyard', owner: 'you' });
