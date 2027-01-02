'use client';

import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { Bell, BellRing, FileText, Gauge, Globe, KeyRound, Link2, Monitor, RotateCcw, Save, Search, SlidersHorizontal, Sparkles, TriangleAlert, X, type LucideIcon } from 'lucide-react';
import { api, ApiClientError } from '@/lib/client/api';
import { SETTING_GROUPS, type SettingField } from '@/lib/settings-fields';
import type { Settings } from '@/lib/settings-schema';
import { Button, useToast } from '@/components/client';
import { Input, Select, Textarea, Toggle } from '@/components/form';
import { Card, cx } from '@/components/ui';

/**
 * The Settings page (owner request 2027-01-02: “make the Settings page right”). One menu on the left for everything:
 * the app's own sections (General: look and app updates; Help assistant; ChatGPT connection) and the article settings,
 * one section at a time, with “Find a setting”. Each setting is a row: what it does on the left, its switch or field
 * on the right. Changes are kept while moving between sections and saved together (Save changes, or Ctrl+S); leaving
 * the page with unsaved changes asks first. Links such as /settings#app-updates, #assistant or #workflow open their
 * section.
 */

/** A section the page itself renders (the app's own cards). */
export interface AppSection {
  id: string;
  title: string;
  icon: 'general' | 'assistant' | 'connection';
  /** Words “Find a setting” matches (besides the title). */
  keywords: string;
  content: ReactNode;
}

type GroupId = (typeof SETTING_GROUPS)[number]['id'];
type Draft = Record<GroupId, Record<string, unknown>>;
type Errors = Record<string, string[]>;

const ICONS: Record<string, LucideIcon> = {
  general: Monitor,
  assistant: Sparkles,
  connection: KeyRound,
  workflow: Gauge,
  content: FileText,
  seo: Link2,
  browser: Globe,
  notifications: Bell,
  advanced: SlidersHorizontal,
};

function toDraft(settings: Settings): Draft {
  const draft = {} as Draft;
  for (const group of SETTING_GROUPS) {
    const values = settings[group.id] as Record<string, unknown>;
    draft[group.id] = {};
    for (const field of group.fields) {
      const v = values[field.key];
      draft[group.id][field.key] = field.type === 'list' ? (v as number[]).join(', ') : field.type === 'json' ? JSON.stringify(v, null, 2) : v;
    }
  }
  return draft;
}

