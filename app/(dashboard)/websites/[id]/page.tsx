import Link from 'next/link';
import { notFound } from 'next/navigation';
import { db } from '@/lib/db';
import { parseJson } from '@/lib/json';
import { getSettings, parseSiteOverrides } from '@/lib/settings';
import { Alert, Card, Chip, EmptyState, KeyValue, PageHeader, cx, formatDateTime, formatRelative, plural } from '@/components/ui';
import { ControlActionButton } from '@/components/control-action';
import { WebsiteForm, type WebsiteFormValues } from '../website-form';
import { PublishingPermission } from './publishing';
import { RoutingRules } from './routing-rules';
import { parseRoutingRules } from '@/lib/campaigns/router';
import { DangerZone } from './danger';
import { SavedLogin } from './saved-login';
import { savedLogin } from '@/lib/wp-credentials';
import { SiteHealth } from './site-health';
import { siteHealth } from '@/lib/site-health';
import { failedWordPressTasks } from '@/lib/wordpress-resave';
import { BackLink } from '@/components/nav-trail';
import { SiteIcon } from '@/components/site-icon';

export const metadata = { title: 'Website' };

/** One section at a time (owner request: the page was 3,400 px of stacked cards); the tab is in the address. */
const TABS = [
  { id: 'session', label: 'Session & categories' },
  { id: 'health', label: 'Health' },
  { id: 'settings', label: 'Settings' },
  { id: 'rules', label: 'Writer rules' },
  { id: 'publishing', label: 'Publishing' },
] as const;
type TabId = (typeof TABS)[number]['id'];

