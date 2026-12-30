'use client';

import Link from 'next/link';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Search, X } from 'lucide-react';
import { TONE_DOT, type Tone } from '@/lib/tasks/board-view';
import { cx, plural } from './ui';

/**
 * The list-and-panel layout of the New UI (owner request 2026-12-30, “har page ka ui set krde”: list pages like the
 * Article Queue mockup): the list on the left; the chosen row's details in a panel on the right that stays in view while
 * the list scrolls. On a window narrower than 1280 px there is no room for the panel: a click opens the row's own page.
 */

/** The panel's width needs a wide window; below it a click opens the row's page. */
const WIDE = '(min-width: 1280px)';

export function useWide(): boolean {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia(WIDE);
    const on = () => setWide(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return wide;
}

export function BoardSplit({ children, panel, label }: { children: ReactNode; panel: ReactNode; label: string }) {
  return (
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
      <div className="@container min-w-0 space-y-4">{children}</div>
      <aside className="board-side board-table below-bar sticky hidden overflow-y-auto rounded-xl xl:block" aria-label={label}>
        {panel}
      </aside>
    </div>
  );
}

/**
 * A list's rows chosen with the mouse or the keyboard: click chooses (on a narrow window it opens), double-click or
 * Enter opens, the arrow keys move. Returns the props for the list's box.
 */
export function useRowChoice<T extends { id: string }>(rows: T[], chosen: string | null, choose: (id: string) => void, open: (row: T) => void) {
  const box = useRef<HTMLDivElement>(null);
  const wide = useWide();
  // The first row is chosen when nothing (or a row no longer listed) is.
  useEffect(() => {
    if (rows.length && (!chosen || !rows.some((r) => r.id === chosen))) choose(rows[0].id);
  }, [rows, chosen, choose]);
  const click = useCallback(
    (row: T) => {
      if (wide) choose(row.id);
      else open(row);
    },
    [wide, choose, open],
  );
  const onKeyDown = useCallback(
    (e: KeyboardEvent<HTMLDivElement>) => {
      if (!rows.length || (e.target as HTMLElement).closest('input,button,a,select,textarea')) return;
      const at = rows.findIndex((r) => r.id === chosen);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const next = rows[Math.max(0, Math.min(rows.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)))];
        choose(next.id);
        box.current?.querySelector(`[data-row="${CSS.escape(next.id)}"]`)?.scrollIntoView({ block: 'nearest' });
      } else if (e.key === 'Enter' && at >= 0) {
        e.preventDefault();
        open(rows[at]);
      }
    },
    [rows, chosen, choose, open],
  );
  const rowProps = (row: T) => ({
    'data-row': row.id,
    className: cx('cursor-default', wide && row.id === chosen && 'row-on'),
    'aria-selected': wide ? row.id === chosen : undefined,
    onClick: (e: React.MouseEvent) => {
      if ((e.target as HTMLElement).closest('a,button,input,select')) return;
      click(row);
    },
    onDoubleClick: (e: React.MouseEvent) => {
      if ((e.target as HTMLElement).closest('a,button,input,select')) return;
      open(row);
    },
  });
  return { box, wide, onKeyDown, rowProps };
}

export function StatusDot({ tone, on }: { tone: Tone; on?: boolean }) {
  return <span className={cx('inline-block h-2 w-2 shrink-0 rounded-full', TONE_DOT[tone], on && 'ring-2 ring-white/80')} aria-hidden />;
}

/** The panel's title area. */
export function PanelHead({ title, sub, status }: { title: ReactNode; sub?: ReactNode; status?: ReactNode }) {
  return (
    <div className="px-4 pt-4">
      <h2 className="text-[17px] leading-snug font-semibold break-words">{title}</h2>
      {sub ? <div className="text-muted mt-0.5 text-[12.5px]">{sub}</div> : null}
      {status ? <div className="mt-1.5 text-[12.5px]">{status}</div> : null}
    </div>
  );
}

