import type { ModuleManifest, StageManifest } from '../types';

/**
 * The three celebrity writers that add their own analysis (owner request 2026-12-26; see
 * src/lib/writers/celebrity-pro.ts). Same frame as Celebrity 2 (the Celebrity writer's title step, the Celebrity
 * category, its photos, Family Profile table and five FAQs); each has its own method for the article. Client-safe.
 */

type Method = { key: string; label: string; status: StageManifest['runningStatus']; progress: number; description: string };

function frame(moduleKey: string, methods: Method[]): StageManifest[] {
  const last = methods[methods.length - 1].key;
  return [
    { key: 'PRECHECK', label: 'Pre-check inputs', kind: 'local', runningStatus: 'OPENING_CHATGPT', progress: 1, dependsOn: [], checkpoint: 'PRECHECK', description: 'Validate website, the Celebrity category, language and writer before any prompt is sent.' },
    { key: 'DUPLICATE_PRECHECK', label: 'Duplicate pre-check', kind: 'local', runningStatus: 'OPENING_CHATGPT', progress: 2, dependsOn: [], checkpoint: 'DUPLICATE_PRECHECK', description: 'Compare the keyword with existing articles on this and other websites.' },
    { key: 'TITLES', label: 'Titles', kind: 'chatgpt', runningStatus: 'GENERATING_TITLES', progress: 5, dependsOn: [], prompt: { moduleKey: 'celebrity-writer', stageKey: 'TITLES' }, checkpoint: 'EXISTING_WRITER_STAGES', regenerable: true, description: 'The Celebrity writer’s title step: 6–10 title options plus a parseable "Recommended Title:" line.' },
    { key: 'TITLE_APPROVAL', label: 'Title approval', kind: 'gate', runningStatus: 'AWAITING_TITLE_APPROVAL', progress: 10, dependsOn: ['TITLES'], description: 'Optional manual approval/edit of the title. The research and the article get this title.' },
    { key: 'CATEGORY', label: 'Category', kind: 'local', runningStatus: 'OPENING_CHATGPT', progress: 12, dependsOn: [], description: 'Always the website’s “Celebrity” category (German websites: “Prominente”).' },
    ...methods.map(
      (m, i): StageManifest => ({
        key: m.key,
        label: m.label,
        kind: 'chatgpt',
        runningStatus: m.status,
        progress: m.progress,
        dependsOn: i === 0 ? ['TITLE_APPROVAL'] : [methods[i - 1].key],
        prompt: { moduleKey, stageKey: m.key },
        checkpoint: i === 0 ? (m.status === 'RESEARCHING' ? 'RESEARCH_EVIDENCE' : 'EXISTING_WRITER_STAGES') : 'EXISTING_WRITER_STAGES',
        regenerable: true,
        description: m.description,
      }),
    ),
    { key: 'EXTERNAL_LINKS', label: 'Link check', kind: 'local', runningStatus: 'LINKING', progress: 55, dependsOn: [last], regenerable: true, description: 'Every source link of the article is opened and checked (reachable, on-topic, safe); a failing link becomes plain text.' },
    { key: 'INTERNAL_LINKS', label: 'Internal links', kind: 'local', runningStatus: 'LINKING', progress: 60, dependsOn: [last], checkpoint: 'INTERNAL_LINKS', regenerable: true, description: 'Two links to posts of the same site: the previous article on the final “Also read” line, and a related post in the middle (on a word, else a line).' },
    { key: 'IMAGES', label: 'Images', kind: 'local', runningStatus: 'PROCESSING_IMAGES', progress: 66, dependsOn: ['TITLE_APPROVAL'], checkpoint: 'IMAGE_STUDIO', regenerable: true, description: 'Celebrity photos as in the Celebrity writer: featured + two body images; degrades safely when unavailable.' },
    { key: 'HUMANIZE', label: 'Editorial humanizer', kind: 'chatgpt', runningStatus: 'HUMANIZING', progress: 74, dependsOn: ['EXTERNAL_LINKS'], prompt: { moduleKey: 'shared', stageKey: 'HUMANIZE' }, regenerable: true, description: 'Paragraph-level polish with fact locks (when switched on for the website).' },
    { key: 'ASSEMBLY', label: 'Assembly', kind: 'local', runningStatus: 'ASSEMBLING', progress: 82, dependsOn: ['HUMANIZE', 'INTERNAL_LINKS', 'IMAGES'], regenerable: true, description: 'The article in ChatGPT’s order (… conclusion, then the FAQs), images and internal links placed; sanitized HTML.' },
    { key: 'SEO_CHECK', label: 'SEO check', kind: 'local', runningStatus: 'SEO_CHECKING', progress: 86, dependsOn: ['ASSEMBLY'], description: 'Transparent weighted on-page checks with fix suggestions.' },
    { key: 'QUALITY_GATE', label: 'Quality gate', kind: 'gate', runningStatus: 'QUALITY_CHECKING', progress: 88, dependsOn: ['SEO_CHECK'], checkpoint: 'QUALITY_GATE', description: 'Hard stops pause before WordPress; soft issues become review reasons.' },
    { key: 'ARTICLE_APPROVAL', label: 'Article approval', kind: 'gate', runningStatus: 'AWAITING_ARTICLE_APPROVAL', progress: 90, dependsOn: ['QUALITY_GATE'], description: 'Optional manual approval before the WordPress draft.' },
    { key: 'WORDPRESS_DRAFT', label: 'WordPress draft', kind: 'wordpress', runningStatus: 'CREATING_DRAFT', progress: 93, dependsOn: ['ARTICLE_APPROVAL'], checkpoint: 'WORDPRESS_DRAFT', description: 'Create or reopen exactly one draft; verify save, category, slug and metadata.' },
    { key: 'RANKMATH', label: 'Rank Math', kind: 'wordpress', runningStatus: 'RUNNING_RANKMATH', progress: 97, dependsOn: ['WORDPRESS_DRAFT'], checkpoint: 'RANKMATH', description: 'Verify Rank Math fields and read the real score; bounded safe corrections.' },
    { key: 'VERIFIED_COMPLETE', label: 'Verified complete', kind: 'local', runningStatus: 'QUALITY_CHECKING', progress: 99, dependsOn: ['RANKMATH'], checkpoint: 'VERIFIED_COMPLETE', description: 'Count the article only with a verified draft and passed validations.' },
  ];
}

