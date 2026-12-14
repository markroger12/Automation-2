import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { dataPaths } from '@/lib/paths';

/**
 * Single-worker ownership of the data directory.
 *
 * The lock file is created atomically with the `wx` flag. It stores worker ID,
 * PID, hostname and a heartbeat timestamp. A lock is stale (and may be taken
 * over) only if its heartbeat is older than the TTL AND, on the same host, its
 * PID is no longer alive. The server never assumes a worker is alive merely
 * because a heartbeat row exists — see src/lib/health.ts.
 *
 * A PID that is alive is not proof (owner report 2026-12-14: “The worker keeps stopping … A worker process
 * (PID 10368) still exists but its heartbeat is 69660s old”): when the computer restarts or the app is ended
 * abruptly, the lock stays behind, and Windows soon gives the same PID to another program. So for a lock without a
 * heartbeat, the process is checked: started after the lock was written, or not running a worker → the PID was
 * reused and the lock is taken over; a worker of this app that stopped answering → it is stopped first
 * (acquireWorkerLock); a process that cannot be checked → the lock is taken over once it has had no heartbeat for
 * half an hour, without stopping anything (an old worker that wakes up stops by itself at its next heartbeat).
 */
export interface LockInfo {
  workerId: string;
  pid: number;
  hostname: string;
  startedAt: string;
  heartbeatAt: string;
  version: string;
}

export const LOCK_TTL_MS = 60_000;
/** A worker of this app with no heartbeat for this long has stopped answering (it heartbeats every 10 s). */
export const HUNG_AFTER_MS = 2 * 60_000;
/** A lock whose process cannot be checked is taken over after this long without a heartbeat. */
export const UNVERIFIED_TAKEOVER_MS = 30 * 60_000;

export function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM means the process exists but belongs to someone else.
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** What the system says about a running process, or null when it cannot tell. */
export interface ProcessFacts {
  /** When the process started (ms since 1970), when known. */
  startedAtMs: number | null;
  commandLine: string | null;
}

function windowsFacts(pid: number): ProcessFacts | null {
  const shell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const script = `$p = Get-CimInstance -ClassName Win32_Process -Filter 'ProcessId = ${pid}'; if ($p) { @{ c = $p.CommandLine; s = $p.CreationDate.ToUniversalTime().ToString('o') } | ConvertTo-Json -Compress } else { 'null' }`;
  const out = execFileSync(shell, ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', timeout: 20_000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  const json = JSON.parse(out || 'null') as { c?: string | null; s?: string | null } | null;
  if (!json) return null;
  const started = json.s ? Date.parse(json.s) : NaN;
  return { startedAtMs: Number.isFinite(started) ? started : null, commandLine: typeof json.c === 'string' && json.c ? json.c : null };
}

function linuxFacts(pid: number): ProcessFacts | null {
  const commandLine = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').filter(Boolean).join(' ') || null;
  let startedAtMs: number | null = null;
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    const ticks = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19]);
    const boot = Number(/^btime (\d+)$/m.exec(fs.readFileSync('/proc/stat', 'utf8'))?.[1]);
    if (Number.isFinite(ticks) && Number.isFinite(boot)) startedAtMs = (boot + ticks / 100) * 1000;
  } catch {
    /* the start time stays unknown */
  }
  return { startedAtMs, commandLine };
}

/** The process's start time and command line, from the system itself (PowerShell on Windows, /proc on Linux). */
export function processFacts(pid: number): ProcessFacts | null {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  try {
    if (process.platform === 'win32') return windowsFacts(pid);
    if (process.platform === 'linux') return linuxFacts(pid);
    const commandLine = execFileSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8', timeout: 10_000, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return commandLine ? { startedAtMs: null, commandLine } : null;
  } catch {
    return null;
  }
}