/** Two-by-n facts, like the Article Queue panel's words / SEO / photos / time. */
export function PanelFacts({ facts }: { facts: { label: string; value: ReactNode; tip?: string }[] }) {
  return (
    <dl className="panel-grid mx-4 mt-3 grid grid-cols-2 overflow-hidden rounded-xl text-[12.5px]">
      {facts.map((f) => (
        <div key={f.label} className="min-w-0 px-3 py-2" title={f.tip}>
          <dt className="text-muted text-[11px]">{f.label}</dt>
          <dd className="truncate font-medium">{f.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A titled list in the panel (a dot, a label and a number per line). */
export function PanelList({ title, items }: { title: string; items: { label: ReactNode; value: ReactNode; tone?: Tone; key: string }[] }) {
  return (
    <div className="px-4 pt-4">
      <h3 className="text-muted mb-1.5 text-[11px] font-semibold tracking-wide uppercase">{title}</h3>
      <ul className="panel-steps overflow-hidden rounded-xl text-[12.5px]">
        {items.map((i) => (
          <li key={i.key} className="flex items-center gap-2 px-3 py-1.5">
            {i.tone ? <StatusDot tone={i.tone} /> : null}
            <span className="min-w-0 flex-1 truncate">{i.label}</span>
            <span className="tabular-nums">{i.value}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The panel's buttons, at its foot. */
export function PanelFoot({ children }: { children: ReactNode }) {
  return <div className="panel-foot sticky bottom-0 mt-4 flex flex-wrap gap-2 px-4 py-3">{children}</div>;
}

/** The Article Queue's tab strip: a white highlight that slides to the chosen tab. */
export function Segmented({ active, children, label }: { active: string; children: ReactNode; /** Links (a page's sections) instead of tabs: a navigation strip with this name. */ label?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [pill, setPill] = useState<{ left: number; width: number } | null>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => {
      const on = el.querySelector<HTMLElement>('[aria-selected="true"], [aria-current="page"]');
      setPill(on ? { left: on.offsetLeft, width: on.offsetWidth } : null);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [active]);
  return (
    <div ref={box} role={label ? 'navigation' : 'tablist'} aria-label={label ?? 'Show'} className={cx('segmented relative flex rounded-lg p-0.5 text-[13px]', pill && 'segmented-live')}>
      {pill ? <span className="segment-pill" style={{ width: pill.width, transform: `translateX(${pill.left}px)` }} aria-hidden /> : null}
      {children}
    </div>
  );
}

/** Tabs for a list (All | Active | …), with the count of each in its tooltip. */
export function BoardTabs<K extends string>({ tabs, active, onChange, noun }: { tabs: { id: K; label: string; count?: number }[]; active: K; onChange: (id: K) => void; noun: string }) {
  return (
    <Segmented active={active}>
      {tabs.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          aria-selected={active === t.id}
          onClick={() => onChange(t.id)}
          title={t.count !== undefined ? plural(t.count, noun) : undefined}
          className={cx('rounded-md px-3 py-1 font-medium whitespace-nowrap transition', active === t.id ? 'segment-on' : 'text-[var(--text)]/80 hover:text-[var(--text)]')}
        >
          {t.label}
        </button>
      ))}
    </Segmented>
  );
}

/** A page's sections as the tab strip (each one a link, e.g. a website's Session | Health | Settings). */
export function LinkTabs({ tabs, active, label }: { tabs: { id: string; label: string; href: string; mark?: ReactNode }[]; active: string; label: string }) {
  return (
    <Segmented active={active} label={label}>
      {tabs.map((t) => (
        <Link
          key={t.id}
          href={t.href}
          scroll={false}
          aria-current={active === t.id ? 'page' : undefined}
          className={cx('flex items-center gap-1.5 rounded-md px-3 py-1 font-medium whitespace-nowrap transition', active === t.id ? 'segment-on' : 'text-[var(--text)]/80 hover:text-[var(--text)]')}
        >
          {t.label}
          {t.mark}
        </Link>
      ))}
    </Segmented>
  );
}

/** The Article Queue's search box. */
export function BoardSearch({ value, onChange, label, placeholder = 'Search' }: { value: string; onChange: (v: string) => void; label: string; placeholder?: string }) {
  return (
    <label className="board-search flex h-[30px] w-48 items-center gap-1.5 rounded-lg px-2">
      <Search className="text-muted h-3.5 w-3.5 shrink-0" aria-hidden />
      <span className="sr-only">{label}</span>
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className="w-full min-w-0 bg-transparent text-[13px] outline-none placeholder:text-[var(--text-muted)]" />
      {value ? (
        <button type="button" aria-label="Clear the search" onClick={() => onChange('')} className="text-muted hover:text-[var(--text)]">
          <X className="h-3.5 w-3.5" />
        </button>
      ) : null}
    </label>
  );
}
