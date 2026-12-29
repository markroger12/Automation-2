/*
 * Blog Automation Studio — background service worker (Manifest V3).
 *
 * - Talks ONLY to the configured localhost dashboard with the bearer
 *   connection key (never to any other origin).
 * - Polls every 30 s when idle (chrome.alarms) and every few seconds only
 *   while it owns work.
 * - Manages 1–5 ChatGPT tabs it opened itself (never hijacks the owner's own
 *   tabs), reuses a tab that already shows the needed conversation, and never
 *   restarts tabs or itself to "fix" a routine error (it reloads itself only
 *   to pick up an updated extension folder, when idle).
 * - Completions/failures go through a persistent outbox so an answer is not
 *   lost if the dashboard is briefly unreachable.
 * - Login pages and human checks are never automated: it notifies the owner.
 */
'use strict';

const EXTENSION_VERSION = '3.5.13';
const DEFAULT_SERVER = 'http://localhost:3000';
const CAPABILITIES = ['claim', 'progress', 'complete', 'fail', 'release', 'reconcile', 'attachments', 'images', 'gallery', 'multi-tab', 'continue-generating', 'outbox', 'gsc-request-indexing'];

let cfg = null;
let serverCfg = {
  chatgptUrl: 'https://chatgpt.com/',
  maxTabs: 1,
  wantedTabs: 1,
  pollIdleSec: 30,
  pollBusySec: 3,
  generationTimeoutSec: 600,
  humanCheckPauseMinutes: 10,
  backoffUntil: null,
  claimsPaused: false,
  waitingJobs: 0,
  chatgptInApp: false,
  warning: null,
};
let versionMessage = null;
let lastError = null;
let lastHelloAt = 0;
let pageLogin = null;
let pageHumanCheck = false;
let ticking = false;
let busyTimer = null;
/** tabId → { ready, url, busy, jobId, job, port, terminal, waiters } */
const tabs = new Map();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------- storage ----------------

async function loadConfig() {
  const stored = await chrome.storage.local.get(['serverOrigin', 'key', 'installId', 'paused']);
  if (!stored.installId) {
    stored.installId = crypto.randomUUID();
    await chrome.storage.local.set({ installId: stored.installId });
  }
  cfg = {
    serverOrigin: (stored.serverOrigin || DEFAULT_SERVER).replace(/\/+$/, ''),
    key: stored.key || null,
    installId: stored.installId,
    paused: Boolean(stored.paused),
  };
  return cfg;
}

function isLocalOrigin(origin) {
  try {
    const u = new URL(origin);
    return (u.protocol === 'http:' || u.protocol === 'https:') && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  } catch (e) {
    return false;
  }
}

async function sessionGet(key, fallback) {
  const v = await chrome.storage.session.get(key);
  return v[key] === undefined ? fallback : v[key];
}

async function sessionSet(key, value) {
  await chrome.storage.session.set({ [key]: value });
}

/** In-flight checkpoints (survive service-worker restarts; cleared with the browser session). */
async function checkpoint(jobId, patch) {
  const all = await sessionGet('checkpoints', {});
  all[jobId] = Object.assign({}, all[jobId] || {}, patch, { updatedAt: new Date().toISOString() });
  await sessionSet('checkpoints', all);
  return all[jobId];
}

async function getCheckpoint(jobId) {
  return (await sessionGet('checkpoints', {}))[jobId] || null;
}

async function dropCheckpoint(jobId) {
  const all = await sessionGet('checkpoints', {});
  delete all[jobId];
  await sessionSet('checkpoints', all);
}

async function managedTabIds() {
  return sessionGet('managedTabs', []);
}

async function setManagedTabIds(ids) {
  await sessionSet('managedTabs', Array.from(new Set(ids)));
}

// ---------------- server API ----------------

async function api(action, body, path) {
  if (!cfg || !cfg.key) throw Object.assign(new Error('Not paired: paste the connection key in the extension popup.'), { status: 401 });
  if (!isLocalOrigin(cfg.serverOrigin)) throw Object.assign(new Error('The dashboard address must be localhost.'), { status: 400 });
  try {
    return await apiAt(cfg.serverOrigin, action, body, path);
  } catch (e) {
    // Nothing answers there, or a dashboard that does not know this key (another data folder): look for ours.
    if ((e.status === undefined || e.status === 401) && (await findDashboard())) return apiAt(cfg.serverOrigin, action, body, path);
    throw e;
  }
}

async function apiAt(origin, action, body, path, timeoutMs = 30_000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(origin + (path || '/api/extension/agent'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + cfg.key },
      body: JSON.stringify(Object.assign({ action, installId: cfg.installId }, body || {})),
      signal: ctrl.signal,
      credentials: 'omit',
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error || 'HTTP ' + res.status), { status: res.status, data });
    return data;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Owner request (desktop app): no fixed port. The dashboard starts on the first free port from 3000 to 3010; when it
 * does not answer at the saved address, the extension asks those ports on this computer and keeps the one whose
 * dashboard knows this connection key. At most once every 15 s.
 */
