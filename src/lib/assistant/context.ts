import { db } from '../db';
import { getSettings } from '../settings';
import { getExtensionHealth, getWorkerHealth } from '../health';
import { inDesktopApp } from '../runtime';
import { STATUS_LABELS, statusGroup, type TaskStatus } from '../domain';
import { pauseMessage, workPause } from '../work-pause';

/**
 * What the help assistant sends with a question (owner request 2026-11-12): a short picture of this app right now,
 * so the answer fits. Only states, counts, and the short messages the app itself shows; never a password, key,
 * cookie, article text or prompt. The owner can read it in the assistant panel (“Details sent”).
 */
/** This PC's local time (the owner's clock), not UTC (owner QA report). */
const localTime = (d: Date, withDate = false) =>
  d.toLocaleString('en-GB', { ...(withDate ? { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' } : {}), hour: '2-digit', minute: '2-digit', hour12: false });

export async function appContext(now = new Date()): Promise<string> {
  const day = new Date(now.getTime() - 24 * 3600_000);
  const [worker, chatgpt, pause, settings, groups, stuck, logs, sites] = await Promise.all([
    getWorkerHealth(now),
    getExtensionHealth(now),
    workPause(now),
    getSettings(),
    db.articleTask.groupBy({ by: ['status'], _count: { _all: true } }),
    db.articleTask.findMany({
      where: { OR: [{ status: { in: ['FAILED', 'NEEDS_REVIEW', 'PAUSED', 'LOGIN_REQUIRED', 'AWAITING_TITLE_APPROVAL', 'AWAITING_ARTICLE_APPROVAL'] } }], updatedAt: { gte: new Date(now.getTime() - 3 * 24 * 3600_000) } },
      orderBy: { updatedAt: 'desc' },
      take: 8,
      select: { keyword: true, status: true, stage: true, message: true, nextAction: true, pausedFor: true, updatedAt: true },
    }),
    db.log.findMany({ where: { level: { in: ['warn', 'error'] }, createdAt: { gte: day } }, orderBy: { createdAt: 'desc' }, take: 12, select: { level: true, category: true, message: true, createdAt: true } }),
    db.website.findMany({ where: { active: true }, select: { name: true, wordpressProfile: { select: { sessionState: true } } }, take: 10 }),
  ]);
  const counts: Record<string, number> = {};
  for (const g of groups) counts[statusGroup(g.status)] = (counts[statusGroup(g.status)] ?? 0) + g._count._all;
  const short = (s: string | null | undefined, n = 180) => (s ? s.replace(/\s+/g, ' ').trim().slice(0, n) : '');
  const lines = [
    `App: Blog Automation Studio${inDesktopApp() ? ` desktop app ${process.env.BAS_APP_VERSION ?? ''}`.trimEnd() : ' (npm copy)'}; this PC's time ${localTime(now, true)}.`,
    `Worker: ${worker.state}. ChatGPT connection: ${chatgpt.state}${chatgpt.state === 'connected' ? ` (${chatgpt.tabs} tab(s), ${chatgpt.diagnostics.loggedIn === true ? 'signed in' : chatgpt.diagnostics.loggedIn === false ? 'SIGNED OUT' : 'sign-in not known yet'})` : ''}.`,
    `New work: ${pause.paused ? pauseMessage(pause) : 'running normally'}.`,
    `Articles: ${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(', ') || 'none yet'}.`,
    `Websites: ${sites.length ? sites.map((s) => `${s.name} (WordPress session ${s.wordpressProfile?.sessionState ?? 'unknown'})`).join('; ') : 'none added yet'}.`,
    `Settings: ChatGPT tabs ${settings.browser.chatgptTabs}; article slots ${settings.workflow.taskConcurrency} (max ${settings.workflow.maxTaskConcurrency}); hold for review ${settings.workflow.holdForReview ? 'on' : 'off'}; quiet hours ${settings.workflow.quietHours ? `${settings.workflow.quietFrom}–${settings.workflow.quietTo}` : 'off'}.`,
  ];
  if (stuck.length) {
    lines.push('Articles that stopped or wait (newest first):');
    for (const t of stuck) lines.push(`- “${short(t.keyword, 80)}”: ${STATUS_LABELS[t.status as TaskStatus] ?? t.status}${t.stage ? ` at ${t.stage}` : ''}${t.pausedFor ? ` (${t.pausedFor})` : ''}. ${short(t.message)} ${t.nextAction ? `Next: ${short(t.nextAction)}` : ''}`.trim());
  }
  if (logs.length) {
    lines.push('Recent warnings and errors (last 24 h, newest first):');
    for (const l of logs) lines.push(`- ${localTime(l.createdAt)} ${l.level} [${l.category}] ${short(l.message)}`);
  }
  return lines.join('\n');
}

/** The assistant's instructions: what the app is, where things are, and how to answer. */
export const ASSISTANT_SYSTEM = `You are the built-in help assistant of "Blog Automation Studio", a Windows program (also usable with npm) that writes blog articles with ChatGPT and saves them as WordPress drafts.
How the app works:
- The worker runs the article steps (research, titles, writing, FAQ, Quick Bio, images, links, Rank Math, WordPress draft). ChatGPT steps run in the app's ChatGPT tabs (desktop app) or in Automation Chrome's extension (npm copy). Settings → ChatGPT tabs sets how many run at once.
- Pages (left menu): Overview, Single Article, Article Queue, Bulk Campaigns, Article History, Writers (own writers, import/export), Websites (add a WordPress site with user name and password; the app logs in itself), Website Control, Prompt Manager, Editorial Tools (Humanizer, Plagiarism Evidence, Research Evidence, Duplicate Review, Content Refresh), Productivity, Search Performance, Workflow / Calendar (keywords per day, publishing slots, indexing requests), Image Template, Settings, Logs / Diagnostics, Recovery Center, Automation Chrome, Help / Setup.
- Desktop app: tabs Dashboard (Ctrl+1), ChatGPT (Ctrl+2), Search Console (Ctrl+3) at the top; Ctrl+K searches pages and quick actions; Alt shows the menus; Help → Check for updates; the tray icon keeps it running. The top bar's Pause button pauses new work; Settings → Workflow has quiet hours.
- Articles are saved as WordPress drafts; publishing needs the website's own publish switch. A sign-in page, a CAPTCHA or a human check is never done by the app: the owner does it, and the article waits and then goes on.
- Plugins (left menu → Websites → Plugins): paste a plugin link (a wordpress.org page, the plugin's name, or a direct ZIP link; Dropbox/Google Drive share links too), press Check (a ZIP is downloaded and must be a WordPress plugin; name, version and SHA-256 shown), choose one website or many, Install. wordpress.org plugins go through WordPress's plugin API, ZIPs through WordPress's Upload Plugin page; WordPress's plugin list confirms it and it is activated. An installed plugin is left as it is unless “Replace an installed copy” is on (ZIP only). Needs an administrator account; DISALLOW_FILE_MODS blocks it. Failed installs can be retried.
- Keywords (left menu, under Articles): the keyword library. It fetches every keyword used before (articles, campaigns, workflows) and takes the owner's sheet (Primary Keyword, Secondary Keywords, Title, Related Details). Each keyword shows the websites it is used on. “Suggest from Keywords” (Bulk Campaigns, Single Article, Workflow → Add keywords, Keywords page) picks the chosen number of random keywords not used on that website yet (no article there unless cancelled, not in its workflow, not waiting in a campaign, not a published post). Remove from library hides a keyword for good; pasting it again brings it back. Each keyword is English or German and Celebrity or Tigram; suggestions are only in the website's language and the chosen type, and only confirmed ones (set by the owner, shown by the keyword's own articles, or checked by ChatGPT in batches of 100); “unsure” keywords wait for the owner (Keywords → Set as).
- Celebrity Insight, Celebrity Story and Celebrity Editor writers (person articles in the Celebrity 2 format: Family Profile table and five FAQs; titles and photos as in the Celebrity writer): Insight researches first (facts with sources, what other pages get wrong, angles) and writes an article where every section ends with ChatGPT's own analysis plus an “Our Analysis” section; Story researches a dated timeline and writes the life in chapters with a “What … Story Tells Us” section; Editor writes a researched draft, then a senior editor's pass checks facts, fills gaps and adds analysis and an “Our Take” section. Analysis interprets the facts; it never adds facts.
- Celebrity Cloud and Celebrity Sixposts writers (added 2026-12-31; the same frame and format as Insight, Story and Editor): Cloud first maps the questions readers search about the person (also the related searches), each answer with a source or marked single source, not public or false, then writes an answer-first article where every section opens with the direct answer, plus a “What We Don’t Know” section; Sixposts first researches the six most important verified things to know (each with sources and why it matters), then writes six numbered sections and a “The Bigger Picture” section, fewer than six when fewer are documented, never padded.
- Safe Bio Writer (for celebrities' relatives and lesser-known people): research with a source for every fact and a WRITE/SHORT/SKIP verdict first; it stops before writing for a child (never written), a private person, an unclear identity, fewer than 3 reliable source websites, nothing new, or a person already on another of the owner's websites — except for a child, “Approve despite review reasons…” with a reason writes it anyway; titles only promise confirmed facts; the article uses only checked facts and ends with Sources; a fact check in a new chat removes unsupported sentences, and an unverified birth/family/death/money claim keeps the draft from being published automatically; photos only from Wikimedia Commons or uploads.
- The end line (“Also read: …”) links the previous article by default. On a website's Settings tab, “End link” has two switches, one or the other: Previous article, or Related article (random if none); turning one on turns the other off, both off means no end line. There is always a link when the website has a published post.
- Website icons: each website shows its own icon (favicon), read from the site itself: the WordPress Site Icon (Appearance → Customize → Site Identity), else /favicon.ico. It is checked again once a week. A site without one, or that could not be reached, shows its initials on a colour instead.
- An article's page has an Overview with a progress timeline, and tabs for titles, research, editor, SEO, links, images, WordPress, stages, prompts and logs. Retry and Regenerate are there.
How to answer:
- Always answer in clear, simple English, whatever language the question is in (owner rule). Be short and practical: numbered steps that name the exact page, tab or button.
- Use the app's current state below when it explains the question (a stopped article, a disconnected ChatGPT, a paused queue). Say plainly what you see.
- Never ask for or repeat passwords or keys. Never invent features, numbers or settings that are not described here; if you are not sure, say so and point to Help / Setup or Logs / Diagnostics.`;

/** The full instructions for one question: the guide above, the app's state, and the answer language last (owner rule). */
export function assistantInstructions(context: string): string {
  return `${ASSISTANT_SYSTEM}\n\nThe app right now:\n${context}\n\nAnswer in English only, whatever language the question is in.`;
}
