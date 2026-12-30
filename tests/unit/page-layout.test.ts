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