const DASHBOARD_PORTS = Array.from({ length: 11 }, (_, i) => 3000 + i);
let lastSearchAt = 0;
async function findDashboard() {
  if (Date.now() - lastSearchAt < 15_000) return false;
  lastSearchAt = Date.now();
  const current = new URL(cfg.serverOrigin);
  for (const port of DASHBOARD_PORTS) {
    if (String(port) === (current.port || '80')) continue;
    const origin = `http://127.0.0.1:${port}`;
    try {
      await apiAt(origin, 'hello', { version: EXTENSION_VERSION, protocol: 1, capabilities: CAPABILITIES }, null, 2000);
    } catch (e) {
      continue;
    }
    cfg.serverOrigin = origin;
    await chrome.storage.local.set({ serverOrigin: origin });
    // The next tick tells this dashboard about the open tabs again.
    lastHelloAt = 0;
    return true;
  }
  return false;
}

/** Persistent outbox for completions/failures (retried until the dashboard answers). */
async function outboxPush(action, body) {
  const { outbox = [] } = await chrome.storage.local.get('outbox');
  outbox.push({ action, body, at: Date.now(), attempts: 0 });
  await chrome.storage.local.set({ outbox });
  await flushOutbox();
}

async function flushOutbox() {
  const { outbox = [] } = await chrome.storage.local.get('outbox');
  if (!outbox.length) return;
  const remaining = [];
  for (const item of outbox) {
    try {
      await api(item.action, item.body);
    } catch (e) {
      const retryable = !e.status || e.status >= 500 || e.status === 429;
      item.attempts++;
      if (retryable && item.attempts < 200) remaining.push(item);
      else lastError = `Dropped ${item.action} after server refused it: ${e.message}`;
    }
  }
  await chrome.storage.local.set({ outbox: remaining });
}

// ---------------- Search Console: request indexing ----------------

/**
 * Owner request: after a publish, request indexing as the owner does — open the URL in Search Console's URL Inspection
 * (signed in with the owner's Google account in this Chrome) and click REQUEST INDEXING (gsc.js). The tab is opened in
 * the background and closed afterwards. Sign-in pages and Google's checks are never handled here: they are reported.
 */
const gsc = { running: false, onReady: null, onDone: null, proof: null };

