import { fix, rule, stat, trig } from './script.ts';
/** The Questing Role: a Role with everything Questing Beast does. */
export const KEYWORD_ROLES = () => fix('Questing Role', {
  "Enchanted creature can't be blocked": stat({ ref: 'attached' }, { grant: [rule('cantBeBlockedBy', { f: { pow: ['<=', 2] } }, { affects: { ref: 'this' } })] }),
  'Combat damage that would be dealt': rule('cantPrevent'),
  'Whenever enchanted creature deals': trig('combatDamagePlayer', { attached: true }, [{ op: 'damage', src: 'attached', n: { v: 'n' }, to: 'target0' }], { targets: [{ f: { all: ['Planeswalker'], ctrl: 'opp' } }] }),
});
