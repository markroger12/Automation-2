import { describe, expect, it } from 'vitest';
import { answerHtml, editablePost, isLinkLine, rebuildFromHtml, rebuildPost } from '@/lib/posts/editable';
import { parseLinkProposals, parseUpdateAnswer } from '@/lib/posts/answer';
import { checkUpdate } from '@/lib/posts/checks';
import { linksChanged, updatePostLinks, type LinkChecker, type LinkUpdateInput, type Probe } from '@/lib/posts/links';
import { externalLinkList } from '@/wordpress/post-updates';
import type { TargetLike } from '@/lib/links/internal';

/**
 * “Update to latest”, the links (owner request 2026-12-05: “update the external links and the internal links
 * too. Keep the previous article's ones exactly as they are. Add 1 to 2 more internal links on any word of the article”).
 */
const SITE = 'https://celebs.example';
const PREVIOUS = `<!-- wp:paragraph -->
<p><strong>Also read:</strong> <a href="https://celebs.example/anna-berg-net-worth/">Anna Berg Net Worth 2025</a></p>
<!-- /wp:paragraph -->`;
const para = (html: string) => `<!-- wp:paragraph -->\n<p>${html}</p>\n<!-- /wp:paragraph -->`;
const POST = [
  para('Sarah Jones is an American actress. She is 34 years old and lives in <a href="https://old.example/la">Los Angeles</a> with her husband Mike Ross.'),
  '<!-- wp:heading -->\n<h2 class="wp-block-heading">Career</h2>\n<!-- /wp:heading -->',
  para('She studied at <a href="https://www.juilliard.example/">Juilliard</a> and first worked with Lena Fox and Tom Hale on stage. Her profile is on <a href="https://celebs.example/old-profile/">our profile page</a>.'),
  para('<strong>Read also:</strong> <a href="https://celebs.example/mike-ross-biography/">Mike Ross Biography</a>'),
  para('She married Mike Ross in 2019. Their friends Lena Fox and Tom Hale were at the wedding, and the couple lives in California.'),
  PREVIOUS,
].join('\n\n');

describe('the internal-link lines (“Also read”)', () => {
  it('are recognised: a short label and one link to the same website; sentences and other websites are not', () => {
    expect(isLinkLine('<p><strong>Also read:</strong> <a href="https://celebs.example/x/">X</a></p>', SITE)).toBe(true);
    expect(isLinkLine('<p><b>Das könnte Ihnen gefallen:</b> <a href="https://www.celebs.example/x/">X</a></p>', SITE)).toBe(true);
    expect(isLinkLine('<p>Also Read <a href="/x/">X</a></p>', SITE)).toBe(true);
    expect(isLinkLine('<p>Weiterlesen: <a href="https://celebs.example/x/">X</a>.</p>', SITE)).toBe(true);
    expect(isLinkLine('<p data-bas-internal-link="1"><strong>Mehr</strong> <a href="https://celebs.example/x/">X</a></p>', SITE)).toBe(true);
    expect(isLinkLine('<p><a href="https://celebs.example/x/">Previous: X</a></p>', SITE)).toBe(true);
    expect(isLinkLine('<p><strong>Source:</strong> <a href="https://other.example/x/">X</a></p>', SITE)).toBe(false);
    expect(isLinkLine('<p>She was born in <a href="https://celebs.example/x/">Berlin</a> in 1990.</p>', SITE)).toBe(false);
    expect(isLinkLine('<p>Also read: <a href="https://celebs.example/x/">X</a> and <a href="https://celebs.example/y/">Y</a></p>', SITE)).toBe(false);
    expect(isLinkLine('<p>This is a long introduction that ends with a colon after many words: <a href="https://celebs.example/x/">X</a></p>', SITE)).toBe(false);
  });

  it('the previous-article line at the end is never given to ChatGPT and comes back exactly, still last', () => {
    const e = editablePost(POST, { siteUrl: SITE, lineLabel: 'Also read:' });
    expect(e.tail).toEqual([PREVIOUS]);
    expect(e.markdown).not.toContain('Anna Berg');
    // The related line in the middle is a kept part: ChatGPT keeps its mark where it is.
    expect(e.markdown).not.toContain('Mike Ross Biography');
    expect(e.keeps.map((k) => k.what)).toEqual(['internal-link line']);
    expect(e.lineLinks.map((l) => l.anchor)).toEqual(['Mike Ross Biography', 'Anna Berg Net Worth 2025']);
    // ChatGPT adds a section at the end: the line still closes the post.
    const answer = `${e.markdown}\n\n## Latest News\n\nIn 2026 she started a new series.`;
    const out = rebuildPost(answer, e).raw;
    expect(out.endsWith(PREVIOUS)).toBe(true);
    expect(out.indexOf('Latest News')).toBeLessThan(out.indexOf('Anna Berg'));
    expect(out).toContain(para('<strong>Read also:</strong> <a href="https://celebs.example/mike-ross-biography/">Mike Ross Biography</a>'));
  });

  it('a classic-editor line is kept as it was written (no paragraph tags added)', () => {
    const raw = 'Sarah Jones is an actress from New York who works in film and television.\n\n<strong>Also read:</strong> <a href="https://celebs.example/anna/">Anna</a>';
    const e = editablePost(raw, { siteUrl: SITE });
    expect(e.tail).toEqual(['<strong>Also read:</strong> <a href="https://celebs.example/anna/">Anna</a>']);
    // The text comes back as paragraphs (as every classic post does); the line after it, exactly as written.
    expect(rebuildPost(e.markdown, e).raw).toBe('<p>Sarah Jones is an actress from New York who works in film and television.</p>\n\n<strong>Also read:</strong> <a href="https://celebs.example/anna/">Anna</a>');
  });

  it('updates started before keep their earlier reading (no website address: no line is set aside)', () => {
    const e = editablePost(POST);
    expect(e.tail).toEqual([]);
    expect(e.markdown).toContain('Anna Berg');
  });
});