/** The values to save, or what is wrong with them (keyed like the server's errors: “workflow.taskConcurrency”). */
function fromDraft(group: GroupId, fields: SettingField[], values: Record<string, unknown>): { values: Record<string, unknown>; errors: Errors } {
  const out: Record<string, unknown> = {};
  const errors: Errors = {};
  for (const field of fields) {
    const raw = values[field.key];
    const key = `${group}.${field.key}`;
    if (field.type === 'number') {
      const n = typeof raw === 'number' ? raw : raw === '' || raw == null ? NaN : Number(raw);
      if (Number.isNaN(n)) errors[key] = ['Enter a number.'];
      else out[field.key] = n;
    } else if (field.type === 'list') {
      const list = String(raw ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .map(Number);
      if (list.some((n) => Number.isNaN(n))) errors[key] = ['Use numbers separated by commas.'];
      else out[field.key] = list;
    } else if (field.type === 'json') {
      try {
        out[field.key] = JSON.parse(String(raw || '{}'));
      } catch (e) {
        errors[key] = [`Not valid JSON: ${(e as Error).message}`];
      }
    } else out[field.key] = raw;
  }
  return { values: out, errors };
}

const errorFor = (errors: Errors, group: string, key: string) => errors[`settings.${group}.${key}`] ?? errors[`${group}.${key}`];

interface Hit {
  section: string;
  /** The element to show: a setting's row, or the section itself. */
  target: string | null;
  label: string;
  where: string;
  text: string;
}

export function SettingsForm({ initial, appSections = [] }: { initial: Settings; appSections?: AppSection[] }) {
  const router = useRouter();
  const toast = useToast();
  const [saved, setSaved] = useState(() => toDraft(initial));
  const [draft, setDraft] = useState(saved);
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const [active, setActive] = useState<string>(appSections[0]?.id ?? SETTING_GROUPS[0].id);
  const [query, setQuery] = useState('');
  // A setting or card to bring into view once its section is shown (from the search or a link).
  const [pending, setPending] = useState<string | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLElement>(null);
  const dirtyGroups = useMemo(() => SETTING_GROUPS.filter((g) => JSON.stringify(draft[g.id]) !== JSON.stringify(saved[g.id])), [draft, saved]);
  const dirty = useMemo(() => new Set<string>(dirtyGroups.map((g) => g.id)), [dirtyGroups]);
  const sectionIds = useMemo(() => new Set<string>([...appSections.map((a) => a.id), ...SETTING_GROUPS.map((g) => g.id)]), [appSections]);

  const open = useCallback((section: string, target: string | null = null) => {
    setActive(section);
    setPending(target);
    if (window.location.hash !== `#${section}`) window.history.replaceState(window.history.state, '', `#${section}`);
    if (!target && top.current && top.current.getBoundingClientRect().top < 0) top.current.scrollIntoView({ block: 'start' });
  }, []);

  // Links into the page: #workflow (a section), #app-updates or #workflow-quietHours (something inside one).
  useEffect(() => {
    const go = () => {
      const hash = decodeURIComponent(window.location.hash.slice(1));
      if (!hash) return;
      if (sectionIds.has(hash)) return setActive(hash);
      const el = document.getElementById(`row-${hash}`) ?? document.getElementById(hash);
      const section = el?.closest<HTMLElement>('[data-section]')?.dataset.section;
      if (section && el) {
        setActive(section);
        setPending(el.id);
      }
    };
    go();
    window.addEventListener('hashchange', go);
    return () => window.removeEventListener('hashchange', go);
  }, [sectionIds]);

  // In a narrow window the menu is one row that scrolls sideways: keep the open section's button in it.
  useEffect(() => {
    const nav = menu.current;
    const button = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!nav || !button || nav.scrollWidth <= nav.clientWidth) return;
    const left = button.offsetLeft - nav.offsetLeft;
    if (left < nav.scrollLeft || left + button.offsetWidth > nav.scrollLeft + nav.clientWidth) nav.scrollLeft = Math.max(0, left - 16);
  }, [active, query]);

  // Show what was asked for, once its section is on screen; a setting is marked for a moment and its field focused.
  useEffect(() => {
    if (!pending) return;
    const el = document.getElementById(pending);
    setPending(null);
    if (!el) return;
    const row = el.classList.contains('setting-row');
    const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView({ block: row ? 'center' : 'start', behavior: smooth ? 'smooth' : 'auto' });
    if (row) {
      el.classList.add('setting-flash');
      window.setTimeout(() => el.classList.remove('setting-flash'), 1600);
      el.querySelector<HTMLElement>('input, select, textarea')?.focus({ preventScroll: true });
    }
  }, [pending, active]);

  const saveAll = useCallback(async () => {
    if (!dirtyGroups.length || busy) return;
    const body: Record<string, unknown> = {};
    let problems: Errors = {};
    for (const group of dirtyGroups) {
      const r = fromDraft(group.id, group.fields, draft[group.id]);
      body[group.id] = r.values;
      problems = { ...problems, ...r.errors };
    }
    const firstProblem = (errs: Errors) => dirtyGroups.find((g) => Object.keys(errs).some((k) => k === g.id || k.startsWith(`${g.id}.`) || k.startsWith(`settings.${g.id}.`)));
    if (Object.keys(problems).length) {
      setErrors(problems);
      const g = firstProblem(problems);
      if (g) open(g.id);
      toast('error', 'Some settings are not valid yet: see the red notes.');
      return;
    }
    setBusy(true);
    setErrors({});
    try {
      const res = await api<{ settings: Settings }>('/api/settings', { method: 'PUT', body: { settings: body } });
      const next = toDraft(res.settings);
      setSaved(next);
      setDraft(next);
      toast('success', dirtyGroups.length === 1 ? `${dirtyGroups[0].title} saved.` : `${dirtyGroups.length} sections saved: ${dirtyGroups.map((g) => g.title).join(', ')}.`);
      router.refresh();
    } catch (error) {
      if (error instanceof ApiClientError && error.fieldErrors) {
        setErrors(error.fieldErrors);
        const g = firstProblem(error.fieldErrors);
        if (g) open(g.id);
      }
      toast('error', (error as Error).message);
    } finally {
      setBusy(false);
    }
  }, [busy, dirtyGroups, draft, open, router, toast]);

  const discardAll = () => {
    setDraft(saved);
    setErrors({});
  };

  // Ctrl+S (⌘S) saves; leaving the page with unsaved changes asks first.
  const saveRef = useRef(saveAll);
  useEffect(() => {
    saveRef.current = saveAll;
  }, [saveAll]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void saveRef.current();
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
  useEffect(() => {
    if (!dirty.size) return;
    const click = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || a.target === '_blank') return;
      const url = new URL(a.href, window.location.href);
      if (url.origin !== window.location.origin || url.pathname === window.location.pathname) return;
      if (!window.confirm('Your changes to the settings are not saved yet. Leave this page and lose them?')) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    // Not in the desktop app: there a page that refuses to unload would stop “Restart to update” and quitting without
    // asking (Electron shows no question); the links above still ask there.
    const desktop = Boolean((window as unknown as { basApp?: unknown }).basApp);
    const unload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    document.addEventListener('click', click, true);
    if (!desktop) window.addEventListener('beforeunload', unload);
    return () => {
      document.removeEventListener('click', click, true);
      if (!desktop) window.removeEventListener('beforeunload', unload);
    };
  }, [dirty.size]);

  // “Find a setting”: every word must appear in a setting's name, explanation, part or choices.
  const index = useMemo<Hit[]>(
    () => [
      ...appSections.map((a) => ({ section: a.id, target: null, label: a.title, where: 'This app', text: `${a.title} ${a.keywords}`.toLowerCase() })),
      ...SETTING_GROUPS.flatMap((g) => [
        { section: g.id, target: null, label: g.title, where: 'Article settings', text: `${g.title} ${g.description}`.toLowerCase() },
        ...g.fields.map((f) => ({
          section: g.id,
          target: `row-${g.id}-${f.key}`,
          label: f.label,
          where: f.section ? `${g.title} · ${f.section}` : g.title,
          text: `${f.label} ${f.help ?? ''} ${f.section ?? ''} ${g.title} ${(f.options ?? []).map((o) => o.label).join(' ')}`.toLowerCase(),
        })),
      ]),
    ],
    [appSections],
  );
  const hits = useMemo(() => {
    const q = query.trim().toLowerCase();
    const words = q.split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const found = index.filter((h) => words.every((w) => h.text.includes(w)));
    // Names that match first.
    return found.sort((a, b) => Number(!a.label.toLowerCase().includes(q)) - Number(!b.label.toLowerCase().includes(q))).slice(0, 12);
  }, [index, query]);
  const pick = (h: Hit) => {
    setQuery('');
    open(h.section, h.target);
  };

  const nav: { title: string; items: { id: string; title: string }[] }[] = [
    ...(appSections.length ? [{ title: 'This app', items: appSections.map((a) => ({ id: a.id, title: a.title })) }] : []),
    { title: 'Articles', items: SETTING_GROUPS.map((g) => ({ id: g.id, title: g.title })) },
  ];
  const iconFor = (id: string) => ICONS[appSections.find((a) => a.id === id)?.icon ?? id] ?? SlidersHorizontal;

  return (
    <div ref={top} className="grid scroll-mt-24 grid-cols-[minmax(0,1fr)] items-start gap-6 lg:grid-cols-[232px_minmax(0,1fr)]">
      <aside className="below-bar min-w-0 space-y-3 lg:sticky lg:top-20">
        <div className="relative">
          <Search className="text-muted pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2" aria-hidden />
          <Input
            type="search"
            aria-label="Find a setting"
            placeholder="Find a setting"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && hits[0]) {
                e.preventDefault();
                pick(hits[0]);
              } else if (e.key === 'Escape') setQuery('');
            }}
            className="h-9 pr-8 pl-8 text-sm [&::-webkit-search-cancel-button]:hidden"
          />
          {query ? (
            <button type="button" aria-label="Clear the search" onClick={() => setQuery('')} className="text-muted absolute top-1/2 right-2 -translate-y-1/2 rounded p-0.5 hover:text-[var(--text)]">
              <X className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </div>
        {query.trim() ? (
          <ul aria-label="Matching settings" className="space-y-0.5">
            {hits.length ? (
              hits.map((h) => (
                <li key={`${h.section}:${h.target ?? ''}`}>
                  <button type="button" onClick={() => pick(h)} className="w-full rounded-md px-3 py-2 text-left transition hover:bg-[var(--surface-2)]">
                    <span className="block text-sm font-medium">{h.label}</span>
                    <span className="text-muted block text-xs">{h.where}</span>
                  </button>
                </li>
              ))
            ) : (
              <li className="text-muted px-3 py-2 text-sm">No setting matches “{query.trim()}”.</li>
            )}
          </ul>
        ) : (
          <nav ref={menu} aria-label="Settings sections" className="flex gap-1 overflow-x-auto lg:flex-col lg:overflow-visible">
            {nav.map((part) => (
              <Fragment key={part.title}>
                <div className="text-muted hidden px-3 pt-2 pb-1 text-[11px] font-semibold tracking-wide uppercase lg:block">{part.title}</div>
                {part.items.map((item) => {
                  const Icon = iconFor(item.id);
                  const on = active === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      aria-current={on ? 'page' : undefined}
                      onClick={() => open(item.id)}
                      className={cx(
                        'flex shrink-0 items-center gap-2.5 rounded-md px-3 py-2 text-left text-sm transition',
                        on ? 'bg-[var(--surface-2)] font-medium' : 'text-muted hover:bg-[var(--surface-2)] hover:text-[var(--text)]',
                      )}
                    >
                      <Icon className="h-4 w-4 shrink-0" aria-hidden />
                      <span className="min-w-0 flex-1 truncate">{item.title}</span>
                      {dirty.has(item.id) ? <span className="h-2 w-2 shrink-0 rounded-full bg-amber-500" title="Unsaved changes" aria-label="unsaved changes" /> : null}
                    </button>
                  );
                })}
              </Fragment>
            ))}
          </nav>
        )}
      </aside>

      <div className="min-w-0">
        {appSections.map((a) => (
          <div key={a.id} id={`section-${a.id}`} data-section={a.id} hidden={active !== a.id} className="[&>*:last-child]:mb-0">
            {a.content}
          </div>
        ))}
        {SETTING_GROUPS.map((group) => (
          <div key={group.id} id={`section-${group.id}`} data-section={group.id} hidden={active !== group.id}>
            <Card
              title={
                <span className="flex items-center gap-2">
                  {group.title}
                  {dirty.has(group.id) ? <span className="rounded bg-amber-100 px-1.5 text-[11px] font-medium text-amber-800 dark:bg-amber-500/15 dark:text-amber-200">unsaved</span> : null}
                </span>
              }
              description={group.description}
            >
              <div className="-mx-3 -my-2">
                {group.fields.map((field, i) => {
                  const value = draft[group.id][field.key];
                  const set = (v: unknown) => setDraft((d) => ({ ...d, [group.id]: { ...d[group.id], [field.key]: v } }));
                  const when = field.when ? group.fields.find((f) => f.key === field.when) : undefined;
                  return (
                    <Fragment key={field.key}>
                      {field.section ? (
                        <h3 className={cx('text-muted px-3 pb-1 text-[11px] font-semibold tracking-wide uppercase', i === 0 ? 'pt-1' : 'pt-6')}>{field.section}</h3>
                      ) : null}
                      <SettingRow
                        group={group.id}
                        field={field}
                        value={value}
                        error={errorFor(errors, group.id, field.key)}
                        off={when ? (when.label as string) : null}
                        dimmed={Boolean(when && !draft[group.id][when.key])}
                        divider={i > 0 && !field.section}
                        onChange={set}
                      />
                    </Fragment>
                  );
                })}
              </div>
              {group.id === 'notifications' ? <TestNotification /> : null}
            </Card>
          </div>
        ))}

        {dirtyGroups.length ? (
          <div className="sticky bottom-4 z-20 mt-4">
            <div role="status" className="surface border-app flex flex-wrap items-center gap-3 rounded-xl border px-4 py-3 shadow-lg">
              <span className="h-2 w-2 shrink-0 rounded-full bg-amber-500" aria-hidden />
              <span className="min-w-0 flex-1 text-sm">
                Unsaved changes in <strong className="font-medium">{dirtyGroups.map((g) => g.title).join(', ')}</strong>.
                <span className="text-muted ml-1.5 text-xs">Ctrl+S saves.</span>
              </span>
              <Button size="sm" variant="ghost" disabled={busy} onClick={discardAll}>
                <RotateCcw className="h-3.5 w-3.5" /> Discard
              </Button>
              <Button size="sm" variant="primary" loading={busy} onClick={() => void saveAll()}>
                <Save className="h-3.5 w-3.5" /> Save changes
              </Button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** One setting: what it does on the left, its switch or field on the right (a JSON field below). */
function SettingRow({
  group,
  field,
  value,
  error,
  off,
  dimmed,
  divider,
  onChange,
}: {
  group: string;
  field: SettingField;
  value: unknown;
  error?: string[];
  /** The switch this setting depends on (its label). */
  off: string | null;
  dimmed: boolean;
  divider: boolean;
  onChange: (v: unknown) => void;
}) {
  const id = `${group}-${field.key}`;
  const helpId = field.help ? `${id}-help` : undefined;
  const warn = field.warnAbove && Number(value) > field.warnAbove.value ? field.warnAbove.message : null;
  const wide = field.type === 'json';
  let control: ReactNode;
  if (field.type === 'boolean') control = <Toggle id={id} aria-describedby={helpId} checked={Boolean(value)} onChange={(e) => onChange(e.target.checked)} />;
  else if (field.type === 'select')
    control = (
      <Select id={id} aria-describedby={helpId} className="w-full md:w-72" value={String(value)} onChange={(e) => onChange(e.target.value)} invalid={Boolean(error)}>
        {field.options!.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </Select>
    );
  else if (field.type === 'json') control = <Textarea id={id} aria-describedby={helpId} className="font-mono text-xs" rows={5} value={String(value)} onChange={(e) => onChange(e.target.value)} invalid={Boolean(error)} />;
  else
    control = (
      <Input
        id={id}
        aria-describedby={helpId}
        type={field.type === 'number' ? 'number' : 'text'}
        min={field.min}
        max={field.max}
        step={field.step ?? 1}
        className={field.type === 'number' ? 'w-full md:w-36' : 'w-full md:w-72'}
        value={String(value ?? '')}
        onChange={(e) => onChange(field.type === 'number' ? (e.target.value === '' ? '' : Number(e.target.value)) : e.target.value)}
        invalid={Boolean(error)}
      />
    );
  return (
    <div
      id={`row-${id}`}
      className={cx(
        'setting-row grid gap-x-8 gap-y-2 px-3 py-3.5',
        // A switch stays on the right of its text, also in a narrow window; other fields go below it there.
        field.type === 'boolean' ? 'grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 md:gap-x-8' : !wide && 'md:grid-cols-[minmax(0,1fr)_auto] md:items-center',
        divider && 'border-app border-t',
        dimmed && 'opacity-60',
      )}
    >
      <div className="min-w-0">
        <label htmlFor={id} className={cx('text-sm font-medium', field.type === 'boolean' && 'cursor-pointer')}>
          {field.label}
        </label>
        {field.help ? (
          <p id={helpId} className="text-muted mt-0.5 max-w-prose text-xs leading-relaxed">
            {field.help}
          </p>
        ) : null}
        {dimmed && off ? <p className="text-muted mt-0.5 text-xs italic">Used while “{off}” is on.</p> : null}
        {warn ? (
          <p className="mt-1 flex items-start gap-1 text-xs font-medium text-amber-700 dark:text-amber-300">
            <TriangleAlert className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden /> {warn}
          </p>
        ) : null}
        {error ? (
          <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400" role="alert">
            {error.join(' ')}
          </p>
        ) : null}
      </div>
      <div className={cx('flex', field.type === 'boolean' ? 'justify-end' : !wide && 'md:justify-end')}>{control}</div>
    </div>
  );
}

/** Settings → Notifications: show one now, to see that Windows lets it through (Focus assist can hold them back). */
function TestNotification() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  async function send() {
    setBusy(true);
    try {
      const r = await api<{ shown: boolean; error?: string }>('/api/notifications/test', { method: 'POST' });
      if (r.shown) toast('success', 'Sent. It appears at the bottom right; if not, Windows Focus assist / Do not disturb may be holding it back.');
      else toast('error', `Not shown: ${r.error ?? 'unknown reason'}`);
    } catch (error) {
      toast('error', (error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="border-app mt-5 flex flex-wrap items-center gap-3 border-t pt-4">
      <Button size="sm" variant="secondary" loading={busy} onClick={send}>
        <BellRing className="h-3.5 w-3.5" /> Send a test notification
      </Button>
      <span className="text-muted text-xs">Shown by this computer's Windows right away.</span>
    </div>
  );
}
