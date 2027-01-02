'use strict';
/**
 * App updates (owner request 2026-11-12: “add the update feature to the app too”). The Windows workflow builds the
 * installer from the main line and publishes it as a GitHub release of this (public) repository with its update file
 * (latest.yml). The app looks at start (after 30 s) and every 6 hours, downloads a newer version in the background and
 * says so; “Restart to update” installs it once the app has stopped its work safely (prompts back to the queue, the
 * worker stopped), then starts the new version. The data folder is never touched.
 *
 * Owner request 2026-11-13 (“after clicking Restart to update, show something like an installer or an updating
 * popup”): the installer is no longer silent. Its window shows the progress, asks nothing on an update (the install mode,
 * the folder and the last page are left out: build/installer.nsh) and opens the new version by itself.
 *
 * Owner report 2027-01-02 (Settings → App updates: “Could not look for updates: net::ERR_NETWORK_IO_SUSPENDED … tries
 * again in a few hours”): Windows stops all network traffic while the PC goes to sleep, and Chromium fails the check
 * with that code. A check stopped by sleep or by a lost connection is not a problem with the update: it is tried again
 * by itself, soon (1, 2, 5, 15, 30, then every 60 minutes) and 20 seconds after the PC wakes up, and the app says so in
 * plain words. Any other failure (GitHub answered with an error) is tried again after an hour.
 */

/** The PC went to sleep during the check (Chromium suspends network I/O). */
const SLEEP = /ERR_NETWORK_IO_SUSPENDED/;
/** No connection, or GitHub did not answer: tried again soon. */
const OFFLINE =
  /ERR_INTERNET_DISCONNECTED|ERR_NETWORK_CHANGED|ERR_NAME_NOT_RESOLVED|ERR_NAME_RESOLUTION_FAILED|ERR_CONNECTION_(RESET|CLOSED|REFUSED|TIMED_OUT|ABORTED|FAILED)|ERR_TIMED_OUT|ERR_ADDRESS_UNREACHABLE|ERR_NETWORK_ACCESS_DENIED|ERR_PROXY_CONNECTION_FAILED|ERR_EMPTY_RESPONSE|ERR_HTTP2_PROTOCOL_ERROR|ERR_QUIC_PROTOCOL_ERROR|ENOTFOUND|EAI_AGAIN|ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENETUNREACH|EHOSTUNREACH|socket hang up|HttpError: 50[234]|status code 50[234]/i;
/** Minutes until the next try, by the number of failures in a row. */
const RETRY_MINUTES = { sleep: [1, 2, 5, 15, 30, 60], offline: [1, 2, 5, 15, 30, 60], failed: [60] };
const MESSAGES = {
  sleep: 'The PC went to sleep while the app was looking for a new version, so Windows stopped the connection.',
  offline: 'The app could not reach GitHub (no internet connection, or GitHub did not answer).',
};

/** What kind of failure a message is: `sleep`, `offline` or `failed`. */
function problemOf(raw) {
  if (SLEEP.test(raw)) return 'sleep';
  if (OFFLINE.test(raw)) return 'offline';
  return 'failed';
}