describe("ChatGPT's link proposals (===LINKS===)", () => {
  it('reads newer pages by link number and new source links by their words; “None” is nothing', () => {
    expect(parseLinkProposals(['- L3 | https://new.example/page', '- **L4** | <https://x.example/a>', '- the Juilliard School | [site](https://www.juilliard.example/about)', '- None'])).toEqual({
      replace: [
        { n: 3, url: 'https://new.example/page' },
        { n: 4, url: 'https://x.example/a' },
      ],
      add: [{ phrase: 'the Juilliard School', url: 'https://www.juilliard.example/about' }],
    });
    const a = parseUpdateAnswer('===TITLE===\nT\n===CHANGES===\n- x\n===LINKS===\n- L1 | https://n.example/\n===ARTICLE===\nText.\n===END===');
    expect('error' in a ? null : a.links.replace).toEqual([{ n: 1, url: 'https://n.example/' }]);
    const old = parseUpdateAnswer('===TITLE===\nT\n===ARTICLE===\nText.\n===END===');
    expect('error' in old ? null : old.links).toEqual({ replace: [], add: [] });
  });

  it('the prompt lists only the external links, by number', () => {
    const e = editablePost(POST, { siteUrl: SITE });
    expect(externalLinkList(e, SITE)).toBe('L1: https://old.example/la (“Los Angeles”)\nL2: https://www.juilliard.example/ (“Juilliard”)');
  });
});

const target = (id: string, title: string, url: string, keyword: string | null = null): TargetLike => ({ id, wpPostId: Number(id), url, title, slug: url.split('/').filter(Boolean).pop() ?? null, categoryIds: [3], keyword, excerpt: null, publishedAt: new Date('2025-01-01') });
const TARGETS = [
  target('11', 'Mike Ross Biography', 'https://celebs.example/mike-ross-biography/'),
  target('12', 'Lena Fox Net Worth 2025: How Rich Is She?', 'https://celebs.example/lena-fox-net-worth/', 'Lena Fox Net Worth'),
  target('13', 'Anna Berg Net Worth 2025', 'https://celebs.example/anna-berg-net-worth/'),
  target('14', 'Sarah Jones Profile', 'https://celebs.example/profile/sarah-jones/'),
  target('15', 'Gardening Tips', 'https://celebs.example/gardening/'),
  target('16', 'California Wildfires Explained', 'https://celebs.example/california-wildfires/'),
  target('18', 'Tom Hale: Biography', 'https://celebs.example/tom-hale/'),
];

function fakeChecker(pages: Record<string, Probe>, verified: Record<string, { ok: boolean; reason: string; finalUrl?: string; title?: string }> = {}) {
  const opened: string[] = [];
  const checker: LinkChecker = {
    internal: async (url) => {
      opened.push(url);
      return pages[url] ?? { state: 'ok', note: 'opens' };
    },
    external: async (url) => {
      opened.push(url);
      return pages[url] ?? { state: 'ok', note: 'opens' };
    },
    verify: async (_phrase, url) => {
      opened.push(`verify ${url}`);
      return verified[url] ?? { ok: false, reason: 'the page is not about these words' };
    },
  };
  return { checker, opened };
}

