'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, CircleCheck, CircleX, LoaderCircle, Plug, RotateCcw, Search } from 'lucide-react';
import { api } from '@/lib/client/api';
import type { PluginCheck } from '@/wordpress/plugins';
import type { InstallRow } from '@/lib/plugins/service';
import { Button, ConfirmDialog, useToast } from '@/components/client';
import { Field, Input, Switch } from '@/components/form';
import { Alert, Card, Chip, EmptyState, PageHeader, cx, formatDateTime, plural } from '@/components/ui';
import { SummaryCard } from '@/components/summary-card';

interface Site {
  id: string;
  name: string;
  active: boolean;
  wordpressProfile: { sessionState: string } | null;
}

const STATUS: Record<string, { label: string; tone: 'success' | 'warning' | 'danger' | 'brand' | 'neutral' }> = {
  QUEUED: { label: 'waiting', tone: 'neutral' },
  RUNNING: { label: 'installing', tone: 'brand' },
  ACTIVE: { label: 'active', tone: 'success' },
  INSTALLED: { label: 'installed', tone: 'warning' },
  FAILED: { label: 'failed', tone: 'danger' },
};

/** The installs by result, for the New UI's line and cards. */
export function installCounts(rows: InstallRow[]) {
  const n = (s: string) => rows.filter((r) => r.status === s).length;
  return { total: rows.length, active: n('ACTIVE'), installed: n('INSTALLED'), failed: n('FAILED'), working: n('QUEUED') + n('RUNNING') };
}

export function pluginsLine(rows: InstallRow[]): string {
  const c = installCounts(rows);
  if (!c.total) return 'No plugin installed yet';
  return [plural(c.total, 'install'), `${c.active} active`, c.installed ? `${c.installed} not activated` : '', c.failed ? `${c.failed} failed` : '', c.working ? `${c.working} working` : ''].filter(Boolean).join(' · ');
}

