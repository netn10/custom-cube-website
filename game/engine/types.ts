// The data format shared by the engine, the rules-text compiler and the bots.
// Everything stored in State is plain data, so a game can be copied at any time.
import type { Unit } from './mana.ts';

export type Zone = 'library' | 'hand' | 'battlefield' | 'graveyard' | 'exile' | 'stack' | 'command' | 'outside' | 'gone';
export type Cmp = '<=' | '>=' | '=' | '<' | '>' | 'odd' | 'even';

/** A number that may have to be worked out from the game. */
export type Amt =
  | number
  | { v: string; of?: Ref; mul?: number; add?: number; half?: 'up' | 'down' }  // named value: 'x', 'power', 'devotion:U'...
  | { count: Filter; mul?: number; add?: number }
  | { fn: string; mul?: number; add?: number };                                // scripted

/** Something an effect points at: 'this', 'you', 'target0', 'it', 'event.obj'... */
export type Ref = string;

/** Which objects an effect is about. Every field given must match. */
export interface Filter {
  t?: string[];            // any of these types, subtypes or supertypes
  all?: string[];          // all of these
  not?: string[];          // none of these
  ctrl?: 'you' | 'opp';
  owner?: 'you' | 'opp';
  other?: boolean;         // not the source itself
  kw?: string;
  nokw?: string;
  c?: string;              // has any of these colours
  noc?: string;            // has none of these colours
  ncolors?: [Cmp, number];
  mv?: [Cmp, Amt];
  pow?: [Cmp, Amt];
  tou?: [Cmp, Amt];
  token?: boolean;
  custom?: boolean;
  flavor?: boolean;
  tapped?: boolean;
  attacking?: boolean;
  blocking?: boolean;
  counter?: string;        // has one of these counters ('any' for any kind)
  name?: string;
  attachedTo?: Ref;
  text?: string;           // rules text contains this
  any?: Filter[];          // at least one of these matches
  ref?: Ref;               // is exactly this object
  fn?: string;             // scripted test
  zone?: Zone;             // where to look; battlefield when left out
}

export interface TargetSpec {
  f: Filter;
  player?: 'any' | 'opp' | 'you';  // may (also) be a player
  objects?: boolean;               // false: only players
  min?: Amt;                       // default 1
  max?: Amt;                       // default 1
  note?: string;                   // shown to the player
  divide?: Amt;                    // split this much among the targets
  zones?: Zone[];                  // look in several zones
}

/** One instruction. `op` picks the handler in effects.ts; the rest are its arguments. */
export interface Op { op: string; [arg: string]: any }

export interface CostSpec {
  mana?: string;
  tap?: boolean;
  untap?: boolean;
  life?: Amt;
  sac?: { f: Filter; n: Amt; any?: boolean };     // `any`: as many as you like
  sacThis?: boolean;
  discard?: { f?: Filter; n: Amt; random?: boolean };
  discardHand?: boolean;
  discardThis?: boolean;
  exileThis?: boolean;
  exileGy?: { f?: Filter; n: Amt; other?: boolean; mv?: number };
  counters?: { kind: string; n: Amt; from?: Filter };
  tapOthers?: { f: Filter; n?: number; power?: number };
  returnHand?: { f: Filter; n: Amt };
  exileHand?: { f: Filter; n: number };
  reveal?: boolean;
  loyalty?: Amt;
  fn?: string;
}

/** Changes to what an object is. Applied in the order the rules give. */
export interface Mod {
  setTypes?: string[];      // card types
  addTypes?: string[];
  removeTypes?: string[];
  setSubs?: string[];
  addSubs?: string[];
  allCreatureTypes?: boolean;
  removeSupers?: string[];
  addSupers?: string[];
  setColors?: string;
  addColors?: string;
  setName?: string;
  loseAll?: boolean;
  lose?: string[];          // keywords
  kw?: Record<string, number>;
  grant?: Ab[];
  setPT?: [Amt | null, Amt | null];
  pt?: [Amt, Amt];
  doublePower?: boolean;
  controller?: number;
  fn?: string;
}

export interface Condition { [kind: string]: any }

/** An ability. `k` says which kind it is. */
export interface Ab {
  k: 'spell' | 'act' | 'trig' | 'static' | 'kw';
  text?: string;
  key?: string;              // identifies it for once-per-turn limits
  zone?: Zone;               // works from here instead of the battlefield
  // spell, act, trig
  targets?: TargetSpec[];
  do?: Op[];
  modes?: { text: string; targets?: TargetSpec[]; do: Op[] }[];
  choose?: { min: Amt; max: Amt; repeat?: boolean };
  // act
  cost?: CostSpec;
  sorcery?: boolean;
  mana?: boolean;
  limit?: 'turn' | 'game' | number;
  loyalty?: boolean;
  anyPlayer?: boolean;
  // trig
  on?: string;
  when?: Condition;          // about the event
  iff?: Condition;           // "if" condition, checked again on resolution
  optional?: boolean;
  // static
  affects?: Filter;
  mod?: Mod;
  cda?: boolean;             // defines this card's own power/toughness everywhere
  rule?: string;             // a rules change, looked up by name
  args?: any;
  // kw
  kw?: string;
  n?: Amt;
  kwCost?: CostSpec;
}

