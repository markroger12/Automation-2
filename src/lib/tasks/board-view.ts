/**
 * The Article Queue's New UI board (owner request 2026-12-29, with a macOS-style mockup): what each row, card and the
 * article panel say. Plain functions, so the page and the tests read the same rules. Nothing is made up: a time still
 * to come is the median of this computer's own finished runs of that step, and a number that is not known shows “—”.
 */
import { RUNNING_STATUSES } from '../domain';

export type Tone = 'blue' | 'orange' | 'green' | 'red' | 'gray';

/** An article page's line under its title (New UI, owner request 2026-12-30): its state, who writes it, where, how far. */
export function articleLine(t: { status: string; writer: string; website: string; language: string; percent: number; wpPostId?: number | null }): string {
  return [boardStatus(t.status).label, t.writer, t.website, t.language, `${t.percent}%`, t.wpPostId ? `WordPress draft #${t.wpPostId}` : null].filter(Boolean).join(' · ');
}

/** The short status a row shows, with its dot colour. */
export function boardStatus(status: string): { label: string; tone: Tone } {
  switch (status) {
    case 'QUEUED':
      return { label: 'Queued', tone: 'gray' };
    case 'AWAITING_TITLE_APPROVAL':
      return { label: 'Approve title', tone: 'orange' };
    case 'AWAITING_ARTICLE_APPROVAL':
      return { label: 'Approve article', tone: 'orange' };
    case 'NEEDS_REVIEW':
      return { label: 'Needs review', tone: 'orange' };
    case 'LOGIN_REQUIRED':
      return { label: 'Sign-in needed', tone: 'orange' };
    case 'PAUSED':
      return { label: 'Paused', tone: 'orange' };
    case 'FAILED':
      return { label: 'Failed', tone: 'red' };
    case 'CANCELLED':
      return { label: 'Cancelled', tone: 'gray' };
    case 'DRAFT_CREATED':
      return { label: 'Draft ready', tone: 'green' };
    case 'COMPLETED':
      return { label: 'Verified', tone: 'green' };
    default:
      return { label: 'Running', tone: 'blue' };
  }
}

export const TONE_DOT: Record<Tone, string> = {
  blue: 'bg-[#0a7aff]',
  orange: 'bg-[#ff9f0a]',
  green: 'bg-[#30c552]',
  red: 'bg-[#ff3b30]',
  gray: 'bg-[#a1a1a6]',
};

export interface StepInfo {
  /** Steps finished (or skipped). */
  done: number;
  total: number;
  /** The step the article is on (or stopped at); null before the first step. */
  label: string | null;
}

/** “Images 9/17”: the step an article is on, from its own steps. */
export function stepInfo(stages: { key: string; label: string; status: string }[], currentKey: string | null): StepInfo {
  const done = stages.filter((s) => s.status === 'COMPLETED' || s.status === 'SKIPPED').length;
  const current = (currentKey ? stages.find((s) => s.key === currentKey) : undefined) ?? stages.find((s) => s.status !== 'COMPLETED' && s.status !== 'SKIPPED');
  return { done, total: stages.length, label: current?.label ?? null };
}

/** What the Step column says for a row. */
export function stepText(row: { status: string; wpPostId: number | null; step?: StepInfo; job?: { runAt: string } | null }, now: Date = new Date()): string {
  if (row.status === 'DRAFT_CREATED') return row.wpPostId ? `Draft #${row.wpPostId}` : 'Draft ready';
  if (row.status === 'COMPLETED') return 'Verified';
  if (row.status === 'QUEUED') {
    const at = row.job ? new Date(row.job.runAt) : null;
    if (at && at.getTime() > now.getTime() + 60_000) return `Starts ${clock(at, now)}`;
    return 'Waiting for a slot';
  }
  return row.step?.label ?? '—';
}

/** The step bar's share and colour. */
export function stepBar(row: { status: string; step?: StepInfo }): { percent: number; tone: Tone } {
  const s = row.step;
  const percent = row.status === 'DRAFT_CREATED' || row.status === 'COMPLETED' ? 100 : s && s.total ? Math.round((s.done / s.total) * 100) : 0;
  return { percent, tone: boardStatus(row.status).tone };
}

function clock(at: Date, now: Date): string {
  const time = at.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((day(at) - day(now)) / 86_400_000);
  if (days === 0) return time;
  if (days === 1) return `tomorrow ${time}`;
  return `${at.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} ${time}`;
}

/** “now”, “4 min”, “1 h”, “3 d” (the Updated column). */
export function shortAgo(value: string | Date | null | undefined, now: Date = new Date()): string {
  if (!value) return '—';
  const t = new Date(value).getTime();
  if (Number.isNaN(t)) return '—';
  const s = Math.max(0, Math.round((now.getTime() - t) / 1000));
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  if (s < 86_400) return `${Math.floor(s / 3600)} h`;
  return `${Math.floor(s / 86_400)} d`;
}

/** “43 s”, “2 m 18 s”, “1 h 5 m” (how long a finished step took). */
export function stepDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) return '—';
  if (ms < 1000) return '<1 s';
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} m ${s % 60} s`;
  return `${Math.floor(m / 60)} h ${m % 60} m`;
}

/** “~30 s”, “~2 min”: the usual time of a step on this computer (median of its own finished runs). */
export function estimate(ms: number | null | undefined): string | null {
  if (!ms || !Number.isFinite(ms) || ms <= 0) return null;
  if (ms < 55_000) return `~${Math.max(5, Math.round(ms / 5000) * 5)} s`;
  return `~${Math.round(ms / 60_000)} min`;
}

/** “6 min 12 s” (the article panel's Time so far). */
export function elapsed(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) return '—';
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ${s % 60} s`;
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}

