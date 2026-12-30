import Link from 'next/link';
import { ArrowRight, CheckCircle2, CircleAlert, CircleDashed, Download, User, Sparkles } from 'lucide-react';
import { ACTIVE_MODULES } from '@/modules/registry';
import { db } from '@/lib/db';
import { START_FROM, listCustomWriters } from '@/lib/writers/store';
import { Card, Chip, EmptyState, LinkButton, buttonClasses, cx, formatDateTime, plural } from '@/components/ui';
import { isCelebrityModule } from '@/lib/domain';
import { NewWriterButton, type StartOption } from './new-writer';
import { ImportWritersButton } from './import-writers';
import { WritersView, type WriterRow } from './board';

export const metadata = { title: 'Writers' };
export const dynamic = 'force-dynamic';

const STATUS: Record<string, { tone: 'success' | 'neutral' | 'warning'; label: string; help: string }> = {
  ACTIVE: { tone: 'success', label: 'active', help: 'Offered everywhere a writer is chosen.' },
  DRAFT: { tone: 'warning', label: 'draft', help: 'Only on its page until you make it active.' },
  ARCHIVED: { tone: 'neutral', label: 'archived', help: 'Hidden from the writer lists; its articles still finish.' },
};

export default async function WritersPage() {
  const [custom, counts] = await Promise.all([listCustomWriters(), db.articleTask.groupBy({ by: ['moduleKey'], _count: { _all: true } })]);
  const legacy = counts.find((c) => c.moduleKey === 'celebrity-writer-2')?._count._all ?? 0;
  const own: StartOption[] = custom.filter((w) => w.status !== 'ARCHIVED').map((w) => ({ id: w.key, title: `Copy of ${w.name}`, kind: w.base, text: 'Its prompts and rules copied.' }));
  // The New UI's list: the built-in writers, then yours (plain values for the browser).
  const rows: WriterRow[] = [
    ...ACTIVE_MODULES.map((m) => ({
      id: m.key,
      name: m.name,
      description: m.description,
      person: isCelebrityModule(m.key),
      status: 'ACTIVE' as const,
      own: false,
      articles: counts.find((c) => c.moduleKey === m.key)?._count._all ?? 0,
      test: null,
      highlights: [...m.highlights],
      stages: m.stages.map((s) => ({ key: s.key, kind: s.kind, description: s.description })),
      canStart: (START_FROM as readonly string[]).includes(m.key),
      updatedAt: null,
    })),
    ...custom.map((w) => ({
      id: w.key,
      name: w.name,
      description: w.description,
      person: w.base === 'person',
      status: (['ACTIVE', 'DRAFT', 'ARCHIVED'].includes(w.status) ? w.status : 'DRAFT') as WriterRow['status'],
      own: true,
      articles: w.tasks,
      test: w.lastTest ? { ok: Boolean(w.lastTest.ok), words: w.lastTest.words ?? 0, faqs: w.lastTest.faqs ?? 0, at: String(w.lastTest.at) } : null,
      highlights: [],
      stages: [],
      canStart: w.status !== 'ARCHIVED',
      updatedAt: w.updatedAt.toISOString(),
    })),
  ];
  return (
    <WritersView
      writers={rows}
      own={own}
      description="The built-in writers and your own. Build a writer with your own prompt — no code: start from a writer, paste your prompt, test it with one ChatGPT answer, then make it active."
      tools={
        <>
          <ImportWritersButton size="sm" />
          {custom.length ? (
            <a className={buttonClasses('ghost', 'sm')} href="/api/writers/export" download title="All your writers (settings and prompts) in one file: a backup, or to import on another PC">
              <Download className="h-3.5 w-3.5" aria-hidden /> Export all
            </a>
          ) : null}
        </>
      }
      actions={
        <>
          {/* The New UI's bar has no room for it: Single Article is in the sidebar. */}
          <span className="legacy-only">
            <LinkButton href="/single-article">Write a single article</LinkButton>
          </span>
          <NewWriterButton own={own} />
        </>
      }
    >

      <Card
        className="mb-6"
        title="Your writers"
        description="Active writers appear in Single Article, Workflow, Bulk Campaigns and website routing rules, and run like the built-in ones (same quality gate, drafts only unless the website allows publishing)."
        padded={false}
        actions={
          <>
            <ImportWritersButton size="sm" />
            {custom.length ? (
              <a className={buttonClasses('secondary', 'sm')} href="/api/writers/export" download title="All your writers (settings and prompts) in one file: a backup, or to import on another PC">
                <Download className="h-3.5 w-3.5" aria-hidden /> Export all
              </a>
            ) : null}
          </>
        }
      >
        {custom.length === 0 ? (
          <EmptyState
            icon={<Sparkles className="h-5 w-5" />}
            title="No writer of your own yet"
            description="Start from Celebrity 2 to keep its steps with your own prompt, or from an empty writer. It stays a draft until you test it and make it active. Writers exported on another PC come in with Import."
            action={
              <div className="flex flex-wrap justify-center gap-2">
                <NewWriterButton own={own} />
                <ImportWritersButton />
              </div>
            }
          />
        ) : (
          <ul className="divide-y divide-[var(--border)]">
            {custom.map((w) => {
              const st = STATUS[w.status] ?? STATUS.DRAFT;
              const test = w.lastTest;
              return (
                <li key={w.key}>
                  <Link href={`/writers/${w.key}`} className="group flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-4 hover:bg-[var(--surface-2)]">
                    <span className={cx('grid h-9 w-9 shrink-0 place-items-center rounded-lg', w.base === 'person' ? 'bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300' : 'bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300')} aria-hidden>
                      {w.base === 'person' ? <User className="h-4 w-4" /> : <Sparkles className="h-4 w-4" />}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold">{w.name}</span>
                        <Chip tone={st.tone} title={st.help}>
                          {st.label}
                        </Chip>
                        <Chip>{w.base === 'person' ? 'about a person' : 'any topic'}</Chip>
                      </span>
                      <span className="text-muted mt-0.5 block truncate text-xs">{w.description || `Your writer · ${w.key}`}</span>
                    </span>
                    <span className="text-muted flex items-center gap-1.5 text-xs" title={test ? `Last test ${formatDateTime(test.at)}` : 'Not tested yet'}>
                      {test ? test.ok ? <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" aria-hidden /> : <CircleAlert className="h-3.5 w-3.5 text-amber-500" aria-hidden /> : <CircleDashed className="h-3.5 w-3.5" aria-hidden />}
                      {test ? (test.ok ? `tested · ${test.words} words · ${test.faqs} FAQs` : 'last test found problems') : 'not tested'}
                    </span>
                    <span className="text-muted w-24 text-right text-xs tabular-nums">{w.tasks} article{w.tasks === 1 ? '' : 's'}</span>
                    <ArrowRight className="text-muted h-4 w-4 transition group-hover:translate-x-0.5" aria-hidden />
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <h2 className="mb-3 text-sm font-semibold">Built-in writers</h2>
      <div className="grid gap-6 lg:grid-cols-3">
        {ACTIVE_MODULES.map((m) => (
          <Card key={m.key} title={m.name} description={m.description} actions={<Chip tone="success">active</Chip>}>
            <ul className="mb-4 list-disc space-y-1 pl-5 text-sm">
              {m.highlights.map((h) => (
                <li key={h}>{h}</li>
              ))}
            </ul>
            <details className="mb-3">
              <summary className="text-muted cursor-pointer text-xs font-semibold uppercase">Steps ({m.stages.length})</summary>
              <ol className="mt-2 flex flex-wrap gap-1.5 text-xs">
                {m.stages.map((s, i) => (
                  <li key={s.key}>
                    <Chip tone={s.kind === 'chatgpt' ? 'brand' : s.kind === 'gate' ? 'warning' : s.kind === 'wordpress' ? 'info' : 'neutral'} title={s.description}>
                      {i + 1}. {s.key}
                    </Chip>
                  </li>
                ))}
              </ol>
            </details>
            <div className="flex flex-wrap items-center gap-3 text-sm">
              {/* Only writers a new writer can start from (one prompt); the others' prompts are edited in Prompt Manager. */}
              {(START_FROM as readonly string[]).includes(m.key) ? <NewWriterButton own={own} initial={m.key} label="Use as a start" variant="secondary" size="sm" /> : null}
              <Link className="link" href="/prompts">
                Edit prompts →
              </Link>
              <span className="text-muted">· {plural(counts.find((c) => c.moduleKey === m.key)?._count._all ?? 0, 'article')}</span>
            </div>
          </Card>
        ))}
      </div>
      {legacy ? (
        <Card className="mt-6" title="Celebrity Writer 2.0 — retired" description="It no longer writes articles. Its earlier articles stay readable in Article History.">
          <p className="text-sm">{legacy === 1 ? '1 earlier article is' : `${legacy} earlier articles are`} kept, read-only.</p>
        </Card>
      ) : null}
    </WritersView>
  );
}
