import { db } from '../db';
import { log } from '../log';
import { savePageCopy } from '../page-copies';
import { enqueue } from '../queue';
import { inspectionProperty, searchConsoleHome } from '../workflow/search-console';
import { resolveWebsiteProperty } from './property';
import { DESKTOP_AGENT_ID } from '../agent/desktop';

/** Who makes a request, and where the owner signs in for it: the desktop app's Search Console tab, or Automation Chrome. */
const maker = (installId: string) => (installId === DESKTOP_AGENT_ID ? 'The app' : 'Automation Chrome');
const signInPlace = (installId: string) => (installId === DESKTOP_AGENT_ID ? "the app's Search Console tab" : 'Automation Chrome');

/**
 * “Request indexing” as the owner does it (owner request): open the URL in Search Console's URL Inspection and click
 * REQUEST INDEXING. Google offers no API for this button (the URL Inspection API only reads the status, and the
 * Indexing API is not used), so Automation Chrome does it with the Google account signed in there. A request is never
 * proof of indexing: “Indexed” comes from Google search (owner request: the search API, not Search Console).
 */

export const GSC_QUEUE = 'gsc';
/** Google's sign-in page, continuing to Search Console: opened in Automation Chrome for the owner to sign in there. */
export const GOOGLE_SIGNIN_URL = `https://accounts.google.com/ServiceLogin?continue=${encodeURIComponent('https://search.google.com/search-console')}`;
/**
 * Reasons a request waits that signing in can clear: no request was made. Not the daily limit, and not an error (the
 * click may have reached Google: owner rule, one request per article per day).
 */
const ASK_AGAIN_NOW = ['NOT_SIGNED_IN', 'HUMAN_CHECK'];
/** Owner rule (2026-11-04): at most one indexing request per article per day; Google search is checked a day after it. */
export const REQUEST_EVERY_MS = 24 * 3600_000;
/** Owner rule (2026-11-07: “request indexing again after 48 hours”): not on Google → requested again 48 hours after the last request. */
export const REQUEST_AGAIN_AFTER_MS = 48 * 3600_000;
const KIND = 'gsc.request-indexing';
const LEASE_MS = 8 * 60_000;

export interface IndexingJobPayload {
  /** The workflow keyword of the post ('' for a post update). */
  keywordId: string;
  /** “Update to latest” (owner request 2026-11-27): the update that changed the post; its result shows the request. */
  postUpdateId?: string | null;
  url: string;
  property: string;
  websiteId: string;
  /** Google's URL Inspection link for the URL (from the URL Inspection API, when the key is connected). */
  inspectLink?: string | null;
}

export type IndexingOutcome = 'REQUESTED' | 'QUOTA' | 'NOT_SIGNED_IN' | 'NO_ACCESS' | 'HUMAN_CHECK' | 'ERROR';

/** Queue one request after an approved update of a published post (once per update). */
export async function queuePostIndexingRequest(p: { postUpdateId: string; url: string; property: string; websiteId: string }, now = new Date()) {
  const payload: IndexingJobPayload = { keywordId: '', postUpdateId: p.postUpdateId, url: p.url, property: p.property, websiteId: p.websiteId };
  return enqueue({ queue: GSC_QUEUE, kind: KIND, idempotencyKey: `gsc-index:post:${p.postUpdateId}`, websiteId: p.websiteId, payload, runAt: now, maxAttempts: 4 });
}

/** Queue one request for a published keyword (once; a repeat call finds the same job). */
export async function queueIndexingRequest(p: IndexingJobPayload, now = new Date()) {
  const { job, created } = await enqueue({ queue: GSC_QUEUE, kind: KIND, idempotencyKey: `gsc-index:${p.keywordId}`, websiteId: p.websiteId, payload: p, runAt: now, maxAttempts: 4 });
  return { job, created };
}

/**
 * The earliest time the next request for a keyword may be made: a day (or `everyMs`) after the last one. The last one
 * is the last request Google accepted (or that the owner marked as made), or an attempt that ended in an error (the
 * click may have reached Google).
 */
