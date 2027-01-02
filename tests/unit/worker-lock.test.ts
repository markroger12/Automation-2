import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { HungWorkerError, LockBusyError, WorkerLock, acquireWorkerLock, inspectLock, isPidAlive, lockHolder, processFacts, type ProcessFacts } from '@/worker/lock';
import { makeTempDir } from '../helpers/temp-dirs';

const tmpLock = () => path.join(makeTempDir('bas-lock-'), 'worker.lock');

describe('single-worker lock', () => {
  it('allows only one live owner', () => {
    const file = tmpLock();
    const a = new WorkerLock(file);
    a.acquire();
    const b = new WorkerLock(file);
    expect(() => b.acquire()).toThrow(/Another worker already owns/);
    expect(a.heartbeat()).toBe(true);
    a.release();
    expect(inspectLock(file).state).toBe('free');
    b.acquire();
    b.release();
  });

  it('recovers a stale lock whose PID is dead', () => {
    const file = tmpLock();
    const deadPid = 999_999_9;
    expect(isPidAlive(deadPid)).toBe(false);
    fs.writeFileSync(
      file,
      JSON.stringify({ workerId: 'old', pid: deadPid, hostname: os.hostname(), startedAt: new Date(0).toISOString(), heartbeatAt: new Date().toISOString(), version: 'x' }),
    );
    const lock = new WorkerLock(file);
    expect(lock.acquire().workerId).toBe(lock.workerId);
    lock.release();
  });

  it('recovers a corrupt lock file', () => {
    const file = tmpLock();
    fs.writeFileSync(file, 'not json');
    const lock = new WorkerLock(file);
    lock.acquire();
    expect(inspectLock(file).state).toBe('held');
    lock.release();
  });

  it('detects lost ownership on heartbeat', () => {
    const file = tmpLock();
    const lock = new WorkerLock(file);
    lock.acquire();
    fs.writeFileSync(file, JSON.stringify({ workerId: 'intruder', pid: process.pid, hostname: os.hostname(), startedAt: '', heartbeatAt: new Date().toISOString(), version: 'x' }));
    expect(lock.heartbeat()).toBe(false);
  });
});

/** A lock file as an earlier worker left it. */
function leftLock(file: string, pid: number, startedAgoMs: number, heartbeatAgoMs: number) {
  const now = Date.now();
  fs.writeFileSync(file, JSON.stringify({ workerId: 'worker-old', pid, hostname: os.hostname(), startedAt: new Date(now - startedAgoMs).toISOString(), heartbeatAt: new Date(now - heartbeatAgoMs).toISOString(), version: 'x' }));
}

const children: ChildProcess[] = [];
/** A real process that stays alive; `args` end up on its command line. */
async function idleProcess(...args: string[]): Promise<ChildProcess> {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1e6)', ...args], { stdio: 'ignore', windowsHide: true });
  children.push(child);
  await new Promise<void>((resolve) => child.once('spawn', () => resolve()));
  return child;
}
const exited = (child: ChildProcess) => new Promise<void>((resolve) => (child.exitCode !== null || child.signalCode !== null ? resolve() : child.once('exit', () => resolve())));

afterEach(() => {
  for (const child of children.splice(0)) if (child.exitCode === null && child.signalCode === null) child.kill();
});