/** How a worker of this app is started: the desktop app (dist/worker.mjs), npm run worker / start:all (src/worker/index.ts). */
const WORKER_COMMAND = /(?:^|[\\/\s"'])worker\.mjs\b|src[\\/]worker[\\/]index\.ts\b/i;

/**
 * Who holds a lock: `reused` — another program now has the PID (it started after the lock was written, or it does not
 * run a worker); `worker` — a worker of this app; `unknown` — the system could not say.
 */
export function lockHolder(info: Pick<LockInfo, 'startedAt'>, facts: ProcessFacts | null): 'reused' | 'worker' | 'unknown' {
  if (!facts) return 'unknown';
  const lockStarted = Date.parse(info.startedAt);
  // A worker writes its lock after it started: a process that started later is another program (10 s for clock steps).
  if (facts.startedAtMs !== null && Number.isFinite(lockStarted) && facts.startedAtMs > lockStarted + 10_000) return 'reused';
  if (facts.commandLine) return WORKER_COMMAND.test(facts.commandLine) ? 'worker' : 'reused';
  return 'unknown';
}

/** The lock is busy for now: try again after `retryAfterMs` (an owner that may still answer). */
export class LockBusyError extends Error {
  constructor(
    message: string,
    readonly retryAfterMs: number,
  ) {
    super(message);
    this.name = 'LockBusyError';
  }
}

/** A worker of this app holds the lock but has stopped answering: stop it, then take the lock (acquireWorkerLock). */
export class HungWorkerError extends Error {
  constructor(
    message: string,
    readonly pid: number,
    readonly ageMs: number,
  ) {
    super(message);
    this.name = 'HungWorkerError';
  }
}

export function formatAge(ms: number): string {
  const min = Math.max(1, Math.round(ms / 60_000));
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  return min % 60 ? `${h} h ${min % 60} min` : `${h} h`;
}

export function readLock(file = dataPaths.workerLock()): LockInfo | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as LockInfo;
    if (typeof parsed.workerId !== 'string' || typeof parsed.pid !== 'number') return null;
    return parsed;
  } catch {
    return null;
  }
}

export type LockState = { state: 'free' } | { state: 'held'; info: LockInfo; alive: boolean; ageMs: number } | { state: 'corrupt' };

export function inspectLock(file = dataPaths.workerLock(), now = Date.now()): LockState {
  if (!fs.existsSync(file)) return { state: 'free' };
  const info = readLock(file);
  if (!info) return { state: 'corrupt' };
  const ageMs = now - new Date(info.heartbeatAt).getTime();
  const alive = info.hostname === os.hostname() ? isPidAlive(info.pid) : ageMs < LOCK_TTL_MS;
  return { state: 'held', info, alive, ageMs };
}

export class WorkerLock {
  readonly workerId = `worker-${randomUUID()}`;
  private info: LockInfo | null = null;
  /** Why an earlier lock was taken over, for the worker's log (null when the lock was free). */
  recovered: string | null = null;
  private readonly facts: (pid: number) => ProcessFacts | null;
  private readonly checked = new Map<string, ProcessFacts | null>();

  constructor(
    private readonly file = dataPaths.workerLock(),
    private readonly version = '3.0.0',
    options: { facts?: (pid: number) => ProcessFacts | null } = {},
  ) {
    this.facts = options.facts ?? processFacts;
  }

  /** Checked once per earlier lock (PowerShell takes a moment on Windows). */
  private holder(info: LockInfo): 'reused' | 'worker' | 'unknown' {
    const key = `${info.workerId}:${info.pid}`;
    if (!this.checked.has(key)) this.checked.set(key, this.facts(info.pid));
    return lockHolder(info, this.checked.get(key) ?? null);
  }

