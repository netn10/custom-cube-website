'use client';

import React, { useState, useEffect } from 'react';
import { getArchetypes, getArchetypeCards, getRandomArchetypeCards } from '@/lib/api';
import { Archetype, Card } from '@/types/types';
import Image from 'next/image';
import Link from 'next/link';
import { ManaSwatch } from '@/components/Paint';
import { FaChevronDown, FaChevronUp, FaInfoCircle, FaCaretRight } from 'react-icons/fa';

// Color mapping for visual representation
const colorMap: Record<string, string> = {
  W: 'bg-mtg-white text-black',
  U: 'bg-mtg-blue text-white',
  B: 'bg-mtg-black text-white',
  R: 'bg-mtg-red text-white',
  G: 'bg-mtg-green text-white',
};

// Color name mapping
const colorNames: Record<string, string> = {
  W: 'White',
  U: 'Blue',
  B: 'Black',
  R: 'Red',
  G: 'Green',
};

export default function ArchetypesPage() {
  const [archetypes, setArchetypes] = useState<Archetype[]>([]);
  const [archetypeCards, setArchetypeCards] = useState<Card[]>([]);
  const [archetypeCardsMap, setArchetypeCardsMap] = useState<Record<string, Card[]>>({});
  const [loading, setLoading] = useState(true);
  const [cardsLoading, setCardsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expandedArchetype, setExpandedArchetype] = useState<string | null>(null);

  // Helper function to get a random item from an array
  const getRandomItem = <T,>(array: T[]): T => {
    return array[Math.floor(Math.random() * array.length)];
  };

  // Function to process and organize cards by color for an archetype
  const processArchetypeCards = (cards: Card[], archetypeColors: string[]): Card[] => {
    if (cards.length === 0) return [];
    
    // Organize cards by color
    const leftColorCards: Card[] = [];
    const rightColorCards: Card[] = [];
    const multiColorCards: Card[] = [];
    const otherCards: Card[] = [];
    
    // Only process if we have at least one color
    if (archetypeColors.length > 0) {
      const leftColor = archetypeColors[0];
      const rightColor = archetypeColors.length > 1 ? archetypeColors[archetypeColors.length - 1] : archetypeColors[0];
      
      // Sort cards into appropriate categories
      cards.forEach(card => {
        // Card has exactly one color and it's the left color
        if (card.colors.length === 1 && card.colors.includes(leftColor) && !card.colors.includes(rightColor)) {
          leftColorCards.push(card);
        }
        // Card has exactly one color and it's the right color
        else if (card.colors.length === 1 && card.colors.includes(rightColor) && !card.colors.includes(leftColor)) {
          rightColorCards.push(card);
        }
        // Card has both colors (multicolor)
        else if (card.colors.includes(leftColor) && card.colors.includes(rightColor)) {
          multiColorCards.push(card);
        }
        // Any other card
        else {
          otherCards.push(card);
        }
      });
      
      // Prepare the final cards array with random matches from each category
      const finalCards: Card[] = [];
      
      // Add a random left color card if available, otherwise use any card
      if (leftColorCards.length > 0) {
        finalCards.push(getRandomItem(leftColorCards));
      } else if (cards.length > 0) {
        finalCards.push(getRandomItem(cards));
      }
      
      // Add a random multicolor card if available, otherwise use any card
      if (multiColorCards.length > 0) {
        finalCards.push(getRandomItem(multiColorCards));
      } else if (cards.length > finalCards.length) {
        // Try to avoid duplicates by removing cards already selected
        const remainingCards = cards.filter(card => 
          !finalCards.some(selectedCard => selectedCard.id === card.id)
        );
        finalCards.push(remainingCards.length > 0 ? getRandomItem(remainingCards) : getRandomItem(cards));
      } else if (finalCards.length > 0) {
        finalCards.push({...finalCards[0]});
      }
      
      // Add a random right color card if available, otherwise use any card
      if (rightColorCards.length > 0) {
        finalCards.push(getRandomItem(rightColorCards));
      } else if (cards.length > finalCards.length) {
        // Try to avoid duplicates by removing cards already selected
        const remainingCards = cards.filter(card => 
          !finalCards.some(selectedCard => selectedCard.id === card.id)
        );
        finalCards.push(remainingCards.length > 0 ? getRandomItem(remainingCards) : getRandomItem(cards));
      } else if (finalCards.length > 0) {
        finalCards.push({...finalCards[0]});
      }
      
      // Make sure we have exactly 3 cards
      while (finalCards.length < 3 && finalCards.length > 0) {
        finalCards.push({...finalCards[finalCards.length - 1]});
      }
      
      return finalCards;
    } else {
      // If no colors, just use 3 random cards
      const finalCards: Card[] = [];
      const cardsCopy = [...cards];
      
      // Select 3 random cards without replacement if possible
      for (let i = 0; i < 3 && cardsCopy.length > 0; i++) {
        const randomIndex = Math.floor(Math.random() * cardsCopy.length);
        finalCards.push(cardsCopy[randomIndex]);
        cardsCopy.splice(randomIndex, 1); // Remove the selected card
      }
      
      // Make sure we have exactly 3 cards
      while (finalCards.length < 3 && finalCards.length > 0) {
        const lastCard = finalCards[finalCards.length - 1];
        finalCards.push({...lastCard});
      }
      
      return finalCards;
    }
  };

  // Fetch archetypes and cards only once on component mount
  useEffect(() => {
    // Track if the component is mounted to prevent state updates after unmount
    let isMounted = true;
    
    // Use a ref to track if data has been loaded
    const dataLoaded = { archetypes: false, cards: false };
    
    const fetchArchetypes = async () => {
      // Skip if already loaded
      if (dataLoaded.archetypes) return;
      
      try {
        setLoading(true);
        
        // Fetch archetypes
        const archetypesData = await getArchetypes();
        
        // Check if component is still mounted
        if (!isMounted) return;
        
        // Process archetypes to ensure they have proper IDs
        const processedArchetypes = archetypesData.map(archetype => ({
          ...archetype,
          id: archetype.id
        }));
        
        setArchetypes(processedArchetypes);
        dataLoaded.archetypes = true;
        setLoading(false);
        
        // After setting archetypes, fetch cards in parallel
        fetchArchetypeCards(processedArchetypes);
      } catch (err) {
        if (isMounted) {
          console.error('Error fetching archetypes:', err);
          setError('Failed to load archetypes. Please try again later.');
          setLoading(false);
        }
      }
    };

    // Fetch cards for a single archetype, retrying a few times before giving up.
    // On initial load we fire one request per archetype in parallel; under that
    // burst some requests transiently fail (backend under load, dropped
    // connection). Previously a single failure was silently turned into an empty
    // result, so the archetype rendered "No cards found" until a manual refresh
    // happened to succeed. Retrying with backoff makes that transient failure
    // recover on its own.
    const fetchOneArchetypeWithRetry = async (
      archetype: Archetype,
      retries = 2
    ): Promise<{ archetypeId: string; cards: Card[]; colors: string[] }> => {
      for (let attempt = 0; attempt <= retries; attempt++) {
        try {
          const { cards } = await getArchetypeCards(archetype.id, 1, 30);
          return { archetypeId: archetype.id, cards, colors: archetype.colors };
        } catch (error) {
          if (attempt === retries) {
            console.error(
              `Failed to load cards for archetype ${archetype.id} after ${retries + 1} attempts:`,
              error
            );
            return { archetypeId: archetype.id, cards: [], colors: archetype.colors };
          }
          // Back off (with a little spread) before retrying so we don't
          // immediately re-hammer a backend that's already struggling.
          await new Promise(resolve => setTimeout(resolve, 400 * (attempt + 1)));
        }
      }
      return { archetypeId: archetype.id, cards: [], colors: archetype.colors };
    };

    // Function to fetch cards for all archetypes in parallel
    const fetchArchetypeCards = async (archetypes: Archetype[]) => {
      // Skip if already loaded
      if (dataLoaded.cards) return;

      try {
        setCardsLoading(true);

        // Create an array of promises for all archetype card fetches
        const cardFetchPromises = archetypes.map(archetype =>
          fetchOneArchetypeWithRetry(archetype)
        );
        
        // Wait for all promises to resolve in parallel
        const results = await Promise.all(cardFetchPromises);
        
        // Create a map of archetype ID to cards
        const cardMap: Record<string, Card[]> = {};
        
        // Process each result
        results.forEach(({ archetypeId, cards, colors }) => {
          // Filter out facedown cards before processing
          const visibleCards = cards.filter(card => !card.facedown);
          // Process cards for this archetype
          const processedCards = processArchetypeCards(visibleCards, colors);
          cardMap[archetypeId] = processedCards;
        });
        
        setArchetypeCardsMap(cardMap);
        dataLoaded.cards = true;
        setError(null);
      } catch (err) {
        if (isMounted) {
          console.error('Error fetching archetype cards:', err);
          setError('Failed to load archetype cards. Please try again later.');
        }
      } finally {
        if (isMounted) {
          setCardsLoading(false);
        }
      }
    };

    // Only fetch if not already loaded
    if (!dataLoaded.archetypes) {
      fetchArchetypes();
    }
    
    // Cleanup function to prevent memory leaks and state updates after unmount
    return () => {
      isMounted = false;
    };
  }, []);
  

  // Get color classes for the archetype card
  const getArchetypeColorClasses = (colors: string[]) => {
    if (colors.length === 0) return 'bg-gray-200 text-gray-800';
    
    if (colors.length === 1) {
      return colorMap[colors[0]] || 'bg-gray-200 text-gray-800';
    }
    
    // For multi-colored archetypes, create a gradient
    return 'bg-gradient-to-r from-mtg-gold to-mtg-gold-light text-black';
  };

  // Get card color classes
  const getCardColorClasses = (colors: string[]) => {
    if (colors.length === 0) return 'border-gray-300';
    
    if (colors.length === 1) {
      switch (colors[0]) {
        case 'W': return 'border-mtg-white';
        case 'U': return 'border-mtg-blue';
        case 'B': return 'border-mtg-black';
        case 'R': return 'border-mtg-red';
        case 'G': return 'border-mtg-green';
        default: return 'border-gray-300';
      }
    }
    
    // Multi-colored cards
    return 'border-mtg-gold';
  };

  // Get formatted color names for display
  const getColorNames = (colors: string[]) => {
    if (colors.length === 0) return 'Colorless';
    return colors.map(c => colorNames[c]).join(' · ');
  };
  
  // Function to fetch specific cards for an archetype
  const fetchArchetypeCards = async (archetypeId: string) => {
    if (archetypeCardsMap[archetypeId]?.length >= 3) {
      // Cards already loaded
      return;
    }
    
    try {
      setCardsLoading(true);
      // Fetch more cards to ensure we have at least 3
      const { cards } = await getArchetypeCards(archetypeId, 1, 10);
      
      // Make sure we have at least 3 cards (or as many as possible)
      const cardsToUse = cards.slice(0, Math.max(3, cards.length));
      
      // Update the cards map
      setArchetypeCardsMap(prev => ({
        ...prev,
        [archetypeId]: cardsToUse
      }));
    } catch (err) {
      console.error(`Error fetching cards for archetype ${archetypeId}:`, err);
    } finally {
      setCardsLoading(false);
    }
  };

  // Sort archetypes by the color wheel order (WU, UB, BR, RG, GW, WB, BG, GU, UR, RW)
  const colorWheelOrder = ['WU', 'UB', 'BR', 'RG', 'GW', 'WB', 'BG', 'GU', 'UR', 'RW'];
  
  // Sort archetypes based on the color wheel order
  const sortedArchetypes = [...archetypes].sort((a, b) => {
    // Create color code for each archetype
    const aColors = a.colors.join('');
    const bColors = b.colors.join('');
    
    // Find index in colorWheelOrder
    const aIndex = colorWheelOrder.indexOf(aColors);
    const bIndex = colorWheelOrder.indexOf(bColors);
    
    // If both are in the color wheel order, sort by that
    if (aIndex !== -1 && bIndex !== -1) {
      return aIndex - bIndex;
    }
    
    // If only one is in the color wheel, prioritize it
    if (aIndex !== -1) return -1;
    if (bIndex !== -1) return 1;
    
    // Otherwise, sort by name
    return a.name.localeCompare(b.name);
  });

  return (
    <div className="pb-10">
      <header className="pt-6 pb-14 max-w-3xl">
        <p className="eyebrow">Ten colour pairs · ten ways to play</p>
        <h1 className="heading-painted mt-4 !text-[clamp(2.8rem,6vw,4.6rem)]">
          The ten <em>palettes</em>
        </h1>
        <p className="mt-6 text-xl text-[color:var(--ink-soft)]">
          Every two-colour pair in the cube has its own archetype, mixed from its two paints. Most of them play nothing like
          the Magic you know.
        </p>
      </header>

      {loading ? (
        <p className="font-display text-2xl text-dim py-16">Mixing the paints…</p>
      ) : error ? (
        <div className="panel p-6 text-center">{error}</div>
      ) : (
        <div className="space-y-6">
          {sortedArchetypes.map((archetype, i) => {
            const cards = (archetypeCardsMap[archetype.id] || []).slice(0, 3);
            return (
              <article
                key={archetype.id}
                className="reveal grid md:grid-cols-[1.05fr_1fr] gap-10 items-center py-10 border-t border-[color:var(--line)]"
              >
                <div className={i % 2 ? 'md:order-2' : ''}>
                  <ManaSwatch colors={archetype.colors} variant={i} className="w-full max-w-md h-[58px] block" />
                  <p className="eyebrow mt-5">{getColorNames(archetype.colors)}</p>
                  <h2 className="font-display text-[2.8rem] leading-none mt-2">
                    <Link href={`/archetypes/${archetype.id}`} className="hover:text-[color:var(--accent)] transition-colors">
                      {archetype.name}
                    </Link>
                  </h2>
                  <p className="mt-4 text-lg text-[color:var(--ink-soft)] max-w-lg">{archetype.description}</p>
                  <Link href={`/archetypes/${archetype.id}`} className="link-paint inline-block mt-6 font-medium">
                    Study this archetype →
                  </Link>
                </div>
                <div className={`relative h-[300px] sm:h-[340px] ${i % 2 ? 'md:order-1' : ''}`}>
                  {cardsLoading && !cards.length ? (
                    <p className="font-display text-xl text-dim absolute inset-0 grid place-items-center">Sketching…</p>
                  ) : cards.length ? (
                    cards.map((card, k) => (
                      <Link
                        key={`${card.id}-${k}`}
                        href={`/card/${encodeURIComponent(card.name)}`}
                        className="absolute top-4 w-[38%] max-w-[200px] card-hang overflow-hidden hover:!z-30"
                        style={{
                          left: `${[6, 31, 56][k]}%`,
                          transform: `rotate(${[-7, 0, 7][k]}deg) translateY(${[14, 0, 14][k]}px)`,
                          zIndex: k === 1 ? 3 : 2,
                        }}
                      >
                        <img src={card.imageUrl} alt={card.name} className="w-full aspect-[2.5/3.5] object-cover" loading="lazy" />
                      </Link>
                    ))
                  ) : (
                    <p className="text-dim italic absolute inset-0 grid place-items-center">No example cards yet.</p>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {archetypes.length === 0 && !loading && !error && (
        <div className="panel p-12 text-center">
          <h3 className="text-2xl">No archetypes yet</h3>
          <p className="text-dim mt-2">The cube&apos;s archetypes haven&apos;t been defined.</p>
        </div>
      )}
    </div>
  );
}