export async function nextRequestAllowedAt(keywordId: string, everyMs = REQUEST_EVERY_MS): Promise<Date | null> {
  const kw = await db.workflowKeyword.findUnique({ where: { id: keywordId }, select: { indexingRequestedAt: true } });
  const job = await db.queueJob.findUnique({ where: { idempotencyKey: `gsc-index:${keywordId}` }, select: { errorCode: true, startedAt: true } });
  const times = [kw?.indexingRequestedAt?.getTime() ?? 0, job?.errorCode === 'ERROR' && job.startedAt ? job.startedAt.getTime() : 0];
  const last = Math.max(...times);
  return last ? new Date(last + everyMs) : null;
}

/**
 * Ask again (owner: “if it is not indexed, request again”): the keyword's request is made once more, 48 hours after the
 * last one (owner, 2026-11-07). Returns when it is due; a request Automation Chrome is making right now is left alone.
 */
export async function requestIndexingAgain(p: IndexingJobPayload, now = new Date()): Promise<Date> {
  const allowed = await nextRequestAllowedAt(p.keywordId, REQUEST_AGAIN_AFTER_MS);
  const runAt = allowed && allowed > now ? allowed : now;
  const job = await db.queueJob.findUnique({ where: { idempotencyKey: `gsc-index:${p.keywordId}` } });
  if (!job) {
    await enqueue({ queue: GSC_QUEUE, kind: KIND, idempotencyKey: `gsc-index:${p.keywordId}`, websiteId: p.websiteId, payload: p, runAt, maxAttempts: 4 });
    return runAt;
  }
  if (job.status === 'ACTIVE' && job.leaseUntil && job.leaseUntil > now) return now;
  const before = JSON.parse(job.payload) as IndexingJobPayload;
  const payload: IndexingJobPayload = { ...p, inspectLink: p.inspectLink ?? (before.url === p.url && before.property === p.property ? (before.inspectLink ?? null) : null) };
  await db.queueJob.updateMany({ where: { id: job.id, updatedAt: job.updatedAt }, data: { status: 'WAITING', runAt, attempts: 0, lockedBy: null, leaseUntil: null, startedAt: null, finishedAt: null, error: null, errorCode: null, payload: JSON.stringify(payload) } });
  return runAt;
}

/** The property a request is made in: the website's (detected when the key is connected), else its URL as a URL prefix. */
export async function requestProperty(websiteId: string): Promise<string> {
  const { site, property } = await resolveWebsiteProperty(websiteId);
  return property ?? inspectionProperty(null, site.publicUrl);
}

/**
 * “Request indexing” on the keyword queue (owner request): Automation Chrome makes the request now, also when the
 * workflow switch is off or an earlier request was answered (that request is asked again: one per keyword). A request
 * Automation Chrome is making right now is left alone ('running').
 */
export async function requestIndexingNow(p: IndexingJobPayload, now = new Date()): Promise<{ result: 'queued' | 'running' | 'later'; at: Date }> {
  // Owner rule: one request per article per day — a request asked for within a day of the last one waits for that day.
  const allowed = await nextRequestAllowedAt(p.keywordId);
  const runAt = allowed && allowed > now ? allowed : now;
  const job = await db.queueJob.findUnique({ where: { idempotencyKey: `gsc-index:${p.keywordId}` } });
  if (!job) {
    await enqueue({ queue: GSC_QUEUE, kind: KIND, idempotencyKey: `gsc-index:${p.keywordId}`, websiteId: p.websiteId, payload: p, runAt, maxAttempts: 4 });
  } else {
    if (job.status === 'ACTIVE' && job.leaseUntil && job.leaseUntil > now) return { result: 'running', at: now };
    const before = JSON.parse(job.payload) as IndexingJobPayload;
    const payload: IndexingJobPayload = { ...p, inspectLink: p.inspectLink ?? (before.url === p.url && before.property === p.property ? (before.inspectLink ?? null) : null) };
    // Compare-and-set, as the extension's claim does: a claim in between wins.
    const reset = await db.queueJob.updateMany({ where: { id: job.id, updatedAt: job.updatedAt }, data: { status: 'WAITING', runAt, attempts: 0, lockedBy: null, leaseUntil: null, startedAt: null, finishedAt: null, error: null, errorCode: null, payload: JSON.stringify(payload) } });
    if (!reset.count) return { result: 'running', at: now };
  }
  if (runAt > now) {
    await setKeyword(p.keywordId, { indexingStatus: `Indexing was requested less than a day ago; the next request (one a day) is made at ${runAt.toISOString()} (asked by you ${now.toISOString()}).` });
    return { result: 'later', at: runAt };
  }
  await setKeyword(p.keywordId, { indexingStatus: `Waiting for Automation Chrome to request indexing in Search Console (asked by you ${now.toISOString()}).` });
  return { result: 'queued', at: now };
}

