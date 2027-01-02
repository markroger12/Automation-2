import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * Owner request (2026-11-12): “the update feature in the app too”. desktop/updates.cjs with a fake updater in place of
 * electron-updater: what the app shows at each step, and that it installs only a downloaded version, only when asked.
 */
const require = createRequire(import.meta.url);
const { createUpdates, problemText } = require(path.resolve(__dirname, '..', '..', 'desktop', 'updates.cjs')) as {
  createUpdates: (o: Record<string, unknown>) => { state: () => Record<string, unknown>; check: () => Promise<Record<string, unknown>>; ready: () => boolean; install: () => boolean; start: () => void; stop: () => void };
  problemText: (state: Record<string, unknown>) => { title: string; body: string };
};

const { createLogFile } = require(path.resolve(__dirname, '..', '..', 'desktop', 'log-file.cjs')) as {
  createLogFile: (file: string) => { write: (text: string) => void; end: () => void };
};

function fakeUpdater() {
  const u = Object.assign(new EventEmitter(), {
    checks: 0,
    installs: [] as unknown[][],
    autoDownload: false,
    autoInstallOnAppQuit: true,
    autoRunAppAfterInstall: false,
    allowPrerelease: true,
    logger: null as unknown,
    checkForUpdates: async () => {
      u.checks++;
    },
    quitAndInstall: (...args: unknown[]) => void u.installs.push(args),
  });
  return u;
}

