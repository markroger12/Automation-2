'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import { cx } from './ui';

/**
 * The app's look (owner request 2026-12-13: “the whole app like the MacBook apps, on Windows, with a button: New UI
 * and Legacy”). New UI is a layer over the Legacy look (`html.ui-new`, app/globals.css): the same pages, buttons and
 * places, drawn like a macOS app. Legacy is the look as it was, untouched. The choice is kept in this browser
 * (localStorage “bas-ui”), applied before the first paint (app/layout.tsx) and kept by ThemeKeeper; the desktop app's
 * tab bar follows it (desktop/main.cjs).
 */
export const LOOK_KEY = 'bas-ui';
export type Look = 'new' | 'legacy';

export function savedLook(): Look {
  try {
    return localStorage.getItem(LOOK_KEY) === 'new' ? 'new' : 'legacy';
  } catch {
    return 'legacy';
  }
}

export function setLook(look: Look): void {
  document.documentElement.classList.toggle('ui-new', look === 'new');
  try {
    localStorage.setItem(LOOK_KEY, look);
  } catch {
    /* storage unavailable: this page keeps the look until it reloads */
  }
  window.dispatchEvent(new CustomEvent<Look>('bas-look', { detail: look }));
}

function subscribeLook(onChange: () => void): () => void {
  // The look is the class on <html> (set before the first paint, by the switch and by ThemeKeeper).
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  return () => observer.disconnect();
}

/**
 * The look on screen now, for parts that only the New UI shows (the Article Queue board, the side menu's status).
 * `null` while the page is drawn on the server and hydrated: CSS (`new-only` / `legacy-only`) shows the right part
 * at the first paint, and this decides which one is mounted (and loads its data) right after.
 */
export function useLook(): Look | null {
  return useSyncExternalStore(
    subscribeLook,
    () => (document.documentElement.classList.contains('ui-new') ? 'new' : 'legacy'),
    () => null,
  );
}

const CHOICES: { value: Look; label: string; tip: string }[] = [
  { value: 'new', label: 'New UI', tip: 'The new look, like the apps on a Mac' },
  { value: 'legacy', label: 'Legacy', tip: 'The look the app had until now' },
];

/** “New UI | Legacy”: switches the look at once, on every page. */
export function LookSwitch({ className }: { className?: string }) {
  const [look, setState] = useState<Look>('legacy');
  useEffect(() => {
    setState(savedLook());
    const onLook = (e: Event) => setState((e as CustomEvent<Look>).detail);
    window.addEventListener('bas-look', onLook);
    return () => window.removeEventListener('bas-look', onLook);
  }, []);
  return (
    <div role="radiogroup" aria-label="App look" className={cx('look-switch surface-2 flex rounded-lg p-0.5 text-xs', className)}>
      {CHOICES.map((c) => (
        <button
          key={c.value}
          type="button"
          role="radio"
          aria-checked={look === c.value}
          title={c.tip}
          onClick={() => {
            setLook(c.value);
            setState(c.value);
          }}
          className={cx(
            'flex-1 rounded-md px-2.5 py-1 font-medium transition',
            look === c.value ? 'bg-[var(--surface)] text-[var(--text)] shadow-sm ring-1 ring-black/5 dark:bg-white/[0.16] dark:ring-white/10' : 'text-muted hover:text-[var(--text)]',
          )}
        >
          {c.label}
        </button>
      ))}
    </div>
  );
}
