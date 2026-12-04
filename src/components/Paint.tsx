'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';

/* Mana colours mixed as paint. */
export const MANA_PAINT: Record<string, string> = {
  W: '#E9DDB8',
  U: '#4C7FB0',
  B: '#4A4038',
  R: '#C2482F',
  G: '#4F8A55',
  C: '#A99A80',
};

export const MANA_NAME: Record<string, string> = {
  W: 'White',
  U: 'Blue',
  B: 'Black',
  R: 'Red',
  G: 'Green',
  C: 'Colorless',
};

/*
  One hidden SVG holding the brush filter every stroke uses: the turbulence
  roughens the stroke's edges, the streak mask leaves bristle gaps and the last
  pass varies the paint's density. The filter region is in user space and much
  larger than any stroke, so wide strokes are never clipped.
*/
export function PaintDefs() {
  return (
    <svg width="0" height="0" aria-hidden="true" style={{ position: 'absolute' }}>
      <defs>
        <filter id="brush" filterUnits="userSpaceOnUse" x="-40" y="-60" width="480" height="200">
          <feTurbulence type="fractalNoise" baseFrequency=".018 .22" numOctaves={3} seed={3} result="n" />
          <feDisplacementMap in="SourceGraphic" in2="n" scale={16} xChannelSelector="R" yChannelSelector="G" result="d" />
          <feTurbulence type="fractalNoise" baseFrequency=".006 .32" numOctaves={2} seed={11} result="s" />
          <feColorMatrix in="s" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  -1.1 0 0 0 1.42" result="streaks" />
          <feComposite in="d" in2="streaks" operator="in" result="p" />
          <feTurbulence type="fractalNoise" baseFrequency=".01 .18" numOctaves={2} seed={5} result="t" />
          <feColorMatrix in="t" type="matrix" values=".35 0 0 0 .65  .35 0 0 0 .65  .35 0 0 0 .65  0 0 0 0 1" result="shade" />
          <feComposite in="p" in2="shade" operator="arithmetic" k1={1} k2={0} k3={0} k4={0} />
        </filter>
      </defs>
    </svg>
  );
}

type StrokeProps = {
  /** One colour, or two blended along the stroke. */
  colors: string[];
  className?: string;
  /** Varies the stroke's curve so a row of strokes doesn't look stamped. */
  variant?: number;
  thickness?: number;
  opacity?: number;
};

/* A single brush stroke, stretched to fill its box. */
export function BrushStroke({ colors, className = '', variant = 0, thickness = 34, opacity = 1 }: StrokeProps) {
  const id = `stroke-${colors.join('').replace(/[^a-z0-9]/gi, '')}-${variant}`;
  const a = colors[0];
  const b = colors[1] ?? colors[0];
  const v = variant % 5;
  const d = `M14 ${30 + (v % 3) - 1} C80 ${16 + (v % 4)} 170 ${42 - (v % 3)} 246 ${26 + (v % 2)}`;
  return (
    <svg viewBox="0 0 260 58" preserveAspectRatio="none" className={className} aria-hidden="true">
      <defs>
        <linearGradient id={id} x1="0" x2="1">
          <stop offset=".38" stopColor={a} />
          <stop offset=".62" stopColor={b} />
        </linearGradient>
      </defs>
      <path
        d={d}
        stroke={`url(#${id})`}
        strokeWidth={thickness}
        strokeLinecap="round"
        fill="none"
        filter="url(#brush)"
        opacity={opacity}
      />
    </svg>
  );
}

/* A colour-identity swatch: the mana colours brushed into one stroke. */
export function ManaSwatch({ colors, className = '', variant = 0 }: { colors: string[]; className?: string; variant?: number }) {
  const paints = (colors.length ? colors : ['C']).map(c => MANA_PAINT[c] ?? MANA_PAINT.C);
  return <BrushStroke colors={paints} className={className} variant={variant} />;
}

/* Small round pips in mana paint, for tight spaces. */
export function ManaPips({ colors, size = 14 }: { colors: string[]; size?: number }) {
  return (
    <span className="inline-flex gap-1 align-middle">
      {colors.map(c => (
        <span
          key={c}
          title={MANA_NAME[c] ?? c}
          className="inline-block rounded-full"
          style={{
            width: size,
            height: size,
            background: MANA_PAINT[c] ?? MANA_PAINT.C,
            boxShadow: 'inset 0 -2px 0 rgba(0,0,0,.25), 0 0 0 1px rgba(0,0,0,.25)',
          }}
        />
      ))}
    </span>
  );
}