async function blobToBase64(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/**
 * Owner request: proof of the request, like Search Console's “Indexing requested” on screen. The page is saved as it
 * stands (pageCapture: works in a background tab and a minimized window, where a screen capture cannot); the
 * dashboard turns the copy into a PNG with the article. A proof that cannot be saved never stops the request.
 */
/** A page structure copy from a content script (extension/outline.js), when it sent one of a sane size. */
const pageCopyOf = (msg) => (typeof msg.pageCopy === 'string' && msg.pageCopy.length <= 300000 ? msg.pageCopy : undefined);

async function saveGscProof(tabId, jobId, shown) {
  try {
    await new Promise((r) => setTimeout(r, 800)); // let the dialog finish opening
    // The copy lives in a temporary file that Chrome sometimes drops before it can be read ("could not be found"):
    // a fresh copy is taken, up to three times.
    let mhtmlBase64 = null;
    let size = 0;
    for (let attempt = 1; !mhtmlBase64; attempt++) {
      try {
        const blob = await chrome.pageCapture.saveAsMHTML({ tabId });
        if (!blob) throw new Error('Chrome returned no page copy');
        mhtmlBase64 = await blobToBase64(blob);
        size = blob.size;
      } catch (e) {
        if (attempt >= 3) throw e;
        await new Promise((r) => setTimeout(r, 300 * attempt));
      }
    }
    await api('gsc-proof', { jobId, mhtmlBase64 }, '/api/extension/gsc-proof');
    // `shown`: whether Google's answer was on screen in the copy ('shown', 'set as open', …), for the popup's state.
    gsc.proof = { jobId, ok: true, bytes: size, shown: shown || null, at: Date.now() };
  } catch (e) {
    gsc.proof = { jobId, ok: false, error: e.message, at: Date.now() };
    lastError = 'Search Console screenshot not saved: ' + e.message;
  }
}

async function runGscJob() {
  gsc.running = true;
  let tabId = null;
  try {
    const res = await api('gsc-claim', {});
    const job = res && res.job;
    if (!job) return;
    // A blank tab first, then the page (the tab exists before its first request). Owner report: indexing waited until
    // the owner opened Automation Chrome. With its windows closed Chrome can keep running in the background, and a tab
    // needs a window: then one is opened for the request (unfocused) and goes away with its tab.
    const windows = await chrome.windows.getAll({ windowTypes: ['normal'] }).catch(() => []);
    const tab = windows.length ? await chrome.tabs.create({ url: 'about:blank', active: false }) : (await chrome.windows.create({ url: 'about:blank', focused: false })).tabs[0];
    tabId = tab.id;
    await chrome.tabs.update(tabId, { autoDiscardable: false }).catch(() => {});
    await new Promise((r) => setTimeout(r, 500));
    const result = await new Promise((resolve) => {
      let timer = null;
      const onUpdated = (id, info, t) => {
        if (id !== tabId) return;
        const u = info.url || (t && t.url) || '';
        // Google's sign-in page, or Search Console's start page that a signed-out visitor gets.
        if (/^https:\/\/accounts\.google\.com\/|^https:\/\/search\.google\.com\/search-console\/about/.test(u)) finish({ outcome: 'NOT_SIGNED_IN', message: 'Search Console asked to sign in to Google.' });
      };
      const finish = (r) => {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(onUpdated);
        gsc.onReady = null;
        gsc.onDone = null;
        resolve(r);
      };
      // How long the owner has for a check Google shows (Settings → Advanced, as for ChatGPT), twice at most.
      const humanWaitMs = Math.round((serverCfg.humanCheckPauseMinutes || 10) * 60_000);
      timer = setTimeout(() => finish({ outcome: 'ERROR', message: 'Search Console did not finish in time.' }), 6 * 60_000 + 2 * humanWaitMs);
      chrome.tabs.onUpdated.addListener(onUpdated);
      chrome.tabs.update(tabId, { url: job.inspectUrl }).catch((e) => finish({ outcome: 'ERROR', message: 'Could not open Search Console: ' + e.message }));
      // Each page of the tab asks for the job: the property's page (type the URL), and after Google's 404 or a box that
      // did nothing, the next address. A few pages at most.
      let pages = 0;
      gsc.onReady = async (fromTab) => {
        if (fromTab !== tabId) return;
        pages++;
        if (pages > 4) return finish({ outcome: 'ERROR', message: 'Search Console kept changing pages; the URL could not be inspected.' });
        const r = await chrome.tabs.sendMessage(tabId, { type: 'gsc-run', jobId: job.id, typeUrl: job.url, altUrl: job.altUrl || null, attempt: pages, humanWaitMs }).catch((e) => ({ ok: false, error: e.message }));
        if (!r || (!r.ok && r.error !== 'busy')) finish({ outcome: 'ERROR', message: 'The Search Console page did not take the request: ' + ((r && r.error) || 'no answer') });
      };
      gsc.onDone = (fromTab, msg) => {
        if (fromTab === tabId && msg.jobId === job.id) finish({ outcome: msg.outcome, message: msg.message || null, shown: msg.shown || null, pageCopy: pageCopyOf(msg) });
      };
    });
    // The proof goes first: the dashboard takes it only while this request is still open.
    if (result.outcome === 'REQUESTED' || result.outcome === 'QUOTA') await saveGscProof(tabId, job.id, result.shown);
    await outboxPush('gsc-result', { jobId: job.id, outcome: result.outcome, message: result.message ? String(result.message).slice(0, 900) : null, pageCopy: result.pageCopy });
    setTimeout(() => void tick(), 500);
  } catch (e) {
    lastError = e.message;
  } finally {
    if (tabId !== null) await chrome.tabs.remove(tabId).catch(() => {});
    gsc.running = false;
    gsc.onReady = null;
    gsc.onDone = null;
  }
}

// ---------------- tabs ----------------

function tabState(tabId) {
  if (!tabs.has(tabId)) tabs.set(tabId, { ready: false, url: '', busy: false, started: false, jobId: null, job: null, port: null, terminal: false, waiters: [] });
  return tabs.get(tabId);
}

/**
 * ChatGPT's home page, also with parameters (a new chat): ?hints=search opens it with the Web search tool switched on.
 */
const NEW_CHAT_URL = /^https:\/\/chatgpt\.com\/?(?:\?[^#]*)?$/;

/**
 * The address of a new chat. Research that must search the web (Safe Bio Writer, owner report 2026-12-29) opens it
 * with ChatGPT's Web search tool switched on: ChatGPT reads ?hints=search on its home page when it is the only parameter.
 * Another start page set by the owner (a custom GPT) is kept as it is.
 */
function newChatUrl(root, webSearch) {
  if (!webSearch) return root;
  try {
    const u = new URL(root);
    if (u.origin !== 'https://chatgpt.com' || u.pathname !== '/' || u.search || u.hash) return root;
    return 'https://chatgpt.com/?hints=search';
  } catch (e) {
    return root;
  }
}

function sameConversation(a, b) {
  try {
    const ua = new URL(a);
    const ub = new URL(b);
    return ua.origin === ub.origin && ua.pathname.replace(/\/$/, '') === ub.pathname.replace(/\/$/, '');
  } catch (e) {
    return false;
  }
}

async function refreshTabs() {
  const ids = await managedTabIds();
  const alive = [];
  for (const id of ids) {
    try {
      const tab = await chrome.tabs.get(id);
      const t = tabState(id);
      if (!t.createdAt) t.createdAt = Date.now();
      const url = tab.url || tab.pendingUrl || '';
      if (!url.startsWith('https://chatgpt.com/') && !url.startsWith('chrome-error://') && url !== 'about:blank' && url !== '') continue;
      alive.push(id);
      t.url = url;
      // An IDLE managed tab whose page never became ready (failed first load, network blip):
      // reload it, at most 5 times. Busy tabs are never reloaded.
      if (!t.busy && !t.ready && tab.status === 'complete' && Date.now() - (t.lastReloadAt || t.createdAt) > 12_000 && (t.reloads || 0) < 5) {
        t.reloads = (t.reloads || 0) + 1;
        t.lastReloadAt = Date.now();
        await chrome.tabs.reload(id);
      }
    } catch (e) {
      tabs.delete(id);
    }
  }
  if (alive.length !== ids.length) await setManagedTabIds(alive);
  return alive;
}

async function ensureTabs(managed) {
  const busy = managed.filter((id) => tabState(id).busy).length;
  const wanted = Math.min(serverCfg.maxTabs || 1, Math.max(serverCfg.wantedTabs || 1, busy));
  if ((serverCfg.waitingJobs || 0) === 0 && managed.length > 0) return managed;
  if (managed.length >= wanted) return managed;
  // Open at most one new tab per tick (never spin up many tabs at once).
  const tab = await chrome.tabs.create({ url: serverCfg.chatgptUrl || 'https://chatgpt.com/', active: false });
  // A working tab must not be discarded by Chrome's memory saver (that unloads the page in the middle of a job).
  await chrome.tabs.update(tab.id, { autoDiscardable: false }).catch(() => {});
  tabState(tab.id).createdAt = Date.now();
  await setManagedTabIds([...managed, tab.id]);
  return [...managed, tab.id];
}

function waitReady(tabId, timeoutMs, expectedUrl) {
  const t = tabState(tabId);
  if (t.ready && (!expectedUrl || sameConversation(t.url, expectedUrl))) return Promise.resolve(true);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('ChatGPT tab did not load within ' + Math.round(timeoutMs / 1000) + 's')), timeoutMs);
    t.waiters.push((url) => {
      if (expectedUrl && !sameConversation(url, expectedUrl) && !NEW_CHAT_URL.test(expectedUrl)) return false;
      clearTimeout(timer);
      resolve(true);
      return true;
    });
  });
}

