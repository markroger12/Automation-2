'use client';

import { ArrowRight } from 'lucide-react';
import { Card, Chip, type ChipTone } from '@/components/ui';

/**
 * The links of an update (owner request 2026-12-05: “update the external links and the internal links too”): what the
 * app checked, kept, changed, removed and added, each with the reason. Mirrors lib/posts/links.ts LinkChange.
 */
export interface LinkChange {
  action: 'kept-line' | 'ok' | 'moved' | 'replaced' | 'removed' | 'added' | 'rejected' | 'unchecked';
  scope: 'internal' | 'external';
  anchor: string;
  url: string;
  newUrl?: string;
  title?: string;
  reason: string;
  by: 'app' | 'chatgpt';
}

export interface LinkReport {
  changes: LinkChange[];
  notes: string[];
  summary: { checked: number; lines: number; moved: number; replaced: number; removed: number; addedInternal: number; addedExternal: number; unchecked: number };
}

const GROUPS: { key: string; title: string; actions: LinkChange['action'][]; tone: ChipTone; open: boolean }[] = [
  { key: 'added', title: 'New links', actions: ['added'], tone: 'success', open: true },
  { key: 'changed', title: 'New address', actions: ['moved', 'replaced'], tone: 'info', open: true },
  { key: 'removed', title: 'Removed (the page is gone; the words stay)', actions: ['removed'], tone: 'danger', open: true },
  { key: 'lines', title: 'Kept exactly as they are', actions: ['kept-line'], tone: 'brand', open: true },
  { key: 'unchecked', title: 'Could not be checked (left as they are)', actions: ['unchecked'], tone: 'warning', open: false },
  { key: 'ok', title: 'Checked and fine', actions: ['ok'], tone: 'neutral', open: false },
  { key: 'rejected', title: 'Not used (failed the check)', actions: ['rejected'], tone: 'neutral', open: false },
];

const LABEL: Record<LinkChange['action'], string> = {
  'kept-line': 'previous article',
  ok: 'fine',
  moved: 'moved',
  replaced: 'newer page',
  removed: 'removed',
  added: 'added',
  rejected: 'not used',
  unchecked: 'not checked',
};

const short = (url: string) => url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');

function Address({ url }: { url: string }) {
  if (!/^https?:\/\//i.test(url)) return <span className="break-all">{url}</span>;
  return (
    <a className="link break-all" href={url} target="_blank" rel="noreferrer">
      {short(url)}
    </a>
  );
}

function Row({ c }: { c: LinkChange }) {
  return (
    <li className="rounded-md border px-3 py-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <Chip tone={c.scope === 'internal' ? 'brand' : 'neutral'}>
          {c.scope} · {LABEL[c.action]}
        </Chip>
        <span className="font-medium">“{c.anchor || '—'}”</span>
        {c.by === 'chatgpt' ? <span className="text-muted text-xs">(proposed by ChatGPT)</span> : null}
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-1 text-xs">
        {c.action === 'added' ? (
          <>
            {c.title ? <span>{c.title} · </span> : null}
            <Address url={c.newUrl ?? c.url} />
          </>
        ) : c.newUrl && c.newUrl !== c.url ? (
          <>
            <s className="text-muted">
              <Address url={c.url} />
            </s>
            <ArrowRight className="text-muted h-3 w-3" aria-label="now" />
            <Address url={c.newUrl} />
          </>
        ) : (
          <Address url={c.url} />
        )}
      </div>
      <div className="text-muted mt-0.5 text-xs">{c.reason}</div>
    </li>
  );
}

export function LinksCard({ report }: { report: LinkReport }) {
  const s = report.summary;
  const totals: { text: string; tone: ChipTone }[] = [];
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  if (s.addedInternal) totals.push({ text: plural(s.addedInternal, 'new internal link', 'new internal links'), tone: 'success' });
  if (s.addedExternal) totals.push({ text: plural(s.addedExternal, 'new source', 'new sources'), tone: 'success' });
  if (s.moved + s.replaced) totals.push({ text: plural(s.moved + s.replaced, 'new address', 'new addresses'), tone: 'info' });
  if (s.removed) totals.push({ text: plural(s.removed, 'dead link removed', 'dead links removed'), tone: 'danger' });
  if (s.lines) totals.push({ text: plural(s.lines, '“Also read” line kept', '“Also read” lines kept'), tone: 'brand' });
  if (s.unchecked) totals.push({ text: `${s.unchecked} not checked`, tone: 'warning' });
  return (
    <Card title="Links" description={`${s.checked} link address${s.checked === 1 ? '' : 'es'} of the post opened and checked. The “Also read” line to the previous article stays exactly as it is.`}>
      {totals.length ? (
        <div className="mb-3 flex flex-wrap gap-1.5">
          {totals.map((t) => (
            <Chip key={t.text} tone={t.tone}>
              {t.text}
            </Chip>
          ))}
        </div>
      ) : (
        <p className="text-muted mb-3 text-sm">Every link is fine; none was added.</p>
      )}
      <div className="space-y-3">
        {GROUPS.map((g) => {
          const rows = report.changes.filter((c) => g.actions.includes(c.action));
          if (!rows.length) return null;
          return (
            <details key={g.key} open={g.open}>
              <summary className="cursor-pointer text-sm font-semibold">
                {g.title} <Chip tone={g.tone}>{rows.length}</Chip>
              </summary>
              <ul className="mt-2 space-y-2 text-sm">
                {rows.map((c, i) => (
                  <Row key={`${g.key}-${i}`} c={c} />
                ))}
              </ul>
            </details>
          );
        })}
      </div>
      {report.notes.length ? (
        <ul className="text-muted mt-3 list-disc space-y-1 pl-5 text-xs">
          {report.notes.map((n, i) => (
            <li key={i}>{n}</li>
          ))}
        </ul>
      ) : null}
      <p className="text-muted mt-3 text-xs">A link is removed only when its page is really gone; one that could not be opened (blocked, slow) stays as it is.</p>
    </Card>
  );
}
