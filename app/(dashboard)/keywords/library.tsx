'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ListFilter, Plus, Search, Sparkles, Trash2, Upload } from 'lucide-react';
import { api } from '@/lib/client/api';
import type { KeywordKind, KeywordLanguage, LibraryEntry } from '@/lib/keywords/library';
import { Button, ConfirmDialog, Modal, useToast } from '@/components/client';
import { Field, Select, Textarea } from '@/components/form';
import { Menu, MenuLabel, Pagination, usePageSize } from '@/components/data-table';
import { Alert, Card, Chip, EmptyState, PageHeader, cx, formatDateTime, plural } from '@/components/ui';
import { BoardSearch, BoardTabs } from '@/components/board-layout';
import { GERMAN_SITE_TIP, KeywordBoard, keywordsLine, type InfoChange, type Listing, type Usage } from './board';
import { CAMPAIGN_PREFILL_KEY, SHEET_HEADER, SuggestKeywordsButton, toSheetRows } from '@/components/suggest-keywords';



const EXAMPLE = `${SHEET_HEADER}
kolleen maria gipson\tkolleen maria gipson age,erykah badu kolleen maria gipson,kolleen maria gipson children\tWho is kolleen maria gipson? All about Erykah Badu's mother\tErykah Badu's mother`;

export function KeywordLibrary() {
  const toast = useToast();
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [sites, setSites] = useState<{ id: string; name: string; active: boolean }[]>([]);
  const [q, setQ] = useState('');
  const [websiteId, setWebsiteId] = useState('');
  const [usage, setUsage] = useState<Usage>('all');
  // Owner request 2026-12-28: English and German, Celebrity and Tigram keywords apart.
  const [language, setLanguage] = useState<'all' | KeywordLanguage>('all');
  const [kind, setKind] = useState<'all' | KeywordKind>('all');
  const [status, setStatus] = useState<'all' | 'sure' | 'checking' | 'unsure'>('all');
  const [addLanguage, setAddLanguage] = useState<'' | KeywordLanguage>('');
  const [addKind, setAddKind] = useState<'' | KeywordKind>('');
  const [suggestKind, setSuggestKind] = useState<KeywordKind | 'ANY'>('PERSON');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = usePageSize('keywords', 50);
  const [data, setData] = useState<Listing | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [adding, setAdding] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  // The keywords to remove once confirmed: the ticked ones, or the one in the New UI's panel.
  const [toRemove, setToRemove] = useState<string[] | null>(null);
  // New UI: adding and suggesting open in a window.
  const [addOpen, setAddOpen] = useState(false);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [suggestSite, setSuggestSite] = useState('');
  const [skipped, setSkipped] = useState<{ line: number; keyword: string; reason: string }[]>([]);
  const firstLoad = useRef(true);

  useEffect(() => {
    void api<{ websites: { id: string; name: string; active: boolean }[] }>('/api/websites').then((r) => {
      setSites(r.websites);
      setSuggestSite((s) => s || r.websites.find((w) => w.active)?.id || '');
    });
  }, []);

  const load = useCallback(async () => {
    const p = new URLSearchParams({ usage, offset: String((page - 1) * pageSize), limit: String(pageSize) });
    if (q.trim()) p.set('q', q.trim());
    if (websiteId) p.set('websiteId', websiteId);
    if (language !== 'all') p.set('language', language);
    if (kind !== 'all') p.set('kind', kind);
    if (status !== 'all') p.set('status', status);
    try {
      const res = await api<Listing>(`/api/keywords?${p}`);
      setData(res);
      setError(null);
      if (res.fetched && firstLoad.current) toast('success', `${plural(res.fetched, 'keyword')} from your earlier articles, campaigns and workflows ${res.fetched === 1 ? 'was' : 'were'} added to the library.`);
      firstLoad.current = false;
    } catch (e) {
      setError((e as Error).message);
    }
  }, [q, websiteId, usage, language, kind, status, page, pageSize, toast]);

  useEffect(() => {
    const t = setTimeout(() => void load(), q ? 250 : 0);
    return () => clearTimeout(t);
  }, [load, q]);

  async function add(): Promise<{ added: number; updated: number; skipped: unknown[] } | null> {
    setAdding(true);
    try {
      const res = await api<{ added: number; updated: number; skipped: { line: number; keyword: string; reason: string }[]; notes: string[] }>('/api/keywords', { body: { text, ...(addLanguage ? { language: addLanguage } : {}), ...(addKind ? { kind: addKind } : {}) } });
      setSkipped(res.skipped);
      toast(res.added || res.updated ? 'success' : 'error', `${plural(res.added, 'keyword')} added${res.updated ? `, ${res.updated} updated` : ''}${res.skipped.length ? `, ${res.skipped.length} skipped` : ''}.${res.notes.length ? ` ${res.notes.join(' ')}` : ''}`);
      if (res.added || res.updated) setText('');
      setPage(1);
      await load();
      return res;
    } catch (e) {
      toast('error', (e as Error).message);
      return null;
    } finally {
      setAdding(false);
    }
  }

  async function setInfo(change: InfoChange, ids: string[] = [...selected]) {
    try {
      const res = await api<{ changed: number; keptGerman: number }>('/api/keywords/info', { body: { ids, ...change } });
      const label = change.language ? (change.language === 'de' ? 'German' : 'English') : change.kind === 'GENERAL' ? 'Tigram' : 'Celebrity';
      // Owner request 2026-12-30: a keyword used on a German website stays German.
      const kept = res.keptGerman ? `${plural(res.keptGerman, 'keyword')} stayed German: used on a German website.` : '';
      if (res.keptGerman && !res.changed) toast('info', kept);
      else toast('success', [`${plural(res.changed, 'keyword')} set as ${label}.`, kept].filter(Boolean).join(' '));
      // The ticked keywords were set together: untick them. One keyword set from the panel leaves the ticks alone.
      setSelected((s) => (ids.length === s.size && ids.every((id) => s.has(id)) ? new Set() : s));
      await load();
    } catch (e) {
      toast('error', (e as Error).message);
    }
  }

  async function remove() {
    const ids = toRemove ?? [];
    try {
      const res = await api<{ deleted: number }>('/api/keywords/delete', { body: { ids } });
      toast('success', `${plural(res.deleted, 'keyword')} removed from the library. Articles and campaigns are not changed.`);
      setSelected((s) => new Set([...s].filter((id) => !ids.includes(id))));
      await load();
    } catch (e) {
      toast('error', (e as Error).message);
    } finally {
      setToRemove(null);
    }
  }

  const filtered = Boolean(q.trim() || websiteId || language !== 'all' || kind !== 'all' || status !== 'all');
  const extraFilters = (language !== 'all' ? 1 : 0) + (status !== 'all' ? 1 : 0) + (websiteId ? 1 : 0);
  function clearFilters() {
    setQ('');
    setWebsiteId('');
    setUsage('all');
    setLanguage('all');
    setKind('all');
    setStatus('all');
    setPage(1);
  }
  const addForm = (sfx: string, after?: (r: { added: number; updated: number; skipped: unknown[] }) => void) => (
    <div data-form={`add${sfx}`}>
      <Textarea aria-label="Keywords to add" rows={8} className="font-mono text-xs" value={text} onChange={(e) => setText(e.target.value)} placeholder={EXAMPLE} />
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={() => fileRef.current?.click()}>
          <Upload className="h-4 w-4" /> Load a CSV/TXT file
        </Button>
        <select aria-label="Language of the pasted keywords" value={addLanguage} onChange={(e) => setAddLanguage(e.target.value as '' | KeywordLanguage)} className="surface rounded-lg border px-2 py-1.5 text-sm">
          <option value="">Language: ChatGPT checks</option>
          <option value="en">English</option>
          <option value="de">German</option>
        </select>
        <select aria-label="Type of the pasted keywords" value={addKind} onChange={(e) => setAddKind(e.target.value as '' | KeywordKind)} className="surface rounded-lg border px-2 py-1.5 text-sm">
          <option value="">Type: ChatGPT checks</option>
          <option value="PERSON">Celebrity</option>
          <option value="GENERAL">Tigram</option>
        </select>
        <Button size="sm" variant="primary" onClick={() => void add().then((r) => r && after?.(r))} loading={adding} disabled={!text.trim()}>
          <Plus className="h-4 w-4" /> Add to the library
        </Button>
        <span className="text-muted text-xs">{text.trim() ? plural(text.split('\n').filter((l) => l.trim()).length, 'line') : ''}</span>
      </div>
      {skipped.length ? (
        <div className="mt-3">
          <Alert tone="warning" title={`${plural(skipped.length, 'line')} not added`}>
            <ul className="list-disc pl-5 text-xs">
              {skipped.slice(0, 10).map((s) => (
                <li key={s.line}>
                  Line {s.line}
                  {s.keyword ? ` (“${s.keyword}”)` : ''}: {s.reason}
                </li>
              ))}
            </ul>
          </Alert>
        </div>
      ) : null}
    </div>
  );
  const suggestForm = (sfx: string) => (
    <div className="space-y-3">
      <Field label="Website" htmlFor={`kw-site${sfx}`}>
        <Select id={`kw-site${sfx}`} value={suggestSite} onChange={(e) => setSuggestSite(e.target.value)}>
          {!sites.length ? <option value="">Add a website first</option> : null}
          {sites.map((s) => (
            <option key={s.id} value={s.id} disabled={!s.active}>
              {s.name}
              {s.active ? '' : ' (inactive)'}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Type" htmlFor={`kw-kind${sfx}`}>
        <Select id={`kw-kind${sfx}`} value={suggestKind} onChange={(e) => setSuggestKind(e.target.value as KeywordKind | 'ANY')}>
          <option value="PERSON">Celebrity keywords</option>
          <option value="GENERAL">Tigram keywords</option>
          <option value="ANY">Both (how many of each)</option>
        </Select>
      </Field>
      <SuggestKeywordsButton
        websiteId={suggestSite}
        kind={suggestKind}
        onUse={(entries) => {
          sessionStorage.setItem(CAMPAIGN_PREFILL_KEY, JSON.stringify({ websiteId: suggestSite, text: `${SHEET_HEADER}\n${toSheetRows(entries).join('\n')}` }));
          router.push('/campaigns/new');
        }}
      />
      <p className="text-muted text-xs">The same button is in Bulk Campaigns, Single Article and Workflow → Add keywords.</p>
    </div>
  );

  const rows = data?.rows ?? [];
  const allSelected = rows.length > 0 && rows.every((r) => selected.has(r.id));
  const siteName = (id: string) => sites.find((s) => s.id === id)?.name ?? '';

  return (
    <>
      <PageHeader
        title="Keywords"
        description="Your keyword library: every keyword you used before (fetched from your articles, campaigns and workflows) and the ones you add. When you write for a website, “Suggest from Keywords” picks random ones that are not used on that website yet."
        line={keywordsLine(data, filtered)}
        newOnlyActions
        actions={
          <span className="new-only">
            <BoardTabs
              tabs={[
                { id: 'all', label: 'All' },
                { id: 'PERSON', label: 'Celebrity' },
                { id: 'GENERAL', label: 'Tigram' },
              ]}
              active={kind}
              onChange={(k) => {
                setKind(k as 'all' | KeywordKind);
                setPage(1);
              }}
              noun="keyword"
            />
            <BoardSearch
              value={q}
              onChange={(v) => {
                setQ(v);
                setPage(1);
              }}
              label="Search keywords"
              placeholder="Search keywords"
            />
            <Menu
              align="end"
              variant="ghost"
              tip="Filter"
              label={<span className="sr-only">Filter</span>}
              icon={<ListFilter className="h-4 w-4" aria-hidden />}
              badge={extraFilters ? <span className="grid h-4 min-w-4 place-items-center rounded-full bg-[var(--accent)] px-1 text-[10px] font-semibold text-white">{extraFilters}</span> : undefined}
            >
              {(close) => (
                <div className="w-64 space-y-2 p-1">
                  <MenuLabel>Language</MenuLabel>
                  <select aria-label="Language" value={language} onChange={(e) => { setLanguage(e.target.value as 'all' | KeywordLanguage); setPage(1); }} className="field surface w-full rounded-lg border px-2 py-1.5 text-sm">
                    <option value="all">All languages</option>
                    <option value="en">English</option>
                    <option value="de">German</option>
                  </select>
                  <MenuLabel>Check</MenuLabel>
                  <select aria-label="Check" value={status} onChange={(e) => { setStatus(e.target.value as typeof status); setPage(1); }} className="field surface w-full rounded-lg border px-2 py-1.5 text-sm">
                    <option value="all">Any check state</option>
                    <option value="sure">Confirmed</option>
                    <option value="checking">ChatGPT is checking</option>
                    <option value="unsure">Unsure: set them</option>
                  </select>
                  <MenuLabel>Website</MenuLabel>
                  <select aria-label="Website" value={websiteId} onChange={(e) => { setWebsiteId(e.target.value); setUsage(e.target.value ? 'unused' : 'all'); setPage(1); }} className="field surface w-full rounded-lg border px-2 py-1.5 text-sm">
                    <option value="">All websites</option>
                    {sites.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name}
                      </option>
                    ))}
                  </select>
                  {websiteId ? (
                    <select aria-label="Use on this website" value={usage} onChange={(e) => { setUsage(e.target.value as Usage); setPage(1); }} className="field surface w-full rounded-lg border px-2 py-1.5 text-sm">
                      <option value="unused">Not used there{data?.counts.unused != null ? ` (${data.counts.unused})` : ''}</option>
                      <option value="used">Used there{data?.counts.used != null ? ` (${data.counts.used})` : ''}</option>
                      <option value="all">All{data ? ` (${data.counts.all})` : ''}</option>
                    </select>
                  ) : null}
                  {extraFilters ? (
                    <button
                      type="button"
                      className="text-[13px] font-medium text-[var(--accent)] hover:underline"
                      onClick={() => {
                        setLanguage('all');
                        setStatus('all');
                        setWebsiteId('');
                        setUsage('all');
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
            <Button size="sm" onClick={() => setSuggestOpen(true)}>
              <Sparkles className="h-3.5 w-3.5" /> Suggest
            </Button>
            <Button size="sm" variant="primary" onClick={() => setAddOpen(true)}>
              <Plus className="h-3.5 w-3.5" /> Add keywords
            </Button>
          </span>
        }
      />
      <input
        ref={fileRef}
        type="file"
        accept=".csv,.tsv,.txt,text/csv,text/plain"
        className="hidden"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (f) setText(await f.text());
          e.target.value = '';
        }}
      />
      <div className="legacy-only">
        <div className="space-y-6">
          <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
            <Card title="Add keywords" description="Paste your sheet with its header (Primary Keyword, Secondary Keywords, Title, Related Details), or load a CSV/TXT file. One keyword per line works too. Choose the language and type of what you paste and they are used at once; otherwise ChatGPT checks each keyword first, and it is suggested only after that. A keyword already in the library gets the new title and details, and its secondary keywords are merged.">
              {addForm('')}
            </Card>

            <Card title="Suggest for a website" description="Random keywords in the website's language that are not used there yet: not an article there, not in its workflow, not waiting in a campaign, not a published post. They open in a new Bulk Campaign.">
              {suggestForm('')}
            </Card>
          </div>

          <div className="surface rounded-xl border">
            <div className="border-app flex flex-wrap items-end gap-3 border-b px-4 py-3">
              <label className="relative min-w-[220px] flex-1">
                <span className="sr-only">Search keywords</span>
                <Search className="text-muted absolute top-2.5 left-2.5 h-4 w-4" aria-hidden />
                <input
                  value={q}
                  onChange={(e) => {
                    setQ(e.target.value);
                    setPage(1);
                  }}
                  placeholder="Search keyword, title, related details…"
                  className="surface w-full rounded-lg border py-2 pr-3 pl-8 text-sm"
                />
              </label>
              <select aria-label="Filter by language" value={language} onChange={(e) => { setLanguage(e.target.value as 'all' | KeywordLanguage); setPage(1); }} className="surface rounded-lg border px-2 py-2 text-sm">
                <option value="all">All languages</option>
                <option value="en">English</option>
                <option value="de">German</option>
              </select>
              <select aria-label="Filter by type" value={kind} onChange={(e) => { setKind(e.target.value as 'all' | KeywordKind); setPage(1); }} className="surface rounded-lg border px-2 py-2 text-sm">
                <option value="all">Celebrity and Tigram</option>
                <option value="PERSON">Celebrity</option>
                <option value="GENERAL">Tigram</option>
              </select>
              <select aria-label="Filter by check" value={status} onChange={(e) => { setStatus(e.target.value as typeof status); setPage(1); }} className="surface rounded-lg border px-2 py-2 text-sm">
                <option value="all">Any check state</option>
                <option value="sure">Confirmed</option>
                <option value="checking">ChatGPT is checking</option>
                <option value="unsure">Unsure: set them</option>
              </select>
              <select
                aria-label="Filter by website"
                value={websiteId}
                onChange={(e) => {
                  setWebsiteId(e.target.value);
                  setUsage(e.target.value ? 'unused' : 'all');
                  setPage(1);
                }}
                className="surface rounded-lg border px-2 py-2 text-sm"
              >
                <option value="">All websites</option>
                {sites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
              {websiteId ? (
                <div className="flex gap-1.5" role="tablist" aria-label="Use on this website">
                  {(
                    [
                      ['unused', `Not used on ${siteName(websiteId)}`, data?.counts.unused],
                      ['used', 'Used there', data?.counts.used],
                      ['all', 'All', data?.counts.all],
                    ] as const
                  ).map(([id, label, n]) => (
                    <button
                      key={id}
                      role="tab"
                      aria-selected={usage === id}
                      onClick={() => {
                        setUsage(id);
                        setPage(1);
                      }}
                      className={cx('rounded-full px-3 py-1 text-xs font-medium transition', usage === id ? 'bg-[var(--primary)] text-[var(--primary-fg)]' : 'surface-2 text-muted hover:text-[var(--text)]')}
                    >
                      {label}
                      {n !== null && n !== undefined ? <span className="ml-1 tabular-nums opacity-75">{n}</span> : null}
                    </button>
                  ))}
                </div>
              ) : (
                <span className="text-muted text-xs">{data ? plural(data.counts.all, 'keyword') : ''}</span>
              )}
            </div>
            {data && (data.checking || data.unsure) ? (
              <div className="border-app flex flex-wrap items-center gap-3 border-b px-4 py-2 text-xs">
                {data.checking ? <span>{plural(data.checking, 'keyword')}: ChatGPT is checking the language and type (in batches of 100, between articles).</span> : null}
                {data.unsure ? (
                  <button className="link" onClick={() => { setStatus('unsure'); setPage(1); }}>
                    {plural(data.unsure, 'keyword')} ChatGPT could not tell: set them
                  </button>
                ) : null}
                <span className="text-muted">Only confirmed keywords are suggested.</span>
              </div>
            ) : null}
            {selected.size ? (
              <div className="border-app surface-2 flex flex-wrap items-center gap-2 border-b px-4 py-2 text-sm">
                <strong>{selected.size} selected</strong>
                <span className="text-muted text-xs">Set as:</span>
                {(
                  [
                    ['English', { language: 'en' }],
                    ['German', { language: 'de' }],
                    ['Celebrity', { kind: 'PERSON' }],
                    ['Tigram', { kind: 'GENERAL' }],
                  ] as const
                ).map(([label, change]) => (
                  <Button key={label} size="sm" onClick={() => void setInfo(change)}>
                    {label}
                  </Button>
                ))}
                <Button size="sm" variant="danger" onClick={() => setToRemove([...selected])}>
                  <Trash2 className="h-3.5 w-3.5" /> Remove from library
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
                  Clear
                </Button>
              </div>
            ) : null}
            {error ? (
              <div className="px-4 py-3 text-sm text-rose-700" role="alert">
                Could not load the keywords: {error}
              </div>
            ) : !data ? (
              <div className="space-y-2 p-4" aria-busy="true">
                {Array.from({ length: 4 }).map((_, i) => (
                  <div key={i} className="surface-2 h-9 animate-pulse rounded" />
                ))}
              </div>
            ) : rows.length === 0 ? (
              <EmptyState title={data.counts.all ? 'Nothing matches' : 'No keywords yet'} description={data.counts.all ? 'Try another search or filter.' : 'Paste your keyword sheet above. Keywords of articles you write are added by themselves.'} />
            ) : (
              <div className="overflow-x-auto">
                <table className="table-app">
                  <thead>
                    <tr>
                      <th className="w-8">
                        <input type="checkbox" aria-label="Select all" checked={allSelected} onChange={() => setSelected(allSelected ? new Set() : new Set(rows.map((r) => r.id)))} />
                      </th>
                      <th className="min-w-[280px]">Keyword</th>
                      <th>Secondary keywords</th>
                      <th>Used on</th>
                      <th>Added</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.id} className={selected.has(r.id) ? 'bg-[var(--surface-2)]' : undefined}>
                        <td>
                          <input
                            type="checkbox"
                            aria-label={`Select ${r.keyword}`}
                            checked={selected.has(r.id)}
                            onChange={() =>
                              setSelected((s) => {
                                const n = new Set(s);
                                if (n.has(r.id)) n.delete(r.id);
                                else n.add(r.id);
                                return n;
                              })
                            }
                          />
                        </td>
                        <td>
                          <div className="font-medium">{r.keyword}</div>
                          {r.title ? <div className="text-muted text-xs">{r.title}</div> : null}
                          <div className="mt-1 flex flex-wrap gap-1">
                            <Chip title={r.germanSite ? GERMAN_SITE_TIP : undefined}>{r.language === 'de' ? 'German' : 'English'}</Chip>
                            <Chip tone={r.kind === 'GENERAL' ? 'warning' : 'brand'}>{r.kind === 'GENERAL' ? 'Tigram' : 'Celebrity'}</Chip>
                            {r.checking ? <Chip title="Its language and type are guessed; ChatGPT confirms them before it is suggested.">checking…</Chip> : r.unsure ? <Chip tone="danger" title="ChatGPT could not tell; select it and set the language and type.">unsure: set it</Chip> : !r.sure ? <Chip title="Guessed; ChatGPT checks it soon.">not checked yet</Chip> : null}
                          </div>
                          {r.relatedDetails ? (
                            <div className="mt-1">
                              <Chip tone="brand">{r.relatedDetails}</Chip>
                            </div>
                          ) : null}
                        </td>
                        <td className="text-xs">
                          {r.secondaryKeywords.length ? (
                            <details>
                              <summary className="cursor-pointer">{plural(r.secondaryKeywords.length, 'keyword')}</summary>
                              <p className="text-muted mt-1 max-w-md">{r.secondaryKeywords.join(', ')}</p>
                            </details>
                          ) : (
                            <span className="text-muted">—</span>
                          )}
                        </td>
                        <td>
                          <div className="flex max-w-xs flex-wrap gap-1">
                            {r.usedOn.length ? (
                              r.usedOn.map((u) => (
                                <Chip key={u.websiteId} tone={u.websiteId === websiteId ? 'warning' : 'neutral'}>
                                  {u.websiteName}
                                </Chip>
                              ))
                            ) : (
                              <span className="text-muted text-xs">not used yet</span>
                            )}
                          </div>
                        </td>
                        <td className="text-muted text-xs whitespace-nowrap">
                          {formatDateTime(r.createdAt)}
                          <div>{r.source === 'HISTORY' ? 'from your articles' : 'added by you'}</div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <Pagination total={data.total} page={page} pageSize={pageSize} onPage={setPage} onPageSize={(n) => { setPageSize(n); setPage(1); }} label="keywords" />
              </div>
            )}
          </div>

        </div>
      </div>

      <div className="new-only">
        <KeywordBoard
          data={data}
          error={error}
          sites={sites}
          websiteId={websiteId}
          usage={usage}
          status={status}
          filtered={filtered}
          onUsage={(u) => {
            setUsage(u);
            setPage(1);
          }}
          onStatus={(st) => {
            setStatus(st);
            setPage(1);
          }}
          onClear={clearFilters}
          selected={selected}
          setSelected={setSelected}
          onSetInfo={setInfo}
          onRemove={setToRemove}
          onAdd={() => setAddOpen(true)}
          onSuggest={() => setSuggestOpen(true)}
          page={page}
          pageSize={pageSize}
          onPage={setPage}
          onPageSize={(n) => {
            setPageSize(n);
            setPage(1);
          }}
        />
      </div>
      <Modal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="Add keywords"
        description="Paste your sheet with its header (Primary Keyword, Secondary Keywords, Title, Related Details), or load a CSV/TXT file. One keyword per line works too. Choose the language and type of what you paste and they are used at once; otherwise ChatGPT checks each keyword first. A keyword already in the library gets the new title and details, and its secondary keywords are merged."
        width={720}
      >
        {addForm('-new', (r) => {
          if (!r.skipped.length && (r.added || r.updated)) setAddOpen(false);
        })}
      </Modal>
      <Modal open={suggestOpen} onClose={() => setSuggestOpen(false)} title="Suggest for a website" description="Random keywords in the website's language that are not used there yet: not an article there, not in its workflow, not waiting in a campaign, not a published post. They open in a new Bulk Campaign." width={460}>
        {suggestForm('-new')}
      </Modal>
      <ConfirmDialog open={toRemove !== null} title={`Remove ${toRemove?.length === 1 ? `“${data?.rows.find((r) => r.id === toRemove[0])?.keyword ?? 'this keyword'}”` : plural(toRemove?.length ?? 0, 'keyword')} from the library?`} confirmLabel="Remove" tone="danger" onCancel={() => setToRemove(null)} onConfirm={() => void remove()}>
        Only the library changes: articles, campaigns and workflows keep their keywords. Removed keywords are not suggested and not fetched again from your articles; paste a keyword again to bring it back.
      </ConfirmDialog>
    </>
  );
}
