'use client';

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';

/**
 * Owner request (2026-12-29: “app ko thora fast bana”). Measured on a 2,000-article database every page answers in
 * under 0.1 s here, but a click showed nothing until the next page was ready — on a busy PC (ChatGPT tabs, the worker)
 * that felt slow. Now a click answers at once: the side menu marks the page being opened, and a thin line at the top
 * shows the page is on its way when it takes longer than a moment (never for a quick one, so nothing flickers).
 */
type Pending = { path: string; key: string; at: number };
let pending: Pending | null = null;
const listeners = new Set<() => void>();

function setPending(next: Pending | null) {
  pending = next;
  for (const l of listeners) l();
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

/** The page a click is opening (its path), until it is shown; null otherwise. */
export function usePendingPath(): string | null {
  return useSyncExternalStore(
    subscribe,
    () => pending?.path ?? null,
    () => null,
  );
}

/** A page of this app the link opens, or null (another site, a download, an API address, the same page). */
export function navigationTarget(href: string, current: { origin: string; pathname: string; search: string }): { path: string; key: string } | null {
  let url: URL;
  try {
    url = new URL(href, current.origin + current.pathname + current.search);
  } catch {
    return null;
  }
  if (url.origin !== current.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/_next/')) return null;
  const key = url.pathname + url.search;
  if (key === current.pathname + current.search) return null;
  return { path: url.pathname, key };
}

/** For pages opened from code (router.push), so they answer at once too. */
export function startNavigation(href: string) {
  if (typeof window === 'undefined') return;
  const target = navigationTarget(href, window.location);
  if (target) setPending({ ...target, at: performance.now() });
}

/** Only longer than this shows the line: a quick page change stays as it was. */
const SHOW_AFTER_MS = 120;
/** Nothing waits forever: a click that opened nothing (a cancelled link) is forgotten. */
const GIVE_UP_MS = 10_000;

export function NavProgress() {
  const pathname = usePathname();
  const search = useSearchParams()?.toString() ?? '';
  const [state, setState] = useState<'idle' | 'loading' | 'done'>('idle');
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const clearTimers = () => {
    for (const t of timers.current) clearTimeout(t);
    timers.current = [];
  };

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.('a[href]');
      if (!(a instanceof HTMLAnchorElement)) return;
      if ((a.target && a.target !== '_self') || a.hasAttribute('download') || a.dataset.noProgress !== undefined) return;
      startNavigation(a.getAttribute('href') ?? '');
    };
    const unsubscribe = subscribe(() => {
      clearTimers();
      if (!pending) return;
      setState('loading');
      timers.current.push(
        setTimeout(() => {
          setPending(null);
          setState('idle');
        }, GIVE_UP_MS),
      );
    });
    document.addEventListener('click', onClick);
    return () => {
      document.removeEventListener('click', onClick);
      unsubscribe();
      clearTimers();
    };
  }, []);

  // The new page is shown: the line completes (only if it was visible) and the side menu follows the address again.
  useEffect(() => {
    const was = pending;
    if (!was) return;
    setPending(null);
    clearTimers();
    if (performance.now() - was.at < SHOW_AFTER_MS) {
      setState('idle');
      return;
    }
    setState('done');
    timers.current.push(setTimeout(() => setState('idle'), 400));
  }, [pathname, search]);

  // New UI: the new page eases in (owner request 2026-12-29: small animations). Before the first paint of the new page,
  // so it never flashes; not for a filter on the same page, not on the first load, not with reduced motion.
  const firstPage = useRef(true);
  useLayoutEffect(() => {
    if (firstPage.current) {
      firstPage.current = false;
      return;
    }
    if (!document.documentElement.classList.contains('ui-new') || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const main = document.querySelector<HTMLElement>('[data-shell="panel"] main');
    main?.animate?.([{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], { duration: 220, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' });
  }, [pathname]);

  return <div className="nav-progress" data-state={state} aria-hidden />;
}
