'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { getArchetypes, getRandomArchetypeCards, getRandomPack, getCards } from '@/lib/api';
import { Archetype, Card } from '@/types/types';
import RelatedFaceCard from '@/components/RelatedFaceCard';
import CardArt from '@/components/CardArt';
import { BrushStroke, ManaSwatch, MANA_NAME, PaintedArt, FeaturedPainting } from '@/components/Paint';
import { featuredPaintings } from '@/data/featuredArt';

// Archetypes in colour-wheel order: the five allied pairs, then the five enemy pairs.
const COLOR_WHEEL = ['WU', 'UB', 'BR', 'RG', 'GW', 'WB', 'BG', 'GU', 'UR', 'RW'];

const NOT_FOUND_SVG =
  'data:image/svg+xml;charset=UTF-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%22100%22%20height%3D%22140%22%3E%3Crect%20width%3D%22100%22%20height%3D%22140%22%20fill%3D%22%23211B15%22%2F%3E%3C%2Fsvg%3E';

function hasRelatedFace(card: Card) {
  return Array.isArray(card.relatedFace) ? card.relatedFace.length > 0 : !!card.relatedFace;
}

/* A card image that links to its page; double-faced cards flip on hover. */
function CardImage({ card, className = '' }: { card: Card; className?: string }) {
  return (
    <Link href={`/card/${encodeURIComponent(card.name)}`} className={`block card-hang overflow-hidden ${className}`}>
      {hasRelatedFace(card) ? (
        <RelatedFaceCard card={card} className="w-full h-full" />
      ) : (
        <CardArt
          type={card.type}
          src={card.imageUrl || '/card-back.jpg'}
          alt={card.name}
          className="w-full h-full object-cover"
          loading="lazy"
          onError={e => {
            e.currentTarget.src = NOT_FOUND_SVG;
          }}
        />
      )}
    </Link>
  );
}

// Frames whose art isn't in the standard box, so the hero's crop wouldn't fit.
const ODD_FRAMES = /\b(Planeswalker|Saga|Class|Battle|Room|Case|Siege)\b/i;
// The hero credits a painter; art made with these tools isn't shown there.
const AI_CREDIT = /dall|chatgpt|gpt|midjourney|nano banana|imagen|leonardo|nightcafe|craiyon|gemini|\bbing\b|a\.i\b|dreamworld|stable diff|firefly/i;

/* Random custom cards from the cube whose art can hang in the hero. */
function heroPaintingsFrom(cards: Card[]): FeaturedPainting[] {
  const seen = new Set<string>();
  const out: FeaturedPainting[] = [];
  for (const c of cards) {
    // Only the cube's own cards, not official printings.
    if (!c.custom || !c.imageUrl || !c.artist || seen.has(c.name)) continue;
    // Split, Room and Adventure cards are laid out sideways or in halves.
    if (c.name.includes('//') || (c.type || '').includes('//')) continue;
    if (ODD_FRAMES.test(c.type || '') || AI_CREDIT.test(c.artist)) continue;
    seen.add(c.name);
    out.push({ card: c.name, artist: c.artist, imageUrl: c.imageUrl });
  }
  return out;
}

function colorNames(colors: string[]) {
  return colors.map(c => MANA_NAME[c] ?? c).join(' · ');
}