export async function waitingIndexingRequests(now = new Date()): Promise<number> {
  return db.queueJob.count({ where: { queue: GSC_QUEUE, OR: [{ status: 'WAITING', runAt: { lte: now } }, { status: 'ACTIVE', leaseUntil: { lt: now } }] } });
}

/** The extension takes the next request (an expired one comes back). */
export async function claimIndexingRequest(installId: string, now = new Date()): Promise<{ id: string; url: string; property: string; inspectUrl: string; altUrl: string | null } | null> {
  for (let i = 0; i < 20; i++) {
    const job = await db.queueJob.findFirst({ where: { queue: GSC_QUEUE, OR: [{ status: 'WAITING', runAt: { lte: now } }, { status: 'ACTIVE', leaseUntil: { lt: now } }] }, orderBy: { runAt: 'asc' } });
    if (!job) return null;
    const p = JSON.parse(job.payload) as IndexingJobPayload;
    if (p.postUpdateId) {
      // After an update: only while the update is still in place.
      const u = await db.postUpdate.findUnique({ where: { id: p.postUpdateId }, select: { status: true } });
      if (u?.status !== 'APPLIED') {
        await db.queueJob.updateMany({ where: { id: job.id, updatedAt: job.updatedAt }, data: { status: 'CANCELLED', finishedAt: now, leaseUntil: null, error: 'The update was undone or removed.' } });
        continue;
      }
    } else {
      // Already on Google, or the keyword was deleted: nothing to request.
      const kw = await db.workflowKeyword.findUnique({ where: { id: p.keywordId }, select: { status: true } });
      if (!kw || kw.status === 'INDEXED') {
        await db.queueJob.updateMany({ where: { id: job.id, updatedAt: job.updatedAt }, data: { status: 'CANCELLED', finishedAt: now, leaseUntil: null, error: kw ? 'Google already shows the URL as indexed.' : 'The keyword was deleted.' } });
        continue;
      }
    }
    // Owner rule: one request per article per day, whichever way it was asked for (automatic, again, by the owner).
    const allowed = job.status === 'ACTIVE' || p.postUpdateId ? null : await nextRequestAllowedAt(p.keywordId);
    if (allowed && allowed > now) {
      await db.queueJob.updateMany({ where: { id: job.id, updatedAt: job.updatedAt }, data: { runAt: allowed } });
      continue;
    }
    const taken = await db.queueJob.updateMany({ where: { id: job.id, updatedAt: job.updatedAt }, data: { status: 'ACTIVE', lockedBy: `extension:${installId}`, leaseUntil: new Date(now.getTime() + LEASE_MS), attempts: { increment: 1 }, startedAt: now } });
    if (!taken.count) return null;
    await noteRequest(p, { indexingStatus: `${maker(installId)} is requesting indexing in Search Console (URL Inspection → Request indexing) · ${now.toISOString()}` });
    // As the owner does it (owner's video): the property's page, where the URL is typed into “Inspect any URL in …”;
    // Google's own inspection link as the fallback.
    return { id: job.id, url: p.url, property: p.property, inspectUrl: searchConsoleHome(p.property), altUrl: p.inspectLink ?? null };
  }
  return null;
}

const HOUR = 3600_000;

