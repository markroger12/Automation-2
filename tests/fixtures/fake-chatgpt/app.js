/*
 * FAKE ChatGPT page for extension integration tests. NOT the real site.
 * Configured by window.__FAKE (injected by the test route handler).
 * Conversations persist in localStorage so reloads behave like the real app.
 */
(function () {
  'use strict';
  const C = Object.assign(
    {
      variant: 'standard', // standard | alternate | broken
      mode: 'normal', // normal | login | challenge | challenge-clears | usage-limit | late | multipart | tool-preamble
      answerDelayMs: 300,
      chunkMs: 40,
      chunkSize: 60,
      challengeClearsAfterMs: 4000,
      answers: null, // optional array of markdown answers (by send order)
    },
    window.__FAKE || {},
  );
  const S = {
    get convs() {
      return JSON.parse(localStorage.getItem('fake:convs') || '{}');
    },
    set convs(v) {
      localStorage.setItem('fake:convs', JSON.stringify(v));
    },
    get sends() {
      return Number(localStorage.getItem('fake:sends') || '0');
    },
    set sends(v) {
      localStorage.setItem('fake:sends', String(v));
    },
  };
  // Owner report (FINAL_ARTICLE after LONG_ARTICLE): the page stops working after an answer, until it is reloaded.
  window.__fakeStick = (kind, persists) => {
    window.__stuck = kind;
    if (persists) localStorage.setItem('fake:stuck', kind);
    render();
  };
  window.__fakeStats = () => ({ sends: S.sends, convs: S.convs, lastPrompt: localStorage.getItem('fake:lastPrompt'), lastFiles: localStorage.getItem('fake:lastFiles') });

  const std = C.variant === 'standard';
  const root = document.getElementById('root');

  function esc(s) {
    return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  }
  function inline(s) {
    return esc(s)
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/\*(.+?)\*/g, '<em>$1</em>')
      .replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '<a href="$2">$1</a>');
  }
  function md(text) {
    const lines = text.split('\n');
    const out = [];
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (/^```/.test(line)) {
        // A code block as ChatGPT draws it: a header with the language and a “Copy code” button above the code.
        const lang = line.slice(3).trim();
        const code = [];
        i++;
        while (i < lines.length && !/^```/.test(lines[i])) code.push(lines[i++]);
        i++;
        out.push(
          `<pre class="overflow-visible!"><div class="contain-inline-size rounded-2xl relative"><div class="flex items-center px-4 py-2 text-xs select-none">${esc(lang)}</div>` +
            `<div class="sticky top-9"><div class="absolute end-0 bottom-0 flex h-9 items-center pe-2"><div class="flex items-center gap-4 rounded-sm px-2 text-xs"><button class="flex gap-1 items-center select-none py-1" aria-label="Copy"><svg width="16" height="16"></svg>Copy code</button></div></div></div>` +
            `<div class="overflow-y-auto p-4" dir="ltr"><code class="whitespace-pre!${lang ? ` language-${esc(lang)}` : ''}">${code.map((l) => `<span>${esc(l)}\n</span>`).join('')}</code></div></div></pre>`,
        );
      } else if (/^#{2,3} /.test(line)) {
        const n = line.startsWith('###') ? 3 : 2;
        out.push(`<h${n}>${inline(line.replace(/^#+ /, ''))}</h${n}>`);
        i++;
      } else if (/^\|/.test(line)) {
        const rows = [];
        while (i < lines.length && /^\|/.test(lines[i])) rows.push(lines[i++]);
        const cells = (r) => r.replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
        const head = cells(rows[0]);
        const body = rows.slice(2).map(cells);
        out.push(`<table><thead><tr>${head.map((h) => `<th>${inline(h)}</th>`).join('')}</tr></thead><tbody>${body.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`);
      } else if (/^- /.test(line)) {
        const items = [];
        while (i < lines.length && /^- /.test(lines[i])) items.push(lines[i++].slice(2));
        out.push(`<ul>${items.map((t) => `<li>${inline(t)}</li>`).join('')}</ul>`);
      } else if (/^\d{1,2}\. /.test(line)) {
        const items = [];
        while (i < lines.length && /^\d{1,2}\. /.test(lines[i])) items.push(lines[i++].replace(/^\d{1,2}\. /, ''));
        out.push(`<ol>${items.map((t) => `<li>${inline(t)}</li>`).join('')}</ol>`);
      } else if (line.trim() === '') {
        i++;
      } else {
        const para = [];
        while (i < lines.length && lines[i].trim() && !/^(#{2,3} |\||- |\d{1,2}\. |```)/.test(lines[i])) para.push(lines[i++]);
        // softBreaks: a paragraph's single newlines stay newlines, shown by CSS (as reported for the Chat/Work layout).
        out.push(C.softBreaks ? `<p style="white-space:pre-wrap">${para.map(inline).join('\n')}</p>` : `<p>${inline(para.join(' '))}</p>`);
      }
    }
    return out.join('');
  }

  /**
   * citedAnswer (owner report 2026-12-19): an answer with a source pill in its first sentence, as ChatGPT shows it
   * since it checks facts on the web. 'trailing-block': a short sources block after the answer; 'pill-markdown': the
   * pill holds a markdown-classed label; 'split-assistant': a short second assistant part after the answer.
   */
  function cited(html) {
    if (!C.citedAnswer) return html;
    const label = C.citedAnswer === 'pill-markdown' ? '<span class="markdown-source-label">legacy.com</span>' : 'legacy.com';
    return html.replace('</p>', ` <span data-testid="webpage-citation-pill"><a href="https://www.legacy.com/us/obituaries/sacbee/name/dorothy-saika" target="_blank" rel="noreferrer">${label}</a></span></p>`);
  }
  const SOURCES_LINE = 'Sources: Dorothy Saika Obituary (2009) - Sacramento, CA - Sacramento Bee';

  function answerFor(prompt, index) {
    if (Array.isArray(C.answers) && C.answers[index] !== undefined) return C.answers[index];
    const first = prompt.split('\n')[0].slice(0, 60);
    return `## Answer heading\n\nThis is the answer to: ${first}\n\n| Attribute | Details |\n| --- | --- |\n| Full Name | Example Person |\n| Profession | Writer |\n\nA **bold** final paragraph with a [link](https://example.org/page).`;
  }

  function convId() {
    const m = location.pathname.match(/^\/c\/([0-9a-f-]+)$/i);
    return m ? m[1] : null;
  }

  function render() {
    if (C.mode === 'login') {
      root.innerHTML = `<div class="login"><h1>Welcome back</h1><button data-testid="login-button">Log in</button><button>Sign up</button></div>`;
      return;
    }
    if (C.mode === 'challenge' || (C.mode === 'challenge-clears' && !window.__challengeCleared)) {
      document.title = 'Just a moment...';
      root.innerHTML = `<div id="challenge-stage"><p>Verify you are human by completing the action below.</p><iframe src="about:blank" title="challenge"></iframe></div>`;
      if (C.mode === 'challenge-clears') setTimeout(() => {
        window.__challengeCleared = true;
        document.title = 'ChatGPT';
        render();
      }, C.challengeClearsAfterMs);
      return;
    }
    const id = convId();
    const convs = S.convs;
    if (id && !convs[id]) {
      root.innerHTML = `<main><div class="error">Unable to load conversation ${esc(id)}</div></main>`;
      return;
    }
    const turns = id && !window.__historyHidden ? convs[id].turns : [];
    // virtualize: like a long real conversation, only the last N turns are in the DOM (indexes stay absolute).
    const first = C.virtualize ? Math.max(0, turns.length - C.virtualize) : 0;
    const turnHtml = turns
      .map((t, i) => {
        if (i < first) return '';
        if (t.role === 'user') {
          const shortened = C.userDisplay === 'short' && t.text.length > 300;
          const body = shortened ? `<div class="whitespace-pre-wrap">${esc(t.text.slice(0, 300))}…</div><button type="button">Show more</button>` : `<div class="whitespace-pre-wrap">${esc(t.text)}</div>`;
          if (C.turnMarkup === 'article') return `<article data-testid="conversation-turn-${i}" data-turn="user"><h5 class="sr-only">You said:</h5><div data-message-author-role="user">${body}</div></article>`;
          if (C.turnMarkup === 'units') {
            const bubble = shortened ? `${esc(t.text.slice(0, 300))}…` : esc(t.text);
            return `<div data-turn-key="turn-${i}"><div data-content-search-unit-key="${id}:${i}:user"><div class="flex"><div data-user-message-bubble="true" style="white-space:pre-wrap">${bubble}</div></div>${shortened ? '<button type="button">Show more</button>' : ''}</div></div>`;
          }
          return std
            ? `<div data-testid="conversation-turn-${i}"><div data-message-author-role="user">${body}</div></div>`
            : `<article data-turn="user">${body}</article>`;
        }
        if (t.error) return `<div data-testid="conversation-turn-${i}"><div role="alert" class="text-token-text-error">${esc(t.error)}</div></div>`;
        const tool = t.tool ? `<div data-testid="tool-call-block">Searching the web for sources…</div><details><summary>Thought for 3s</summary><div class="markdown">Planning: I will search first.</div></details>` : '';
        const isLast = i === turns.length - 1;
        // imageMarkup 'unknown': the picture's address and alt text match none of the known generated-image markers.
        const imgTag = C.imageMarkup === 'unknown' ? `<img alt="" src="${t.image ? t.image.replace('/backend-api/estuary/content?id=', '/backend-api/files/download?f=') : ''}">` : `<img alt="Generated image" src="${t.image}" width="1024" height="576">`;
        const img = t.image ? (isLast && window.__generating ? '<div class="image-placeholder">Creating image…</div>' : imgTag) : '';
        const doneStreaming = !(isLast && window.__generating);
        const gallery =
          C.galleryRow
            ? ''
            : t.gallery && doneStreaming && C.galleryViewer === 'codex'
            ? codexTiles(t.gallery)
            : t.gallery && doneStreaming
            ? `<div class="image-gallery">${Array.from({ length: Math.min(t.gallery, C.galleryShown || t.gallery) }, (_, k) => {
                const tile = `<img class="gal-thumb" data-k="${k}" src="/backend-api/estuary/content?id=gal_${k + 1}&thumb=1" width="160" height="90" alt="Photo ${k + 1}">`;
                const tiles = Math.min(t.gallery, C.galleryShown || t.gallery);
                // galleryBadge: the count over the last tile, as in the owner's screenshot (an icon and “5”).
                return C.galleryBadge && k === tiles - 1 && t.gallery > tiles
                  ? `<span class="gal-tile" style="position:relative;display:inline-block">${tile}<span class="gal-count" style="position:absolute;right:6px;bottom:6px;pointer-events:none"><svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><rect x="1" y="3" width="8" height="8"/></svg>${t.gallery}</span></span>`
                  : tile;
              }).join('')}${C.galleryShown && t.gallery > C.galleryShown && !C.galleryBadge ? `<span class="more">${t.gallery}</span>` : ''}${(t.galleryLinks || []).map((u) => `<img class="gal-link" src="${esc(u)}" width="160" height="90" alt="Linked photo">`).join('')}</div>`
            : '';
        // galleryBroken: captioned cards whose pictures the page cannot load (a broken-picture icon with its alt text).
        const cards =
          t.galleryBroken && t.galleryBroken.length && doneStreaming
            ? `<div class="grid" style="display:grid;grid-template-columns:1fr 1fr;gap:16px">${t.galleryBroken.map((u, k) => `<div><div style="width:470px;height:280px;display:flex;align-items:center;justify-content:center;background:#eee;border-radius:12px"><img src="${esc(u)}" alt="Photo ${k + 1} of the person"></div><div>${k + 1}. Photo ${k + 1}</div></div>`).join('')}</div>`
            : '';
        const unverified = t.unverified && doneStreaming ? unverifiedPictures(i, t.unverified) : '';
        const trailing = C.citedAnswer === 'trailing-block' && doneStreaming ? `<div class="${std ? 'markdown prose' : 'prose'}"><p>${SOURCES_LINE}</p></div>` : '';
        const content = `${tool}${img}${unverified ? `<div class="${std ? 'markdown prose' : 'prose'}">${unverified}</div>` : ''}<div class="${std ? 'markdown prose' : 'prose'}">${cited(md(t.text || ''))}</div>${trailing}${gallery}${cards}`;
        const split = C.citedAnswer === 'split-assistant' && doneStreaming ? `<div data-message-author-role="assistant"><div class="markdown prose"><p>${SOURCES_LINE}</p></div></div>` : '';
        if (C.turnMarkup === 'article') return `<article data-testid="conversation-turn-${i}" data-turn="assistant"><h6 class="sr-only">ChatGPT said:</h6><div data-message-author-role="assistant">${content}</div></article>`;
        if (C.turnMarkup === 'units') {
          // writingBlock: the answer inside ChatGPT's writing block, under its “Writing” label (owner report).
          const answerHtml = C.writingBlock
            ? `<div data-writing-block="true"><div class="wb-header"><span>Writing</span><button aria-label="Copy">⧉</button><button aria-label="Expand">⤢</button></div>${md(t.text || '')}</div>`
            : C.galleryRow && t.gallery
            ? photoRowAnswer(t, doneStreaming)
            : cited(md(t.text || ''));
          return `<div data-turn-key="turn-${i}"><div data-content-search-unit-key="${id}:${i}:assistant">${tool}${img}<div data-markdown-text-style="assistant-message">${unverified}${answerHtml}</div>${gallery}${cards}<div class="turn-action-controls"><button aria-label="Copy">⧉</button></div></div></div>`;
        }
        return std
          ? `<div data-testid="conversation-turn-${i}"><div data-message-author-role="assistant">${content}</div>${split}</div>`
          : `<article data-turn="assistant">${content}</article>`;
      })
      .join('');
    const generating = Boolean(window.__generating);
    // Stuck page (set by a test with __fakeStick): 'composer' hides the composer, 'send' leaves a Stop button where
    // Send should be. A reload clears it unless it was made to persist.
    const stuck = window.__stuck || localStorage.getItem('fake:stuck');
    const composer =
      C.variant === 'broken'
        ? '<div class="nothing-here"></div>'
        : std
          ? `<div id="prompt-textarea" class="ProseMirror" contenteditable="true"></div>`
          : `<textarea placeholder="Message ChatGPT" rows="3"></textarea>`;
    const button = generating || stuck === 'send'
      ? std
        ? `<button data-testid="stop-button" aria-label="Stop streaming">■</button>`
        : `<button aria-label="Stop streaming">■</button>`
      : std
        ? `<button data-testid="send-button" id="composer-submit-button" aria-label="Send prompt">↑</button>`
        : `<button aria-label="Send prompt">↑</button>`;
    const cont = window.__canContinue && !generating ? `<button class="continue">Continue generating</button>` : '';
    const files = `<input type="file" multiple style="display:block">`;
    const chips = (window.__chips || []).map((n) => `<div data-testid="attachment-tile">${esc(n)}</div>`).join('');
    // The tool chosen for the message (?hints=search on the home page): a chip under the box, with its Remove button.
    const tool = window.__tool === 'search' ? `<div class="tool-chip"><span>Web search</span><button type="button" class="tool-remove" aria-label="Remove Web search">×</button></div>` : '';
    const keepDraft = document.querySelector('#prompt-textarea, textarea');
    const draft = keepDraft ? (keepDraft.tagName === 'TEXTAREA' ? keepDraft.value : keepDraft.innerHTML) : '';
    const dlg = window.__dlg;
    const dialog =
      dlg && dlg.count
        ? C.galleryViewer === 'codex'
          ? codexViewer(dlg)
          : C.galleryViewer === 'strip'
          ? `<div role="dialog" class="viewer">${Array.from({ length: dlg.count }, (_, i) => `<img src="/backend-api/estuary/content?id=gal_${i + 1}" width="800" height="450" alt="Large photo ${i + 1}"${i === dlg.shown ? '' : ' style="display:none"'}>`).join('')}<button aria-label="Next" ${dlg.k >= dlg.count - 1 ? 'disabled' : ''}>›</button><button aria-label="Close">×</button></div>`
          : C.galleryViewer === 'carousel'
            ? `<div role="dialog" class="viewer"><div style="width:800px;height:450px;overflow:hidden"><div style="display:flex;width:${dlg.count * 800}px;transform:translateX(-${dlg.shown * 800}px)">${Array.from({ length: dlg.count }, (_, i) => `<img src="/backend-api/estuary/content?id=gal_${i + 1}" width="800" height="450" style="flex:none" alt="Large photo ${i + 1}">`).join('')}</div></div><button aria-label="Next" ${dlg.k >= dlg.count - 1 ? 'disabled' : ''}>›</button><button aria-label="Close">×</button></div>`
            : C.galleryViewer === 'fade'
              ? `<div role="dialog" class="viewer"><div style="position:relative;width:800px;height:450px">${Array.from({ length: dlg.count }, (_, i) => `<img src="/backend-api/estuary/content?id=gal_${i + 1}" width="800" height="450" style="position:absolute;left:0;top:0;opacity:${i === dlg.shown ? 1 : 0}" alt="Large photo ${i + 1}">`).join('')}</div><button aria-label="Next" ${dlg.k >= dlg.count - 1 ? 'disabled' : ''}>›</button><button aria-label="Close">×</button></div>`
              : C.galleryViewer === 'lightbox' || C.galleryViewer === 'keys'
              ? `<div role="dialog" class="viewer"><img src="/backend-api/estuary/content?id=gal_${dlg.k + 1}" width="800" height="450" alt="Large photo ${dlg.k + 1}"><button aria-label="Close">×</button></div>`
              : C.galleryViewer === 'arrows'
              ? `<div role="dialog" class="viewer" style="position:fixed;inset:0;display:flex;align-items:center;justify-content:center;background:#000c"><button class="gal-prev" style="position:absolute;left:16px;top:50%"><svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><path d="M13 4 7 10l6 6"/></svg></button><img src="/backend-api/estuary/content?id=gal_${dlg.k + 1}" width="800" height="450" alt="Large photo ${dlg.k + 1}"><button class="gal-next" style="position:absolute;right:16px;top:50%"><svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><path d="m7 4 6 6-6 6"/></svg></button><button aria-label="Close" style="position:absolute;right:16px;top:16px">×</button></div>`
              : C.galleryViewer === 'overlay'
              ? `<div class="viewer-overlay" style="position:fixed;inset:0;background:rgba(0,0,0,.92);z-index:50"><div style="position:absolute;top:12px;left:12px;right:12px;display:flex;justify-content:space-between"><button>Image ▾</button><span><button>74%</button> <button aria-label="Download"><svg width="16" height="16" aria-hidden="true"><path d="M8 2v9"/></svg></button> <button aria-label="Close">×</button></span></div>${dlg.k > 0 ? `<button class="ov-prev" style="position:absolute;left:12px;top:50%;width:36px;height:36px;border-radius:50%"><svg width="16" height="16" aria-hidden="true"><path d="M10 3 5 8l5 5"/></svg></button>` : ''}${dlg.loading ? '' : `<img src="/backend-api/estuary/content?id=gal_${dlg.k + 1}" alt="" style="position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:800px;height:450px">`}<button class="ov-next" style="position:absolute;right:12px;top:50%;width:36px;height:36px;border-radius:50%"><svg width="16" height="16" aria-hidden="true"><path d="m6 3 5 5-5 5"/></svg></button><div style="position:absolute;bottom:16px;left:0;right:0;text-align:center;color:#fff"><span>${dlg.k + 1} of ${dlg.count}</span> <a href="https://news.example/story-${dlg.k + 1}" target="_blank" rel="noreferrer">news.example · Story ${dlg.k + 1}</a></div></div>`
              : C.galleryViewer === 'filmstrip'
              ? `<div role="dialog" class="viewer"><img src="/backend-api/estuary/content?id=gal_${dlg.k + 1}" width="800" height="450" alt="Large photo ${dlg.k + 1}"><div class="film">${Array.from({ length: dlg.count }, (_, i) => `<img class="film-thumb" data-k="${i}" src="/backend-api/estuary/content?id=gal_${i + 1}&thumb=1" width="80" height="45" alt="">`).join('')}</div><button aria-label="Close">×</button></div>`
              : `<div role="dialog" class="viewer"><img src="/backend-api/estuary/content?id=gal_${dlg.k + 1}" width="800" height="450" alt="Large photo ${dlg.k + 1}"><button aria-label="Next" ${dlg.k >= dlg.count - 1 ? 'disabled' : ''}>›</button><button aria-label="Close">×</button></div>`
        : '';
    // staleStreaming: a page-wide “streaming” marker that stays after the picture is finished (owner report).
    const stale = C.staleStreaming ? '<div data-testid="image-gen-streaming-status" hidden></div>' : '';
    // workLayout: the conversation shown in a “Work”/canvas layout — the whole page sits in a canvas-classed container
    // (suspected for the owner's “Chat composer not found” after the long article).
    const hiddenDialog = C.galleryViewer === 'overlay' ? '<div role="dialog" aria-label="Search chats" style="display:none"><img src="/backend-api/estuary/content?id=gal_1" alt=""></div>' : '';
    // Signed out, ChatGPT still shows its composer (anyone may chat) with sign-in buttons in the header (owner's QA report).
    const header = C.mode === 'login-composer' ? `<header><button data-testid="login-button">Log in</button><button data-testid="signup-button">Sign up for free</button></header>` : '';
    const ld = window.__loadDialog;
    // galleryUnverified: “Load image from news.example?” with the picture's address (owner's screenshots, 2026-12-06).
    const loadDialog = ld ? `<div role="dialog" aria-modal="true" class="load-dialog" style="position:fixed;left:120px;top:200px;width:480px;padding:20px;background:#222;color:#fff;z-index:60;border-radius:16px"><h2>Load image from news.example?</h2><p>Loading contacts this website. It may receive your IP address and information included in the image URL.</p><div class="ld-url" style="background:#111;padding:8px;word-break:break-all">${esc(ld.url)}</div><button type="button" class="ld-cancel">Cancel</button> <button type="button" class="ld-load">Load image</button></div>` : '';
    const page = `${header}${hiddenDialog}<main><div class="thread">${turnHtml}</div>${cont}<form class="composer"${stuck === 'composer' ? ' style="display:none"' : ''}>${chips}${files}${composer}${tool}${button}</form>${stale}</main>${dialog}${loadDialog}`;
    root.innerHTML = C.workLayout ? `<div class="work-canvas-layout bg-token-canvas">${page}</div>` : page;
    if (C.galleryViewer === 'codex') sizeCodexPicture();
    const ed = document.querySelector('#prompt-textarea, textarea');
    if (ed && draft && !generating) {
      if (ed.tagName === 'TEXTAREA') ed.value = draft;
      else ed.innerHTML = draft;
    }
    wire();
  }

  function composerText() {
    const ed = document.querySelector('#prompt-textarea, textarea');
    if (!ed) return '';
    return ed.tagName === 'TEXTAREA' ? ed.value : ed.innerText;
  }

  /*
   * 'codex': ChatGPT's image-search gallery as the owner's 23 page structure copies show it (2026-11-15 … 12-04):
   * - each tile is a button “Open image N” around its picture, with Share and a hidden “Add to Favorites” over it, and
   *   the last tile carries the count (an icon, “4”, and “4 images” for screen readers); galleryLayer: a second,
   *   see-through picture in each tile (the 2026-11-30 copies);
   * - a click first lays a copy of the picture over the page at the tile (aria-hidden), which grows over a few drawn
   *   frames; only then does the viewer open. A page that is not drawn keeps that copy at the tile and never opens
   *   the viewer (the December copies);
   * - the viewer: a full-window role="dialog" with “File actions for …”, “Download image”, “Share image” and
   *   “Close viewer” at the top, “Next image” (and “Previous image”) at the edges halfway down, the picture in a stage
   *   that gives it its size only once the page draws (2×2 before; loading="lazy"), and “1 of 4” (role="status") with
   *   the source's link at the bottom (the 2026-11-30 copies: the picture stayed 2×2 and unloaded).
   */
  /**
   * galleryUnverified (owner's screenshots, 2026-12-06): pictures from other websites shown as “Unverified image” with
   * a “Load image” button; the button asks “Load image from …?” with the picture's address, and “Load image” there
   * shows the picture. galleryLoadedFirst: the first one already shows (as the 12-05 copy's goss.ie picture).
   */
  const unverifiedUrl = (turn, k) => `https://news.example/uploads/2025/04/photo-${turn}-${k + 1}.jpg?w=500`;
  function unverifiedPictures(turn, count) {
    const loaded = window.__unverifiedLoaded || {};
    const one = (k) =>
      loaded[`${turn}:${k}`] || (C.galleryLoadedFirst && k === 0)
        ? `<button type="button" class="cursor-zoom-in" aria-label="Photo ${k + 1} of the person"><img class="my-3 block h-auto rounded-md" src="${unverifiedUrl(turn, k)}" alt="Photo ${k + 1} of the person" width="239" height="160"></button>`
        : `<span class="my-3 block h-auto rounded-md" style="display:inline-block;width:129px;height:112px;background:#333"><span class="flex flex-col items-center gap-2"><span class="sr-only" style="position:absolute;width:1px;height:1px;overflow:hidden">Unverified image from another site</span><svg width="28" height="28" aria-hidden="true"><rect x="2" y="2" width="24" height="24"/></svg><span>Unverified image</span><button type="button" class="ph-load" data-turn="${turn}" data-k="${k}">Load image</button></span></span>`;
    return `<p class="unverified-row">${Array.from({ length: count }, (_, k) => one(k)).join(' ')}</p>`;
  }

  /**
   * galleryRow (owner's screenshot, 2026-12-07): ChatGPT answers the photo search with its photos in one row, all the
   * same height and of different widths, each opening the viewer, then a single caption line and the source's chip. The
   * scripts did not read that caption (the page showed it: 152 characters in the last answer element) and waited “for
   * the answer to start” 600 s, four times. The real markup of the caption is not known: here the sentence sits in a
   * cited-text highlight that the answer readers leave out (as they leave out citation pills), which gives the same
   * page: the answer shown, no text read.
   */
  function photoRowAnswer(t, done) {
    const widths = [323, 131, 240, 180, 300, 150];
    const tile = (k) => `<button type="button" class="relative cursor-interaction codex-open" aria-label="Open image ${k + 1}" data-k="${k}" style="display:block;flex:none;width:${widths[k % widths.length]}px;height:197px;padding:0;border:0;background:none"><img src="/backend-api/estuary/content?id=gal_${k + 1}&thumb=1" alt="" style="width:100%;height:100%;object-fit:cover;border-radius:8px"></button>`;
    const row = done ? `<div class="photo-row" style="display:flex;gap:8px;margin:12px 0">${Array.from({ length: t.gallery }, (_, k) => tile(k)).join('')}</div>` : '';
    const chip = done ? ` <span data-testid="webpage-citation-pill"><a href="https://glamourpath.example/hazel" target="_blank" rel="noreferrer">glamourpath.example</a></span>` : '';
    // galleryRowCaption false: the photos only (the caption is not shown at all).
    return C.galleryRowCaption === false ? row : `${row}<p><span class="citation-highlight">${esc(t.text || '')}</span>${chip}</p>`;
  }

  function codexTiles(count) {
    const shown = Math.min(count, C.galleryShown || count);
    const tile = (k) => `<div class="group/generated-image-preview relative min-h-0 min-w-0" style="position:relative;width:252px;height:201px;flex:none"><button type="button" class="relative h-full w-full cursor-interaction codex-open" aria-label="Open image ${k + 1}" data-k="${k}" style="display:block;position:relative;width:100%;height:100%;padding:0;border:0;background:none"><div class="absolute inset-0" style="position:absolute;inset:0"></div><img class="relative h-full w-full object-cover" src="/backend-api/estuary/content?id=gal_${k + 1}&thumb=1" alt="" style="position:relative;width:100%;height:100%;object-fit:cover">${C.galleryLayer ? `<img class="pointer-events-none absolute inset-0 h-full" src="/backend-api/estuary/content?id=gal_${k + 1}&thumb=1&layer=1" alt="" style="position:absolute;inset:0;width:100%;height:100%;pointer-events:none;opacity:0">` : ''}</button><div class="pointer-events-none absolute inset-0 z-10" style="position:absolute;inset:0;pointer-events:none;z-index:10"><div style="position:absolute;right:12px;top:12px;display:flex"><span><button type="button" aria-label="Share image" style="pointer-events:auto">⇪</button></span><div style="opacity:0"><button type="button" aria-label="Add to Favorites" style="pointer-events:none">☆</button></div></div></div>${k === shown - 1 && count > shown ? `<div class="pointer-events-none absolute end-3 bottom-3" style="position:absolute;right:12px;bottom:12px;pointer-events:none"><svg width="16" height="16" aria-hidden="true"><rect x="2" y="2" width="12" height="12"/></svg><span class="tabular-nums" aria-hidden="true">${count}</span><span class="sr-only" style="position:absolute;width:1px;height:1px;overflow:hidden">${count} images</span></div>` : ''}</div>`;
    return `<div class="my-3 gap-1 no-scrollbar flex codex-gallery" style="display:flex;gap:4px;margin:12px 0">${Array.from({ length: shown }, (_, k) => tile(k)).join('')}</div>`;
  }

  function codexViewer(dlg) {
    const k = dlg.k;
    return `<div role="dialog" class="codex-dialog z-50 outline-none fixed" style="position:fixed;inset:0;z-index:50;background:#111;color:#fff;display:flex;flex-direction:column"><header style="height:52px;display:flex;align-items:center;justify-content:space-between;padding:0 8px;flex:none"><button type="button" aria-label="File actions for Photo ${k + 1}"><span>Image</span></button><span style="display:flex;gap:6px"><button type="button" aria-label="Download image">⤓</button><button type="button" aria-label="Share image"><span>Share</span></button><button type="button" aria-label="Close viewer">×</button></span></header>${k > 0 ? '<button type="button" aria-label="Previous image" style="position:absolute;left:12px;top:50%;width:42px;height:40px;z-index:2">‹</button>' : ''}${k < dlg.count - 1 ? '<button type="button" aria-label="Next image" style="position:absolute;right:12px;top:50%;width:42px;height:40px;z-index:2">›</button>' : ''}<div class="codex-stage" style="flex:1;position:relative;min-height:0"><img class="Image ZoomableImage" loading="lazy" alt="" src="/backend-api/estuary/content?id=gal_${k + 1}" style="position:absolute;left:50%;top:50%;width:2px;height:2px;transform:translate(-50%,-50%)"></div><div style="height:54px;display:flex;align-items:center;justify-content:center;gap:12px;flex:none"><span role="status"><span>${k + 1} of ${dlg.count}</span></span><a href="https://news.example/story-${k + 1}" target="_blank" rel="noreferrer">news.example · Story ${k + 1}</a></div></div>`;
  }

  /** As ChatGPT's zoomable stage: the picture gets its size from a ResizeObserver, which runs only while the page draws. */
  function sizeCodexPicture() {
    const stage = document.querySelector('.codex-stage');
    if (!stage) return;
    const ro = new ResizeObserver(() => {
      const img = stage.querySelector('img');
      if (img) {
        img.style.width = '800px';
        img.style.height = '450px';
      }
      ro.disconnect();
    });
    ro.observe(stage);
  }

  /** 'codex': a tile's click lays the copy of its picture over the page; the viewer opens after a few drawn frames. */
  function openCodexViewer(button) {
    const k = Number(button.getAttribute('data-k'));
    const r = button.getBoundingClientRect();
    document.querySelectorAll('.codex-clone').forEach((c) => c.remove());
    const clone = document.createElement('div');
    clone.className = 'codex-clone';
    clone.setAttribute('aria-hidden', 'true');
    clone.style.cssText = `position:absolute;left:0;top:${scrollY}px;width:100%;height:${innerHeight}px;z-index:20;pointer-events:none`;
    const img = document.createElement('img');
    img.src = button.querySelector('img').getAttribute('src');
    img.style.cssText = `position:absolute;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px`;
    clone.appendChild(img);
    document.body.appendChild(clone);
    window.__galleryOpened = (window.__galleryOpened || 0) + 1;
    // galleryStuckOpen: the first click(s) leave the copy standing at the tile even on a drawn page (Escape removes it).
    if (window.__stuckLeft === undefined) window.__stuckLeft = C.galleryStuckOpen || 0;
    if (window.__stuckLeft > 0) {
      window.__stuckLeft--;
      return;
    }
    let started = null;
    let frames = 0;
    const grow = (now) => {
      if (!clone.isConnected) return; // Escape, or another tile's click
      if (started === null) started = now;
      frames++;
      const p = Math.min(1, (now - started) / 250);
      img.style.transform = `scale(${1 + p})`;
      if (p < 1 || frames < 3) return requestAnimationFrame(grow);
      clone.remove();
      window.__dlg = { k, shown: k, count: C.galleryShown ? C.galleryCount : document.querySelectorAll('.codex-open').length };
      render();
    };
    requestAnimationFrame(grow);
  }

  // Gallery viewer: a thumbnail opens it, Next steps through the pictures, Close / Escape closes it.
  document.addEventListener('click', (e) => {
    const t = e.target;
    if (!(t instanceof Element)) return;
    const ph = t.closest('.ph-load');
    if (ph) {
      window.__loadDialog = { turn: ph.getAttribute('data-turn'), k: Number(ph.getAttribute('data-k')), url: unverifiedUrl(ph.getAttribute('data-turn'), Number(ph.getAttribute('data-k'))) };
      window.__loadAsked = (window.__loadAsked || 0) + 1;
      render();
      return;
    }
    if (t.closest('.load-dialog .ld-load') && window.__loadDialog) {
      const d = window.__loadDialog;
      window.__unverifiedLoaded = { ...(window.__unverifiedLoaded || {}), [`${d.turn}:${d.k}`]: true };
      window.__loadDialog = null;
      render();
      return;
    }
    if (t.closest('.load-dialog .ld-cancel')) {
      window.__loadDialog = null;
      render();
      return;
    }
    const codexOpen = t.closest('.codex-open');
    if (codexOpen) {
      openCodexViewer(codexOpen);
      return;
    }
    if (t.closest('.codex-dialog [aria-label="Next image"], .codex-dialog [aria-label="Previous image"]') && window.__dlg) {
      const k = Math.max(0, Math.min(window.__dlg.count - 1, window.__dlg.k + (t.closest('[aria-label="Next image"]') ? 1 : -1)));
      window.__dlg = { ...window.__dlg, k, shown: k };
      render();
      return;
    }
    if (t.closest('.codex-dialog [aria-label="Close viewer"]')) {
      window.__dlg = null;
      render();
      return;
    }
    const thumb = t.closest('.gal-thumb');
    if (thumb) {
      const imgs = document.querySelectorAll('.gal-thumb');
      const k = Number(thumb.getAttribute('data-k'));
      window.__dlg = { k, shown: k, count: C.galleryShown ? C.galleryCount : imgs.length };
      window.__galleryOpened = (window.__galleryOpened || 0) + 1;
      render();
      return;
    }
    // 'overlay': the next picture loads for a moment (nothing shown meanwhile), then shows; at the end it comes round.
    if (t.closest('.viewer-overlay .ov-next, .viewer-overlay .ov-prev') && window.__dlg) {
      const step = t.closest('.ov-next') ? 1 : -1;
      window.__dlg = { ...window.__dlg, k: (window.__dlg.k + step + window.__dlg.count) % window.__dlg.count, loading: true };
      window.__dlg.shown = window.__dlg.k;
      render();
      setTimeout(() => {
        if (!window.__dlg) return;
        window.__dlg = { ...window.__dlg, loading: false };
        render();
      }, 900);
      return;
    }
    if (t.closest('.viewer-overlay button[aria-label="Close"]')) {
      window.__dlg = null;
      render();
      return;
    }
    // 'arrows': icon-only Previous/Next; 'filmstrip': a small picture in the viewer shows that one.
    if (t.closest('[role="dialog"] .gal-next, [role="dialog"] .gal-prev') && window.__dlg) {
      const step = t.closest('.gal-next') ? 1 : -1;
      window.__dlg = { ...window.__dlg, k: (window.__dlg.k + step + window.__dlg.count) % window.__dlg.count };
      window.__dlg.shown = window.__dlg.k;
      render();
      return;
    }
    if (t.closest('[role="dialog"] .film-thumb') && window.__dlg) {
      const k = Number(t.closest('.film-thumb').getAttribute('data-k'));
      window.__dlg = { ...window.__dlg, k, shown: k };
      render();
      return;
    }
    if (t.closest('[role="dialog"] button[aria-label="Next"]') && window.__dlg) {
      window.__dlg = { ...window.__dlg, k: Math.min(window.__dlg.count - 1, window.__dlg.k + 1) };
      // 'strip' and 'carousel': the picture shown changes a moment after the click (a slide), the old one stays
      // visible meanwhile.
      if (C.galleryViewer === 'strip' || C.galleryViewer === 'carousel' || C.galleryViewer === 'fade') {
        setTimeout(() => {
          if (!window.__dlg) return;
          window.__dlg = { ...window.__dlg, shown: window.__dlg.k };
          render();
        }, 700);
      } else window.__dlg = { ...window.__dlg, shown: window.__dlg.k };
      render();
      return;
    }
    if (t.closest('[role="dialog"] button[aria-label="Close"]')) {
      window.__dlg = null;
      render();
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') document.querySelectorAll('.codex-clone').forEach((c) => c.remove());
    if (e.key === 'Escape' && window.__dlg) {
      window.__dlg = null;
      render();
    }
    // 'keys' (and 'arrows'): the arrow keys step through the viewer, coming back round at the end.
    if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && window.__dlg && (C.galleryViewer === 'keys' || C.galleryViewer === 'arrows')) {
      const step = e.key === 'ArrowRight' ? 1 : -1;
      window.__dlg = { ...window.__dlg, k: (window.__dlg.k + step + window.__dlg.count) % window.__dlg.count };
      window.__dlg.shown = window.__dlg.k;
      render();
    }
  });

  function wire() {
    const send = document.querySelector('[data-testid="send-button"], button[aria-label="Send prompt"]');
    if (send) send.addEventListener('click', onSend);
    const cont = document.querySelector('button.continue');
    if (cont) cont.addEventListener('click', onContinue);
    const removeTool = document.querySelector('button.tool-remove');
    if (removeTool) removeTool.addEventListener('click', () => {
      window.__tool = null;
      render();
    });
    const input = document.querySelector('input[type=file]');
    if (input) input.addEventListener('change', () => {
      window.__chips = Array.from(input.files).map((f) => f.name);
      localStorage.setItem('fake:lastFiles', JSON.stringify(Array.from(input.files).map((f) => ({ name: f.name, size: f.size, type: f.type }))));
      render();
    });
    const ed = document.querySelector('#prompt-textarea');
    if (ed && C.markdownLinks) {
      ed.addEventListener('input', () => {
        const html = ed.innerHTML;
        const next = html.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2">$1</a>');
        if (next === html) return;
        ed.innerHTML = next;
        // Keep typing at the end, like the editor's caret after an input rule.
        const range = document.createRange();
        range.selectNodeContents(ed);
        range.collapse(false);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
      });
    }
    if (ed && C.linkParenSpace) {
      // Like the real composer (owner report): a space appears between “](” and an address typed after it.
      ed.addEventListener('input', () => {
        const walker = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT);
        let node;
        let changed = false;
        while ((node = walker.nextNode())) {
          if (/\]\(https?:/.test(node.textContent)) {
            node.textContent = node.textContent.replace(/\]\((https?:)/g, ']( $1');
            changed = true;
          }
        }
        if (!changed) return;
        const range = document.createRange();
        range.selectNodeContents(ed);
        range.collapse(false);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
      });
    }
    if (ed) ed.addEventListener('paste', (e) => {
      const text = e.clipboardData && e.clipboardData.getData('text/plain');
      if (text && text.length > 4000) {
        e.preventDefault();
        window.__chips = (window.__chips || []).concat(['Pasted text']);
        render();
      }
    });
  }

  function save(id, turns) {
    const convs = S.convs;
    convs[id] = { turns };
    S.convs = convs;
  }

  function onSend(e) {
    e.preventDefault();
    const text = composerText().replace(/ /g, ' ');
    if (!text.trim() && !(window.__chips || []).length) return;
    // sendIgnored: this many Send clicks (over the whole test, also after a reload) do nothing — the prompt stays in
    // the composer, as when ChatGPT's page does not take a click (owner report 2026-12-12: “Clicked Send but no new
    // message appeared”).
    const ignored = Number(localStorage.getItem('fake:ignoredClicks') || '0');
    if (C.sendIgnored && ignored < C.sendIgnored) {
      localStorage.setItem('fake:ignoredClicks', String(ignored + 1));
      return;
    }
    // sendSilent / sendLost: Send empties the composer, but the page shows nothing new until it is reloaded. Silent:
    // ChatGPT got the prompt (it is answered, and shown after a reload). Lost: it never reached ChatGPT.
    if ((C.sendSilent || C.sendLost) && !sessionStorage.getItem('fake:silentDone')) {
      sessionStorage.setItem('fake:silentDone', '1');
      const ed0 = document.querySelector('#prompt-textarea, textarea');
      if (ed0) {
        if (ed0.tagName === 'TEXTAREA') ed0.value = '';
        else ed0.innerHTML = '';
      }
      if (C.sendLost) return;
      S.sends = S.sends + 1;
      localStorage.setItem('fake:lastPrompt', text);
      let sid = convId();
      if (!sid) {
        sid = crypto.randomUUID();
        history.pushState({}, '', `/c/${sid}`);
      }
      const silent = (S.convs[sid] && S.convs[sid].turns) || [];
      const answer = answerFor(text, S.sends - 1);
      silent.push({ role: 'user', text }, { role: 'assistant', text: answer, target: answer, pos: answer.length });
      save(sid, silent);
      return;
    }
    S.sends = S.sends + 1;
    localStorage.setItem('fake:lastPrompt', text);
    // Like ChatGPT, the chosen tool stays for the next message of this chat.
    localStorage.setItem('fake:sentWithTool', window.__tool || 'none');
    let id = convId();
    if (!id) {
      id = crypto.randomUUID();
      history.pushState({}, '', `/c/${id}`);
    }
    const turns = (S.convs[id] && S.convs[id].turns) || [];
    turns.push({ role: 'user', text });
    window.__chips = [];
    const ed = document.querySelector('#prompt-textarea, textarea');
    if (ed) {
      if (ed.tagName === 'TEXTAREA') ed.value = '';
      else ed.innerHTML = '';
    }
    if (C.mode === 'usage-limit') {
      turns.push({ role: 'assistant', error: "You've reached our limit of messages per hour. Please try again after 11:55 PM." });
      save(id, turns);
      render();
      return;
    }
    const index = turns.filter((t) => t.role === 'user').length - 1;
    let full = answerFor(text, S.sends - 1 + index * 0);
    // "IMAGE:" answers simulate image generation: a placeholder while generating, then the image.
    let image = null;
    if (full.startsWith('IMAGE:')) {
      image = `/backend-api/estuary/content?id=file_${S.sends}&sig=test`;
      full = full.slice(6).trim();
    }
    const galleryAnswer = (C.galleryCount || C.galleryBroken || C.galleryUnverified) && /image gallery/i.test(text);
    if (galleryAnswer) full = C.galleryRow ? 'Two distinct archival photographs published as showing the person; original photographic credits remain unverified.' : 'Here are recent photos.';
    turns.push({ role: 'assistant', text: '', tool: C.mode === 'tool-preamble', target: full, pos: 0, image, gallery: galleryAnswer ? C.galleryCount || 0 : 0, galleryLinks: galleryAnswer ? C.galleryLinks || [] : [], galleryBroken: galleryAnswer ? C.galleryBroken || [] : [], unverified: galleryAnswer ? C.galleryUnverified || 0 : 0 });
    save(id, turns);
    window.__generating = true;
    render();
    const delay = C.mode === 'late' ? 6000 : C.answerDelayMs;
    setTimeout(() => stream(id), delay);
  }

  function stream(id) {
    const convs = S.convs;
    const turns = convs[id].turns;
    const t = turns[turns.length - 1];
    const stopAt = C.mode === 'multipart' && !t.continued ? Math.floor(t.target.length / 2) : t.target.length;
    if (t.pos < stopAt) {
      t.pos = Math.min(stopAt, t.pos + C.chunkSize);
      t.text = t.target.slice(0, t.pos);
      save(id, turns);
      window.__generating = true;
      render();
      setTimeout(() => stream(id), C.chunkMs);
      return;
    }
    window.__generating = false;
    window.__canContinue = t.pos < t.target.length;
    render();
  }

  function onContinue() {
    const id = convId();
    const convs = S.convs;
    const turns = convs[id].turns;
    turns[turns.length - 1].continued = true;
    save(id, turns);
    window.__canContinue = false;
    window.__generating = true;
    render();
    setTimeout(() => stream(id), 200);
  }

  // Like the real app: on its home page ChatGPT reads ?hints=search (the only parameter), selects the Web search tool
  // for the new chat and drops the parameter from the address.
  if (location.pathname === '/') {
    const params = new URLSearchParams(location.search);
    localStorage.setItem('fake:openedWith', location.search);
    if (params.get('hints') === 'search' && [...params.keys()].length === 1) {
      window.__tool = 'search';
      history.replaceState({}, '', '/');
    }
  }

  // Like the real app: the composer is ready before a loaded conversation's turns are rendered.
  if (C.historyDelayMs && convId()) {
    window.__historyHidden = true;
    setTimeout(() => {
      window.__historyHidden = false;
      render();
    }, C.historyDelayMs);
  }

  // After a reload mid-generation the "server" keeps generating (like the real app).
  const id = convId();
  if (id && S.convs[id]) {
    const turns = S.convs[id].turns;
    const last = turns[turns.length - 1];
    if (last && last.role === 'assistant' && last.target && last.pos < last.target.length && !(C.mode === 'multipart' && !last.continued && last.pos >= Math.floor(last.target.length / 2))) {
      window.__generating = true;
      setTimeout(() => stream(id), 300);
    }
  }
  window.addEventListener('popstate', render);
  render();
})();
