'use client';
import { useEffect, useRef, useState } from 'react';
import { FullCard } from './Card';
import { ACTIONS, keyName, PASSES, type ActionId, type Prefs } from './controls';
import type { CardView, View } from './useGame';

const STEPS: [string, string, string[]][] = [['upkeep', 'Upkeep', ['untap', 'upkeep']], ['draw', 'Draw', ['draw']], ['main1', 'Main', ['main1']], ['combat', 'Combat', ['combat']], ['attack', 'Attackers', ['attack']], ['block', 'Blockers', ['block', 'firstDamage', 'damage']], ['endCombat', 'After', ['endCombat']], ['main2', 'Main 2', ['main2']], ['end', 'End', ['end', 'cleanup']]];
export const stepName = (s: string) => STEPS.find(x => x[2].includes(s))?.[1] ?? '';

/** The turn, step by step. A dot on either side makes the game stop there: theirs on the left, yours on the right. */
export function Rail({ view, stops, onToggle }: { view: View; stops: string[]; onToggle: (k: string) => void }) {
  const mine = view.active === view.you, dot = (w: 'my' | 'their', k: string, name: string) => {
    const on = stops.includes(`${w}:${k}`);
    return <button type="button" className={`stop stop-${w} ${on ? 'stop-on' : ''}`} aria-pressed={on} onClick={() => onToggle(`${w}:${k}`)} title={`Stop at ${name} on ${w === 'my' ? 'your' : "your opponent's"} turn`} aria-label={`Stop at ${name} on ${w === 'my' ? 'your' : "your opponent's"} turn`}><i /></button>;
  };
  return (
    <div className="rail" role="group" aria-label="Steps of the turn and where to stop">
      <div className="rail-head"><span>Them</span><span>You</span></div>
      {STEPS.map(([k, name, when]) => <div key={k} className={`rail-step ${when.includes(view.step) ? (mine ? 'rail-mine' : 'rail-theirs') : ''}`} aria-current={when.includes(view.step) ? 'step' : undefined}>{dot('their', k, name)}<span>{name}</span>{dot('my', k, name)}</div>)}
    </div>
  );
}

/** A graveyard or exile in a window you can move. Cards that can be used glow, and work from here. */
export function PileWindow({ title, cards, at, can, picked, onUse, onLook, onMenu, onClose }: { title: string; cards: CardView[]; at: [number, number]; can: (c: CardView) => boolean; picked: (c: CardView) => boolean; onUse: (c: CardView) => void; onLook: (c: CardView | null) => void; onMenu: (e: React.MouseEvent, c: CardView) => void; onClose: () => void }) {
  const [pos, setPos] = useState(at), from = useRef<[number, number, number, number] | null>(null);
  const move = (x: number, y: number) => setPos([Math.max(0, Math.min(window.innerWidth - 120, x)), Math.max(0, Math.min(window.innerHeight - 60, y))]);
  return (
    <section className="window" style={{ left: pos[0], top: pos[1] }} aria-label={title}>
      <header tabIndex={0} aria-label={`${title}. Arrow keys move this window.`}
        onKeyDown={e => { const d = ({ ArrowLeft: [-40, 0], ArrowRight: [40, 0], ArrowUp: [0, -40], ArrowDown: [0, 40] } as Record<string, number[]>)[e.key]; if (d) { e.preventDefault(); move(pos[0] + d[0], pos[1] + d[1]); } }}
        onPointerDown={e => { if ((e.target as HTMLElement).tagName === 'BUTTON') return; from.current = [e.clientX, e.clientY, ...pos]; e.currentTarget.setPointerCapture(e.pointerId); }}
        onPointerMove={e => { const f = from.current; if (f) move(f[2] + e.clientX - f[0], f[3] + e.clientY - f[1]); }} onPointerUp={() => { from.current = null; }} onPointerCancel={() => { from.current = null; }}>
        <b>{title} ({cards.length})</b><button type="button" className="quiet" onClick={onClose}>Close</button>
      </header>
      {cards.length ? <div className="window-cards">{cards.map(c => <button key={c.id} type="button" data-obj={c.id} className={`window-card ${can(c) ? 'glow-can' : ''} ${picked(c) ? 'tile-picked' : ''}`} aria-label={`${c.name}${can(c) ? ', can be used' : ''}`} onClick={() => can(c) && onUse(c)} onMouseEnter={() => onLook(c)} onMouseLeave={() => onLook(null)} onFocus={() => onLook(c)} onContextMenu={e => onMenu(e, c)}><FullCard card={c} className="w-full rounded-md" /></button>)}</div> : <p className="p-3">Empty</p>}
    </section>
  );
}