export type FeaturedPainting = {
  card: string;
  artist: string;
  imageUrl: string;
};

/*
  Shows the art box of a full card image. Standard frames put the art at
  x 155-1855, y 319-1561 of a 2010x2814 card (same proportions at other sizes),
  so the card image is scaled and positioned until only that box shows.
*/
// Inset ~1% from the frame line so older scans' frame edges never show.
const ART_BOX = { x0: 178 / 2010, x1: 1832 / 2010, y0: 336 / 2814, y1: 1544 / 2814 };
export function artBoxStyle(imageUrl: string): React.CSSProperties {
  const w = ART_BOX.x1 - ART_BOX.x0;
  const h = ART_BOX.y1 - ART_BOX.y0;
  return {
    backgroundImage: `url("${imageUrl}")`,
    backgroundSize: `${100 / w}% ${100 / h}%`,
    backgroundPosition: `${(ART_BOX.x0 / (1 - w)) * 100}% ${(ART_BOX.y0 / (1 - h)) * 100}%`,
    backgroundRepeat: 'no-repeat',
  };
}

const BRUSHED_EDGE_MASK =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1000 720' preserveAspectRatio='none'%3E%3Cfilter id='r' x='-5%25' y='-5%25' width='110%25' height='110%25'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.012 .05' numOctaves='4' seed='7'/%3E%3CfeDisplacementMap in='SourceGraphic' scale='80'/%3E%3CfeGaussianBlur stdDeviation='5'/%3E%3C/filter%3E%3Cpath d='M70 60 L955 38 L975 682 L95 690 C40 560 25 250 70 60Z' fill='white' filter='url(%23r)'/%3E%3C/svg%3E\")";

/* A painting with brushed, torn edges that fade into the canvas, and its credit. */
export function PaintedArt({
  paintings,
  className = '',
  intervalMs = 9000,
  fadeLeft = false,
}: {
  paintings: FeaturedPainting[];
  className?: string;
  intervalMs?: number;
  /** Also fade the painting out towards its left edge, under text. */
  fadeLeft?: boolean;
}) {
  const [index, setIndex] = useState(0);
  useEffect(() => {
    if (paintings.length < 2) return;
    const t = setInterval(() => setIndex(i => (i + 1) % paintings.length), intervalMs);
    return () => clearInterval(t);
  }, [paintings.length, intervalMs]);

  if (!paintings.length) return null;
  // The list can be swapped for a new one (e.g. random picks arriving).
  const shown = index % paintings.length;
  const current = paintings[shown];

  // The painting is a link to its card's page.
  const href = `/card/${encodeURIComponent(current.card)}`;

  return (
    <figure className={`group ${className || 'relative'}`}>
      <Link href={href} aria-label={`Open ${current.card}`} className="absolute inset-0 block">
      <div
        className="absolute inset-0"
        style={
          fadeLeft
            ? {
                WebkitMaskImage: `${BRUSHED_EDGE_MASK}, linear-gradient(90deg, transparent 0%, #000 42%)`,
                maskImage: `${BRUSHED_EDGE_MASK}, linear-gradient(90deg, transparent 0%, #000 42%)`,
                WebkitMaskSize: '100% 100%, 100% 100%',
                maskSize: '100% 100%, 100% 100%',
                WebkitMaskComposite: 'source-in',
                maskComposite: 'intersect',
              }
            : { WebkitMaskImage: BRUSHED_EDGE_MASK, maskImage: BRUSHED_EDGE_MASK, WebkitMaskSize: '100% 100%', maskSize: '100% 100%' }
        }
      >
        {paintings.map((p, i) => (
          <div
            key={p.imageUrl}
            className="absolute inset-0 transition-opacity duration-[1800ms] ease-in-out"
            style={{ ...artBoxStyle(p.imageUrl), opacity: i === shown ? 1 : 0 }}
            role="img"
            aria-label={`${p.card}, art by ${p.artist}`}
          />
        ))}
      </div>
      </Link>
      <figcaption className="absolute right-6 bottom-4 text-right text-sm leading-snug" style={{ textShadow: '0 1px 8px rgba(0,0,0,.8)' }}>
        <Link href={href} className="block font-medium text-[#EEE9DD] group-hover:text-[color:var(--accent)] transition-colors">
          {current.card} <span aria-hidden="true">→</span>
        </Link>
        <span className="italic text-[#C9D2DA]">painted by {current.artist}</span>
      </figcaption>
    </figure>
  );
}
