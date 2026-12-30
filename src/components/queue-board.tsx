'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Archive,
  Ban,
  CheckCircle2,
  Circle,
  CircleCheck,
  CircleMinus,
  CircleX,
  Download,
  ExternalLink,
  FileCheck2,
  Globe,
  ListFilter,
  LoaderCircle,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  SquareArrowOutUpRight,
  Trash2,
  TriangleAlert,
  X,
  Zap,
} from 'lucide-react';
import { api } from '@/lib/client/api';
import { moduleShortName } from '@/lib/domain';
import type { TaskListRow } from '@/lib/tasks/query';
import type { BoardSummary, TaskGlance } from '@/lib/tasks/board';
import {
  TONE_DOT,
  boardStatus,
  elapsed,
  estimate,
  exportHref,
  groupTotal,
  initials,
  needsLine,
  photoLine,
  shortAgo,
  stepBar,
  stepDuration,
  stepText,
  type BoardGroup,
  type Buckets,
  type Tone,
} from '@/lib/tasks/board-view';
import { allCustomWriters } from '@/lib/writers/catalog';
import { Button, ConfirmDialog, usePersistentState, useToast } from './client';
import { Menu, MenuLabel, Pagination, pageCount, usePageSize } from './data-table';
import { EmptyState, cx, plural } from './ui';
import { SiteIcon } from './site-icon';
import { RegenerateStepsDialog } from './regenerate-steps';
import { useLook } from './look-switch';
import { startNavigation } from './nav-progress';
import { DatePicker } from './date-picker';
import { SummaryCard } from './summary-card';

/**
 * The Article Queue in the New UI (owner request 2026-12-29, with a macOS-style mockup): a toolbar with the title,
 * live counts, All | Running | Needs You | Drafts and a search; four cards; the list with each article's step; and a
 * panel on the right with the selected article's photo, numbers and steps. The Legacy look keeps its own list
 * (task-table.tsx), untouched.
 */

type Group = BoardGroup;
const SEGMENTS: { id: Group; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'running', label: 'Running' },
  { id: 'needs', label: 'Needs You' },
  { id: 'draft', label: 'Drafts' },
];
const ALL_GROUPS: { id: Group; label: string }[] = [
  { id: 'all', label: 'All articles' },
  { id: 'queued', label: 'Queued' },
  { id: 'running', label: 'Running' },
  { id: 'needs', label: 'Needs you (all)' },
  { id: 'review', label: 'Review / approval' },
  { id: 'paused', label: 'Paused / sign-in' },
  { id: 'failed', label: 'Failed' },
  { id: 'draft', label: 'Drafts' },
  { id: 'cancelled', label: 'Cancelled' },
];
const GROUP_IDS = new Set<string>(ALL_GROUPS.map((g) => g.id));
const WRITERS: { key: string; name: string }[] = [
  { key: 'celebrity-writer', name: 'Celebrity Article Writer' },
  { key: 'celebrity2-writer', name: 'Celebrity 2 Article Writer' },
  { key: 'celebrity-insight-writer', name: 'Celebrity Insight Writer' },
  { key: 'celebrity-story-writer', name: 'Celebrity Story Writer' },
  { key: 'celebrity-editor-writer', name: 'Celebrity Editor Writer' },
  { key: 'tigram-writer', name: 'Tigram Article Writer' },
  { key: 'safe-bio-writer', name: 'Safe Bio Writer' },
];

interface Filters {
  group: Group;
  websiteId: string;
  moduleKey: string;
  q: string;
  sort: 'updated' | 'created' | 'keyword' | 'status' | 'seo';
  dir: 'asc' | 'desc';
  /** Article History: created from / to (YYYY-MM-DD); absent in filters saved before. */
  from?: string;
  to?: string;
}
const DEFAULT_FILTERS: Filters = { group: 'all', websiteId: '', moduleKey: '', q: '', sort: 'updated', dir: 'desc' };
const HISTORY_FILTERS: Filters = { ...DEFAULT_FILTERS, sort: 'created', from: '', to: '' };
/** Article History's four tabs (every other state is in the filter menu). */
const HISTORY_SEGMENTS: { id: Group; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'draft', label: 'Drafts' },
  { id: 'needs', label: 'Needs You' },
  { id: 'failed', label: 'Failed' },
];
type ListData = { rows: TaskListRow[]; total: number; counts: Record<string, number>; buckets?: Buckets };
type Action = 'cancel' | 'retry' | 'resume' | 'approve' | 'delete';

const listCache = new Map<string, ListData>();
function remember(key: string, value: ListData) {
  listCache.delete(key);
  listCache.set(key, value);
  if (listCache.size > 30) listCache.delete(listCache.keys().next().value as string);
}

const FINISHED = new Set(['DRAFT_CREATED', 'COMPLETED', 'CANCELLED']);
/** The board's width from which the panel is a column beside the list (else a sheet), and from which it is wider. */
const WIDE = 960;
const ROOMY = 1200;

function startOfToday(): string {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).toISOString();
}

/** Asks for `url` now and every `ms` while the window is visible; a newer answer always wins. */
function usePolled<T>(url: string | null, ms: number): { data: T | null; error: string | null; reload: () => Promise<void> } {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);
  const reload = useCallback(async () => {
    if (!url) return;
    const mine = ++seq.current;
    try {
      const res = await api<T>(url);
      if (mine === seq.current) {
        setData(res);
        setError(null);
      }
    } catch (e) {
      if (mine === seq.current) setError((e as Error).message);
    }
  }, [url]);
  useEffect(() => {
    // A new address (another website chosen) keeps the numbers shown until its answer comes (no flash of “–”); an
    // older answer that comes later is dropped (seq).
    setError(null);
    if (!url) return;
    void reload();
    const id = setInterval(() => {
      if (document.visibilityState === 'visible') void reload();
    }, ms);
    return () => {
      clearInterval(id);
      seq.current++;
    };
  }, [url, ms, reload]);
  return { data, error, reload };
}

export interface QueueBoardProps {
  websites: { id: string; name: string }[];
  /** From the address: `?group=`, `?website=` (the side menu's websites), `?q=` (the top search's “Articles: …”). */
  initialGroup?: string;
  initialWebsite?: string;
  initialQuery?: string;
  /**
   * `history`: Article History in the same look (owner request 2026-12-30: every page like the mockup): newest first,
   * its own tabs and cards, a created-from/to filter, Export CSV, the list refreshed every 15 s.
   */
  mode?: 'queue' | 'history';
}