function targetUrl(job, currentUrl) {
  const root = serverCfg.chatgptUrl || 'https://chatgpt.com/';
  if (job.reconcile && job.reconcile.conversationUrl) return job.reconcile.conversationUrl;
  if (job.newChat || !job.conversationUrl) return newChatUrl(root, job.webSearch);
  return job.conversationUrl;
}

async function runOnTab(tabId, job) {
  const t = tabState(tabId);
  t.busy = true;
  t.jobId = job.id;
  t.job = job;
  t.terminal = false;
  const cp = await checkpoint(job.id, { tabId, operationId: job.operationId, job, step: 'claimed' });
  await chrome.tabs.update(tabId, { autoDiscardable: false }).catch(() => {});
  try {
    const target = targetUrl(job, t.url);
    const isRoot = NEW_CHAT_URL.test(target);
    // After the page stopped working (no composer / no Send button) the next job gets a freshly loaded page, even
    // in the same conversation: before 3.2.5 every retry ran on the same stuck page (owner report).
    const fresh = t.freshPage;
    t.freshPage = false;
    if (isRoot || !sameConversation(target, t.url) || fresh) {
      t.ready = false;
      await checkpoint(job.id, { step: 'navigating', target });
      if (fresh && !isRoot && sameConversation(target, t.url)) await chrome.tabs.reload(tabId);
      else await chrome.tabs.update(tabId, { url: target });
      await waitReady(tabId, 60_000, target);
    } else if (!t.ready) {
      await waitReady(tabId, 60_000);
    }
    t.started = true;
    await sendRun(tabId, job, cp, job.reconcile ? 'the app offered the job again (the earlier run did not report back)' : null);
  } catch (e) {
    t.busy = false;
    t.job = null;
    t.freshPage = true;
    await outboxPush('fail', { jobId: job.id, tabId: String(tabId), code: 'ERROR', message: 'Tab could not start the job: ' + e.message });
    await dropCheckpoint(job.id);
  }
}

/** `resumedBy` says why a job runs again (shown to the owner if the sent prompt cannot be found). */
async function sendRun(tabId, job, cp, resumedBy) {
  const local = cp && cp.sentAt ? { sentAt: cp.sentAt, userTurnsBefore: cp.userTurnsBefore, conversationUrl: cp.conversationUrl || null } : null;
  const res = await chrome.tabs.sendMessage(tabId, { type: 'run', job: Object.assign({}, job, { localCheckpoint: local, resumedBy: resumedBy || null }), config: serverCfg });
  if (!res || !res.ok) throw new Error('content script refused the job: ' + (res && res.error));
}

async function finishTab(tabId, jobId) {
  const t = tabState(tabId);
  if (t.jobId === jobId) {
    t.busy = false;
    t.started = false;
    t.jobId = null;
    t.job = null;
    t.terminal = true;
  }
  // Even when this worker restarted and has not restored the tab yet: the job is finished, never resume it.
  await dropCheckpoint(jobId);
}

// ---------------- main loop ----------------

async function pageSignals(managed) {
  for (const id of managed) {
    try {
      const pong = await chrome.tabs.sendMessage(id, { type: 'ping' });
      if (pong && pong.state) {
        pageLogin = pong.state === 'login' ? false : pong.state === 'ready' ? true : pageLogin;
        pageHumanCheck = pong.state === 'challenge';
        return pong;
      }
    } catch (e) {
      /* tab still loading */
    }
  }
  return null;
}

