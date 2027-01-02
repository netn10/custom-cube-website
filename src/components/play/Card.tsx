'use client';
import { isRotatedCardType } from '@/components/CardArt';
import { art, type CardView } from './useGame';

const PIP: Record<string, string> = { W: '#E9DDB8', U: '#84B4DD', B: '#A898A8', R: '#EC8066', G: '#78C4B8', C: '#C9D3DD' };

/** Mana symbols drawn as paint dots. */
export function Cost({ cost, size = 18 }: { cost?: string; size?: number }) {
  const parts = (cost ?? '').match(/\{[^}]+\}|\/\//g) ?? [];
  if (!parts.length) return null;
  return (
    <span className="inline-flex items-center gap-[3px] align-middle" aria-label={`Cost ${cost}`}>
      {parts.map((s, i) => {
        if (s === '//') return <span key={i} aria-hidden>/</span>;
        const t = s.slice(1, -1), c = t.split('').filter(x => PIP[x]);
        const bg = c.length > 1 ? `linear-gradient(135deg, ${PIP[c[0]]} 50%, ${PIP[c[1]]} 50%)` : PIP[c[0]] ?? '#C9D3DD';
        if (t === 'T' || t === 'Q') return <svg key={i} aria-hidden width={size} height={size} viewBox="0 0 20 20"><circle cx="10" cy="10" r="10" fill="#C9D3DD" /><path d="M6 12a4.5 4.5 0 1 0 1-5M7 3v4h4" transform={t === 'Q' ? 'matrix(-1 0 0 1 20 0)' : undefined} fill="none" stroke="#0E1822" strokeWidth="2" strokeLinecap="round" /></svg>;
        return <span key={i} aria-hidden style={{ width: size, height: size, background: bg, fontSize: size * 0.66, lineHeight: `${size}px` }} className="inline-block rounded-full text-center font-bold text-[#0E1822]">{/P$/.test(t) ? 'φ' : t.replace(/[WUBRGC/]/g, '')}</span>;
      })}
    </span>
  );
}

const LAND_PAINT: Record<string, [string, string, string]> = { Plains: ['#E9DDB8', '#D9B65C', '#A9782F'], Island: ['#9CC4E6', '#4A80BC', '#24507F'], Swamp: ['#8B7C8E', '#54465B', '#2B2331'], Mountain: ['#F0A58C', '#C4492F', '#6E2418'], Forest: ['#9CD0C4', '#46998C', '#1F5148'] };
/** Basic lands have no picture in the cube, so they get a small painted landscape. */
function LandPaint({ name }: { name: string }) {
  const [sky, hill, near] = LAND_PAINT[name];
  return (
    <svg aria-hidden viewBox="0 0 100 74" preserveAspectRatio="xMidYMid slice" className="typeset-land" style={{ background: sky }}>
      <circle cx="74" cy="19" r="9" fill="#F7F4EC" opacity=".85" />
      {name === 'Mountain' ? <path d="M0 58 24 20 40 42 58 12 100 60V74H0Z" fill={hill} /> : name === 'Forest' ? <path d="M0 74V44L9 22 18 44 27 16 37 44 47 24 56 46 66 20 76 46 86 28 100 50V74Z" fill={hill} /> : name === 'Island' ? <path d="M22 46C34 28 50 26 62 46ZM0 46H100V74H0Z" fill={hill} /> : <path d="M0 46C22 34 42 50 62 42S88 38 100 44V74H0Z" fill={hill} />}
      <path d="M0 62C20 54 38 66 60 59S88 58 100 62V74H0Z" fill={near} />
    </svg>
  );
}
/** Rules text with its mana symbols drawn. */
const Rules = ({ text }: { text?: string }) => <>{(text ?? '').split(/((?:\{[^}]+\})+)/).map((t, i) => (t[0] === '{' ? <Cost key={i} cost={t} size={13} /> : t))}</>;

