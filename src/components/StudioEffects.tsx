'use client';

import { useEffect } from 'react';

/*
  The studio's two small touches, mounted once in the layout:
  - paint-in reveals: anything with class `reveal` is brushed in from a blurred
    wash the first time it scrolls into view;
  - tilting cards: `.card-hang` cards lean toward the pointer, with a soft sheen
    where the light would catch them.
  Both are skipped for people who ask for reduced motion.
*/
export default function StudioEffects() {
  useEffect(() => {
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const finePointer = window.matchMedia('(pointer: fine)').matches;
    const cleanups: Array<() => void> = [];

    // ---- paint-in reveals ------------------------------------------------
    if (!reduceMotion && 'IntersectionObserver' in window) {
      document.documentElement.classList.add('js-reveal');
      const io = new IntersectionObserver(
        entries => {
          for (const e of entries) {
            if (e.isIntersecting) {
              e.target.classList.add('is-in');
              io.unobserve(e.target);
            }
          }
        },
        { rootMargin: '0px 0px -8% 0px', threshold: 0.08 },
      );
      const watch = (root: ParentNode) => root.querySelectorAll('.reveal:not(.is-in)').forEach(el => io.observe(el));
      watch(document);
      // Pages load their cards after the first render; pick those up too.
      const mo = new MutationObserver(muts => {
        for (const m of muts) {
          m.addedNodes.forEach(n => {
            if (n instanceof HTMLElement) {
              if (n.classList.contains('reveal')) io.observe(n);
              watch(n);
            }
          });
        }
      });
      mo.observe(document.body, { childList: true, subtree: true });
      cleanups.push(() => {
        io.disconnect();
        mo.disconnect();
        document.documentElement.classList.remove('js-reveal');
      });
    }

    if (reduceMotion || !finePointer) {
      return () => cleanups.forEach(f => f());
    }

    // ---- tilting cards ---------------------------------------------------
    let tilted: HTMLElement | null = null;
    const onTiltMove = (e: PointerEvent) => {
      const el = (e.target as Element | null)?.closest?.('.card-hang') as HTMLElement | null;
      if (tilted && tilted !== el) {
        tilted.style.removeProperty('--rx');
        tilted.style.removeProperty('--ry');
        tilted = null;
      }
      if (!el) return;
      const r = el.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width;
      const y = (e.clientY - r.top) / r.height;
      el.style.setProperty('--rx', `${(0.5 - y) * 9}deg`);
      el.style.setProperty('--ry', `${(x - 0.5) * 11}deg`);
      el.style.setProperty('--mx', `${x * 100}%`);
      el.style.setProperty('--my', `${y * 100}%`);
      tilted = el;
    };
    document.addEventListener('pointermove', onTiltMove, { passive: true });
    cleanups.push(() => document.removeEventListener('pointermove', onTiltMove));

    return () => cleanups.forEach(f => f());
  }, []);

  return null;
}
