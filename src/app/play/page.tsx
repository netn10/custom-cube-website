'use client';
import { useEffect, useMemo, useState } from 'react';
import './play.css';
import { createPortal } from 'react-dom';
import Match from '@/components/play/Match';
import { Cost, FullCard } from '@/components/play/Card';
import { useGame, type BuildState, type CardView, type DraftCard, type GameApi } from '@/components/play/useGame';

const LEVELS = [['easy', 'Easy', 'Makes mistakes on purpose'], ['normal', 'Normal', 'Thinks for a moment'], ['hard', 'Hard', 'Looks at more possible futures']] as const;
const asCard = (c: DraftCard): CardView => ({ id: 0, name: c.name, zone: '', ctrl: 0, owner: 0, img: c.img, cost: c.cost, type: c.type, colors: c.colors });

export default function PlayPage() {
  const game = useGame(), { state } = game, [root, setRoot] = useState<HTMLElement | null>(null), [toast, setToast] = useState('');
  useEffect(() => setRoot(document.body), []);
  useEffect(() => { if (!state.note) return; setToast(state.note.text); const t = setTimeout(() => setToast(''), 5000); return () => clearTimeout(t); }, [state.note]);
  const match = state.names.length > 0 && (state.view || (!state.over && state.ask));
  useEffect(() => { document.body.style.overflow = match ? 'hidden' : ''; return () => { document.body.style.overflow = ''; }; }, [match]);
  return (
    <div className="play">
      {state.draft ? <DraftRoom game={game} /> : state.build ? <DeckRoom game={game} build={state.build} /> : <Lobby game={game} />}
      {root && match && createPortal(<Match game={game} />, root)}
      {root && toast && createPortal(<div className="toast" role="alert">{toast}</div>, root)}
      {root && match && state.link === 'lost' && createPortal(<div className="toast" role="alert">Connection lost. Reconnecting; your seat is kept for two minutes.</div>, root)}
    </div>
  );
}

