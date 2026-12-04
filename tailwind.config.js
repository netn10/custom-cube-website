/** @type {import('tailwindcss').Config} */

// The site is a painter's studio at night: a Prussian-blue ground, chalk whites,
// and pigments straight from the tube (cadmium orange, vermilion, viridian).
// The stock Tailwind palettes are remapped to those pigments, so every existing
// `bg-gray-800`, `text-blue-600`, `bg-red-500`... picks up the same palette
// without touching each page.
const prussian = {
  50: '#F1F4F7',
  100: '#E2E8EE',
  200: '#C9D3DD',
  300: '#A7B6C4',
  400: '#8FA0B0',
  500: '#6E8296',
  600: '#536679',
  700: '#3A4C5E',
  800: '#1A2A3A',
  900: '#12202D',
  950: '#0A1219',
};
const cadmium = {
  50: '#FEF3E8',
  100: '#FDE2C6',
  200: '#FAC48F',
  300: '#F6A961',
  400: '#F2913A',
  500: '#E57B22',
  600: '#C7641A',
  700: '#A04F17',
  800: '#7B3D15',
  900: '#5A2E12',
  950: '#331A0A',
};
const vermilion = {
  50: '#FDEEEA',
  100: '#FAD5CC',
  200: '#F4AB99',
  300: '#EC8066',
  400: '#E45E40',
  500: '#D44A2E',
  600: '#B13A24',
  700: '#8E2F1F',
  800: '#6B261B',
  900: '#4C1C15',
  950: '#2C0F0B',
};
const viridian = {
  50: '#ECF7F5',
  100: '#D0EDE8',
  200: '#A3DAD1',
  300: '#78C4B8',
  400: '#5FB3A6',
  500: '#46998C',
  600: '#377C72',
  700: '#2D635B',
  800: '#244D47',
  900: '#1B3934',
  950: '#0F211F',
};
const madder = {
  50: '#F7EEF2',
  100: '#EDD8E1',
  200: '#DCB1C3',
  300: '#C78AA4',
  400: '#B06D8A',
  500: '#965774',
  600: '#7A4A66',
  700: '#623C53',
  800: '#4A2F40',
  900: '#33212C',
  950: '#1E141A',
};
const cerulean = {
  50: '#EEF5FB',
  100: '#D7E8F5',
  200: '#B0D0EB',
  300: '#84B4DD',
  400: '#6299CF',
  500: '#4A80BC',
  600: '#3B679C',
  700: '#30547F',
  800: '#274463',
  900: '#1D3249',
  950: '#111E2C',
};

module.exports = {
  content: [
    './src/pages/**/*.{js,ts,jsx,tsx,mdx}',
    './src/components/**/*.{js,ts,jsx,tsx,mdx}',
    './src/app/**/*.{js,ts,jsx,tsx,mdx}',
    './src/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      screens: {
        xs: '480px',
      },
      scale: {
        102: '1.02',
      },
      fontFamily: {
        display: ['var(--font-display)', 'Georgia', 'serif'],
        sans: ['var(--font-body)', 'system-ui', 'sans-serif'],
        mono: ['var(--font-mono)', 'ui-monospace', 'monospace'],
      },
      colors: {
        white: '#F7F4EC',
        black: '#070B10',
        gray: prussian,
        slate: prussian,
        zinc: prussian,
        neutral: prussian,
        stone: prussian,
        blue: cadmium,
        yellow: cadmium,
        amber: cadmium,
        orange: vermilion,
        red: vermilion,
        rose: vermilion,
        green: viridian,
        emerald: viridian,
        lime: viridian,
        purple: madder,
        violet: madder,
        indigo: madder,
        fuchsia: madder,
        pink: madder,
        sky: cerulean,
        cyan: viridian,
        teal: viridian,
        // Pigments by name, for new code.
        prussian,
        cadmium,
        vermilion,
        viridian,
        madder,
        cerulean,
        // Mana colours, mixed as paint rather than flat UI colours.
        'mtg-white': '#E9DDB8',
        'mtg-blue': '#4C7FB0',
        'mtg-black': '#3B332E',
        'mtg-red': '#C2482F',
        'mtg-green': '#4F8A55',
        'mtg-gold': '#E9B949',
        'mtg-colorless': '#A7B6C4',
      },
    },
  },
  darkMode: 'class',
  plugins: [],
};
