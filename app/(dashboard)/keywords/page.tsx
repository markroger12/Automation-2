import { PageHeader } from '@/components/ui';
import { KeywordLibrary } from './library';

export const metadata = { title: 'Keywords' };

/** Owner request (2026-12-27): the keyword library — every keyword used before and the ones the owner adds. */
export default function KeywordsPage() {
  return (
    <>
      <PageHeader
        title="Keywords"
        description="Your keyword library: every keyword you used before (fetched from your articles, campaigns and workflows) and the ones you add. When you write for a website, “Suggest from Keywords” picks random ones that are not used on that website yet."
      />
      <KeywordLibrary />
    </>
  );
}
