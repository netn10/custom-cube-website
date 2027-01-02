'use client';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { FullCard, Tile } from './Card';
import { QuestionPanel } from './Question';
import { keyName, PASSES, usePrefs, useNudge, type ActionId, type YieldMode } from './controls';
import { PileWindow, PopMenu, Rail, SettingsSheet, stepName } from './Panels';
import type { Ask, CardView, GameApi, Target, View } from './useGame';

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const needsBoard = (a?: Ask) => a?.type === 'priority' || a?.type === 'attack' || a?.type === 'block' || a?.type === 'targets';

export default function Match({ game }: { game: GameApi }) {
  const { state, answer, setStops, send, clear } = game, { view, ask, you } = state;
  const [look, setLook] = useState<CardView | null>(null), [picked, setPicked] = useState<Target[]>([]), [attacks, setAttacks] = useState<{ id: number; target: Target }[]>([]);
  const [blocks, setBlocks] = useState<{ id: number; attacker: number }[]>([]), [blocker, setBlocker] = useState<number | null>(null), [menu, setMenu] = useState<{ card: CardView; acts: number[] } | null>(null);
  const { prefs, change, reset } = usePrefs(), [open, setOpen] = useState<('mine' | 'theirs' | 'exile')[]>([]), [sheet, setSheet] = useState(false), [sure, setSure] = useState(false), [pin, setPin] = useState<CardView | null>(null);
  const [pop, setPop] = useState<{ x: number; y: number; title: string; items: { label: string; hint?: string; run: () => void }[] } | null>(null), [armed, setArmed] = useState(false), [order, setOrder] = useState<number[]>([]);
  const toggleOpen = (k: 'mine' | 'theirs' | 'exile') => setOpen(o => (o.includes(k) ? o.filter(x => x !== k) : [...o, k]));
  useNudge(ask && !state.over ? ask.n : undefined, prefs.sound);
  const last = useRef<CardView | null>(null); if (look) last.current = look;

  useEffect(() => { setPicked([]); setAttacks([]); setBlocks([]); setBlocker(null); setMenu(null); setArmed(false); }, [ask?.n]);

  // What each card on screen could do right now.
  const acts = useMemo(() => { const m = new Map<number, number[]>(); if (ask?.type === 'priority') ask.options.forEach((o, i) => { if (o.id !== undefined && o.type !== 'pass') m.set(o.id, [...(m.get(o.id) ?? []), i]); }); return m; }, [ask]);
  const targets = useMemo(() => (ask?.type === 'targets' ? ask.options as Target[] : []), [ask]);
  const isTarget = (t: Target) => targets.some(x => same(x, t));

  const choose = useCallback((t: Target) => {
    if (ask?.type !== 'targets') return;
    if ((ask.max ?? 1) === 1) { answer([t]); return; }
    setPicked(p => (p.some(x => same(x, t)) ? p.filter(x => !same(x, t)) : p.length < (ask.max ?? 1) ? [...p, t] : p));
  }, [ask, answer]);

  const play = (c: CardView) => { const list = acts.get(c.id) ?? []; if (list.length === 1) answer(list[0]); else if (list.length) setMenu({ card: c, acts: list }); };
  const click = (c: CardView) => {
    if (!ask) return;
    if (ask.type === 'targets') { if (isTarget({ o: c.id })) choose({ o: c.id }); return; }
    if (ask.type === 'attack') {
      if (ask.options.includes(c.id)) { // each click moves on to the next thing to attack, then back home
        setAttacks(a => { const now = a.find(x => x.id === c.id), list = ask.targets!, i = now ? list.findIndex(t => same(t, now.target)) + 1 : 0, rest = a.filter(x => x.id !== c.id); return i < list.length ? [...rest, { id: c.id, target: list[i] }] : rest; });
      } else if (ask.targets!.some(t => t.o === c.id)) setAttacks(a => (a.length ? [...a.slice(0, -1), { ...a[a.length - 1], target: { o: c.id } }] : a));
      return;
    }
    if (ask.type === 'block') {
      const mine = ask.options.find((x: any) => x.id === c.id);
      if (mine) { if (blocks.some(b => b.id === c.id)) { setBlocks(b => b.filter(x => x.id !== c.id)); setBlocker(null); } else if (mine.can.length === 1) { setBlocks(b => [...b, { id: c.id, attacker: mine.can[0] }]); setBlocker(null); } else setBlocker(c.id === blocker ? null : c.id); }
      else if (blocker !== null && ask.options.find((x: any) => x.id === blocker)?.can.includes(c.id)) { setBlocks(b => [...b.filter(x => x.id !== blocker), { id: blocker, attacker: c.id }]); setBlocker(null); }
      return;
    }
    play(c);
  };
  const glow = (c: CardView): 'can' | 'target' | 'attack' | 'block' | undefined => {
    if (!ask) return undefined;
    if (ask.type === 'targets') return isTarget({ o: c.id }) ? 'target' : undefined;
    if (ask.type === 'attack') return ask.options.includes(c.id) ? 'attack' : undefined;
    if (ask.type === 'block') return ask.options.some((x: any) => x.id === c.id) ? 'block' : blocker !== null && ask.options.find((x: any) => x.id === blocker)?.can.includes(c.id) ? 'target' : undefined;
    return acts.has(c.id) ? 'can' : undefined;
  };

  // The big button always does the obvious next thing.
  const main = (() => {
    if (!ask || !view) return null;
    if (ask.type === 'priority') {
      const pass = ask.options.findIndex(o => o.type === 'pass');
      const label = view.stack.length ? 'Resolve' : view.active !== you ? 'Pass' : view.step === 'main1' ? (view.battlefield.some(c => c.ctrl === you && c.creature && !c.tapped && !c.sick) ? 'To combat' : 'Next') : view.step === 'main2' ? 'End turn' : 'Next';
      const floating = prefs.confirmMana && !view.stack.length && view.players[you].pool.length > 0;
      return { label: armed ? 'Lose the mana?' : label, run: () => (floating && !armed ? setArmed(true) : answer(pass)) };
    }
    if (ask.type === 'attack') return { label: attacks.length ? `Attack with ${attacks.length}` : armed ? 'Really no attack?' : 'No attack', run: () => (!attacks.length && prefs.confirmAttack && !armed ? setArmed(true) : answer(attacks)) };
    if (ask.type === 'block') return { label: blocks.length ? `Block with ${blocks.length}` : 'No blocks', run: () => answer(blocks) };
    if (ask.type === 'targets' && (ask.max ?? 1) > 1) return { label: picked.length ? `Choose ${picked.length}` : 'Choose none', off: picked.length < (ask.min ?? 0), run: () => answer(picked) };
    if (ask.type === 'targets' && !ask.min) return { label: 'No target', run: () => answer([]) };
    return null;
  })();
  const mainRef = useRef(main); mainRef.current = main;
  const canSkip = ask?.type === 'priority' && !view?.stack.length;
  const setYield = (mode: YieldMode | null) => send({ t: 'yield', mode });
  const skip = () => { if (canSkip) setYield(view!.active === you ? 'turn' : 'action'); };
  const undo = () => { if (ask?.undo) send({ t: 'undo' }); };
  const allAttack = () => { if (ask?.type === 'attack') setAttacks(attacks.length === ask.options.length ? [] : ask.options.map((id: number) => attacks.find(a => a.id === id) ?? { id, target: ask.targets![0] })); };
  const cancel = () => {
    if (pop) setPop(null); else if (menu) setMenu(null); else if (sheet) setSheet(false); else if (sure) setSure(false); else if (armed) setArmed(false); else if (blocker !== null) setBlocker(null);
    else if (state.yield) setYield(null); else if (ask?.type === 'targets' && ask.undo) undo(); else if (pin) setPin(null); else if (open.length) setOpen([]); else { setAttacks([]); setBlocks([]); setPicked([]); }
  };
  const does: Record<ActionId, () => void> = {
    confirm: () => { if (main && !main.off) main.run(); }, skip, yieldStack: () => setYield('stack'), yieldTurn: () => setYield('turn'), yieldAction: () => setYield('action'), yieldAll: () => setYield('all'), cancel, undo, attackAll: allAttack,
    full: () => setStops(state.stops, !state.full), graves: () => setOpen(o => (o.includes('mine') || o.includes('theirs') ? o.filter(x => x === 'exile') : [...o, 'mine', 'theirs'])), exile: () => toggleOpen('exile'), log: () => change({ log: !prefs.log }), help: () => setSheet(x => !x),
  };
  const onKey = useRef<(e: KeyboardEvent) => void>(() => {});
  onKey.current = e => {
    const el = e.target as HTMLElement | null; if (el?.closest?.('input, textarea, select, [role=dialog]:not(.menu), [role=menu]')) return;
    const k = keyName(e), id = (Object.keys(prefs.keys) as ActionId[]).find(a => prefs.keys[a] === k);
    if (/^[1-9]$/.test(k) && menu) { const i = menu.acts[Number(k) - 1]; if (i !== undefined && ask?.type === 'priority') { e.preventDefault(); answer(i); } return; }
    if (!id || (k === 'Enter' && el?.tagName === 'BUTTON')) return; // Enter still presses a button you moved to
    e.preventDefault(); if (!e.repeat) does[id]();
  };
  useEffect(() => { const down = (e: KeyboardEvent) => onKey.current(e); window.addEventListener('keydown', down); return () => window.removeEventListener('keydown', down); }, []);
  const [clock, setClock] = useState<number | null>(null);
  useEffect(() => { if (!state.until) { setClock(null); return; } const f = () => setClock(Math.max(0, Math.ceil((state.until! - Date.now()) / 1000))); f(); const t = setInterval(f, 500); return () => clearInterval(t); }, [state.until]);

  if (!view) return <div className="duel-wait">Shuffling…</div>;
  const foe = 1 - you, me = view.players[you], them = view.players[foe], field = view.battlefield;
  const top = (p: number) => field.filter(c => c.ctrl === p && c.on === undefined), lands = (p: number) => top(p).filter(c => c.land && !c.creature), others = (p: number) => top(p).filter(c => !c.land || c.creature);
  const shown = look ?? (pin && ([...field, ...view.hand, ...view.stack.map(s => s.card), ...view.exile, ...me.graveyard, ...them.graveyard].find(c => c.id === pin.id) ?? pin)) ?? last.current;
  const offBoard = ask?.type === 'targets' ? targets.filter(t => t.o !== undefined && !field.some(c => c.id === t.o) && !view.stack.some(s => s.card.id === t.o) && !view.hand.some(c => c.id === t.o)) : [];
  const everywhere = [...view.players[0].graveyard, ...view.players[1].graveyard, ...view.exile, ...view.command, ...view.companions];
  const idle = (p: number) => view.command.filter(c => c.owner === p && !acts.has(c.id));
  const elsewhere = [...[...view.command, ...view.companions, ...view.exile, ...me.graveyard, ...them.graveyard, ...(me.top ? [me.top] : [])].filter(c => acts.has(c.id))].filter((c, i, l) => l.findIndex(x => x.id === c.id) === i);
  const nameOf = (t: Target) => (t.p !== undefined ? (t.p === you ? 'you' : view.players[t.p].name) : t.s !== undefined ? view.stack.find(s => s.id === t.s)?.card.name : [...field, ...view.stack.map(s => s.card), ...everywhere].find(c => c.id === t.o)?.name) ?? 'a card';
  const combat = (c: CardView) => {
    const a = view.attackers.find(x => x.id === c.id), b = view.attackers.filter(x => x.blockers.includes(c.id)), list = (ids: number[]) => ids.map(id => nameOf({ o: id })).join(', ');
    return [a && `Attacking ${nameOf(a.target)}`, a?.blockers.length && `Blocked by ${list(a.blockers)}`, b.length && `Blocking ${list(b.map(x => x.id))}`].filter(Boolean).join('. ');
  };
  /** Right-click or press and hold: what this card can do, and how to treat it. */
  const cardMenu = (e: React.MouseEvent, c: CardView) => {
    e.preventDefault(); e.stopPropagation();
    const s = view.stack.find(x => x.card.id === c.id && x.key), on = !!s?.key && state.auto.includes(s.key);
    setPop({ x: e.clientX, y: e.clientY, title: c.name, items: [
      ...(ask?.type === 'targets' && isTarget({ o: c.id }) ? [{ label: 'Choose this', run: () => choose({ o: c.id }) }] : []),
      ...(acts.get(c.id) ?? []).map(i => ({ label: ask!.options[i].label as string, run: () => answer(i) })),
      ...(s?.key ? [{ label: on ? 'Stop for this ability again' : 'Always let this ability resolve', run: () => send({ t: 'auto', key: s.key, on: !on }) }, { label: 'Let the whole stack resolve', hint: prefs.keys.yieldStack, run: () => setYield('stack') }] : []),
      { label: pin?.id === c.id ? 'Stop showing this card' : 'Keep showing this card', run: () => setPin(pin?.id === c.id ? null : c) },
    ] });
  };
  const tableMenu = (x: number, y: number) => setPop({ x, y, title: 'Table', items: [
    ...(ask?.undo ? [{ label: 'Take back last move', hint: prefs.keys.undo, run: undo }] : []),
    ...(!state.over ? [{ label: 'Replay this turn from its start', run: () => send({ t: 'rewind' }) }, ...PASSES.map(([m, id, text]) => ({ label: text, hint: prefs.keys[id], run: () => setYield(m) }))] : []),
    { label: prefs.log ? 'Hide the log' : 'Show the log', hint: prefs.keys.log, run: does.log }, { label: 'Shortcuts and settings', hint: prefs.keys.help, run: () => setSheet(true) },
    ...(!state.over ? [{ label: 'Concede', run: () => setSure(true) }] : []),
  ] });
  const toggleStop = (k: string) => setStops(state.stops.includes(k) ? state.stops.filter(x => x !== k) : [...state.stops, k], state.full);

  /** Equal tokens share a tile, except while you choose attackers, blockers or targets among them. */
  const grouped = (list: CardView[]) => {
    const choosing = ask && ask.type !== 'priority', fight = ask?.type === 'attack' || ask?.type === 'block', out: { c: CardView; n: number }[] = [], like = (c: CardView) => JSON.stringify([c.name, c.tapped, c.p, c.t, c.damage, c.counters, c.kw, c.sick, c.note, c.type]);
    for (const c of list) { const alone = !c.token || (choosing && !(fight && c.p === undefined)) || c.attacking || view.attackers.some(a => a.blockers.includes(c.id)) || field.some(x => x.on === c.id), at = alone ? undefined : out.find(x => x.c.token && !x.c.attacking && !field.some(f => f.on === x.c.id) && !view.attackers.some(a => a.blockers.includes(x.c.id)) && like(x.c) === like(c)); if (at) at.n++; else out.push({ c, n: 1 }); }
    return out;
  };
  const crowd = Math.max(grouped(others(0)).length, grouped(others(1)).length);
  const row = (p: number, list: CardView[], label: string) => (
    <div className="row" aria-label={label}>
      {grouped(list).map(({ c, n }) => (
        <div key={c.id} className="stacked">
          {field.filter(x => x.on === c.id).map((x, i) => <div key={x.id} className="attached" style={{ zIndex: 0, top: -18 * (i + 1) }}><Tile card={x} glow={glow(x)} onLook={setLook} onMenu={cardMenu} onClick={() => click(x)} picked={picked.some(t => t.o === x.id)} /></div>)}
          <div className={`relative z-10 ${attacks.some(a => a.id === c.id) || (c.attacking && p === c.ctrl) ? (p === you ? 'step-up' : 'step-down') : ''}`}>
            <Tile card={c} count={n} glow={glow(c)} onLook={setLook} onMenu={cardMenu} onClick={() => click(c)} picked={picked.some(t => t.o === c.id) || attacks.some(a => a.id === c.id) || blocks.some(b => b.id === c.id) || blocker === c.id} />
          </div>
        </div>
      ))}
    </div>
  );
  /** Equal lands share a pile, as on a real table. */
  const landRow = (p: number, label: string) => {
    const piles: CardView[][] = [];
    for (const c of lands(p)) { const at = piles.find(x => x[0].name === c.name && !!x[0].tapped === !!c.tapped && !glow(c) && !glow(x[0]) && !c.counters && !x[0].counters && !field.some(f => f.on === c.id || f.on === x[0].id)); if (at) at.push(c); else piles.push([c]); }
    return <div className="row row-lands" aria-label={label}>{idle(p).map(c => <Tile key={c.id} small card={c} onLook={setLook} onMenu={cardMenu} />)}{piles.map(x => <div key={x[0].id} className="relative flex items-center gap-1"><Tile small card={x[0]} count={x.length} glow={glow(x[0])} onLook={setLook} onMenu={cardMenu} onClick={() => click(x[0])} picked={picked.some(t => t.o === x[0].id)} />{field.filter(f => f.on === x[0].id).map(f => <Tile key={f.id} small card={f} glow={glow(f)} onLook={setLook} onMenu={cardMenu} onClick={() => click(f)} picked={picked.some(t => t.o === f.id)} />)}</div>)}</div>;
  };
  const badge = (p: number) => (
    <button type="button" data-player={p} onClick={() => choose({ p })} disabled={!isTarget({ p })} className={`life ${isTarget({ p }) ? 'glow-target' : ''} ${picked.some(t => t.p === p) ? 'tile-picked' : ''}`} aria-label={`${view.players[p].name}: ${view.players[p].life} life`}>
      <span key={view.players[p].life} className="life-number">{view.players[p].life}</span>
    </button>
  );
  const extras = (p: number) => {
    const x = view.players[p], out = [...(x.poison ? [`${x.poison} poison`] : []), ...Object.entries(x.counters).map(([k, n]) => `${n} ${k}`), ...(x.speed ? [`speed ${x.speed}`] : []), ...(view.monarch === p ? ['monarch'] : []), ...(view.initiative === p ? ['initiative'] : [])];
    return out.length ? <span className="text-[#F6A961] font-bold">{out.join(', ')}</span> : null;
  };
  const piles = (p: number) => (
    <span className="flex gap-2">
      <button type="button" className={`pile ${(p === you ? me : them).graveyard.some(c => acts.has(c.id)) ? 'pile-can' : ''}`} aria-expanded={open.includes(p === you ? 'mine' : 'theirs')} onClick={() => toggleOpen(p === you ? 'mine' : 'theirs')}>Graveyard {view.players[p].graveyard.length}</button>
      <span className="pile pile-flat">Library {view.players[p].library}</span>
      {p === you && view.exile.length > 0 && <button type="button" className={`pile ${view.exile.some(c => acts.has(c.id)) ? 'pile-can' : ''}`} aria-expanded={open.includes('exile')} onClick={() => toggleOpen('exile')}>Exile {view.exile.length}</button>}
    </span>
  );
  const won = state.over && (state.over.winner === you ? 'You win' : state.over.winner === foe ? 'You lose' : 'A draw');
  const passing = { stack: 'Letting the stack resolve', turn: 'Passing this turn', action: `Passing until ${them.name} does something`, all: 'Passing until you stop' }[state.yield ?? ''];
  const message = state.writing ? null : passing && ask?.type !== 'attack' && ask?.type !== 'block' ? passing : ask ? (ask.type === 'priority' ? (view.stack.length ? 'Respond, or let it resolve' : view.active === you ? 'Your turn. Glowing cards can be used.' : `${them.name}'s turn. You can respond.`)
    : ask.type === 'attack' ? 'Choose who attacks' : ask.type === 'block' ? (blocker !== null ? 'Now choose the attacker it blocks' : 'Choose your blockers') : ask.type === 'targets' ? `${ask.src !== undefined && ask.cards[ask.src] && !ask.prompt.includes(ask.cards[ask.src].name) ? `${ask.cards[ask.src].name}: ` : ''}${ask.prompt.replace(/~/g, 'this')}${(ask.max ?? 1) > 1 ? ` (${picked.length} of ${ask.min === ask.max ? '' : 'up to '}${ask.max})` : ''}` : null)
    : state.waitingFor ? `Waiting for ${state.waitingFor}` : view.active === you ? 'Your turn' : `${them.name} is playing`;

  return (
    <div className={`duel motion-${prefs.motion}`} onPointerDown={() => { if (menu) setMenu(null); if (pop) setPop(null); }} onContextMenu={e => { if (!(e.target as HTMLElement).closest('input, [role=dialog]')) { e.preventDefault(); tableMenu(e.clientX, e.clientY); } }}>
      <svg aria-hidden viewBox="0 0 1440 900" preserveAspectRatio="none" className="duel-paint">
        <path d="M0 0H1440V392C1210 424 1010 376 760 404S260 430 0 396Z" fill="#33212C" /><path d="M0 396C260 430 510 432 760 404S1210 424 1440 392V900H0Z" fill="#1B3934" />
        <path d="M90 120C330 70 560 150 820 96S1230 130 1380 84V190C1180 232 960 170 720 214S280 196 90 236Z" fill="#4A2F40" opacity=".55" /><path d="M60 560C300 500 620 590 880 534S1260 560 1400 520V660C1160 700 900 640 640 690S240 660 60 700Z" fill="#2D635B" opacity=".45" />
        <path d="M0 392C260 426 510 428 760 400S1210 420 1440 388V402C1210 436 1010 388 760 416S260 442 0 408Z" fill="#E57B22" />
      </svg>

      <header className="bar">
        <div className="flex items-center gap-3">{badge(foe)}<div><div className="font-bold">{them.name}</div><div className="text-sm flex gap-3">{piles(foe)}{extras(foe)}</div></div></div>
        <div className="flex items-center" aria-label={`${them.hand} cards in ${them.name}'s hand`}>{Array.from({ length: Math.min(10, them.hand) }, (_, i) => view.shown[i] ? <button key={i} type="button" className="foe-card" onMouseEnter={() => setLook(view.shown[i])} onMouseLeave={() => setLook(null)} onFocus={() => setLook(view.shown[i])} aria-label={view.shown[i].name}><FullCard card={view.shown[i]} className="w-full rounded-[3px]" /></button> : <span key={i} className="foe-card card-back" />)}<span className="ml-2 text-sm">{them.hand} in hand</span></div>
        <div className="flex gap-2">
          {ask?.undo && <button type="button" className="quiet" onClick={undo}>Undo</button>}
          <button type="button" className="quiet" aria-haspopup="menu" onPointerDown={e => e.stopPropagation()} onClick={e => { const r = e.currentTarget.getBoundingClientRect(); setPop(null); tableMenu(r.right - 300, r.bottom + 6); }}>Menu</button>
          {state.over && <button type="button" className="quiet" onClick={() => clear({ view: undefined, over: undefined })}>Leave</button>}
        </div>
      </header>

      <div className="middle">
        <aside className={`preview ${look ? 'preview-on' : ''}`} aria-live="off">
          {shown ? <><FullCard key={shown.img ?? shown.id} big card={shown} className="w-full rounded-xl" />{(shown.note || combat(shown) || (shown.p !== undefined && shown.basePT && shown.basePT !== `${shown.p}/${shown.t}`)) && <p className="preview-note">{shown.p !== undefined && shown.basePT && shown.basePT !== `${shown.p}/${shown.t}` ? `Now ${shown.p}/${shown.t}. ` : ''}{[combat(shown), shown.note].filter(Boolean).join('\n')}</p>}</> : <p className="text-[#D0EDE8]">Point at any card to read it. Right-click it for more.</p>}{pin && <button type="button" className="quiet" onClick={() => setPin(null)}>Stop showing {pin.name}</button>}
        </aside>
        <main className="board" style={crowd > 5 ? { '--tile': `clamp(${crowd > 9 ? 50 : 64}px, ${(58 / Math.min(crowd, 11)).toFixed(2)}vw, 150px)` } as React.CSSProperties : undefined}>
          {landRow(foe, `${them.name}'s lands`)}
          {row(foe, others(foe), `${them.name}'s permanents`)}
          <div role="status" className={`message ${ask && !passing ? 'message-you' : ''}`}>{message}{clock !== null && clock <= 60 && <b className="ml-2 tabular-nums">{clock} s</b>}</div>
          {row(you, others(you), 'Your permanents')}
          {landRow(you, 'Your lands')}
        </main>
        <Rail view={view} stops={state.stops} onToggle={toggleStop} />
        <aside className="right">
          {view.stack.length > 0 && <div className="stack"><div className="font-bold mb-1">On the stack{view.stack.length > 1 ? ` (${view.stack.length})` : ''}</div><div className="stack-list" style={{ '--stack': `${Math.max(74, 168 - view.stack.length * 26)}px` } as React.CSSProperties}>{[...view.stack].reverse().map((s, i) => (
            <button key={s.id} type="button" data-stack={s.id} data-obj={s.card.id} className={`stack-item ${i === 0 ? 'stack-top' : ''} ${s.ctrl === you ? 'stack-mine' : 'stack-theirs'} ${s.kind === 'ability' ? 'stack-ability' : ''} ${isTarget({ s: s.id }) || isTarget({ o: s.card.id }) ? 'glow-target' : ''}`} onMouseEnter={() => setLook(s.card)} onMouseLeave={() => setLook(null)} onFocus={() => setLook(s.card)} onContextMenu={e => cardMenu(e, s.card)} onClick={() => (isTarget({ s: s.id }) ? choose({ s: s.id }) : isTarget({ o: s.card.id }) && choose({ o: s.card.id }))}>
              {s.kind === 'spell' && view.stack.length < 4 ? <FullCard card={s.card} className="w-full rounded-lg" /> : <span className="block p-2 text-left text-sm leading-snug"><b>{s.card.name}</b>{s.text && <><br />{s.text.replace(/~/g, s.card.name).slice(0, view.stack.length > 2 ? 80 : 170)}</>}</span>}
              {(s.targets.length > 0 || s.x !== undefined) && <span className="stack-targets">{[s.x !== undefined && `X is ${s.x}`, s.targets.length && `→ ${s.targets.map(nameOf).join(', ')}`].filter(Boolean).join(' ')}</span>}
            </button>))}</div></div>}
          {prefs.log && view.stack.length < 2 && <Log lines={state.log} />}
        </aside>
      </div>

      <footer className="bottom">
        <div className="flex items-center gap-3 me">{badge(you)}<div><div className="font-bold">{me.name}</div><div className="text-sm flex flex-col gap-1">{piles(you)}{me.pool.length > 0 && <span>Mana: {me.pool.join(' ')}</span>}{extras(you)}</div></div></div>
        <Hand cards={[...sorted(view.hand, order), ...elsewhere]} onOrder={setOrder} onMenu={cardMenu} acts={acts} extra={new Set(elsewhere.map(c => c.id))} onPlay={play} onLook={setLook} picks={ask?.type === 'targets' ? id => isTarget({ o: id }) : undefined} onPick={id => choose({ o: id })} />
        <div className="controls">
          <div className={`phase-now ${view.active === you ? 'phase-me' : 'phase-foe'}`}>{stepName(view.step)}</div>
          {ask?.type === 'attack' && ask.options.length > 1 && <button type="button" className="second" onClick={allAttack}>{attacks.length === ask.options.length ? 'Nobody attacks' : 'Attack with everything'}</button>}
          {state.yield ? <button type="button" className="second" onClick={() => setYield(null)}>Stop passing</button> : ask?.type === 'priority' && PASSES.filter(([m]) => prefs.stars.includes(m) && (m !== 'stack' || view.stack.length > 0) && !(m === 'turn' && canSkip && view.active === you)).map(([m, id, text]) => <button key={m} type="button" className="second second-dim" onClick={() => setYield(m)}>{text}<kbd>{prefs.keys[id]}</kbd></button>)}
          {canSkip && !state.yield && view.active === you && view.step !== 'main2' && <button type="button" className="second" onClick={skip}>End turn now<kbd>{prefs.keys.skip}</kbd></button>}
          <button type="button" className="primary" disabled={!main || main.off} onClick={() => main?.run()}>{main?.label ?? (state.over ? 'Match over' : ask ? 'Choose' : 'Waiting')}</button>
        </div>
      </footer>

      <Arrows view={view} attacks={attacks} blocks={blocks} version={`${view.turn}${view.step}${view.stack.length}${field.length}${ask?.n}`} />

      {menu && ask?.type === 'priority' && menu.acts.every(i => ask.options[i]) && <div className="menu" role="dialog" aria-label={`What to do with ${menu.card.name}`} onPointerDown={e => e.stopPropagation()}><div className="font-bold mb-2">{menu.card.name}</div>{menu.acts.map((i, n) => <button key={i} type="button" className="choice" onClick={() => answer(i)}>{menu.acts.length > 1 && n < 9 && <kbd>{n + 1}</kbd>}{ask.options[i].label}</button>)}<button type="button" className="quiet mt-2 w-full" onClick={() => setMenu(null)}>Cancel</button></div>}
      {open.map((k, n) => { const cards = k === 'exile' ? view.exile : (k === 'mine' ? me : them).graveyard; return <PileWindow key={k} title={k === 'exile' ? 'Exile' : k === 'mine' ? 'Your graveyard' : `${them.name}'s graveyard`} cards={[...cards].reverse()} at={window.innerWidth < 900 ? [8, 56 + n * 40] : k === 'exile' ? [650, 84] : [290, k === 'mine' ? Math.round(window.innerHeight * 0.48) : 84]} can={c => acts.has(c.id) || isTarget({ o: c.id })} picked={c => picked.some(t => t.o === c.id)} onUse={c => (isTarget({ o: c.id }) ? choose({ o: c.id }) : play(c))} onLook={setLook} onMenu={cardMenu} onClose={() => toggleOpen(k)} />; })}
      {ask && !needsBoard(ask) && <QuestionPanel key={ask.n} onUndo={ask.undo ? undo : undefined} ask={ask} onAnswer={a => answer(a)} onLook={setLook} />}
      {offBoard.length > 0 && ask && <QuestionPanel key={`t${ask.n}`} ask={{ ...ask, type: 'choose', isCards: true, options: offBoard.map(t => t.o!), cards: Object.fromEntries(everywhere.map(c => [c.id, c])) }} onAnswer={(a: number[]) => answer(a.map(o => ({ o })))} onLook={setLook} />}
      {sheet && <SettingsSheet prefs={prefs} change={change} reset={reset} full={state.full} setFull={v => setStops(state.stops, v)} auto={state.auto} forget={k => send({ t: 'auto', key: k, on: false })} rail={<Rail view={view} stops={state.stops} onToggle={toggleStop} />} onClose={() => setSheet(false)} />}
      {pop && <PopMenu {...pop} onClose={() => setPop(null)} />}
      {state.rewindAsk && <div className="menu" role="dialog" aria-label="Replay the turn"><p className="mb-3">{state.rewindAsk} asks to replay this turn from its start.</p><button type="button" className="choice choice-main" onClick={() => { send({ t: 'rewindReply', ok: true }); clear({ rewindAsk: undefined }); }}>Replay the turn</button><button type="button" className="choice" onClick={() => { send({ t: 'rewindReply', ok: false }); clear({ rewindAsk: undefined }); }}>Play on</button></div>}
      {state.writing && <div className="shade"><section role="status" className="sheet text-center max-w-xl"><h2 className="text-3xl mb-3">Asking the model</h2><p className="mb-4">{state.writing.by} asked the cube&apos;s own model:</p><p className="font-display text-xl mb-5">{state.writing.text}</p><div className="writing" aria-hidden><i /><i /><i /></div></section></div>}
      {sure && <div className="shade"><section role="dialog" aria-label="Concede" className="sheet max-w-md"><h2 className="text-2xl mb-3">Concede this match?</h2><div className="flex gap-2"><button type="button" className="choice" autoFocus onClick={() => setSure(false)}>Keep playing</button><button type="button" className="choice" onClick={() => { setSure(false); send({ t: 'concede' }); }}>Concede</button></div></section></div>}
      {won && <div className="result" role="status"><div><h2 className="text-6xl mb-2">{won}</h2><p className="mb-5">Turn {view.turn}. {me.life} life to {them.life}.</p>{state.rematchAsk && <p className="mb-3">{state.rematchAsk} wants a rematch.</p>}<div className="flex gap-3 justify-center"><button type="button" className="primary px-8" autoFocus onClick={() => send({ t: 'rematch' })}>{state.rematchAsk ? 'Accept the rematch' : 'Rematch'}</button><button type="button" className="quiet !min-h-[58px] px-6" onClick={() => clear({ view: undefined, over: undefined, rematchAsk: undefined })}>Back to the lobby</button></div></div></div>}
    </div>
  );
}

