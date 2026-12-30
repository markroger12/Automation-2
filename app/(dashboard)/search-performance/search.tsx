'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Crosshair, Download, Eye, KeyRound, MousePointerClick, Percent, RefreshCw, Trash2, Upload } from 'lucide-react';
import { api, upload } from '@/lib/client/api';
import { Button, useToast } from '@/components/client';
import { Select } from '@/components/form';
import { DatePicker } from '@/components/date-picker';
import { Alert, Card, Chip, EmptyState, PageHeader, formatDateTime } from '@/components/ui';
import { SummaryCard } from '@/components/summary-card';

interface Stats {
  days: number;
  start: string;
  end: string;
  covered: number;
  clicks: number;
  impressions: number;
  ctr: number | null;
  position: number | null;
}
interface Trend {
  days: number;
  current: Stats;
  previous: Stats | null;
  clicksChangePct: number | null;
  impressionsChangePct: number | null;
}
interface PageRow {
  key: string;
  clicks: number;
  impressions: number;
  ctr: number | null;
  position: number | null;
  prevClicks: number | null;
  taskId?: string | null;
  title?: string | null;
}
interface Snapshot {
  id: string;
  fileName: string;
  startDate: string;
  endDate: string;
  compare: boolean;
  pageRows: number;
  queryRows: number;
  dateRows: number;
  importedAt: string;
  notes: string[];
}
interface Data {
  state: 'NOT_CONNECTED' | 'NO_DATA' | 'DATA';
  site: { id: string; name: string };
  property: string | null;
  snapshots: Snapshot[];
  timezoneNote?: string;
  trend?: { latest: string | null; trends: Trend[] };
  pagesReport?: { start: string; end: string; compare: boolean; capped: boolean; live?: boolean } | null;
  queriesReport?: { start: string; end: string } | null;
  pages?: PageRow[];
  queries?: PageRow[];
  declining?: { url: string; clicks: number; prevClicks: number; changePct: number; basis: string; taskId: string | null; title: string | null }[];
  zero?: { taskId: string; title: string; url: string; detail: string }[];
  indexing?: { published: number; requested: number; confirmedByOwner: number; indexedByGoogle?: number; seenInSearch: number };
  hourly?: { key: string; clicks: number; impressions: number; position: number | null }[];
  liveSync?: { at: string; ok: boolean; error?: string | null; firstIncompleteDate?: string | null } | null;
}

interface Connection {
  connected: boolean;
  email?: string;
  project?: string | null;
  properties?: { siteUrl: string; permissionLevel: string }[];
  /** With a website: the property in use (detected from the list when the configured one is not shared). */
  property?: string | null;
  detectedFrom?: string | null;
}

