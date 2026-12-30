import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PageHeader } from '@/components/ui';
import { QueueBoardSkeleton } from '@/components/queue-board';
import { exportHref } from '@/lib/tasks/board-view';

/**
 * Owner request 2026-12-30 (“har page ka ui set krde”, answered “Full mockup style”): every page in the New UI gets the
 * Article Queue mockup's slim top bar, and Overview and Article History its cards and list. Legacy stays as it was.
 */
const root = path.resolve(__dirname, '../..');
const read = (file: string) => readFileSync(path.join(root, file), 'utf8');

describe('every page’s top bar', () => {
  it('renders the same heading, description and buttons as before, with the classes the New UI bar is drawn from', () => {
    const html = renderToStaticMarkup(createElement(PageHeader, { title: 'Keywords', description: 'Your keyword library.', actions: createElement('button', { type: 'button' }, 'Add keywords') }));
    // Legacy draws these exactly as before: the classes it already had are all still there.
    expect(html).toMatch(/<h1 class="page-title text-2xl font-semibold tracking-tight">Keywords<\/h1>/);
    expect(html).toMatch(/<p class="page-desc text-muted mt-1 max-w-3xl text-sm">Your keyword library\.<\/p>/);
    expect(html).toContain('class="page-header mb-6 flex flex-wrap items-start justify-between gap-4"');
    expect(html).toContain('class="page-actions flex flex-wrap items-center gap-2"');
    expect(html).toContain('Add keywords</button>');
    // No live line: no line and no (i) button.
    expect(html).not.toContain('page-line');
    expect(html).not.toContain('page-info');
  });

  it('with a live line: the New UI shows the line, and the (i) button shows the description', () => {
    const html = renderToStaticMarkup(createElement(PageHeader, { title: 'Overview', description: 'Your articles at a glance.', line: '11 articles · 1 running' }));
    expect(html).toContain('page-header mb-6 flex flex-wrap items-start justify-between gap-4 has-line');
    expect(html).toContain('<p class="page-line">11 articles · 1 running</p>');
    expect(html).toMatch(/<span class="new-only"><button type="button" class="page-info" aria-expanded="false" aria-label="What this page does"/);
    expect(html).toContain('Your articles at a glance.');
  });

  it('the line and the (i) button never show in Legacy, and the bar sticks only where it fits', () => {
    const css = read('app/globals.css');
    const marker = css.indexOf('New UI (owner request 2026-12-13');
    expect(marker).toBeGreaterThan(0);
    // Before the New UI part (so for both looks): the line is hidden; .new-only hides the (i) button.
    expect(css.slice(0, marker)).toMatch(/\.page-line\s*\{\s*display:\s*none;\s*\}/);
    expect(css.slice(marker)).toMatch(/\.ui-new \.page-header \.page-line\s*\{[^}]*display:\s*block/);
    // Sticky under the 52 px title bar from 768 px up; a narrow window scrolls it away.
    expect(css).toMatch(/\.ui-new \.page-header\s*\{\s*position:\s*relative;/);
    expect(css).toMatch(/@media \(min-width: 768px\)\s*\{\s*\.ui-new \.page-header\s*\{\s*position:\s*sticky;\s*top:\s*52px;/);
  });
});

describe('Overview and Article History in the New UI', () => {
  it('Overview: the New UI view and the Legacy view are both rendered, each shown only in its own look', () => {
    const page = read('app/(dashboard)/page.tsx');
    expect(page).toMatch(/<div className="new-only">\s*<OverviewBoard /);
    expect(page).toContain('<div className="legacy-only">');
    // Its cards are the Article Queue's (one shared component).
    expect(page).toContain("import { SummaryCard } from '@/components/summary-card';");
    expect(read('src/components/queue-board.tsx')).toContain("import { SummaryCard } from './summary-card';");
  });

  it('Article History: Legacy keeps its list; the New UI shows the board in history mode', () => {
    const page = read('app/(dashboard)/history/page.tsx');
    expect(page).toContain('<TaskTable storageKey="history" mode="history"');
    expect(page).toMatch(/<QueueViews legacy=\{legacy\} board=\{\{ websites, initialGroup: group, initialQuery: sp\.q, mode: 'history' \}\} \/>/);
    // Its own saved filters, page and page size: choosing a filter in one never changes the other.
    const board = read('src/components/queue-board.tsx');
    expect(board).toContain("const store = history ? 'history-board' : 'queue-board';");
    expect(board).toContain("usePageSize(history ? 'tasks-board-history' : 'tasks-board', 20)");
  });

  it('the loading outline shows the right title', () => {
    expect(renderToStaticMarkup(createElement(QueueBoardSkeleton, { title: 'Article History' }))).toContain('>Article History</div>');
    expect(renderToStaticMarkup(createElement(QueueBoardSkeleton))).toContain('>Article Queue</div>');
  });

  it('Export CSV keeps every filter and drops the board’s paging', () => {
    const href = exportHref('view=board&group=failed&sort=created&dir=desc&limit=20&offset=40&websiteId=abc&moduleKey=tigram-writer&q=zendaya&from=2026-12-01T00%3A00%3A00.000Z');
    const url = new URL(href, 'http://127.0.0.1');
    expect(url.pathname).toBe('/api/tasks/export');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      group: 'failed',
      sort: 'created',
      dir: 'desc',
      websiteId: 'abc',
      moduleKey: 'tigram-writer',
      q: 'zendaya',
      from: '2026-12-01T00:00:00.000Z',
    });
  });
});

describe('batch 2: Bulk Campaigns, a campaign, Keywords, Single Article', async () => {
  const { campaignStatus, campaignsLine, inTab, matches, needsYou } = await import('../../app/(dashboard)/campaigns/board');
  const { checkState, keywordsLine } = await import('../../app/(dashboard)/keywords/board');
  const { SummaryCard } = await import('@/components/summary-card');
  const progress = { queued: 0, running: 0, review: 0, drafts: 0, failed: 0, cancelled: 0, waiting: 0 };
  const campaign = (status: string, p: Partial<typeof progress> = {}, name = 'Easy Vibes — 5 rows') => ({ id: status, name, status, message: null, createdAt: '2026-12-13T16:43:00Z', websiteId: 'w1', website: { name: 'Easy Vibes' }, _count: { rows: 5 }, progress: { ...progress, ...p } });

  it('campaign tabs: Active (also paused), Needs You (an article waits for the owner), Finished (done or cancelled)', () => {
    const rows = [campaign('QUEUEING'), campaign('ACTIVE', { review: 1 }), campaign('PAUSED', { waiting: 2 }), campaign('COMPLETED', { drafts: 5, failed: 1 }), campaign('CANCELLED')];
    const ids = (tab: 'all' | 'active' | 'needs' | 'done') => rows.filter((c) => inTab(c, tab)).map((c) => c.status);
    expect(ids('all')).toHaveLength(5);
    expect(ids('active')).toEqual(['QUEUEING', 'ACTIVE', 'PAUSED']);
    expect(ids('needs')).toEqual(['ACTIVE', 'PAUSED', 'COMPLETED']);
    expect(ids('done')).toEqual(['COMPLETED', 'CANCELLED']);
    expect(needsYou(rows[3])).toBe(1);
    expect(campaignsLine(rows)).toBe('5 campaigns · 3 active · 5 drafts · 4 need you');
    expect(campaignsLine([campaign('ACTIVE')])).toBe('1 campaign · 1 active · 0 drafts');
    expect(campaignStatus('QUEUEING')).toEqual({ label: 'Adding rows', tone: 'blue' });
    expect(campaignStatus('SOMETHING_NEW').tone).toBe('gray');
  });

  it('the campaign search looks at the name and the website', () => {
    const c = campaign('ACTIVE', {}, 'Celebrity batch');
    expect(matches(c, '')).toBe(true);
    expect(matches(c, '  BATCH ')).toBe(true);
    expect(matches(c, 'easy vib')).toBe(true);
    expect(matches(c, 'gossip')).toBe(false);
  });

  it('a keyword’s check: checking, unsure, not checked yet or confirmed; the page line counts what matters', () => {
    const k = { id: 'k', keyword: 'zendaya', language: 'en' as const, kind: 'PERSON' as const, sure: true, checking: false, unsure: false, secondaryKeywords: [], title: null, relatedDetails: null, source: 'MANUAL' as const, createdAt: '2026-12-29T20:08:00Z', usedOn: [] };
    expect(checkState(k)).toMatchObject({ label: 'Confirmed', tone: 'green' });
    expect(checkState({ ...k, sure: false })).toMatchObject({ label: 'Not checked yet', tone: 'gray' });
    expect(checkState({ ...k, sure: false, unsure: true })).toMatchObject({ label: 'Unsure: set it', tone: 'red' });
    expect(checkState({ ...k, sure: false, checking: true })).toMatchObject({ label: 'Checking', tone: 'blue' });
    const data = { rows: [], total: 18, counts: { all: 18, unused: null, used: null }, fetched: 0, checking: 4, unsure: 0 };
    expect(keywordsLine(null, false)).toBe('Loading…');
    expect(keywordsLine(data, false)).toBe('18 keywords · 4 being checked');
    expect(keywordsLine({ ...data, counts: { all: 6, unused: 3, used: 3 }, unsure: 2 }, true)).toBe('6 keywords match · 4 being checked · 2 to set');
  });

  it('an action card shows its sign instead of a number', () => {
    const html = renderToStaticMarkup(createElement(SummaryCard, { icon: null, label: 'Suggest', value: undefined, hint: 'Random unused keywords for a website', display: createElement('b', null, '→') }));
    expect(html).toContain('<b>→</b>');
    expect(html).not.toContain('–');
    expect(renderToStaticMarkup(createElement(SummaryCard, { icon: null, label: 'Drafts', value: 5, hint: null }))).toContain('<span class="count-tick">5</span>');
  });

  it('what sticks while a page scrolls stays under the New UI bar', () => {
    const css = read('app/globals.css');
    expect(css).toMatch(/@media \(min-width: 768px\)\s*\{\s*\.ui-new \.below-bar\s*\{\s*top:\s*calc\(52px \+ var\(--page-bar, 3\.5rem\) \+ 1rem\);/);
    for (const file of ['app/(dashboard)/single-article/form.tsx', 'app/(dashboard)/settings/settings-form.tsx', 'app/(dashboard)/image-templates/designer.tsx', 'src/components/board-layout.tsx']) expect(read(file)).toContain('below-bar');
    // The bar reports its own height (a page can have one header per look; only the shown one has a height).
    expect(read('src/components/page-heading.tsx')).toContain("if (bar.offsetHeight) root.style.setProperty('--page-bar', `${bar.offsetHeight}px`);");
  });

  it('Legacy keeps these pages as they were', () => {
    const campaigns = read('app/(dashboard)/campaigns/list.tsx');
    expect(campaigns).toContain('<div className="legacy-only">\n        <CampaignList rows={rows} />');
    const campaignPage = read('app/(dashboard)/campaigns/[id]/detail.tsx');
    expect(campaignPage).toContain('<PageHeader title="Campaign" description={back} />');
    expect(campaignPage).toMatch(/\{look === 'new' \? \(\s*<div className="space-y-3">/);
    const keywords = read('app/(dashboard)/keywords/library.tsx');
    expect(keywords).toContain('<div className="legacy-only">\n        <div className="space-y-6">');
    expect(keywords).toContain("{addForm('')}");
    expect(keywords).toContain("{suggestForm('')}");
    // Its bar's buttons exist only in the New UI: Legacy's header has no buttons area, as before.
    expect(keywords).toMatch(/line=\{keywordsLine\(data, filtered\)\}\s*newOnlyActions/);
    const html = renderToStaticMarkup(createElement(PageHeader, { title: 'Keywords', newOnlyActions: true, actions: createElement('button', { type: 'button' }, 'Add keywords') }));
    expect(html).toContain('class="page-actions flex flex-wrap items-center gap-2 new-only-actions"');
    const css = read('app/globals.css');
    const marker = css.indexOf('New UI (owner request 2026-12-13');
    expect(css.slice(0, marker)).toMatch(/\.page-actions\.new-only-actions\s*\{\s*display:\s*none;/);
    expect(css.slice(marker)).toMatch(/\.ui-new \.page-header \.page-actions\.new-only-actions\s*\{\s*display:\s*flex;/);
  });

  it('setting one keyword from the panel leaves the ticked keywords alone', () => {
    expect(read('app/(dashboard)/keywords/library.tsx')).toContain('setSelected((s) => (ids.length === s.size && ids.every((id) => s.has(id)) ? new Set() : s));');
  });
});