/** What Automation Chrome saw after clicking (or trying to click) REQUEST INDEXING. */
export async function reportIndexingRequest(input: { jobId: string; installId: string; outcome: IndexingOutcome; message?: string | null; pageCopy?: string }, now = new Date()) {
  const job = await db.queueJob.findUnique({ where: { id: input.jobId } });
  if (!job || job.queue !== GSC_QUEUE) return { ok: false, error: 'Unknown job' };
  // A late or repeated report (lease expired, outbox resend) never changes a job this extension no longer holds.
  if (job.status !== 'ACTIVE' || job.lockedBy !== `extension:${input.installId}`) return { ok: false, error: 'Not claimed by this extension' };
  const p = JSON.parse(job.payload) as IndexingJobPayload;
  // The proof may miss Google's answer, or the page did not take the request: its structure, for the developer.
  const copy = input.pageCopy ? savePageCopy('search-console', input.pageCopy, now) : null;
  if (copy) await log({ level: 'warn', category: 'search', message: `Search Console (${input.outcome.toLowerCase()} for ${p.url}): a copy of the page's structure (no page text) was saved for the developer: Logs / Diagnostics → Page structure copies → ${copy}.` });
  const said = input.message ? ` Google: “${input.message.slice(0, 200)}”.` : '';
  const retry = async (inMs: number, why: string) => {
    if (job.attempts >= job.maxAttempts && input.outcome === 'ERROR') {
      await db.queueJob.update({ where: { id: job.id }, data: { status: 'FAILED', finishedAt: now, leaseUntil: null, error: why.slice(0, 1000), errorCode: input.outcome } });
      await noteRequest(p, { indexingStatus: `Indexing could not be requested after ${job.attempts} tries: ${why} Request it yourself in Search Console (URL Inspection → Request indexing).` });
      return;
    }
    await db.queueJob.update({ where: { id: job.id }, data: { status: 'WAITING', runAt: new Date(now.getTime() + inMs), leaseUntil: null, lockedBy: null, error: why.slice(0, 1000), errorCode: input.outcome } });
    await noteRequest(p, { indexingStatus: `${why} Asked again ${new Date(now.getTime() + inMs).toISOString()}.` });
    await log({ level: 'warn', category: 'search', message: `Indexing not requested yet for ${p.url}: ${why}` });
  };
  switch (input.outcome) {
    case 'REQUESTED':
      await db.queueJob.update({ where: { id: job.id }, data: { status: 'COMPLETED', finishedAt: now, leaseUntil: null, error: null, errorCode: null } });
      // Owner: Google search is checked 24 hours after the request; not on Google → requested again.
      await noteRequest(p, { status: 'INDEXING_REQUESTED', indexingRequestedAt: now, indexCheckAt: new Date(now.getTime() + REQUEST_EVERY_MS), indexingStatus: `Indexing requested in Search Console (URL Inspection → Request indexing) at ${now.toISOString()}.${said} A request is not proof of indexing; Google search is checked 24 hours later (${new Date(now.getTime() + REQUEST_EVERY_MS).toISOString()}).` }, true);
      await log({ category: 'search', message: `Indexing requested in Search Console for ${p.url}.` });
      // Google is signed in now: requests that waited for the sign-in (or a check) are made next, not an hour later.
      await db.queueJob.updateMany({ where: { queue: GSC_QUEUE, status: 'WAITING', errorCode: { in: ['NOT_SIGNED_IN', 'HUMAN_CHECK'] }, runAt: { gt: now } }, data: { runAt: now } });
      break;
    case 'QUOTA':
      // Search Console allows only a few requests a day per property.
      await retry(20 * HOUR, `Search Console's daily limit for indexing requests was reached.${said}`);
      break;
    case 'NOT_SIGNED_IN':
      await retry(HOUR, `Sign in to Google (Search Console) in ${signInPlace(input.installId)}, then the request is made automatically.`);
      break;
    case 'HUMAN_CHECK':
      await retry(HOUR, `Google showed a check (“I'm not a robot”) in ${signInPlace(input.installId)} that was not completed in time.${said} Press “Request now” and complete it in ${signInPlace(input.installId)}, which comes to the front.`);
      break;
    case 'NO_ACCESS':
      await db.queueJob.update({ where: { id: job.id }, data: { status: 'FAILED', finishedAt: now, leaseUntil: null, error: `No access to ${p.property}`, errorCode: input.outcome } });
      await noteRequest(p, { indexingStatus: `The Google account in ${signInPlace(input.installId)} cannot use ${p.property} in Search Console.${said} Sign in with the account that owns the property, then retry the keyword.` });
      break;
    default:
      // The click may have reached Google: the next try is a day later (one request per article per day).
      await retry(24 * HOUR, `Indexing could not be requested (${(input.message ?? 'unknown problem').slice(0, 200)}).`);
  }
  return { ok: true };
}

