/*
 * Blog Automation Studio — content script for chatgpt.com.
 *
 * Runs ONE job at a time in this tab, following the documented algorithm:
 * open/validate conversation → detect login/challenge/limits → recover an
 * already-submitted prompt instead of resending → type the prompt as text and
 * verify it → attach files only when asked → send once → watch for real
 * completion (stop button gone + stable text, Continue generating handled) →
 * return only the final user-facing answer.
 *
 * Login and human-verification pages are NEVER automated: the owner completes
 * them; this script only waits (bounded) and reports.
 */
(function () {
  'use strict';
  if (window.top !== window) return;
  if (window.__basContentLoaded) return;
  window.__basContentLoaded = true;

  const EXTENSION_VERSION = '3.5.13';
  const A = globalThis.BASAdapter;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  let current = null; // { job, port, cancelled, step, startedAt, pausedMs }

  class JobError extends Error {
    constructor(code, message, extra) {
      super(message);
      this.code = code;
      this.extra = extra || {};
    }
  }

  function connectJobPort(jobId) {
    const port = chrome.runtime.connect({ name: `bas-job:${jobId}` });
    port.onMessage.addListener((m) => {
      if (m && m.type === 'cancel' && current && current.job.id === jobId) current.cancelled = true;
    });
    port.onDisconnect.addListener(() => {
      if (current && current.port === port) current.port = null;
    });
    return port;
  }

  function post(type, data) {
    if (!current) return;
    // The background service worker may have been restarted by Chrome (its end of the port is gone):
    // reconnect instead of silently dropping progress or the finished answer.
    if (!current.port) {
      try {
        current.port = connectJobPort(current.job.id);
      } catch (e) {
        return;
      }
    }
    try {
      current.port.postMessage(Object.assign({ type, jobId: current.job.id }, data || {}));
    } catch (e) {
      current.port = null;
    }
  }

  function progress(step, extra) {
    if (!current) return;
    current.step = step;
    post('progress', Object.assign({ step, conversationUrl: realConversationUrl(), snapshot: A.snapshot({ step }) }, extra || {}));
  }

  function realConversationUrl() {
    return /\/c\/[0-9a-f-]{20,}$/i.test(location.pathname) ? location.origin + location.pathname : null;
  }

  function checkCancelled() {
    if (current && current.cancelled) throw new JobError('CANCELLED', 'Cancelled by the owner');
  }

  /** Wait (bounded) for the owner to finish a login/human check. Time here never counts as generation time. */
  async function waitForHumanAction(kind, minutes) {
    const started = Date.now();
    post('needs-human', { kind, message: kind === 'login' ? 'ChatGPT asks you to sign in.' : 'ChatGPT shows a human verification check.' });
    progress(kind === 'login' ? 'waiting for you to sign in to ChatGPT' : 'waiting for you to complete the human check');
    const deadline = started + minutes * 60_000;
    while (Date.now() < deadline) {
      checkCancelled();
      await sleep(3000);
      const state = A.pageState().state;
      if (state === 'ready') {
        current.pausedMs += Date.now() - started;
        post('human-resolved', { kind });
        return;
      }
    }
    throw new JobError(kind === 'login' ? 'LOGIN' : 'HUMAN_CHECK', kind === 'login' ? 'ChatGPT still asks for sign-in.' : 'Human verification was not completed in time.');
  }

  async function waitForReady(config) {
    const readySec = config.composerReadyTimeoutSec || 60;
    const deadline = Date.now() + readySec * 1000;
    while (Date.now() < deadline) {
      checkCancelled();
      const s = A.pageState();
      if (s.state === 'ready') return;
      if (s.state === 'login') await waitForHumanAction('login', config.humanCheckPauseMinutes || 10);
      else if (s.state === 'challenge') await waitForHumanAction('challenge', config.humanCheckPauseMinutes || 10);
      else if (s.state === 'usage-limit') throw new JobError('USAGE_LIMIT', s.message || 'ChatGPT usage limit reached', { retryAfterSec: s.retryAfterSec });
      else if (s.state === 'lost') throw new JobError('CONVERSATION_LOST', 'The saved ChatGPT conversation could not be loaded.');
      await sleep(500);
    }
    throw new JobError('ERROR', `ChatGPT composer did not become ready within ${readySec} seconds (the page layout may have changed; text boxes on the page: ${A.composerDiagnostics()}).`, { pageStuck: true });
  }

  async function typeAndVerify(prompt) {
    let lastProblem = '';
    for (let attempt = 1; attempt <= 3; attempt++) {
      const composer = A.findComposer();
      if (!composer) throw new JobError('ERROR', `Chat composer not found (text boxes on the page: ${A.composerDiagnostics()}).`, { pageStuck: true });
      // An empty box is left as it is: “delete” in an empty box can take away the tool ChatGPT shows under it (the
      // Web search of a research chat, opened with ?hints=search).
      if (String(A.composerText(composer) || '').trim()) A.clearComposer(composer);
      for (const chip of A.pastedTextChips()) {
        const remove = chip.querySelector('button');
        if (remove) remove.click();
      }
      await sleep(150);
      A.insertPrompt(composer, prompt);
      await sleep(400 + Math.min(2000, prompt.length / 50));
      const fresh = A.findComposer();
      if (A.pastedTextChips().length > 0) {
        lastProblem = `ChatGPT turned the ${prompt.length}-character prompt into a "Pasted text" attachment`;
        progress(`prompt became a "Pasted text" attachment (attempt ${attempt}); retrying as typed text`);
        continue;
      }
      if (fresh && A.composerMatches(fresh, prompt)) return;
      lastProblem = A.composerMismatch(fresh, prompt);
      progress(`composer content mismatch after entry (attempt ${attempt}): ${lastProblem}; retrying`);
      await sleep(500);
    }
    throw new JobError('ERROR', `Could not place the complete prompt in the composer as text (verified 3 times): ${lastProblem}.`);
  }

  async function attachFiles(job, config) {
    if (!job.attachments || job.attachments.length === 0) return;
    const input = A.fileInput();
    if (!input) throw new JobError('ERROR', 'File input not found for attachments.');
    const dt = new DataTransfer();
    for (const att of job.attachments) {
      const res = await chrome.runtime.sendMessage({ type: 'fetch-attachment', url: att.url });
      if (!res || !res.ok) throw new JobError('ERROR', `Could not load attachment ${att.name}: ${res && res.error}`);
      const bytes = Uint8Array.from(atob(res.base64), (c) => c.charCodeAt(0));
      dt.items.add(new File([bytes], att.name, { type: att.mime }));
    }
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline) {
      const send = A.findSendButton();
      if (A.attachmentChips().length >= job.attachments.length && send && !send.disabled && send.getAttribute('aria-disabled') !== 'true') return;
      await sleep(500);
    }
    throw new JobError('ERROR', 'Attachments did not finish uploading within 60 seconds.');
  }

  /** Press ChatGPT's Send button once it is enabled (up to 5 s). */
  async function clickSend() {
    let send = null;
    for (let i = 0; i < 20; i++) {
      send = A.findSendButton();
      if (send && !send.disabled && send.getAttribute('aria-disabled') !== 'true') break;
      await sleep(250);
    }
    if (!send || send.disabled) throw new JobError('ERROR', `Send button not available (text boxes on the page: ${A.composerDiagnostics()}).`, { pageStuck: true });
    checkCancelled();
    progress('sending');
    send.click();
  }

  /** Returned by sendOnce while the page reloads to look for the prompt in the conversation. */
  const RELOADING = Symbol('reloading');

  /**
   * Press Send and prove ChatGPT took the prompt: a new user turn (by count, or by a turn key that was not on the page
   * before — a long conversation keeps only its last turns on the page, so the count can stay the same), or ChatGPT
   * answering. Owner report (2026-12-12, an ARTICLE prompt): “Clicked Send but no new message appeared; cannot prove the
   * prompt was submitted” after 15 s stopped the article for review. Now:
   * - the prompt still in the composer after 15 s means ChatGPT did not take it: Send is pressed once more; if it stays
   *   there, nothing was sent, and the page is reloaded and the prompt typed afresh (never sent twice);
   * - a slow page gets up to 60 s;
   * - an emptied composer and still no new message: the page is reloaded once and the conversation looked at again.
   *   The prompt found there is answered as usual; otherwise the job stops for review, saying the prompt is not in
   *   the conversation (it was most likely not sent; Retry sends it once more).
   */
  async function sendOnce(beforeUsers, priorKeys, job) {
    const users = () => A.userMessages();
    const newest = () => users()[users().length - 1] || null;
    const taken = () => {
      if (users().length > beforeUsers || A.isGenerating()) return true;
      const key = newest() && A.turnKey(newest());
      return Boolean(key && priorKeys.length && !priorKeys.includes(key));
    };
    const stillInComposer = () => {
      const composer = A.findComposer();
      return Boolean(composer) && A.composerMatches(composer, job.prompt);
    };
    await clickSend();
    const started = Date.now();
    let since = started;
    let pressedAgain = false;
    while (true) {
      if (taken()) return newest();
      const limit = A.limitInfo();
      if (limit) throw new JobError('USAGE_LIMIT', limit.message, { retryAfterSec: limit.retryAfterSec });
      if (Date.now() - since > 15_000 && stillInComposer()) {
        // ChatGPT empties the composer the moment it takes a prompt: one still there was not sent.
        if (pressedAgain) throw new JobError('ERROR', 'ChatGPT did not take the prompt: it stayed in the composer after Send was pressed twice (nothing was sent).', { pageStuck: true });
        pressedAgain = true;
        progress('ChatGPT did not take the prompt (it is still in the composer); pressing Send again');
        await clickSend();
        since = Date.now();
        continue;
      }
      if (Date.now() - started > 60_000) break;
      await sleep(250);
    }
    const detail = `${users().length} user turn(s) on the page, ${beforeUsers} before Send; page ${location.pathname}`;
    const verifyKey = `bas-verify-send:${job.id}`;
    if (!sessionStorage.getItem(verifyKey)) {
      // The prompt may have reached ChatGPT: it is never sent again blindly. The page is reloaded and the conversation
      // looked at again (the job resumes as an already-sent prompt, see runJob).
      sessionStorage.setItem(verifyKey, new Date().toISOString());
      const sentAt = new Date().toISOString();
      await chrome.runtime.sendMessage({ type: 'checkpoint', jobId: job.id, operationId: job.operationId, step: 'sent', sentAt, userTurnsBefore: beforeUsers }).catch(() => {});
      progress(`no new message appeared after Send (${detail}); reloading the page to look for the prompt in the conversation`, { sent: true, sentAt });
      location.reload();
      return RELOADING;
    }
    throw new JobError('ERROR', `Clicked Send but no new message appeared; cannot prove the prompt was submitted (${detail}).`, { uncertain: true });
  }

  /**
   * Wait for the final answer after the user turn at `userIndex`; returns
   * { text, html }. The anchor is re-resolved on every check because the page
   * re-renders (React) and replaces DOM nodes.
   */
  /**
   * `anchor` = { job, priorKeys, fallbackIndex }: the prompt's user turn is found by its text (and, after a send, by a
   * turn key that was not on the page before), never by position alone — long conversations keep only their last
   * turns in the page, so positions shift.
   */
  async function waitForAnswer(anchor, config, expectImages) {
    const timeoutMs = (config.generationTimeoutSec || 600) * 1000;
    const started = Date.now();
    // A photo search: its answer counts once it shows pictures, whatever text it has (see answerPlainText).
    const photoSearch = Boolean(anchor.job.expectGallery) && !expectImages;
    let lastText = '';
    let lastImages = '';
    let lastPictures = '';
    let userSeen = null;
    let stable = 0;
    let continues = 0;
    let lastProgress = 0;
    let lastFront = 0;
    while (true) {
      checkCancelled();
      const elapsed = Date.now() - started - current.pausedMs;
      if (elapsed > timeoutMs) throw new JobError('ERROR', `No complete answer within ${Math.round(timeoutMs / 1000)}s.`, { answerArea: true, userEl: userSeen });
      const state = A.pageState();
      if (state.state === 'challenge') {
        await waitForHumanAction('challenge', config.humanCheckPauseMinutes || 10);
        continue;
      }
      if (state.state === 'login') {
        await waitForHumanAction('login', config.humanCheckPauseMinutes || 10);
        continue;
      }
      const limit = A.limitInfo();
      const generating = A.isGenerating();
      const userEl = await A.sentPromptTurn(anchor.job.promptHash, anchor.job.prompt, anchor);
      if (userEl) userSeen = userEl;
      const assistants = userEl ? A.assistantAfter(userEl) : [];
      let answerEl = null;
      let errorTurn = null;
      if (assistants.length) {
        const last = assistants[assistants.length - 1];
        answerEl = A.finalAnswerElement(last) || last;
      } else if (userEl) {
        const generic = A.genericAnswerAfter(userEl);
        // An error/limit notice in place of an answer is never accepted as the answer.
        if (generic && generic.querySelector('[role="alert"], .text-token-text-error') && !A.finalAnswerElement(generic)) errorTurn = generic;
        else if (generic) answerEl = A.finalAnswerElement(generic) || generic;
      }
      let text = answerEl ? A.toMarkdown(answerEl) : '';
      let html = answerEl ? answerEl.innerHTML : null;
      // Owner report (2026-12-19): the page showed the whole answer (9 titles and the “Recommended Title:” line) but
      // only its first sentence was read (68–72 characters). When what was read is far less than the answer the page
      // shows, the whole answer is read instead (every part of it, without buttons, pills, reasoning or pop-ups).
      if (text && !generating && !expectImages && !photoSearch && userEl) {
        const shown = A.answerPlainText(userEl).length;
        if (shown > 200 && text.length < shown * 0.5) {
          const whole = A.wholeAnswerMarkdown(userEl);
          if (whole.length > text.length * 1.5) {
            text = whole;
            html = null;
          }
        }
      }
      // Owner report (2026-12-07): a photo search answered with a row of photos and one caption line; the page showed
      // the answer, but no text was read from it, and the job waited “for the answer to start” 600 s, four times. For a
      // photo search the whole answer, then the text the page shows, are read too, and its pictures count as an answer.
      if (photoSearch && !text && assistants.length) text = A.toMarkdown(assistants[assistants.length - 1]);
      if (photoSearch && !text && userEl) text = A.answerPlainText(userEl);
      const shown = photoSearch && userEl ? A.answerPictures(userEl) : [];
      const pictures = shown.length + (photoSearch && userEl ? A.unverifiedPictureButtons(userEl).length : 0);
      const pictureSig = `${pictures}:${shown.map((img) => img.currentSrc || img.src).join('|')}`;
      const limitInAnswer = limit && text && A.normalizeForHash(text).toLowerCase().includes(A.normalizeForHash(limit.message).toLowerCase().slice(0, 40));
      if (limit && !generating && (!text || limitInAnswer)) throw new JobError('USAGE_LIMIT', limit.message, { retryAfterSec: limit.retryAfterSec });
      if (errorTurn && !generating) {
        const msg = (errorTurn.innerText || '').trim().slice(0, 300);
        throw new JobError('ERROR', `ChatGPT showed an error instead of an answer: ${msg}`);
      }
      if (!generating) {
        const cont = A.findContinueButton();
        if (cont && continues < 3) {
          continues++;
          progress(`continuing a cut-off answer (${continues}/3)`);
          cont.click();
          stable = 0;
          await sleep(1500);
          continue;
        }
      }
      // Image answers (owner's earlier tool): done when ChatGPT is no longer drawing (composer Stop button, “Creating
      // image”) and the pictures have stayed the same for 6 seconds. A page-wide “streaming” marker is not used here:
      // it stayed on after the picture was finished (owner report: 600 s “generating (0 chars)” with the image shown).
      const images = expectImages && userEl ? A.generatedImagesAfter(userEl) : [];
      const imagesReady = images.length > 0 && images.every((img) => img.complete && img.naturalWidth >= 256);
      const imageSig = images.map((img) => `${img.currentSrc || img.src}:${img.naturalWidth}`).join('|');
      const drawing = expectImages ? Boolean(userEl && A.imageInProgress(userEl)) : generating;
      const settled = expectImages
        ? (imagesReady && imageSig === lastImages) || (!images.length && text && text === lastText && Date.now() - started > 45000)
        : (text && text === lastText) || (photoSearch && !text && pictures > 0 && pictureSig === lastPictures);
      if (!drawing && settled) stable++;
      else stable = 0;
      // ChatGPT draws a picture only while its tab is visible: bring the tab to the front (as the earlier tool did).
      if (expectImages && document.hidden && Date.now() - lastFront > 20000) {
        lastFront = Date.now();
        chrome.runtime.sendMessage({ type: 'come-to-front' }).catch(() => {});
      }
      lastText = text;
      lastImages = imageSig;
      lastPictures = pictureSig;
      if (Date.now() - lastProgress > 5000) {
        lastProgress = Date.now();
        progress(expectImages ? (drawing ? 'ChatGPT is creating the image' : images.length ? `checking that the image is finished (${images.length} found)` : 'waiting for the image') : generating ? `generating (${text.length} chars so far)` : text ? 'checking that the answer is complete' : pictures ? `checking that the answer is complete (${pictures} picture(s), no text)` : 'waiting for the answer to start');
      }
      const composerReady = Boolean(A.findComposer()) && (expectImages ? !drawing : !A.findStopButton());
      if (stable >= (expectImages && imagesReady ? 6 : 3) && composerReady) return { text, html, images: imagesReady ? images : [] };
      await sleep(1000);
    }
  }

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  }

  /** Read each generated image (same-origin fetch, or via the background for the image CDN) and upload it to the dashboard. */
  async function uploadImages(job, images) {
    const ids = [];
    for (const [i, img] of images.slice(0, 4).entries()) {
      const src = img.currentSrc || img.src;
      let base64 = '';
      let mime = 'image/png';
      const url = new URL(src, location.href);
      if (url.origin === location.origin || url.protocol === 'blob:' || url.protocol === 'data:') {
        const res = await fetch(src, { credentials: 'include' });
        if (!res.ok) throw new JobError('ERROR', `Could not read generated image ${i + 1} (HTTP ${res.status}).`);
        const blob = await res.blob();
        mime = blob.type || mime;
        base64 = await blobToBase64(blob);
      } else {
        const res = await chrome.runtime.sendMessage({ type: 'fetch-image', url: src });
        if (!res || !res.ok) throw new JobError('ERROR', `Could not read generated image ${i + 1}: ${res && res.error}`);
        base64 = res.base64;
        mime = res.mime || mime;
      }
      if (!/^image\/(png|jpeg|webp|gif)$/.test(mime)) mime = 'image/png';
      const up = await chrome.runtime.sendMessage({ type: 'upload-image', jobId: job.id, name: `generated-${i + 1}`, mime, dataBase64: base64, sourceUrl: src.startsWith('data:') ? null : src.slice(0, 1900) });
      if (!up || !up.ok) throw new JobError('ERROR', `Uploading generated image ${i + 1} failed: ${up && up.error}`);
      ids.push({ mediaAssetId: up.mediaAssetId });
    }
    return ids;
  }

  /** Bytes of a displayed picture: same-origin/blob/data in the page, ChatGPT's image hosts through the background. */
  async function readPicture(src) {
    const url = new URL(src, location.href);
    if (url.origin === location.origin || url.protocol === 'blob:' || url.protocol === 'data:') {
      const res = await fetch(src, { credentials: 'include' });
      if (!res.ok) return null;
      const blob = await res.blob();
      return { base64: await blobToBase64(blob), mime: blob.type || 'image/jpeg' };
    }
    if (!A.isPictureHost(url)) return null;
    const res = await chrome.runtime.sendMessage({ type: 'fetch-image', url: src });
    return res && res.ok ? { base64: res.base64, mime: res.mime || 'image/jpeg' } : null;
  }

  /** The picture the gallery viewer shows, once it differs from `previous` (up to `ms`; then whatever it shows). */
  async function viewerPicture(previous, ms = 6000) {
    const deadline = Date.now() + ms;
    let shown = null;
    while (Date.now() < deadline) {
      checkCancelled();
      // While the next picture loads, the viewer can show no picture at all (owner's recording): keep waiting.
      const dialog = A.galleryDialog();
      shown = dialog && A.shownPicture(dialog);
      if (shown && (shown.currentSrc || shown.src) !== previous) return shown;
      await sleep(250);
    }
    return shown;
  }

  /** Wait (up to `ms`) for the gallery viewer to open; null if it does not. */
  async function openedViewer(ms) {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      const dialog = A.galleryDialog();
      if (dialog) return dialog;
      await sleep(200);
    }
    return null;
  }

  /** Close the gallery viewer and wait (up to 3 s) until it is gone. */
  async function closeViewer() {
    A.closeGalleryDialog();
    const deadline = Date.now() + 3000;
    while (A.galleryDialog() && Date.now() < deadline) await sleep(200);
    await sleep(300);
  }

  /**
   * Image search (as in the owner's earlier tool): open the picture gallery ChatGPT shows with its answer, step through
   * it with “Next” like a person (or open each picture when the viewer has no “Next”) and save up to 10 large pictures,
   * plus the thumbnails. Pictures this extension may not read are reported as links; the app downloads those through
   * its own safe fetcher. Returns { images, imageLinks, note, report }.
   */
  async function collectGallery(job, userEl, config) {
    const deadline = Date.now() + (config.galleryWaitSec || 90) * 1000;
    const turn = async () => {
      if (!userEl || !userEl.isConnected) userEl = (await A.sentPromptTurn(job.promptHash, job.prompt, { priorKeys: null, fallbackIndex: -1 })) || userEl;
      return userEl;
    };
    // The gallery's viewer works only on a page that is drawn: its opening animation and its pictures wait for the
    // page's frames. Owner report (23 page structure copies, 2026-11-15 … 12-04, all “step 1: no large picture in the
    // viewer”): the app's ChatGPT tab was not on screen (behind the dashboard, or the window in the tray), so its page
    // drew nothing — the copy of the clicked picture stood still at its tile, or the viewer's picture stayed 2×2 and
    // never loaded — and each article got only the 3 tiles' photos. The tab came to the front only when the page said
    // it was hidden, which a tab of the app never says (it keeps working in the background). So the page is asked for a
    // frame instead; a page that does not draw asks to come to the front (as for drawn pictures), and the app shows
    // what it showed before once the photos are taken.
    const draws = async () => !document.hidden && (await A.pageDraws(700));
    let fronted = false;
    // Whether the tab was off screen, and whether it was drawn once it asked to come to the front (task log).
    let offScreen = false;
    let drawnInFront = false;
    const bringToFront = async () => {
      if (fronted) return;
      fronted = true;
      offScreen = true;
      progress('bringing the ChatGPT tab to the front for the picture gallery');
      await chrome.runtime.sendMessage({ type: 'come-to-front', reason: 'gallery' }).catch(() => {});
      const shownBy = Date.now() + 8000;
      drawnInFront = await draws();
      while (!drawnInFront && Date.now() < shownBy) {
        await sleep(200);
        drawnInFront = await draws();
      }
      if (drawnInFront) await sleep(500);
    };
    // As a person would: the tile is brought into view before it is clicked (the owner's copies: the gallery sat at the
    // bottom edge of the window, mostly below it).
    const showTile = async (img) => {
      const r = img.getBoundingClientRect();
      if (r.top >= 0 && r.bottom <= innerHeight) return;
      try {
        img.scrollIntoView({ block: 'center', inline: 'nearest' });
      } catch (e) {
        /* an old page: clicked where it is */
      }
      await sleep(400);
    };
    // Owner's screenshots (2026-12-06): ChatGPT shows a photo from another website as “Unverified image” with a “Load
    // image” button; it asks “Load image from evoke.ie?” with the picture's address, and only “Load image” there shows
    // it. The tool saw no gallery then (or only the one picture already shown), and the article got no photo. As the
    // owner does by hand, each such picture of this answer is loaded; the address its question shows is kept even when
    // the picture does not show in the page (the app downloads it, as any picture of another website).
    const allowed = new Set();
    let loadedByHand = 0;
    const tried = new Set();
    const loadUnverified = async () => {
      for (let n = 0; n < 12; n++) {
        checkCancelled();
        const button = A.unverifiedPictureButtons(await turn()).find((b) => !tried.has(b));
        if (!button) return;
        tried.add(button);
        if (!(await draws())) await bringToFront();
        progress('loading a picture ChatGPT shows as “Unverified image” (Load image)');
        await showTile(button);
        button.click();
        let dialog = null;
        for (const by = Date.now() + 4000; !dialog && Date.now() < by; ) {
          await sleep(200);
          dialog = A.loadImageDialog();
        }
        if (!dialog) continue;
        const url = A.loadImageAddress(dialog);
        const confirm = A.loadImageConfirm(dialog);
        if (url && !allowed.has(url)) {
          allowed.add(url);
          loadedByHand++;
        }
        if (confirm) confirm.click();
        else document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        for (const by = Date.now() + 3000; A.loadImageDialog() && Date.now() < by; ) await sleep(200);
        await sleep(400);
      }
    };
    await loadUnverified();
    let thumbs = A.galleryThumbs(userEl);
    // Pictures just allowed take a moment to show; their addresses are kept either way.
    let shownBy = allowed.size ? Date.now() + 5000 : deadline;
    while (!thumbs.length && Date.now() < Math.min(deadline, shownBy)) {
      checkCancelled();
      progress(`waiting for the picture gallery (${document.images.length} picture(s) on the page)`);
      await sleep(allowed.size ? 500 : 2000);
      userEl = (await A.sentPromptTurn(job.promptHash, job.prompt, { priorKeys: null, fallbackIndex: -1 })) || userEl;
      await loadUnverified();
      if (allowed.size && shownBy === deadline) shownBy = Date.now() + 5000;
      thumbs = A.galleryThumbs(userEl);
    }
    if (!thumbs.length) {
      if (fronted) chrome.runtime.sendMessage({ type: 'front-done', reason: 'gallery' }).catch(() => {});
      if (!allowed.size) return { images: [], imageLinks: [], note: 'ChatGPT showed no picture gallery.' };
      const links = [...allowed].slice(0, 20).map((url) => ({ url: url.slice(0, 1900) }));
      return { images: [], imageLinks: links, note: null, report: `0 picture(s) in the gallery (0 not shown by the page), 0 opened large, 0 saved, ${links.length} reported as link(s); viewer stepped by: nothing; ${loadedByHand} “Load image” picture(s) loaded.` };
    }
    const picked = [];
    const seen = new Set();
    const add = (img) => {
      const src = img.currentSrc || img.src;
      if (!src || seen.has(src) || picked.length >= 10) return false;
      seen.add(src);
      picked.push({ src, width: img.naturalWidth || 0, height: img.naturalHeight || 0 });
      return true;
    };
    // One picture per tile (a tile can hold a second, see-through picture: the owner's 2026-11-30 copies).
    const tiles = A.tilePictures(thumbs);
    const openable = tiles.filter((img) => !A.brokenPicture(img)).length;
    // Owner report (3 tiles, the third with “5”; the article got 3): the gallery's own count, when it shows more
    // pictures than tiles. The others are only in the viewer.
    const said = A.galleryCount(tiles);
    let want = Math.max(openable, said || 0);
    // The viewer's own count (“1 of 10”), once it is open.
    let counted = 0;
    // How the viewer was stepped through, for the task log.
    const how = new Set();
    let large = 0;
    // Owner request: when fewer pictures are taken than the gallery has, a copy of the page's structure (no chat text)
    // goes to the app, so the real gallery and viewer can be fixed instead of guessed.
    const O = globalThis.BASOutline;
    const copy = { gallery: null, opened: null, stopped: null, stop: null };
    try {
      let box = thumbs[0].parentElement;
      while (box && !thumbs.every((t) => box.contains(t))) box = box.parentElement;
      copy.gallery = O && box ? O.outline(box.parentElement || box, 200) : null;
    } catch (e) {
      /* the copy is only for the developer */
    }
    const copyViewer = () => {
      const dialog = A.galleryDialog();
      return O ? { dialogFound: Boolean(dialog), dialog: dialog ? O.outline(dialog) : null, layers: dialog ? null : O.overlays() } : null;
    };
    if (!(await draws())) await bringToFront();
    // Whether the viewer opened only on the second click (task log).
    let secondClick = false;
    try {
      // Open the viewer from a picture the page shows (a broken one may be a link that opens another tab).
      const opener = tiles.find((img) => !A.brokenPicture(img));
      if (!opener) throw new Error('no picture to open');
      await showTile(opener);
      opener.click();
      await sleep(1200);
      copy.opened = copyViewer();
      // A viewer that shows no picture after the first click (the owner's copies: the copy of the picture stood still,
      // or the viewer's picture never loaded) gets a second click, as a person would try again: what the first click
      // left is closed (Close, else Escape), the tab comes to the front if it still is not drawn, and the picture is
      // clicked once more. The owner's copies show later clicks did open the viewer.
      if (!(await viewerPicture(null, 8000))) {
        await closeViewer();
        if (!(await draws())) await bringToFront();
        await showTile(opener);
        opener.click();
        secondClick = true;
        await sleep(1200);
        copy.opened = copyViewer();
      }
      // One picture per step: wait until the viewer shows a different one after “Next” (it may slide), stop when it
      // shows nothing new or comes back to a picture already taken.
      let previous = null;
      // Whether the viewer went through all its pictures: “Next” turned off at the last one, or it came back round.
      let walked = false;
      // A viewer with no Next button may step with the arrow keys (tried while pictures are missing); a Next that
      // changed nothing gets one try with the arrow keys too.
      let keys = false;
      let triedKeys = false;
      for (let step = 0; step < 14 && picked.length < 10; step++) {
        // Owner's recording: the next picture can take a few seconds to load after →.
        const img = await viewerPicture(previous, step === 0 ? 6000 : keys ? 2500 : 12000);
        if (!img) {
          copy.stop = `step ${step + 1}: no large picture in the viewer`;
          break;
        }
        const src = img.currentSrc || img.src;
        if (step > 0 && src === previous && !triedKeys && A.galleryDialog()) {
          triedKeys = keys = true;
          A.pressViewerKey(A.galleryDialog(), 'ArrowRight');
          continue;
        }
        if (step > 0 && (src === previous || seen.has(src))) {
          walked = src !== previous;
          copy.stop = `step ${step + 1}: ${src === previous ? 'the picture did not change' : 'came back to a picture already taken'}`;
          break;
        }
        if (add(img)) large++;
        if (step > 0) how.add(keys ? 'arrow keys' : 'Next');
        previous = src;
        const dialog = A.galleryDialog();
        const counter = dialog && A.viewerCounter(dialog);
        if (counter) {
          counted = Math.max(counted, counter.of);
          want = Math.max(want, counter.of);
          // “10 of 10”: the last picture (a viewer that comes round would show the first one again).
          if (counter.at >= counter.of) {
            walked = true;
            copy.stop = `step ${step + 1}: the viewer says ${counter.at} of ${counter.of}`;
            break;
          }
        }
        const next = !keys && dialog && A.galleryNextButton(dialog);
        if (next) {
          walked = next.disabled || next.getAttribute('aria-disabled') === 'true';
          if (walked) {
            copy.stop = `step ${step + 1}: Next is turned off`;
            break;
          }
          next.click();
        } else if (dialog && large < want) {
          keys = true;
          A.pressViewerKey(dialog, 'ArrowRight');
        } else {
          copy.stop = `step ${step + 1}: ${dialog ? 'no Next button' : 'no viewer found'}`;
          break;
        }
      }
      copy.stopped = copyViewer();
      // A row of small pictures in the viewer: each one shows its picture large.
      if (!walked && large < want && A.galleryDialog()) {
        const count = A.viewerStrip(A.galleryDialog()).length;
        for (let k = 0; k < count && picked.length < 10; k++) {
          checkCancelled();
          const dialog = A.galleryDialog();
          const small = dialog && A.viewerStrip(dialog)[k];
          if (!small) break;
          (small.closest('button, [role="button"], a') || small).click();
          const img = await viewerPicture(previous, 2500);
          if (!img) break;
          previous = img.currentSrc || img.src;
          if (add(img)) {
            large++;
            how.add('small pictures');
          }
        }
        if (large >= want) walked = true;
      }
      await closeViewer();
      // Owner report (ChatGPT showed about 6 photos, the article got 2): a viewer without “Next”, or one whose picture
      // stopped changing, gave fewer large pictures than the gallery has; then each picture is opened by itself, as a
      // person would.
      if (!walked && large < openable) {
        // Never a picture that links to another site (it would open a new tab).
        const opensSite = (img) => {
          const a = img.closest('a[href]');
          return Boolean(a && new URL(a.href, location.href).origin !== location.origin);
        };
        let last = null;
        let misses = 0;
        for (let k = 0; k < openable && picked.length < 10; k++) {
          checkCancelled();
          const tile = A.tilePictures(A.galleryThumbs(await turn())).filter((img) => !A.brokenPicture(img))[k];
          if (!tile) break;
          if (opensSite(tile)) continue;
          progress(`opening gallery picture ${k + 1} of ${openable}`);
          await showTile(tile);
          tile.click();
          if (!(await openedViewer(3000))) {
            if (++misses >= 2) break;
            continue;
          }
          const img = await viewerPicture(last);
          if (img) {
            last = img.currentSrc || img.src;
            if (add(img)) {
              large++;
              how.add('each tile');
            }
          }
          await closeViewer();
        }
      }
    } catch (e) {
      /* the thumbnails are enough */
      if (A.galleryDialog()) A.closeGalleryDialog();
    } finally {
      if (fronted) chrome.runtime.sendMessage({ type: 'front-done', reason: 'gallery' }).catch(() => {});
    }
    thumbs.forEach(add);
    const images = [];
    const imageLinks = [];
    for (const [i, p] of picked.entries()) {
      checkCancelled();
      progress(`saving gallery pictures (${i + 1}/${picked.length})`);
      let data = null;
      try {
        data = await readPicture(p.src);
      } catch (e) {
        data = null;
      }
      if (!data) {
        if (/^https?:/i.test(p.src)) imageLinks.push({ url: p.src.slice(0, 1900), width: p.width, height: p.height });
        continue;
      }
      const mime = /^image\/(png|jpeg|webp|gif)$/.test(data.mime) ? data.mime : 'image/jpeg';
      const up = await chrome.runtime.sendMessage({ type: 'upload-image', jobId: job.id, name: `gallery-${i + 1}`, mime, dataBase64: data.base64, sourceUrl: /^https?:/i.test(p.src) ? p.src.slice(0, 1900) : null });
      if (up && up.ok) images.push({ mediaAssetId: up.mediaAssetId });
      else if (/^https?:/i.test(p.src)) imageLinks.push({ url: p.src.slice(0, 1900), width: p.width, height: p.height });
    }
    // Pictures allowed with “Load image” that the page did not show (or that are not among the pictures taken).
    for (const url of allowed) if (imageLinks.length < 20 && !imageLinks.some((l) => l.url === url) && !picked.some((p) => p.src === url)) imageLinks.push({ url: url.slice(0, 1900) });
    const where = offScreen ? `; the ChatGPT tab was not on screen (${drawnInFront ? 'brought to the front' : 'still not drawn after asking to come to the front'})` : '';
    const report = `${tiles.length} picture(s) in the gallery (${tiles.length - openable} not shown by the page), ${large} opened large, ${images.length} saved, ${imageLinks.length} reported as link(s)${said ? `; the gallery says ${said}` : ''}${counted ? `; the viewer counts ${counted}` : ''}; viewer stepped by: ${how.size ? [...how].join(', ') : 'nothing (one picture)'}${where}${secondClick ? '; the viewer was clicked a second time' : ''}${loadedByHand ? `; ${loadedByHand} “Load image” picture(s) loaded` : ''}.`;
    // Fewer large pictures than the gallery or its viewer says it has: send the structure copy along.
    let structure;
    if (O && large < Math.min(want, 10)) {
      const data = { kind: 'chatgpt-gallery', extension: EXTENSION_VERSION, at: new Date().toISOString(), viewport: `${innerWidth}x${innerHeight}`, report, tiles: tiles.length, said, counted, want, large, stop: copy.stop, offScreen, drawnInFront, drawsNow: await draws(), secondClick, gallery: copy.gallery, opened: copy.opened, stopped: copy.stopped };
      structure = JSON.stringify(data);
      // Keep it small enough for the app: the layers over the page go first.
      if (structure.length > 300000) structure = JSON.stringify(Object.assign(data, { opened: data.opened && Object.assign({}, data.opened, { layers: null }), stopped: data.stopped && Object.assign({}, data.stopped, { layers: null }) }));
      if (structure.length > 300000) structure = undefined;
    }
    return { images, imageLinks: imageLinks.slice(0, 20), note: null, report, structure };
  }

  /** The structure (no chat text) of the prompt's turn and its answer, when no answer was recognised in time. */
  function answerStructureCopy(userEl, report) {
    const O = globalThis.BASOutline;
    if (!O) return undefined;
    try {
      const region = A.answerRegion(userEl) || document.querySelector('main') || document.body;
      const copy = JSON.stringify({ kind: 'chatgpt-gallery', stage: 'waiting for the answer', extension: EXTENSION_VERSION, at: new Date().toISOString(), viewport: `${innerWidth}x${innerHeight}`, promptFound: Boolean(userEl), report, answer: O.outline(region, 300) });
      return copy.length <= 300000 ? copy : undefined;
    } catch (e) {
      return undefined;
    }
  }

  /** Poll (bounded) for a prompt the app recorded as sent; null if it never shows up. */
  async function waitForSubmittedPrompt(job, config) {
    const deadline = Date.now() + (config.reconcileWaitSec || 30) * 1000;
    while (Date.now() < deadline) {
      checkCancelled();
      await sleep(1000);
      const found = await A.findSubmittedPrompt(job.promptHash, job.prompt, { evidence: true });
      if (found) return found;
    }
    return null;
  }

  /** The conversation the prompt was sent in, if the app recorded it. */
  function recordedConversationUrl(job) {
    const url = (job.reconcile && job.reconcile.conversationUrl) || (job.localCheckpoint && job.localCheckpoint.conversationUrl) || null;
    return url && /^https:\/\/chatgpt\.com\/c\/[0-9a-f-]{20,}$/i.test(url) ? url : null;
  }

  /** Reload the page for this job once (the background runs the job again when the page is back). False if done before. */
  async function reloadOnce(job, why) {
    const key = `bas-fresh-page:${job.id}`;
    if (sessionStorage.getItem(key)) return false;
    sessionStorage.setItem(key, new Date().toISOString());
    progress(`the ChatGPT page stopped working (${why.slice(0, 120)}); reloading it once`);
    await chrome.runtime.sendMessage({ type: 'checkpoint', jobId: job.id, operationId: job.operationId, step: 'reloading' }).catch(() => {});
    location.reload();
    return true;
  }

  async function runJob(job, config, port) {
    current = { job, port, cancelled: false, step: 'start', startedAt: Date.now(), pausedMs: 0 };
    let typed = false;
    try {
      progress('checking the ChatGPT page');
      await waitForReady(config);
      checkCancelled();

      // Exactly-once: recover an already-submitted prompt instead of resending.
      // Evidence = server "sent" record or this browser's own checkpoint. Without
      // evidence, only the LAST user turn may be ours (crash right after Send),
      // and never for a deliberate fresh regeneration of an identical prompt.
      const evidence = (job.reconcile && job.reconcile.sentAt) || (job.localCheckpoint && job.localCheckpoint.sentAt);
      let existing = await A.findSubmittedPrompt(job.promptHash, job.prompt, { evidence: Boolean(evidence) });
      if (!existing && evidence) {
        // After a reload the real ChatGPT shows the composer before the conversation's turns: give them time to render.
        progress('looking for the already-sent prompt in this conversation');
        existing = await waitForSubmittedPrompt(job, config);
        // Restarted on another page (e.g. a new chat): open the recorded conversation once; the reloaded page resumes the job.
        const recorded = recordedConversationUrl(job);
        const navKey = `bas-reconcile-nav:${job.id}`;
        if (!existing && recorded && location.origin + location.pathname !== recorded && !sessionStorage.getItem(navKey)) {
          sessionStorage.setItem(navKey, '1');
          progress('opening the conversation the prompt was sent in');
          location.assign(recorded);
          return;
        }
      }
      const isLastUserTurn = existing && existing.index === A.userMessages().length - 1;
      if (existing && (evidence || (isLastUserTurn && !job.fresh))) {
        progress(`found the prompt already sent (${existing.match}); recovering its answer instead of resending`, { sent: true, sentAt: new Date().toISOString() });
        const answer = await waitForAnswer({ job, priorKeys: null, fallbackIndex: existing.index }, config, job.expectImages);
        const gallery = job.expectGallery ? await collectGallery(job, existing.element, config) : null;
        const images = gallery ? gallery.images : job.expectImages ? await uploadImages(job, answer.images) : [];
        post('complete', { text: answer.text, html: answer.html, images, imageLinks: gallery ? gallery.imageLinks : undefined, galleryReport: gallery ? gallery.report : undefined, pageCopy: gallery ? gallery.structure : undefined, conversationUrl: realConversationUrl(), recovered: true, elapsedMs: Date.now() - current.startedAt });
        return;
      }
      if (evidence) {
        const why = `restarted after: ${job.resumedBy || 'a new claim'}; ${A.promptMismatchReport(job.prompt)}`;
        // Reloaded by sendOnce to look for a prompt ChatGPT may have taken (owner report 2026-12-12).
        if (sessionStorage.getItem(`bas-verify-send:${job.id}`)) throw new JobError('ERROR', `After Send, ChatGPT emptied the composer but showed no new message; the page was reloaded and the prompt is not in this conversation either, so it was most likely not sent (${why}). Paused for review instead of sending it again: Retry sends it once more.`, { uncertain: true });
        throw new JobError('ERROR', `The app recorded this prompt as sent, but it is not visible in this conversation (${why}). Paused for review instead of resending.`, { uncertain: true });
      }

      progress('typing the prompt');
      typed = true;
      await typeAndVerify(job.prompt);
      if (job.webSearch) progress(A.webSearchChip() ? 'Web search is switched on for this research' : 'the Web search tool was not seen under the message box (ChatGPT may still search; the answer is checked)');
      await attachFiles(job, config);
      checkCancelled();
      const confirm = await chrome.runtime.sendMessage({ type: 'pre-send-check', jobId: job.id });
      if (confirm && confirm.cancel) throw new JobError('CANCELLED', 'Cancelled before sending');
      const before = A.userMessages().length;
      const priorKeys = A.userMessages().map(A.turnKey).filter(Boolean);
      await chrome.runtime.sendMessage({ type: 'checkpoint', jobId: job.id, operationId: job.operationId, step: 'sending', userTurnsBefore: before }).catch(() => {});
      const userEl = await sendOnce(before, priorKeys, job);
      if (userEl === RELOADING) return;
      const sentAt = new Date().toISOString();
      await chrome.runtime.sendMessage({ type: 'checkpoint', jobId: job.id, operationId: job.operationId, step: 'sent', sentAt, userTurnsBefore: before }).catch(() => {});
      progress('prompt sent', { sent: true, sentAt });
      for (let i = 0; i < 40 && !realConversationUrl(); i++) await sleep(500);
      progress('prompt sent; waiting for the answer', { sent: true, sentAt });
      void userEl;
      const answer = await waitForAnswer({ job, priorKeys, fallbackIndex: before }, config, job.expectImages);
      const gallery = job.expectGallery ? await collectGallery(job, await A.sentPromptTurn(job.promptHash, job.prompt, { priorKeys, fallbackIndex: before }), config) : null;
      const images = gallery ? gallery.images : job.expectImages && answer.images.length ? await uploadImages(job, answer.images) : [];
      const imageLinks = gallery ? gallery.imageLinks : [];
      if (!answer.text && !images.length && !imageLinks.length) throw new JobError('ERROR', 'The answer was empty.');
      post('complete', { text: answer.text || (gallery && gallery.note) || '', html: answer.html, images, imageLinks: gallery ? imageLinks : undefined, galleryReport: gallery ? gallery.report : undefined, pageCopy: gallery ? gallery.structure : undefined, conversationUrl: realConversationUrl(), recovered: false, elapsedMs: Date.now() - current.startedAt });
    } catch (error) {
      const code = error instanceof JobError ? error.code : 'ERROR';
      const extra = error instanceof JobError ? error.extra : {};
      let message = String(error && error.message ? error.message : error);
      if (extra.pageStuck) {
        // Owner report (FINAL_ARTICLE after LONG_ARTICLE): the page stopped working — no composer, or no Send button —
        // and every retry ran on the same stuck page. Nothing was sent (these errors all come before Send): reload the
        // page once, as a person would, and run the job again there; the prompt is typed afresh.
        const composer = typed ? A.findComposer() : null;
        if (composer) A.clearComposer(composer);
        if (await reloadOnce(job, message)) return;
        message = `${message} The ChatGPT page was reloaded once and it still did not work.`;
      }
      const diag = { step: current && current.step, error: message };
      let pageCopy;
      if (extra.answerArea) {
        // No answer recognised in time: what the page shows as the answer, for Diagnostics → Failing page snapshots; for a
        // photo search also a copy of that part of the page's structure (no chat text) for the developer.
        try {
          const userEl = extra.userEl && extra.userEl.isConnected ? extra.userEl : await A.sentPromptTurn(job.promptHash, job.prompt, { priorKeys: null, fallbackIndex: -1 });
          diag.answerArea = A.answerAreaReport(userEl);
          if (job.expectGallery) pageCopy = answerStructureCopy(userEl, diag.answerArea);
        } catch (e) {
          diag.answerArea = `not available (${String(e && e.message ? e.message : e).slice(0, 120)})`;
        }
      }
      post('fail', { code, message, retryAfterSec: extra.retryAfterSec ?? null, uncertain: Boolean(extra.uncertain), freshPage: Boolean(extra.pageStuck), snapshot: A.snapshot(diag), pageCopy });
    } finally {
      current = null;
    }
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'ping') {
      sendResponse({ ok: true, version: EXTENSION_VERSION, url: location.href, busy: Boolean(current), state: A.pageState().state, snapshot: A.snapshot() });
      return;
    }
    if (msg.type === 'run') {
      if (current) {
        sendResponse({ ok: false, error: 'busy' });
        return;
      }
      const port = connectJobPort(msg.job.id);
      sendResponse({ ok: true });
      void runJob(msg.job, msg.config || {}, port);
      return;
    }
    if (msg.type === 'snapshot') {
      sendResponse(A.snapshot({ busy: Boolean(current), step: current && current.step }));
    }
  });

  // Announce readiness (the background waits for this after navigation).
  chrome.runtime.sendMessage({ type: 'content-ready', url: location.href, version: EXTENSION_VERSION, state: A.pageState().state }).catch(() => {});
  let lastUrl = location.href;
  setInterval(() => {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      chrome.runtime.sendMessage({ type: 'url-changed', url: location.href }).catch(() => {});
    }
  }, 1000);
})();
