'use client';
// Keeps the connection to the game server and everything it has told us.
import { useCallback, useEffect, useRef, useState } from 'react';

export interface CardView {
  id: number; name: string; zone: string; ctrl: number; owner: number; img?: string; cost?: string; type?: string; text?: string;
  p?: number; t?: number; basePT?: string; damage?: number; tapped?: boolean; sick?: boolean; token?: boolean; counters?: Record<string, number>; kw?: string[]; on?: number;
  hidden?: boolean; note?: string; creature?: boolean; land?: boolean; loyalty?: number; attacking?: boolean; colors?: string;
}
export type Target = { p?: number; o?: number; s?: number };
export interface StackView { id: number; ctrl: number; kind: string; card: CardView; text: string; key?: string; targets: Target[]; x?: number }
export interface PlayerView { name: string; life: number; poison: number; counters: Record<string, number>; pool: string[]; hand: number; library: number; top?: CardView; graveyard: CardView[]; lost?: string; speed?: number; lands: number }
export interface View {
  you: number; turn: number; active: number; step: string; priority: number; winner?: number; monarch?: number; initiative?: number; daytime?: string;
  players: PlayerView[]; hand: CardView[]; shown: CardView[]; battlefield: CardView[]; exile: CardView[]; command: CardView[]; companions: CardView[]; stack: StackView[];
  attackers: { id: number; target: Target; blockers: number[] }[]; log: string[]; logFrom: number;
}
export interface Ask { n: number; type: string; prompt: string; options: any[]; min?: number; max?: number; labels?: string[]; cards: Record<number, CardView>; isCards?: boolean; src?: number; why?: string; repeat?: boolean; total?: number; suggested?: number[]; combat?: boolean; targets?: Target[]; must?: number[]; tax?: number; /** This move can be taken back. */ undo?: boolean; /** Milliseconds to answer. */ left?: number }
export interface DraftCard { name: string; img?: string; cost: string; type: string; colors: string; land: boolean }
export type DraftState = { round: number; pick: number; pack: DraftCard[]; taken: DraftCard[] };
export type BuildState = { pool: DraftCard[]; main: string[] };

export interface GameState {
  link: 'connecting' | 'open' | 'lost'; name: string; online: number; waiting: number; trained: boolean; queued: boolean; room?: string; hasDeck: boolean;
  view?: View; ask?: Ask; you: number; names: string[]; log: string[]; waitingFor?: string; writing?: { text: string; by: string }; over?: { winner: number }; note?: { text: string; at: number };
  stops: string[]; full: boolean; yield?: string | null; auto: string[]; rewindAsk?: string; rematchAsk?: string; until?: number; draft?: DraftState; build?: BuildState; checked?: { problem: string | null; size: number };
}
const START: GameState = { link: 'connecting', name: '', online: 0, waiting: 0, trained: false, queued: false, hasDeck: false, you: 0, names: [], log: [], stops: ['my:main1', 'my:main2', 'my:block', 'their:attack', 'their:block', 'their:end'], full: false, auto: [] };
/** The game server: a given address, the one on this computer when the page is on "localhost", or else the site's own. */
const here = typeof window === 'undefined' ? undefined : window.location;
export const GAME_URL = process.env.NEXT_PUBLIC_GAME_URL || (!here || here.hostname === 'localhost' ? 'ws://localhost:4400' : `${here.protocol === 'https:' ? 'wss' : 'ws'}://${here.host}/game`);

/** A card picture: small for the table, large for reading. The cube's own come from the game server, others from Scryfall. */
export const art = (img: string, size: 's' | 'l' = 's') => (img.startsWith('/img/') ? `${GAME_URL.replace(/^ws/, 'http')}${img}-${size}.webp` : size === 's' ? img.replace('.io/large/', '.io/normal/') : img);

const store = { get: (k: string) => { try { return localStorage.getItem(k) ?? ''; } catch { return ''; } }, set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private window */ } } };

