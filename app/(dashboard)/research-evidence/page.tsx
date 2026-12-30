import { PageHeader } from '@/components/ui';
import { evidenceCounts, evidenceLine } from '@/lib/editorial/lines';
import { ResearchEvidence } from './research';

export const metadata = { title: 'Research Evidence' };
export const dynamic = 'force-dynamic';

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const [sp, counts] = await Promise.all([searchParams, evidenceCounts()]);
  return (
    <>
      <PageHeader
        title="Research Evidence"
        line={evidenceLine(counts)}
        description="The significant claims in each article's research (dates, family, money, awards…) and the sources that support or contradict them. Sources about a different person with the same name are never used."
      />
      <ResearchEvidence initialTaskId={sp.task} />
    </>
  );
}
