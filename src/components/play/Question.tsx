'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { FullCard } from './Card';
import type { Ask, CardView } from './useGame';

const tidy = (s: string) => s.replace(/~/g, 'this');

/** Every question that isn't answered on the table itself: yes or no, a number, a list, cards, an order, a split. */
export function QuestionPanel({ ask, onAnswer, onLook, onUndo }: { onUndo?: () => void; ask: Ask; onAnswer: (a: any) => void; onLook: (c: CardView | null) => void }) {
  const [hidden, setHidden] = useState(false), [picks, setPicks] = useState<any[]>([]), [number, setNumber] = useState(ask.max ?? 0), [find, setFind] = useState('');
  const [parts, setParts] = useState<number[]>(() => ask.suggested ?? spread(ask.options?.length ?? 0, ask.total ?? 0));
  const src = ask.src !== undefined ? ask.cards[ask.src] : undefined, min = ask.min ?? 0, max = ask.max ?? ask.options?.length ?? 0, one = ask.type === 'choose' && max === 1 && min === 1;
  const names = useMemo(() => (ask.options ?? []).map((o, i) => tidy(String(ask.labels?.[i] ?? (typeof o === 'object' ? ask.cards[o?.o]?.name ?? `Choice ${i + 1}` : ask.cards[o]?.name ?? o)))), [ask]);
  const count = (o: any) => picks.filter(x => x === o).length;
  const toggle = (o: any) => { if (one) return onAnswer([o]); setPicks(p => (ask.repeat ? (p.length < max ? [...p, o] : p) : p.includes(o) ? p.filter(x => x !== o) : p.length < max ? [...p, o] : max === 1 ? [o] : p)); };
  const back = <button type="button" className="primary unhide" onClick={() => setHidden(false)}>Back to: {tidy(ask.prompt)}</button>;

  const need = ask.type === 'choose' && !one ? (min === max ? `Choose ${min}` : min ? `Choose ${min} to ${max}` : `Choose up to ${max}`) : '';
  const ready = ask.type === 'order' ? picks.length === ask.options.length : ask.type === 'divide' ? parts.reduce((a, b) => a + b, 0) === ask.total : picks.length >= min;
  const list = (ask.options ?? []).map((o, i) => [o, i] as const).filter(([, i]) => !find || names[i].toLowerCase().includes(find.toLowerCase()));
  const body = (() => {
    switch (ask.type) {
      case 'yesno': if (/^Mulligan/.test(ask.prompt)) return <div className="flex flex-wrap gap-2"><button type="button" autoFocus className="choice choice-main !w-auto px-10" onClick={() => onAnswer(false)}>Keep this hand</button><button type="button" className="choice !w-auto px-6" onClick={() => onAnswer(true)}>Mulligan</button></div>;
        return <div className="flex flex-wrap gap-2"><button type="button" autoFocus className="choice choice-main !w-auto px-10" onClick={() => onAnswer(true)}>Yes</button><button type="button" className="choice !w-auto px-10" onClick={() => onAnswer(false)}>No</button></div>;
      case 'number': return <form onSubmit={e => { e.preventDefault(); onAnswer(number); }} className="flex flex-wrap items-center gap-4"><input type="range" aria-label={ask.prompt} autoFocus min={min} max={Math.min(max, 1000)} value={number} onChange={e => setNumber(Number(e.target.value))} className="flex-1 min-w-[180px]" /><output className="font-display text-4xl w-20 text-center">{number}</output><button className="choice choice-main !w-auto px-8">Choose {number}</button></form>;
      case 'option': return <>{ask.options.length > 12 && <input autoFocus value={find} onChange={e => setFind(e.target.value)} placeholder="Type to search" aria-label="Search the choices" className="w-full px-3 py-2 mb-2 !bg-white !text-[#0E1822]" />}<div className="flex flex-col gap-2 max-h-[46vh] overflow-auto">{list.slice(0, 80).map(([, i]) => <button key={i} type="button" className="choice" onClick={() => onAnswer(i)}>{i < 9 && !find && <kbd>{i + 1}</kbd>}{names[i]}</button>)}</div></>;
      case 'divide': return <div className="flex flex-col gap-2">{ask.options.map((_, i) => <div key={i} className="flex items-center justify-between gap-3"><span>{names[i]}</span><span className="flex items-center gap-2"><button type="button" className="choice !w-12" aria-label={`Less for ${names[i]}`} onClick={() => setParts(p => p.map((n, j) => (j === i ? Math.max(ask.combat ? 0 : 1, n - 1) : n)))}>−</button><b className="w-8 text-center">{parts[i]}</b><button type="button" className="choice !w-12" aria-label={`More for ${names[i]}`} onClick={() => setParts(p => p.map((n, j) => (j === i ? n + 1 : n)))}>+</button></span></div>)}<p>{parts.reduce((a, b) => a + b, 0)} of {ask.total} given out</p></div>;
      default: return ask.isCards
        ? <div className="grid-cards">{ask.options.map((o: number, i) => <button key={o} type="button" className={`grid-card ${picks.includes(o) ? 'tile-picked' : ''}`} onClick={() => toggle(o)} onMouseEnter={() => onLook(ask.cards[o])} onFocus={() => onLook(ask.cards[o])} aria-pressed={picks.includes(o)} aria-label={names[i]}><FullCard card={ask.cards[o]} className="w-full rounded-lg" />{ask.type === 'order' && picks.includes(o) && <span className="order">{picks.indexOf(o) + 1}</span>}{ask.cards[o]?.zone === 'battlefield' && <span className="from">On the table</span>}</button>)}</div>
        : <div className="flex flex-col gap-2 max-h-[50vh] overflow-auto">{ask.options.map((o, i) => <button key={i} type="button" aria-pressed={picks.includes(o)} className={`choice ${picks.includes(o) ? 'choice-main' : ''}`} onClick={() => toggle(o)}>{ask.type === 'order' && picks.includes(o) ? `${picks.indexOf(o) + 1}. ` : ''}{names[i]}{ask.repeat && count(o) > 0 ? ` (×${count(o)})` : ''}</button>)}</div>;
    }
  })();
  const confirm = ask.type === 'divide' || ask.type === 'order' || (ask.type === 'choose' && !one);
  // 1 to 9 pick from the list; space confirms; Y and N answer.
  const keys = useRef<(k: string) => boolean>(() => false);
  keys.current = k => {
    if (hidden) return false;
    const mull = /^Mulligan/.test(ask.prompt), i = Number(k) - 1;
    if (ask.type === 'yesno') { const yes = k === 'y' || (k === ' ' && !mull) || (mull && k === 'm'), no = k === 'n' || (mull && (k === ' ' || k === 'k')); if (yes || no) onAnswer(yes); return yes || no; }
    if (i >= 0 && i < list.length) { const [o, at] = list[i]; if (ask.type === 'option') onAnswer(at); else if (ask.type === 'choose' || ask.type === 'order') toggle(o); return true; }
    if (k === ' ' && confirm) { if (ready) onAnswer(ask.type === 'divide' ? parts : picks); return true; }
    return false;
  };
  useEffect(() => {
    const down = (e: KeyboardEvent) => { if (e.ctrlKey || e.altKey || e.metaKey || e.repeat || (e.target as HTMLElement)?.closest?.('input:not([type=range]), textarea')) return; if (keys.current(e.key.toLowerCase())) { e.preventDefault(); e.stopPropagation(); } };
    window.addEventListener('keydown', down, true); return () => window.removeEventListener('keydown', down, true);
  }, []);
  if (hidden) return back;
  return (
    <div className="shade shade-low">
      <section role="dialog" aria-label={ask.prompt} className={`sheet ${ask.isCards && ask.options.length > 3 ? 'sheet-wide' : ''}`}>
        {src && !ask.isCards && <FullCard big card={src} className="sheet-src" />}
        <div className="flex-1 min-w-0 flex flex-col gap-3">
          <div className="flex items-start justify-between gap-4"><h2 className="text-2xl">{tidy(ask.prompt)}</h2><span className="flex gap-2 flex-none">{onUndo && <button type="button" className="choice !w-auto" onClick={onUndo}>Take back</button>}<button type="button" className="choice !w-auto" onClick={() => setHidden(true)}>View table</button></span></div>
          {need && !new RegExp(need, 'i').test(ask.prompt) && <p>{need}</p>}
          {body}
          {confirm && <div className="flex flex-wrap gap-2"><button type="button" className="choice choice-main !w-auto px-8" disabled={!ready} onClick={() => onAnswer(ask.type === 'divide' ? parts : picks)}>{ask.type === 'order' ? 'Use this order' : ask.type === 'divide' ? 'Done' : picks.length ? `Choose ${picks.length}` : 'Choose none'}</button>
            {ask.type === 'order' && <button type="button" className="choice !w-auto" onClick={() => onAnswer(ask.options)}>Keep as shown</button>}{picks.length > 0 && <button type="button" className="choice !w-auto" onClick={() => setPicks([])}>Clear</button>}</div>}
        </div>
      </section>
    </div>
  );
}
const spread = (n: number, total: number) => Array.from({ length: n }, (_, i) => Math.floor(total / n) + (i < total % n ? 1 : 0));
