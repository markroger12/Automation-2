/**
 * The New UI's live line under the title of the remaining pages (owner request 2026-12-30, “har page ka ui set krde”,
 * batch 5). Pure: the pages count, these only word it. Nothing here is estimated.
 */

const plural = (n: number, word: string, many = `${word}s`) => `${n.toLocaleString('en')} ${n === 1 ? word : many}`;
const join = (parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' · ');

export const WORKER_WORD: Record<string, string> = { online: 'Worker online', stale: 'Worker not responding', offline: 'Worker stopped' };
export const EXTENSION_WORD: Record<string, string> = { connected: 'ChatGPT extension connected', stale: 'ChatGPT extension not responding', never: 'ChatGPT extension never connected' };

/** Logs: the last 24 hours by level. */
export function logsLine(c: { total: number; error: number; warn: number }): string {
  if (!c.total) return 'No entries in the last 24 hours';
  return join([`${plural(c.total, 'entry', 'entries')} in the last 24 hours`, c.error ? plural(c.error, 'error') : 'no errors', c.warn ? plural(c.warn, 'warning') : null]);
}

/** Diagnostics: the worker, the extension, the queue and recent errors. */
export function diagnosticsLine(c: { worker: string; extension: string; jobs: number; errors: number }): string {
  return join([WORKER_WORD[c.worker] ?? `Worker ${c.worker}`, EXTENSION_WORD[c.extension] ?? `ChatGPT extension ${c.extension}`, c.jobs ? `${plural(c.jobs, 'job')} queued or running` : 'queue empty', c.errors ? `${plural(c.errors, 'recent error')}` : null]);
}

/** Recovery Center: what needs a look, then the backups. */
export function recoveryLine(c: { open: number; stalled: number; expired: number; backups: number }): string {
  const attention = c.open + c.stalled + c.expired;
  return join([attention ? null : 'Nothing to recover', c.open ? plural(c.open, 'open incident') : null, c.stalled ? plural(c.stalled, 'slow article') : null, c.expired ? plural(c.expired, 'expired lease') : null, plural(c.backups, 'backup')]);
}

/** Productivity: the last hour against the target, the week, the benchmark. */
export function productivityLine(c: { hour: number; target: number; week: number; claim: string }): string {
  const claim = c.claim === 'PASS' ? 'target met' : c.claim === 'FAIL' ? 'target not met' : c.claim === 'SUSPENDED' ? 'claim suspended' : 'no work to measure';
  return join([`${c.hour} of ${c.target} verified drafts in the last hour`, `${c.week} in 7 days`, claim]);
}

/** Setup checklist: the required steps done. */
export function setupLine(c: { done: number; total: number; complete: boolean }): string {
  return c.complete ? `All ${c.total} steps done` : `${c.done} of ${c.total} steps done · ${plural(c.total - c.done, 'step')} to go`;
}

/** Prompt Manager: the stage prompts and which you changed. */
export function promptsLine(c: { total: number; customized: number }): string {
  if (!c.total) return 'No prompts yet';
  return join([plural(c.total, 'prompt'), c.customized ? `${c.customized} changed by you` : 'all as shipped']);
}