async function hello(managed) {
  await pageSignals(managed);
  const res = await api('hello', {
    version: EXTENSION_VERSION,
    protocol: 1,
    capabilities: CAPABILITIES,
    tabs: managed.map((id) => ({ tabId: String(id), url: tabState(id).url || null, state: tabState(id).busy ? 'busy' : tabState(id).ready ? 'idle' : 'loading', jobId: tabState(id).jobId })),
    loggedIn: pageLogin,
    humanCheck: pageHumanCheck,
    claimsPaused: cfg.paused,
    backoffUntil: serverCfg.backoffUntil,
    lastError,
    diagnostics: { outbox: ((await chrome.storage.local.get('outbox')).outbox || []).length },
  });
  lastHelloAt = Date.now();
  serverCfg = Object.assign({}, serverCfg, res.config || {});
  versionMessage = res.versionOk === false ? res.message : null;
  if (res.versionOk === false && res.expectedVersion) await reloadFromFolder(res.expectedVersion, managed);
  return res;
}

/**
 * After an app update (Settings → App updates, or git pull) the extension folder holds the new version while Chrome
 * still runs the old one (owner request: no reload by hand after each update). When the folder has exactly the
 * version the app expects and nothing runs here, reload from it — as chrome://extensions → reload does. Once per
 * version: if Chrome loads the extension from another folder, the badge says VER as before.
 */
async function reloadFromFolder(expected, managed) {
  if (expected === EXTENSION_VERSION || gsc.running || managed.some((id) => tabState(id).busy)) return false;
  let onDisk = null;
  try {
    // An unpacked extension's files are read from its folder, so this is the version on disk now.
    onDisk = (await (await fetch(chrome.runtime.getURL('manifest.json'), { cache: 'no-store' })).json()).version;
  } catch (e) {
    return false;
  }
  if (onDisk !== expected) return false;
  const { selfReload } = await chrome.storage.local.get('selfReload');
  if (selfReload && selfReload.to === expected) return false;
  await chrome.storage.local.set({ selfReload: { from: EXTENSION_VERSION, to: expected, at: Date.now(), tabs: managed } });
  chrome.runtime.reload();
  return true;
}

/** Right after such a reload: the ChatGPT tabs it managed still run the old page scripts, so reload them and keep them. */
async function afterReloadFromFolder() {
  const { selfReload } = await chrome.storage.local.get('selfReload');
  if (!selfReload || selfReload.to !== EXTENSION_VERSION || selfReload.restored) return;
  await chrome.storage.local.set({ selfReload: Object.assign({}, selfReload, { restored: true }) });
  const alive = [];
  for (const id of selfReload.tabs || []) {
    try {
      await chrome.tabs.get(id);
      await chrome.tabs.reload(id);
      alive.push(id);
    } catch (e) {
      /* the tab was closed */
    }
  }
  if (alive.length) await setManagedTabIds(alive);
}

async function setBadge(text, color) {
  try {
    await chrome.action.setBadgeText({ text });
    if (color) await chrome.action.setBadgeBackgroundColor({ color });
  } catch (e) {
    /* ignore */
  }
}

async function tick() {
  if (ticking) return;
  ticking = true;
  try {
    await startup;
    await loadConfig();
    if (!cfg.key) {
      await setBadge('KEY', '#b45309');
      return;
    }
    await flushOutbox();
    let managed = await refreshTabs();
    const anyBusy = managed.some((id) => tabState(id).busy);
    // While the versions differ, every poll says hello: it reloads from the folder as soon as an update wrote it.
    if (anyBusy || versionMessage || Date.now() - lastHelloAt > 20_000 || !lastHelloAt) await hello(managed);
    if (versionMessage) {
      await setBadge('VER', '#b91c1c');
      return;
    }
    // Search Console “Request indexing” (owner request): one at a time, in a tab of its own.
    if (!cfg.paused && (serverCfg.gscWaiting || 0) > 0 && !gsc.running) void runGscJob();
    // The desktop app's own ChatGPT tab runs the prompts (owner request): no ChatGPT tab here, no claims.
    if (serverCfg.chatgptInApp) {
      await setBadge('APP', '#0f766e');
      return;
    }
    if (cfg.paused || serverCfg.claimsPaused) {
      await setBadge('II', '#6b7280');
      return;
    }
    if (serverCfg.backoffUntil && new Date(serverCfg.backoffUntil) > new Date()) {
      await setBadge('WAIT', '#b45309');
      return;
    }
    managed = await ensureTabs(managed);
    await setBadge(anyBusy ? String(managed.filter((id) => tabState(id).busy).length) : '', '#4f46e5');
    for (const id of managed) {
      const t = tabState(id);
      if (t.busy || !t.ready) continue;
      const open = managed.map((m) => tabState(m).url).filter(Boolean);
      const res = await api('claim', { tabId: String(id), openConversationUrls: open });
      if (!res.job) {
        if (res.reason === 'backoff' && res.retryAfterSec) serverCfg.backoffUntil = new Date(Date.now() + res.retryAfterSec * 1000).toISOString();
        if (res.reason === 'version-mismatch') versionMessage = res.message;
        break;
      }
      void runOnTab(id, res.job);
    }
    lastError = null;
  } catch (e) {
    lastError = e.message;
    await setBadge('ERR', '#b91c1c');
  } finally {
    ticking = false;
    scheduleNext();
  }
}

