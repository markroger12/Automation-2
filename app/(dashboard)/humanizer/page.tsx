import { PageHeader } from '@/components/ui';
import { humanizerCounts, humanizerLine } from '@/lib/editorial/lines';
import { HumanizerPage } from './humanizer';

export const metadata = { title: 'Humanizer' };
export const dynamic = 'force-dynamic';

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const [sp, counts] = await Promise.all([searchParams, humanizerCounts()]);
  return (
    <>
      <PageHeader
        title="Humanizer"
        line={humanizerLine(counts)}
        description="Editorial polish with fact locks for a saved article or pasted text: clearer, more natural paragraphs that keep every fact, name, number, quote, link and the keyword count. Not a detector-bypass tool."
      />
      <HumanizerPage initialTaskId={sp.task} initialRunId={sp.run} />
    </>
  );
}