export function QueueBoard({ websites, initialGroup, initialWebsite, initialQuery, mode = 'queue' }: QueueBoardProps) {
  const toast = useToast();
  const router = useRouter();
  const history = mode === 'history';
  const store = history ? 'history-board' : 'queue-board';
  const defaults = history ? HISTORY_FILTERS : DEFAULT_FILTERS;
  const segments = history ? HISTORY_SEGMENTS : SEGMENTS;
  const [filters, setFilters] = usePersistentState<Filters>(`${store}:filters`, defaults);
  const [page, setPage] = usePersistentState<number>(`${store}:page`, 1);
  const [pageSize, setPageSize] = usePageSize(history ? 'tasks-board-history' : 'tasks-board', 20);
  const [selectedId, setSelectedId] = usePersistentState<string | null>(`${store}:selected`, null);
  const from = filters.from ?? '';
  const to = filters.to ?? '';
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ action: Exclude<Action, 'resume'>; ids: string[] } | null>(null);
  const [approveReason, setApproveReason] = useState('');
  const [regenIds, setRegenIds] = useState<string[] | null>(null);
  const [drawer, setDrawer] = useState(false);
  const [width, setWidth] = useState(1440);
  const wide = width >= WIDE;
  const compact = wide && width < ROOMY;
  const root = useRef<HTMLDivElement>(null);
  const tableBox = useRef<HTMLDivElement>(null);

  // The address decides once (the side menu's website links, ?group= from other pages).
  useEffect(() => {
    if (!initialGroup && !initialWebsite && !initialQuery) return;
    setFilters((f) => ({
      ...f,
      ...(initialQuery ? { q: initialQuery } : {}),
      ...(initialGroup && GROUP_IDS.has(initialGroup) ? { group: initialGroup as Group } : {}),
      ...(initialWebsite !== undefined ? { websiteId: websites.some((w) => w.id === initialWebsite) ? initialWebsite : '', group: initialGroup && GROUP_IDS.has(initialGroup) ? (initialGroup as Group) : 'all' } : {}),
    }));
    setPage(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialGroup, initialWebsite, initialQuery]);

  // The panel is a column beside the list when there is room, else a sheet over it.
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const measure = () => setWidth(Math.round(el.getBoundingClientRect().width));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const set = <K extends keyof Filters>(key: K, value: Filters[K]) => {
    setFilters((f) => ({ ...f, [key]: value }));
    setPage(1);
    setChecked(new Set());
  };

  // The search is asked for once typing pauses.
  const [searchQ, setSearchQ] = useState(filters.q);
  const typing = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!typing.current) setSearchQ(filters.q);
  }, [filters.q]);
  useEffect(() => () => {
    if (typing.current) clearTimeout(typing.current);
  }, []);
  function typeSearch(value: string) {
    if (typing.current) clearTimeout(typing.current);
    typing.current = setTimeout(
      () => {
        typing.current = null;
        setSearchQ(value);
      },
      value.trim() ? 250 : 0,
    );
    set('q', value);
  }

  const query = useMemo(() => {
    const p = new URLSearchParams({ view: 'board', group: filters.group, sort: filters.sort, dir: filters.dir, limit: String(pageSize), offset: String((page - 1) * pageSize) });
    if (filters.websiteId) p.set('websiteId', filters.websiteId);
    if (filters.moduleKey) p.set('moduleKey', filters.moduleKey);
    if (searchQ.trim()) p.set('q', searchQ.trim());
    if (from) p.set('from', new Date(`${from}T00:00:00`).toISOString());
    if (to) p.set('to', new Date(`${to}T23:59:59`).toISOString());
    return p.toString();
  }, [filters.group, filters.sort, filters.dir, filters.websiteId, filters.moduleKey, searchQ, from, to, page, pageSize]);
  const exportLink = useMemo(() => exportHref(query), [query]);

  // The list: one request at a time; a new filter cancels the old request; a list seen a moment ago shows at once.
  const [data, setData] = useState<ListData | null>(null);
  const [shownQuery, setShownQuery] = useState<string | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [lastLoad, setLastLoad] = useState<Date | null>(null);
  const inflight = useRef<{ query: string; controller: AbortController } | null>(null);
  const load = useCallback(
    async (reason: 'change' | 'poll' = 'change') => {
      if (inflight.current) {
        if (reason === 'poll') return;
        inflight.current.controller.abort();
      }
      const controller = new AbortController();
      inflight.current = { query, controller };
      try {
        const res = await api<ListData>(`/api/tasks?${query}`, { signal: controller.signal });
        if (inflight.current?.controller !== controller) return;
        remember(query, res);
        setData(res);
        setShownQuery(query);
        setListError(null);
        setLastLoad(new Date());
      } catch (e) {
        if (controller.signal.aborted) return;
        setListError((e as Error).message);
      } finally {
        if (inflight.current?.controller === controller) inflight.current = null;
      }
    },
    [query],
  );
  useEffect(() => () => inflight.current?.controller.abort(), []);
  useEffect(() => {
    const seen = listCache.get(query);
    if (seen) {
      setData(seen);
      setShownQuery(query);
    }
    void load();
    const id = setInterval(() => {
      if (document.visibilityState === 'visible') void load('poll');
    }, history ? 15_000 : 3000);
    return () => clearInterval(id);
  }, [load, query, history]);
  const updating = Boolean(data) && shownQuery !== query;
  const rows = useMemo(() => data?.rows ?? [], [data]);

  useEffect(() => {
    if (data && page > 1 && data.rows.length === 0 && data.total > 0) setPage(pageCount(data.total, pageSize));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, page, pageSize]);

  // With room for the panel, the first article is shown when none is chosen yet.
  useEffect(() => {
    if (wide && !selectedId && rows.length) setSelectedId(rows[0].id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wide, rows, selectedId]);

  const [since] = useState(startOfToday);
  const summaryQuery = useMemo(() => {
    const p = new URLSearchParams({ since });
    if (filters.websiteId) p.set('websiteId', filters.websiteId);
    if (filters.moduleKey) p.set('moduleKey', filters.moduleKey);
    if (searchQ.trim()) p.set('q', searchQ.trim());
    return p.toString();
  }, [since, filters.websiteId, filters.moduleKey, searchQ]);
  const summary = usePolled<BoardSummary>(`/api/tasks/summary?${summaryQuery}`, 10_000);
  // The cards, the tab counts and the line under the title count what the list shows (its website, writer and
  // search), from the list's own answer (owner report 2026-12-30: the card said 4 need you, the tab showed none).
  const c = data?.buckets;
  // Outside those filters (every website): to say where the others are.
  const everywhere = summary.data?.counts;
  const narrowed = Boolean(filters.websiteId || filters.moduleKey || searchQ.trim() || from || to);

  function select(id: string) {
    setSelectedId(id);
    if (!wide) setDrawer(true);
  }
  const open = (id: string) => {
    startNavigation(`/articles/${id}`);
    router.push(`/articles/${id}`);
  };

  function onListKey(e: React.KeyboardEvent) {
    if (!rows.length || (e.target as HTMLElement).closest('input,button,a,select')) return;
    const at = rows.findIndex((r) => r.id === selectedId);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = rows[Math.max(0, Math.min(rows.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)))];
      setSelectedId(next.id);
      tableBox.current?.querySelector(`[data-row="${next.id}"]`)?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter' && at >= 0) {
      e.preventDefault();
      open(rows[at].id);
    } else if (e.key === ' ' && at >= 0) {
      e.preventDefault();
      toggleCheck(rows[at].id);
    }
  }
  function toggleCheck(id: string) {
    setChecked((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }

  const glanceReload = useRef<() => Promise<void>>(async () => {});
  async function act(action: Action, ids: string[]) {
    setBusy(action);
    try {
      if (action === 'delete' || action === 'approve' || (ids.length > 1 && action !== 'resume')) {
        const res = await api<{ ok: number; failed: number; results: { id: string; ok: boolean; message?: string }[] }>('/api/tasks/bulk', {
          body: { ids, action, ...(action === 'approve' ? { reason: approveReason } : {}) },
        });
        const skipped = res.results.find((r) => !r.ok)?.message ?? '';
        if (action === 'delete') toast(res.failed ? 'error' : 'success', `${plural(res.ok, 'article')} deleted${res.failed ? `, ${res.failed} not deleted: ${skipped}` : ''}. A running one is deleted as soon as it stops.`);
        else if (action === 'approve') toast(res.ok ? 'success' : 'error', `${plural(res.ok, 'article')} approved${res.failed ? `, ${res.failed} skipped (${skipped || 'not waiting for an approval'})` : ''}.`);
        else toast(res.failed ? 'error' : 'success', `${plural(res.ok, 'article')} ${action === 'cancel' ? 'cancelled' : 'queued for retry'}${res.failed ? `, ${res.failed} skipped: ${skipped}` : ''}.`);
      } else {
        for (const id of ids) await api(`/api/tasks/${id}/${action}`, { method: 'POST' });
        toast('success', action === 'cancel' ? 'Cancellation requested.' : action === 'retry' ? 'Retry queued.' : `Resume queued${ids.length > 1 ? ` for ${ids.length} articles` : ''}.`);
      }
      setChecked(new Set());
      if (action === 'delete' && selectedId && ids.includes(selectedId)) setSelectedId(null);
      await Promise.all([load(), summary.reload(), glanceReload.current()]);
    } catch (e) {
      toast('error', (e as Error).message);
    } finally {
      setBusy(null);
      setConfirm(null);
    }
  }

  const reviewInApproval = confirm?.action === 'approve' && confirm.ids.some((id) => rows.find((r) => r.id === id)?.status === 'NEEDS_REVIEW');
  const allChecked = rows.length > 0 && rows.every((r) => checked.has(r.id));
  const extraFilters = (filters.websiteId ? 1 : 0) + (filters.moduleKey ? 1 : 0) + (segments.some((s) => s.id === filters.group) ? 0 : 1) + (filters.sort !== defaults.sort || filters.dir !== defaults.dir ? 1 : 0) + (from || to ? 1 : 0);
  const siteName = websites.find((w) => w.id === filters.websiteId)?.name;
  // An empty tab while other websites (or other filters) have articles in it: say so, with one click to show them.
  const elsewhere = narrowed && everywhere && c ? groupTotal(everywhere, filters.group) - groupTotal(c, filters.group) : 0;
  const siteOnly = Boolean(filters.websiteId) && !filters.moduleKey && !searchQ.trim() && !from && !to;
  const groupLabel = (segments.find((s) => s.id === filters.group) ?? ALL_GROUPS.find((g) => g.id === filters.group))?.label ?? filters.group;
  function showEverywhere() {
    setFilters((f) => ({ ...f, websiteId: '', moduleKey: '', q: '', from: '', to: '' }));
    setSearchQ('');
    setPage(1);
    setChecked(new Set());
  }

  return (
    <div ref={root} className="board -mx-4 -my-6 flex min-h-[calc(100vh-52px)] flex-col sm:-mx-6 lg:-mx-8">
      {/* The toolbar: title and live counts, the four tabs, the search, filters and New article. */}
      <div className="board-toolbar sticky top-[52px] z-20 flex min-h-14 flex-wrap items-center gap-x-4 gap-y-2 px-5 py-2">
        <div className="min-w-[11rem] flex-1">
          <h1 className="truncate text-[17px] leading-tight font-semibold tracking-[-0.01em]">{history ? 'Article History' : 'Article Queue'}{siteName ? <span className="text-muted font-normal"> · {siteName}</span> : null}</h1>
          <p className="text-muted truncate text-xs" aria-live="polite">
            {c ? (
              <>
                {plural(c.all, 'article')} · {c.running} running · {c.needs} need{c.needs === 1 ? 's' : ''} you
                {summary.data && summary.data.worker !== 'online' ? <strong className="text-[#ff3b30]"> · Worker {summary.data.worker === 'stale' ? 'not responding' : 'offline'}</strong> : null}
                {summary.data?.backoff ? (
                  <strong className="text-[#c26a00] dark:text-[#ffb340]" suppressHydrationWarning>
                    {' '}
                    · ChatGPT slowed down until {new Date(summary.data.backoff.until).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}
                  </strong>
                ) : null}
              </>
            ) : (
              'Loading…'
            )}
          </p>
        </div>
        <Segmented active={filters.group}>
          {segments.map((s) => {
            const n = c ? groupTotal(c, s.id) : undefined;
            return (
              <button
                key={s.id}
                type="button"
                role="tab"
                aria-selected={filters.group === s.id}
                onClick={() => set('group', s.id)}
                title={n !== undefined ? plural(n, 'article') : undefined}
                className={cx('rounded-md px-3 py-1 font-medium transition', filters.group === s.id ? 'segment-on' : 'text-[var(--text)]/80 hover:text-[var(--text)]')}
              >
                {s.label}
              </button>
            );
          })}
        </Segmented>
        <label className="board-search flex h-[30px] w-52 items-center gap-1.5 rounded-lg px-2">
          <Search className="text-muted h-3.5 w-3.5 shrink-0" aria-hidden />
          <span className="sr-only">Search articles</span>
          <input value={filters.q} onChange={(e) => typeSearch(e.target.value)} placeholder="Search" className="w-full min-w-0 bg-transparent text-[13px] outline-none placeholder:text-[var(--text-muted)]" />
          {filters.q ? (
            <button type="button" aria-label="Clear the search" onClick={() => typeSearch('')} className="text-muted hover:text-[var(--text)]">
              <X className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </label>
        <Menu
          align="end"
          variant="ghost"
          tip="Filter and sort"
          label={<span className="sr-only">Filter and sort</span>}
          icon={<ListFilter className="h-4 w-4" aria-hidden />}
          badge={extraFilters ? <span className="grid h-4 min-w-4 place-items-center rounded-full bg-[var(--accent)] px-1 text-[10px] font-semibold text-white">{extraFilters}</span> : undefined}
        >
          {(close) => (
            <div className="w-64 space-y-2 p-1">
              <MenuLabel>Status</MenuLabel>
              <select aria-label="Status" value={filters.group} onChange={(e) => set('group', e.target.value as Group)} className="field surface w-full rounded-lg border px-2 py-1.5 text-sm">
                {ALL_GROUPS.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.label}
                    {data ? ` (${data.counts[g.id] ?? 0})` : ''}
                  </option>
                ))}
              </select>
              <MenuLabel>Website</MenuLabel>
              <select aria-label="Website" value={filters.websiteId} onChange={(e) => set('websiteId', e.target.value)} className="field surface w-full rounded-lg border px-2 py-1.5 text-sm">
                <option value="">All websites</option>
                {websites.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
              <MenuLabel>Writer</MenuLabel>
              <select aria-label="Writer" value={filters.moduleKey} onChange={(e) => set('moduleKey', e.target.value)} className="field surface w-full rounded-lg border px-2 py-1.5 text-sm">
                <option value="">All writers</option>
                {WRITERS.map((w) => (
                  <option key={w.key} value={w.key}>
                    {w.name}
                  </option>
                ))}
                {allCustomWriters().map((w) => (
                  <option key={w.key} value={w.key}>
                    {w.name}
                    {w.status === 'ACTIVE' ? '' : ` (${w.status.toLowerCase()})`}
                  </option>
                ))}
                <option value="celebrity-writer-2">Celebrity Writer 2.0 (retired, history)</option>
              </select>
              {history ? (
                <>
                  <MenuLabel>Created</MenuLabel>
                  <div className="grid grid-cols-2 gap-1.5">
                    <DatePicker ariaLabel="Created from" placeholder="From" value={from} max={to || undefined} onChange={(v) => set('from', v)} />
                    <DatePicker ariaLabel="Created until" placeholder="To" value={to} min={from || undefined} onChange={(v) => set('to', v)} />
                  </div>
                </>
              ) : null}
              <MenuLabel>Sort</MenuLabel>
              <select
                aria-label="Sort"
                value={`${filters.sort}:${filters.dir}`}
                onChange={(e) => {
                  const [sort, dir] = e.target.value.split(':') as [Filters['sort'], Filters['dir']];
                  setFilters((f) => ({ ...f, sort, dir }));
                  setPage(1);
                }}
                className="field surface w-full rounded-lg border px-2 py-1.5 text-sm"
              >
                <option value="updated:desc">Recently updated</option>
                <option value="created:desc">Newest first</option>
                <option value="created:asc">Oldest first</option>
                <option value="keyword:asc">Keyword A–Z</option>
                <option value="status:asc">Status</option>
                <option value="seo:desc">SEO score</option>
              </select>
              {extraFilters ? (
                <button
                  type="button"
                  className="text-[13px] font-medium text-[var(--accent)] hover:underline"
                  onClick={() => {
                    setFilters((f) => ({ ...defaults, q: f.q }));
                    setPage(1);
                    close();
                  }}
                >
                  Clear filters
                </button>
              ) : null}
            </div>
          )}
        </Menu>
        {history ? (
          <a href={exportLink} data-tip="Export CSV (these articles)" aria-label="Export CSV" className="grid h-8 w-8 place-items-center rounded-md hover:bg-[var(--nav-active)]">
            <Download className="h-4 w-4" aria-hidden />
          </a>
        ) : null}
        <Link href="/single-article" data-tip="New single article" aria-label="New single article" className="grid h-8 w-8 place-items-center rounded-md hover:bg-[var(--nav-active)]">
          <Plus className="h-[18px] w-[18px]" aria-hidden />
        </Link>
      </div>

      <div className="flex min-h-0 flex-1">
        <section className="min-w-0 flex-1 space-y-4 p-5" aria-label="Articles">
          {history ? (
            <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
              <SummaryCard
                icon={<Archive className="h-4 w-4 text-[#0a7aff]" aria-hidden />}
                label="All articles"
                value={c?.all}
                hint={c ? (c.unfinished ? `${c.unfinished} not finished yet` : 'All finished') : null}
                onClick={() => set('group', 'all')}
                active={filters.group === 'all'}
                compact={compact}
              />
              <SummaryCard
                icon={<FileCheck2 className="h-4 w-4 text-[#30c552]" aria-hidden />}
                label="Drafts"
                value={c?.draft}
                hint={summary.data ? (summary.data.draftsToday.count ? `${summary.data.draftsToday.count} today` : 'In WordPress') : null}
                onClick={() => set('group', 'draft')}
                active={filters.group === 'draft'}
                compact={compact}
              />
              <SummaryCard
                icon={<TriangleAlert className="h-4 w-4 text-[#ff9f0a]" aria-hidden />}
                label="Needs you"
                value={c?.needs}
                hint={c ? needsLine(c) : null}
                onClick={() => set('group', 'needs')}
                active={filters.group === 'needs'}
                compact={compact}
              />
              <SummaryCard
                icon={<CircleX className="h-4 w-4 text-[#ff3b30]" aria-hidden />}
                label="Failed"
                value={c?.failed}
                hint={c ? (c.cancelled ? `${c.cancelled} cancelled` : c.failed ? 'Open one to retry' : 'None') : null}
                onClick={() => set('group', 'failed')}
                active={filters.group === 'failed'}
                compact={compact}
              />
            </div>
          ) : (
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            <SummaryCard
              icon={<Zap className="h-4 w-4 text-[#0a7aff]" aria-hidden />}
              label="Running"
              value={c?.running}
              hint={summary.data ? (c?.queued ? `${summary.data.chatgptBusy} in ChatGPT · ${c.queued} queued` : `${plural(summary.data.chatgptBusy, 'ChatGPT tab')} busy`) : null}
              tip={summary.data ? `${plural(summary.data.chatgptBusy, 'ChatGPT tab')} writing an answer now${c?.queued ? `, ${plural(c.queued, 'article')} waiting to start` : ''}` : undefined}
              onClick={() => set('group', 'running')}
              active={filters.group === 'running'}
              compact={compact}
            />
            <SummaryCard
              icon={<TriangleAlert className="h-4 w-4 text-[#ff9f0a]" aria-hidden />}
              label="Needs you"
              value={c?.needs}
              hint={c ? (c.needs === 0 && narrowed && everywhere?.needs ? `${everywhere.needs} ${siteOnly ? 'on other websites' : 'outside the filters'}` : needsLine(c)) : null}
              tip={c && narrowed && everywhere && everywhere.needs !== c.needs ? `${plural(everywhere.needs, 'article')} need${everywhere.needs === 1 ? 's' : ''} you on all websites together (the number in the side menu)` : undefined}
              onClick={() => set('group', 'needs')}
              active={filters.group === 'needs'}
              compact={compact}
            />
            <SummaryCard
              icon={<FileCheck2 className="h-4 w-4 text-[#30c552]" aria-hidden />}
              label="Drafts today"
              value={summary.data?.draftsToday.count}
              hint={summary.data ? (summary.data.draftsToday.count ? (summary.data.draftsToday.avgMs !== null ? `avg. ${Math.max(1, Math.round(summary.data.draftsToday.avgMs / 60_000))} min per article` : 'WordPress drafts made today') : 'None yet today') : null}
              onClick={() => set('group', 'draft')}
              active={filters.group === 'draft'}
              compact={compact}
            />
            <SummaryCard
              icon={<Globe className="h-4 w-4 text-[#bf5af2]" aria-hidden />}
              label="Indexed this week"
              value={summary.data?.indexing.indexedWeek}
              hint={summary.data ? (summary.data.indexing.searchConsole ? (summary.data.indexing.waiting ? `${plural(summary.data.indexing.waiting, 'request')} waiting` : 'No request waiting') : 'Set up Search Console') : null}
              href={summary.data && !summary.data.indexing.searchConsole ? '/search-performance' : '/workflow'}
              tip="Posts Google confirmed as indexed in the last 7 days (Workflow, checked with Search Console)"
              compact={compact}
            />
          </div>
          )}
          {summary.error && !summary.data ? <p className="text-xs text-[#ff3b30]">Could not load the counts: {summary.error}</p> : null}

          {checked.size > 0 ? (
            <div className="board-bulk flex flex-wrap items-center gap-2 rounded-xl px-3 py-2 text-sm" role="region" aria-label="Selected articles">
              <strong className="mr-1">{checked.size} selected</strong>
              <Button size="sm" variant="primary" onClick={() => setConfirm({ action: 'approve', ids: [...checked] })} loading={busy === 'approve'}>
                <CheckCircle2 className="h-3.5 w-3.5" /> Approve
              </Button>
              <Button size="sm" onClick={() => setConfirm({ action: 'retry', ids: [...checked] })} loading={busy === 'retry'}>
                <RotateCcw className="h-3.5 w-3.5" /> Retry
              </Button>
              <Button size="sm" onClick={() => setRegenIds([...checked])} title="Run one step again (with the steps after it) for the selected articles">
                <RefreshCw className="h-3.5 w-3.5" /> Regenerate step…
              </Button>
              <Button size="sm" onClick={() => setConfirm({ action: 'cancel', ids: [...checked] })} loading={busy === 'cancel'}>
                <Ban className="h-3.5 w-3.5" /> Cancel
              </Button>
              <Button size="sm" variant="danger" onClick={() => setConfirm({ action: 'delete', ids: [...checked] })} loading={busy === 'delete'}>
                <Trash2 className="h-3.5 w-3.5" /> Delete
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setChecked(new Set())}>
                Clear
              </Button>
            </div>
          ) : null}

          {listError ? (
            <div className="rounded-xl border border-[#ff3b30]/30 bg-[#ff3b30]/5 px-4 py-3 text-sm" role="alert">
              Could not load the articles: {listError}{' '}
              <button className="font-semibold underline" onClick={() => void load()}>
                Try again
              </button>
            </div>
          ) : null}

          <div ref={tableBox} className="board-table @container relative overflow-hidden rounded-xl" tabIndex={0} onKeyDown={onListKey} aria-busy={updating} aria-label="Article list: arrow keys choose, Enter opens">
            <div aria-hidden className={cx('pointer-events-none absolute inset-x-0 top-0 z-10 h-0.5 overflow-hidden transition-opacity', updating ? 'opacity-100 delay-200' : 'opacity-0')}>
              <div className="h-full w-1/3 animate-[bas-updating_1s_ease-in-out_infinite] bg-[var(--accent)]" />
            </div>
            {!data && !listError ? (
              <div className="space-y-2 p-3" aria-busy="true">
                {Array.from({ length: 6 }).map((_, i) => (
                  <div key={i} className="h-9 animate-pulse rounded-md bg-[var(--surface-2)]" />
                ))}
              </div>
            ) : data && rows.length === 0 ? (
              <EmptyState
                title={filters.group === 'all' && !narrowed ? 'No articles yet' : elsewhere > 0 ? `Nothing in “${groupLabel}” ${siteOnly ? `on ${siteName ?? 'this website'}` : 'with these filters'}` : 'Nothing matches'}
                description={
                  filters.group === 'all' && !narrowed
                    ? 'Start with Single Article or import keywords in Bulk Campaigns.'
                    : elsewhere > 0
                      ? `${plural(elsewhere, 'article')} ${elsewhere === 1 ? 'is' : 'are'} there ${siteOnly ? 'on other websites' : 'without the filters'}.`
                      : 'Try another tab, website or search.'
                }
                action={
                  elsewhere > 0 ? (
                    <button type="button" className="font-semibold text-[var(--accent)]" onClick={showEverywhere}>
                      {siteOnly ? 'Show all websites' : 'Clear the filters'} →
                    </button>
                  ) : (
                    <Link href="/single-article" className="font-semibold text-[var(--accent)]">
                      Write a single article →
                    </Link>
                  )
                }
              />
            ) : (
              <table className={cx('board-list w-full table-fixed text-[13px] transition-opacity', updating && 'opacity-60 delay-200')}>
                <thead>
                  <tr>
                    <th className="w-9 pl-3">
                      <input type="checkbox" aria-label="Select all on this page" checked={allChecked} onChange={() => setChecked(allChecked ? new Set() : new Set(rows.map((r) => r.id)))} />
                    </th>
                    <th>Article</th>
                    <th className="w-11 @min-[660px]:w-32">
                      <span className="sr-only @min-[660px]:not-sr-only">Website</span>
                    </th>
                    <th className="hidden w-[5.5rem] @min-[740px]:table-cell">Writer</th>
                    <th className="hidden w-[8.5rem] @min-[560px]:table-cell">Step</th>
                    <th className="w-28 @min-[560px]:w-[8.25rem]">Status</th>
                    <th className="hidden w-16 pr-3 @min-[560px]:table-cell">{history ? 'Created' : 'Updated'}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <Row key={r.id} row={r} now={lastLoad} created={history} selected={r.id === selectedId} checked={checked.has(r.id)} onSelect={() => select(r.id)} onOpen={() => open(r.id)} onCheck={() => toggleCheck(r.id)} />
                  ))}
                </tbody>
              </table>
            )}
          </div>
          {data && data.total > 0 ? <Pagination total={data.total} page={page} pageSize={pageSize} onPage={setPage} onPageSize={setPageSize} label="articles" /> : null}
          <p className="text-muted text-[11px]">
            Live, refreshed every {history ? 15 : 3} s · last update <span suppressHydrationWarning>{lastLoad ? lastLoad.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—'}</span> · Click an article to see its steps, double-click (or Enter) to open it.
          </p>
        </section>

        {wide ? (
          <aside className={cx('board-panel sticky top-[108px] flex h-[calc(100vh-108px)] shrink-0 flex-col', width >= ROOMY ? 'w-[340px]' : 'w-[300px]')} aria-label="Selected article">
            <Panel id={selectedId} onAct={(a, id) => (a === 'cancel' ? setConfirm({ action: 'cancel', ids: [id] }) : void act(a, [id]))} busy={busy} reloadRef={glanceReload} />
          </aside>
        ) : drawer && selectedId ? (
          <>
            <div className="board-sheet-backdrop fixed inset-0 z-40 bg-black/25" onClick={() => setDrawer(false)} aria-hidden />
            <aside className="board-panel board-sheet fixed inset-y-0 right-0 z-50 flex w-[min(360px,100vw)] flex-col shadow-2xl" aria-label="Selected article" role="dialog" aria-modal="true">
              <Panel id={selectedId} onAct={(a, id) => (a === 'cancel' ? setConfirm({ action: 'cancel', ids: [id] }) : void act(a, [id]))} busy={busy} reloadRef={glanceReload} onClose={() => setDrawer(false)} />
            </aside>
          </>
        ) : null}
      </div>

      <ConfirmDialog
        open={Boolean(confirm)}
        title={confirm?.action === 'cancel' ? `Cancel ${plural(confirm.ids.length, 'article')}?` : confirm?.action === 'delete' ? `Delete ${plural(confirm.ids.length, 'article')}?` : confirm?.action === 'approve' ? `Approve ${plural(confirm.ids.length, 'article')}?` : `Retry ${plural(confirm?.ids.length ?? 0, 'article')}?`}
        confirmLabel={confirm?.action === 'cancel' ? 'Cancel articles' : confirm?.action === 'delete' ? 'Delete' : confirm?.action === 'approve' ? 'Approve' : 'Retry'}
        tone={confirm?.action === 'cancel' || confirm?.action === 'delete' ? 'danger' : 'primary'}
        busy={Boolean(busy)}
        onCancel={() => setConfirm(null)}
        onConfirm={() => {
          if (!confirm) return;
          if (confirm.action === 'approve' && reviewInApproval && approveReason.trim().length < 3) return toast('error', 'Give a short reason for approving the articles that need review (saved in the audit log).');
          void act(confirm.action, confirm.ids);
        }}
      >
        {confirm?.action === 'cancel' ? (
          'Work stops at the next safe point. Finished steps, prompts and answers are kept; nothing is deleted.'
        ) : confirm?.action === 'delete' ? (
          'The articles are removed from this app, with their steps, prompts and answers. Drafts and posts in WordPress stay as they are. A report of each article is saved in data\\backups\\deleted-articles first. A running article stops and is deleted when it stops.'
        ) : confirm?.action === 'approve' ? (
          <div className="space-y-2">
            <p>Each article gets the approval it is waiting for, as on its article page:</p>
            <ul className="list-disc pl-5">
              <li>Title approval: the chosen (or recommended) title.</li>
              <li>Article approval: the article goes on to the WordPress draft.</li>
              <li>Needs review: approved despite its review reasons (a same-site duplicate keyword is allowed).</li>
            </ul>
            <p>Articles that are not waiting for an approval are skipped.</p>
            {reviewInApproval ? (
              <label className="block">
                <span className="text-xs font-medium">Reason for the articles that need review (saved in the audit log)</span>
                <input aria-label="Approval reason" value={approveReason} onChange={(e) => setApproveReason(e.target.value)} placeholder="e.g. checked the review reasons" className="field surface mt-1 w-full rounded-lg border px-2 py-1.5 text-sm" />
              </label>
            ) : null}
          </div>
        ) : (
          'Each article continues from its first unfinished step. Finished steps are not repeated.'
        )}
      </ConfirmDialog>
      <RegenerateStepsDialog
        ids={regenIds ?? []}
        open={Boolean(regenIds)}
        onClose={() => setRegenIds(null)}
        onDone={() => {
          setRegenIds(null);
          setChecked(new Set());
          void load();
        }}
      />
    </div>
  );
}