function Lobby({ game }: { game: GameApi }) {
  const { state, send, setName: rename } = game, [deck, setDeck] = useState<'surprise' | 'draft' | 'list'>('surprise'), [list, setList] = useState(''), [level, setLevel] = useState<string>('normal'), [code, setCode] = useState(''), [name, setName] = useState('');
  useEffect(() => { if (state.name && state.name !== 'Painter') setName(state.name); }, [state.name]);
  useEffect(() => { if (state.hasDeck) setDeck('draft'); }, [state.hasDeck]);
  const which = deck === 'list' ? { list } : deck, off = state.link !== 'open', busy = state.queued || !!state.room;
  return (
    <>
      <h1 className="text-5xl sm:text-6xl mb-3">Play the <em>cube</em></h1>
      <p className="text-dim max-w-2xl mb-8">Full games with the rules enforced, against the cube bot or another person. The game taps your lands, tells you what you can do, and stops when you have a choice to make.</p>
      {off && <p role="status" className="panel-light mb-6">{state.link === 'connecting' ? 'Connecting to the game server…' : 'The game server is not answering. This page keeps trying.'}</p>}

      <div className="grid lg:grid-cols-[1.1fr_1fr] gap-10 items-start">
        <section aria-labelledby="deck-title">
          <h2 id="deck-title" className="text-3xl mb-4">Your deck</h2>
          <div role="radiogroup" aria-labelledby="deck-title" className="flex flex-col gap-3">
            {([['surprise', 'Surprise me', 'A new two-color deck built from random cube cards'], ['draft', 'Draft deck', state.hasDeck ? 'The deck you just drafted, against a bot from the same draft' : 'Draft three packs with seven bots, then build your deck'], ['list', 'Paste a list', 'One card on each line, such as "1 Ponder" and "8 Island"']] as const).map(([k, title, text]) => (
              <button key={k} type="button" role="radio" aria-checked={deck === k} className={`option ${deck === k ? 'option-on' : ''}`} onClick={() => setDeck(k)}><b>{title}</b><span className="text-dim">{text}</span></button>
            ))}
          </div>
          {deck === 'draft' && <button type="button" disabled={off} className="btn-main mt-4" onClick={() => send({ t: 'draft' })}>{state.hasDeck ? 'Start a new draft' : 'Start the draft'}</button>}
          {deck === 'list' && <div className="mt-4"><textarea value={list} onChange={e => setList(e.target.value)} onBlur={() => list.trim() && send({ t: 'check', list })} rows={10} aria-label="Deck list" placeholder={'1 Ponder\n1 Citadel Preacher\n8 Island\n8 Plains'} className="w-full p-3 font-mono text-sm" />{state.checked && list.trim() && <p role="status">{state.checked.problem ?? `Ready: ${state.checked.size} cards`}</p>}</div>}
        </section>

        <section aria-labelledby="foe-title" className="flex flex-col gap-7">
          <div>
            <h2 id="foe-title" className="text-3xl mb-4">Against the bot</h2>
            <div role="radiogroup" aria-label="Bot strength" className="flex gap-2 mb-2">{LEVELS.map(([k, t]) => <button key={k} type="button" role="radio" aria-checked={level === k} onClick={() => setLevel(k)} className={`option option-small ${level === k ? 'option-on' : ''}`}><b>{t}</b></button>)}</div>
            <p className="text-dim mb-3">{LEVELS.find(l => l[0] === level)![2]}</p>
            <button type="button" className="btn-main w-full" disabled={off || busy || (deck === 'draft' && !state.hasDeck)} onClick={() => send({ t: 'bot', level, deck: which })}>Play the bot</button>
          </div>
          <div>
            <h2 className="text-3xl mb-4">Against a person</h2>
            <label className="block mb-4">Your name<input value={name} maxLength={20} onChange={e => setName(e.target.value)} onBlur={() => name.trim() && name !== state.name && rename(name.trim())} placeholder="Painter" className="block w-full mt-1 px-3 py-2" /></label>
            {busy ? <div role="status" className="panel-light"><p className="mb-3">{state.room ? <>Give your friend this code: <b className="font-display text-3xl tracking-widest ml-2">{state.room}</b></> : 'Looking for an opponent…'}</p><button type="button" className="btn-quiet" onClick={() => send({ t: 'cancel' })}>Cancel</button></div> : <>
              <button type="button" className="btn-main w-full mb-3" disabled={off || (deck === 'draft' && !state.hasDeck)} onClick={() => send({ t: 'queue', deck: which })}>{state.waiting ? 'Play the person waiting' : 'Find an opponent'}</button>
              <div className="flex gap-2"><button type="button" className="btn-quiet flex-1" disabled={off || (deck === 'draft' && !state.hasDeck)} onClick={() => send({ t: 'host', deck: which })}>Invite a friend</button>
                <form className="flex gap-2 flex-1" onSubmit={e => { e.preventDefault(); send({ t: 'join', code, deck: which }); }}><input value={code} onChange={e => setCode(e.target.value.toUpperCase())} maxLength={4} aria-label="Code from a friend" placeholder="Code" className="w-24 px-3 uppercase tracking-widest" /><button className="btn-quiet flex-1" disabled={off || code.length !== 4}>Join</button></form></div>
            </>}
            {!off && <p className="text-dim mt-4">{state.online === 1 ? 'Nobody else is here right now' : `${state.online} people here now`}</p>}
          </div>
        </section>
      </div>
    </>
  );
}

const order = (a: DraftCard, b: DraftCard) => Number(a.land) - Number(b.land) || a.colors.length - b.colors.length || a.colors.localeCompare(b.colors) || value(a) - value(b) || a.name.localeCompare(b.name);
const value = (c: DraftCard) => (c.cost.split(' // ')[0].match(/\{[^}]+\}/g) ?? []).reduce((n, s) => n + (/^\{\d+\}$/.test(s) ? Number(s.slice(1, -1)) : s === '{X}' ? 0 : 1), 0);