export function useGame() {
  const [state, setState] = useState<GameState>(START);
  const socket = useRef<WebSocket | null>(null), key = useRef(''), now = useRef(state);
  now.current = state;
  const send = useCallback((m: any) => { if (socket.current?.readyState === 1) socket.current.send(JSON.stringify(m)); }, []);

  // Some hosts put a site to sleep when no page is asked for in half an hour, match or not.
  const playing = !!state.view && !state.over;
  useEffect(() => { if (!playing) return; const t = setInterval(() => { void fetch(`${GAME_URL.replace(/^ws/, 'http')}/health`).catch(() => {}); }, 10 * 60_000); return () => clearInterval(t); }, [playing]);

  useEffect(() => {
    let stop = false, tries = 0, timer: ReturnType<typeof setTimeout>;
    try { key.current = sessionStorage.getItem('cube-play-key') ?? ''; } catch { /* private window */ }
    try { const s = JSON.parse(store.get('cube-play-stops') || 'null'); if (Array.isArray(s)) { now.current = { ...now.current, stops: s }; setState(x => ({ ...x, stops: s })); } } catch { /* keep the usual stops */ }
    const open = () => {
      const ws = new WebSocket(`${GAME_URL}/?key=${encodeURIComponent(key.current)}`); socket.current = ws;
      const set = (more: Partial<GameState> | ((s: GameState) => Partial<GameState>)) => setState(s => ({ ...s, ...(typeof more === 'function' ? more(s) : more) }));
      ws.onmessage = e => {
        const m = JSON.parse(e.data);
        switch (m.t) {
          case 'hello': tries = 0; key.current = m.key; try { sessionStorage.setItem('cube-play-key', m.key); } catch { /* private window */ }
            set(s => ({ link: 'open', name: m.name, hasDeck: m.hasDeck, queued: false, room: undefined, ...(m.playing ? {} : { view: s.over ? s.view : undefined, ask: undefined }) }));
            if (m.name === 'Painter' && store.get('cube-play-name')) ws.send(JSON.stringify({ t: 'name', name: store.get('cube-play-name') })); break;
          case 'named': store.set('cube-play-name', m.name); set({ name: m.name }); break;
          case 'lobby': set({ online: m.online, waiting: m.waiting, trained: m.trained }); break;
          case 'queued': set({ queued: true }); break;
          case 'room': set({ room: m.code }); break;
          case 'cancelled': set({ queued: false, room: undefined }); break;
          case 'start': ws.send(JSON.stringify({ t: 'stops', stops: now.current.stops, full: now.current.full }));
            set({ you: m.you, names: m.names, queued: false, room: undefined, over: undefined, view: undefined, ask: undefined, log: [], build: undefined, draft: undefined, writing: undefined, yield: null, auto: [], rewindAsk: undefined, rematchAsk: undefined });
            for (const u of m.art ?? []) { const i = new Image(); i.src = art(u); } // have your deck's pictures ready
            break;
          case 'view': set(s => ({ view: m.view, log: [...(m.view.logFrom === 0 ? [] : s.log), ...m.view.log].slice(-300) })); break;
          case 'ask': set({ ask: m.ask, waitingFor: undefined, until: m.ask.left ? Date.now() + m.ask.left : undefined }); break;
          case 'waiting': set({ waitingFor: m.name, until: m.left ? Date.now() + m.left : undefined }); break;
          case 'rewindAsk': set({ rewindAsk: m.name }); break;
          case 'rematchAsk': set({ rematchAsk: m.name }); break;
          case 'writing': set({ writing: { text: m.text, by: m.by } }); break;
          case 'written': set({ writing: undefined }); break;
          case 'settings': set({ stops: m.stops, full: m.full, yield: m.yield, auto: m.auto }); break;
          case 'over': set({ over: { winner: m.winner }, ask: undefined, writing: undefined, waitingFor: undefined, until: undefined, rewindAsk: undefined }); break;
          case 'draft': set({ draft: m, build: undefined, hasDeck: false }); break;
          case 'build': set({ build: m, draft: undefined }); break;
          case 'deckSaved': set({ hasDeck: true, build: undefined }); break;
          case 'checked': set({ checked: m }); break;
          case 'note': case 'error': set({ note: { text: m.text, at: Date.now() } }); break;
        }
      };
      ws.onclose = e => { if (stop || socket.current !== ws) return; set({ link: 'lost' }); if (e.code !== 4000) timer = setTimeout(open, Math.min(8000, 500 * 2 ** tries++)); };
    };
    open();
    return () => { stop = true; clearTimeout(timer); socket.current?.close(); };
  }, []);

  const answer = useCallback((a: any, more: any = {}) => { const { ask } = now.current; if (!ask) return; send({ t: 'answer', n: ask.n, a, ...more }); setState(s => (s.ask?.n === ask.n ? { ...s, ask: undefined } : s)); }, [send]);
  const setName = useCallback((name: string) => { store.set('cube-play-name', name); send({ t: 'name', name }); }, [send]);
  const setStops = useCallback((stops: string[], full: boolean) => { store.set('cube-play-stops', JSON.stringify(stops)); send({ t: 'stops', stops, full }); setState(s => ({ ...s, stops, full })); }, [send]);
  const clear = useCallback((more: Partial<GameState>) => setState(s => ({ ...s, ...more })), []);
  return { state, send, answer, setName, setStops, clear };
}
export type GameApi = ReturnType<typeof useGame>;
