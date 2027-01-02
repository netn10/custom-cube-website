'use client';
// What each key does, and the choices a player makes about how the table behaves. Kept in this browser.
import { useCallback, useEffect, useState } from 'react';

export const ACTIONS = [
  ['confirm', 'Press the big button', 'Space'],
  ['skip', "End your turn, or pass until your opponent does something", 'Enter'],
  ['yieldStack', 'Let everything on the stack resolve', 'F3'],
  ['yieldTurn', 'Pass for the rest of this turn', 'F4'],
  ['yieldAction', 'Pass until your opponent does something', 'R'],
  ['yieldAll', 'Keep passing until you cancel', 'F6'],
  ['cancel', 'Cancel, close, or stop passing', 'Escape'],
  ['undo', 'Take back your last move', 'Ctrl+Z'],
  ['attackAll', 'Attack with everything, or with nothing', 'A'],
  ['full', 'Full control: stop at every step', 'F'],
  ['graves', 'Show both graveyards', 'G'],
  ['exile', 'Show exile', 'X'],
  ['log', 'Show or hide the log', 'L'],
  ['help', 'Show these shortcuts', '?'],
] as const;
export type ActionId = (typeof ACTIONS)[number][0];
export type YieldMode = 'stack' | 'turn' | 'action' | 'all';
/** Passing buttons that can sit beside the big button. */
export const PASSES: [YieldMode, ActionId, string][] = [['stack', 'yieldStack', 'Resolve all'], ['turn', 'yieldTurn', 'Pass this turn'], ['action', 'yieldAction', 'Pass until they act'], ['all', 'yieldAll', 'Keep passing']];

export interface Prefs { keys: Record<ActionId, string>; stars: YieldMode[]; confirmAttack: boolean; confirmMana: boolean; sound: boolean; motion: 'full' | 'quick' | 'none'; log: boolean }
const DEFAULTS: Prefs = { keys: Object.fromEntries(ACTIONS.map(a => [a[0], a[2]])) as Record<ActionId, string>, stars: ['action'], confirmAttack: false, confirmMana: true, sound: true, motion: 'full', log: true };

/** "Ctrl+Z", "F3", "Space", "?" */
export function keyName(e: KeyboardEvent | React.KeyboardEvent): string {
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return '';
  const letter = /^[a-z]$/i.test(e.key), base = e.key === ' ' ? 'Space' : e.key.length === 1 ? e.key.toUpperCase() : e.key;
  return `${e.ctrlKey || e.metaKey ? 'Ctrl+' : ''}${e.altKey ? 'Alt+' : ''}${e.shiftKey && (letter || e.key.length > 1 || e.key === ' ') ? 'Shift+' : ''}${base}`;
}

export function usePrefs() {
  const [prefs, setPrefs] = useState<Prefs>(DEFAULTS);
  useEffect(() => { try { const p = JSON.parse(localStorage.getItem('cube-play-prefs') ?? '{}'); setPrefs({ ...DEFAULTS, ...p, keys: { ...DEFAULTS.keys, ...p.keys } }); } catch { /* keep the defaults */ } }, []);
  const change = useCallback((more: Partial<Prefs>) => setPrefs(p => { const n = { ...p, ...more }; try { localStorage.setItem('cube-play-prefs', JSON.stringify(n)); } catch { /* private window */ } return n; }), []);
  return { prefs, change, reset: () => change(DEFAULTS) };
}

let audio: AudioContext | undefined;
/** Two soft notes: it is your move. */
export function ping() {
  try {
    audio ??= new AudioContext(); const t = audio.currentTime;
    [[523, 0], [784, 0.13]].forEach(([f, at]) => { const o = audio!.createOscillator(), g = audio!.createGain(); o.frequency.value = f; o.connect(g); g.connect(audio!.destination); g.gain.setValueAtTime(0.0001, t + at); g.gain.exponentialRampToValueAtTime(0.12, t + at + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + at + 0.35); o.start(t + at); o.stop(t + at + 0.4); });
  } catch { /* no sound here */ }
}

/** One nudge for each time you look away while the game waits for you: a sound, the tab's title, and a notification if you allowed them. */
export function useNudge(waiting: number | undefined, sound: boolean) {
  useEffect(() => {
    if (waiting === undefined) return;
    const title = document.title; let told = false;
    const tell = () => { if (!document.hidden || told) return; told = true; document.title = '● Your move'; if (sound) ping(); if (typeof Notification !== 'undefined' && Notification.permission === 'granted') { const n = new Notification('Your move', { body: 'The cube match is waiting for you.', tag: 'cube-play' }); n.onclick = () => { window.focus(); n.close(); }; } };
    const back = () => { if (!document.hidden) document.title = title; else tell(); };
    tell(); document.addEventListener('visibilitychange', back);
    return () => { document.removeEventListener('visibilitychange', back); document.title = title; };
    // A new question while you are still away is the same wait, so only the first one tells you.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waiting === undefined]);
}