function DraftRoom({ game }: { game: GameApi }) {
  const d = game.state.draft!, [sel, setSel] = useState<string | null>(null);
  useEffect(() => setSel(null), [d.round, d.pick]);
  const take = (n: string) => game.send({ t: 'pick', name: n });
  const taken = useMemo(() => [...d.taken].sort(order), [d.taken]);
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4 mb-5"><h1 className="text-4xl">Pack {d.round}, pick {d.pick}</h1><button type="button" className="btn-main" disabled={!sel} onClick={() => sel && take(sel)}>{sel ? `Take ${sel}` : 'Choose a card'}</button></div>
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3 mb-10">{d.pack.map(c => <button key={c.name} type="button" aria-pressed={sel === c.name} className={`draft-card ${sel === c.name ? 'tile-picked' : ''}`} onClick={() => (sel === c.name ? take(c.name) : setSel(c.name))} aria-label={c.name}><FullCard card={asCard(c)} className="w-full rounded-lg" /></button>)}</div>
      <h2 className="text-2xl mb-3">Your cards ({d.taken.length})</h2>
      <ul className="columns-2 sm:columns-3 lg:columns-4 gap-6">{taken.map((c, i) => <li key={`${c.name}${i}`} className="flex justify-between gap-2 py-1 break-inside-avoid"><span>{c.name}</span><Cost cost={c.cost} size={15} /></li>)}</ul>
    </>
  );
}

const BASICS = ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'];
function DeckRoom({ game, build }: { game: GameApi; build: BuildState }) {
  const [main, setMain] = useState<string[]>(() => build.main.filter(n => !BASICS.includes(n))), [lands, setLands] = useState<Record<string, number>>(() => Object.fromEntries(BASICS.map(b => [b, build.main.filter(n => n === b).length]))), [look, setLook] = useState<DraftCard | null>(build.pool[0] ?? null);
  const size = main.length + Object.values(lands).reduce((a, b) => a + b, 0), left = [...build.pool].sort(order).filter(c => !main.includes(c.name)), inDeck = [...build.pool].sort(order).filter(c => main.includes(c.name));
  const curve = [0, 1, 2, 3, 4, 5, 6].map(v => inDeck.filter(c => !c.land && (v === 6 ? value(c) >= 6 : value(c) === v)).length);
  const line = (c: DraftCard, add: boolean) => <li key={c.name}><button type="button" className="deck-line" onMouseEnter={() => setLook(c)} onFocus={() => setLook(c)} onClick={() => setMain(m => (add ? [...m, c.name] : m.filter(x => x !== c.name)))} aria-label={`${add ? 'Add' : 'Remove'} ${c.name}`}><span>{c.name}</span><Cost cost={c.cost} size={15} /></button></li>;
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4 mb-2"><h1 className="text-4xl">Build your deck</h1><button type="button" className="btn-main" disabled={size < 40} onClick={() => game.send({ t: 'deck', main: [...main, ...BASICS.flatMap(b => Array(lands[b]).fill(b))] })}>{size < 40 ? `${size} of 40 cards` : `Use this deck (${size} cards)`}</button></div>
      <p className="text-dim mb-6">This is the deck the bot would build from your picks. Click a card to move it.</p>
      <div className="grid lg:grid-cols-[260px_1fr_1fr] gap-8 items-start">
        <div className="hidden lg:block sticky top-4">{look && <FullCard big card={asCard(look)} className="w-full rounded-xl" />}</div>
        <section><h2 className="text-2xl mb-2">Deck ({size})</h2>
          <div className="flex items-end gap-1 h-16 mb-4" role="img" aria-label={`Cards by cost: ${curve.map((n, i) => `${n} cost ${i === 6 ? '6 or more' : i}`).join(', ')}`}>{curve.map((n, i) => <div key={i} className="flex-1 text-center text-xs"><div style={{ height: n * 5 }} className="bg-[color:var(--accent)] rounded-t" />{i === 6 ? '6+' : i}</div>)}</div>
          <ul>{inDeck.map(c => line(c, false))}</ul>
          <div className="mt-4 flex flex-col gap-1">{BASICS.map(b => <div key={b} className="flex items-center justify-between"><span>{b}</span><span className="flex items-center gap-2"><button type="button" className="btn-quiet !px-4" aria-label={`Fewer ${b}`} disabled={!lands[b]} onClick={() => setLands(l => ({ ...l, [b]: l[b] - 1 }))}>−</button><b className="w-6 text-center">{lands[b]}</b><button type="button" className="btn-quiet !px-4" aria-label={`More ${b}`} onClick={() => setLands(l => ({ ...l, [b]: l[b] + 1 }))}>+</button></span></div>)}</div></section>
        <section><h2 className="text-2xl mb-2">Not in the deck ({left.length})</h2><ul>{left.map(c => line(c, true))}</ul></section>
      </div>
    </>
  );
}
