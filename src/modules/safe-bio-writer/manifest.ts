import type { ModuleManifest } from '../types';

/**
 * Safe Bio Writer (owner request 2026-12-20, after the research reports on Google's 2025–2026 updates): a person
 * article that is researched first, written only from checked sources and fact-checked in a new chat. It stops before
 * writing when the subject is a child, a private person, too thinly sourced or already covered on another of the
 * owner's websites (all but the child can be written anyway, with a reason).
 */
export const safeBioManifest: ModuleManifest = {
  key: 'safe-bio-writer',
  name: 'Safe Bio Writer',
  shortName: 'Safe Bio',
  description: 'Research first, sources for every fact, a fact check in a new chat. Stops for children, private people and thin subjects. No keyword counts, no forced FAQ or table.',
  icon: 'ShieldCheck',
  group: 'writer',
  active: true,
  exampleTitle: 'if-template-variable',
  secondaryKeywordStages: ['RESEARCH_DOSSIER'],
  highlights: [
    'ChatGPT researches first: every fact with its source, then a WRITE / SHORT / SKIP verdict',
    'Stops before writing for children, private people, thin subjects (fewer than 3 reliable sites) and people already on another of your websites',
    'Titles only promise confirmed facts; the article uses only the checked fact sheet; a sources list at the end',
    'A fact check in a new chat removes every unsupported sentence; unverified birth, family, death or money claims block publishing',
    'Photos only from Wikimedia Commons or your uploads; category always “Celebrity” (German: “Prominente”)',
  ],
  stages: [
    { key: 'PRECHECK', label: 'Pre-check inputs', kind: 'local', runningStatus: 'OPENING_CHATGPT', progress: 1, dependsOn: [], checkpoint: 'PRECHECK', description: 'Validate website, the Celebrity category, language and writer before any prompt is sent.' },
    { key: 'DUPLICATE_PRECHECK', label: 'Duplicate pre-check', kind: 'local', runningStatus: 'OPENING_CHATGPT', progress: 2, dependsOn: [], checkpoint: 'DUPLICATE_PRECHECK', description: 'Compare the keyword with existing articles on this and other websites.' },
    { key: 'ONE_SITE', label: 'One person, one website', kind: 'local', runningStatus: 'OPENING_CHATGPT', progress: 3, dependsOn: [], description: 'Stops when another of your websites already has an article about this person (Google: several sites hiding scaled content).' },
    { key: 'RESEARCH_DOSSIER', label: 'Research with sources', kind: 'chatgpt', runningStatus: 'RESEARCHING', progress: 6, dependsOn: [], prompt: { moduleKey: 'safe-bio-writer', stageKey: 'RESEARCH_DOSSIER' }, checkpoint: 'RESEARCH_EVIDENCE', regenerable: true, description: 'ChatGPT searches the web and returns a fact sheet (every fact with its source) and a WRITE / SHORT / SKIP verdict; the app keeps only reliably sourced facts and stops for children, private people and thin subjects.' },
    { key: 'TITLES', label: 'Titles', kind: 'chatgpt', runningStatus: 'GENERATING_TITLES', progress: 10, dependsOn: ['RESEARCH_DOSSIER'], prompt: { moduleKey: 'safe-bio-writer', stageKey: 'TITLES' }, checkpoint: 'EXISTING_WRITER_STAGES', regenerable: true, description: 'Title options from the checked facts only; a title that promises an unconfirmed fact (net worth, age, marriage, children) is dropped.' },
    { key: 'TITLE_APPROVAL', label: 'Title approval', kind: 'gate', runningStatus: 'AWAITING_TITLE_APPROVAL', progress: 12, dependsOn: ['TITLES'], description: 'Optional manual approval/edit of the title.' },
    { key: 'CATEGORY', label: 'Category', kind: 'local', runningStatus: 'OPENING_CHATGPT', progress: 13, dependsOn: [], description: 'Always the website’s “Celebrity” category (German websites: “Prominente”).' },
    { key: 'ARTICLE', label: 'Article', kind: 'chatgpt', runningStatus: 'WRITING_ARTICLE', progress: 16, dependsOn: ['TITLE_APPROVAL', 'RESEARCH_DOSSIER'], prompt: { moduleKey: 'safe-bio-writer', stageKey: 'ARTICLE' }, checkpoint: 'EXISTING_WRITER_STAGES', regenerable: true, description: 'The article from the checked fact sheet only: the answer first, what other pages lack, attributed quotes, optional facts table and up to 3 FAQs, a sources list.' },
    { key: 'FACT_CHECK', label: 'Fact check', kind: 'chatgpt', runningStatus: 'WRITING_ARTICLE', progress: 40, dependsOn: ['ARTICLE'], prompt: { moduleKey: 'safe-bio-writer', stageKey: 'FACT_CHECK' }, regenerable: true, description: 'In a new chat, every sentence is checked against the sources; unsupported ones are removed. It may not add anything; unverified birth, family, death or money claims block publishing.' },
    { key: 'EXTERNAL_LINKS', label: 'Link check', kind: 'local', runningStatus: 'LINKING', progress: 55, dependsOn: ['FACT_CHECK'], regenerable: true, description: 'Every source link of the article is opened and checked (reachable, on-topic, safe); a failing link becomes plain text.' },
    { key: 'INTERNAL_LINKS', label: 'Internal links', kind: 'local', runningStatus: 'LINKING', progress: 60, dependsOn: ['FACT_CHECK'], checkpoint: 'INTERNAL_LINKS', regenerable: true, description: 'Links to posts of the same site: the end line and a related post in the middle.' },
    { key: 'IMAGES', label: 'Images', kind: 'local', runningStatus: 'PROCESSING_IMAGES', progress: 66, dependsOn: ['TITLE_APPROVAL'], checkpoint: 'IMAGE_STUDIO', regenerable: true, description: 'Only licensed photos: Wikimedia Commons (with credit) or your own uploads; none is fine.' },
    { key: 'HUMANIZE', label: 'Editorial humanizer', kind: 'chatgpt', runningStatus: 'HUMANIZING', progress: 74, dependsOn: ['EXTERNAL_LINKS'], prompt: { moduleKey: 'shared', stageKey: 'HUMANIZE' }, regenerable: true, description: 'Paragraph-level polish with fact locks (when switched on for the website).' },
    { key: 'ASSEMBLY', label: 'Assembly', kind: 'local', runningStatus: 'ASSEMBLING', progress: 82, dependsOn: ['HUMANIZE', 'INTERNAL_LINKS', 'IMAGES'], regenerable: true, description: 'The article in ChatGPT’s order, images and internal links placed; sanitized HTML.' },
    { key: 'SEO_CHECK', label: 'SEO check', kind: 'local', runningStatus: 'SEO_CHECKING', progress: 86, dependsOn: ['ASSEMBLY'], description: 'Transparent weighted on-page checks with fix suggestions (no keyword-count target).' },
    { key: 'QUALITY_GATE', label: 'Quality gate', kind: 'gate', runningStatus: 'QUALITY_CHECKING', progress: 88, dependsOn: ['SEO_CHECK'], checkpoint: 'QUALITY_GATE', description: 'Hard stops (including unverified birth, family, death or money claims) keep the draft from being published automatically.' },
    { key: 'ARTICLE_APPROVAL', label: 'Article approval', kind: 'gate', runningStatus: 'AWAITING_ARTICLE_APPROVAL', progress: 90, dependsOn: ['QUALITY_GATE'], description: 'Optional manual approval before the WordPress draft.' },
    { key: 'WORDPRESS_DRAFT', label: 'WordPress draft', kind: 'wordpress', runningStatus: 'CREATING_DRAFT', progress: 93, dependsOn: ['ARTICLE_APPROVAL'], checkpoint: 'WORDPRESS_DRAFT', description: 'Create or reopen exactly one draft; verify save, category, slug and metadata.' },
    { key: 'RANKMATH', label: 'Rank Math', kind: 'wordpress', runningStatus: 'RUNNING_RANKMATH', progress: 97, dependsOn: ['WORDPRESS_DRAFT'], checkpoint: 'RANKMATH', description: 'Verify Rank Math fields and read the real score; bounded safe corrections.' },
    { key: 'VERIFIED_COMPLETE', label: 'Verified complete', kind: 'local', runningStatus: 'QUALITY_CHECKING', progress: 99, dependsOn: ['RANKMATH'], checkpoint: 'VERIFIED_COMPLETE', description: 'Count the article only with a verified draft and passed validations.' },
  ],
};
