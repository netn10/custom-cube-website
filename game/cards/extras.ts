// Cards that aren't in the cube but that its cards can conjure.
import type { RawCard } from '../engine/lib.ts';
const mox = (name: string, c: string): RawCard => ({ name, cost: '{0}', type: 'Artifact', colors: [], text: `{T}: Add {${c}}.` });
export const extras: RawCard[] = [mox('Mox Pearl', 'W'), mox('Mox Sapphire', 'U'), mox('Mox Jet', 'B'), mox('Mox Ruby', 'R'), mox('Mox Emerald', 'G'),
  { name: 'Black Lotus', cost: '{0}', type: 'Artifact', text: '{T}, Sacrifice Black Lotus: Add three mana of any one color.' },
  { name: 'Sol Ring', cost: '{1}', type: 'Artifact', text: '{T}: Add {C}{C}.' },
  { name: 'Winter Orb', cost: '{2}', type: 'Artifact', text: "As long as Winter Orb is untapped, players can't untap more than one land during their untap steps." },
  { name: 'Ensnaring Bridge', cost: '{3}', type: 'Artifact', text: "Creatures with power greater than the number of cards in your hand can't attack." },
  { name: 'The One Ring', cost: '{4}', type: 'Legendary Artifact', text: 'Indestructible\nWhen The One Ring enters, if you cast it, you gain protection from everything until your next turn.\nAt the beginning of your upkeep, you lose 1 life for each burden counter on The One Ring.\n{T}: Put a burden counter on The One Ring, then draw a card for each burden counter on The One Ring.' },
  { name: 'Memory Jar', cost: '{5}', type: 'Artifact', text: '{T}, Sacrifice Memory Jar: Each player exiles all cards from their hand face down and draws seven cards. At the beginning of the next end step, each player discards their hand and returns to their hand each card they exiled this way.' },
  { name: 'Mindslaver', cost: '{6}', type: 'Legendary Artifact', text: '{4}, {T}, Sacrifice Mindslaver: You control target player during that player\'s next turn.' },
  { name: 'Platinum Angel', cost: '{7}', type: 'Artifact Creature — Angel', power: '4', toughness: '4', text: "Flying\nYou can't lose the game and your opponents can't win the game." }];