function scheduleNext() {
  if (busyTimer) clearTimeout(busyTimer);
  const busy = Array.from(tabs.values()).some((t) => t.busy);
  if (busy || ((serverCfg.waitingJobs || 0) > 0 && !serverCfg.chatgptInApp)) busyTimer = setTimeout(() => void tick(), Math.max(1, serverCfg.pollBusySec || 3) * 1000);
}

// ---------------- messages from content scripts / popup ----------------

chrome.runtime.onConnect.addListener((port) => {
  if (!port.name.startsWith('bas-job:') || !port.sender || !port.sender.tab) return;
  const tabId = port.sender.tab.id;
  const jobId = port.name.slice('bas-job:'.length);
  const t = tabState(tabId);
  t.port = port;
  // Handle this job's messages strictly in order (no concurrent read-modify-write races).
  let chain = Promise.resolve();
  port.onMessage.addListener((msg) => {
    chain = chain.then(() => handlePortMessage(msg)).catch((e) => (lastError = e.message));
  });
  async function handlePortMessage(msg) {
    try {
      await loadConfig();
      if (msg.type === 'progress') {
        if (msg.sent) await checkpoint(jobId, Object.assign({ sent: true, sentAt: msg.sentAt || new Date().toISOString() }, msg.conversationUrl ? { conversationUrl: msg.conversationUrl } : {}));
        const res = await api('progress', { tabId: String(tabId), jobId, step: String(msg.step || '').slice(0, 200), sent: Boolean(msg.sent), sentAt: msg.sentAt, conversationUrl: msg.conversationUrl || null, diagnostics: msg.snapshot || {} }).catch((e) => ({ ok: false, error: e.message }));
        if (res && res.cancel) port.postMessage({ type: 'cancel' });
      } else if (msg.type === 'needs-human') {
        pageLogin = msg.kind === 'login' ? false : pageLogin;
        pageHumanCheck = msg.kind !== 'login';
        chrome.notifications.create(`bas-human-${tabId}`, {
          type: 'basic',
          iconUrl: 'icons/icon-128.png',
          title: 'Blog Automation Studio needs you',
          message: msg.message + ' Please complete it in the Automation Chrome window. The job waits up to ' + (serverCfg.humanCheckPauseMinutes || 10) + ' minutes.',
          priority: 2,
        });
        await hello(await managedTabIds()).catch(() => {});
      } else if (msg.type === 'human-resolved') {
        pageHumanCheck = false;
        pageLogin = true;
        chrome.notifications.clear(`bas-human-${tabId}`);
      } else if (msg.type === 'complete') {
        await outboxPush('complete', {
          tabId: String(tabId),
          jobId,
          text: msg.text,
          html: msg.html || null,
          images: Array.isArray(msg.images) && msg.images.length ? msg.images : undefined,
          imageLinks: Array.isArray(msg.imageLinks) && msg.imageLinks.length ? msg.imageLinks.slice(0, 20) : undefined,
          galleryReport: typeof msg.galleryReport === 'string' ? msg.galleryReport.slice(0, 400) : undefined,
          pageCopy: pageCopyOf(msg),
          conversationUrl: msg.conversationUrl || null,
          recovered: Boolean(msg.recovered),
          elapsedMs: msg.elapsedMs,
        });
        await finishTab(tabId, jobId);
        setTimeout(() => void tick(), 500);
      } else if (msg.type === 'fail') {
        await outboxPush('fail', { tabId: String(tabId), jobId, code: msg.code || 'ERROR', message: String(msg.message || 'Unknown error').slice(0, 2000), retryAfterSec: msg.retryAfterSec ?? null, uncertain: Boolean(msg.uncertain), diagnostics: msg.snapshot || {}, pageCopy: pageCopyOf(msg) });
        if (msg.code === 'USAGE_LIMIT') serverCfg.backoffUntil = new Date(Date.now() + (msg.retryAfterSec || 60) * 1000).toISOString();
        if (msg.freshPage) t.freshPage = true;
        await finishTab(tabId, jobId);
        setTimeout(() => void tick(), 1000);
      }
    } catch (e) {
      lastError = e.message;
    }
  }
  port.onDisconnect.addListener(() => {
    if (t.port === port) t.port = null;
  });
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== 'object') return;
  const tabId = sender.tab ? sender.tab.id : null;
  (async () => {
    await loadConfig();
    switch (msg.type) {
      case 'content-ready': {
        if (tabId === null) return sendResponse({ ok: false });
        const t = tabState(tabId);
        t.ready = true;
        t.url = msg.url;
        t.waiters = t.waiters.filter((w) => !w(msg.url));
        // Resume a job whose content script was reloaded mid-run (it reconciles before any resend).
        if (t.busy && t.job && t.started && !t.port) {
          const cp = await getCheckpoint(t.job.id);
          if (cp && cp.step !== 'navigating') setTimeout(() => sendRun(tabId, t.job, cp, 'the ChatGPT page reloaded').catch((e) => (lastError = e.message)), 500);
        }
        return sendResponse({ ok: true });
      }
      case 'url-changed':
        if (tabId !== null) tabState(tabId).url = msg.url;
        return sendResponse({ ok: true });
      case 'gsc-ready':
        if (gsc.onReady) void gsc.onReady(tabId);
        return sendResponse({ ok: true });
      case 'gsc-done':
        if (gsc.onDone) gsc.onDone(tabId, msg);
        else if (msg.jobId && /^[\w-]{1,64}$/.test(String(msg.jobId))) {
          // Chrome restarted this background while Google was answering: still report it (proof first), close the tab.
          void (async () => {
            if (tabId !== null && (msg.outcome === 'REQUESTED' || msg.outcome === 'QUOTA')) await saveGscProof(tabId, String(msg.jobId));
            await outboxPush('gsc-result', { jobId: String(msg.jobId), outcome: msg.outcome, message: msg.message ? String(msg.message).slice(0, 900) : null, pageCopy: pageCopyOf(msg) });
            if (tabId !== null) await chrome.tabs.remove(tabId).catch(() => {});
          })();
        }
        return sendResponse({ ok: true });
      case 'gsc-alive':
        return sendResponse({ ok: true });
      case 'gsc-check': {
        // Google shows a check in the Search Console tab: the owner completes it there (never this extension).
        if (tabId !== null) {
          const tab = await chrome.tabs.update(tabId, { active: true }).catch(() => null);
          if (tab && tab.windowId !== undefined) await chrome.windows.update(tab.windowId, { focused: true, drawAttention: true }).catch(() => {});
        }
        chrome.notifications.create(`bas-gsc-check-${tabId}`, {
          type: 'basic',
          iconUrl: 'icons/icon-128.png',
          title: 'Search Console wants a check',
          message: `Google shows a check (“I'm not a robot”) in Automation Chrome. Complete it there; indexing is requested right after. It waits up to ${serverCfg.humanCheckPauseMinutes || 10} minutes.`,
          priority: 2,
        });
        return sendResponse({ ok: true });
      }
      case 'come-to-front': {
        // ChatGPT draws a picture only in a visible tab (owner's earlier tool did the same).
        if (tabId === null) return sendResponse({ ok: false });
        await chrome.tabs.update(tabId, { active: true }).catch(() => {});
        return sendResponse({ ok: true });
      }
      case 'front-done':
        // The gallery's photos are taken. Automation Chrome leaves the tab shown, as after a drawn picture.
        return sendResponse({ ok: true });
      case 'checkpoint':
        // Only the fields given: a step-only checkpoint (e.g. 'reloading') must never erase a recorded sentAt.
        await checkpoint(msg.jobId, Object.fromEntries(Object.entries({ step: msg.step, sentAt: msg.sentAt, userTurnsBefore: msg.userTurnsBefore }).filter(([, v]) => v !== undefined)));
        return sendResponse({ ok: true });
      case 'pre-send-check': {
        const res = await api('progress', { tabId: String(tabId), jobId: msg.jobId, step: 'about to send' }).catch(() => null);
        return sendResponse({ cancel: Boolean(res && res.cancel), ok: Boolean(res && res.ok) });
      }
      case 'fetch-attachment': {
        try {
          const res = await fetch(cfg.serverOrigin + msg.url, { headers: { Authorization: 'Bearer ' + cfg.key }, credentials: 'omit' });
          if (!res.ok) return sendResponse({ ok: false, error: 'HTTP ' + res.status });
          const buf = new Uint8Array(await res.arrayBuffer());
          if (buf.length > 12 * 1024 * 1024) return sendResponse({ ok: false, error: 'attachment too large' });
          let bin = '';
          for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
          return sendResponse({ ok: true, base64: btoa(bin) });
        } catch (e) {
          return sendResponse({ ok: false, error: e.message });
        }
      }
      case 'fetch-image': {
        // Pictures on ChatGPT's own image hosts only: generated images and the image-search gallery
        // (host permissions limit this further).
        try {
          const url = new URL(msg.url);
          const allowed =
            url.protocol === 'https:' &&
            (/\.oaiusercontent\.com$/.test(url.hostname) || url.hostname === 'oaidalleapiprodscus.blob.core.windows.net' || url.hostname === 'chatgpt.com' || url.hostname === 'images.openai.com' || /(^|\.)mm\.bing\.net$/.test(url.hostname));
          if (!allowed) return sendResponse({ ok: false, error: 'not an image host of ChatGPT' });
          const res = await fetch(url.toString(), { credentials: 'include' });
          if (!res.ok) return sendResponse({ ok: false, error: 'HTTP ' + res.status });
          const buf = new Uint8Array(await res.arrayBuffer());
          if (buf.length > 12 * 1024 * 1024) return sendResponse({ ok: false, error: 'image too large' });
          let bin = '';
          for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
          return sendResponse({ ok: true, base64: btoa(bin), mime: res.headers.get('content-type') || 'image/png' });
        } catch (e) {
          return sendResponse({ ok: false, error: e.message });
        }
      }
      case 'upload-image': {
        try {
          const res = await api('upload', { tabId: String(tabId), jobId: msg.jobId, name: msg.name, mime: msg.mime, dataBase64: msg.dataBase64, sourceUrl: msg.sourceUrl }, '/api/extension/upload');
          return sendResponse({ ok: true, mediaAssetId: res.mediaAssetId });
        } catch (e) {
          return sendResponse({ ok: false, error: e.message });
        }
      }
      case 'popup-state': {
        const managed = await managedTabIds();
        const { outbox = [] } = await chrome.storage.local.get('outbox');
        return sendResponse({
          version: EXTENSION_VERSION,
          serverOrigin: cfg.serverOrigin,
          paired: Boolean(cfg.key),
          keyPrefix: cfg.key ? cfg.key.slice(0, 8) : null,
          paused: cfg.paused,
          serverPaused: serverCfg.claimsPaused,
          versionMessage,
          lastError,
          lastHelloAt,
          backoffUntil: serverCfg.backoffUntil,
          tabs: managed.map((id) => ({ id, busy: tabState(id).busy, ready: tabState(id).ready, url: tabState(id).url })),
          outbox: outbox.length,
          warning: serverCfg.warning,
          chatgptInApp: Boolean(serverCfg.chatgptInApp),
          loggedIn: pageLogin,
          humanCheck: pageHumanCheck,
        });
      }
      case 'popup-save': {
        const origin = String(msg.serverOrigin || DEFAULT_SERVER).trim().replace(/\/+$/, '');
        if (!isLocalOrigin(origin)) return sendResponse({ ok: false, error: 'Use a localhost address such as http://localhost:3000' });
        const patch = { serverOrigin: origin };
        if (msg.key) {
          if (!/^bas_[A-Za-z0-9_-]{40,}$/.test(String(msg.key).trim())) return sendResponse({ ok: false, error: 'That does not look like a connection key (bas_…).' });
          patch.key = String(msg.key).trim();
        }
        await chrome.storage.local.set(patch);
        await loadConfig();
        lastHelloAt = 0;
        try {
          await hello(await managedTabIds());
          sendResponse({ ok: true });
        } catch (e) {
          sendResponse({ ok: false, error: e.message });
        }
        return;
      }
      case 'popup-pause':
        await chrome.storage.local.set({ paused: Boolean(msg.paused) });
        await loadConfig();
        return sendResponse({ ok: true, paused: cfg.paused });
      case 'popup-open-tab': {
        const tab = await chrome.tabs.create({ url: serverCfg.chatgptUrl || 'https://chatgpt.com/', active: true });
        tabState(tab.id);
        await setManagedTabIds([...(await managedTabIds()), tab.id]);
        return sendResponse({ ok: true });
      }
      case 'popup-test':
        try {
          lastHelloAt = 0;
          const res = await hello(await managedTabIds());
          return sendResponse({ ok: true, versionOk: res.versionOk, message: res.message });
        } catch (e) {
          return sendResponse({ ok: false, error: e.message });
        }
      default:
        return sendResponse({ ok: false, error: 'unknown message' });
    }
  })();
  return true;
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const t = tabs.get(tabId);
  const ids = await managedTabIds();
  if (!ids.includes(tabId)) return;
  await setManagedTabIds(ids.filter((id) => id !== tabId));
  tabs.delete(tabId);
  if (t && t.busy && t.jobId) {
    await loadConfig();
    await api('release', { tabId: String(tabId), jobId: t.jobId, reason: 'ChatGPT tab was closed' }).catch((e) => (lastError = e.message));
    await dropCheckpoint(t.jobId);
  }
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'bas-poll') void tick();
});