/** The menu's and the dialog's text for a failed check (the dashboard's card says the same). */
function problemText(state) {
  const at = state.retryAt ? new Date(state.retryAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : null;
  const when = at ? `at ${at}` : 'soon';
  if (state.problem === 'sleep') return { title: 'Update check paused while the PC slept', body: `${state.message} Nothing is wrong: the app looks again by itself ${when}, and right after the PC wakes up.` };
  if (state.problem === 'offline') return { title: 'No connection for the update check', body: `${state.message} The app looks again by itself ${when} and keeps trying until the connection is back.` };
  return { title: 'Could not look for updates', body: `${String(state.message || 'Unknown error').replace(/\.+$/, '')}. The app tries again by itself ${when}.` };
}
/**
 * @param {object} o
 * @param {(line: string) => void} o.log
 * @param {(state: object) => void} o.onState
 * @param {(title: string, body: string) => void} o.notify
 * @param {boolean} o.enabled  an installed app (not the smoke test, not a copy started from the repository)
 * @param {string} o.version  this app's version
 * @param {object} [o.updater]  tests only: an updater in place of electron-updater's
 * @param {{ on: Function, removeListener: Function }} [o.power]  Electron's powerMonitor (its `resume` event)
 */
function createUpdates(o) {
  let updater = o.updater || null;
  if (o.enabled && !updater) {
    try {
      updater = require('electron-updater').autoUpdater;
    } catch (e) {
      o.log(`Updates are not available in this copy: ${e.message}`);
    }
  }
  if (!o.enabled) updater = null;
  let state = { state: updater ? 'idle' : 'unavailable', current: o.version, version: null, percent: null, message: null, checkedAt: null, problem: null, detail: null, retryAt: null };
  const set = (patch) => {
    state = { ...state, ...patch };
    o.onState(state);
  };

  // Failed checks in a row, the next try, and which check failed last (electron-updater reports one failure twice: as
  // an `error` event and as the rejected check; counted once per check).
  let failures = 0;
  let retry = null;
  let attempt = 0;
  let failedAttempt = -1;
  const later = (ms) => {
    clearTimeout(retry);
    retry = setTimeout(() => void check(), ms);
    if (retry && typeof retry.unref === 'function') retry.unref();
  };
  const succeeded = () => {
    failures = 0;
    failedAttempt = -1;
    clearTimeout(retry);
    retry = null;
  };
  function failed(e) {
    const raw = String((e && e.message) || e).split('\n')[0].slice(0, 200);
    if (failedAttempt === attempt) return;
    failedAttempt = attempt;
    const problem = problemOf(raw);
    const steps = RETRY_MINUTES[problem];
    const minutes = steps[Math.min(failures, steps.length - 1)];
    failures++;
    later(minutes * 60_000);
    o.log(`${problem === 'failed' ? 'Update check failed' : `Update check stopped (${problem})`}: ${raw}; trying again in ${minutes} min.`);
    set({ state: 'error', problem, detail: raw, message: MESSAGES[problem] || raw, retryAt: new Date(Date.now() + minutes * 60_000).toISOString() });
  }
  if (updater) {
    updater.autoDownload = true;
    updater.autoInstallOnAppQuit = false;
    // The installer opens the new version when it is done (--force-run).
    updater.autoRunAppAfterInstall = true;
    updater.allowPrerelease = false;
    updater.logger = { info: (m) => o.log(String(m)), warn: (m) => o.log(`warning: ${m}`), error: (m) => o.log(`error: ${m}`), debug: () => {} };
    updater.on('checking-for-update', () => set({ state: 'checking', message: null, retryAt: null }));
    updater.on('update-not-available', () => {
      succeeded();
      set({ state: 'current', version: null, percent: null, checkedAt: new Date().toISOString(), problem: null, detail: null, retryAt: null, message: null });
    });
    updater.on('update-available', (info) => {
      succeeded();
      set({ state: 'downloading', version: info.version, percent: 0, checkedAt: new Date().toISOString(), problem: null, detail: null, retryAt: null, message: null });
    });
    updater.on('download-progress', (p) => set({ state: 'downloading', percent: Math.max(0, Math.min(100, Math.round(p.percent || 0))) }));
    updater.on('update-downloaded', (info) => {
      set({ state: 'ready', version: info.version, percent: 100 });
      o.notify('App update ready', `Version ${info.version} is downloaded. Click “Restart to update” at the top of the app; your data stays as it is.`);
    });
    updater.on('error', (e) => failed(e));
  }

  async function check() {
    if (!updater || state.state === 'downloading' || state.state === 'ready') return state;
    clearTimeout(retry);
    retry = null;
    attempt++;
    try {
      await updater.checkForUpdates();
    } catch (e) {
      failed(e);
    }
    return state;
  }

  // After the PC wakes up: a check that sleep or a lost connection stopped is tried again once the network is back
  // (20 s), and a check that is more than 6 hours old is done (timers do not run while the PC sleeps).
  const onResume = () => {
    if (!updater || state.state === 'downloading' || state.state === 'ready') return;
    const stale = !state.checkedAt || Date.now() - new Date(state.checkedAt).getTime() > 6 * 3600_000;
    if ((state.state === 'error' && state.problem !== 'failed') || stale) later(20_000);
  };

  let first = null;
  let every = null;
  return {
    state: () => state,
    start() {
      if (!updater) return;
      first = setTimeout(() => void check(), 30_000);
      every = setInterval(() => void check(), 6 * 3600_000);
      if (o.power) o.power.on('resume', onResume);
    },
    check,
    ready: () => state.state === 'ready',
    /**
     * Installs the downloaded version with the installer's window (not silent) and starts it; call once the app has
     * stopped its work. False when nothing was started (no downloaded version, or the updater refused): the app then
     * opens again as it was.
     */
    install() {
      if (!updater || state.state !== 'ready') return false;
      try {
        updater.quitAndInstall(false, true);
      } catch (e) {
        failed(e);
      }
      // The updater reports a refusal as an error event, at once.
      return state.state === 'ready';
    },
    stop() {
      clearTimeout(first);
      clearInterval(every);
      clearTimeout(retry);
      if (o.power) o.power.removeListener('resume', onResume);
    },
  };
}

module.exports = { createUpdates, problemOf, problemText };
