'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Info } from 'lucide-react';
import { useLook } from './look-switch';

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

/**
 * A page's title, live line and description (inside PageHeader). The same parts in both looks, drawn by the CSS:
 * - Legacy: the title and the description, as before (the live line and the ⓘ button are not shown).
 * - New UI (owner request 2026-12-30: “har page ka ui set krde”, every page like the Article Queue mockup): a slim bar
 *   with one line under the title — the page's live line (“11 articles · 1 running”), else the description on one
 *   line. A click on that line (or on ⓘ next to the title) shows the whole description.
 */
export function PageHeading({ title, description, line }: { title: string; description?: ReactNode; line?: ReactNode }) {
  const look = useLook();
  const [open, setOpen] = useState(false);
  const toggle = () => setOpen((o) => !o);
  // The bar's height, for whatever sticks under it while the page scrolls (`.below-bar`: a side panel, a settings menu).
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const bar = row.current?.closest<HTMLElement>('.page-header');
    if (!bar) return;
    const root = document.documentElement;
    // A page can have one header per look; only the one on screen has a height.
    const ro = new ResizeObserver(() => {
      if (bar.offsetHeight) root.style.setProperty('--page-bar', `${bar.offsetHeight}px`);
    });
    ro.observe(bar);
    return () => {
      ro.disconnect();
      root.style.removeProperty('--page-bar');
    };
  }, []);
  return (
    <>
      <div ref={row} className="page-title-row">
        <h1 className="page-title text-2xl font-semibold tracking-tight" title={look === 'new' ? title : undefined}>
          {title}
        </h1>
        {line && description ? (
          <span className="new-only">
            <button type="button" className="page-info" aria-expanded={open} aria-label={open ? 'Hide what this page does' : 'What this page does'} title={open ? 'Hide' : 'What this page does'} onClick={toggle}>
              <Info className="h-3.5 w-3.5" aria-hidden />
            </button>
          </span>
        ) : null}
      </div>
      {line ? <p className="page-line">{line}</p> : null}
      {description ? (
        <p
          className={cx('page-desc text-muted mt-1 max-w-3xl text-sm', open && 'page-desc-open')}
          title={look === 'new' && !line && !open ? 'Click to read all' : undefined}
          onClick={(e) => {
            // New UI only (Legacy shows it whole); a link inside still opens.
            if (look !== 'new' || line || (e.target as HTMLElement).closest('a,button')) return;
            toggle();
          }}
        >
          {description}
        </p>
      ) : null}
    </>
  );
}
