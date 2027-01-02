// Card definitions, and the scripted functions that cards refer to by name.
// Game state only ever stores names, never functions, so it can be copied.
import type { Ab, Ctx, Def, Gen, Mod, Obj, Chars } from './types.ts';
import { costColors } from './mana.ts';

export const defs = new Map<string, Def>();

type Game = any;
export const amountFns = new Map<string, (g: Game, ctx: Ctx) => number>();
export const filterFns = new Map<string, (g: Game, o: Obj, ctx: Ctx, ch: Chars) => boolean>();
export const effectFns = new Map<string, (g: Game, ctx: Ctx, args: any) => Gen<any>>();
export const modFns = new Map<string, (g: Game, o: Obj, ch: Chars, ctx: Ctx) => void>();

const SUPERS = ['Legendary', 'Basic', 'Snow', 'World', 'Token', 'Mono', 'Celestial'];
export const TYPES = ['Artifact', 'Battle', 'Conspiracy', 'Creature', 'Enchantment', 'Instant', 'Kindred', 'Land', 'Planeswalker', 'Sorcery'];
export const PERMANENT_TYPES = ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Land', 'Planeswalker'];
export const BASIC_LAND_TYPES: Record<string, string> = { Plains: 'W', Island: 'U', Swamp: 'B', Mountain: 'R', Forest: 'G' };

export function parseType(line: string): Pick<Def, 'supers' | 'types' | 'subs'> {
  const [left, right = ''] = line.split(/\s+[—–-]\s+/);
  const words = left.split(/\s+/).filter(Boolean);
  return {
    supers: words.filter(w => SUPERS.includes(w) && w !== 'Token'),
    types: words.filter(w => TYPES.includes(w)),
    subs: right.split(/\s+/).filter(Boolean),
  };
}

const LAND_COLOR: Record<string, string> = BASIC_LAND_TYPES;

/** The "{T}: Add" ability that comes with a basic land type. */
export function landAbility(type: string): Ab {
  const c = LAND_COLOR[type];
  return { k: 'act', mana: true, cost: { tap: true }, do: [{ op: 'mana', options: [[c]] }], text: `{T}: Add {${c}}.`, key: `land${c}` };
}

export interface RawCard {
  name: string; cost?: string; type: string; text?: string;
  power?: string; toughness?: string; loyalty?: number | string; colors?: string[];
  custom?: boolean; flavor?: boolean; image?: string;
}

export function makeDef(key: string, raw: RawCard, abilities: Ab[] = []): Def {
  const cost = raw.cost ?? '';
  return {
    key, name: raw.name, cost, ...parseType(raw.type), text: raw.text ?? '',
    power: raw.power, toughness: raw.toughness,
    loyalty: raw.loyalty === undefined ? undefined : Number(raw.loyalty),
    colors: [...new Set([...(raw.colors ?? []), ...costColors(cost)])].join(''),
    custom: !!raw.custom, flavor: !!raw.flavor, image: raw.image, abilities,
  };
}

export const mergeMods = (...mods: (Mod | undefined)[]): Mod[] => mods.filter((m): m is Mod => !!m);