  /** Acquire the lock or throw a clear error naming the current owner. */
  acquire(): LockInfo {
    this.recovered = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      const now = new Date().toISOString();
      const info: LockInfo = { workerId: this.workerId, pid: process.pid, hostname: os.hostname(), startedAt: now, heartbeatAt: now, version: this.version };
      try {
        const fd = fs.openSync(this.file, 'wx');
        fs.writeSync(fd, JSON.stringify(info, null, 2));
        fs.closeSync(fd);
        this.info = info;
        return info;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        const state = inspectLock(this.file);
        if (state.state === 'held' && (state.alive && state.ageMs < LOCK_TTL_MS)) {
          throw new LockBusyError(
            `Another worker already owns this data directory (worker ${state.info.workerId}, PID ${state.info.pid} on ${state.info.hostname}, heartbeat ${Math.round(state.ageMs / 1000)}s ago). Only one worker may run per data directory.`,
            5_000,
          );
        }
        if (state.state === 'held' && state.alive && state.info.hostname === os.hostname() && state.ageMs >= LOCK_TTL_MS) {
          const { pid } = state.info;
          const age = formatAge(state.ageMs);
          // This process has that PID now, so the lock's owner is long gone (never stop ourselves).
          const holder = pid === process.pid ? 'reused' : this.holder(state.info);
          if (holder === 'worker') {
            if (state.ageMs < HUNG_AFTER_MS) throw new LockBusyError(`An earlier worker (PID ${pid}) has not answered for ${age}; waiting a little before stopping it.`, 10_000);
            throw new HungWorkerError(`An earlier worker (PID ${pid}) has not answered for ${age}.`, pid, state.ageMs);
          }
          if (holder === 'unknown') {
            if (state.ageMs < UNVERIFIED_TAKEOVER_MS) throw new LockBusyError(`The process that holds the worker lock (PID ${pid}) could not be checked; its last heartbeat was ${age} ago. Waiting until it has had none for ${formatAge(UNVERIFIED_TAKEOVER_MS)}.`, 30_000);
            this.recovered = `The worker lock had no heartbeat for ${age} and its process (PID ${pid}) could not be checked, so this worker took it over without stopping anything. If that old worker ever answers again, it stops by itself.`;
          } else {
            this.recovered = `The worker lock was left behind by a worker that ended without closing (${age} ago); its PID ${pid} now belongs to another program. This worker took it over.`;
          }
        }
        if (state.state === 'held' && !state.alive) this.recovered = `The worker lock was left behind by a worker that ended without closing (PID ${state.info.pid}, last heartbeat ${formatAge(state.ageMs)} ago). This worker took it over.`;
        // Stale (dead PID / reused PID / expired foreign heartbeat) or corrupt: take over via atomic rename.
        const stale = `${this.file}.stale-${Date.now()}`;
        try {
          fs.renameSync(this.file, stale);
          fs.rmSync(stale, { force: true });
        } catch {
          /* another process raced us; retry */
        }
      }
    }
    throw new Error('Could not acquire the worker lock after recovering a stale lock. Try again.');
  }

  /** Refresh the heartbeat; returns false if ownership was lost. */
  heartbeat(): boolean {
    if (!this.info) return false;
    const current = readLock(this.file);
    if (!current || current.workerId !== this.workerId) return false;
    this.info = { ...this.info, heartbeatAt: new Date().toISOString() };
    const tmp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.info, null, 2));
    fs.renameSync(tmp, this.file);
    return true;
  }

  release(): void {
    const current = readLock(this.file);
    if (current && current.workerId === this.workerId) fs.rmSync(this.file, { force: true });
    this.info = null;
  }
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** End a process and wait (asynchronously, so a child can be reaped) until it is gone. */
export async function endProcess(pid: number, waitMs = 10_000): Promise<boolean> {
  const gone = async (ms: number) => {
    for (const until = Date.now() + ms; Date.now() < until; await sleep(250)) if (!isPidAlive(pid)) return true;
    return !isPidAlive(pid);
  };
  try {
    process.kill(pid, 'SIGTERM'); // on Windows this ends the process at once
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ESRCH') return true;
    return false;
  }
  if (await gone(waitMs)) return true;
  try {
    process.kill(pid, 'SIGKILL');
  } catch {
    /* already gone, or not ours to end */
  }
  return gone(5_000);
}

/**
 * Take the worker lock, waiting while an earlier owner may still answer, and stopping a worker of this app that has
 * stopped answering. Returns null when `shouldStop` asked to give up while waiting. Notes say what was recovered.
 */
export async function acquireWorkerLock(
  lock: WorkerLock,
  options: { maxWaitMs?: number; shouldStop?: () => boolean; onWait?: (message: string) => void; end?: (pid: number) => Promise<boolean>; pollMs?: number } = {},
): Promise<{ info: LockInfo; notes: string[] } | null> {
  const until = Date.now() + (options.maxWaitMs ?? 40 * 60_000);
  const notes: string[] = [];
  const end = options.end ?? ((pid: number) => endProcess(pid));
  const ended = new Set<number>();
  let lastSaid = '';
  for (;;) {
    if (options.shouldStop?.()) return null;
    try {
      const info = lock.acquire();
      if (lock.recovered) notes.push(lock.recovered);
      return { info, notes };
    } catch (error) {
      if (error instanceof HungWorkerError) {
        if (!ended.has(error.pid) && (await end(error.pid))) {
          ended.add(error.pid);
          notes.push(`${error.message} It was stopped, and this worker took over.`);
          continue;
        }
        throw new Error(
          `${error.message} It could not be stopped automatically. Open Task Manager → Details, end “Blog Automation Studio” with PID ${error.pid} (or restart the computer); the app then starts the worker by itself.`,
        );
      }
      if (!(error instanceof LockBusyError) || Date.now() >= until) throw error;
      if (error.message !== lastSaid) options.onWait?.(error.message);
      lastSaid = error.message;
      await sleep(options.pollMs ?? error.retryAfterMs);
    }
  }
}