const HOUR = 3600_000;
// Owner report 2026-12-14: “The worker keeps stopping … A worker process (PID 10368) still exists but its heartbeat is
// 69660s old. It may be hung; stop it before starting a new worker.”
describe('a lock left behind by a worker that is gone', () => {
  it('tells a reused PID from a worker of this app, from what the system says about the process', () => {
    const lock = { startedAt: new Date(Date.now() - 19 * HOUR).toISOString() };
    const worker = 'C:\\Users\\me\\AppData\\Local\\Programs\\Blog Automation Studio\\Blog Automation Studio.exe --max-semi-space-size=2 C:\\Users\\me\\AppData\\Local\\Programs\\Blog Automation Studio\\resources\\app\\dist\\worker.mjs';
    expect(lockHolder(lock, { startedAtMs: Date.now() - 2 * HOUR, commandLine: worker })).toBe('reused'); // started after the lock
    expect(lockHolder(lock, { startedAtMs: Date.now() - 20 * HOUR, commandLine: '"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" --type=renderer' })).toBe('reused');
    expect(lockHolder(lock, { startedAtMs: Date.now() - 20 * HOUR, commandLine: worker })).toBe('worker');
    expect(lockHolder(lock, { startedAtMs: null, commandLine: 'node --import tsx /home/me/Automation-2/src/worker/index.ts' })).toBe('worker');
    expect(lockHolder(lock, { startedAtMs: null, commandLine: null })).toBe('unknown');
    expect(lockHolder(lock, null)).toBe('unknown');
  });

  it('reads a running process from the system: its command line and when it started', async () => {
    const before = Date.now();
    const child = await idleProcess('dist/worker.mjs');
    const facts = processFacts(child.pid!);
    expect(facts?.commandLine).toMatch(/worker\.mjs/);
    if (facts?.startedAtMs != null) expect(Math.abs(facts.startedAtMs - before)).toBeLessThan(15_000);
    child.kill();
    await exited(child);
    expect(processFacts(child.pid!)?.commandLine ?? null).toBeNull();
    // Two lookups, and on Windows each may take up to 20 s (PowerShell, src/worker/lock.ts). The first one on a fresh
    // Windows machine is slow: 3–6 s on the CI runner, and over 20 s once (run 52608226907), more than the default limit.
  }, 45_000);

  it('takes over a lock whose PID now belongs to another program, and leaves that program alone', async () => {
    const file = tmpLock();
    const other = await idleProcess();
    leftLock(file, other.pid!, 20 * HOUR, 19 * HOUR); // the owner's case: heartbeat 19 h old, the PID alive again
    const lock = new WorkerLock(file);
    const ended: number[] = [];
    const taken = await acquireWorkerLock(lock, { end: async (pid) => (ended.push(pid), true) });
    expect(taken?.info.workerId).toBe(lock.workerId);
    expect(taken?.notes.join(' ')).toMatch(/now belongs to another program/);
    expect(ended).toEqual([]);
    expect(isPidAlive(other.pid!)).toBe(true);
    lock.release();
  });

  it('stops a worker of this app that stopped answering, then takes over', async () => {
    const file = tmpLock();
    const hung = await idleProcess('dist/worker.mjs');
    leftLock(file, hung.pid!, 0, 19 * HOUR);
    const lock = new WorkerLock(file);
    expect(() => lock.acquire()).toThrow(HungWorkerError);
    const taken = await acquireWorkerLock(lock);
    expect(taken?.notes.join(' ')).toMatch(/has not answered for 19 h\. It was stopped/);
    await exited(hung);
    expect(inspectLock(file)).toMatchObject({ state: 'held', info: { workerId: lock.workerId } });
    lock.release();
  });

  it('waits (and stops nothing) while a worker may still answer, or while its process cannot be checked', async () => {
    const worker: ProcessFacts = { startedAtMs: Date.now() - 2 * HOUR, commandLine: 'node dist/worker.mjs' };
    const pid = process.ppid; // alive, and not this process
    const ended: number[] = [];
    const end = async (p: number) => (ended.push(p), true);

    const file = tmpLock();
    leftLock(file, pid, HOUR, 90_000);
    const waits: string[] = [];
    await expect(acquireWorkerLock(new WorkerLock(file, 'x', { facts: () => worker }), { maxWaitMs: 200, pollMs: 50, end, onWait: (m) => waits.push(m) })).rejects.toThrow(LockBusyError);
    expect(waits).toEqual([expect.stringMatching(/has not answered for 2 min; waiting a little/)]);

    leftLock(file, pid, HOUR, 10 * 60_000);
    await expect(acquireWorkerLock(new WorkerLock(file, 'x', { facts: () => null }), { maxWaitMs: 200, pollMs: 50, end })).rejects.toThrow(/could not be checked/);
    expect(ended).toEqual([]);

    // After half an hour without a heartbeat, an unverifiable lock is taken over, still without stopping anything.
    leftLock(file, pid, 2 * HOUR, 19 * HOUR);
    const lock = new WorkerLock(file, 'x', { facts: () => null });
    const taken = await acquireWorkerLock(lock, { end });
    expect(taken?.notes.join(' ')).toMatch(/could not be checked, so this worker took it over without stopping anything/);
    expect(ended).toEqual([]);
    lock.release();
  });

  it('says how to stop a hung worker it could not stop, and gives up quietly when asked to stop while waiting', async () => {
    const file = tmpLock();
    leftLock(file, process.ppid, HOUR, 19 * HOUR);
    const worker = () => ({ startedAtMs: Date.now() - 2 * HOUR, commandLine: 'node dist/worker.mjs' });
    await expect(acquireWorkerLock(new WorkerLock(file, 'x', { facts: worker }), { end: async () => false })).rejects.toThrow(/Task Manager → Details/);
    // A stop that “worked” while the process is still there is not tried again.
    await expect(acquireWorkerLock(new WorkerLock(file, 'x', { facts: worker }), { end: async () => true })).rejects.toThrow(/could not be stopped automatically/);

    leftLock(file, process.ppid, HOUR, 30_000);
    expect(await acquireWorkerLock(new WorkerLock(file), { shouldStop: () => true })).toBeNull();
  });

  it('never stops itself when its own PID is the one in an old lock', async () => {
    const file = tmpLock();
    leftLock(file, process.pid, 20 * HOUR, 19 * HOUR);
    const lock = new WorkerLock(file, 'x', { facts: () => ({ startedAtMs: null, commandLine: 'node dist/worker.mjs' }) });
    const taken = await acquireWorkerLock(lock, { end: async () => { throw new Error('must not stop itself'); } });
    expect(taken?.info.pid).toBe(process.pid);
    lock.release();
  });
});