describe("the desktop app's updates", () => {
  it('a newer version: downloaded in the background, then “Restart to update”; installs only then', async () => {
    const u = fakeUpdater();
    const states: Record<string, unknown>[] = [];
    const notes: string[] = [];
    const up = createUpdates({ enabled: true, updater: u, version: '3.3.10', log: () => {}, onState: (s: Record<string, unknown>) => states.push(s), notify: (t: string) => notes.push(t) });
    expect(u).toMatchObject({ autoDownload: true, autoInstallOnAppQuit: false, autoRunAppAfterInstall: true, allowPrerelease: false });
    expect(up.state()).toMatchObject({ state: 'idle', current: '3.3.10' });
    await up.check();
    expect(u.checks).toBe(1);
    u.emit('checking-for-update');
    u.emit('update-available', { version: '3.3.12' });
    u.emit('download-progress', { percent: 41.6 });
    expect(up.state()).toMatchObject({ state: 'downloading', version: '3.3.12', percent: 42 });
    // Not installed before it is downloaded; no second check while downloading.
    expect(up.install()).toBe(false);
    expect(u.installs).toEqual([]);
    await up.check();
    expect(u.checks).toBe(1);
    u.emit('update-downloaded', { version: '3.3.12' });
    expect(up.ready()).toBe(true);
    expect(notes).toEqual(['App update ready']);
    expect(up.install()).toBe(true);
    // Owner request 2026-11-13: the installer's window shows the progress (not silent), then the new version starts.
    expect(u.installs).toEqual([[false, true]]);
    expect(states.map((s) => s.state)).toEqual(['checking', 'downloading', 'downloading', 'ready']);
  });

  it('an installer that cannot start is reported, so the app opens again as it was', () => {
    const u = fakeUpdater();
    u.quitAndInstall = () => void u.emit('error', new Error("No update filepath provided, can't quit and install"));
    const up = createUpdates({ enabled: true, updater: u, version: '3.3.46', log: () => {}, onState: () => {}, notify: () => {} });
    u.emit('update-downloaded', { version: '3.3.47' });
    expect(up.install()).toBe(false);
    expect(up.state()).toMatchObject({ state: 'error', message: "No update filepath provided, can't quit and install" });
    const throws = fakeUpdater();
    throws.quitAndInstall = () => {
      throw new Error('spawn EACCES');
    };
    const up2 = createUpdates({ enabled: true, updater: throws, version: '3.3.46', log: () => {}, onState: () => {}, notify: () => {} });
    throws.emit('update-downloaded', { version: '3.3.47' });
    expect(up2.install()).toBe(false);
    expect(up2.state()).toMatchObject({ state: 'error', message: 'spawn EACCES' });
  });

  it('no update, an error, and a copy that does not update itself', async () => {
    const u = fakeUpdater();
    const up = createUpdates({ enabled: true, updater: u, version: '3.3.12', log: () => {}, onState: () => {}, notify: () => {} });
    u.emit('update-not-available', {});
    expect(up.state()).toMatchObject({ state: 'current' });
    u.emit('error', new Error('net::ERR_INTERNET_DISCONNECTED\n  at stack'));
    expect(up.state()).toMatchObject({ state: 'error', problem: 'offline', detail: 'net::ERR_INTERNET_DISCONNECTED', message: 'The app could not reach GitHub (no internet connection, or GitHub did not answer).' });
    up.stop();
    // The smoke test and a copy run from the repository: nothing is looked for.
    const off = createUpdates({ enabled: false, updater: fakeUpdater(), version: '3.2.0', log: () => {}, onState: () => {}, notify: () => {} });
    expect(off.state()).toMatchObject({ state: 'unavailable' });
    expect((await off.check()).state).toBe('unavailable');
  });

  /**
   * Owner report (2027-01-02, Settings → App updates): “Could not look for updates: net::ERR_NETWORK_IO_SUSPENDED … The
   * app tries again by itself in a few hours.” Windows stops the network while the PC goes to sleep. That is not a
   * problem with the update: it is said in plain words and tried again soon, and right after the PC wakes up.
   */
  describe('a check stopped by sleep or a lost connection', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    const sleepy = () => {
      const u = fakeUpdater();
      let fail: string | null = 'net::ERR_NETWORK_IO_SUSPENDED';
      u.checkForUpdates = async () => {
        u.checks++;
        u.emit('checking-for-update');
        if (fail) {
          const e = new Error(`${fail}\n    at SimpleURLLoaderWrapper`);
          // electron-updater reports one failure twice: as an event and as the rejected check.
          u.emit('error', e);
          throw e;
        }
        u.emit('update-not-available', {});
      };
      const power = new EventEmitter();
      const logs: string[] = [];
      const up = createUpdates({ enabled: true, updater: u, version: '3.3.190', log: (l: string) => logs.push(l), onState: () => {}, notify: () => {}, power });
      return { u, up, power, logs, setFail: (f: string | null) => void (fail = f) };
    };

    it('is said in plain words and tried again after 1, 2, 5 … minutes, then every hour; a good check ends it', async () => {
      vi.useFakeTimers({ now: new Date('2027-01-02T10:00:00Z') });
      const { u, up, logs, setFail } = sleepy();
      await up.check();
      expect(u.checks).toBe(1);
      expect(up.state()).toMatchObject({ state: 'error', problem: 'sleep', detail: 'net::ERR_NETWORK_IO_SUSPENDED', retryAt: '2027-01-02T10:01:00.000Z' });
      expect(up.state().message).toBe('The PC went to sleep while the app was looking for a new version, so Windows stopped the connection.');
      // Counted once, though reported twice.
      expect(logs).toEqual(['Update check stopped (sleep): net::ERR_NETWORK_IO_SUSPENDED; trying again in 1 min.']);
      const text = problemText(up.state());
      expect(text.title).toBe('Update check paused while the PC slept');
      expect(text.body).toMatch(/Nothing is wrong: the app looks again by itself at \d\d:\d\d, and right after the PC wakes up\.$/);
      expect(text.body).not.toMatch(/few hours/);
      // The tries: after 1, 2, 5, 15, 30 and then 60 minutes.
      for (const [minutes, checks] of [[1, 2], [2, 3], [5, 4], [15, 5], [30, 6], [60, 7], [60, 8]] as const) {
        await vi.advanceTimersByTimeAsync(minutes * 60_000 - 1);
        expect(u.checks).toBe(checks - 1);
        await vi.advanceTimersByTimeAsync(1);
        expect(u.checks).toBe(checks);
      }
      // Back online: the next try finds the current version, and nothing more is scheduled.
      setFail(null);
      await vi.advanceTimersByTimeAsync(60 * 60_000);
      expect(u.checks).toBe(9);
      expect(up.state()).toMatchObject({ state: 'current', problem: null, detail: null, retryAt: null, message: null });
      await vi.advanceTimersByTimeAsync(5 * 3600_000);
      expect(u.checks).toBe(9);
      // A new failure starts again at 1 minute.
      setFail('net::ERR_INTERNET_DISCONNECTED');
      await up.check();
      expect(up.state()).toMatchObject({ problem: 'offline', retryAt: new Date(Date.now() + 60_000).toISOString() });
      expect(problemText(up.state()).title).toBe('No connection for the update check');
      up.stop();
    });

    it('is tried again 20 seconds after the PC wakes up; a pressed “Check for updates” runs at once', async () => {
      vi.useFakeTimers({ now: new Date('2027-01-02T10:00:00Z') });
      const { u, up, power, setFail } = sleepy();
      up.start();
      await vi.advanceTimersByTimeAsync(30_000);
      expect(u.checks).toBe(1);
      expect(up.state().problem).toBe('sleep');
      setFail(null);
      power.emit('resume');
      await vi.advanceTimersByTimeAsync(20_000);
      expect(u.checks).toBe(2);
      expect(up.state().state).toBe('current');
      // Awake again soon after a good check: nothing to do.
      power.emit('resume');
      await vi.advanceTimersByTimeAsync(60_000);
      expect(u.checks).toBe(2);
      // After more than 6 hours (timers do not run while the PC sleeps), waking up checks.
      vi.setSystemTime(new Date('2027-01-02T17:00:00Z'));
      power.emit('resume');
      await vi.advanceTimersByTimeAsync(20_000);
      expect(u.checks).toBe(3);
      // A pressed check replaces the scheduled try.
      setFail('net::ERR_NETWORK_IO_SUSPENDED');
      await up.check();
      expect(u.checks).toBe(4);
      await up.check();
      expect(u.checks).toBe(5);
      await vi.advanceTimersByTimeAsync(2 * 60_000);
      expect(u.checks).toBe(6);
      up.stop();
      expect(power.listenerCount('resume')).toBe(0);
    });

    it('GitHub answering with an error is a real failure: shown with its reason, tried again after an hour', async () => {
      vi.useFakeTimers({ now: new Date('2027-01-02T10:00:00Z') });
      const { u, up, setFail } = sleepy();
      setFail('HttpError: 404 Not Found "method: GET url: https://github.com/markroger12/Automation-2/releases/download/v3.3.191/latest.yml"');
      await up.check();
      expect(up.state()).toMatchObject({ state: 'error', problem: 'failed', retryAt: '2027-01-02T11:00:00.000Z' });
      expect(up.state().message).toMatch(/^HttpError: 404 Not Found/);
      expect(problemText(up.state()).title).toBe('Could not look for updates');
      await vi.advanceTimersByTimeAsync(60 * 60_000);
      expect(u.checks).toBe(2);
      // GitHub itself down (502/503/504) counts as no connection.
      setFail('HttpError: 503 Service Unavailable');
      await up.check();
      expect(up.state().problem).toBe('offline');
      up.stop();
    });
  });
});

