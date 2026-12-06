import Link from 'next/link';
import { CalendarClock } from 'lucide-react';
import { db } from '@/lib/db';
import { Card, EmptyState, PageHeader, buttonClasses } from '@/components/ui';
import { WorkflowPage } from './workflow';

export const metadata = { title: 'Workflow' };

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const sites = await db.website.findMany({ orderBy: [{ active: 'desc' }, { name: 'asc' }], select: { id: true, name: true, active: true } });
  const fromUrl = sites.find((s) => s.id === sp.site)?.id;
  const initial = fromUrl ?? sites[0]?.id;
  // The queue's place (owner report 2026-12-06: back from an article, the page started over): the website, search,
  // status filter and page come back from the address.
  const place = { siteFromUrl: Boolean(fromUrl), q: (sp.q ?? '').slice(0, 200), statuses: (sp.status ?? '').split(',').filter(Boolean).slice(0, 20), page: Math.max(1, Math.min(10_000, Number(sp.page) || 1)) };
  const description = 'A keyword queue per website that writes one article per publishing slot. It saves verified drafts and, only where you allowed publishing, schedules them for their slot.';
  return (
    <>
      {initial ? (
        <WorkflowPage sites={sites} initialSiteId={initial} description={description} place={place} />
      ) : (
        <>
          <PageHeader title="Workflow" description={description} />
          <Card>
            <EmptyState icon={<CalendarClock className="h-8 w-8" />} title="No websites yet" description="A workflow belongs to a website." action={<Link className={buttonClasses('primary')} href="/websites?add=1">Add a website</Link>} />
          </Card>
        </>
      )}
    </>
  );
}