export default async function WebsitePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { id } = await params;
  const sp = await searchParams;
  const tab: TabId = TABS.some((t) => t.id === sp.tab) ? (sp.tab as TabId) : 'session';
  const site = await db.website.findUnique({
    where: { id },
    include: { wordpressProfile: true, categories: { orderBy: { name: 'asc' } }, _count: { select: { tasks: true } } },
  });
  if (!site) notFound();
  const [jobs, audits, blockedAttempts, linkTargets, health, failedWp, settings] = await Promise.all([
    db.queueJob.findMany({ where: { queue: 'control', websiteId: id }, orderBy: { createdAt: 'desc' }, take: 8 }),
    db.auditLog.findMany({ where: { entityType: 'Website', entityId: id, action: { not: 'publish.blocked' } }, orderBy: { createdAt: 'desc' }, take: 10 }),
    db.auditLog.count({ where: { entityType: 'Website', entityId: id, action: 'publish.blocked' } }),
    db.linkTarget.groupBy({ by: ['status'], where: { websiteId: id }, _count: { _all: true } }),
    siteHealth(id),
    failedWordPressTasks(id),
    getSettings(),
  ]);
  const linkCount = (status: string) => linkTargets.find((g) => g.status === status)?._count._all ?? 0;
  const profile = site.wordpressProfile;
  const state = profile?.sessionState ?? 'UNKNOWN';
  const diag = parseJson<Record<string, unknown>>(profile?.diagnostics, {});
  const overrides = parseSiteOverrides(site.settingsOverrides);
  const initial: WebsiteFormValues = {
    id: site.id,
    name: site.name,
    publicUrl: site.publicUrl,
    adminUrl: site.adminUrl,
    language: site.language === 'de' ? 'de' : 'en',
    targetCountry: site.targetCountry,
    timezone: site.timezone,
    internalLinkLine: site.internalLinkLine,
    editorType: site.editorType as WebsiteFormValues['editorType'],
    defaultCategoryId: site.defaultCategoryId ?? '',
    searchConsoleProperty: site.searchConsoleProperty ?? '',
    queueQuota: site.queueQuota,
    priority: site.priority,
    paused: site.paused,
    active: site.active,
    notes: site.notes ?? '',
    settingsOverrides: { content: overrides.content, seo: overrides.seo, workflow: overrides.workflow },
  };
  const live = jobs.find((j) => j.status === 'WAITING' || j.status === 'ACTIVE');
  const login = savedLogin(site.id);
  const host = new URL(site.adminUrl).host;

  return (
    <>
      <PageHeader
        eyebrow={
          <BackLink fallbackHref="/websites" fallbackLabel="Websites" />
        }
        title={site.name}
        icon={<SiteIcon id={site.id} name={site.name} size="xl" />}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <a className="link" href={site.publicUrl} target="_blank" rel="noreferrer">
              {site.publicUrl}
            </a>
            <Chip tone={state === 'ACTIVE' ? 'success' : state === 'LOGIN_REQUIRED' ? 'warning' : state === 'ERROR' ? 'danger' : 'neutral'}>{state.replace('_', ' ').toLowerCase()}</Chip>
            {site.canPublish ? <Chip tone="danger">can publish</Chip> : <Chip tone="success">drafts only</Chip>}
          </span>
        }
      />

      {state !== 'ACTIVE' ? (
        <div className="mb-6">
          <Alert tone="warning" title={live?.kind === 'wp.login' ? 'Logging in…' : state === 'UNKNOWN' ? 'Next step: log in' : 'WordPress session needs attention'}>
            {login
              ? 'The app logs in with the saved user name and password (Session tab → WordPress login → Log in now). If WordPress asks for a CAPTCHA or a 2-step code, a window opens for that step; categories are synced after the login.'
              : 'Save the WordPress user name and password on the Session tab: the app then logs in by itself and again whenever the session ends. Or click Log in to sign in yourself in a window.'}
          </Alert>
        </div>
      ) : null}

      <nav aria-label="Website sections" className="border-app mb-6 flex flex-wrap gap-x-1 border-b">
        {TABS.map((t) => (
          <Link
            key={t.id}
            href={`/websites/${site.id}?tab=${t.id}`}
            scroll={false}
            aria-current={tab === t.id ? 'page' : undefined}
            className={cx(
              '-mb-px flex items-center gap-1.5 whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium transition',
              tab === t.id ? 'border-[var(--text)] text-[var(--text)]' : 'text-muted border-transparent hover:text-[var(--text)]',
            )}
          >
            {t.label}
            {t.id === 'health' && health.overall !== 'OK' && health.overall !== 'UNKNOWN' ? <span className={cx('h-2 w-2 rounded-full', health.overall === 'FAIL' ? 'bg-rose-500' : 'bg-amber-500')} aria-label="needs attention" /> : null}
            {t.id === 'publishing' ? <Chip tone={site.canPublish ? 'danger' : 'neutral'}>{site.canPublish ? 'can publish' : 'drafts only'}</Chip> : null}
          </Link>
        ))}
      </nav>

      {tab === 'session' ? (
      <>
      <Card title="WordPress login" className="mb-6" description="Saved user name and password: the app logs in by itself.">
        <SavedLogin websiteId={site.id} host={host} initial={login} />
      </Card>
      <div className="grid items-start gap-6 xl:grid-cols-3">
        <Card title="WordPress session" className="xl:col-span-2" description={`Profile folder data/${profile?.profileDir ?? `profiles/${site.slug}`}`}>
          <div className="flex flex-wrap gap-2">
            <ControlActionButton websiteId={site.id} action="login">
              {login ? 'Log in' : 'Log in yourself (window)'}
            </ControlActionButton>
            <ControlActionButton websiteId={site.id} action="test">
              Test session
            </ControlActionButton>
            <ControlActionButton websiteId={site.id} action="refresh">
              Refresh session
            </ControlActionButton>
            <ControlActionButton websiteId={site.id} action="sync-categories">
              Sync categories
            </ControlActionButton>
            <ControlActionButton websiteId={site.id} action="detect-editor">
              Detect editor
            </ControlActionButton>
            <ControlActionButton websiteId={site.id} action="refresh-link-index">
              Refresh link index
            </ControlActionButton>
            <ControlActionButton websiteId={site.id} action="open-browser">
              Open browser
            </ControlActionButton>
          </div>
          {live ? <p className="text-muted mt-3 text-xs">In progress: {live.kind} ({live.status.toLowerCase()})</p> : null}
          <div className="mt-5">
            <KeyValue
              items={[
                { label: 'State', value: state },
                { label: 'Last check', value: `${formatDateTime(profile?.lastCheckedAt)} (${formatRelative(profile?.lastCheckedAt)})` },
                { label: 'Last login seen', value: formatDateTime(profile?.lastLoginAt) },
                { label: 'Detail', value: String(diag.detail ?? '—') },
                { label: 'Admin language', value: String(diag.adminLanguage ?? '—') },
                { label: 'Editor', value: `${site.editorType === 'AUTO' ? 'auto' : site.editorType.toLowerCase()} · detected ${site.detectedEditor?.toLowerCase() ?? '—'}` },
                { label: 'REST API (drafts)', value: diag.rest === true ? 'reachable with the logged-in session' : diag.rest === false ? <span className="text-amber-600">not reachable — {String(diag.restError ?? '')}</span> : 'not tested yet (Test session)' },
                { label: 'Rank Math', value: diag.rest === true ? (diag.rankMath ? 'detected' : 'not detected') : '—' },
                { label: 'Account permissions', value: diag.rest === true ? String((diag.permissions as { message?: string } | undefined)?.message ?? 'not checked yet (Test session)') : '—' },
                {
                  label: 'Internal link index',
                  value: site.linkIndexSyncedAt
                    ? `${plural(linkCount('ACTIVE'), 'published post')}${linkCount('BROKEN') ? ` · ${linkCount('BROKEN')} broken` : ''}${linkCount('REMOVED') ? ` · ${linkCount('REMOVED')} removed` : ''} · refreshed ${formatRelative(site.linkIndexSyncedAt)}`
                    : 'not built yet (built automatically by the first article, or use Refresh link index)',
                },
                { label: 'Admin URL', value: site.adminUrl },
              ]}
            />
          </div>
          {jobs.length ? (
            <div className="mt-5">
              <div className="text-muted mb-1 text-xs font-semibold uppercase">Recent session actions</div>
              <ul className="space-y-1 text-xs">
                {jobs.map((j) => (
                  <li key={j.id} className="flex flex-wrap gap-2">
                    <span className="text-muted">{formatDateTime(j.createdAt)}</span>
                    <code>{j.kind}</code>
                    <Chip tone={j.status === 'COMPLETED' ? 'success' : j.status === 'FAILED' ? 'danger' : 'info'}>{j.status.toLowerCase()}</Chip>
                    {j.error ? <span className="text-rose-700 dark:text-rose-300">{j.error}</span> : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </Card>

        <Card title={`Categories (${site.categories.length})`} padded={false} description="Real WordPress categories with their IDs.">
          {site.categories.length === 0 ? (
            <EmptyState title="Not synced yet" description="Log in, then Sync categories." />
          ) : (
            <div className="max-h-96 overflow-auto">
              <table className="table-app">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>ID</th>
                    <th>Posts</th>
                  </tr>
                </thead>
                <tbody>
                  {site.categories.map((c) => (
                    <tr key={c.id}>
                      <td>
                        {c.name} {site.defaultCategoryId === c.id ? <Chip tone="brand">default</Chip> : null}
                      </td>
                      <td className="text-muted tabular-nums">{c.externalId}</td>
                      <td className="text-muted tabular-nums">{c.postCount ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
      </>
      ) : null}

      {tab === 'health' ? (
      <Card title="Site health" description="Measured results only: session tests, REST and permission checks, editor detection, draft saves and media uploads (kept 30 days).">
        <SiteHealth websiteId={site.id} health={health} failed={failedWp} />
      </Card>
      ) : null}

      {tab === 'settings' ? (
      <Card title="Settings" description="Language, timezone, internal-link line, editor and per-site overrides.">
        <WebsiteForm
          initial={initial}
          categories={site.categories.map((c) => ({ id: c.id, name: c.name }))}
          globalEndLink={{ previousArticleLink: settings.seo.previousArticleLink, endLinkTarget: settings.seo.endLinkTarget }}
        />
      </Card>
      ) : null}

      {tab === 'rules' ? (
      <Card title="Writer rules" description="Bulk campaigns and the workflow send keywords that contain these words to the chosen writer. A writer chosen for a row still wins; without a matching rule the Smart Router decides.">
        <RoutingRules websiteId={site.id} language={site.language} initial={parseRoutingRules(site.routingRules)} />
      </Card>
      ) : null}

      {tab === 'publishing' ? (
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Card title="Publishing permission (canPublish)" description="Site-specific. Off by default.">
          <p className="text-muted mb-3 text-sm">
            The publish guard blocks every request that would publish, schedule, make private/pending or delete a post — from the editor UI, the REST API, Quick Edit, XML-RPC and every retry.
            {site.canPublish ? ' With permission on, only the approved scheduler may change a post’s status (and you, by hand, in the “Open browser” window).' : ' Drafts only.'}
            {blockedAttempts ? ` Blocked attempts so far: ${blockedAttempts}.` : ''}
          </p>
          <PublishingPermission websiteId={site.id} canPublish={site.canPublish} allowLiveUpdates={site.allowLiveUpdates} />
          {audits.length ? (
            <div className="mt-4">
              <div className="text-muted mb-1 text-xs font-semibold uppercase">Audit history</div>
              <ul className="space-y-1 text-xs">
                {audits.map((a) => (
                  <li key={a.id}>
                    <span className="text-muted">{formatDateTime(a.createdAt)}</span> <code>{a.action}</code>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </Card>
        <Card title="Danger zone">
          <DangerZone websiteId={site.id} slug={site.slug} taskCount={site._count.tasks} />
        </Card>
      </div>
      ) : null}
    </>
  );
}