/** The status counts the toolbar, the cards and the side menu show. */
export interface Buckets {
  all: number;
  queued: number;
  running: number;
  /** Waiting for the owner: approvals, review, sign-in or pause, failed. */
  needs: number;
  approvals: number;
  review: number;
  paused: number;
  failed: number;
  draft: number;
  cancelled: number;
  /** Not finished yet (queued, running or waiting for the owner). */
  unfinished: number;
}

const RUNNING = new Set<string>(RUNNING_STATUSES);

export function buckets(byStatus: Record<string, number>): Buckets {
  const b: Buckets = { all: 0, queued: 0, running: 0, needs: 0, approvals: 0, review: 0, paused: 0, failed: 0, draft: 0, cancelled: 0, unfinished: 0 };
  for (const [status, raw] of Object.entries(byStatus)) {
    const n = Number(raw) || 0;
    b.all += n;
    if (status === 'QUEUED') b.queued += n;
    else if (RUNNING.has(status)) b.running += n;
    else if (status === 'AWAITING_TITLE_APPROVAL' || status === 'AWAITING_ARTICLE_APPROVAL') b.approvals += n;
    else if (status === 'NEEDS_REVIEW') b.review += n;
    else if (status === 'LOGIN_REQUIRED' || status === 'PAUSED') b.paused += n;
    else if (status === 'FAILED') b.failed += n;
    else if (status === 'DRAFT_CREATED' || status === 'COMPLETED') b.draft += n;
    else b.cancelled += n;
  }
  b.needs = b.approvals + b.review + b.paused + b.failed;
  b.unfinished = b.queued + b.running + b.needs;
  return b;
}

/** The board's tabs and filter groups. */
export type BoardGroup = 'all' | 'running' | 'needs' | 'draft' | 'queued' | 'review' | 'paused' | 'failed' | 'cancelled';

/** How many articles a tab of the board shows, from the counts of each kind (“Review / approval” has both). */
export function groupTotal(b: Buckets, group: BoardGroup): number {
  return group === 'review' ? b.approvals + b.review : b[group];
}

/** “2 approvals · 1 review” (the Needs you card): the largest parts first, at most two. */
export function needsLine(b: Pick<Buckets, 'approvals' | 'review' | 'paused' | 'failed'>): string {
  const parts = [
    { n: b.approvals, one: 'approval', many: 'approvals' },
    { n: b.review, one: 'review', many: 'reviews' },
    { n: b.failed, one: 'failed', many: 'failed' },
    { n: b.paused, one: 'paused', many: 'paused' },
  ]
    .filter((p) => p.n > 0)
    .sort((x, y) => y.n - x.n)
    .slice(0, 2);
  return parts.length ? parts.map((p) => `${p.n} ${p.n === 1 ? p.one : p.many}`).join(' · ') : 'Nothing waiting';
}

const ORIGIN_WORDS: Record<string, string> = { CHATGPT: 'from ChatGPT', UPLOADED: 'uploaded', WIKIMEDIA: 'from Wikimedia', GENERATED: 'generated' };

/** The photos of an article: how many, where most came from, and the one the panel shows. */
export function photoSummary(assets: { id: string; role: string; origin: string; status: string }[]): { count: number; origin: string | null; showId: string | null } {
  const usable = assets.filter((a) => a.status !== 'REJECTED' && a.status !== 'FAILED' && a.role !== 'LOGO' && a.role !== 'TEMPLATE_PHOTO');
  // The source photos (not the rendered featured image, which already carries text).
  const photos = usable.filter((a) => a.origin !== 'RENDERED');
  const byOrigin = new Map<string, number>();
  for (const p of photos) byOrigin.set(p.origin, (byOrigin.get(p.origin) ?? 0) + 1);
  const top = [...byOrigin.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  const show = photos.find((p) => p.role === 'UPLOAD') ?? photos.find((p) => p.role === 'FEATURED') ?? photos[0] ?? usable.find((a) => a.role === 'FEATURED') ?? null;
  return { count: photos.length, origin: top ? (ORIGIN_WORDS[top] ?? null) : null, showId: show?.id ?? null };
}

/** “3 from ChatGPT”, “1 uploaded”, “None yet”. */
export function photoLine(p: { count: number; origin: string | null }): string {
  if (!p.count) return 'None yet';
  return p.origin ? `${p.count} ${p.origin}` : String(p.count);
}

/** The list's source under a title-less row: “Bulk campaign · line 9”, “Workflow”, “Single article”. */
export function sourceLine(source: string, campaignLine: number | null): string {
  if (source === 'BULK') return campaignLine ? `Bulk campaign · line ${campaignLine}` : 'Bulk campaign';
  if (source === 'WORKFLOW') return 'Workflow';
  if (source === 'REFRESH') return 'Content refresh';
  if (source === 'BENCHMARK') return 'Benchmark';
  return 'Single article';
}

/** Initials for a photo placeholder (“Hazel Vorice McCord” → “HM”). */
export function initials(text: string): string {
  const words = text.split(/\s+/).filter((w) => /\p{L}/u.test(w));
  if (!words.length) return '?';
  const first = [...words[0]].find((c) => /\p{L}/u.test(c)) ?? '';
  const last = words.length > 1 ? ([...words[words.length - 1]].find((c) => /\p{L}/u.test(c)) ?? '') : '';
  return (first + last).toUpperCase();
}

/**
 * Article History's Export CSV link: the board's own filters (status, website, writer, search, created from/to, sort)
 * without its paging and extras, since the export reads every matching article in pages itself.
 */
export function exportHref(boardQuery: string): string {
  const p = new URLSearchParams(boardQuery);
  for (const k of ['view', 'limit', 'offset']) p.delete(k);
  return `/api/tasks/export?${p.toString()}`;
}