export default function Home() {
  const [archetypes, setArchetypes] = useState<Archetype[]>([]);
  const [archetypeCards, setArchetypeCards] = useState<Card[]>([]);
  const [studioCards, setStudioCards] = useState<Card[]>([]);
  const [cardCount, setCardCount] = useState<number | null>(null);
  const [heroPaintings, setHeroPaintings] = useState<FeaturedPainting[]>(featuredPaintings);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [pack, setPack] = useState<Card[]>([]);
  const [packState, setPackState] = useState<'sealed' | 'opening' | 'open'>('sealed');
  const packRef = useRef<HTMLElement>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const [archetypeData, sampleCards] = await Promise.all([getArchetypes(), getRandomArchetypeCards()]);
      setArchetypes(archetypeData);
      setArchetypeCards(Array.isArray(sampleCards) ? sampleCards.map(c => ({ ...c, archetypes: c.archetypes || [] })) : []);
    } catch (err) {
      console.error('Error loading the home page:', err);
      setError('The studio is closed for a moment. Please try again.');
    } finally {
      setLoading(false);
    }
    getRandomPack(4)
      .then(d => setStudioCards(d?.pack ?? []))
      .catch(() => setStudioCards([]));
    // Any custom card in the cube can be the hero: draw a random handful each visit.
    getRandomPack(40)
      .then(d => {
        const picks = heroPaintingsFrom(d?.pack ?? []).slice(0, 10);
        if (picks.length) setHeroPaintings(picks);
      })
      .catch(() => undefined);
    getCards({ limit: 1 })
      .then(d => setCardCount(typeof d?.total === 'number' ? d.total : null))
      .catch(() => setCardCount(null));
  };

  useEffect(() => {
    load();
  }, []);

  const sortedArchetypes = useMemo(() => {
    return [...archetypes].sort((a, b) => {
      const ai = COLOR_WHEEL.indexOf(a.colors.join(''));
      const bi = COLOR_WHEEL.indexOf(b.colors.join(''));
      if (ai !== -1 && bi !== -1) return ai - bi;
      if (ai !== -1) return -1;
      if (bi !== -1) return 1;
      return a.name.localeCompare(b.name);
    });
  }, [archetypes]);

  // One sample card per archetype: a card that lists the archetype, else one in its colours.
  const samples = useMemo(() => {
    const out: Record<string, Card | undefined> = {};
    for (const a of archetypes) {
      const listed = archetypeCards.filter(c => c.imageUrl && c.archetypes?.includes(a.name));
      const sameColors = archetypeCards.filter(
        c => c.imageUrl && c.colors?.length === a.colors.length && a.colors.every(col => c.colors.includes(col)),
      );
      const pool = listed.length ? listed : sameColors;
      out[a.id] = pool.length ? pool[Math.floor(Math.random() * pool.length)] : undefined;
    }
    return out;
  }, [archetypes, archetypeCards]);

  const openPack = async () => {
    if (packState === 'opening') return;
    setPackState('opening');
    packRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    try {
      const data = await getRandomPack(15);
      setPack((data?.pack ?? []).slice(0, 15));
      setPackState('open');
    } catch (err) {
      console.error('Error opening a pack:', err);
      setPackState('sealed');
    }
  };

  return (
    <div className="space-y-28">
      {/* Hero: a painting from the cube, and the cube's one-line pitch. */}
      <section className="relative -mx-4 sm:-mx-8 min-h-[640px] lg:min-h-[700px]">
        <PaintedArt
          paintings={heroPaintings}
          fadeLeft
          className="absolute right-0 top-0 h-[420px] w-full sm:h-[520px] lg:h-[700px] lg:w-[72%]"
        />
        <div className="relative z-10 px-4 sm:px-8 pt-[380px] sm:pt-[460px] lg:pt-36 max-w-2xl">
          <p className="eyebrow">
            Six sets{cardCount ? ` · ${cardCount} cards` : ''} · {archetypes.length || 'ten'} archetypes
          </p>
          <h1 className="mt-5 text-[3.6rem] sm:text-[5rem] lg:text-[6.4rem] leading-[0.9]">
            The{' '}
            <em className="relative inline-block text-[color:var(--ink)]" style={{ fontVariationSettings: "'wdth' 100" }}>
              <BrushStroke
                colors={['#F2913A']}
                opacity={0.85}
                thickness={26}
                className="absolute -left-3 -right-2 bottom-[-0.05em] h-[0.5em] w-[calc(100%+1.25rem)] -z-10"
              />
              weird
            </em>{' '}
            side of Magic.
          </h1>
          <p className="mt-7 text-xl text-[color:var(--ink-soft)] max-w-lg">
            A cube made the way paintings are: one card at a time, by hand, with my own experience. Original cards, remixed
            classics and a few ideas that probably shouldn&apos;t exist.
          </p>
          <div className="mt-10 flex flex-wrap items-center gap-6">
            <button onClick={openPack} className="btn-paint text-lg">
              Open a pack
            </button>
            <Link href="/cube-list" className="link-paint font-medium">
              Browse {cardCount ? `all ${cardCount} cards` : 'every card'}
            </Link>
          </div>
        </div>
      </section>

      {/* A pack of fifteen, drawn at random. */}
      <section ref={packRef} id="pack" className="scroll-mt-8">
        <div className="flex flex-wrap items-end justify-between gap-4 mb-10">
          <div>
            <h2 className="heading-painted">
              Open a <em>pack</em>
            </h2>
            <p className="text-dim mt-3 text-lg">Fifteen cards, drawn at random from the whole cube.</p>
          </div>
          {packState === 'open' && (
            <button onClick={openPack} className="btn-quiet">
              Open another
            </button>
          )}
        </div>

        {packState !== 'open' ? (
          <div className="flex flex-col items-center py-6">
            <button
              onClick={openPack}
              className="relative h-[300px] w-[420px] max-w-full group"
              aria-label="Open a pack of fifteen random cards"
              disabled={packState === 'opening'}
            >
              {[-14, -7, 0, 7, 14].map((tilt, i) => (
                <img
                  key={tilt}
                  src="/card-back.jpg"
                  alt=""
                  className="absolute left-1/2 top-2 w-[170px] card-hang transition-transform duration-500 group-hover:-translate-y-2"
                  style={{
                    transform: `translateX(calc(-50% + ${tilt * 9}px)) rotate(${tilt}deg) ${packState === 'opening' ? `translateY(-${10 + i * 6}px)` : ''}`,
                    zIndex: i === 2 ? 3 : 2 - Math.abs(i - 2),
                  }}
                />
              ))}
            </button>
            <p className="mt-6 font-display text-2xl text-dim">
              {packState === 'opening' ? 'Breaking the seal…' : 'Click the pack to open it'}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-x-6 gap-y-10">
            {pack.map((card, i) => (
              <div
                key={`${card.id}-${i}`}
                className="paint-in"
                style={{ animationDelay: `${i * 70}ms`, ['--tilt' as string]: `${((i * 37) % 5) - 2}deg` } as React.CSSProperties}
              >
                <CardImage card={card} className="aspect-[2.5/3.5]" />
                <div className="gallery-caption">
                  <b>{card.name}</b>
                  <span>{[card.type?.split('—')[0]?.trim(), card.set].filter(Boolean).join(' · ')}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Ten archetypes, each a brush stroke in its two colours. */}
      <section id="archetypes">
        <div className="flex flex-wrap items-end justify-between gap-4 mb-12">
          <h2 className="heading-painted">
            Ten <em>palettes</em>
          </h2>
          <Link href="/archetypes" className="link-paint italic text-dim">
            every archetype →
          </Link>
        </div>

        {loading ? (
          <p className="font-display text-2xl text-dim py-10">Mixing the paints…</p>
        ) : error ? (
          <div className="panel p-8 text-center">
            <p className="text-lg">{error}</p>
            <button onClick={load} className="btn-paint mt-6">
              Try again
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-x-8 gap-y-14">
            {sortedArchetypes.map((a, i) => {
              const sample = samples[a.id];
              return (
                <div key={a.id} className="group reveal">
                  <Link href={`/archetypes/${a.id}`} className="block">
                    <ManaSwatch colors={a.colors} variant={i} className="w-full h-[58px] block" />
                    <p className="eyebrow mt-4">{colorNames(a.colors)}</p>
                    <h3 className="text-[1.9rem] mt-1 group-hover:text-[color:var(--accent)] transition-colors">{a.name}</h3>
                    <p className="text-dim mt-2 leading-snug">{a.description}</p>
                  </Link>
                  {sample && (
                    <div className="relative mt-6 w-[62%]" style={{ transform: `rotate(${i % 2 ? 2 : -2}deg)` }}>
                      <span className="tape" />
                      <CardImage card={sample} className="aspect-[2.5/3.5]" />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* About the cube, with a few cards taped to the studio wall. */}
      <section className="grid lg:grid-cols-[1.1fr_1fr] gap-16 items-center">
        <div>
          <h2 className="heading-painted">
            From the <em>studio</em>
          </h2>
          <div className="mt-8 space-y-5 text-lg text-[color:var(--ink-soft)] max-w-xl">
            <p>
              This cube is a journey through Magic full of what-ifs, references, nostalgia and surprises. Every color pair
              has its own archetype, and most of them play nothing like the Magic you know.
            </p>
            <p>
              The cards are written, rewritten, tested and argued over, and their art comes from artists, painters and
              photographers who are credited on every card. It drafts best with eight players, but any number works.
            </p>
            <p>
              Have an idea for a card? The studio door is open:{' '}
              <Link href="/tools" className="link-paint">
                suggest one
              </Link>
              .
            </p>
          </div>
          <div className="mt-10 flex flex-wrap gap-6 items-center">
            <Link href="/cube-list" className="btn-paint">
              Browse the cube
            </Link>
            <Link href="/about" className="link-paint">
              About the cube
            </Link>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-x-8 gap-y-12 px-4">
          {studioCards.slice(0, 4).map((card, i) => (
            <div
              key={`${card.id}-${i}`}
              className="relative reveal"
              style={{ transform: `rotate(${[-4, 3, 2, -3][i]}deg) translateY(${[0, 18, -6, 10][i]}px)` }}
            >
              <span className="tape" />
              <CardImage card={card} className="aspect-[2.5/3.5]" />
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