/**
 * All | Running | Needs You | Drafts, with the white highlight sliding to the chosen one (owner request 2026-12-29:
 * small animations). Without the measure (the first paint) the chosen button draws its own highlight.
 */
function Segmented({ active, children }: { active: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [pill, setPill] = useState<{ left: number; width: number } | null>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => {
      const on = el.querySelector<HTMLElement>('[aria-selected="true"]');
      setPill(on ? { left: on.offsetLeft, width: on.offsetWidth } : null);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [active]);
  return (
    <div ref={box} role="tablist" aria-label="Show" className={cx('segmented relative flex rounded-lg p-0.5 text-[13px]', pill && 'segmented-live')}>
      {pill ? <span className="segment-pill" style={{ width: pill.width, transform: `translateX(${pill.left}px)` }} aria-hidden /> : null}
      {children}
    </div>
  );
}

function Dot({ tone, ring }: { tone: Tone; ring?: boolean }) {
  return <span className={cx('inline-block h-2 w-2 shrink-0 rounded-full', ring ? 'bg-white ring-2 ring-white/40' : TONE_DOT[tone])} aria-hidden />;
}

const BAR: Record<Tone, string> = { blue: 'bg-[#0a7aff]', orange: 'bg-[#ff9f0a]', green: 'bg-[#30c552]', red: 'bg-[#ff3b30]', gray: 'bg-[#a1a1a6]' };

function Row({ row: r, now, created, selected, checked, onSelect, onOpen, onCheck }: { row: TaskListRow; now: Date | null; created?: boolean; selected: boolean; checked: boolean; onSelect: () => void; onOpen: () => void; onCheck: () => void }) {
  const status = boardStatus(r.status);
  const bar = stepBar(r);
  const title = r.selectedTitle || r.keyword;
  const sub = r.selectedTitle ? r.keyword : (r.sourceLine ?? '');
  return (
    <tr data-row={r.id} aria-selected={selected} onClick={onSelect} onDoubleClick={onOpen} className={cx('cursor-default', selected && 'row-on')}>
      <td className="pl-3" onClick={(e) => e.stopPropagation()}>
        <input type="checkbox" aria-label={`Select ${r.keyword}`} checked={checked} onChange={onCheck} />
      </td>
      <td className="min-w-0">
        <div className="truncate font-medium" title={title}>
          {title}
        </div>
        <div className="sub truncate text-xs">
          {sub}
          {r.legacy ? ' · read-only' : ''}
        </div>
      </td>
      <td>
        <span className="flex min-w-0 items-center gap-2" title={r.websiteName}>
          <SiteIcon id={r.websiteId} name={r.websiteName} size="xs" />
          <span className="hidden truncate @min-[660px]:inline">{r.websiteName}</span>
        </span>
      </td>
      <td className="hidden @min-[740px]:table-cell" title={moduleShortName(r.moduleKey)}>
        <span className="block truncate">{moduleShortName(r.moduleKey)}</span>
      </td>
      <td className="hidden @min-[560px]:table-cell">
        <div className="flex items-baseline justify-between gap-2 text-xs">
          <span className="truncate" title={now ? stepText(r, now) : undefined}>
            {now ? stepText(r, now) : ''}
          </span>
          {r.step?.total ? (
            <span className="sub shrink-0 tabular-nums">
              {r.status === 'DRAFT_CREATED' || r.status === 'COMPLETED' ? r.step.total : r.step.done} / {r.step.total}
            </span>
          ) : null}
        </div>
        <div className="bar-track mt-1 h-1 overflow-hidden rounded-full" role="progressbar" aria-label={`Steps done for ${r.keyword}`} aria-valuenow={bar.percent} aria-valuemin={0} aria-valuemax={100}>
          <div className={cx('bar-fill h-full rounded-full transition-all', BAR[bar.tone])} style={{ width: `${bar.percent}%` }} />
        </div>
      </td>
      <td>
        <span className="flex items-center gap-1.5" title={r.nextAction && (r.group === 'review' || r.group === 'paused' || r.group === 'failed') ? `What to do: ${r.nextAction}` : undefined}>
          {r.group === 'running' ? <LoaderCircle className={cx('h-3 w-3 shrink-0 animate-spin', selected ? 'text-white' : 'text-[#0a7aff]')} aria-hidden /> : <Dot tone={status.tone} ring={selected} />}
          <span className="truncate">{status.label}</span>
        </span>
      </td>
      <td className="sub hidden pr-3 tabular-nums @min-[560px]:table-cell" title={`${created ? 'Created' : 'Updated'} ${new Date(created ? r.createdAt : r.updatedAt).toLocaleString('en-GB')}`}>
        {now ? shortAgo(created ? r.createdAt : r.updatedAt, now) : ''}
      </td>
    </tr>
  );
}

/** The selected article on the right: photo, title, numbers, what to do, and every step with its time. */
function Panel({ id, onAct, busy, reloadRef, onClose }: { id: string | null; onAct: (a: 'retry' | 'resume' | 'cancel', id: string) => void; busy: string | null; reloadRef: React.MutableRefObject<() => Promise<void>>; onClose?: () => void }) {
  const [g, setG] = useState<TaskGlance | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date());
  const seq = useRef(0);
  const reload = useCallback(async () => {
    if (!id) return;
    const mine = ++seq.current;
    try {
      const res = await api<TaskGlance>(`/api/tasks/${id}/glance`);
      if (mine === seq.current) {
        setG(res);
        setError(null);
      }
    } catch (e) {
      if (mine === seq.current) setError((e as Error).message);
    }
  }, [id]);
  useEffect(() => {
    reloadRef.current = reload;
  }, [reload, reloadRef]);
  useEffect(() => {
    setG(null);
    setError(null);
    void reload();
    return () => {
      seq.current++;
    };
  }, [reload]);
  const live = g ? !FINISHED.has(g.status) : false;
  useEffect(() => {
    if (!id) return;
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') void reload();
    }, live ? 3000 : 20_000);
    return () => clearInterval(t);
  }, [id, live, reload]);
  useEffect(() => {
    if (!live) return;
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, [live]);

  if (!id) {
    return (
      <div className="text-muted grid flex-1 place-items-center p-8 text-center text-sm">
        <div>
          <SquareArrowOutUpRight className="mx-auto mb-2 h-6 w-6 opacity-50" aria-hidden />
          Choose an article to see its steps here.
        </div>
      </div>
    );
  }
  if (!g) {
    return (
      <div className="flex-1 space-y-3 p-4" aria-busy={!error}>
        {onClose ? <CloseButton onClose={onClose} /> : null}
        {error ? (
          <p className="text-sm text-[#ff3b30]" role="alert">
            Could not load this article: {error}
          </p>
        ) : (
          <>
            <div className="aspect-[16/9] animate-pulse rounded-xl bg-[var(--surface-2)]" />
            <div className="h-5 w-3/4 animate-pulse rounded bg-[var(--surface-2)]" />
            <div className="h-24 animate-pulse rounded-xl bg-[var(--surface-2)]" />
          </>
        )}
      </div>
    );
  }

  const status = boardStatus(g.status);
  const begun = g.startedAt ? new Date(g.startedAt).getTime() : null;
  const time = g.finishedAt && begun ? { label: 'Time taken', value: elapsed(new Date(g.finishedAt).getTime() - begun) } : begun ? { label: 'Time so far', value: FINISHED.has(g.status) ? '—' : elapsed(now.getTime() - begun) } : { label: 'Time so far', value: 'Not started' };
  const current = g.stages.find((s) => s.status === 'RUNNING' || s.status === 'WAITING' || s.status === 'FAILED');
  const needs = g.nextAction && (g.group === 'review' || g.group === 'paused' || g.group === 'failed');

  return (
    <>
      <div className="panel-in min-h-0 flex-1 overflow-y-auto p-4">
        {onClose ? <CloseButton onClose={onClose} /> : null}
        <Photo glance={g} />
        <h2 className="mt-3 text-[17px] leading-snug font-semibold tracking-[-0.01em]">{g.title || g.keyword}</h2>
        <p className="text-muted mt-0.5 text-[12.5px]">
          {[g.websiteName, g.writer, g.language, g.country].filter(Boolean).join(' · ')}
        </p>
        <p className="mt-1.5 flex items-center gap-1.5 text-[12.5px]">
          <Dot tone={status.tone} /> {status.label}
          {g.legacy ? <span className="text-muted"> · read-only (retired writer)</span> : null}
        </p>
        <dl className="panel-grid mt-3 grid grid-cols-2 overflow-hidden rounded-xl text-[12.5px]">
          <Fact label="Words" value={g.words !== null ? g.words.toLocaleString('en-US') : '—'} />
          <Fact label="SEO / Rank Math" value={`${g.seoScore ?? '—'} / ${g.rankMathScore ?? '—'}`} />
          <Fact label="Photos" value={photoLine(g.photos)} />
          <Fact label={time.label} value={time.value} />
        </dl>
        {needs ? (
          <div className="mt-3 rounded-xl border border-[#ff9f0a]/40 bg-[#ff9f0a]/10 px-3 py-2 text-[12.5px]" role="note">
            <div className="font-semibold">What to do</div>
            <p className="mt-0.5 leading-snug">{g.nextAction}</p>
          </div>
        ) : null}
        <h3 className="text-muted mt-4 mb-1.5 text-xs font-semibold">Progress</h3>
        <ol className="panel-steps overflow-hidden rounded-xl text-[12.5px]">
          {g.stages.map((s) => {
            const on = s === current;
            const right =
              s.status === 'COMPLETED' ? (s.durationMs !== null ? stepDuration(s.durationMs) : 'done') : s.status === 'SKIPPED' ? 'skipped' : s.status === 'FAILED' ? 'stopped' : s.status === 'RUNNING' || s.status === 'WAITING' ? (s.message ?? 'working…') : (estimate(g.estimates[s.key]) ?? '');
            return (
              <li key={s.key} className="flex items-center gap-2 px-3 py-[7px]" title={s.status === 'FAILED' && s.error ? s.error : s.message ?? undefined}>
                <StepIcon status={s.status} />
                <span className={cx('min-w-0 shrink-0', on ? 'font-semibold' : '', s.status === 'SKIPPED' && 'text-muted')}>{s.label}</span>
                <span className={cx('ml-auto min-w-0 truncate text-right', s.status === 'FAILED' ? 'text-[#ff3b30]' : 'text-muted')}>{right}</span>
              </li>
            );
          })}
          {g.stages.length === 0 ? <li className="text-muted px-3 py-2">No steps yet.</li> : null}
        </ol>
      </div>
      <div className="panel-foot flex shrink-0 gap-2 p-3">
        <PanelAction g={g} onAct={onAct} busy={busy} />
        <Link href={`/articles/${g.id}`} className="btn btn-primary inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-md bg-[var(--primary)] px-3 text-[13px] font-medium text-[var(--primary-fg)]">
          <SquareArrowOutUpRight className="h-3.5 w-3.5" aria-hidden /> Open Article
        </Link>
      </div>
    </>
  );
}

