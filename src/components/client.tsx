'use client';

import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Check, ChevronDown, Clipboard, LoaderCircle, Moon, Sun, X } from 'lucide-react';
import { buttonClasses, cx, formatRelative } from './ui';

export function Button({
  children,
  variant = 'secondary',
  size = 'md',
  loading,
  className,
  type = 'button',
  tip,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'sm' | 'md' | 'icon';
  loading?: boolean;
  /** A short tooltip (and the accessible name when the button shows only an icon). */
  tip?: string;
}) {
  return (
    <button
      type={type}
      aria-label={tip && size === 'icon' ? tip : undefined}
      data-tip={tip}
      {...props}
      disabled={props.disabled || loading}
      aria-busy={loading || undefined}
      className={cx(buttonClasses(variant, size), className)}
    >
      {loading ? <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden /> : null}
      {loading && size === 'icon' ? null : children}
    </button>
  );
}

/* ---------------- Toasts ---------------- */

type Toast = { id: number; tone: 'success' | 'error' | 'info'; message: string };
const ToastContext = createContext<(tone: Toast['tone'], message: string) => void>(() => {});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const counter = useRef(0);
  const push = useCallback((tone: Toast['tone'], message: string) => {
    const id = ++counter.current;
    setToasts((t) => [...t, { id, tone, message }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), tone === 'error' ? 9000 : 4500);
  }, []);
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed bottom-4 right-4 z-50 flex w-[min(420px,calc(100vw-2rem))] flex-col gap-2" aria-live="polite">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={cx(
              'toast pointer-events-auto flex items-start gap-2 rounded-lg border px-4 py-3 text-sm shadow-lg',
              t.tone === 'success' && 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-100',
              t.tone === 'error' && 'border-rose-200 bg-rose-50 text-rose-900 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-100',
              t.tone === 'info' && 'surface',
            )}
            role={t.tone === 'error' ? 'alert' : 'status'}
          >
            <span className="flex-1">{t.message}</span>
            <button type="button" aria-label="Dismiss" onClick={() => setToasts((all) => all.filter((x) => x.id !== t.id))}>
              <X className="h-4 w-4" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}

/* ---------------- Confirm dialog ---------------- */

export function ConfirmDialog({
  open,
  title,
  children,
  confirmLabel = 'Confirm',
  tone = 'primary',
  onConfirm,
  onCancel,
  busy,
  requireText,
}: {
  open: boolean;
  title: string;
  children?: ReactNode;
  confirmLabel?: string;
  tone?: 'primary' | 'danger';
  onConfirm: () => void;
  onCancel: () => void;
  busy?: boolean;
  /** When set, the user must type this text to enable the confirm button. */
  requireText?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [typed, setTyped] = useState('');
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      setTyped('');
      dialog.showModal();
    }
    if (!open && dialog.open) dialog.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
      className="dialog surface m-auto w-[min(480px,calc(100vw-2rem))] rounded-xl border p-0 text-[var(--text)] shadow-2xl backdrop:bg-black/40"
    >
      <div className="p-5">
        <h2 id={titleId} className="text-base font-semibold">
          {title}
        </h2>
        <div className="text-muted mt-2 text-sm">{children}</div>
        {requireText ? (
          <label className="mt-4 block text-sm">
            Type <code className="surface-2 rounded px-1">{requireText}</code> to confirm
            <input
              className="surface mt-1 w-full rounded-lg border px-3 py-2 text-sm"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              autoFocus
            />
          </label>
        ) : null}
      </div>
      <div className="border-app flex justify-end gap-2 border-t px-5 py-3">
        <Button onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
        <Button
          variant={tone === 'danger' ? 'danger' : 'primary'}
          onClick={onConfirm}
          loading={busy}
          disabled={requireText ? typed !== requireText : false}
          autoFocus={!requireText}
        >
          {confirmLabel}
        </Button>
      </div>
    </dialog>
  );
}

/* ---------------- Dialog ---------------- */

/**
 * A dialog for a form (owner request: settings in a window, as in the reference dashboard, instead of a long page):
 * title and description on top, a body that scrolls, and the buttons at the bottom.
 */
export function Modal({ open, onClose, title, description, children, footer, width = 640 }: { open: boolean; onClose: () => void; title: ReactNode; description?: ReactNode; children: ReactNode; footer?: ReactNode; width?: number }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      style={{ width: `min(${width}px, calc(100vw - 2rem))` }}
      className="surface m-auto max-h-[min(88vh,900px)] flex-col rounded-xl border p-0 text-[var(--text)] shadow-2xl backdrop:bg-black/50 open:flex"
    >
      <div className="border-app flex items-start justify-between gap-4 border-b px-6 py-4">
        <div className="min-w-0">
          <h2 id={titleId} className="text-base font-semibold">
            {title}
          </h2>
          {description ? <p className="text-muted mt-0.5 text-sm">{description}</p> : null}
        </div>
        <button type="button" aria-label="Close" onClick={onClose} className="text-muted -mr-2 rounded-md p-1.5 hover:bg-[var(--surface-2)] hover:text-[var(--text)]">
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-6 py-5">{open ? children : null}</div>
      {footer ? <div className="border-app flex flex-wrap items-center justify-end gap-2 border-t px-6 py-3">{footer}</div> : null}
    </dialog>
  );
}