/** Newest at the bottom, and it stays there unless you scroll up. */
function Log({ lines }: { lines: string[] }) {
  const ref = useRef<HTMLDivElement>(null), stick = useRef(true);
  useLayoutEffect(() => { const e = ref.current; if (e && stick.current) e.scrollTop = e.scrollHeight; }, [lines]);
  return <div ref={ref} className="panel log" aria-label="Game log" tabIndex={0} onScroll={e => { const t = e.currentTarget; stick.current = t.scrollHeight - t.scrollTop - t.clientHeight < 30; }}>{lines.slice(-120).map((l, i) => <div key={i} className={l.startsWith('—') ? 'log-turn' : ''}>{l}</div>)}</div>;
}
/** The hand in the order you dragged it into; new cards go on the right. */
const sorted = (cards: CardView[], order: number[]) => { const at = (c: CardView) => { const i = order.indexOf(c.id); return i < 0 ? 1e6 : i; }; return [...cards].sort((a, b) => at(a) - at(b)); };

/** Your hand. Click a card, or drag it up onto the table. */
function Hand({ cards, onOrder, onMenu, acts, extra, onPlay, onLook, picks, onPick }: { cards: CardView[]; onOrder: (ids: number[]) => void; onMenu: (e: React.MouseEvent, c: CardView) => void; acts: Map<number, number[]>; extra: Set<number>; onPlay: (c: CardView) => void; onLook: (c: CardView | null) => void; picks?: (id: number) => boolean; onPick: (id: number) => void }) {
  const [drag, setDrag] = useState<{ id: number; x: number; y: number } | null>(null), from = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const spread = Math.min(1, 7 / Math.max(1, cards.length));
  return (
    <div className="hand" aria-label="Your hand">
      {cards.map((c, i) => {
        const can = acts.has(c.id) || !!picks?.(c.id), d = drag?.id === c.id ? drag : null, tilt = (i - (cards.length - 1) / 2) * 2.2 * spread;
        const go = () => (picks?.(c.id) ? onPick(c.id) : acts.has(c.id) && onPlay(c));
        return (
          <button key={c.id} type="button" data-obj={c.id} className={`hand-card ${can ? 'glow-can' : ''} ${d ? 'dragging' : ''}`} aria-label={`${c.name}${can ? ', can be used' : ''}${extra.has(c.id) ? `, in ${c.zone}` : ''}`}
            style={{ marginInline: `min(-9px, (100cqw - 16px - ${cards.length} * var(--hand-card)) / ${2 * Math.max(1, cards.length - 1)})`, transform: d ? `translate(${d.x}px, ${d.y}px) scale(1.05)` : `translateY(${Math.abs(tilt) * 1.6}px) rotate(${tilt}deg)` }}
            onMouseEnter={() => onLook(c)} onMouseLeave={() => onLook(null)} onFocus={() => onLook(c)}
            onPointerDown={e => { const f = { x: e.clientX, y: e.clientY, moved: false }; if (e.button) return; from.current = f; e.currentTarget.setPointerCapture(e.pointerId); if (e.pointerType !== 'mouse') { onLook(c); setTimeout(() => { if (from.current === f) f.moved = true; }, 350); } /* holding a card reads it, a tap plays it */ }}
            onPointerMove={e => { const f = from.current; if (!f) return; const x = e.clientX - f.x, y = e.clientY - f.y; if (f.moved || Math.hypot(x, y) > 8) { f.moved = true; setDrag({ id: c.id, x, y }); } }}
            onPointerUp={e => { if (e.pointerType !== 'mouse') onLook(null); const f = from.current, dx = f ? e.clientX - f.x : 0, dy = f ? e.clientY - f.y : 0; if (f && Math.hypot(dx, dy) > 8) f.moved = true; if (f?.moved && dy < -90 && can) go(); else if (f?.moved && Math.abs(dx) > 40 && !extra.has(c.id)) { const w = e.currentTarget.offsetWidth * 0.86, ids = cards.filter(x => !extra.has(x.id)).map(x => x.id), to = Math.max(0, Math.min(ids.length - 1, i + Math.round(dx / w))); ids.splice(i, 1); ids.splice(to, 0, c.id); onOrder(ids); } setDrag(null); setTimeout(() => { from.current = null; }, 0); }} onPointerCancel={() => { from.current = null; setDrag(null); }} onContextMenu={e => { if (from.current) e.preventDefault(); else onMenu(e, c); }}
            onClick={() => { if (!from.current?.moved) go(); }}>
            <FullCard card={c} className="w-full rounded-[9px]" />
            {extra.has(c.id) && <span className="from">{c.zone === 'outside' ? 'Companion' : c.zone[0].toUpperCase() + c.zone.slice(1)}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** Lines from attackers to what they attack, blockers to attackers, and spells to their targets. */
function Arrows({ view, attacks, blocks, version }: { view: View; attacks: { id: number; target: Target }[]; blocks: { id: number; attacker: number }[]; version: string }) {
  const [lines, setLines] = useState<{ x1: number; y1: number; x2: number; y2: number; c: string }[]>([]), key = JSON.stringify([version, attacks, blocks, view.stack.map(s => s.targets), view.attackers]);
  useLayoutEffect(() => {
    const mid = (sel: string) => { const r = document.querySelector(`.duel ${sel}`)?.getBoundingClientRect(); return r && r.width ? [r.left + r.width / 2, r.top + r.height / 2] : null; };
    const at = (t: Target) => (t.p !== undefined ? mid(`[data-player="${t.p}"]`) : t.s !== undefined ? mid(`[data-stack="${t.s}"]`) : mid(`[data-obj="${t.o}"]`));
    const draw = () => {
      const out: typeof lines = [], add = (a: number[] | null, b: number[] | null, c: string) => { if (a && b) out.push({ x1: a[0], y1: a[1], x2: b[0], y2: b[1], c }); };
      for (const a of [...attacks, ...view.attackers]) if (a.target.o !== undefined || attacks.length) add(at({ o: a.id }), at(a.target), '#E45E40');
      for (const b of blocks) add(at({ o: b.id }), at({ o: b.attacker }), '#84B4DD');
      for (const a of view.attackers) for (const b of a.blockers) add(at({ o: b }), at({ o: a.id }), '#84B4DD');
      const s = view.stack[view.stack.length - 1]; if (s) for (const t of s.targets) add(mid(`[data-stack="${s.id}"]`), at(t), '#F2913A');
      setLines(out);
    };
    draw(); const t = setTimeout(draw, 260); window.addEventListener('resize', draw);
    return () => { clearTimeout(t); window.removeEventListener('resize', draw); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return (
    <svg aria-hidden className="arrows">
      <defs>{['#E45E40', '#84B4DD', '#F2913A'].map(c => <marker key={c} id={`h${c.slice(1)}`} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="4" markerHeight="4" orient="auto"><path d="M0 0 10 5 0 10Z" fill={c} /></marker>)}</defs>
      {lines.map((l, i) => <path key={i} d={`M${l.x1} ${l.y1}Q${(l.x1 + l.x2) / 2 + (l.y2 - l.y1) * 0.12} ${(l.y1 + l.y2) / 2 - (l.x2 - l.x1) * 0.12} ${l.x2} ${l.y2}`} stroke={l.c} strokeWidth="6" strokeLinecap="round" fill="none" opacity=".9" markerEnd={`url(#h${l.c.slice(1)})`} />)}
    </svg>
  );
}