function PanelAction({ g, onAct, busy }: { g: TaskGlance; onAct: (a: 'retry' | 'resume' | 'cancel', id: string) => void; busy: string | null }) {
  const cls = 'flex-1';
  if (g.legacy) return null;
  if (g.status === 'FAILED' || g.status === 'CANCELLED' || g.status === 'NEEDS_REVIEW')
    return (
      <Button size="sm" className={cls} onClick={() => onAct('retry', g.id)} loading={busy === 'retry'} title="Continue from the first unfinished step">
        <RotateCcw className="h-3.5 w-3.5" /> Retry
      </Button>
    );
  if (g.status === 'LOGIN_REQUIRED' || g.status === 'PAUSED')
    return (
      <Button size="sm" className={cls} onClick={() => onAct('resume', g.id)} loading={busy === 'resume'} title="Resume the exact step that was waiting">
        <Play className="h-3.5 w-3.5" /> Resume
      </Button>
    );
  if ((g.status === 'DRAFT_CREATED' || g.status === 'COMPLETED') && g.wpEditUrl)
    return (
      <a href={g.wpEditUrl} target="_blank" rel="noreferrer" className={cx('btn btn-secondary surface inline-flex h-8 items-center justify-center gap-1.5 rounded-md border px-3 text-[13px] font-medium', cls)}>
        <ExternalLink className="h-3.5 w-3.5" aria-hidden /> WordPress
      </a>
    );
  if (!FINISHED.has(g.status))
    return (
      <Button size="sm" className={cls} onClick={() => onAct('cancel', g.id)} loading={busy === 'cancel'} title="Stop this article at the next safe point (nothing is deleted)">
        <Ban className="h-3.5 w-3.5" /> Cancel
      </Button>
    );
  return null;
}

