// Plays by choosing any legal answer at random. Used to shake out crashes.
import type { Decision } from '../engine/types.ts';

export function randomAnswer(d: Decision, rnd: () => number): any {
  const int = (n: number) => Math.floor(rnd() * n);
  const some = <T>(list: T[], min: number, max: number): T[] => {
    const left = [...list], out: T[] = [], n = min + int(Math.max(0, Math.min(max, list.length) - min) + 1);
    while (out.length < n && left.length) out.push(...left.splice(int(left.length), 1));
    return out;
  };
  const o = d.options ?? [];
  switch (d.type) {
    case 'priority': { const real = o.filter(a => a.type !== 'pass'); return real.length && rnd() < 0.7 ? real[int(real.length)] : { type: 'pass' }; }
    case 'yesno': return d.why === 'mulligan' ? rnd() < 0.05 : rnd() < 0.5;
    case 'number': return d.min! + int(Math.min(d.max!, d.min! + 8) - d.min! + 1);
    case 'option': return int(o.length);
    case 'choose': case 'targets': return some(o, d.min ?? 0, d.max ?? o.length);
    case 'order': return some(o, o.length, o.length);
    case 'divide': {
      if (d.suggested) return d.suggested;
      const parts = o.map(() => 1); let left = d.total - o.length;
      while (left-- > 0) parts[int(parts.length)]++;
      return parts;
    }
    case 'attack': return o.filter(() => rnd() < 0.6).map(id => ({ id, target: d.targets[int(d.targets.length)] }));
    case 'block': return o.filter(() => rnd() < 0.5).map((x: any) => ({ id: x.id, attacker: x.can[int(x.can.length)] }));
    case 'text': return 'hello';
  }
}
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
