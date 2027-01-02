// More shared pieces: undoable attempts, piles, sagas and firebending.
import type { Ab, Amt, Ctx, Gen, Op } from '../engine/types.ts';
import { cloneState, type Game } from '../engine/game.ts';
import { Cancel } from '../engine/cast.ts';
import { trig } from './script.ts';

/** Do something that may turn out to be impossible. Returns whether it happened; if not, nothing changed. */
export function* attempt(g: Game, go: () => Gen<any>): Gen<boolean> {
  const save = cloneState(g.s), log = [...g.s.log];
  try { yield* go(); return true; } catch (e) {
    if (!(e instanceof Cancel)) throw e;
    save.log = log; g.s = save; g.touch();
    return false;
  }
}
/** One player splits cards into two piles, another chooses. Returns the chosen pile and the other one. */
export function* twoPiles(g: Game, ctx: Ctx, splitter: number, chooser: number, ids: number[], why: string, hidden = false): Gen<[number[], number[]]> {
  if (!ids.length) return [[], []];
  for (const id of ids) g.s.objs[id].seen = hidden ? 1 << splitter : 3;
  const a = yield* g.pick(splitter, ids, 0, ids.length, hidden ? 'Choose the cards for the face-up pile; the rest stay face down' : 'Choose the cards for the first pile; the rest form the second', ctx.src, 'split'), b = ids.filter(x => !a.includes(x));
  if (hidden) for (const id of a) g.s.objs[id].seen = 3;
  const show = (pile: number[], secret: boolean) => (secret ? `${pile.length} face-down card${pile.length === 1 ? '' : 's'}` : pile.map(id => g.chars(id).name).join(', ') || 'nothing');
  const i: number = yield { type: 'option', player: chooser, prompt: 'Choose a pile', options: [show(a, false), show(b, hidden)], src: ctx.src, why, piles: [a, b] };
  return i === 0 ? [a, b] : [b, a];
}
export const chapter = (n: number, ops: Op[], more: Partial<Ab> = {}): Ab => trig('lore', { self: true, n: ['=', n] }, ops, { args: { chapter: n }, ...more });
export const firebending = (n: Amt): Ab => trig('attacks', { self: true }, [{ op: 'mana', combo: 'R', n, tag: 'combat' }], { text: 'Firebending' });
/** "When you cast this spell": works while it is on the stack. */
export const SELF_CAST: Partial<Ab> = { zone: 'stack' };
