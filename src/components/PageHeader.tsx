import { ReactNode } from 'react';

/*
  The heading every page opens with: a small mono label, a large Kalnia title
  (wrap one word in <em> to set it wide in cadmium), and an optional line of
  introduction.
*/
export default function PageHeader({
  eyebrow,
  title,
  children,
  className = '',
}: {
  eyebrow?: string;
  title: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <header className={`pt-4 pb-10 max-w-3xl ${className}`}>
      {eyebrow && <p className="eyebrow">{eyebrow}</p>}
      <h1 className="mt-3 font-display text-[clamp(2.6rem,5.5vw,4.2rem)] leading-[0.95]">{title}</h1>
      {children && <div className="mt-5 text-lg text-[color:var(--ink-soft)] max-w-2xl">{children}</div>}
    </header>
  );
}
