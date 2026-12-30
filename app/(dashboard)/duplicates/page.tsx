import { PageHeader } from '@/components/ui';
import { duplicateCounts, duplicatesLine } from '@/lib/editorial/lines';
import { DuplicateReview } from './duplicates';

export const metadata = { title: 'Duplicate Review' };
export const dynamic = 'force-dynamic';

export default async function DuplicatesPage() {
  const counts = await duplicateCounts();
  return (
    <>
      <PageHeader
        title="Duplicate Review"
        line={duplicatesLine(counts)}
        description="Articles whose wording overlaps another saved article on any of your websites. Shared facts (names, dates, numbers) are shown separately and never count as duplication. Nothing is deleted or rewritten automatically."
      />
      <DuplicateReview />
    </>
  );
}