const common = { icon: 'UserPen', group: 'writer' as const, active: true, exampleTitle: 'always' as const };

export const celebrityInsightManifest: ModuleManifest = {
  ...common,
  key: 'celebrity-insight-writer',
  name: 'Celebrity Insight Writer',
  shortName: 'Insight',
  description: 'Research notes first (sources, what other pages get wrong, angles), then an article that explains: every section ends with analysis, plus an “Our Analysis” section. Family Profile table and five FAQs.',
  secondaryKeywordStages: ['ARTICLE'],
  highlights: [
    'Step 1: research notes with a source for every fact, open questions and what other pages get wrong',
    'Step 2: the article answers readers’ questions; each section ends with ChatGPT’s own analysis',
    'An “Our Analysis” section: what the facts mean together — interpretation, never new facts',
    'Family Profile table and five FAQs, as in Celebrity 2; category always “Celebrity”',
  ],
  stages: frame('celebrity-insight-writer', [
    { key: 'RESEARCH', label: 'Research', status: 'RESEARCHING', progress: 14, description: 'Research only: verified facts with sources, disputed claims, what is not public, what other pages get wrong, angles for analysis and reader questions.' },
    { key: 'ARTICLE', label: 'Article with analysis', status: 'WRITING_ARTICLE', progress: 30, description: 'The whole article from the research notes: facts first, then analysis in every section, an “Our Analysis” section, Family Profile table and five FAQs.' },
  ]),
};

export const celebrityStoryManifest: ModuleManifest = {
  ...common,
  key: 'celebrity-story-writer',
  name: 'Celebrity Story Writer',
  shortName: 'Story',
  description: 'A dated timeline with sources first, then a narrative feature told in life chapters: each turning point explained, and a closing “What the story tells us” section. Family Profile table and five FAQs.',
  secondaryKeywordStages: ['ARTICLE'],
  highlights: [
    'Step 1: a dated timeline with a source per event, turning points, quotes and gaps',
    'Step 2: a feature told in chapters; after each turning point, what it meant',
    'A “What the story tells us” section: ChatGPT’s reading of the life — interpretation, never new facts',
    'Family Profile table and five FAQs, as in Celebrity 2; category always “Celebrity”',
  ],
  stages: frame('celebrity-story-writer', [
    { key: 'TIMELINE', label: 'Timeline research', status: 'RESEARCHING', progress: 14, description: 'Research only: a dated timeline with a source per event, turning points, key people, quotes, gaps and the arc of the story.' },
    { key: 'ARTICLE', label: 'Story article', status: 'WRITING_ARTICLE', progress: 30, description: 'A narrative feature in life chapters from the timeline: each turning point explained, a “What the story tells us” section, Family Profile table and five FAQs.' },
  ]),
};

export const celebrityEditorManifest: ModuleManifest = {
  ...common,
  key: 'celebrity-editor-writer',
  name: 'Celebrity Editor Writer',
  shortName: 'Editor',
  description: 'A researched first draft, then a senior editor’s pass: checks the facts against the sources, fills gaps, adds analysis and an “Our Take” section, and tightens. Family Profile table and five FAQs.',
  secondaryKeywordStages: ['DRAFT', 'EDIT'],
  highlights: [
    'Step 1: a complete researched draft in the Celebrity 2 format',
    'Step 2: a senior editor checks each fact, removes what cannot be confirmed and fills gaps',
    'The editor adds analysis to every section and an “Our Take” section — interpretation, never new facts',
    'Family Profile table and five FAQs; category always “Celebrity”',
  ],
  stages: frame('celebrity-editor-writer', [
    { key: 'DRAFT', label: 'Draft', status: 'WRITING_ARTICLE', progress: 16, description: 'A complete researched first draft: SEO lines, Family Profile table, sourced sections, conclusion and five FAQs.' },
    { key: 'EDIT', label: 'Editor’s pass', status: 'OPTIMIZING', progress: 34, description: 'The senior editor’s pass: facts checked against sources, gaps filled, analysis in every section and an “Our Take” section, filler cut. This is the final article.' },
  ]),
};

export const CELEBRITY_PRO_MANIFESTS = [celebrityInsightManifest, celebrityStoryManifest, celebrityEditorManifest];
