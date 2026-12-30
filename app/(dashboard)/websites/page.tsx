import Link from 'next/link';
import { Globe } from 'lucide-react';
import { db } from '@/lib/db';
import { LANGUAGE_LABELS, statusGroup, type Language, type StatusGroup } from '@/lib/domain';
import { Card, Chip, EmptyState, formatRelative, plural } from '@/components/ui';
import { SiteIcon } from '@/components/site-icon';
import { AddWebsite } from './add-website';
import { WebsitesView } from './board';
import type { SiteRow } from './site-view';

export const metadata = { title: 'Websites' };

export default async function WebsitesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const sites = await db.website.findMany({
    orderBy: [{ active: 'desc' }, { name: 'asc' }],
    include: { wordpressProfile: true, _count: { select: { categories: true, tasks: true } } },
  });
  // The New UI's list: each website's articles by state and how many were verified in the last 24 hours.
  const since = new Date(Date.now() - 24 * 3600 * 1000);
  const [grouped, verified] = await Promise.all([
    db.articleTask.groupBy({ by: ['websiteId', 'status'], _count: { _all: true } }),
    db.articleTask.groupBy({ by: ['websiteId'], _count: { _all: true }, where: { verifiedCompleteAt: { gte: since } } }),
  ]);
  const rows: SiteRow[] = sites.map((s) => {
    const counts: Record<StatusGroup, number> = { queued: 0, running: 0, review: 0, paused: 0, draft: 0, failed: 0, cancelled: 0 };
    for (const g of grouped) if (g.websiteId === s.id) counts[statusGroup(g.status)] += g._count._all;
    return {
      id: s.id,
      name: s.name,
      publicUrl: s.publicUrl,
      adminUrl: s.adminUrl,
      language: s.language,
      languageLabel: LANGUAGE_LABELS[s.language as Language] ?? s.language,
      timezone: s.timezone,
      targetCountry: s.targetCountry,
      editor: s.detectedEditor,
      canPublish: s.canPublish,
      active: s.active,
      paused: s.paused,
      session: s.wordpressProfile?.sessionState ?? 'UNKNOWN',
      checkedAt: s.wordpressProfile?.lastCheckedAt?.toISOString() ?? null,
      categories: s._count.categories,
      articles: s._count.tasks,
      counts,
      verified24h: verified.find((v) => v.websiteId === s.id)?._count._all ?? 0,
    };
  });
  return (
    <WebsitesView
      sites={rows}
      description="WordPress sites, their persistent browser profiles and sessions. Each site has its own profile folder, cookies, categories and publishing permission."
      add={<AddWebsite startOpen={sp.add === '1'} />}
    >
      {sites.length === 0 ? (
        <Card>
          <EmptyState icon={<Globe className="h-8 w-8" />} title="No websites yet" description="Add your first WordPress site with its user name and password: the app logs in and syncs its categories." />
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {sites.map((s) => {
            const state = s.wordpressProfile?.sessionState ?? 'UNKNOWN';
            return (
              <Link key={s.id} href={`/websites/${s.id}`} className="surface block rounded-xl border p-4 transition hover:border-[color-mix(in_oklab,var(--text)_35%,transparent)]">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-3">
                    <SiteIcon id={s.id} name={s.name} size="md" />
                    <div className="min-w-0">
                      <div className="truncate font-semibold">{s.name}</div>
                      <div className="text-muted truncate text-xs">{s.publicUrl}</div>
                    </div>
                  </div>
                  <Chip tone={state === 'ACTIVE' ? 'success' : state === 'LOGIN_REQUIRED' ? 'warning' : state === 'ERROR' ? 'danger' : 'neutral'}>
                    {state === 'ACTIVE' ? 'session active' : state === 'LOGIN_REQUIRED' ? 'login required' : state.toLowerCase()}
                  </Chip>
                </div>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  <Chip>{LANGUAGE_LABELS[s.language as Language] ?? s.language}</Chip>
                  <Chip>{s.timezone}</Chip>
                  <Chip>{s._count.categories} categories</Chip>
                  <Chip>{s.detectedEditor ? s.detectedEditor.toLowerCase() : 'editor ?'}</Chip>
                  {s.canPublish ? <Chip tone="danger">can publish</Chip> : <Chip tone="success">drafts only</Chip>}
                  {!s.active ? <Chip>inactive</Chip> : null}
                  {s.paused ? <Chip tone="warning">paused</Chip> : null}
                </div>
                <div className="text-muted mt-3 text-xs">
                  {plural(s._count.tasks, 'article')} · session checked {formatRelative(s.wordpressProfile?.lastCheckedAt)}
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </WebsitesView>
  );
}
