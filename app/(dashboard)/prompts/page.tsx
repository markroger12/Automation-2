import { PageHeader } from '@/components/ui';
import { PromptManager } from './manager';
import { db } from '@/lib/db';
import { promptsLine } from '@/lib/page-lines';

export const metadata = { title: 'Prompt Manager' };
export const dynamic = 'force-dynamic';

export default async function PromptsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const [sp, total, customized] = await Promise.all([searchParams, db.promptTemplate.count(), db.promptTemplate.count({ where: { customized: true } })]);
  return (
    <>
      <PageHeader
        title="Prompt Manager"
        line={promptsLine({ total, customized })}
        description="One editable prompt per stage. Your edits are versioned and never overwritten by app updates. Text prompts automatically get an explicit language line when sent."
      />
      <PromptManager initialId={sp.id} />
    </>
  );
}
