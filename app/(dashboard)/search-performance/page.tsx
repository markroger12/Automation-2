import { db } from '@/lib/db';
import { SearchPerformance } from './search';

export const metadata = { title: 'Search Performance' };
export const dynamic = 'force-dynamic';

export default async function SearchPerformancePage({ searchParams }: { searchParams: Promise<{ site?: string }> }) {
  const { site } = await searchParams;
  const websites = await db.website.findMany({ where: { active: true }, orderBy: { name: 'asc' }, select: { id: true, name: true } });
  return (
    <SearchPerformance
      websites={websites}
      initialSite={site && websites.some((w) => w.id === site) ? site : null}
      description="Clicks, impressions, CTR and position from Search Console: live through your service account (Google’s official API), or from reports you export and import. Nothing is estimated. Indexing requests are kept apart from Google’s own evidence of indexing."
    />
  );
}