function CloseButton({ onClose }: { onClose: () => void }) {
  return (
    <div className="mb-2 flex justify-end">
      <button type="button" onClick={onClose} aria-label="Close the article panel" className="grid h-7 w-7 place-items-center rounded-md hover:bg-[var(--nav-active)]">
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}

function Photo({ glance: g }: { glance: TaskGlance }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [g.photos.showId]);
  const show = g.photos.showId && !failed;
  return (
    <div className="relative aspect-[16/9] overflow-hidden rounded-xl bg-gradient-to-br from-[#5e5ce6] to-[#0a84ff]">
      {show ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={`/api/media/${g.photos.showId}`} alt={g.keyword} className="h-full w-full object-cover" onError={() => setFailed(true)} />
      ) : (
        <div className="grid h-full place-items-center text-white">
          <div className="text-center">
            <div className="text-3xl font-semibold tracking-wide opacity-90">{initials(g.keyword)}</div>
            <div className="mt-1 text-[11px] opacity-75">No photo yet</div>
          </div>
        </div>
      )}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent px-3 pt-8 pb-2">
        <div className="truncate text-[13px] font-semibold text-white">{g.keyword}</div>
      </div>
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="px-3 py-2">
      <dt className="text-muted text-[11px]">{label}</dt>
      <dd className="mt-0.5 truncate font-medium tabular-nums" title={value}>
        {value}
      </dd>
    </div>
  );
}