async function restoreAfterWorkerRestart() {
  await loadConfig();
  await afterReloadFromFolder().catch((e) => (lastError = e.message));
  const checkpoints = await sessionGet('checkpoints', {});
  for (const [jobId, cp] of Object.entries(checkpoints)) {
    if (!cp || cp.tabId === undefined) continue;
    try {
      await chrome.tabs.get(cp.tabId);
      const t = tabState(cp.tabId);
      t.busy = true;
      t.started = true;
      t.jobId = jobId;
      t.job = cp.job;
      const pong = await chrome.tabs.sendMessage(cp.tabId, { type: 'ping' }).catch(() => null);
      if (pong) {
        t.ready = true;
        t.url = pong.url;
        if (!pong.busy) await sendRun(cp.tabId, cp.job, cp, 'Chrome restarted the extension background');
      }
    } catch (e) {
      await api('release', { tabId: String(cp.tabId), jobId, reason: 'Service worker restarted and the tab is gone' }).catch(() => {});
      await dropCheckpoint(jobId);
    }
  }
}

chrome.runtime.onInstalled.addListener(() => chrome.alarms.create('bas-poll', { periodInMinutes: 0.5 }));
chrome.runtime.onStartup.addListener(() => chrome.alarms.create('bas-poll', { periodInMinutes: 0.5 }));
chrome.alarms.create('bas-poll', { periodInMinutes: 0.5 });

// Test/diagnostic hooks (no privileged actions).
self.basTick = tick;
self.basState = () => ({ cfg: cfg && { serverOrigin: cfg.serverOrigin, installId: cfg.installId, paired: Boolean(cfg.key) }, serverCfg, versionMessage, lastError, gscProof: gsc.proof, tabs: Array.from(tabs.entries()).map(([id, t]) => ({ id, ready: t.ready, busy: t.busy, url: t.url, jobId: t.jobId })) });

const startup = restoreAfterWorkerRestart().catch((e) => (lastError = e.message));
void startup.then(() => tick());
