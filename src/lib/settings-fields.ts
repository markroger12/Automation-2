/** UI metadata for the Settings page (client-safe). Keys mirror settingsSchema. */
export type SettingFieldType = 'boolean' | 'number' | 'text' | 'select' | 'list' | 'json';

export interface SettingField {
  key: string;
  label: string;
  type: SettingFieldType;
  help?: string;
  options?: { value: string; label: string }[];
  min?: number;
  max?: number;
  step?: number;
  warnAbove?: { value: number; message: string };
  /** A small heading shown above this field: it starts a part of its group (Settings page, owner request 2027-01-02). */
  section?: string;
  /** Only used while this boolean field of the same group is on: the row is dimmed with a note (it stays editable). */
  when?: string;
}

export interface SettingGroup {
  id: 'browser' | 'workflow' | 'content' | 'seo' | 'advanced' | 'notifications';
  title: string;
  description: string;
  fields: SettingField[];
}

/** The hours offered for the quiet hours (every full hour). */
const QUIET_HOURS = [{ value: '00:00', label: '12:00 AM' },{ value: '01:00', label: '1:00 AM' },{ value: '02:00', label: '2:00 AM' },{ value: '03:00', label: '3:00 AM' },{ value: '04:00', label: '4:00 AM' },{ value: '05:00', label: '5:00 AM' },{ value: '06:00', label: '6:00 AM' },{ value: '07:00', label: '7:00 AM' },{ value: '08:00', label: '8:00 AM' },{ value: '09:00', label: '9:00 AM' },{ value: '10:00', label: '10:00 AM' },{ value: '11:00', label: '11:00 AM' },{ value: '12:00', label: '12:00 PM' },{ value: '13:00', label: '1:00 PM' },{ value: '14:00', label: '2:00 PM' },{ value: '15:00', label: '3:00 PM' },{ value: '16:00', label: '4:00 PM' },{ value: '17:00', label: '5:00 PM' },{ value: '18:00', label: '6:00 PM' },{ value: '19:00', label: '7:00 PM' },{ value: '20:00', label: '8:00 PM' },{ value: '21:00', label: '9:00 PM' },{ value: '22:00', label: '10:00 PM' },{ value: '23:00', label: '11:00 PM' }];

