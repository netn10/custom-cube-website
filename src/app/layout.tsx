import type { Metadata } from 'next';
import Link from 'next/link';
import { Kalnia, Schibsted_Grotesk, Martian_Mono } from 'next/font/google';
import '@/styles/globals.css';
import './globals.css';
import Navbar from '@/components/Navbar';
import ThemeProvider from '@/components/ThemeProvider';
import HideDevTools from '@/components/HideDevTools';
import { PaintDefs } from '@/components/Paint';
import StudioEffects from '@/components/StudioEffects';
import { AuthProvider } from '@/contexts/AuthContext';

// Kalnia for display (high contrast, curled terminals, a width axis used for
// emphasis), Schibsted Grotesk for reading, Martian Mono for labels.
const display = Kalnia({
  subsets: ['latin'],
  axes: ['wdth'],
  variable: '--font-display',
  display: 'swap',
  // Next has no fallback metrics for Kalnia; the default would just log a warning.
  adjustFontFallback: false,
});
const body = Schibsted_Grotesk({
  subsets: ['latin'],
  style: ['normal', 'italic'],
  variable: '--font-body',
  display: 'swap',
});
const mono = Martian_Mono({
  subsets: ['latin'],
  variable: '--font-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'That Weird Cube',
  description: 'A hand-made Magic: The Gathering cube of original and remixed cards, ten archetypes and a lot of strange ideas.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`dark ${display.variable} ${body.variable} ${mono.variable}`} suppressHydrationWarning>
      <body className="min-h-screen">
        <HideDevTools />
        <PaintDefs />
        <StudioEffects />
        <ThemeProvider>
          <AuthProvider>
            <div id="studio" className="flex flex-col min-h-screen">
              <Navbar />
              <main className="flex-grow w-full max-w-7xl mx-auto px-4 sm:px-8 py-6">{children}</main>
              <footer className="mt-16">
                <div className="max-w-7xl mx-auto px-4 sm:px-8">
                  <div className="rule-painted" />
                  <div className="flex flex-col md:flex-row gap-6 md:items-end justify-between py-10">
                    <div>
                      <p className="font-display text-3xl">
                        That Weird Cube{' '}
                      </p>
                      <p className="text-dim mt-2 max-w-xl">
                        A custom Magic: The Gathering cube made for the joy of making things.
                      </p>
                    </div>
                    <nav className="flex flex-wrap gap-x-6 gap-y-2 text-dim">
                      <Link href="/cube-list" className="hover:text-[color:var(--ink)]">Cube List</Link>
                      <Link href="/archetypes" className="hover:text-[color:var(--ink)]">Archetypes</Link>
                      <Link href="/tokens" className="hover:text-[color:var(--ink)]">Tokens</Link>
                      <Link href="/tools" className="hover:text-[color:var(--ink)]">Tools</Link>
                      <Link href="/about" className="hover:text-[color:var(--ink)]">About</Link>
                    </nav>
                  </div>
                  <p className="text-xs text-dim pb-8">© {new Date().getFullYear()} That Weird Cube. Not affiliated with Wizards of the Coast.</p>
                </div>
              </footer>
            </div>
          </AuthProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