/** A part of a dialog with a small heading (icon and capitals), as “PRICING” / “CONFIGURATION” in the reference. */
export function DialogSection({ icon, title, children }: { icon?: ReactNode; title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="text-muted mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider">
        {icon}
        {title}
      </h3>
      <div className="space-y-3">{children}</div>
    </section>
  );
}

/* ---------------- Tabs ---------------- */

type TabItem = { id: string; label: ReactNode; badge?: ReactNode };

const tabClass = (active: boolean) =>
  cx('-mb-px flex items-center gap-1.5 whitespace-nowrap border-b-2 px-2.5 py-2 text-sm font-medium transition', active ? 'border-[var(--text)] text-[var(--text)]' : 'text-muted border-transparent hover:text-[var(--text)]');

/**
 * `more` (optional): tabs that open from a “More” menu at the end of the row, so a long row stays on one line (the
 * article page: its technical tabs). When one of them is open, the menu's tab shows its name.
 */
export function Tabs({ tabs, value, onChange, more, moreLabel = 'More' }: { tabs: TabItem[]; value: string; onChange: (id: string) => void; more?: TabItem[]; moreLabel?: string }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const all = [...tabs, ...(more ?? [])];
  const activeMore = more?.find((t) => t.id === value);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  const onArrows = (e: React.KeyboardEvent) => {
    const idx = all.findIndex((t) => t.id === value);
    if (e.key === 'ArrowRight') onChange(all[(idx + 1) % all.length].id);
    if (e.key === 'ArrowLeft') onChange(all[(idx - 1 + all.length) % all.length].id);
  };
  return (
    // Tabs wrap to a second row instead of scrolling: a scroll box here showed scrollbars (the active tab's
    // underline sits 1 px below the bar, so even tabs that fit made it scroll vertically).
    <div role="tablist" className="border-app flex flex-wrap gap-x-1 border-b">
      {tabs.map((tab) => (
        <button key={tab.id} role="tab" type="button" aria-selected={value === tab.id} onClick={() => onChange(tab.id)} onKeyDown={onArrows} className={tabClass(value === tab.id)}>
          {tab.label}
          {tab.badge}
        </button>
      ))}
      {more?.length ? (
        <div ref={box} className="relative">
          <button role="tab" type="button" aria-selected={Boolean(activeMore)} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)} onKeyDown={onArrows} className={tabClass(Boolean(activeMore))}>
            {activeMore ? activeMore.label : moreLabel}
            {activeMore?.badge}
            <ChevronDown className={cx('h-3.5 w-3.5 transition', open && 'rotate-180')} aria-hidden />
          </button>
          {open ? (
            <div role="menu" aria-label={moreLabel} className="menu-pop surface border-app absolute top-full right-0 z-40 mt-1 min-w-52 rounded-lg border p-1 shadow-xl">
              {more.map((tab) => (
                <button
                  key={tab.id}
                  role="menuitem"
                  type="button"
                  aria-current={value === tab.id ? 'page' : undefined}
                  onClick={() => {
                    onChange(tab.id);
                    setOpen(false);
                  }}
                  className={cx('flex w-full items-center justify-between gap-3 rounded-md px-2.5 py-1.5 text-left text-sm hover:bg-[var(--surface-2)]', value === tab.id && 'bg-[var(--surface-2)] font-medium')}
                >
                  {tab.label}
                  {tab.badge}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/* ---------------- Copy button ---------------- */

export function CopyButton({ text, label = 'Copy', size = 'sm' }: { text: string; label?: string; size?: 'sm' | 'md' }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      size={size}
      variant="ghost"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        } catch {
          setCopied(false);
        }
      }}
      aria-label={label}
    >
      {copied ? <Check className="h-3.5 w-3.5" /> : <Clipboard className="h-3.5 w-3.5" />}
      {copied ? 'Copied' : label}
    </Button>
  );
}

/* ---------------- Theme toggle ---------------- */

export function ThemeToggle() {
  const [dark, setDark] = useState(false);
  useEffect(() => {
    setDark(document.documentElement.classList.contains('dark'));
  }, []);
  return (
    <button
      type="button"
      className={buttonClasses('ghost', 'sm')}
      aria-label={dark ? 'Switch to light theme' : 'Switch to dark theme'}
      onClick={() => {
        const next = !dark;
        setDark(next);
        const apply = () => document.documentElement.classList.toggle('dark', next);
        // New UI: light and dark cross-fade (owner request 2026-12-29: small animations); Legacy switches at once.
        const html = document.documentElement;
        const fade = html.classList.contains('ui-new') && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        const doc = document as Document & { startViewTransition?: (update: () => void) => unknown };
        if (fade && typeof doc.startViewTransition === 'function') doc.startViewTransition(apply);
        else apply();
        try {
          localStorage.setItem('bas-theme', next ? 'dark' : 'light');
        } catch {
          /* storage unavailable */
        }
      }}
    >
      {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
    </button>
  );
}

/* ---------------- Persisted state (filters/sort survive navigation) ---------------- */

export function usePersistentState<T>(key: string, initial: T): [T, (v: T | ((p: T) => T)) => void] {
  const [value, setValue] = useState<T>(initial);
  // Saved only once the stored value is the one shown: saving earlier wrote the initial value over the stored one
  // (owner report 2026-12-06: back from an article, the list was on page 1 again).
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(`bas:${key}`);
      if (raw) setValue(JSON.parse(raw) as T);
    } catch {
      /* ignore */
    }
    setLoaded(true);
  }, [key]);
  useEffect(() => {
    if (!loaded) return;
    try {
      sessionStorage.setItem(`bas:${key}`, JSON.stringify(value));
    } catch {
      /* ignore */
    }
  }, [key, value, loaded]);
  return [value, setValue];
}

/**
 * Where a list page was scrolled to, kept per place (owner report 2026-12-06: back from an article, the list started
 * at the top again). `place` names what is shown (e.g. website, filters and page); `ready` is true once the list has
 * loaded. The first time it is ready, the place's saved position is given back; scrolling keeps it up to date.
 */
export function useScrollPlace(place: string, ready: boolean): void {
  const placeRef = useRef(place);
  placeRef.current = place;
  const restored = useRef(false);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    // Opening another page first swaps this one for a shorter “loading” page, and the browser scrolls up by itself:
    // the position is taken when a link is clicked, and nothing after that click counts.
    let leaving: ReturnType<typeof setTimeout> | null = null;
    const save = () => {
      if (!restored.current) return; // not given back yet: the saved position stays
      try {
        sessionStorage.setItem(`bas:scroll:${placeRef.current}`, String(Math.round(window.scrollY)));
      } catch {
        /* storage unavailable */
      }
    };
    const keep = () => {
      if (timer || leaving) return;
      timer = setTimeout(() => {
        timer = null;
        if (!leaving) save();
      }, 150);
    };
    const onClick = (e: MouseEvent) => {
      if (!(e.target instanceof Element) || !e.target.closest('a[href]')) return;
      if (!leaving) save();
      if (leaving) clearTimeout(leaving);
      // A link that opened nothing here (a new tab, the same page): this page's scrolling counts again.
      leaving = setTimeout(() => {
        leaving = null;
      }, 3000);
    };
    window.addEventListener('scroll', keep, { passive: true });
    document.addEventListener('click', onClick, true);
    return () => {
      window.removeEventListener('scroll', keep);
      document.removeEventListener('click', onClick, true);
      if (timer) clearTimeout(timer);
      if (leaving) clearTimeout(leaving);
    };
  }, []);
  useEffect(() => {
    if (!ready || restored.current) return;
    restored.current = true;
    let y = 0;
    try {
      y = Number(sessionStorage.getItem(`bas:scroll:${placeRef.current}`)) || 0;
    } catch {
      /* storage unavailable */
    }
    if (y <= 0) return;
    // The rest of the page (panels, pictures) can still be loading: tried again for a moment until the page is long
    // enough, and never against the owner's own scrolling.
    let stopped = false;
    const stop = () => {
      stopped = true;
    };
    const events = ['wheel', 'touchstart', 'keydown', 'mousedown'] as const;
    for (const e of events) window.addEventListener(e, stop, { passive: true, once: true });
    const started = Date.now();
    const tryScroll = () => {
      if (stopped) return;
      window.scrollTo({ top: y, behavior: 'instant' as ScrollBehavior });
      if (Math.abs(window.scrollY - y) > 2 && Date.now() - started < 2500) setTimeout(tryScroll, 100);
      else for (const e of events) window.removeEventListener(e, stop);
    };
    requestAnimationFrame(() => requestAnimationFrame(tryScroll));
  }, [ready]);
}

/** "12s ago"-style time. Server and browser render it a moment apart, so a small text difference is expected. */
export function RelativeTime({ value }: { value: Date | string | null | undefined }) {
  return <span suppressHydrationWarning>{formatRelative(value)}</span>;
}