export const SETTING_GROUPS: SettingGroup[] = [
  {
    id: 'workflow',
    title: 'Workflow & throughput',
    description: 'Approvals, WordPress draft behaviour and article concurrency. Changes never rewrite tasks that already started (each task stores a configuration snapshot).',
    fields: [
      { key: 'highThroughputMode', section: 'Speed', label: 'High-Throughput Production Mode', type: 'boolean', help: 'Starts with 3 article slots and adapts between 1 and 5. Turn off for Quality/Conservative mode (1 slot).' },
      { key: 'throughputProfile', label: 'Profile', type: 'select', options: [{ value: 'throughput-first', label: 'Throughput-first' }, { value: 'quality-first', label: 'Quality-first' }], help: 'Both profiles must pass the same minimum quality gate.' },
      { key: 'taskConcurrency', label: 'Starting article slots', type: 'number', min: 1, max: 5, warnAbove: { value: 3, message: 'Higher concurrency can trigger account-wide ChatGPT rate limiting.' } },
      { key: 'adaptiveConcurrency', label: 'Adaptive concurrency', type: 'boolean', help: 'Automatically reduce slots on 429/usage limits and recover slowly when healthy.' },
      { key: 'maxTaskConcurrency', label: 'Maximum article slots', type: 'number', min: 1, max: 5, warnAbove: { value: 3, message: 'Above 3 slots ChatGPT may rate-limit the whole account.' } },
      { key: 'targetArticlesPerHour', label: 'Target verified drafts per hour', type: 'number', min: 1, max: 60, help: 'Measured objective, not a guarantee.' },
      { key: 'quietHours', section: 'Quiet hours', label: 'Quiet hours', type: 'boolean', help: 'Between the two times below (this computer’s clock) no new ChatGPT prompt starts and no indexing request is made. Prompts already running finish; everything else waits and goes on afterwards. The pause button at the top pauses at any time.' },
      { key: 'quietFrom', when: 'quietHours', label: 'Quiet from', type: 'select', options: QUIET_HOURS },
      { key: 'quietTo', when: 'quietHours', label: 'Quiet until', type: 'select', options: QUIET_HOURS },
      { key: 'manualTitleApproval', section: 'Approvals and review', label: 'Manual title approval', type: 'boolean', help: 'Pause after TITLES so you can pick or edit the title.' },
      { key: 'manualArticleApproval', label: 'Manual article approval', type: 'boolean', help: 'Pause before the WordPress draft is created.' },
      { key: 'holdForReview', label: 'Hold articles for review', type: 'boolean', help: 'Off (default): review reasons never stop an article. They are shown as notes, the draft is saved and the article completes. A draft with a serious problem is saved but never published automatically by a workflow. On: the old behaviour (Needs review).' },
      { key: 'autoSendToWordPress', section: 'WordPress', label: 'Create WordPress drafts automatically', type: 'boolean', help: 'Always as drafts. Publishing requires the per-site switch and the scheduler.' },
      { key: 'createMissingCategory', label: 'Allow creating missing categories', type: 'boolean' },
      { key: 'createMissingTags', label: 'Create missing WordPress tags', type: 'boolean', help: 'Off: tags that do not exist yet are skipped with a note.' },
      { key: 'retryAttempts', section: 'Retries', label: 'Automatic retries per stage', type: 'number', min: 0, max: 10 },
      { key: 'retryBaseDelaySec', label: 'Retry base delay (s)', type: 'number', min: 1, max: 3600 },
      { key: 'retryMaxDelaySec', label: 'Retry max delay (s)', type: 'number', min: 10, max: 86400 },
      { key: 'wordpressConcurrency', section: 'Parallel work', label: 'Parallel WordPress sessions', type: 'number', min: 1, max: 3 },
      { key: 'imageConcurrency', label: 'Parallel image renders', type: 'number', min: 1, max: 4 },
      { key: 'uploadConcurrency', label: 'Parallel media uploads', type: 'number', min: 1, max: 3 },
    ],
  },
  {
    id: 'content',
    title: 'Content',
    description: 'Defaults for article length, FAQs, Quick Bio and language.',
    fields: [
      { key: 'maxArticleWordCount', section: 'Length and structure', label: 'Celebrity final article max words', type: 'number', min: 300, max: 5000 },
      { key: 'tigramWordRange', label: 'Tigram word range', type: 'text', help: 'For example 1500-2200.' },
      { key: 'faqCount', label: 'Celebrity FAQ count', type: 'number', min: 1, max: 15 },
      { key: 'tigramFaqCount', label: 'Tigram FAQ count', type: 'number', min: 3, max: 12 },
      { key: 'quickBioRows', label: 'Quick Bio rows', type: 'number', min: 6, max: 20 },
      { key: 'boldLinks', label: 'Bold links', type: 'boolean', help: 'Every link in the article (sources, internal links and the “read more” line) is shown in bold.' },
      { key: 'minKeywordOccurrences', section: 'Keyword use (advice only)', label: 'Keyword occurrences — advisory minimum', type: 'number', min: 0, max: 100 },
      { key: 'maxKeywordOccurrences', label: 'Keyword occurrences — advisory maximum', type: 'number', min: 0, max: 100 },
      { key: 'keywordDensityCeilingPct', label: 'Keyword density warning ceiling (%)', type: 'number', min: 0.5, max: 10, step: 0.1 },
      { key: 'defaultLanguage', section: 'Language and country', label: 'Default language', type: 'select', options: [{ value: 'en', label: 'English' }, { value: 'de', label: 'German' }] },
      { key: 'targetCountry', label: 'Default target country', type: 'text' },
      { key: 'humanizerEnabled', section: 'Humanizer', label: 'Editorial humanizer stage', type: 'boolean', help: 'Off by default. Each website can switch it on or off in its own settings (Websites → edit → Humanizer).' },
      { key: 'humanizerBatchWords', label: 'Humanizer batch size (words)', type: 'number', min: 300, max: 3000 },
      { key: 'humanizerLengthTolerancePct', label: 'Humanizer paragraph length tolerance (±%)', type: 'number', min: 5, max: 50 },
      { key: 'humanizerScope', label: 'Humanizer paragraphs', type: 'select', options: [{ value: 'all', label: 'All eligible paragraphs' }, { value: 'flagged', label: 'Only paragraphs the local editor flagged' }] },
    ],
  },
  {
    id: 'seo',
    title: 'SEO, links & images',
    description: 'Review thresholds, Rank Math targets, link limits and image options. Image rights checks are intentionally not part of this product.',
    fields: [
      { key: 'reviewThreshold', section: 'Review and Rank Math', label: 'Internal SEO review threshold', type: 'number', min: 0, max: 100 },
      { key: 'rankMathTargetScore', label: 'Rank Math target score', type: 'number', min: 0, max: 100 },
      { key: 'maxRankMathAttempts', label: 'Rank Math correction rounds', type: 'number', min: 0, max: 3 },
      {
        key: 'rankMathMode',
        label: 'Rank Math',
        type: 'select',
        options: [
          { value: 'required', label: 'Required — missing Rank Math means review' },
          { value: 'if-installed', label: 'Use when installed' },
          { value: 'off', label: 'Off — never touch Rank Math' },
        ],
      },
      { key: 'rankMathContentCorrection', label: 'Rank Math content corrections via ChatGPT', type: 'boolean', help: 'Uses the SEO_CORRECTION prompt; rewrites that add >15 % or remove >30 % words, or lose headings/links, are rejected.' },
      { key: 'externalLinks', section: 'Links', label: 'External links', type: 'boolean' },
      { key: 'maxExternalLinks', label: 'Max external links', type: 'number', min: 0, max: 10 },
      { key: 'internalLinks', label: 'Internal links', type: 'boolean' },
      {
        key: 'previousArticleLink',
        label: 'Internal link: end line (“Also read”)',
        type: 'boolean',
        help: 'An “Also read” line at the end of every article, to another post of the same website. Which post: the next setting.',
      },
      {
        key: 'endLinkTarget',
        label: 'End line links to',
        type: 'select',
        options: [
          { value: 'previous', label: 'The previous article (as in your earlier tool)' },
          { value: 'related', label: 'A related article (a random one when none is related)' },
        ],
        help: 'Previous: the article this app wrote before for the same website; if it is still a draft, its planned address (it works once the draft is published); without one, the most related post. Related: the most related published post; when no post shares the topic, a random published post. There is always a link when the website has a published post that opens; each one is checked first. Each website can choose its own with two switches (website → Settings).',
      },
      {
        key: 'relatedArticleLink',
        label: 'Internal link: related article (middle)',
        type: 'boolean',
        help: 'A link to the most related published post of the same website, in the middle of the article: on a word the article already uses (for example the person’s name), otherwise as an “Also read” line between two sections. Never the same post as the end line. The article text is never changed for it.',
      },
      {
        key: 'updateInternalLinks',
        label: 'Update to Latest: new internal links per post',
        type: 'number',
        min: 0,
        max: 2,
        help: 'When a post is updated, up to this many links to other published posts of the website that the post already mentions (for example by a person’s name), on those words. 0: none. The “Also read” line to the previous article always stays exactly as it is.',
      },
      { key: 'internalLinkIndexHours', label: 'Refresh internal link index every (hours)', type: 'number', min: 0.25, max: 168, step: 0.25 },
      { key: 'articleImages', section: 'Images', label: 'Article images', type: 'boolean' },
      { key: 'imagesRequired', label: 'Missing images → Needs review', type: 'boolean', help: 'Off: finish a text-only draft with a review note.' },
      { key: 'imageOutputSize', label: 'Image output size', type: 'select', options: [{ value: '1200x675', label: '1200 × 675' }, { value: '1920x1080', label: '1920 × 1080' }] },
      { key: 'imageMaxBytes', label: 'Image file-size budget (bytes)', type: 'number', min: 50000, max: 5000000 },
      { key: 'enhanceCelebrityImages', section: 'Celebrity photos', label: 'Enlarge small celebrity photos (Upscayl)', type: 'boolean', help: 'Small photos are enlarged with Upscayl before cropping, as in your earlier tool. The app installs Upscayl by itself when it starts (pinned version, checksum verified); until it is there, or if it fails, the built-in sharpener enlarges the photo instead, and the Images tab says which was used.' },
      {
        key: 'celebrityPhotoSource',
        label: 'Celebrity photo source',
        type: 'select',
        options: [
          { value: 'chatgpt', label: 'ChatGPT image search gallery' },
          { value: 'chatgpt-then-commons', label: 'ChatGPT gallery, then Wikimedia Commons' },
          { value: 'commons', label: 'Wikimedia Commons only' },
        ],
        help: 'Your own uploads on the Images tab are always used first. The ChatGPT gallery: ChatGPT searches the web and shows photos of the person; the extension saves them.',
      },
      {
        key: 'celebrityPhotoReview',
        label: 'Celebrity photo check (watermark/collage)',
        type: 'boolean',
        help: 'On by default, as in your earlier tool: the gallery photos are shown to ChatGPT, which says which ones are another site’s collage (photos side by side, a circle or frame drawn over people) or carry a watermark. Collages are left out; watermarked photos are used last. It never identifies anyone.',
      },
      { key: 'duplicateSimilarityReview', section: 'Other checks', label: 'Duplicate similarity review threshold', type: 'number', min: 0.2, max: 1, step: 0.05 },
      { key: 'seoBriefInPrompts', label: 'Add the SEO brief to writing prompts', type: 'boolean', help: 'The article’s search intent, sections to cover and keyword guideline (SEO tab) are added to the LONG_ARTICLE / ARTICLE prompt, unless the prompt places {{seo_brief}} itself.' },
    ],
  },
  {
    id: 'browser',
    title: 'Browser',
    description: 'WordPress automation browser and ChatGPT timing. ChatGPT always runs in your visible Automation Chrome profile.',
    fields: [
      { key: 'mode', section: 'WordPress browser', label: 'WordPress browser mode', type: 'select', options: [{ value: 'headless', label: 'Headless' }, { value: 'headed', label: 'Visible' }] },
      { key: 'navigationTimeoutSec', label: 'Navigation timeout (s)', type: 'number', min: 10, max: 300 },
      { key: 'screenshots', label: 'Failure screenshots', type: 'boolean' },
      { key: 'chatgptUrl', section: 'ChatGPT', label: 'ChatGPT URL', type: 'text' },
      { key: 'chatgptTabs', label: 'ChatGPT tabs', type: 'number', min: 1, max: 5, warnAbove: { value: 3, message: 'More tabs can cause account-wide rate limiting.' } },
      { key: 'generationTimeoutSec', label: 'ChatGPT generation timeout (s)', type: 'number', min: 60, max: 3600 },
      { key: 'autoLaunchChatGPTChrome', label: 'Open Automation Chrome automatically', type: 'boolean', help: 'When you queue an article (or ChatGPT work is waiting) and the extension is not connected, the worker opens the ChatGPT Chrome window by itself (at most once every 3 minutes).' },
      { key: 'autoCloseChatGPTChrome', label: 'Close it when the queue is done', type: 'boolean', help: 'The Chrome window the worker opened by itself is closed normally (never forced) once no queued or running article and no ChatGPT prompt is left for 2 minutes. A Chrome you opened yourself is never closed.' },
    ],
  },
  {
    id: 'notifications',
    title: 'Notifications',
    description: 'Windows notifications (bottom right, and in the notification centre) when something needs you. Windows shows them itself — nothing goes to an outside service — while the worker runs; a click opens the page.',
    fields: [
      { key: 'windows', label: 'Windows notifications', type: 'boolean', help: 'Off: nothing is shown (the bell in the dashboard still lists what needs you).' },
      { key: 'review', label: 'An article needs review or approval', type: 'boolean', help: 'Also articles from the workflow. More than 3 at once come as one notification with the count.' },
      { key: 'chatgptSignedOut', label: 'ChatGPT is signed out', type: 'boolean', help: 'In Automation Chrome; the articles wait and go on after you sign in.' },
      { key: 'campaignFinished', label: 'A bulk campaign finished', type: 'boolean' },
      { key: 'appUpdate', label: 'A new app version is available', type: 'boolean', help: 'The app looks at GitHub every hour; one notification per new version. The bell shows it too, with a link to Settings → App updates.' },
    ],
  },
  {
    id: 'advanced',
    title: 'Advanced',
    description: 'Leases, backoff and selector overrides.',
    fields: [
      { key: 'operationLeaseSeconds', section: 'Worker and extension', label: 'Worker operation lease (s)', type: 'number', min: 30, max: 3600 },
      { key: 'chatgptClaimLeaseSeconds', label: 'Extension claim lease (s)', type: 'number', min: 60, max: 3600 },
      { key: 'backoffScheduleSec', label: '429 backoff schedule (s)', type: 'list', help: 'Comma-separated, e.g. 4, 30, 60, 120, 240, 300' },
      { key: 'humanCheckPauseMinutes', label: 'Login/human-check pause (min)', type: 'number', min: 0.1, max: 60, step: 0.1 },
      { key: 'composerReadyTimeoutSec', label: 'ChatGPT composer ready timeout (s)', type: 'number', min: 5, max: 300 },
      { key: 'extensionIdlePollSec', label: 'Extension idle poll (s)', type: 'number', min: 5, max: 120 },
      { key: 'extensionBusyPollSec', label: 'Extension busy poll (s)', type: 'number', min: 1, max: 30 },
      { key: 'linkCheckTimeoutSec', section: 'Checks and diagnostics', label: 'Link check timeout per URL (s)', type: 'number', min: 3, max: 60 },
      { key: 'diagnosticsRetentionDays', label: 'Diagnostics retention (days)', type: 'number', min: 1, max: 365 },
      { key: 'selectorOverrides', label: 'Selector overrides (JSON)', type: 'json', help: 'Map of selector key → list of CSS selectors tried first.' },
    ],
  },
];
