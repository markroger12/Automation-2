'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useMemo, type ReactNode } from 'react';
import { ExternalLink, FileCheck2, Globe, KeyRound, ShieldCheck, SquareArrowOutUpRight } from 'lucide-react';
import { RelativeTime, usePersistentState } from '@/components/client';
import { EmptyState, PageHeader, buttonClasses, plural } from '@/components/ui';
import { SiteIcon } from '@/components/site-icon';
import { SITE_TABS, inSiteTab, sessionState, siteMatches, sitesLine, type SiteRow, type SiteTab } from './site-view';
import { SummaryCard } from '@/components/summary-card';
import { startNavigation } from '@/components/nav-progress';
import { BoardSearch, BoardSplit, BoardTabs, PanelFacts, PanelFoot, PanelHead, PanelList, StatusDot, useRowChoice } from '@/components/board-layout';

/**
 * The Websites page (both looks). Legacy shows `children` (its cards, drawn on the server) as before; the New UI shows
 * the tabs and search in the bar and the board (owner request 2026-12-30, “har page ka ui set krde”).
 */
export function WebsitesView({ sites, description, add, children }: { sites: SiteRow[]; description: string; add: ReactNode; children: ReactNode }) {
  const [tab, setTab] = usePersistentState<SiteTab>('websites-board:tab', 'all');
  const [q, setQ] = usePersistentState<string>('websites-board:q', '');
  return (
    <>
      <PageHeader
        title="Websites"
        description={description}
        line={sitesLine(sites)}
        actions={
          <>
            {sites.length ? (
              <span className="new-only">
                <BoardTabs tabs={SITE_TABS.map((t) => ({ ...t, count: sites.filter((s) => inSiteTab(s, t.id)).length }))} active={tab} onChange={setTab} noun="website" />
                <BoardSearch value={q} onChange={setQ} label="Search websites" placeholder="Search websites" />
              </span>
            ) : null}
            {add}
          </>
        }
      />
      <div className="legacy-only">{children}</div>
      <div className="new-only">
        {sites.length ? (
          <WebsiteBoard sites={sites} tab={tab} setTab={setTab} q={q} setQ={setQ} />
        ) : (
          <div className="board-table rounded-xl">
            <EmptyState icon={<Globe className="h-8 w-8" />} title="No websites yet" description="Add your first WordPress site with its user name and password: the app logs in and syncs its categories." />
          </div>
        )}
      </div>
    </>
  );
}