/** The whole card, for reading. Cards without a picture (such as ones the model wrote) are typeset. */
export function FullCard({ card, big, className = '', style }: { card: CardView; /** Large enough to read. */ big?: boolean; className?: string; style?: React.CSSProperties }) {
  if (card.hidden) return <div className={`card-back ${className}`} style={style} role="img" aria-label="A hidden card" />;
  if (card.img) return isRotatedCardType(card.type)
    ? <div className={`battle-frame ${className}`} style={style}><span aria-hidden className="loading-name">{card.name}</span><img src={art(card.img, big ? 'l' : 's')} alt={card.name} draggable={false} className="battle-rotate" /></div>
    : <span role="img" aria-label={card.name} className={`card-img ${className}`} style={style}><span aria-hidden className="loading-name">{card.name}</span><img src={art(card.img, big ? 'l' : 's')} alt="" draggable={false} /></span>;
  return (
    <div className={`typeset ${className}`} style={style}>
      <div className="flex items-center justify-between gap-1 font-bold leading-tight"><span>{card.name}</span><Cost cost={card.cost} size={13} /></div>
      {LAND_PAINT[card.name] ? <LandPaint name={card.name} /> : <div className="typeset-art" style={{ background: PIP[card.colors?.[0] ?? 'C'] }} />}
      <div className="font-bold leading-tight typeset-line">{card.type}</div>
      <div className="whitespace-pre-line leading-snug flex-1 overflow-hidden"><Rules text={card.text} /></div>
      {card.p !== undefined && <div className="self-end font-bold">{card.p}/{card.t}</div>}
    </div>
  );
}

const SHORT: Record<string, string> = { flying: 'Flying', trample: 'Trample', haste: 'Haste', lifelink: 'Lifelink', deathtouch: 'Deathtouch', 'first strike': 'First strike', 'double strike': 'Double strike', vigilance: 'Vigilance', hexproof: 'Hexproof', indestructible: 'Indestructible', menace: 'Menace', reach: 'Reach', defender: 'Defender', ward: 'Ward', 'cant block': "Can't block", 'cant attack': "Can't attack", 'cant be blocked': "Can't be blocked" };

/** A basic land shows its color under its name. */
const LAND: Record<string, string> = { Plains: '#E9DDB8', Island: '#84B4DD', Swamp: '#A898A8', Mountain: '#EC8066', Forest: '#78C4B8' };

/** A permanent on the table: its art, name, size and whatever is on it. */
export function Tile({ card, glow, onClick, onLook, onMenu, picked, small, count }: { onMenu?: (e: React.MouseEvent, c: CardView) => void; card: CardView; glow?: 'can' | 'target' | 'attack' | 'block'; onClick?: () => void; onLook: (c: CardView | null) => void; picked?: boolean; small?: boolean; count?: number }) {
  const counters = Object.entries(card.counters ?? {}).filter(([k]) => k !== 'loyalty'), changed = card.p !== undefined && card.basePT && card.basePT !== `${card.p}/${card.t}`;
  return (
    <button type="button" data-obj={card.id} onClick={onClick} onMouseEnter={() => onLook(card)} onFocus={() => onLook(card)} onMouseLeave={() => onLook(null)} onContextMenu={e => onMenu?.(e, card)}
      className={`tile ${small ? 'tile-small' : ''} ${card.tapped ? 'tile-tapped' : ''} ${glow ? `glow-${glow}` : ''} ${picked ? 'tile-picked' : ''} ${card.attacking ? 'tile-attacking' : ''}`}
      aria-label={`${card.name}${card.p !== undefined ? `, ${card.p}/${card.t}` : ''}${card.tapped ? ', tapped' : ''}${card.sick ? ', just arrived' : ''}${glow ? ', can be chosen' : ''}`}>
      {card.img ? <img src={art(card.img)} alt="" draggable={false} className={isRotatedCardType(card.type) ? 'tile-art-wide' : 'tile-art'} /> : <span className="tile-blank" style={{ background: PIP[card.colors?.[0] ?? 'C'] }} />}
      {count !== undefined && count > 1 && <span className="tile-count">×{count}</span>}
      {!small && (counters.length > 0 || card.sick || (card.kw?.length ?? 0) > 0) && (
        <span className="tile-tags">
          {counters.map(([k, n]) => <span key={k} className="tag tag-counter">{n > 1 ? `${n} ` : ''}{k}</span>)}
          {(card.kw ?? []).slice(0, 2).map(k => <span key={k} className="tag">{SHORT[k] ?? k[0].toUpperCase() + k.slice(1)}</span>)}
          {(card.kw?.length ?? 0) > 2 && <span className="tag">+{card.kw!.length - 2}</span>}
          {card.sick && <span className="tag tag-dim">New</span>}
        </span>
      )}
      <span className={`tile-name ${card.p === undefined && card.loyalty === undefined ? '!pr-2' : ''}`} style={small && LAND[card.name] ? { background: LAND[card.name], color: '#0A1219', fontWeight: 600 } : undefined}><span>{card.name}</span></span>
      {card.p !== undefined && <span className={`tile-pt ${changed ? 'tile-pt-changed' : ''} ${card.damage ? 'tile-pt-hurt' : ''}`}>{card.p}/{card.damage ? card.t! - card.damage : card.t}</span>}
      {card.loyalty !== undefined && <span className="tile-pt">{card.loyalty}</span>}
    </button>
  );
}