/** Live Search Console data through the owner's service account (Google's official API; read-only data). */
function LiveConnection({ websiteId, property, liveSync, onSynced }: { websiteId: string; property: string; liveSync: Data['liveSync']; onSynced: () => Promise<void> }) {
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [conn, setConn] = useState<Connection | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const loadConn = useCallback(async () => setConn(await api<Connection>('/api/search-console')), []);
  useEffect(() => {
    void loadConn().catch(() => setConn({ connected: false }));
  }, [loadConn]);
  const run = async (what: string, fn: () => Promise<void>) => {
    setBusy(what);
    try {
      await fn();
    } catch (e) {
      toast('error', (e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const uploadKey = () =>
    run('key', async () => {
      const file = fileRef.current?.files?.[0];
      if (!file) throw new Error('Choose the service-account JSON key file first.');
      const form = new FormData();
      form.append('file', file);
      await upload('/api/search-console/key', form);
      if (fileRef.current) fileRef.current.value = '';
      await loadConn();
      toast('success', 'Key saved. Use “Test connection”, then “Sync now”.');
    });
  const test = () =>
    run('test', async () => {
      const r = await api<Connection>(`/api/search-console?test=1&websiteId=${encodeURIComponent(websiteId)}`);
      setConn(r);
      const used = r.property ?? property;
      const match = r.properties?.find((p) => p.siteUrl === used);
      const seen = r.properties?.length ? ` It can use: ${r.properties.map((p) => p.siteUrl).join(', ')}.` : '';
      toast(
        match ? 'success' : 'error',
        match
          ? `Connected: ${used} (${match.permissionLevel.replace('SITE_', '').toLowerCase().replace('_', ' ')})${r.detectedFrom !== undefined && r.detectedFrom !== null && r.detectedFrom !== used ? ` — detected instead of ${r.detectedFrom}` : ''}.`
          : `${r.email} cannot see ${used}.${seen} Add it in Search Console → Settings → Users and permissions (Full).`,
      );
      if (used !== property) await onSynced();
    });
  const sync = () =>
    run('sync', async () => {
      const r = await api<{ days: number; pages: number; queries: number; hours: number }>(`/api/search-performance/${websiteId}/sync`, { method: 'POST' });
      toast('success', `Synced from Search Console: ${r.days} days, ${r.pages} pages, ${r.queries} queries, ${r.hours} hours.`);
      await onSynced();
    });
  const remove = () =>
    run('remove', async () => {
      if (!window.confirm('Remove the Search Console key from this PC? Live sync and index checks stop; imported data stays.')) return;
      await api('/api/search-console/key', { method: 'DELETE' });
      await loadConn();
    });
  if (!conn) return null;
  const match = conn.properties?.find((p) => p.siteUrl === property);
  return (
    <Card
      title="Live data (Search Console API)"
      description={
        conn.connected
          ? 'Synced every 2 hours (and on “Sync now”). Fresh days and the last hours are what Google shows now; Google may still change them.'
          : 'Connect once with your Google Cloud service account: Google Cloud → IAM → Service accounts → Keys → Add key → JSON. In Search Console → Settings → Users and permissions, add the service account’s email with “Full” permission.'
      }
    >
      {conn.connected ? (
        <div className="space-y-3 text-sm">
          <p>
            Service account <strong className="break-all">{conn.email}</strong>
            {conn.project ? <span className="text-muted"> · project {conn.project}</span> : null}
            {match ? <Chip tone="success">{match.permissionLevel.replace('SITE_', '').toLowerCase().replace('_', ' ')} access to {property}</Chip> : null}
          </p>
          {liveSync ? (
            <p className={liveSync.ok ? 'text-muted' : 'text-rose-700 dark:text-rose-300'}>
              Last sync {formatDateTime(liveSync.at)}: {liveSync.ok ? `OK${liveSync.firstIncompleteDate ? ` · days from ${liveSync.firstIncompleteDate} are not final yet` : ''}` : liveSync.error}
            </p>
          ) : (
            <p className="text-muted">Not synced yet.</p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="primary" loading={busy === 'sync'} onClick={() => void sync()}>
              <RefreshCw className="h-3.5 w-3.5" /> Sync now
            </Button>
            <Button size="sm" loading={busy === 'test'} onClick={() => void test()}>
              Test connection
            </Button>
            <Button size="sm" variant="ghost" loading={busy === 'remove'} onClick={() => void remove()}>
              <Trash2 className="h-3.5 w-3.5" /> Remove key
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-end gap-3 text-sm">
          <label className="flex flex-col gap-1">
            <span className="text-muted text-xs">Service-account key (.json)</span>
            <input ref={fileRef} type="file" accept=".json,application/json" aria-label="Service-account JSON key" className="text-sm" />
          </label>
          <Button variant="primary" loading={busy === 'key'} onClick={() => void uploadKey()}>
            <KeyRound className="h-4 w-4" /> Connect
          </Button>
          <p className="text-muted w-full text-xs">The key stays on this PC (data/credentials) and is never shown, logged or put in a report.</p>
        </div>
      )}
    </Card>
  );
}

const n = (v: number | null | undefined, digits = 0) => (v == null ? '—' : v.toLocaleString('en-US', { maximumFractionDigits: digits }));
const change = (v: number | null) => (v == null ? null : <span className={v < 0 ? 'text-rose-700 dark:text-rose-300' : 'text-emerald-700 dark:text-emerald-300'}>{`${v > 0 ? '+' : ''}${v} %`}</span>);
const shortUrl = (u: string) => u.replace(/^https?:\/\/(www\.)?/, '');

function TrendCard({ t }: { t: Trend }) {
  const complete = t.current.covered === t.days;
  return (
    <Card title={`Last ${t.days} days`} description={`${t.current.start} – ${t.current.end} · ${t.current.covered}/${t.days} days with data`}>
      <dl className="grid grid-cols-2 gap-3 text-sm">
        <div>
          <dt className="text-muted text-xs">Clicks</dt>
          <dd className="text-lg font-semibold tabular-nums">{n(t.current.clicks)}</dd>
          <dd className="text-xs">{change(t.clicksChangePct) ?? <span className="text-muted">no complete earlier period</span>}</dd>
        </div>
        <div>
          <dt className="text-muted text-xs">Impressions</dt>
          <dd className="text-lg font-semibold tabular-nums">{n(t.current.impressions)}</dd>
          <dd className="text-xs">{change(t.impressionsChangePct) ?? <span className="text-muted">no complete earlier period</span>}</dd>
        </div>
        <div>
          <dt className="text-muted text-xs">CTR</dt>
          <dd className="tabular-nums">{t.current.ctr == null ? '—' : `${t.current.ctr} %`}</dd>
        </div>
        <div>
          <dt className="text-muted text-xs">Average position</dt>
          <dd className="tabular-nums">{n(t.current.position, 1)}</dd>
        </div>
      </dl>
      {!complete ? <p className="text-muted mt-2 text-xs">Only {t.current.covered} of {t.days} days are in the imported reports; totals cover those days.</p> : null}
    </Card>
  );
}

function ImportForm({ websiteId, onDone }: { websiteId: string; onDone: () => Promise<void> }) {
  const toast = useToast();
  const ref = useRef<HTMLInputElement>(null);
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function send() {
    const files = ref.current?.files;
    if (!files?.length) {
      setError('Choose the export first.');
      return;
    }
    const form = new FormData();
    for (const f of Array.from(files)) form.append('files', f);
    if (start) form.append('start', start);
    if (end) form.append('end', end);
    setBusy(true);
    setError(null);
    try {
      const res = await upload<{ snapshot: { startDate: string; endDate: string; pageRows: number; queryRows: number; dateRows: number }; warnings: string[] }>(`/api/search-performance/${websiteId}/import`, form);
      toast('success', `Imported ${res.snapshot.startDate} – ${res.snapshot.endDate}: ${res.snapshot.pageRows} pages, ${res.snapshot.queryRows} queries, ${res.snapshot.dateRows} days.`);
      if (ref.current) ref.current.value = '';
      await onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card title="Import a Search Console report" description="In Search Console: Performance → Search results → choose the date range (optionally Compare) → Export → Download CSV. Upload the zip, or its CSV files. Only the Web search type is accepted.">
      <div className="flex flex-wrap items-end gap-3 text-sm">
        <label className="flex flex-col gap-1">
          <span className="text-muted text-xs">Export (.zip or .csv)</span>
          <input ref={ref} type="file" multiple accept=".zip,.csv,text/csv,application/zip" aria-label="Search Console export files" className="text-sm" />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-muted text-xs">First day (only without Dates.csv)</span>
          <DatePicker ariaLabel="First day of the report" value={start} max={end || undefined} onChange={setStart} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-muted text-xs">Last day</span>
          <DatePicker ariaLabel="Last day of the report" value={end} min={start || undefined} onChange={setEnd} />
        </label>
        <Button variant="primary" loading={busy} onClick={() => void send()}>
          <Upload className="h-4 w-4" /> Import
        </Button>
      </div>
      {error ? (
        <div className="mt-3">
          <Alert tone="danger">{error}</Alert>
        </div>
      ) : null}
    </Card>
  );
}

/** The page's live line under its title (New UI, owner request 2026-12-30: “har page ka ui set krde”). */
export function searchLine(data: Pick<Data, 'state' | 'site' | 'property' | 'pagesReport' | 'trend'> | null): string {
  if (!data) return 'Loading…';
  if (data.state === 'NOT_CONNECTED') return `${data.site.name} · no Search Console property yet`;
  if (data.state === 'NO_DATA') return `${data.site.name} · ${data.property} · nothing synced or imported yet`;
  const latest = data.trend?.latest ? ` · data up to ${data.trend.latest}` : '';
  return `${data.site.name} · ${data.property} · ${data.pagesReport?.live ? 'live from Search Console' : 'from imported reports'}${latest}`;
}

/** The trend the cards show: the last 28 days when there is one, else the shortest. */
export function cardTrend(trends: Trend[] | undefined): Trend | null {
  if (!trends?.length) return null;
  return trends.find((t) => t.days === 28) ?? trends[0];
}

export function SearchPerformance({ websites, initialSite, description }: { websites: { id: string; name: string }[]; initialSite: string | null; description: string }) {
  const toast = useToast();
  const [siteId, setSiteId] = useState(initialSite ?? websites[0]?.id ?? '');
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    if (!siteId) return;
    setError(null);
    try {
      setData(await api<Data>(`/api/search-performance?websiteId=${encodeURIComponent(siteId)}`));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [siteId]);
  useEffect(() => {
    setData(null);
    void load();
  }, [load]);

  const header = (actions?: ReactNode) => <PageHeader title="Search Performance" description={description} line={websites.length ? searchLine(data) : 'No websites yet'} newOnlyActions actions={actions} />;
  if (!websites.length)
    return (
      <>
        {header()}
        <EmptyState title="No websites yet" description="Add a website first." />
      </>
    );
  const exportUrl = (view: string) => `/api/search-performance/${siteId}/export?view=${view}`;
  const siteChoice = (
    <Select aria-label="Website" value={siteId} onChange={(e) => setSiteId(e.target.value)} className="w-64">
      {websites.map((w) => (
        <option key={w.id} value={w.id}>
          {w.name}
        </option>
      ))}
    </Select>
  );
  const t = data?.state === 'DATA' ? cardTrend(data.trend?.trends) : null;

  return (
    <>
    {header(<span className="w-56">{siteChoice}</span>)}
    <div className="space-y-6">
      {/* Inside space-y: a display:contents wrapper loses the gap, so the row keeps its own. */}
      <div className="legacy-only">
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-sm">
          <span className="text-muted">Website</span>
          {siteChoice}
        </label>
        {data?.property ? <Chip tone="info">{data.property}</Chip> : null}
      </div>
      </div>
      {/* New UI: the last 28 days (or the shortest trend) as cards; the trend cards below keep every period. */}
      {t ? (
        <div className="new-only">
          <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <SummaryCard icon={<MousePointerClick className="h-4 w-4 text-[#0a7aff]" aria-hidden />} label="Clicks" value={t.current.clicks} hint={t.clicksChangePct == null ? `Last ${t.days} days` : `${t.clicksChangePct > 0 ? '+' : ''}${t.clicksChangePct} % vs the ${t.days} days before`} tip={`${t.current.start} – ${t.current.end}`} />
            <SummaryCard icon={<Eye className="h-4 w-4 text-[#bf5af2]" aria-hidden />} label="Impressions" value={t.current.impressions} hint={t.impressionsChangePct == null ? `Last ${t.days} days` : `${t.impressionsChangePct > 0 ? '+' : ''}${t.impressionsChangePct} % vs the ${t.days} days before`} tip={`${t.current.start} – ${t.current.end}`} />
            <SummaryCard icon={<Percent className="h-4 w-4 text-[#30c552]" aria-hidden />} label="CTR" value={undefined} display={t.current.ctr == null ? <span className="text-muted">—</span> : `${t.current.ctr} %`} hint={`Last ${t.days} days`} />
            <SummaryCard icon={<Crosshair className="h-4 w-4 text-[#ff9f0a]" aria-hidden />} label="Average position" value={undefined} display={t.current.position == null ? <span className="text-muted">—</span> : t.current.position.toLocaleString('en-US', { maximumFractionDigits: 1 })} hint={t.current.covered === t.days ? `Last ${t.days} days` : `${t.current.covered} of ${t.days} days with data`} />
          </div>
        </div>
      ) : null}

      {error ? (
        <Alert tone="danger" title="Could not load">
          {error}{' '}
          <Button size="sm" variant="ghost" onClick={() => void load()}>
            Retry
          </Button>
        </Alert>
      ) : null}
      {!data && !error ? <p className="text-muted text-sm">Loading…</p> : null}
      {data?.property ? <LiveConnection websiteId={siteId} property={data.property} liveSync={data.liveSync ?? null} onSynced={load} /> : null}

      {data?.state === 'NOT_CONNECTED' ? (
        <Alert tone="warning" title="NOT CONNECTED">
          {data.site.name} has no Search Console property. Add it on the{' '}
          <Link className="underline" href={`/websites/${data.site.id}?tab=settings`}>
            website page
          </Link>{' '}
          (Settings → Search Console property, e.g. “sc-domain:example.com”). This page then accepts reports you export from Search Console; nothing is shown before that.
        </Alert>
      ) : null}

      {data?.state === 'NO_DATA' ? (
        <>
          <Alert tone="info" title="NO VERIFIED DATA">
            Nothing has been synced or imported for {data.property} yet. No clicks, impressions or positions are shown until live data is synced (above) or a report from Search Console is imported.
          </Alert>
          <ImportForm websiteId={siteId} onDone={load} />
        </>
      ) : null}

      {data?.state === 'DATA' ? (
        <>
          <p className="text-muted text-xs">
            {data.timezoneNote} {data.pagesReport?.live ? 'Pages and queries are live from the Search Console API (last 28 days vs the 28 before).' : 'Data comes only from the reports imported below.'}
          </p>
          {data.trend?.trends.length ? (
            <div className="grid gap-4 lg:grid-cols-3">
              {data.trend.trends.map((t) => (
                <TrendCard key={t.days} t={t} />
              ))}
            </div>
          ) : (
            <Alert tone="info">No daily totals imported yet (Dates.csv), so there are no 7/28/90-day trends. Page and query tables come from the reports below.</Alert>
          )}

          {data.hourly?.length ? (
            <Card title="Last hours (live)" description="Search Console's own hourly data, newest first. The latest hours are incomplete and may still change.">
              <div className="overflow-x-auto">
                <table className="table-app text-sm">
                  <thead>
                    <tr>
                      <th>Hour</th>
                      <th className="text-right">Clicks</th>
                      <th className="text-right">Impressions</th>
                      <th className="text-right">Position</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.hourly.slice(0, 24).map((h) => (
                      <tr key={h.key}>
                        <td className="tabular-nums">{h.key.replace('T', ' ').slice(0, 16)}</td>
                        <td className="text-right tabular-nums">{n(h.clicks)}</td>
                        <td className="text-right tabular-nums">{n(h.impressions)}</td>
                        <td className="text-right tabular-nums">{n(h.position, 1)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          ) : null}

          {data.indexing ? (
            <Card title="Indexing" description="A request is not indexing. “Seen in search” means the page had impressions in an imported report; “confirmed by you” is what you recorded after checking in Search Console.">
              <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-5">
                <div>
                  <dt className="text-muted text-xs">Published app articles</dt>
                  <dd className="text-lg font-semibold tabular-nums">{data.indexing.published}</dd>
                </div>
                <div>
                  <dt className="text-muted text-xs">Indexing requested</dt>
                  <dd className="text-lg font-semibold tabular-nums">{data.indexing.requested}</dd>
                </div>
                <div>
                  <dt className="text-muted text-xs">Indexed (found in Google search)</dt>
                  <dd className="text-lg font-semibold tabular-nums">{data.indexing.indexedByGoogle ?? 0}</dd>
                </div>
                <div>
                  <dt className="text-muted text-xs">Indexed (confirmed by you)</dt>
                  <dd className="text-lg font-semibold tabular-nums">{data.indexing.confirmedByOwner}</dd>
                </div>
                <div>
                  <dt className="text-muted text-xs">Seen in search</dt>
                  <dd className="text-lg font-semibold tabular-nums">{data.indexing.seenInSearch}</dd>
                </div>
              </dl>
            </Card>
          ) : null}

          <div className="grid gap-6 xl:grid-cols-2">
            <Card
              title={`Declining pages (${data.declining?.length ?? 0})`}
              description={`At least 10 clicks before and at most 70 % of them now.${data.pagesReport && !data.pagesReport.compare ? ' Needs a Compare export, or an earlier report of the same length.' : ''}`}
              actions={
                <a className="inline-flex items-center gap-1 text-sm link" href={exportUrl('declining')}>
                  <Download className="h-3.5 w-3.5" /> CSV
                </a>
              }
            >
              {data.declining?.length ? (
                <ul className="space-y-2 text-sm">
                  {data.declining.map((d) => (
                    <li key={d.url} className="flex flex-wrap items-baseline gap-2">
                      {d.taskId ? (
                        <Link className="underline" href={`/articles/${d.taskId}`}>
                          {d.title ?? shortUrl(d.url)}
                        </Link>
                      ) : (
                        <span className="break-all">{shortUrl(d.url)}</span>
                      )}
                      <span className="tabular-nums">
                        {d.clicks} clicks (was {d.prevClicks}) {change(d.changePct)}
                      </span>
                      <span className="text-muted text-xs">vs {d.basis}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-muted text-sm">None in the imported data.</p>
              )}
            </Card>
            <Card
              title={`Published articles without impressions (${data.zero?.length ?? 0})`}
              description={`App articles published at least 14 days before the report ended.${data.pagesReport?.capped ? ' The page report lists 1,000 pages, the export limit: articles missing from it are not counted.' : ''}`}
              actions={
                <a className="inline-flex items-center gap-1 text-sm link" href={exportUrl('zero')}>
                  <Download className="h-3.5 w-3.5" /> CSV
                </a>
              }
            >
              {data.zero?.length ? (
                <ul className="space-y-2 text-sm">
                  {data.zero.map((z) => (
                    <li key={z.taskId}>
                      <Link className="underline" href={`/articles/${z.taskId}`}>
                        {z.title}
                      </Link>{' '}
                      <span className="text-muted text-xs">{z.detail}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-muted text-sm">None in the imported data.</p>
              )}
            </Card>
          </div>

          <Card
            title={`Pages${data.pagesReport ? ` · ${data.pagesReport.start} – ${data.pagesReport.end}` : ''}`}
            padded={false}
            actions={
              <a className="inline-flex items-center gap-1 text-sm link" href={exportUrl('pages')}>
                <Download className="h-3.5 w-3.5" /> CSV
              </a>
            }
          >
            {data.pages?.length ? (
              <div className="max-h-[28rem] overflow-auto">
                <table className="table-app">
                  <thead>
                    <tr>
                      <th>Page</th>
                      <th>Clicks</th>
                      <th>Impressions</th>
                      <th>CTR</th>
                      <th>Position</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.pages.slice(0, 100).map((p) => (
                      <tr key={p.key}>
                        <td className="max-w-md break-all">
                          {p.taskId ? (
                            <Link className="underline" href={`/articles/${p.taskId}`}>
                              {p.title}
                            </Link>
                          ) : (
                            shortUrl(p.key)
                          )}
                        </td>
                        <td className="tabular-nums">{n(p.clicks)}</td>
                        <td className="tabular-nums">{n(p.impressions)}</td>
                        <td className="tabular-nums">{p.ctr == null ? '—' : `${p.ctr} %`}</td>
                        <td className="tabular-nums">{n(p.position, 1)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState title="No page report imported" description="Include Pages.csv in the import." />
            )}
          </Card>

          <Card
            title={`Queries${data.queriesReport ? ` · ${data.queriesReport.start} – ${data.queriesReport.end}` : ''}`}
            padded={false}
            actions={
              <a className="inline-flex items-center gap-1 text-sm link" href={exportUrl('queries')}>
                <Download className="h-3.5 w-3.5" /> CSV
              </a>
            }
          >
            {data.queries?.length ? (
              <div className="max-h-[28rem] overflow-auto">
                <table className="table-app">
                  <thead>
                    <tr>
                      <th>Query</th>
                      <th>Clicks</th>
                      <th>Impressions</th>
                      <th>CTR</th>
                      <th>Position</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.queries.slice(0, 100).map((q) => (
                      <tr key={q.key}>
                        <td>{q.key}</td>
                        <td className="tabular-nums">{n(q.clicks)}</td>
                        <td className="tabular-nums">{n(q.impressions)}</td>
                        <td className="tabular-nums">{q.ctr == null ? '—' : `${q.ctr} %`}</td>
                        <td className="tabular-nums">{n(q.position, 1)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState title="No query report imported" description="Include Queries.csv in the import." />
            )}
          </Card>

          <ImportForm websiteId={siteId} onDone={load} />
        </>
      ) : null}

      {data && data.snapshots.length ? (
        <Card title={`Imported reports (${data.snapshots.length})`}>
          <ul className="space-y-2 text-sm">
            {data.snapshots.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center gap-2">
                <span className="font-medium">
                  {s.startDate} – {s.endDate}
                </span>
                {s.compare ? <Chip tone="info">with comparison</Chip> : null}
                <span className="text-muted">
                  {s.pageRows} pages · {s.queryRows} queries · {s.dateRows} days · {s.fileName} · imported {formatDateTime(s.importedAt)}
                </span>
                {s.notes.length ? <span className="text-xs text-amber-700 dark:text-amber-300">{s.notes.join(' ')}</span> : null}
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Remove the report ${s.startDate} – ${s.endDate}`}
                  onClick={async () => {
                    try {
                      await api(`/api/search-performance/imports/${s.id}`, { method: 'DELETE' });
                      toast('success', 'Report removed.');
                      await load();
                    } catch (e) {
                      toast('error', (e as Error).message);
                    }
                  }}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </div>
    </>
  );
}
