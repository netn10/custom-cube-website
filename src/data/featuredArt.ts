import type { FeaturedPainting } from '@/components/Paint';

/*
  Paintings shown in the home page hero, taken from the art box of cards in the
  cube. Only human-made art, credited as printed on the card. Every card here
  uses the standard frame (see artBoxStyle in components/Paint.tsx).
*/
export const featuredPaintings: FeaturedPainting[] = [
  {
    card: 'I Want It All',
    artist: 'Ciro Ferri',
    imageUrl: 'https://github.com/netn10/custom-cube-website/releases/download/cube-art-3/forth-batch__red__i-want-it-all--ciro-ferri.png',
  },
  {
    card: 'Nourishment for the Puppet',
    artist: 'Helge C. Balzer',
    imageUrl: 'https://github.com/netn10/custom-cube-website/releases/download/cube-art-2/forth-batch__green__nourishment-20for-20the-20puppet--r2.png',
  },
  {
    card: "Umori's Glittering-Cavern",
    artist: 'sun blue',
    imageUrl: 'https://github.com/netn10/custom-cube-website/releases/download/cube-art-3/second-batch__gold__umoris-20glittering-cavern--newart.png',
  },
  {
    card: 'Preserver of the Flesh',
    artist: 'Nekobayashi',
    imageUrl: 'https://github.com/netn10/custom-cube-website/releases/download/cube-art-3/sixth-batch__cards__preserver-of-the-flesh--art2b.png',
  },
];