/** What is printed on one face of a card. */
export interface Def {
  key: string;
  name: string;
  cost: string;
  supers: string[];
  types: string[];
  subs: string[];
  text: string;
  power?: string;
  toughness?: string;
  loyalty?: number;
  colors: string;
  custom: boolean;
  flavor: boolean;
  image?: string;
  abilities: Ab[];
  back?: string;             // def key of the other face
  parts?: Def[];             // split halves, doors, adventure
  token?: boolean;
  isBack?: boolean;
  problems?: string[];       // text that could not be compiled
}

/** What an object currently is, after every effect. */
export interface Chars {
  name: string;
  names: string[];
  cost: string;
  mv: number;
  colors: string;
  supers: string[];
  types: string[];
  subs: string[];
  everyCreatureType: boolean;
  abilities: Ab[];
  kw: Record<string, number>;
  power: number;
  toughness: number;
  custom: boolean;
  flavor: boolean;
  text: string;
  printed: boolean;          // has printed power and toughness
}

export interface Obj {
  id: number;
  card: number;              // stays the same when the card changes zones
  defs: string[];            // what it is now; more than one when creatures are combined
  orig: string;              // the printed card, front face
  under?: { card: number; orig: string; owner: number; token?: boolean }[]; // cards combined into this one
  owner: number;
  ctrl: number;
  ctrl0?: number;            // controller before control-changing effects
  zone: Zone;
  ts: number;                // timestamp, for ordering effects
  token?: boolean;
  isCopy?: boolean;          // copy of a spell
  tapped?: boolean;
  since?: number;            // turn its controller got it
  damage?: number;
  deathtouched?: boolean;
  counters: Record<string, number>;
  on?: number;               // object it's attached to
  facedown?: string;         // 'cloak', 'manifest', 'exile'
  mods?: Mod[];              // copiable changes ("except it's 1/1")
  mem: Record<string, any>;  // linked cards, choices, X...
  seen?: number;             // bit per player who may look at it
  next?: number;             // the object it became after moving
  last?: Chars;              // how it looked when it left
  goneTurn?: number;
}

export interface Effect {
  id: number;
  ts: number;
  src: number;
  ctrl: number;
  until: 'eot' | 'eoc' | 'yourNext' | 'endYourNext' | 'game' | 'whileSrc' | 'whileObj';
  turn: number;
  objs?: number[];
  affects?: Filter;
  mod?: Mod;
  rule?: string;
  args?: any;
  trig?: Ab;                 // a triggered ability that isn't on any permanent
  once?: boolean;            // the triggered ability goes away after triggering
  x?: number;
  vars?: Record<string, any>;
}

export type TargetId = { o: number } | { p: number } | { s: number };  // object, player, ability on the stack

export interface StackItem {
  id: number;
  kind: 'spell' | 'ability';
  obj?: number;              // the spell
  src: number;               // source object
  ctrl: number;
  ab: Ab;
  x?: number;
  y?: number;
  targets: TargetId[][];
  divided?: number[];
  modes?: number[];
  part?: number[];           // chosen halves of a split card
  vars: Record<string, any>;
  trig?: boolean;
}

export interface PlayerState {
  life: number;
  poison: number;
  pool: Unit[];
  counters: Record<string, number>;   // debt, experiment...
  tax: number;                        // waiting for this player's next spell
  landsPlayed: number;
  lost?: string;
  maxHand: number;
  turn: Record<string, any>;          // things counted each turn
  lastTurn: Record<string, any>;
  game: Record<string, any>;          // speed, city's blessing, dungeon, companion...
  name: string;
}

export interface Trigger { ab: Ab; src: number; ctrl: number; ev: GameEvent; x?: number; vars?: Record<string, any> }

export interface GameEvent { e: string; obj?: number; p?: number; n?: number; [more: string]: any }

export interface State {
  rng: number;
  nextId: number;
  clock: number;
  turn: number;
  active: number;
  step: string;
  steps: string[];           // what is left of this turn
  extraTurns: number[];
  priority: number;
  passes: number;
  phaseStart: boolean;
  players: PlayerState[];
  objs: Record<number, Obj>;
  zones: Record<'library' | 'hand' | 'graveyard', number[][]>;
  battlefield: number[];
  exile: number[];
  command: number[];
  outside: number[][];
  stack: StackItem[];
  effects: Effect[];
  triggers: Trigger[];
  attackers: { id: number; target: TargetId; blockers: number[]; blocked?: boolean }[];
  daytime?: 'day' | 'night';
  monarch?: number;
  initiative?: number;
  winner?: number;           // -1 for a draw
  defs: Record<string, Def>; // cards made up during the game
  cube: string[];            // cards not in this game, for effects that use the cube
  log: string[];
}

/** A question for a player. The answer's shape depends on `type`. */
export interface Decision {
  type: 'priority' | 'choose' | 'yesno' | 'number' | 'option' | 'targets' | 'attack' | 'block' | 'order' | 'divide' | 'text';
  player: number;
  prompt: string;
  src?: number;
  options?: any[];
  min?: number;
  max?: number;
  [more: string]: any;
}

export type Gen<T = void> = Generator<Decision, T, any>;

/** What an effect knows while it runs. */
export interface Ctx {
  src: number;
  ctrl: number;
  x?: number;
  y?: number;
  targets?: TargetId[][];
  divided?: number[];
  ev?: GameEvent;
  vars: Record<string, any>;
  item?: StackItem;
}