function StepIcon({ status }: { status: string }) {
  if (status === 'COMPLETED') return <CircleCheck className="h-4 w-4 shrink-0 fill-[#30c552] text-white dark:text-[var(--surface)]" aria-label="done" />;
  if (status === 'RUNNING' || status === 'WAITING') return <LoaderCircle className="h-4 w-4 shrink-0 animate-spin text-[#0a7aff]" aria-label="working" />;
  if (status === 'FAILED') return <CircleX className="h-4 w-4 shrink-0 fill-[#ff3b30] text-white dark:text-[var(--surface)]" aria-label="stopped" />;
  if (status === 'SKIPPED') return <CircleMinus className="text-muted h-4 w-4 shrink-0" aria-label="skipped" />;
  return <Circle className="text-muted h-4 w-4 shrink-0 opacity-60" aria-label="to do" />;
}

/** Before the look is known (first paint): the board's outline, so nothing jumps when it appears. */
export function QueueBoardSkeleton({ title = 'Article Queue' }: { title?: string }) {
  return (
    <div className="board -mx-4 -my-6 sm:-mx-6 lg:-mx-8" aria-busy="true">
      <div className="board-toolbar flex h-14 items-center px-5">
        <div className="text-[17px] font-semibold">{title}</div>
      </div>
      <div className="grid grid-cols-2 gap-3 p-5 xl:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="h-[88px] animate-pulse rounded-xl bg-[var(--surface-2)]" />
        ))}
      </div>
    </div>
  );
}

/**
 * The Article Queue's (and Article History's) two looks: Legacy shows its list exactly as before; the New UI shows the
 * board. Only the one on screen is mounted (and loads data).
 */
export function QueueViews({ legacy, board }: { legacy: ReactNode; board: QueueBoardProps }) {
  const look = useLook();
  return (
    <>
      <div className="legacy-only">{look === 'new' ? null : legacy}</div>
      <div className="new-only">{look === 'new' ? <QueueBoard {...board} /> : look === null ? <QueueBoardSkeleton title={board.mode === 'history' ? 'Article History' : undefined} /> : null}</div>
    </>
  );
}
