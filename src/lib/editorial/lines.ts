import { db } from '@/lib/db';

/**
 * The New UI's live line under the title of each editorial tool, and the hub's cards
 * (owner request 2026-12-30, “har page ka ui set krde”). Counts only what is stored; nothing is estimated.
 * The format functions are pure so they can be tested without a database.
 */

export interface HumanizerCounts {
  total: number;
  working: number;
  toCompare: number;
  applied: number;
  failed: number;
}
export interface PlagiarismCounts {
  total: number;
  running: number;
  finished: number;
  failed: number;
}
export interface EvidenceCounts {
  claims: number;
  articles: number;
  verified: number;
  /** Contradicted or disputed claims you have not decided yet. */
  toDecide: number;
}
export interface DuplicateCounts {
  /** Articles with an open HIGH or MEDIUM overlap (what the page lists first). */
  toReview: number;
  high: number;
  kept: number;
}

const plural = (n: number, word: string) => `${n.toLocaleString('en')} ${n === 1 ? word : `${word}s`}`;
const join = (parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' · ');

export function humanizerLine(c: HumanizerCounts): string {
  if (!c.total) return 'No humanizer run yet';
  return join([plural(c.total, 'run'), c.working ? `${c.working} working` : null, c.toCompare ? `${c.toCompare} ready to compare` : null, c.applied ? `${c.applied} applied` : null, c.failed ? `${c.failed} failed` : null]);
}

export function plagiarismLine(c: PlagiarismCounts): string {
  if (!c.total) return 'No check yet';
  return join([plural(c.total, 'check'), c.running ? `${c.running} running` : null, c.finished ? `${c.finished} finished` : null, c.failed ? `${c.failed} failed` : null]);
}

export function evidenceLine(c: EvidenceCounts): string {
  if (!c.claims) return 'No research claims yet';
  return join([`${plural(c.claims, 'claim')} in ${plural(c.articles, 'article')}`, `${c.verified} verified`, c.toDecide ? `${c.toDecide} contradicted or disputed for you to decide` : 'none waiting for you']);
}

export function duplicatesLine(c: DuplicateCounts): string {
  if (!c.toReview) return join(['No overlap to review', c.kept ? `${c.kept} kept by you` : null]);
  return join([`${plural(c.toReview, 'article')} to review`, c.high ? `${c.high} with high overlap` : null, c.kept ? `${c.kept} kept by you` : null]);
}

export async function humanizerCounts(): Promise<HumanizerCounts> {
  const [groups, toCompare, applied] = await Promise.all([
    db.humanizerRun.groupBy({ by: ['status'], _count: { _all: true } }),
    db.humanizerRun.count({ where: { status: 'COMPLETED', appliedAt: null } }),
    db.humanizerRun.count({ where: { appliedAt: { not: null } } }),
  ]);
  const n = (list: string[]) => groups.filter((g) => list.includes(g.status)).reduce((s, g) => s + g._count._all, 0);
  return { total: n(['QUEUED', 'WAITING', 'COMPLETED', 'FAILED', 'CANCELLED']), working: n(['QUEUED', 'WAITING']), toCompare, applied, failed: n(['FAILED']) };
}

export async function plagiarismCounts(): Promise<PlagiarismCounts> {
  const groups = await db.plagiarismCheck.groupBy({ by: ['status'], _count: { _all: true } });
  const n = (list: string[]) => groups.filter((g) => list.includes(g.status)).reduce((s, g) => s + g._count._all, 0);
  return { total: n(['QUEUED', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED']), running: n(['QUEUED', 'RUNNING']), finished: n(['COMPLETED']), failed: n(['FAILED']) };
}

export async function evidenceCounts(): Promise<EvidenceCounts> {
  const [claims, articles, verified, toDecide] = await Promise.all([
    db.claimEvidence.count(),
    db.claimEvidence.groupBy({ by: ['taskId'] }).then((g) => g.length),
    db.claimEvidence.count({ where: { status: 'VERIFIED' } }),
    db.claimEvidence.count({ where: { status: { in: ['CONTRADICTED', 'DISPUTED'] }, ownerDecision: null } }),
  ]);
  return { claims, articles, verified, toDecide };
}

export async function duplicateCounts(): Promise<DuplicateCounts> {
  const [open, high, kept] = await Promise.all([
    db.duplicateMatch.groupBy({ by: ['taskId'], where: { status: 'OPEN', severity: { in: ['HIGH', 'MEDIUM'] } } }).then((g) => g.length),
    db.duplicateMatch.groupBy({ by: ['taskId'], where: { status: 'OPEN', severity: 'HIGH' } }).then((g) => g.length),
    db.duplicateMatch.groupBy({ by: ['taskId'], where: { status: 'OVERRIDDEN' } }).then((g) => g.length),
  ]);
  return { toReview: open, high, kept };
}