function input(e: ReturnType<typeof editablePost>, markdown: string, over: Partial<LinkUpdateInput> = {}): LinkUpdateInput {
  return {
    html: answerHtml(markdown, e),
    siteUrl: SITE,
    keyword: 'Sarah Jones',
    ownLinks: e.links.map((l) => /href="([^"]+)"/.exec(l.outer)![1]),
    keptHrefs: [...e.keeps.map((k) => k.raw), ...e.tail].flatMap((r) => [...r.matchAll(/href="([^"]+)"/g)].map((m) => m[1])),
    lines: e.lineLinks,
    proposals: { replace: [], add: [] },
    targets: TARGETS,
    post: { wpPostId: 10, url: 'https://celebs.example/sarah-jones/', title: 'Sarah Jones Net Worth 2026', categoryIds: [3] },
    options: { addExternal: true, maxExternal: 5, newInternal: 2 },
    ...over,
  };
}

describe('the links of an update', () => {
  const e = editablePost(POST, { siteUrl: SITE, lineLabel: 'Also read:' });

  it('dead and moved links are fixed; the “Also read” lines are kept; 1–2 posts the article mentions are linked on those words', async () => {
    const { checker, opened } = fakeChecker({
      'https://old.example/la': { state: 'dead', note: '“not found” (HTTP 404)' },
      'https://www.juilliard.example/': { state: 'moved', finalUrl: 'https://www.juilliard.example/en/', note: 'the page moved within its website' },
      'https://celebs.example/old-profile/': { state: 'dead', note: '“not found” (HTTP 404)' },
    });
    const r = await updatePostLinks(input(e, e.markdown), checker);
    const html = r.html;
    // Dead external link: the words stay, the link goes.
    expect(html).toContain('lives in Los Angeles with');
    expect(html).not.toContain('old.example');
    // Moved: the new address.
    expect(html).toContain('href="https://www.juilliard.example/en/" rel="noopener"');
    // A dead page of the website with no new address: its words stay.
    expect(html).not.toContain('old-profile');
    expect(html).toContain('Her profile is on our profile page.');
    expect(r.changes.find((c) => c.url === 'https://celebs.example/old-profile/')).toMatchObject({ action: 'removed' });
    // Two new internal links, on the people the article names (at most 2 links in a paragraph); never the related or
    // previous article again.
    const added = r.changes.filter((c) => c.action === 'added');
    expect(added.map((c) => [c.scope, c.anchor, c.newUrl]).sort()).toEqual([
      ['internal', 'Lena Fox', 'https://celebs.example/lena-fox-net-worth/'],
      ['internal', 'Tom Hale', 'https://celebs.example/tom-hale/'],
    ]);
    expect(html).toMatch(/<a href="https:\/\/celebs\.example\/lena-fox-net-worth\/" data-bas-link="int">Lena Fox<\/a>/);
    expect(opened).not.toContain('https://celebs.example/gardening/');
    expect(r.changes.filter((c) => c.action === 'kept-line').map((c) => c.anchor)).toEqual(['Mike Ross Biography', 'Anna Berg Net Worth 2025']);
    expect(r.summary).toMatchObject({ checked: 3, lines: 2, moved: 1, removed: 2, addedInternal: added.length });
    expect(r.changedHrefs.sort()).toEqual(['https://celebs.example/old-profile/', 'https://old.example/la', 'https://www.juilliard.example/'].sort());
    expect(linksChanged(r)).toBe(true);

    // Back as post content: the kept lines exactly, the new links in the text.
    const out = rebuildFromHtml(html, e).raw;
    expect(out.endsWith(PREVIOUS)).toBe(true);
    expect(out).toContain('Lena Fox</a>');
  });

  it('a dead internal link whose post moved gets its new address', async () => {
    const md = e.markdown;
    const targets = [...TARGETS, target('17', 'Old Profile', 'https://celebs.example/2025/old-profile/')];
    const { checker } = fakeChecker({ 'https://celebs.example/old-profile/': { state: 'dead', note: 'HTTP 404' } });
    const r = await updatePostLinks(input(e, md, { targets, options: { addExternal: true, maxExternal: 5, newInternal: 0 } }), checker);
    expect(r.changes.find((c) => c.url === 'https://celebs.example/old-profile/')).toMatchObject({ action: 'moved', newUrl: 'https://celebs.example/2025/old-profile/' });
    expect(r.html).toContain('href="https://celebs.example/2025/old-profile/"');
  });

  it("ChatGPT's newer page is used only when it passes the check; a link that cannot be opened stays as it is", async () => {
    const { checker } = fakeChecker(
      { 'https://old.example/la': { state: 'unknown', note: 'HTTP 403' }, 'https://www.juilliard.example/': { state: 'ok', note: 'opens' } },
      { 'https://www.lacity.example/': { ok: true, reason: 'official page about Los Angeles', finalUrl: 'https://www.lacity.example/', title: 'City of Los Angeles' } },
    );
    const r = await updatePostLinks(
      input(e, e.markdown, { proposals: { replace: [{ n: 1, url: 'https://www.lacity.example/' }, { n: 2, url: 'https://fake.example/juilliard' }], add: [] }, options: { addExternal: true, maxExternal: 5, newInternal: 0 } }),
      checker,
    );
    expect(r.changes.find((c) => c.action === 'replaced')).toMatchObject({ anchor: 'Los Angeles', url: 'https://old.example/la', newUrl: 'https://www.lacity.example/', by: 'chatgpt' });
    expect(r.html).toContain('<a href="https://www.lacity.example/" rel="noopener">Los Angeles</a>');
    // The proposal for Juilliard failed: the old link was checked and is fine.
    expect(r.changes.find((c) => c.action === 'rejected')).toMatchObject({ url: 'https://fake.example/juilliard', by: 'chatgpt' });
    expect(r.html).toContain('href="https://www.juilliard.example/"');

    const blocked = fakeChecker({ 'https://old.example/la': { state: 'unknown', note: 'HTTP 403' } });
    const r2 = await updatePostLinks(input(e, e.markdown, { options: { addExternal: true, maxExternal: 5, newInternal: 0 } }), blocked.checker);
    expect(r2.changes.find((c) => c.url === 'https://old.example/la')).toMatchObject({ action: 'unchecked' });
    expect(r2.html).toContain('href="https://old.example/la"');
  });

  it('a website that cannot be found is gone only when other websites answered (never on a lost connection)', async () => {
    const noHost: Probe = { state: 'unknown', note: 'its website cannot be found', noHost: true };
    const online = fakeChecker({ 'https://old.example/la': noHost, 'https://www.juilliard.example/': { state: 'ok', note: 'opens' } });
    const r = await updatePostLinks(input(e, e.markdown, { options: { addExternal: true, maxExternal: 5, newInternal: 0 } }), online.checker);
    expect(r.changes.find((c) => c.url === 'https://old.example/la')).toMatchObject({ action: 'removed' });
    const offline = fakeChecker({ 'https://old.example/la': noHost, 'https://www.juilliard.example/': noHost, 'https://celebs.example/old-profile/': { state: 'unknown', note: 'no answer' } });
    const r2 = await updatePostLinks(input(e, e.markdown, { options: { addExternal: true, maxExternal: 5, newInternal: 0 } }), offline.checker);
    expect(r2.changes.filter((c) => c.action === 'removed')).toEqual([]);
    expect(r2.html).toContain('href="https://old.example/la"');
    expect(linksChanged(r2)).toBe(false);
  });

  it('new source links: only on words the article has, checked, at most two, never the keyword, not when external links are off', async () => {
    const { checker } = fakeChecker(
      {},
      {
        'https://www.juilliard.example/drama': { ok: true, reason: 'about Juilliard', title: 'Drama at Juilliard' },
        'https://news.example/wedding': { ok: true, reason: 'about the wedding' },
        'https://news.example/third': { ok: true, reason: 'ok' },
      },
    );
    const md = `${e.markdown}\n\nShe studied drama for four years and celebrated her wedding in 2019 near the coast.`;
    const proposals = {
      replace: [],
      add: [
        { phrase: 'studied drama', url: 'https://www.juilliard.example/drama' },
        { phrase: 'Sarah Jones', url: 'https://news.example/sarah' },
        { phrase: 'not in the article', url: 'https://news.example/x' },
        { phrase: 'her wedding', url: 'https://news.example/wedding' },
        { phrase: 'near the coast', url: 'https://news.example/third' },
        { phrase: 'Lena Fox', url: 'https://celebs.example/lena-fox-net-worth/' },
      ],
    };
    const r = await updatePostLinks(input(e, md, { proposals, options: { addExternal: true, maxExternal: 5, newInternal: 0 } }), checker);
    const added = r.changes.filter((c) => c.action === 'added');
    expect(added.map((c) => c.anchor)).toEqual(['studied drama', 'her wedding']);
    expect(r.html).toContain('<a href="https://www.juilliard.example/drama" data-bas-link="ext" rel="noopener">studied drama</a>');
    const rejected = Object.fromEntries(r.changes.filter((c) => c.action === 'rejected').map((c) => [c.anchor, c.reason]));
    expect(rejected['Sarah Jones']).toMatch(/main keyword/);
    expect(rejected['not in the article']).toMatch(/not in the updated article/);
    expect(rejected['near the coast']).toMatch(/at most 2/);
    expect(rejected['Lena Fox']).toMatch(/internal links are chosen by the app/);

    const off = await updatePostLinks(input(e, md, { proposals, options: { addExternal: false, maxExternal: 5, newInternal: 0 } }), checker);
    expect(off.changes.filter((c) => c.action === 'added')).toEqual([]);
  });

  it('links ChatGPT wrote into the text itself are checked like new ones; its internal links are left out', async () => {
    const { checker } = fakeChecker({}, { 'https://news.example/ok': { ok: true, reason: 'about the series' } });
    const md = `${e.markdown}\n\nIn 2026 she joined [a new series](https://news.example/ok), [a rumour](https://gossip.example/x) and [our page](https://celebs.example/gardening/).`;
    const r = await updatePostLinks(input(e, md, { options: { addExternal: true, maxExternal: 5, newInternal: 0 } }), checker);
    expect(r.html).toContain('<a href="https://news.example/ok" rel="noopener">a new series</a>');
    expect(r.html).toContain('joined <a href="https://news.example/ok" rel="noopener">a new series</a>, a rumour and our page.');
    expect(r.changes.filter((c) => c.by === 'chatgpt').map((c) => c.action)).toEqual(['added', 'rejected', 'rejected']);
  });

  it('no new internal link when switched off (0), or when no post of the website is mentioned', async () => {
    const { checker } = fakeChecker({});
    const r = await updatePostLinks(input(e, e.markdown, { options: { addExternal: true, maxExternal: 5, newInternal: 0 } }), checker);
    expect(r.changes.filter((c) => c.action === 'added')).toEqual([]);
    const none = await updatePostLinks(input(e, e.markdown, { targets: [TARGETS[4]] }), checker);
    expect(none.changes.filter((c) => c.action === 'added')).toEqual([]);
    expect(none.notes.join(' ')).toMatch(/No new internal link/);
    // A related post that does not open is not linked.
    const dead = fakeChecker({ 'https://celebs.example/lena-fox-net-worth/': { state: 'dead', note: 'HTTP 404' } });
    const one = await updatePostLinks(input(e, e.markdown, { options: { addExternal: true, maxExternal: 5, newInternal: 1 } }), dead.checker);
    expect(one.changes.filter((c) => c.action === 'added').map((c) => c.newUrl)).not.toContain('https://celebs.example/lena-fox-net-worth/');
  });

  it('“Links kept” does not count the links the update fixed on purpose', () => {
    const before = '<p>A <a href="https://old.example/la">link</a> and <a href="https://b.example/">another</a>.</p>';
    const after = '<p>A link and another.</p>';
    const base = { marks: { missing: [], repeated: [], unknown: [] }, keyword: 'x', language: 'en', densityCeilingPct: 3, titleBefore: 'T', titleAfter: 'T', metaDescription: null, changes: [], sources: [] };
    const c = checkUpdate({ ...base, beforeHtml: before, afterHtml: after, changedLinks: ['https://old.example/la'] }).find((x) => x.id === 'links')!;
    expect(c).toMatchObject({ passed: false, detail: '1 link(s) left out by ChatGPT: https://b.example/' });
    const ok = checkUpdate({ ...base, beforeHtml: before, afterHtml: '<p>A link and <a href="https://b.example/">another</a>.</p>', changedLinks: ['https://old.example/la'] }).find((x) => x.id === 'links')!;
    expect(ok).toMatchObject({ passed: true, detail: '1 kept, 1 brought up to date (see Links).' });
  });
});