export function PluginInstaller({ description }: { description: string }) {
  const toast = useToast();
  const [sites, setSites] = useState<Site[]>([]);
  const [link, setLink] = useState('');
  const [checking, setChecking] = useState(false);
  const [checked, setChecked] = useState<PluginCheck | null>(null);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [activate, setActivate] = useState(true);
  const [replace, setReplace] = useState(false);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [installs, setInstalls] = useState<{ rows: InstallRow[]; running: number } | null>(null);

  useEffect(() => {
    void api<{ websites: Site[] }>('/api/websites').then((r) => setSites(r.websites));
  }, []);

  const loadInstalls = useCallback(async () => {
    try {
      setInstalls(await api<{ rows: InstallRow[]; running: number }>('/api/plugins'));
    } catch {
      /* shown on the next load */
    }
  }, []);
  useEffect(() => {
    void loadInstalls();
    const id = setInterval(() => {
      if (document.visibilityState === 'visible') void loadInstalls();
    }, installs?.running ? 3000 : 15000);
    return () => clearInterval(id);
  }, [loadInstalls, installs?.running]);

  async function check() {
    setChecking(true);
    setChecked(null);
    setCheckError(null);
    try {
      setChecked(await api<PluginCheck>('/api/plugins/check', { body: { link } }));
    } catch (e) {
      setCheckError((e as Error).message);
    } finally {
      setChecking(false);
    }
  }

  async function install() {
    setInstalling(true);
    try {
      const res = await api<{ queued: number; plugin: PluginCheck }>('/api/plugins/install', { body: { link, websiteIds: [...chosen], activate, replace } });
      toast('success', `${res.plugin.name}: installing on ${plural(res.queued, 'website')}. The results appear below.`);
      setConfirm(false);
      await loadInstalls();
    } catch (e) {
      toast('error', (e as Error).message);
    } finally {
      setInstalling(false);
    }
  }

  async function retry(ids: string[]) {
    try {
      const res = await api<{ queued: number }>('/api/plugins/retry', { body: { ids } });
      toast('success', `${plural(res.queued, 'install')} queued again.`);
      await loadInstalls();
    } catch (e) {
      toast('error', (e as Error).message);
    }
  }

  const usable = sites.filter((s) => s.active);
  const allChosen = usable.length > 0 && usable.every((s) => chosen.has(s.id));
  const failed = useMemo(() => (installs?.rows ?? []).filter((r) => r.status === 'FAILED'), [installs]);
  const chosenSites = usable.filter((s) => chosen.has(s.id));
  const notSignedIn = chosenSites.filter((s) => s.wordpressProfile?.sessionState !== 'ACTIVE');
  const counts = installCounts(installs?.rows ?? []);

  return (
    <>
    <PageHeader title="Plugins" description={description} line={installs ? pluginsLine(installs.rows) : 'Loading…'} />
    {/* New UI (owner request 2026-12-30, “har page ka ui set krde”): the installs by result; each card goes to the list. */}
    <div className="new-only">
      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <SummaryCard icon={<CircleCheck className="h-4 w-4 text-[#30c552]" aria-hidden />} label="Active" value={installs ? counts.active : undefined} hint="Installed and activated" href="#plugin-installs" />
        <SummaryCard icon={<Plug className="h-4 w-4 text-[#ff9f0a]" aria-hidden />} label="Not activated" value={installs ? counts.installed : undefined} hint="Installed, left off" href="#plugin-installs" />
        <SummaryCard icon={<CircleX className="h-4 w-4 text-[#ff3b30]" aria-hidden />} label="Failed" value={installs ? counts.failed : undefined} hint={counts.failed ? 'Retry them in the list' : 'None'} href="#plugin-installs" />
        <SummaryCard icon={<LoaderCircle className="h-4 w-4 text-[#0a7aff]" aria-hidden />} label="Working" value={installs ? counts.working : undefined} hint={counts.working ? 'Waiting or installing' : 'Nothing running'} href="#plugin-installs" />
      </div>
    </div>
    <div className="space-y-6">
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
        <Card title="1. The plugin" description="Paste the link and press Check. A ZIP is downloaded and checked first: it must be a WordPress plugin, and you see its name and version before anything is installed.">
          <div className="space-y-4">
            <Field label="Plugin link" htmlFor="pl-link" help="For example https://wordpress.org/plugins/rank-math/, just rank-math, or https://example.com/my-plugin.zip (Dropbox and Google Drive share links work too).">
              <div className="flex gap-2">
                <Input
                  id="pl-link"
                  value={link}
                  onChange={(e) => {
                    setLink(e.target.value);
                    setChecked(null);
                    setCheckError(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && link.trim()) void check();
                  }}
                  placeholder="https://wordpress.org/plugins/…"
                />
                <Button onClick={() => void check()} loading={checking} disabled={!link.trim()}>
                  <Search className="h-4 w-4" /> Check
                </Button>
              </div>
            </Field>
            {checkError ? <Alert tone="danger" title="This link cannot be installed">{checkError}</Alert> : null}
            {checked ? (
              <div className="surface-2 space-y-1 rounded-lg p-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden />
                  <strong>{checked.name}</strong>
                  {checked.version ? <Chip>version {checked.version}</Chip> : null}
                  <Chip tone="brand">{checked.kind === 'WPORG' ? 'wordpress.org' : 'ZIP file'}</Chip>
                </div>
                {checked.author ? <div className="text-muted">by {checked.author}</div> : null}
                {checked.requiresWp || checked.requiresPhp ? (
                  <div className="text-muted text-xs">
                    Needs {checked.requiresWp ? `WordPress ${checked.requiresWp}+` : ''}
                    {checked.requiresWp && checked.requiresPhp ? ' and ' : ''}
                    {checked.requiresPhp ? `PHP ${checked.requiresPhp}+` : ''}
                  </div>
                ) : null}
                {checked.sha256 ? (
                  <div className="text-muted text-xs">
                    {Math.max(1, Math.round((checked.bytes ?? 0) / 1024))} KB · SHA-256 <code>{checked.sha256.slice(0, 16)}…</code>
                  </div>
                ) : null}
                {checked.notes.map((n) => (
                  <div key={n} className="text-muted text-xs">
                    {n}
                  </div>
                ))}
              </div>
            ) : null}
            <div className="space-y-2">
              <Switch checked={activate} onChange={(e) => setActivate(e.target.checked)} label="Activate after installing" />
              <Switch
                checked={replace}
                onChange={(e) => setReplace(e.target.checked)}
                label="Replace an installed copy"
                help="ZIP only: when the plugin is already installed, WordPress replaces it with this file (also an older version). Without it, an installed plugin is left as it is (and activated if chosen). wordpress.org plugins are updated by WordPress’s own Updates screen."
              />
            </div>
          </div>
        </Card>

        <Card
          title="2. The websites"
          description="One website or many: each website installs it with its own WordPress login."
          actions={
            usable.length ? (
              <Button size="sm" variant="ghost" onClick={() => setChosen(allChosen ? new Set() : new Set(usable.map((s) => s.id)))}>
                {allChosen ? 'Select none' : 'Select all'}
              </Button>
            ) : undefined
          }
        >
          {!sites.length ? (
            <p className="text-muted text-sm">
              Add a website first on <Link className="link" href="/websites">Websites</Link>.
            </p>
          ) : (
            <ul className="max-h-80 space-y-1 overflow-y-auto">
              {sites.map((s) => (
                <li key={s.id}>
                  <label className={cx('flex items-center gap-2 rounded-md px-2 py-1.5 text-sm', s.active ? 'hover:bg-[var(--surface-2)]' : 'opacity-60')}>
                    <input
                      type="checkbox"
                      disabled={!s.active}
                      checked={chosen.has(s.id)}
                      onChange={() =>
                        setChosen((c) => {
                          const n = new Set(c);
                          if (n.has(s.id)) n.delete(s.id);
                          else n.add(s.id);
                          return n;
                        })
                      }
                    />
                    <span className="flex-1">{s.name}</span>
                    {!s.active ? <Chip>inactive</Chip> : s.wordpressProfile?.sessionState === 'ACTIVE' ? <Chip tone="success">signed in</Chip> : <Chip tone="warning">login needed</Chip>}
                  </label>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-4">
            <Button variant="primary" className="w-full" disabled={!checked || !chosen.size} onClick={() => setConfirm(true)}>
              <Plug className="h-4 w-4" /> {chosen.size ? `Install on ${plural(chosen.size, 'website')}` : 'Choose websites'}
            </Button>
            {!checked && chosen.size ? <p className="text-muted mt-1 text-xs">Check the link first.</p> : null}
          </div>
        </Card>
      </div>

      <Card
        id="plugin-installs"
        title="Installs"
        description="Each website's result, newest first. A website that needs a login waits for it: log in on the website's page, then Retry."
        actions={
          failed.length ? (
            <Button size="sm" onClick={() => void retry(failed.map((f) => f.id))}>
              <RotateCcw className="h-3.5 w-3.5" /> Retry {plural(failed.length, 'failed install')}
            </Button>
          ) : undefined
        }
      >
        {!installs ? (
          <div className="surface-2 h-24 animate-pulse rounded" />
        ) : !installs.rows.length ? (
          <EmptyState title="No plugin installed yet" description="Check a link, choose websites and install." />
        ) : (
          <div className="overflow-x-auto">
            <table className="table-app">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Website</th>
                  <th>Plugin</th>
                  <th>Result</th>
                  <th className="min-w-[280px]">Details</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {installs.rows.map((r) => (
                  <tr key={r.id}>
                    <td className="text-muted text-xs whitespace-nowrap">{formatDateTime(r.createdAt)}</td>
                    <td>
                      <Link className="link" href={`/websites/${r.websiteId}`}>
                        {r.websiteName}
                      </Link>
                    </td>
                    <td>
                      <div className="font-medium">{r.pluginName ?? r.link}</div>
                      <div className="text-muted text-xs">
                        {r.pluginVersion ? `version ${r.pluginVersion} · ` : ''}
                        {r.kind === 'WPORG' ? 'wordpress.org' : 'ZIP'}
                      </div>
                    </td>
                    <td>
                      <Chip tone={STATUS[r.status]?.tone ?? 'neutral'}>{STATUS[r.status]?.label ?? r.status.toLowerCase()}</Chip>
                    </td>
                    <td className="text-xs">{r.message}</td>
                    <td>
                      {r.status === 'FAILED' ? (
                        <Button size="sm" variant="ghost" onClick={() => void retry([r.id])}>
                          <RotateCcw className="h-3.5 w-3.5" /> Retry
                        </Button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <ConfirmDialog
        open={confirm}
        title={`Install ${checked?.name ?? 'the plugin'} on ${plural(chosen.size, 'website')}?`}
        confirmLabel={activate ? 'Install and activate' : 'Install'}
        busy={installing}
        onCancel={() => setConfirm(false)}
        onConfirm={() => void install()}
      >
        <div className="space-y-2">
          <p>
            {checked?.name}
            {checked?.version ? ` ${checked.version}` : ''} {checked?.kind === 'WPORG' ? 'from wordpress.org' : 'from the checked ZIP file'} on {chosenSites.map((s) => s.name).join(', ')}
            {activate ? ', and activated' : ''}.
          </p>
          <p className="text-muted text-xs">A plugin runs its own code on your website: install only plugins you trust.</p>
          {notSignedIn.length ? <p className="text-xs">{plural(notSignedIn.length, 'website')} not signed in yet ({notSignedIn.map((s) => s.name).join(', ')}): the app signs in with the saved login, or the install waits for you to log in.</p> : null}
        </div>
      </ConfirmDialog>
    </div>
    </>
  );
}
