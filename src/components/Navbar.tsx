'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useState } from 'react';
import { FaBars, FaTimes } from 'react-icons/fa';
import { useTheme } from './ThemeProvider';
import { useAuth } from '@/contexts/AuthContext';

const navLinks = [
  { name: 'Home', path: '/' },
  { name: 'Play', path: '/play' },
  { name: 'Cube List', path: '/cube-list' },
  { name: 'Archetypes', path: '/archetypes' },
  { name: 'Tokens', path: '/tokens' },
  { name: 'Tools', path: '/tools' },
  { name: 'Resources', path: '/resources' },
  { name: 'About', path: '/about' },
];

// Only admins can add cards and tokens.
const adminLinks = [
  { name: 'Add Card', path: '/add-card' },
  { name: 'Add Token', path: '/add-token' },
];

function isActive(pathname: string, path: string) {
  return path === '/' ? pathname === '/' : pathname === path || pathname.startsWith(path + '/');
}

export default function Navbar() {
  const { theme, toggleTheme } = useTheme();
  const pathname = usePathname() || '/';
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const { isAuthenticated, isAdmin, logout } = useAuth();

  const handleLogout = () => {
    logout();
    router.push('/');
  };

  const links = isAdmin ? [...navLinks, ...adminLinks] : navLinks;

  return (
    <header className="relative z-20">
      <div className="max-w-7xl mx-auto px-4 sm:px-8 flex items-center justify-between h-20">
        <Link href="/" className="group flex items-baseline gap-2 whitespace-nowrap" onClick={() => setOpen(false)}>
          <span className="font-display text-[1.7rem] font-semibold tracking-tight leading-none">
            That Weird <em className="text-[color:var(--accent)] not-italic">Cube</em>
          </span>
        </Link>

        <nav className="hidden lg:flex items-center gap-5 whitespace-nowrap" aria-label="Main">
          {links.map(link => (
            <Link
              key={link.path}
              href={link.path}
              className={`nav-link ${isActive(pathname, link.path) ? 'nav-link-active' : ''}`}
            >
              {link.name}
            </Link>
          ))}
          <span className="h-5 w-px bg-[color:var(--line-strong)]" aria-hidden="true" />
          {isAuthenticated ? (
            <button onClick={handleLogout} className="nav-link">
              Log out
            </button>
          ) : (
            <>
              <Link href="/login" className={`nav-link ${pathname === '/login' ? 'nav-link-active' : ''}`}>
                Log in
              </Link>
              <Link href="/register" className={`nav-link ${pathname === '/register' ? 'nav-link-active' : ''}`}>
                Join
              </Link>
            </>
          )}
          <button
            onClick={toggleTheme}
            className="nav-link"
            aria-label={theme === 'dark' ? 'Switch to daylight' : 'Switch to lamplight'}
            title={theme === 'dark' ? 'Daylight' : 'Lamplight'}
          >
            {theme === 'dark' ? 'Day' : 'Night'}
          </button>
        </nav>

        <div className="lg:hidden flex items-center gap-4">
          <button onClick={toggleTheme} className="nav-link" aria-label="Toggle light and dark">
            {theme === 'dark' ? 'Day' : 'Night'}
          </button>
          <button onClick={() => setOpen(o => !o)} className="p-2 text-[color:var(--ink)]" aria-label="Menu" aria-expanded={open}>
            {open ? <FaTimes className="h-5 w-5" /> : <FaBars className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {open && (
        <nav className="lg:hidden max-w-7xl mx-auto px-4 pb-4 flex flex-col gap-1" aria-label="Main">
          {links.map(link => (
            <Link
              key={link.path}
              href={link.path}
              onClick={() => setOpen(false)}
              className={`py-2 font-display text-2xl ${isActive(pathname, link.path) ? 'text-[color:var(--accent)]' : ''}`}
            >
              {link.name}
            </Link>
          ))}
          <div className="rule-painted my-2" />
          {isAuthenticated ? (
            <button
              onClick={() => {
                handleLogout();
                setOpen(false);
              }}
              className="py-2 text-left text-dim"
            >
              Log out
            </button>
          ) : (
            <div className="flex gap-6 py-2 text-dim">
              <Link href="/login" onClick={() => setOpen(false)}>Log in</Link>
              <Link href="/register" onClick={() => setOpen(false)}>Join</Link>
            </div>
          )}
        </nav>
      )}
    </header>
  );
}