/**
 * Owner report 2026-11-13: “Restart to update” showed “A JavaScript error occurred in the main process … write after
 * end” (the app closed its log, then the updater logged “Install on explicit quitAndInstall”).
 */
describe("the desktop app's log file", () => {
  it('a line logged after the log is closed is still added, with no error', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bas-log-'));
    try {
      const file = path.join(dir, 'desktop.log');
      // What the app did before: a plain stream written after end() fails (uncaught in the main process).
      const plain = fs.createWriteStream(path.join(dir, 'old.log'), { flags: 'a' });
      plain.end();
      const failure = await new Promise<NodeJS.ErrnoException>((resolve) => {
        plain.on('error', resolve);
        plain.write('x\n');
      });
      expect(failure.code).toBe('ERR_STREAM_WRITE_AFTER_END');

      const log = createLogFile(file);
      log.write('[update] The work is stopped.\n');
      log.end();
      log.write('[update] Install on explicit quitAndInstall\n');
      log.end();
      await new Promise((resolve) => setTimeout(resolve, 100));
      const text = fs.readFileSync(file, 'utf8');
      expect(text).toContain('[update] The work is stopped.');
      expect(text).toContain('[update] Install on explicit quitAndInstall');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('a log that cannot be written never stops the app', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bas-log-'));
    try {
      // A folder where the file should be: every write fails.
      const log = createLogFile(dir);
      expect(() => log.write('a line\n')).not.toThrow();
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(() => log.write('another line\n')).not.toThrow();
      expect(() => log.end()).not.toThrow();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