/** Websites in the New UI: cards, the websites as the Article Queue's list, the chosen website in a panel on the right. */
function WebsiteBoard({ sites, tab, setTab, q, setQ }: { sites: SiteRow[]; tab: SiteTab; setTab: (t: SiteTab) => void; q: string; setQ: (q: string) => void }) {
  const router = useRouter();
  const [chosen, setChosen] = usePersistentState<string | null>('websites-board:chosen', null);
  const shown = useMemo(() => sites.filter((s) => inSiteTab(s, tab) && siteMatches(s, q)), [sites, tab, q]);
  const open = useCallback(
    (s: SiteRow) => {
      startNavigation(`/websites/${s.id}`);
      router.push(`/websites/${s.id}`);
    },
    [router],
  );
  const choose = useCallback((id: string) => setChosen(id), [setChosen]);
  const { box, wide, onKeyDown, rowProps } = useRowChoice(shown, chosen, choose, open);
  const current = shown.find((s) => s.id === chosen) ?? null;
  const signed = sites.filter((s) => s.session === 'ACTIVE').length;
  const drafts = sites.reduce((a, s) => a + s.counts.draft, 0);
  const verified = sites.reduce((a, s) => a + s.verified24h, 0);
  const publish = sites.filter((s) => s.canPublish).length;

  return (
    <BoardSplit label="The chosen website" panel={current ? <SitePanel s={current} onOpen={() => open(current)} /> : <p className="text-muted p-5 text-sm">Choose a website to see it here.</p>}>
      <div className="grid grid-cols-2 gap-3 @min-[680px]:grid-cols-4">
        <SummaryCard compact icon={<Globe className="h-4 w-4 text-[#0a7aff]" aria-hidden />} label="Websites" value={sites.length} hint={`${sites.filter((s) => s.active && !s.paused).length} active`} onClick={() => setTab('all')} active={tab === 'all'} />
        <SummaryCard compact icon={<KeyRound className="h-4 w-4 text-[#30c552]" aria-hidden />} label="Signed in" value={signed} hint={signed === sites.length ? 'All of them' : `${sites.length - signed} need a login`} onClick={() => setTab(signed === sites.length ? 'signed' : 'login')} active={tab === 'signed' || tab === 'login'} tip="WordPress sessions: the app logs in by itself with the saved password; a CAPTCHA or 2-step code opens a window for you" />
        <SummaryCard compact icon={<FileCheck2 className="h-4 w-4 text-[#30c552]" aria-hidden />} label="Drafts" value={drafts} hint={`${verified} verified in 24 h`} href="/history?group=draft" tip="WordPress drafts on all your websites (Article History)" />
        <SummaryCard compact icon={<ShieldCheck className="h-4 w-4 text-[#bf5af2]" aria-hidden />} label="Can publish" value={publish} hint={publish ? 'the others make drafts only' : 'All drafts only'} href="/website-control" tip="Publishing is off unless you allow it on a website's Publishing tab" />
      </div>

      <div ref={box} className="board-table @container overflow-hidden rounded-xl" tabIndex={0} onKeyDown={onKeyDown} aria-label="Websites: arrow keys choose, Enter opens">
        {shown.length === 0 ? (
          <EmptyState
            title={q.trim() ? 'No website matches the search' : `No website in “${SITE_TABS.find((t) => t.id === tab)?.label}”`}
            description={`${plural(sites.length, 'website')} in all.`}
            action={
              <button
                type="button"
                className={buttonClasses('secondary', 'sm')}
                onClick={() => {
                  setTab('all');
                  setQ('');
                }}
              >
                Show all websites
              </button>
            }
          />
        ) : (
          <table className="board-list w-full table-fixed text-[13px]">
            <thead>
              <tr>
                <th className="pl-4">Website</th>
                <th className="hidden w-20 @min-[640px]:table-cell">Language</th>
                <th className="w-32">Sign-in</th>
                <th className="hidden w-20 text-right @min-[520px]:table-cell">Articles</th>
                <th className="hidden w-24 text-right @min-[720px]:table-cell" title="Waiting for you: to review, paused or failed">Needs you</th>
                <th className="hidden w-28 pr-4 @min-[600px]:table-cell">Publishing</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((s) => {
                const st = sessionState(s.session);
                const need = s.counts.review + s.counts.paused + s.counts.failed;
                return (
                  <tr key={s.id} {...rowProps(s)}>
                    <td className="min-w-0 pl-4">
                      <span className="flex min-w-0 items-center gap-2.5">
                        <SiteIcon id={s.id} name={s.name} size="sm" />
                        <span className="min-w-0">
                          <span className="block truncate font-medium">{s.name}</span>
                          <span className="sub block truncate text-xs">
                            {s.publicUrl.replace(/^https?:\/\//, '')}
                            {!s.active ? ' · inactive' : s.paused ? ' · paused' : ''}
                          </span>
                        </span>
                      </span>
                    </td>
                    <td className="hidden @min-[640px]:table-cell">{s.languageLabel}</td>
                    <td>
                      <span className="flex items-center gap-1.5">
                        <StatusDot tone={st.tone} on={wide && s.id === chosen} />
                        <span className="truncate">{st.label}</span>
                      </span>
                    </td>
                    <td className="hidden text-right tabular-nums @min-[520px]:table-cell">{s.articles}</td>
                    <td className="hidden text-right tabular-nums @min-[720px]:table-cell">{need || <span className="sub">–</span>}</td>
                    <td className="hidden pr-4 @min-[600px]:table-cell">{s.canPublish ? <span className="font-medium text-[#ff3b30]">Can publish</span> : <span className="sub">Drafts only</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      <p className="text-muted text-[11px]">Click a website to see it on the right, double-click (or Enter) to open its page.</p>
    </BoardSplit>
  );
}

function SitePanel({ s, onOpen }: { s: SiteRow; onOpen: () => void }) {
  const st = sessionState(s.session);
  const c = s.counts;
  return (
    <div className="flex min-h-full flex-col">
      <div className="flex items-center gap-3 px-4 pt-4">
        <SiteIcon id={s.id} name={s.name} size="md" />
        <div className="min-w-0">
          <PanelHead title={s.name} />
        </div>
      </div>
      <div className="px-4 pt-1">
        <a href={s.publicUrl} target="_blank" rel="noreferrer" className="text-[12.5px] text-[var(--accent)] hover:underline">
          {s.publicUrl.replace(/^https?:\/\//, '')}
        </a>
        <div className="mt-1.5 flex items-center gap-1.5 text-[12.5px]">
          <StatusDot tone={st.tone} />
          {st.label}
          <span className="text-muted">
            · checked <RelativeTime value={s.checkedAt} />
          </span>
        </div>
      </div>
      <PanelFacts
        facts={[
          { label: 'Language', value: `${s.languageLabel} · ${s.targetCountry}` },
          { label: 'Time zone', value: s.timezone },
          { label: 'Categories', value: s.categories },
          { label: 'Editor', value: s.editor ? s.editor.toLowerCase() : 'not detected', tip: 'Detected from the WordPress editor the drafts are made in' },
          { label: 'Publishing', value: s.canPublish ? 'Can publish' : 'Drafts only' },
          { label: 'Verified 24 h', value: s.verified24h, tip: 'Complete drafts read back from WordPress and verified in the last 24 hours' },
        ]}
      />
      <PanelList
        title={`Articles (${s.articles})`}
        items={[
          { key: 'draft', label: 'Drafts in WordPress', value: c.draft, tone: 'green' },
          { key: 'running', label: 'Being written', value: c.running, tone: 'blue' },
          { key: 'queued', label: 'Queued', value: c.queued, tone: 'gray' },
          { key: 'review', label: 'To review or approve', value: c.review, tone: 'orange' },
          { key: 'paused', label: 'Paused: sign-in or limits', value: c.paused, tone: 'orange' },
          { key: 'failed', label: 'Failed', value: c.failed, tone: 'red' },
        ]}
      />
      {!s.active ? <p className="text-muted px-4 pt-3 text-[12px]">Inactive: not offered for new articles.</p> : s.paused ? <p className="px-4 pt-3 text-[12px] text-[#c27c00]">Paused: its articles stay queued until you resume it.</p> : null}
      <div className="flex-1" />
      <PanelFoot>
        <button type="button" className={buttonClasses('primary', 'sm')} onClick={onOpen}>
          <SquareArrowOutUpRight className="h-3.5 w-3.5" /> Open website
        </button>
        <Link className={buttonClasses('secondary', 'sm')} href={`/queue?website=${s.id}`}>
          Its articles
        </Link>
        <a className={buttonClasses('ghost', 'sm')} href={s.adminUrl} target="_blank" rel="noreferrer" title="Opens WordPress in your browser (you log in there yourself)">
          <ExternalLink className="h-3.5 w-3.5" /> WordPress
        </a>
      </PanelFoot>
    </div>
  );
}