/** The state of a request, on its keyword or on the post update it is for. */
async function noteRequest(p: IndexingJobPayload, data: { status?: string; indexingRequestedAt?: Date; indexCheckAt?: Date; indexingStatus: string }, onlyIfPublished = false) {
  if (!p.postUpdateId) return setKeyword(p.keywordId, data, onlyIfPublished);
  const u = await db.postUpdate.findUnique({ where: { id: p.postUpdateId }, select: { result: true } });
  if (!u) return;
  const result = JSON.parse(u.result || '{}') as Record<string, unknown>;
  await db.postUpdate.update({ where: { id: p.postUpdateId }, data: { result: JSON.stringify({ ...result, indexing: data.indexingStatus.replace(/ Google search is checked 24 hours later.*$/, ''), ...(data.indexingRequestedAt ? { indexingRequestedAt: data.indexingRequestedAt.toISOString() } : {}) }) } });
}

async function setKeyword(id: string, data: { status?: string; indexingRequestedAt?: Date; indexCheckAt?: Date; indexingStatus: string }, onlyIfPublished = false) {
  // Never step back: a keyword Google already reported as indexed keeps that.
  await db.workflowKeyword.updateMany({ where: { id, status: onlyIfPublished ? { in: ['PUBLISHED', 'INDEXING_REQUESTED'] } : { not: 'INDEXED' } }, data });
}

/** A request not made yet: why it waits, or that it waits or runs (shown next to Google's index status); else null. */
export async function pendingRequestNote(keywordId: string): Promise<string | null> {
  const job = await db.queueJob.findFirst({ where: { queue: GSC_QUEUE, idempotencyKey: `gsc-index:${keywordId}`, status: { in: ['WAITING', 'ACTIVE'] } }, select: { status: true, error: true } });
  if (!job) return null;
  return `Request indexing: ${job.status === 'ACTIVE' ? 'Automation Chrome is making it now.' : (job.error ?? 'waiting for Automation Chrome.')}`;
}

export interface IndexingOverview {
  waiting: number;
  notSignedIn: number;
  quota: number;
  humanCheck: number;
  requested: number;
  /** From the last answer Automation Chrome reported: true after a request or the daily limit, false after a sign-in page. */
  signedIn: boolean | null;
  last: { url: string; outcome: string; at: string; message: string | null } | null;
}

/** What the workflow page shows about the Search Console requests (owner: “how do I know the request was made?”). */
export async function indexingOverview(): Promise<IndexingOverview> {
  const jobs = await db.queueJob.findMany({ where: { queue: GSC_QUEUE }, orderBy: { updatedAt: 'desc' }, take: 1000, select: { status: true, errorCode: true, error: true, finishedAt: true, updatedAt: true, attempts: true, payload: true } });
  const open = jobs.filter((j) => j.status === 'WAITING' || j.status === 'ACTIVE');
  const reported = jobs.find((j) => j.status === 'COMPLETED' || (j.attempts > 0 && j.errorCode));
  const url = (j: { payload: string }) => (JSON.parse(j.payload) as IndexingJobPayload).url;
  return {
    waiting: open.length,
    notSignedIn: open.filter((j) => j.errorCode === 'NOT_SIGNED_IN').length,
    quota: open.filter((j) => j.errorCode === 'QUOTA').length,
    humanCheck: open.filter((j) => j.errorCode === 'HUMAN_CHECK').length,
    requested: jobs.filter((j) => j.status === 'COMPLETED').length,
    signedIn: !reported ? null : reported.status === 'COMPLETED' || reported.errorCode === 'QUOTA' ? true : reported.errorCode === 'NOT_SIGNED_IN' ? false : null,
    last: reported ? { url: url(reported), outcome: reported.status === 'COMPLETED' ? 'REQUESTED' : (reported.errorCode ?? 'ERROR'), at: (reported.finishedAt ?? reported.updatedAt).toISOString(), message: reported.status === 'COMPLETED' ? null : reported.error } : null,
  };
}

/** After signing in: the requests that waited for it (or for a check, or after an error) are made now. Not the daily limit. */
export async function requestWaitingNow(now = new Date()): Promise<{ count: number }> {
  const r = await db.queueJob.updateMany({ where: { queue: GSC_QUEUE, status: 'WAITING', runAt: { gt: now }, OR: [{ errorCode: null }, { errorCode: { in: ASK_AGAIN_NOW } }] }, data: { runAt: now } });
  if (r.count) await log({ category: 'search', message: `${r.count} Search Console request(s) asked again now by the owner.` });
  return { count: r.count };
}