/** A small menu at the pointer. */
export function PopMenu({ x, y, title, items, onClose }: { x: number; y: number; title: string; items: { label: string; hint?: string; run: () => void }[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null), [pos, setPos] = useState<[number, number]>([x, y]);
  useEffect(() => { const r = ref.current!.getBoundingClientRect(); setPos([Math.max(6, Math.min(x, window.innerWidth - r.width - 6)), Math.max(6, Math.min(y, window.innerHeight - r.height - 6))]); ref.current!.querySelector('button')?.focus({ preventScroll: true }); }, [x, y]);
  const step = (d: number) => { const b = [...Array.from(ref.current!.querySelectorAll('button'))], i = b.indexOf(document.activeElement as HTMLButtonElement); b[(i + d + b.length) % b.length]?.focus(); };
  return (
    <div ref={ref} role="menu" aria-label={title} className="pop" style={{ left: pos[0], top: pos[1] }} onPointerDown={e => e.stopPropagation()} onContextMenu={e => e.preventDefault()}
      onKeyDown={e => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); step(e.key === 'ArrowDown' ? 1 : -1); } if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}>
      <div className="pop-title">{title}</div>
      {items.map((i, n) => <button key={n} role="menuitem" type="button" onClick={() => { onClose(); i.run(); }}><span>{i.label}</span>{i.hint && <kbd>{i.hint}</kbd>}</button>)}
    </div>
  );
}

const Check = ({ on, set, children }: { on: boolean; set: (v: boolean) => void; children: React.ReactNode }) => <label className="flex gap-3 items-start py-1"><input type="checkbox" checked={on} onChange={e => set(e.target.checked)} className="mt-1 w-4 h-4 flex-none" /><span>{children}</span></label>;

/** Shortcuts and settings on one sheet. */
export function SettingsSheet({ prefs, change, reset, full, setFull, auto, forget, rail, onClose }: { prefs: Prefs; change: (p: Partial<Prefs>) => void; reset: () => void; full: boolean; setFull: (v: boolean) => void; auto: string[]; forget: (k: string | null) => void; rail: React.ReactNode; onClose: () => void }) {
  const [wait, setWait] = useState<ActionId | null>(null), [alerts, setAlerts] = useState(typeof Notification === 'undefined' ? 'denied' : Notification.permission);
  const take = (e: React.KeyboardEvent, id: ActionId) => {
    if (wait !== id) return; e.preventDefault(); e.stopPropagation(); const k = keyName(e); if (!k || /^\d$/.test(k)) return;
    const other = ACTIONS.find(a => a[0] !== id && prefs.keys[a[0]] === k)?.[0]; // the key's old job gets this one's old key
    change({ keys: { ...prefs.keys, ...(other && { [other]: prefs.keys[id] }), [id]: k } }); setWait(null);
  };
  return (
    <div className="shade" onClick={onClose}><section role="dialog" aria-label="Shortcuts and settings" className="sheet sheet-wide settings" onClick={e => e.stopPropagation()} onKeyDown={e => { if (e.key === 'Escape' && !wait) onClose(); }}>
      <div className="flex items-center justify-between gap-4"><h2 className="text-3xl">Shortcuts and settings</h2><button type="button" autoFocus className="choice !w-auto" onClick={onClose}>Close</button></div>
      <div className="settings-cols">
        <div><h3>Keys</h3><p className="mb-2">Click a key to change it. 1 to 9 pick from a list.</p>
          <ul>{ACTIONS.map(([id, text]) => <li key={id} className="flex items-center justify-between gap-3 py-[3px]"><span>{text}</span><button type="button" className={`key ${wait === id ? 'key-wait' : ''}`} onClick={() => setWait(wait === id ? null : id)} onKeyDown={e => take(e, id)} onBlur={() => setWait(null)} aria-label={`${text}: ${prefs.keys[id]}. Change`}>{wait === id ? 'Press a key' : prefs.keys[id]}</button></li>)}</ul></div>
        <div>
          <h3>Passing buttons</h3><p className="mb-1">Shown beside the big button. The keys work either way.</p>
          {PASSES.map(([m, , text]) => <Check key={m} on={prefs.stars.includes(m)} set={v => change({ stars: v ? [...prefs.stars, m] : prefs.stars.filter(x => x !== m) })}>{text}</Check>)}
          <h3 className="mt-4">Play</h3>
          <Check on={full} set={setFull}>Full control: stop at every step</Check>
          <Check on={prefs.confirmAttack} set={v => change({ confirmAttack: v })}>Ask before skipping an attack</Check>
          <Check on={prefs.confirmMana} set={v => change({ confirmMana: v })}>Ask before losing unspent mana</Check>
          <h3 className="mt-4">When you look away</h3>
          <Check on={prefs.sound} set={v => change({ sound: v })}>Play a sound when it is your move</Check>
          {alerts === 'default' && <button type="button" className="choice !w-auto mt-1" onClick={() => void Notification.requestPermission().then(setAlerts)}>Also show a desktop notification</button>}
          <h3 className="mt-4">Movement</h3>
          <div className="flex gap-2">{([['full', 'Normal'], ['quick', 'Quick'], ['none', 'None']] as const).map(([k, t]) => <button key={k} type="button" aria-pressed={prefs.motion === k} className={`choice !w-auto ${prefs.motion === k ? 'choice-main' : ''}`} onClick={() => change({ motion: k })}>{t}</button>)}</div>
        </div>
        <div><h3>Stops</h3><p className="mb-2">The game waits at a lit step when you could do something.</p>{rail}
          {auto.length > 0 && <><h3 className="mt-4">Always let resolve</h3><ul>{auto.map(k => <li key={k} className="flex justify-between gap-2 items-center py-1"><span>{k.split('|')[0]}</span><button type="button" className="key" onClick={() => forget(k)}>Stop again</button></li>)}</ul></>}
          <button type="button" className="choice !w-auto mt-5" onClick={reset}>Reset keys and settings</button></div>
      </div>
    </section></div>
  );
}
