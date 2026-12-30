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
    // A website's page links to its drafts here (/history?website=…&group=draft): the board starts on that website.
    expect(page).toMatch(/<QueueViews legacy=\{legacy\} board=\{\{ websites, initialGroup: group, initialWebsite: sp\.website, initialQuery: sp\.q, mode: 'history' \}\} \/>/);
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
    const k = { id: 'k', keyword: 'zendaya', language: 'en' as const, kind: 'PERSON' as const, sure: true, checking: false, unsure: false, secondaryKeywords: [], title: null, relatedDetails: null, source: 'MANUAL' as const, createdAt: '2026-12-29T20:08:00Z', usedOn: [], germanSite: false };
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

describe('batch 3: Websites, a website, Website Control, Plugins, Writers', async () => {
  const site = await import('../../app/(dashboard)/websites/site-view');
  const control = await import('../../app/(dashboard)/website-control/board');
  const writers = await import('../../app/(dashboard)/writers/board');
  const plugins = await import('../../app/(dashboard)/plugins/installer');
  const { LinkTabs } = await import('@/components/board-layout');
  const counts = { queued: 0, running: 0, review: 0, paused: 0, draft: 0, failed: 0, cancelled: 0 };

  it('Websites: the sign-in state, the tabs, the search and the line', () => {
    const row = (name: string, session: string, more: Partial<import('../../app/(dashboard)/websites/site-view').SiteRow> = {}) => ({ id: name, name, publicUrl: `https://${name.toLowerCase()}.example`, adminUrl: '', language: 'en', languageLabel: 'English', timezone: 'UTC', targetCountry: 'United States', editor: null, canPublish: false, active: true, paused: false, session, checkedAt: null, categories: 0, articles: 0, counts, verified24h: 0, ...more });
    const sites = [row('Easy', 'ACTIVE'), row('Gossip', 'ACTIVE', { canPublish: true }), row('Pair', 'UNKNOWN'), row('Tech', 'LOGIN_REQUIRED', { paused: true })];
    expect(site.sessionState('ACTIVE')).toEqual({ label: 'Signed in', tone: 'green' });
    expect(site.sessionState('LOGIN_REQUIRED').tone).toBe('orange');
    expect(site.sessionState('ERROR').tone).toBe('red');
    expect(site.sessionState('UNKNOWN')).toEqual({ label: 'Not checked', tone: 'gray' });
    expect(sites.filter((s) => site.inSiteTab(s, 'signed')).map((s) => s.name)).toEqual(['Easy', 'Gossip']);
    expect(sites.filter((s) => site.inSiteTab(s, 'login')).map((s) => s.name)).toEqual(['Pair', 'Tech']);
    expect(sites.filter((s) => site.inSiteTab(s, 'paused')).map((s) => s.name)).toEqual(['Tech']);
    expect(site.siteMatches(sites[3], 'TECH.ex')).toBe(true);
    expect(site.siteMatches(sites[3], 'gossip')).toBe(false);
    expect(site.sitesLine(sites)).toBe('4 websites · 2 signed in · 2 need a login · 1 can publish');
    expect(site.sitesLine(sites.slice(0, 1))).toBe('1 website · 1 signed in · all drafts only');
  });

  it('Website Control: health and session words, tabs and the line', () => {
    const w = (name: string, overall: string, more: Record<string, unknown> = {}) => ({ id: name, name, paused: false, active: true, canPublish: false, health: { overall, reason: null }, ...more }) as unknown as import('../../app/(dashboard)/website-control/board').Row;
    const rows = [w('A', 'OK'), w('B', 'WARN'), w('C', 'FAIL', { paused: true }), w('D', 'UNKNOWN', { canPublish: true })];
    expect(control.healthState('FAIL')).toEqual({ label: 'Failing', tone: 'red' });
    expect(control.healthState('SOMETHING')).toEqual({ label: 'No data', tone: 'gray' });
    expect(control.sessionWord('LOGIN_REQUIRED').tone).toBe('red');
    expect(control.sessionWord('NO PROFILE').label).toBe('No profile yet');
    expect(rows.filter((r) => control.inControlTab(r, 'attention')).map((r) => r.name)).toEqual(['B', 'C']);
    expect(rows.filter((r) => control.inControlTab(r, 'paused')).map((r) => r.name)).toEqual(['C']);
    expect(control.controlLine(rows)).toBe('4 websites · 1 paused · 2 need attention · 1 may publish');
    expect(control.controlLine(rows.slice(0, 1))).toBe('1 website · all healthy · drafts only');
  });

  it('Writers: the tabs, the status and the line', () => {
    const w = (name: string, own: boolean, status: 'ACTIVE' | 'DRAFT' | 'ARCHIVED' = 'ACTIVE') => ({ id: name, name, description: '', person: true, status, own, articles: 0, test: null, highlights: [], stages: [], canStart: true, updatedAt: null });
    const rows = [w('Celebrity', false), w('Tigram', false), w('Mine', true), w('Draft one', true, 'DRAFT'), w('Old', true, 'ARCHIVED')];
    expect(rows.filter((r) => writers.inWriterTab(r, 'own')).map((r) => r.name)).toEqual(['Mine', 'Draft one', 'Old']);
    expect(rows.filter((r) => writers.inWriterTab(r, 'builtin')).map((r) => r.name)).toEqual(['Celebrity', 'Tigram']);
    expect(writers.writerStatus('DRAFT')).toMatchObject({ label: 'Draft', tone: 'orange' });
    expect(writers.writersLine(rows)).toBe('2 built-in writers · 3 of your own (1 active, 1 draft)');
    expect(writers.writersLine(rows.slice(0, 2))).toBe('2 built-in writers · none of your own yet');
  });

  it('Plugins: the installs by result', () => {
    const r = (status: string) => ({ status }) as import('@/lib/plugins/service').InstallRow;
    const rows = [r('ACTIVE'), r('ACTIVE'), r('INSTALLED'), r('FAILED'), r('QUEUED'), r('RUNNING')];
    expect(plugins.installCounts(rows)).toEqual({ total: 6, active: 2, installed: 1, failed: 1, working: 2 });
    expect(plugins.pluginsLine(rows)).toBe('6 installs · 2 active · 1 not activated · 1 failed · 2 working');
    expect(plugins.pluginsLine([])).toBe('No plugin installed yet');
  });

  it('a page’s sections as the tab strip: links, the chosen one readable above the highlight', () => {
    const html = renderToStaticMarkup(createElement(LinkTabs, { label: 'Website sections', active: 'health', tabs: [{ id: 'session', label: 'Session', href: '/w?tab=session' }, { id: 'health', label: 'Health', href: '/w?tab=health' }] }));
    expect(html).toContain('role="navigation" aria-label="Website sections"');
    const links = [...html.matchAll(/<a [^>]*>/g)].map((m) => m[0]);
    expect(links).toHaveLength(2);
    expect(links.find((l) => l.includes('href="/w?tab=health"'))).toContain('aria-current="page"');
    expect(links.find((l) => l.includes('href="/w?tab=session"'))).not.toContain('aria-current');
    const css = read('app/globals.css');
    expect(css).toMatch(/\.ui-new \.segmented-live \[role='tab'\],\s*\.ui-new \.segmented-live a\s*\{\s*position: relative;\s*z-index: 1;/);
    // A link to a part of the page stops below the title bar and the page's bar.
    expect(css).toMatch(/\.ui-new\s*\{\s*scroll-padding-top: calc\(52px \+ var\(--page-bar, 3\.5rem\) \+ 1rem\);/);
  });

  it('Legacy keeps these pages as they were', () => {
    expect(read('app/(dashboard)/websites/board.tsx')).toContain('<div className="legacy-only">{children}</div>');
    const page = read('app/(dashboard)/websites/[id]/page.tsx');
    expect(page).toContain('<div className="legacy-only">\n      <PageHeader');
    expect(page).toContain('<div className="legacy-only">\n      <nav aria-label="Website sections"');
    expect(read('app/(dashboard)/website-control/control.tsx')).toContain('<div className="legacy-only">\n        <div className="space-y-6">');
    expect(read('app/(dashboard)/writers/board.tsx')).toContain('<div className="legacy-only">{children}</div>');
    expect(read('app/(dashboard)/writers/page.tsx')).toMatch(/<span className="legacy-only">\s*<LinkButton href="\/single-article">Write a single article<\/LinkButton>/);
    expect(read('app/(dashboard)/writers/[key]/builder.tsx')).toContain('<div className="legacy-only">\n      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">');
  });
});

describe('batch 4: Workflow, Calendar, Search Performance, Content Refresh, Update to Latest, editorial tools', async () => {
  const queue = await import('@/lib/workflow/queue-view');
  const calendar = await import('../../app/(dashboard)/calendar/calendar');
  const search = await import('../../app/(dashboard)/search-performance/search');
  const refresh = await import('../../app/(dashboard)/content-refresh/refresh');
  const posts = await import('../../app/(dashboard)/update-posts/posts');
  const lines = await import('@/lib/editorial/lines');
  const { SummaryCard } = await import('@/components/summary-card');

  it('Workflow: the line says what the queue will do', () => {
    expect(queue.workflowLine({ site: 'Easy Vibes', active: true, canPublish: false, nextSlot: '30 Dec, 9:00 pm PK', counts: { WAITING: 4, FAILED: 1 } })).toBe('Easy Vibes · workflow on · drafts only · next slot 30 Dec, 9:00 pm PK · 5 keywords · 4 waiting · 1 failed');
    expect(queue.workflowLine({ site: 'Tech', active: false, canPublish: true, nextSlot: null, counts: {} })).toBe('Tech · workflow off · may publish (scheduler only) · no keywords yet');
    const src = read('app/(dashboard)/workflow/workflow.tsx');
    // The cards set the same status filter as the chips; Legacy keeps its chip row.
    expect(src).toContain("onClick={() => setStatuses(filterIs(['FAILED']) ? [] : ['FAILED'])}");
    expect(src).toContain('<div className="legacy-only">\n      <div className="mb-6 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">');
  });

  it('Calendar: slots by state; the controls move to the bar', () => {
    const e = (status: string) => ({ status });
    expect(calendar.slotCounts(['FREE', 'FREE', 'WAITING', 'SCHEDULED', 'PUBLISHED', 'INDEXED', 'DONE', 'FAILED', 'SKIPPED'].map(e))).toEqual({ reserved: 7, free: 2, coming: 2, done: 3, failed: 1 });
    const src = read('app/(dashboard)/calendar/calendar.tsx');
    expect(src).toContain('newOnlyActions');
    // Legacy keeps its control card; inside space-y a display:contents wrapper loses the gap, so the card keeps its own.
    expect(src).toContain('<div className="legacy-only">\n      <Card padded className="mb-4">');
    expect(src).toContain('href={`/workflow?site=${failedSite}&status=FAILED`}');
  });

  it('Search Performance: the line and the cards use only stored data', () => {
    const site = { id: 's', name: 'Easy Vibes' };
    expect(search.searchLine(null)).toBe('Loading…');
    expect(search.searchLine({ state: 'NOT_CONNECTED', site, property: null })).toBe('Easy Vibes · no Search Console property yet');
    expect(search.searchLine({ state: 'NO_DATA', site, property: 'sc-domain:easy.example' })).toBe('Easy Vibes · sc-domain:easy.example · nothing synced or imported yet');
    expect(search.searchLine({ state: 'DATA', site, property: 'sc-domain:easy.example', pagesReport: { start: '', end: '', compare: false, capped: false, live: true }, trend: { latest: '2026-12-28', trends: [] } })).toBe('Easy Vibes · sc-domain:easy.example · live from Search Console · data up to 2026-12-28');
    const t = (days: number) => ({ days, current: { days, start: '', end: '', covered: days, clicks: days, impressions: 0, ctr: null, position: null }, previous: null, clicksChangePct: null, impressionsChangePct: null });
    expect(search.cardTrend([t(7), t(28), t(90)])?.days).toBe(28);
    expect(search.cardTrend([t(7)])?.days).toBe(7);
    expect(search.cardTrend([])).toBeNull();
    expect(read('app/(dashboard)/search-performance/search.tsx')).toContain('<div className="legacy-only">\n      <div className="mb-6 flex flex-wrap items-center gap-3">');
  });

  it('Content Refresh: reason cards and the line', () => {
    const r = (codes: string[], more: { live?: boolean; rev?: string } = {}) => ({ reasons: codes.map((code) => ({ code })), live: more.live ?? false, revisions: more.rev ? [{ status: more.rev }] : [] });
    expect(refresh.hasReason(r(['BROKEN_LINK', 'AGE']), 'links')).toBe(true);
    expect(refresh.hasReason(r(['ZERO_IMPRESSIONS']), 'traffic')).toBe(true);
    expect(refresh.hasReason(r(['AGE']), 'year')).toBe(false);
    expect(refresh.refreshLine(null, '')).toBe('Loading…');
    expect(refresh.refreshLine([r([], { live: true, rev: 'PROPOSED' }), r([])], '')).toBe('2 articles · needs attention · 1 live · 1 revision to review');
    expect(refresh.refreshLine([], 'APPLIED')).toBe('0 articles · applied');
    expect(read('app/(dashboard)/content-refresh/refresh.tsx')).toContain('<div className="legacy-only">\n        <div className="mb-4 flex flex-wrap items-center gap-2">');
  });

  it('Update to Latest: the line and the state cards', () => {
    const states = { all: 10, none: 6, working: 1, ready: 2, updated: 1, 'no-change': 0, attention: 0, closed: 0 };
    expect(posts.updateLine(undefined, null)).toBe('No website yet');
    expect(posts.updateLine('Easy', null)).toBe('Easy · loading…');
    expect(posts.updateLine('Easy', { all: 0, facets: { states, years: [], categories: [] }, lastImport: null })).toBe('Easy · no posts read from WordPress yet');
    expect(posts.updateLine('Easy', { all: 10, facets: { states, years: [], categories: [] }, lastImport: null })).toBe('Easy · 10 posts read · 1 in progress · 2 ready for your approval · 1 updated');
    expect(read('app/(dashboard)/update-posts/posts.tsx')).toContain("onClick: () => change({ state: view.state === state ? '' : state })");
  });

  it('editorial tools: each page’s line', () => {
    expect(lines.humanizerLine({ total: 0, working: 0, toCompare: 0, applied: 0, failed: 0 })).toBe('No humanizer run yet');
    expect(lines.humanizerLine({ total: 9, working: 1, toCompare: 3, applied: 4, failed: 1 })).toBe('9 runs · 1 working · 3 ready to compare · 4 applied · 1 failed');
    expect(lines.plagiarismLine({ total: 1, running: 0, finished: 1, failed: 0 })).toBe('1 check · 1 finished');
    expect(lines.evidenceLine({ claims: 40, articles: 5, verified: 30, toDecide: 2 })).toBe('40 claims in 5 articles · 30 verified · 2 contradicted or disputed for you to decide');
    expect(lines.evidenceLine({ claims: 1, articles: 1, verified: 1, toDecide: 0 })).toBe('1 claim in 1 article · 1 verified · none waiting for you');
    expect(lines.duplicatesLine({ toReview: 0, high: 0, kept: 0 })).toBe('No overlap to review');
    expect(lines.duplicatesLine({ toReview: 3, high: 1, kept: 2 })).toBe('3 articles to review · 1 with high overlap · 2 kept by you');
    for (const page of ['humanizer', 'plagiarism', 'research-evidence', 'duplicates', 'editorial']) expect(read(`app/(dashboard)/${page}/page.tsx`)).toContain("export const dynamic = 'force-dynamic';");
  });

  it('a card with only a number is not a button', () => {
    const html = renderToStaticMarkup(createElement(SummaryCard, { icon: null, label: 'Clicks', value: 12, hint: null }));
    expect(html.startsWith('<div')).toBe(true);
    expect(html).toContain('board-card-still');
    expect(html).not.toContain('<button');
    expect(renderToStaticMarkup(createElement(SummaryCard, { icon: null, label: 'Waiting', value: 1, hint: null, onClick: () => undefined }))).toContain('<button');
  });
});

describe('batch 5: an article, Logs, Diagnostics, Recovery, Productivity, Setup, Prompts', async () => {
  const lines = await import('@/lib/page-lines');
  const { articleLine } = await import('@/lib/tasks/board-view');

  it('each page’s line says what it counts, and nothing it does not', () => {
    expect(articleLine({ status: 'WRITING_ARTICLE', writer: 'Safe Bio Writer', website: 'Easy Vibes', language: 'English', percent: 40 })).toBe('Running · Safe Bio Writer · Easy Vibes · English · 40%');
    expect(articleLine({ status: 'DRAFT_CREATED', writer: 'Tigram', website: 'Tech', language: 'German', percent: 100, wpPostId: 812 })).toBe('Draft ready · Tigram · Tech · German · 100% · WordPress draft #812');
    expect(lines.logsLine({ total: 0, error: 0, warn: 0 })).toBe('No entries in the last 24 hours');
    expect(lines.logsLine({ total: 1200, error: 3, warn: 1 })).toBe('1,200 entries in the last 24 hours · 3 errors · 1 warning');
    expect(lines.logsLine({ total: 5, error: 0, warn: 0 })).toBe('5 entries in the last 24 hours · no errors');
    expect(lines.diagnosticsLine({ worker: 'online', extension: 'connected', jobs: 2, errors: 0 })).toBe('Worker online · ChatGPT extension connected · 2 jobs queued or running');
    expect(lines.diagnosticsLine({ worker: 'stale', extension: 'never', jobs: 0, errors: 4 })).toBe('Worker not responding · ChatGPT extension never connected · queue empty · 4 recent errors');
    expect(lines.recoveryLine({ open: 0, stalled: 0, expired: 0, backups: 3 })).toBe('Nothing to recover · 3 backups');
    expect(lines.recoveryLine({ open: 1, stalled: 2, expired: 0, backups: 1 })).toBe('1 open incident · 2 slow articles · 1 backup');
    expect(lines.productivityLine({ hour: 4, target: 12, week: 80, claim: 'FAIL' })).toBe('4 of 12 verified drafts in the last hour · 80 in 7 days · target not met');
    expect(lines.productivityLine({ hour: 0, target: 12, week: 0, claim: 'NO_WORK' })).toBe('0 of 12 verified drafts in the last hour · 0 in 7 days · no work to measure');
    expect(lines.setupLine({ done: 2, total: 5, complete: false })).toBe('2 of 5 steps done · 3 steps to go');
    expect(lines.setupLine({ done: 5, total: 5, complete: true })).toBe('All 5 steps done');
    expect(lines.promptsLine({ total: 30, customized: 0 })).toBe('30 prompts · all as shipped');
    expect(lines.promptsLine({ total: 30, customized: 2 })).toBe('30 prompts · 2 changed by you');
  });

  it('the pages wire them in; Setup’s line follows the checklist as it refreshes', () => {
    expect(read('src/components/setup-checklist.tsx')).toContain('{header ? <PageHeader title={header.title} description={header.description} line={setupLine(s)} /> : null}');
    const logs = read('app/(dashboard)/logs/page.tsx');
    expect(logs).toContain('line={logsLine(day24)}');
    expect(logs).toContain('<LinkTabs label="Log level"');
    // The level tabs keep the other filters.
    expect(logs).toContain("...(category ? { category } : {}), ...(q ? { q } : {}), ...(taskId ? { taskId } : {})");
    const recovery = read('app/(dashboard)/recovery/page.tsx');
    for (const id of ['recovery-incidents', 'recovery-stalled', 'recovery-leases', 'recovery-backups']) {
      expect(recovery).toContain(`href="#${id}"`);
      expect(recovery).toContain(`id="${id}"`);
    }
    expect(read('app/(dashboard)/diagnostics/page.tsx')).toContain("['WAITING', 'ACTIVE'].includes(c.status)");
    expect(read('app/(dashboard)/articles/[id]/view.tsx')).toContain('<StatusDot tone={boardStatus(task.status).tone} />');
  });
});
