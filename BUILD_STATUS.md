# BUILD_STATUS — Blog Automation Studio 3.0

Evidence-based progress log. A milestone is only marked done when the listed commands actually passed in this repository. Live ChatGPT/WordPress flows are **not** claimed as verified unless stated.

## Owner decisions (override the original spec)

| Date | Decision | Effect |
| --- | --- | --- |
| 2026-10-14 | Use the **latest Node.js** | Built and tested on Node **26.11.1**; `engines.node >= 26`, setup refuses older Node. |
| 2026-10-14 | **No admin login / users / roles** (private, single-computer tool) | No User model, login, first-run admin or roles. Replaced by: bind to `127.0.0.1`, loopback Host check (anti DNS-rebinding), same-origin + double-submit CSRF on every mutation. `bcryptjs`/`jose` not used. Extension still pairs with a bearer key. |

## Milestones

| Milestone | Status |
| --- | --- |
| M1 Local foundation | ✅ done |
| M2 Queue and worker | ✅ done |
| M3 Websites and sessions | ✅ done |
| M4 ChatGPT extension vertical slice | ✅ done (fixture-verified; live ChatGPT not verified here) |
| M5 Single Article + content pipeline | ✅ done (scripted-ChatGPT verified; tasks stop at Needs Review until M6) |
| M6 WordPress drafts | ✅ done (real WordPress 6.5/6.7 verified; real Rank Math not available here) |
| M7 Links and general writer | ✅ done (local fake-web + real WordPress index verified; live third-party sites not checked here) |
| M8 Images and templates | ✅ done (fake ChatGPT/Commons + real WordPress 6.5/6.7 verified; live ChatGPT images and live Commons not verified here) |
| M9 Retire 2.0 + editorial tools | ✅ done (scripted-ChatGPT + full-stack agent-protocol smoke; live ChatGPT not verified here) |
| M10 Bulk campaigns and workflow | ✅ done (fake + real WordPress 6.5/6.7 scheduling verified; Search Console requests are manual, not automated) |
| M11 Plagiarism evidence and hardening | ✅ done (plagiarism checker on a local fake web; hardening, diagnostics, a11y 0 violations; live checks in RELEASE_CHECKLIST §4 need the owner's PC) |
| M12 Duplicate detector, quality report, router rules | ✅ done |
| M13 Research evidence ledger, internal-link decisions | ✅ done (local fake web; live sources not checked here) |
| M14 Image Studio and WordPress manager hardening | ✅ done (fake + real WordPress 6.5/6.7 verified; the owner's Chrome and live sites not verified here) |
| M15 Search Performance and Content Refresh | ✅ done (fixture exports + fake and real WordPress 6.5/6.7 verified; live Search Console data and live sites not verified here) |
| M16 Analytics, Website Control, recovery, benchmark report | ✅ done (seeded data + real WordPress 6.5/6.7 e2e; the live 2-hour benchmark is NOT RUN) |
| Throughput benchmark (≥6 verified drafts/hour) | ☐ not run — requires owner-authenticated ChatGPT + WordPress |

---

## M1 — Local foundation ✅

**Working**
- Next.js 15.5 App Router + React 19.2 + Tailwind 4.3 + TypeScript 5.9 (strict) on Node 26.11.1.
- Prisma 6.19 + SQLite at `data/app.db` (absolute path resolved at runtime; WAL; busy timeout). Initial migration `20261014000000_init` with core models (BrowserProfile, Website, Category, ArticleTask, ArticleStage, ArticleStageRevision, ChatGPTResponse, PromptTemplate/Version, QueueJob, WorkerStatus, Log, Setting, SEOReport, AuditLog, Workflow, WorkflowKeyword, SlotReservation, MediaAsset, DataMigration).
- `npm run setup`: idempotent (Node check, data dirs, `.env` only if missing, backup-then-migrate only when migrations are pending, seed missing settings + 14 default prompts, data-migration framework, browser detection, next steps).
- Prompt seeding rule implemented and tested: create once; upgrade only an untouched previous default; owner-customized prompts kept.
- Login-free request security: loopback-only Host, same-origin Origin/Referer, double-submit CSRF cookie + header; consistent JSON errors with field errors.
- Dashboard shell: responsive sidebar in the required order (Single Article separate from Bulk Campaigns), dark/light theme, health banner (worker/extension/sites), Overview with real counts, Settings (full Zod schema with groups and warnings), Logs (filters/pagination), Diagnostics (worker, lock, leases, queue, browsers, backups, errors, secret-stripped bundle download, backup button), Help/Setup.
- Unbuilt modules show an honest "Not built yet — planned for Mx" page and a `soon` badge (no fake data).
- Worker: single-owner lock (`wx` create, PID/host/heartbeat/TTL, PID liveness, stale/corrupt takeover, lost-ownership detection), DB heartbeat every 10 s, graceful SIGINT/SIGTERM shutdown that marks STOPPED and releases the lock.
- Backup/restore scripts (`VACUUM INTO`; restore moves the current DB aside).

**Commands run (all passed)**
```
npm install
npm run setup            # twice: second run created nothing, kept data, no backup needed
npx tsc --noEmit         # 0 errors
npx vitest run           # 4 files, 17 tests passed
npm run build            # compiled, 30 routes
npm run dev:all          # smoke: pages 200, worker online, diagnostics bundle 200
```
Smoke checks: Host `evil.example` → 403; PUT `/api/settings` without CSRF → 403; with CSRF → 200; invalid `taskConcurrency: 9` → 400 with field error; second `npm run worker` → refused ("Another worker already owns this data directory…"); Ctrl+C → "Worker stopped (SIGINT)", lock file removed.

**Limitations / user action**
- No Chrome in the build container, so `setup` warned "No Google Chrome or Microsoft Edge found" here; on Windows it detects Chrome/Edge in Program Files/LocalAppData.

---

## M2 — Queue and worker ✅

**Working**
- Database-backed queue (`src/lib/queue.ts`): idempotent enqueue (unique key), atomic compare-and-set claims, priority + `runAt`, leases with heartbeats, release (optionally without counting an attempt), bounded retry/fail, per-task cancellation, wake-up of sleeping article jobs.
- Stage engine (`src/worker/pipeline/engine.ts`): typed `PipelineStage`/`PipelineDefinition`; creates missing stage rows; skips completed/skipped stages; persists input snapshot, prompt, output, HTML/JSON, attempts, timings; outcomes completed / skipped / waiting (ChatGPT, no lease held) / paused (durable gates); configuration snapshot frozen at task start.
- Error mapping: Transient → bounded exponential backoff (stage-level attempts, `retryAttempts`); Fatal → FAILED without retry; LoginRequired / HumanCheck → LOGIN_REQUIRED/PAUSED with `pausedFor` + exact next action; UsageLimit → PAUSED until the window; UncertainSideEffect → NEEDS_REVIEW + critical Recovery incident; NeedsReview → NEEDS_REVIEW with reasons.
- `askChatGPT`: renders the owner's saved template (site override → saved → shipped default), refuses unresolved required placeholders (nothing sent), appends the explicit language line to text prompts, persists the exact prompt as a `ChatGPTResponse`, enqueues one ChatGPT job per stable operation ID, reuses a valid completed answer instead of resending, opens a new chat with a source-faithful context primer after a lost conversation (recorded as a conversation switch).
- ChatGPT job bridge (`src/lib/chatgpt/jobs.ts`) used by the extension API (M4): claim with conversation affinity + fair site rotation + shared account budget, progress heartbeats with sticky "sent" evidence, complete (normalized answer, fingerprint, wakes the article), fail codes LOGIN / HUMAN_CHECK / CONVERSATION_LOST / USAGE_LIMIT / CANCELLED / ERROR.
- Account-level rate control (`src/lib/chatgpt/rate.ts`): one shared backoff (4→30→60→120→240→300 s, Retry-After honoured), halves concurrency on 429, slow recovery, growth above the start value only after 30 healthy minutes with backlog.
- Dispatcher: article slots (3 in High-Throughput mode, adaptive 1–5; 1 in conservative mode), continuations always run, new tasks only when a slot is free, fair per-website ordering, paused sites and per-site quotas honoured.
- Recovery: startup audit (article/workflow jobs requeued from checkpoint; control jobs marked interrupted; expired ChatGPT leases requeued **with reconcile evidence** when the prompt may have been sent), 15 s lease sweeper, orphaned-task self-heal (never silently drop a job), Recovery incidents (deduplicated).
- Lifecycle actions: serialized `ensureArticleRun` (no duplicate runs on double submit), cancel (cooperative; outputs kept), retry (from first unfinished stage), resume.
- UI: Article Queue (live 3 s polling, status groups with counts, search/website/writer filters persisted per session, worker/tab ownership, next-run/backoff, bulk retry/cancel with confirmation), Article History (date filters, Rank Math shown only when verified, CSV export), Article detail (Overview, Titles, Research, Editor preview, SEO, Images, Stages, Prompt/Response history, Logs, Conversation), Recovery Center (open incidents with evidence and last screenshot, resume/retry/verify/dismiss, expired leases, slow tasks, backups). Article HTML is sanitized before display.
- Production metrics table with dedupe keys (stage timings recorded once per attempt) — feeds the M16 analytics.

**Commands run (all passed)**
```
bash scripts/dev-create-migration.sh queue_metrics_recovery   # + task_pause_media_response
npm run db:migrate        # 1 pending → backup created → applied
npx tsc --noEmit          # 0 errors
npx vitest run            # 7 files, 39 tests passed
npm run build             # compiled
npm run dev:all           # smoke (throwaway DB): worker claimed the task and, with no writer registered yet, set NEEDS_REVIEW "Writer module … not available"; /queue /history /recovery /articles/:id → 200
```
Tests prove: one claimer wins among 8 concurrent; no duplicate run on 6 concurrent submits (bug found and fixed: now serialized via a write-locking transaction); waiting on ChatGPT releases the lease without consuming attempts; re-running before the answer arrives never sends a second prompt; worker crash after "prompt sent" → reconcile info on reclaim, recovered answer saved once; lost conversation → new chat with primer; login/usage-limit pause instead of fail; unresolved placeholders block sending; retired-writer tasks go to review; dispatcher starts only 2 tasks with 2 slots and spreads them across sites (bug found and fixed: in-flight count now includes just-claimed tasks).

**Limitations**
- No writer pipeline is registered yet (M5/M7), so tasks created now go to Needs Review with an honest message.

---

## M3 — Websites and WordPress sessions ✅

**Working**
- Website CRUD with Zod validation and field errors: normalized public/admin URLs (`…/wp-admin/`), English/German, target country (presets + validated custom), IANA timezone, internal-link line (defaults "Also read:" / "Das könnte Ihnen gefallen:"), editor override, default category (must be a synced category of that site), Search Console property, per-site quota/priority/pause/active, per-site content/SEO/workflow overrides. Duplicate URLs refused. Removing a site is only allowed without articles (deactivate otherwise); profile folders are never deleted implicitly.
- One persistent Playwright profile per site in `data/profiles/<validated-slug>` (installed Chrome by default; Edge/Chromium via `.env`). Profile use is serialized per site; headless contexts are pooled and closed after 3 idle minutes; a visible window closes the pooled context first.
- Worker control actions (only the worker opens browsers), each followed live in the UI: **Log in** (visible window on the real login page; the owner signs in; "Remember Me" is pre-ticked so the session survives restarts; then editor detection + category sync), **Test session**, **Refresh session**, **Sync categories** (authenticated REST via admin-ajax `rest-nonce`, `/wp-json/` or `?rest_route=`, falling back to the categories admin table), **Detect editor** (Gutenberg vs Classic), **Open browser**, **Reset session** (confirmation), **Delete profile** (typed confirmation, audited).
- Bounded navigation (commit → DOM ready with timeout), host overlay handling that hides only known overlay elements (never `<html>`/`<body>`), viewport screenshots on errors, English and German admin detection.
- Publishing permission per site (`canPublish` off by default): enabling requires typing `ALLOW PUBLISHING`, separate opt-in for updating live posts, all changes audited.
- Session becoming ACTIVE automatically resumes tasks paused with `wordpress-login` for that site.

**Commands run (all passed)**
```
npx tsc --noEmit
npx vitest run                                              # 39 unit tests
npx vitest run --config vitest.integration.config.ts         # 4 integration tests (headless)
xvfb-run -a npx vitest run --config vitest.integration.config.ts   # same 4 tests with real headed windows
npm run build
npm run dev:all   # smoke: invalid site → 400 with field errors; unreachable site test → clear ERROR result; enabling publishing without the phrase → 400; deleting a profile without typed confirmation → 400; website detail page 200
```
Integration tests run against `tests/fixtures/fake-wordpress.ts` (a fake WordPress, not a real one): LOGIN_REQUIRED detection; manual login in the window (simulated owner typing in the test only — no password reaches app logs); session survives closing/reopening the browser; categories with real IDs via REST; REST disabled → admin-table fallback; Gutenberg and Classic detection; German admin; overlay hidden without hiding the document; expired login detected; reset/delete only on request.

**Found and fixed during M3**
- WordPress login cookies are session-only unless "Remember Me" is ticked, so a login would not survive a browser restart → the login window now pre-ticks it.
- Server pages passed functions to client components (500 on the site page) → result formatting moved client-side.

**Not verified here**
- No real WordPress site was reachable from the build container, so the live login/sync flow has only been exercised against the fixture. The selectors live in `src/wordpress/selectors.ts` and can be overridden in Settings → Advanced.

---

## M4 — ChatGPT Manifest V3 extension vertical slice ✅ (fixture-verified)

**Working**
- `extension/` (load unpacked): `manifest.json` (v3.0.0; permissions only storage, tabs, notifications, alarms; hosts only chatgpt.com + localhost/127.0.0.1), `background.js`, `content.js`, `adapter.js` (all ChatGPT selectors/heuristics in one file), `popup.html`/`popup.js`, icons.
- Pairing: Settings / Automation Chrome → create a `bas_…` key (shown once, only SHA-256 hash stored; rotate invalidates old key) → paste into the popup. The extension sends it as a Bearer credential only to the configured localhost origin.
- Agent endpoint `POST /api/extension/agent` (+ `/upload`, `/media/:id`): loopback Host only, chrome-extension Origin only, key check, 4 MB limit (12 MB images, magic-byte validated, re-encoded with sharp), Zod-validated actions hello / claim / progress / complete / fail (LOGIN | HUMAN_CHECK | CONVERSATION_LOST | USAGE_LIMIT | CANCELLED | ERROR) / release / report429, per-install rate limit, version-drift detection (no work handed out, no reload loops).
- Content-script algorithm: validates the conversation (ignores placeholder IDs), detects ready composer / login / challenge / usage limit / lost conversation / offline, recovers an already-submitted prompt (normalized SHA-256; evidence-based so regenerations are never "recovered" from an older identical prompt), types prompts as text paragraph by paragraph and verifies the full composer contents (no "Pasted text" files), attaches files only when asked, sends once, captures the real `/c/<id>` URL, waits for true completion (stop button gone + 3 stable reads + composer ready), clicks "Continue generating" (max 3), excludes tool/planning blocks, converts the final answer to Markdown (headings, tables, lists, emphasis, links) and never accepts an error/limit notice as an answer.
- Background: polls every 30 s idle / 1–3 s while busy, opens at most one tab per tick (1–5 tabs, only tabs it created), reuses a tab already showing the needed conversation, persistent outbox for results, checkpoints in `chrome.storage.session`, resume after content-script reload or service-worker restart, release on tab close, desktop notifications for login/human checks (never automated), badge states, pause-new-claims switch, reloads an idle tab whose page never loaded (bounded).
- Shared account budget server-side: backoff schedule + Retry-After + halved concurrency on 429/usage limits; time in backoff/human checks does not count toward generation timeouts.
- Automation Chrome page: five checked steps (Chrome installed, dedicated profile running — detected from the profile lock, extension loaded, paired, ChatGPT signed in), worker-run launcher with a dedicated `data/chatgpt-chrome` profile (only background-throttling flags; no security flags, no WebDriver/CDP), copyable extension path, live status, graceful "pause new claims" drain, and a **Send test prompt** button (one stored prompt → one saved answer).

**Commands run (all passed)**
```
npx tsc --noEmit
npx vitest run                                          # 9 files, 47 tests
npx vitest run --config vitest.integration.config.ts     # 18 tests (14 extension + 4 WordPress)
npm run build
npm run start:all + real extension in Chromium + fake ChatGPT → test prompt COMPLETED through the real Next.js route
```
Extension integration tests load the **actual unpacked extension** into Chromium against `tests/fixtures/fake-chatgpt` (a FAKE ChatGPT page routed onto https://chatgpt.com/ by Playwright — not live ChatGPT): handshake/claim/progress/complete, alternate DOM, late answer, multipart + Continue generating, tool/planning preamble, 20 000-character multi-line prompt, two simultaneous tabs, page reload mid-generation (recovered, sent once), stale conversation → CONVERSATION_LOST, login → paused (never automated), human check (waits, then pauses), usage limit → backoff + refused claims, tab closed while owning a job (released, reconciled, sent once), file attachment, missing DOM markers → error with debug snapshot.

**Found and fixed during M4**
- Concurrent progress reports could overwrite the sticky "prompt sent" evidence → per-job ordered handling in the extension + write-locked merge on the server.
- A usage-limit notice in the answer area was accepted as the answer → error/limit notices are now rejected explicitly.
- React-style re-renders detached the answer anchor → the anchor is re-resolved by turn index on every check.

**Not verified here (needs the owner)**
- Live ChatGPT: no signed-in ChatGPT session exists in the build container. The live "one stored prompt → one real response" check is the **Send test prompt** button on the Automation Chrome page; selectors may need tuning in `extension/adapter.js` if ChatGPT's DOM differs.

---

## M5 — Single Article, both writers, content pipeline ✅ (scripted-ChatGPT verified)

**Working**
- **Single Article** page (its own sidebar item): website, writer (only Celebrity Article Writer / Tigram Article Writer), keyword, secondary keywords as de-duplicated chips, category (required for Celebrity, optional for Tigram), country/language from the site with override, word-count target, FAQ count, title mode (auto / manual approval), article approval, per-task options. Draft autosaved to `localStorage` (opt-in "remember last choices"), Reset with confirmation, **Preview prompts** (renders the real templates with the real variables, unresolved placeholders shown), health alerts (worker, extension, site session). Submissions carry an idempotency key, so double-clicks create one task.
- Task creation snapshots every input (keyword, site, language, country, category, options, prompt versions) so later edits to settings/prompts do not change a running task. The retired Celebrity Writer 2.0 key is refused with a clear message.
- **Celebrity Article Writer** (Celebrity Writer 1.0 pipeline, 22 stages): precheck → duplicate precheck → titles (auto pick or manual approval gate) → research (identity/uncertainty analysis, evidence kept) → long article → final article → FAQs (exact count) → Quick Bio table (≥10 rows, confirmed full name) → assembly in the fixed order Intro → Quick Bio → body → FAQs → Conclusion → internal-link line → SEO check → quality gate → article approval → finalize.
- **Tigram Article Writer** (15 stages): one ARTICLE prompt returning SEO TITLE / META DESCRIPTION / URL SLUG + Markdown body, then CATEGORY chosen by ChatGPT **only from the synced category list** (skipped when the owner picked one or the site has a single category; unknown answers fall back to the site default or stop for review). No celebrity prompts and no Quick Bio.
- English (US) and German (DE) output: language line appended to every text prompt, German headings recognised, German slug transliteration (ä→ae, ß→ss).
- Model Markdown is cleaned (duplicate H1/title, preambles, repeated blocks) and converted to HTML; tables kept.
- **SEO checks**: transparent weighted checks (keyword in title/intro/H2/slug/meta, lengths, density, headings, FAQs, links, images) with score and per-check evidence; re-runnable.
- **Quality gate**: hard stops (missing body/sections, unresolved placeholders, wrong language, too short, model refusals, duplicate blocks…) block before WordPress; warnings end in Needs Review; owner override is audited.
- **Article detail**: approve title, research evidence, editor (visual / HTML / compare with the generated version, optimistic version check, discard edits), metadata (SEO title, meta, slug, focus keyword), SEO tab with re-run, regeneration with a preview of exactly which stages will be reset (dependency-aware via manifest `dependsOn`); previous outputs kept as revisions and old responses superseded, never deleted.
- **Prompt Manager**: list/edit per writer and stage, variable reference, validation (unknown/required variables), version history and restore, preview with sample data; seeding never overwrites customized prompts.

**Commands run (all passed)**
```
npx tsc --noEmit                                         # 0 errors
npx vitest run                                           # 12 files, 73 tests passed
npx vitest run --config vitest.integration.config.ts      # 18 integration tests
npm run build                                            # compiled
npm run dev:all   # smoke: Single Article page in a real browser — chips de-duplicate, values survive refresh, preview shows the example title, Generate opens the task; invalid input → 400 with field errors; retired writer → 400; worker ran PRECHECK/DUPLICATE_PRECHECK and queued the TITLES prompt for the extension
```
`tests/unit/single-article-e2e.test.ts` drives the real worker engine with **scripted ChatGPT answers** (`tests/helpers/fake-answers.ts` — canned text, not real model output): exact inputs preserved from form to prompt to detail; English celebrity article assembled in the required order; German site (German prompts, headings, slug) surviving a worker crash midway without duplicate prompts; manual title approval pause/resume; regeneration resets only dependents and keeps revisions; Tigram general topic runs only ARTICLE/CATEGORY; Tigram skips CATEGORY when the owner chose one; same-site duplicate keyword pauses until allowed.

**Found and fixed during M5**
- Cheerio fragment mode dropped the `<body>` wrapper, so assembly/SEO/quality saw an empty article → switched to document mode in all three.
- Test fixtures produced repeated sentences that the duplicate-block check (correctly) flagged → fixtures now use unique sentences.

**Limitations**
- The WordPress draft, Rank Math, external/internal links, images and humanizer stages are present in the pipelines but **skipped with an explicit reason** ("arrives in M6/M7/M8/M9"). Because no verified WordPress draft exists yet, finished tasks end in **Needs Review**, never Completed.
- Live ChatGPT output has not been run through these parsers in this container; the parsers are tolerant (bold labels, quotes, German labels) but may need tuning against real answers.

---

## M6 — WordPress drafts, publish guard, Rank Math ✅ (real WordPress verified; Rank Math fixture-only)

**Working**
- **Drafts through the logged-in admin session** (`src/wordpress/client.ts`): cookies of the site's persistent profile + the REST nonce WordPress gives logged-in users — no passwords, no Application Passwords. Works with pretty permalinks (`/wp-json/`) and plain permalinks (`?rest_route=`). A missing/expired login pauses the task (`LOGIN_REQUIRED`, resumes automatically after “Log in”).
- **Create/reopen without duplicates** (`src/wordpress/drafts.ts`): a stored post ID is always reopened; a create attempt is recorded *before* sending and the post ID is saved the moment WordPress returns it; a lost acknowledgement is reconciled on retry (same title/slug/time → adopted); ambiguous evidence pauses for review with the candidate posts (Recovery Center → article → “Use #N” / “Create a new draft”). Trashed/deleted drafts, live/scheduled posts and edits made in WordPress are never overwritten silently (owner chooses “Overwrite WordPress draft”).
- **Verified saves**: every save is read back — status `draft`, title, content (same words/headings/links), exactly one category (Uncategorized/Allgemein removed), slug (WordPress `-2` suffix reported as a possible duplicate), tags (looked up, created when allowed). Featured image upload with alt text, reused on later saves.
- **Editor-correct content**: Gutenberg gets core blocks (paragraph, heading, list/list-item, table incl. Quick Bio, custom HTML fallback) — validated as *valid blocks* in the real WordPress 6.5.5 and 6.7 editors; Classic sites get plain HTML. The editor check detects the real editor, re-saves in the right format and falls back to plain HTML if any block is invalid.
- **Publish guard** (`src/wordpress/publish-guard.ts`): one classifier used at the service boundary (every app request) and the network boundary (every request of every WordPress browser context): REST `publish/future/private/pending` in body/query/method-override/batch, Classic Publish/Schedule button, pending/private saves, Quick Edit, bulk edit, XML-RPC and deletions → HTTP 403 before reaching WordPress, logged + audited. Permits only via `withPublishPermit` (fresh `canPublish` + typed acknowledgement, one post, short-lived) for the M10 scheduler; the owner's own “Open browser” window may publish by hand only on sites that allow publishing. A static test fails if any other module sends WordPress requests or asks for a publishing status.
- **Rank Math** (`src/wordpress/rank-math.ts`, `editor.ts`): focus keyword / SEO title / description written via Rank Math's own REST endpoint, then read back from the editor (store or form fields; a score shown beside the keyword is not mistaken for keyword text); the score is only ever *read* from the panel (stable over 3 reads) — never computed. Below target (default 75): up to 3 rounds — local metadata fixes first (title starts with keyword, meta from an intro sentence with the keyword, slug), then the editable `SEO_CORRECTION` prompt, whose rewrite is rejected if it adds >15 % / removes >30 % words, loses a heading/link/image, changes language, exceeds the density cap or fails the quality gate. Owner edits are never rewritten. Unfixable items become specific review reasons. Per-site mode: Required / Use when installed / Off.
- **VERIFIED_COMPLETE**: final read-back; an article counts as COMPLETED (and in the ARTICLE_VERIFIED metric) only with a verified draft and no open review reasons.
- **UI**: article **WordPress** tab (post link, status, slug, editor, verification times, guard notice, Rank Math fields/score/recommendations, correction rounds with before/after text, Save again / Overwrite / Create new / Use #N with confirmations); Websites page shows REST reachability, Rank Math detection and blocked publish attempts; Recovery Center links uncertain creates to the choice UI; Settings: Rank Math mode, content corrections, create missing tags.

**Commands run (all passed)**
```
bash scripts/dev-create-migration.sh wordpress_drafts      # wpContentHash, wpSlug, wpVerifiedAt, rankMathReport
npx tsc --noEmit                                            # 0 errors
npx vitest run                                              # 13 files, 86 tests
npx vitest run --config vitest.integration.config.ts         # 4 files, 26 tests (14 extension, 4 sessions, 7 drafts, 1 toolchain)
WP_E2E_ADMIN_URL=… npm run test:e2e:wordpress                # 7/7 on WordPress 6.7-alpha-58716, 7/7 on WordPress 6.5.5
npm run build                                               # compiled
npm run dev:all   # full-stack smoke, throwaway data dir: real Next.js + real worker (tsx) + real WordPress 6.7; site added via API,
                  # owner login simulated in the profile, Test session (REST reachable, Rank Math not detected), Sync categories via REST,
                  # Single Article task answered by a scripted client through the real /api/extension/agent → draft #6 created and verified,
                  # honest NEEDS_REVIEW “Rank Math is not active”; WordPress tab rendered in Chromium with no console errors
```
**Real WordPress used here:** disposable WordPress 6.7-alpha-58716 and 6.5.5 from the npm package `@wp-playground/wordpress-builds@0.9.19`, served by PHP 8.3's built-in server with the SQLite Database Integration plugin (wordpress.org itself is not reachable from this container). Real Gutenberg and Classic editors (Classic switched on via a test-only mu-plugin). The e2e suite proves: one draft with category/tags/slug/valid blocks; reopen without duplicates; lost acknowledgement adopted; WordPress edits not overwritten until the owner chooses; publish blocked via REST (publish/future/delete), the Gutenberg Publish button, in-page fetch for every publishing state, Quick Edit and the Classic Publish button; featured image upload; Classic detection and plain-HTML re-save.

WordPress step latency measured in the smoke (local WordPress, no Rank Math): draft 0.6 s, editor check 2.8 s, final verification 0.3 s.

**Found and fixed during M6**
- Keyword density multiplied by the keyword's word count, so natural multi-word keywords (e.g. “Tom Kaulitz Heidi Klum”) were flagged as stuffing and the spec's advisory 15–18 mentions would always fail → density is now mentions per 100 words (Rank Math's convention).
- The worker (tsx) wraps named functions in `__name()`, which does not exist inside browser pages → “Sync categories” failed on a real site (pre-existing M3 bug; Vitest compiles differently so tests missed it). Every WordPress context now defines a no-op `__name`; `tests/integration/worker-toolchain.test.ts` runs the check under tsx with a negative control.
- Category sync on plain-permalink sites hit an HTML redirect from `/wp-json/` → now uses the verified REST client (admin-table fallback kept).
- Later session checks erased the REST/Rank Math capability result shown on the website page → merged.
- `BAS_DATA_DIR` moved profiles/media but not the database → it now moves the database too unless `DATABASE_URL` is customized; tests also load a setup file that isolates every test process from `data/app.db`.
- Switching a draft between block and Classic format was not detected as a change → format now counts.
- `?rest_route=` URLs with a stray `?` were not parsed as routes by the guard → fixed (WordPress had answered 404, so nothing was bypassed).
- Expected duplicate-key inserts (metrics/incidents) printed Prisma errors → look-up first.
- Relative times caused React hydration warnings; a missing favicon caused 404 console errors → fixed.

**Not verified here (needs the owner)**
- **Real Rank Math**: the plugin cannot be downloaded in this container. Rank Math behaviour is tested only against the fake WordPress fixture, whose panel uses its own documented rules (not Rank Math's algorithm). The endpoint (`rankmath/v1/updateMeta`), score and recommendation selectors are best-effort and overridable in Settings → Advanced (`rankMathScore`, `rankMathRecommendations`, `rankMathTabTrigger`). If the score cannot be read, the article says “not verified” — it is never estimated.
- German WordPress admin: covered by the fixture only (no German language pack offline). The code relies on IDs and returned post status, not button texts.
- Live sites behind security plugins/hosting overlays beyond the Hostinger-style fixture.
- **Throughput checkpoint after M6** (5 live article-to-draft flows, then the 2-hour benchmark): not run — it requires the owner's signed-in ChatGPT and real WordPress sites. No throughput claim is made.

---

## M7 — Verified external and internal links ✅

**Working**
- **External links** (`EXTERNAL_LINKS`): the editable shared prompt asks ChatGPT for `LINK: phrase | URL` rows; every candidate is then checked locally before anything is inserted:
  - policy: no social media, shops, URL shorteners, net-worth aggregators, gossip sites, downloads, credentials in URLs; Wikipedia only in the article's language; official/.gov/.edu and reference sites ranked above news, IMDb and Wikipedia;
  - **SSRF-safe fetch** (`src/lib/links/net.ts`): http/https only, default ports, every hop resolved and refused if private/loopback/link-local/CGNAT/multicast/reserved (IPv4 + IPv6 incl. mapped), connection pinned to the checked address, redirects to another site refused *before* contacting it, max 5 redirects, 10 s / 1.5 MB caps, no cookies; HTTPS tried first;
  - content: HTML only, not a soft 404, not a disambiguation page (EN/DE), title/heading identifies the phrase;
  - placement: exact phrase in body text only (never headings, never inside links, never the focus keyword), at most two links per paragraph (a later mention is used when a paragraph is full), each phrase/URL once, at most *maxExternalLinks* (default 5), Wikipedia at most half of the added links.
  - Every accepted/rejected candidate is logged with its actual reason. No passing link → the article is kept, with an informational note.
- **Internal links** (`INTERNAL_LINKS`):
  - per-website **link index** (`LinkTarget`): published posts only, read from the site's public REST API (no browser), falling back to the logged-in session; incremental by modification date, full pass daily marks unpublished/deleted posts REMOVED; app-created posts carry their primary keyword; broken targets are marked and skipped; changed URLs are followed and updated;
  - selection: topic relevance over recency (keyword/topic words in title/slug/keyword, excerpt, same category; EN/DE stopwords, umlauts), then the previous app article, then the latest real post; never the article itself, never drafts; the chosen URL is verified before the draft is saved;
  - one “Also read:” / “Das könnte Ihnen gefallen:” line at the very end, plus up to *maxContextualInternalLinks* contextual links where a related post's own phrase already appears in the body (placed at assembly, after any humanizer edits);
  - first article on a site: no line, an informational note (not a review reason).
- **UI**: article **Links** tab (added/rejected external links with reasons, the internal line with why, contextual links, candidate preview, “Use this” / “Remove line” / “Automatic” — the owner's choice is kept on later runs, so no duplicate line appears, and the same WordPress draft is updated); Websites page shows the link index (published/broken/removed, last refresh) and a **Refresh link index** action; Settings: index refresh interval, link-check timeout.

**Commands run (all passed)**
```
bash scripts/dev-create-migration.sh link_index
npx tsc --noEmit                                         # 0 errors
npx vitest run                                           # 14 files, 94 tests
npx vitest run --config vitest.integration.config.ts      # 5 files, 31 tests (incl. 5 link tests over real HTTP)
WP_E2E_ADMIN_URL=… npm run test:e2e:wordpress             # 7/7 on WordPress 6.7-alpha, 7/7 on 6.5.5 (now also checks the link index)
npm run build                                            # compiled
npm run dev:all   # smoke (throwaway data dir, real WordPress 6.7): link index read via the public REST API, “Also read: Hello world!” verified and
                  # placed in draft #6; Links tab rendered in Chromium without console errors
```
Link verification tests run over real HTTP against a local **fake web** (named hosts such as en.wikipedia.org resolved to 127.0.0.1 by a test-only lookup — fixtures, not the real sites): matching page accepted (HTTPS preferred, HTTP noted), disambiguation / wrong subject / soft 404 / PDF rejected, off-site redirect refused before contact, redirect to an untrusted loopback host and a private 10.x address refused, non-default ports refused, size and time caps, no cookies sent. Stage tests: focus-keyword anchor, missing phrase, social media, redirect tracker rejected; Wikipedia ≤ half; most related published post chosen over a newer unrelated one; drafts never linked; German site's first article without a line, then a newly published post found and its changed URL followed; self-link avoided; unpublished post removed from the index.

**Found and fixed during M7**
- Cheerio's `before()` does not work on text nodes, which garbled inserted links → text nodes are replaced with escaped text + link.
- Link stage notes (“no external link passed”, “first article, no internal line”) are informational, not review reasons — otherwise every first article and every link-less article would wait for review.

**Not verified here**
- Live third-party sites (Wikipedia, IMDb, official pages): this container reaches the internet only through a proxy that the link checker does not use, so live link verification runs on the owner's machine. ChatGPT's real link suggestions have not been run through the checker here.

## M8 — Images and branded templates ✅

**Working**
- **IMAGES stage** (both writers, optional per site/article; failures never block the text):
  - **General (Tigram)**: an editable IMAGE_PLAN prompt in the article conversation (featured + two body images with alt text), then one IMAGE_GENERATION ask per slot in new chats (asked together, then awaited). The extension (v3.1.0) captures the generated image from the page (same-origin, or from ChatGPT's two image CDNs through the background worker) and uploads it to `/api/extension/upload` (12 MB cap, magic bytes checked).
  - **Celebrity**: owner uploads first, then a bounded **Wikimedia Commons** gallery (no API key): logos/signatures/maps/posters, small and oddly shaped files, and files not naming the person are skipped; downloads use the SSRF-safe fetcher (12 MB cap, private hosts blocked); images are normalised through sharp buffers (metadata stripped); exact duplicates are removed by SHA-256 and near-duplicate crops by perceptual hash (dHash). An optional ChatGPT photo check marks watermarks and collages and suggests alt text (it never identifies anyone). A re-run reuses photos already downloaded for the article; photos the owner marked “Don't use” never come back.
  - **Owner uploads** (Images tab) fill the slots before anything searched or generated, in upload order (featured, body 1, body 2); for general articles nothing is generated for an uploaded slot.
  - **Rendering**: one production renderer (`src/images/render.ts`, sharp) composes the site template on a true 1920×1080 canvas: photo slots with smart crop (attention) or a focus point, fixed photos, logo with optional plate, text with `{{title}}`/`{{site}}`/`{{keyword}}` (auto-fit down to 60 %, then an ellipsis), rectangles/circles with borders, sanitized SVG, rotation, opacity and clipping. Output is 1200×675 or 1920×1080 WebP within the byte budget (quality steps, then smaller size). File names come from the slug (`slug.webp`, `slug-1.webp`, `slug-2.webp`). Never the same photo twice across slots; a two-photo design with one photo falls back to the single-photo preset.
  - **Placement**: body image 1 before the second article H2 (after the Quick Bio in celebrity articles, never before the FAQs or conclusion), body image 2 one paragraph before the FAQ section. Featured image and body images are uploaded to the WordPress Media Library **once** with alt text (IDs persisted, re-used on re-saves, re-uploaded only if deleted in WordPress); body images become core image blocks (`wp-image-N`), the featured image is set as featured media.
  - Missing images: a note and a text-only draft, or NEEDS_REVIEW when the site requires images.
- **Image Template Designer** (`/image-templates`, per website): true 1920×1080 canvas with separate featured/body templates (body defaults to a clean photo crop), drag/resize (8 handles, Shift keeps the ratio)/rotate (Shift: 15° steps), layer list (order, hide, lock), undo/redo (Ctrl+Z / Ctrl+Shift+Z, typing coalesced into one step), snapping to canvas and layer edges/centres (Alt bypasses), arrow-key nudge (Shift: 10 px), duplicate/delete, zoom/fit/100 %, presets (single photo · corner logo, split photo · centre divider and logo, body photo · corner logo), accent and background colour, logo upload (PNG/JPEG/WebP/GIF; SVG sanitized and rasterized), fixed-photo library, JSON export and import (own format or Polotno-like: pages scaled proportionally, transforms kept, image URLs never fetched, SVG sanitized, nothing executed). The **live preview is rendered by the production renderer** (debounced); **Check final size** encodes with the site's real output size and byte budget. Saves are validated server-side (schema, unique layer IDs, SVG sanitized, asset references must belong to the site) and audited. Unsaved changes are flagged and guarded.
- **Article Images tab**: rendered slots (size, bytes, WordPress media ID, alt text), notes, owner uploads (multipart, CSRF-checked, max 8 × 12 MB), collected photos with source URL (provenance only), “Don't use”, **Regenerate images** (re-assembles and updates the same WordPress draft), link to the template.
- No image-rights/licensing checks or approval gate (owner decision).

**Commands run (all passed)**
```
npx tsc --noEmit                                          # 0 errors
npx vitest run                                            # 15 files, 108 tests (new: renderer pixels, sanitizer, Polotno import, editor math/history, placement)
npx vitest run --config vitest.integration.config.ts       # 6 files, 38 tests (new: 6 image tests incl. designer API, uploads, re-runs; extension image capture)
WP_E2E_ADMIN_URL=… npm run test:e2e:wordpress              # 7/7 on WordPress 6.7-alpha-58716, 7/7 on WordPress 6.5.5 (each from a fresh disposable database)
npm run build                                             # compiled
npm run start     # UI smoke, throwaway data dir, real Chromium: designer — logo upload, drag 80→150, undo/redo/nudge, live preview,
                  # final size 1200×675 WebP 20 KB of 342 KB, save + reload, body template, Polotno import; Images tab — 2 uploads,
                  # “Don't use”, Regenerate disabled while queued; no console errors
```
Image integration tests use the real engine with scripted ChatGPT answers, a **fake Wikimedia Commons** (local HTTP server; `commons.wikimedia.org`/`upload.wikimedia.org` resolved to 127.0.0.1 by a test-only lookup) and the fake WordPress: three generated images rendered, placed and uploaded once (no duplicate media on re-save); Commons gallery with logo/small/duplicate/near-duplicate crop skipped and distinct photos per slot; text-only fallback and NEEDS_REVIEW when images are required; validated template save (unknown asset refused, SVG scripts removed), SVG logo rasterized, CSRF enforced on uploads, preview and final render; pipeline uses the saved template's fixed photo and logo; owner upload used first after regeneration, Commons photos reused (nothing downloaded twice), removed photo never used again; general article with three uploads generates nothing.

**Found and fixed during M8**
- A regenerated celebrity article lost its whole Commons gallery: the photos downloaded on the first run were treated as “exact duplicates” of themselves → photos already stored for the article are reused; only repeats within one run are duplicates.
- Body image 1 in celebrity articles was placed one section too late (before the third H2) → now before the second article H2 as the spec says (the Quick Bio is the first).
- Designer canvas stuck at 10 % zoom after switching to a body template (the size observer stayed on the unmounted canvas) → callback ref re-attaches.
- The test fixture photos shared one composition, so the perceptual hash rightly called them near-duplicates → structurally distinct fixtures.
- The extension permission test predated image capture → it now lists the two ChatGPT image CDN hosts explicitly (still no wildcard hosts).
- The very first 6.5.5 e2e attempt after restarting the disposable servers failed in its setup step (error not captured); the rerun from a fresh database passed 7/7, and so did 6.7.

**Not verified here**
- Live ChatGPT image generation and capture: verified only against the fake ChatGPT page; the generated-image selector may need adjusting on the live site (it lives in `extension/adapter.js`). Reload the extension (3.1.0) in Automation Chrome.
- Live Wikimedia Commons (this container reaches the internet only through a proxy that the fetcher does not use).
- Optional **face detection** is not implemented (no local model); framing uses sharp's attention-based smart crop and optional focus points. Optional **quality enhancement** has a setting but no local tool; when enabled the stage notes that originals were used.

## M9 — Retire Celebrity Writer 2.0, editorial humanizer, editorial tools ✅

**Working**
- **Celebrity Writer 2.0 retirement** (versioned, idempotent data migration `2026-10-14-retire-celebrity-writer-2`, run by `npm run setup`):
  - writes a backup of every value it will change to `data/backups/migrations/` first; `npm run db:rollback-retirement -- <file>` restores them;
  - 2.0 tasks become read-only legacy records (outputs, post IDs, conversations, prompts and logs all kept);
  - unfinished 2.0 tasks go to NEEDS_REVIEW with “Retired writer — choose a supported writer to create a new task”; their waiting jobs are cancelled, not deleted;
  - stored writer preferences pointing at 2.0 (global settings, website overrides, writer lists) move to the Celebrity Article Writer;
  - custom 2.0 prompts are kept as a read-only archive in Prompt Manager, and saving or restoring them is refused;
  - exactly two writers are offered or accepted: UI, API (a stale tab gets HTTP 400), engine (an injected 2.0 job goes to review and sends no prompt) and actions;
  - a 2.0 record created after the migration is still treated as read-only (derived from the writer key, not only the flag).
- **HUMANIZE stage** (both writers, after images, before assembly; on by default):
  - Body paragraphs get labels [P1]… and are batched (~1,200 words). Links, bold and italic become lossless marks; paragraphs with other markup, fewer than 12 words, or the internal-link line are never sent.
  - The local editor's flags and article-wide observations go with each batch: empty phrases (each occurrence counted), banned openers, inflated words, dashes, repeated openers, uniform sentence length.
  - **Fact locks** keep the original paragraph with the specific reason when a rewrite changes any of:
    - numbers (digits and number words) or month names;
    - quotations, link anchors or links, bold/italic text, or the required names;
    - the keyword count per paragraph, or the language.
    The same applies when a rewrite adds a name or entity (English), weakens hedging (“reportedly”, “soll”…), adds certainty, returns more than one paragraph or HTML, or goes beyond ±20 % length (configurable). It is also kept when fewer than 45 % of the content words survive.
  - German tolerance is documented in `src/lib/humanizer/validate.ts`: inflected names are accepted (Klums, Kaulitz’), and number words are compared by stem.
  - Regeneration always starts from the saved unedited body, never from the humanized output. Each batch is its own prompt, so a retried batch never re-sends or overwrites an accepted one. On the last retry a still-failing batch keeps its original paragraphs instead of failing the article.
  - Settings: on/off (also per website), all or flagged-only paragraphs, batch size, length tolerance.
  - Diagnostics: counts edited / kept / unchanged / not sent, before → after. They are editorial measures, not an AI-detection score.
- **Humanizer page** (`/humanizer`):
  - Input: a saved article (its edited version if any) or pasted text/HTML.
  - Options: all or flagged-only paragraphs, and an optional prompt edit for this run only (validated; must keep `{{paragraphs}}`).
  - Runs are queued on the worker's humanizer queue. Prompts go through the same extension bridge as article prompts, owned by the run instead of a task, and the worker is woken when an answer arrives.
  - Output: original and rewritten paragraphs side by side, with status, flags and rejection reasons; diagnostics; copy HTML/text; export .html/.txt; cancel; history.
  - **Apply to article** saves an owner edit, with the previous version kept in history. It never touches the WordPress draft, and it is refused if the article changed after the run started.
- **Editorial Tools hub** (`/editorial`): available and upcoming tools, recent humanizer runs and editorial history. The article view gets a **Humanizer** tab (stage results side by side plus this article's runs).

**Commands run**
```
bash scripts/dev-create-migration.sh humanizer_runs        # ChatGPTResponse.taskId optional + runId; HumanizerRun (existing rows copied, nothing dropped)
npx tsc --noEmit                                           # 0 errors
npx vitest run                                             # 19 files, 148 tests (new: humanizer marks/fact locks/planning 25, stage + page runs 7, retirement 6, site overrides 2)
npx vitest run --config vitest.integration.config.ts <file>  # 6 files, 38 tests, all passed (run file by file — see below)
WP_E2E_ADMIN_URL=… npm run test:e2e:wordpress               # 7/7 on WordPress 6.7-alpha-58716, 7/7 on WordPress 6.5.5 (fresh disposable databases)
npm run build                                              # compiled
npm run setup (fresh data dir)                             # both data migrations applied, nothing to change, no backup written
npm run setup (M8 smoke data dir)                          # humanizer_runs schema migration applied with automatic pre-migrate backup; data migrations applied
npm run start:all # full-stack smoke, throwaway data dir: real Next.js + real worker; a scripted client speaking the real
                  # extension agent protocol (hello/claim/progress/complete) answered the HUMANIZE prompt; the run finished
                  # with P1 edited, P2 kept (“Numbers changed (before: 2019; after: 2020)”), P3 not sent; Humanizer and
                  # Editorial pages rendered in Chromium without console errors
```

**Found and fixed during M9**
- **Website overrides hid the global settings.** Zod 4 applies a field's default even inside `.partial()`, so every website's overrides parsed (and, when saved from the website form, were stored) as the full set of shipped defaults. Global changes to words, FAQ count, review threshold, Rank Math mode, links, images, approvals and the humanizer switch had no effect on any site.
  - The override schema now has no defaults: unset means “use the global setting”.
  - Data migration `2026-10-14-unpin-default-site-overrides` (backup first) clears only override groups holding exactly the full default set. Any group with an owner value is kept.
- A single invalid stored setting (e.g. a leftover 2.0 writer preference) made `getSettings` fall back to all defaults, silently ignoring every owner setting. Now only the invalid key falls back.
- German filler phrases were missed after an opener (“Zudem *ist es* erwähnenswert”), so both word orders are listed. Filler counts now count every occurrence.
- A pasted text without any editable paragraph used to be queued anyway. It is now refused up front with the reason (too short, or nothing flagged in flagged-only mode).
- Humanizer runs showed the article label “Verified complete”; they now have their own statuses.
- The first full integration run stalled in `extension.test.ts`: the test harness could not read `chrome.storage` in the extension's service worker while the machine was also building and serving the smoke app, and the run was stopped by hand. Re-run on its own: 15/15. The other five files passed one by one (images 6, links 5, drafts 7, session 4, toolchain 1).

**Not verified here**
- Live ChatGPT answering the humanizer prompt (scripted answers and a scripted agent-protocol client only). How often real rewrites pass the fact locks is unmeasured; the thresholds (45 % content-word overlap, ±20 % length) may need tuning on real output.
- Name and entity checks are heuristics (capitalized-word runs; new-entity detection in English only), so they can miss a renamed entity or reject a legitimate rewrite.

## M10a — Bulk Campaigns and Smart Router ✅

**Working**
- **Import** (`src/lib/campaigns/parse.ts`):
  - formats: one keyword per line, `keyword | secondary1, secondary2 | example title`, CSV with headers (keyword, secondary_keywords, title, website, category, kind/writer, language, priority, notes; quotes and embedded commas/newlines) and tab-separated columns pasted from a spreadsheet, with or without a header;
  - at most 1,000 rows;
  - each row keeps its original text; invalid rows are flagged, never dropped.
- **Smart Router** (`src/lib/campaigns/router.ts`, version `rules-2026.10-1`):
  - deterministic EN/DE rules (person intents, topic intents, product/brand/place/work words, name evidence) route only to the Celebrity Article Writer or the Tigram Article Writer;
  - low confidence or mixed intent gives UNKNOWN, which asks the owner, as do names that overlap things (“Tokio Hotel”);
  - each decision stores version, confidence and rationale; a row's writer column or the owner's choice wins, and the campaign can force one writer;
  - 2.0 is never a writer.
- **Preview** (no writes):
  - row checks: website and category per row, exact and near duplicates (word order, plurals, small typos; different numbers stay different) within the website, existing tasks on the website, and already-published posts from the link index;
  - per-row status: ready / choose writer / choose category / duplicate? / invalid / excluded;
  - corrections by line (writer, category, keep as a separate article, exclude) never change the input text.
- **Campaigns**:
  - Creating a campaign stores the input text as entered plus one row per record, then the worker queues one standard task per READY row with a per-row idempotency key, so re-submits, duplicate jobs and restarts never duplicate tasks.
  - Queueing runs on the restart-safe workflow queue. A worker killed mid-way is requeued at startup and continues; a row whose task was created just before the crash is reconciled to it.
  - Controls: pause (no new article of the campaign starts; checked by the dispatcher), resume, cancel (unstarted rows cancelled, running articles stop at a safe point, nothing deleted).
  - Per-row actions: retry, reprioritize (task and queued job), correct writer or category, or keep as a separate article for rows not yet queued. A queued row keeps its approved writer.
  - CSV export of rows with task status, post ID/edit URL, SEO and Rank Math scores and review reasons; reusable templates.
  - Campaigns never publish.
- **UI**: `/campaigns` (list with progress), `/campaigns/new` (paste or load a file, options, templates, preview with filters, pagination and bulk corrections), `/campaigns/[id]` (progress, controls, rows with article links, bulk actions, export).

**Commands run (all passed)**
```
bash scripts/dev-create-migration.sh bulk_campaigns        # Campaign, CampaignRow (new tables only)
npx tsc --noEmit                                           # 0 errors
npx vitest run                                             # 21 files, 160 tests (new: parser 5, router 2 incl. a curated 36-keyword EN/DE
                                                           # dataset with a confusion matrix and no confident misroutes, service 5)
npm run build                                              # compiled
npm run start:all # UI smoke, throwaway data dir, Chromium: 6 pasted rows → 3 ready, 1 needs a writer, 1 duplicate, 1 invalid;
                  # writer chosen + duplicate kept → 5 ready; created; the real worker queued 5 tasks; pause/resume; CSV export
                  # (header + 6 rows); list page; no console errors
```
Service tests: 1,000-row fixture → exactly 1,000 tasks and 1,000 article jobs in about 23 s locally, nothing created on a re-run; restart after 50 of 120 rows plus a crashed half-finished row → 120 tasks, one per row; preview leaves the database untouched; the dispatcher starts a lower-priority task while a higher-priority task of a paused campaign stays queued.

**Found and fixed during M10a**
- The existing-task lookup for a 1,000-row preview exceeded SQLite's bound-variable limit, so it now runs in chunks.

## M10b — Workflow scheduler, approved publishing path, Publishing Calendar ✅

**Working**
- **Workflow per website** (`/workflow`, `src/lib/workflow/service.ts`):
  - settings: on/off, writer (Auto = Smart Router, or one of the two writers), daily `h:mm AM/PM` slots in Asia/Karachi, active weekdays (none = every day), write-ahead hours (0 = start as soon as queued), backlog cap (default 10), images (inherit/on/off), retry cap, “remind me to request indexing” and the Search Console property;
  - switching on without a slot, an invalid slot or an unknown time zone is refused; slots are normalized and sorted;
  - keyword import uses the campaign parser (lines, `keyword | secondary | title`, CSV, pasted spreadsheet columns) with a preview; duplicates within the workflow are left out unless kept on purpose;
  - queue actions: choose writer, skip/restore, to top, retry (fresh retry budget and the next free slot), and owner-recorded “indexing requested” / “verified indexed” (only after publishing).
- **Slot math** (`src/lib/workflow/time.ts`): wall times in the slot zone are converted to UTC with an offset search that handles DST gaps (the instant after the gap) and overlaps (the earlier instant); weekdays are evaluated in the slot zone. Unit-tested against Asia/Karachi, Europe/Berlin (both 2026 transitions) and America/New_York.
- **Scheduler tick** (`src/lib/workflow/scheduler.ts`, worker loop every 60 s) **only changes database rows and enqueues jobs**; it never opens a browser:
  - starts articles (one standard task per keyword, idempotency key `workflow-kw:<id>`, source WORKFLOW) within the backlog cap and the write-ahead horizon, each into its own slot: `SlotReservation` is unique per (website, time), so two articles can never share a slot;
  - keywords with an unclear writer wait with “Choose a writer for this keyword.”; Celebrity keywords need the website's default category;
  - syncs each keyword with its task: verified draft → READY; failed → automatic retry up to the cap, then FAILED with the reason; cancelled → SKIPPED; tasks waiting on the owner show why;
  - an article not ready by its slot (or, on publishing sites, a draft not scheduled in time) moves to the next free slot; after the retry cap it stops as FAILED with the reason and frees its slot;
  - draft-only websites: once its slot passes, a verified draft is marked “draft kept (publish yourself)” and leaves the backlog;
  - publishing websites: one `wp.schedule` control job per keyword and slot; after the slot, one `wp.verify-published` job per half hour until WordPress shows the post published.
- **Approved publishing path** (`src/wordpress/schedule.ts`):
  - runs only when the website has publishing switched on **with** the typed acknowledgement; otherwise the draft is not touched and the keyword shows why;
  - schedules the **existing** verified draft as a WordPress “future” post at its slot (`date_gmt`, so WordPress shows it at the right local time), only inside `withPublishPermit` for that post, then reads the post back and requires status “future” and the same minute;
  - never publishes early: a slot less than ~2.5 minutes away moves to the next free slot instead;
  - repeat jobs are no-ops; a post that is no longer a draft is left alone with the reason;
  - after the slot, publication is verified by reading the status back. “future” is re-checked, with a WP-Cron hint after 24 h. A draft goes back to READY for the next free slot. A trashed, deleted or otherwise changed post is left alone and the keyword stops as FAILED.
  - The static publish-guard test now also enforces that `scheduleFuture` (the only `status: 'future'` write) is called only from `wordpress/schedule.ts` and only inside `withPublishPermit`.
- **Indexing:** never claimed by the tool. A Search Console URL Inspection link (for the configured URL-prefix or domain property) appears after publishing; “indexing requested” and “verified indexed” are recorded only from the owner's own actions, and a request is labelled “not evidence of indexing”.
- **Publishing Calendar** (`/calendar`): reserved and free slots of every workflow for two weeks at a time, grouped by day in Pakistan time, with status, article and live-post links, website filter, free-slot toggle and a draft-only notice.
- README and Help: Campaigns and workflow sections.

**Commands run (all passed)**
```
bash scripts/dev-create-migration.sh workflow_search_console_property   # Workflow.searchConsoleProperty (ADD COLUMN only)
npx tsc --noEmit                                           # 0 errors
npx vitest run                                             # 22 files, 169 tests, three consecutive clean runs after the test-DB fix
                                                           # (new: slot math 2, Search Console property 1, scheduler 6; publish-guard scan tightened)
npx vitest run --config vitest.integration.config.ts <file>  # 7 files, 44 tests, run file by file: extension 15, images 6, links 5,
                                                           # drafts 7, session 4, toolchain 1, workflow-publish 6 (new)
npx vitest run --config vitest.integration.config.ts tests/integration/wordpress-session.test.ts
                                                           # 5/5 after the Remember-Me fix (new test fails without the fix: ACTIVE)
WP_E2E_ADMIN_URL=… npm run test:e2e:wordpress               # 8/8 on WordPress 6.7-alpha-58716 and 8/8 on WordPress 6.5.5, fresh disposable
                                                           # databases, first attempt each. New test: with the WordPress clock on
                                                           # Europe/Berlin the existing draft is left alone without permission; with it,
                                                           # it becomes “future” at its slot (date_gmt and Berlin-local date read back),
                                                           # then WordPress's own cron publishes it and the tool verifies it (~208 s)
npm run build                                              # compiled (/workflow, /calendar and the workflow/calendar APIs)
npm run start:all # UI smoke, throwaway data dir, Chromium, real worker: switching on without slots refused (the one 400
                  # in the run); slots 9:00 AM + 3:30 pm added and normalized; next slots shown in Pakistan time and on the
                  # website's clock; 4 pasted keywords → preview leaves the duplicate out → 3 added; the worker's scheduler
                  # started 2 articles into separate slots and flagged “jaguar” for a writer; Tigram chosen → it started
                  # on a later tick; calendar: reserved + free slots per day, draft-only notice, free-slot toggle, next
                  # two weeks, website filter; no console errors other than that deliberate 400
```

**Found and fixed during M10b**
- **Draft-only websites would have stalled.** Verified drafts stayed READY forever and counted against the backlog cap, so after 10 drafts the workflow stopped writing. Once its slot passes, such a draft is now marked “draft kept (publish yourself)” and leaves the backlog.
- **Endless checks on a removed post.** A scheduled post trashed, deleted or changed in WordPress was re-checked every 30 minutes forever. It is now left alone and the keyword stops as FAILED with the reason. A post set back to draft returns to READY for the next free slot.
- **Spec gap:** the per-site Search Console property (URL-prefix or domain) was missing; the inspection link always used the website URL.
- **Retry could leave a keyword stuck.** Retry cleared the slot, so the keyword never came back. Retry now reserves the next free slot, and the tick also gives a slot to any slotless keyword.
- **The “Choose a writer” flag was never shown** while the backlog was full. It is now set right away.
- **A sign-in without “Remember Me” was reported as active.** WordPress then issues a session-only cookie that the browser drops when the login window closes, so the next job found the login page. The login now checks the sign-in cookie and asks the owner to log in again with “Remember Me” ticked. A new integration test fails without the fix. This was found through the WordPress 6.5 e2e run: its first attempt failed in setup (`REST API reachable` expected, the login page shown) because the simulated owner submitted before the page finished loading, i.e. before the app ticked “Remember Me”. This is very likely the unexplained first-run 6.5 setup failure noted in M8. The simulated owner now waits for the page like a person would.
- **Unit test files failed at random** (“table … already exists”) because the test helper applied migrations through a pooled client: the table rebuild in the M9 migration relies on a per-connection PRAGMA. Migrations now run on one connection. Test-only; `npm run setup` uses `prisma migrate deploy` and was not affected.
- The first integration attempt again sat in `extension.test.ts` for over six minutes at low CPU while other test runs shared the machine, and was stopped by hand. Re-run alone: 15/15 in 251 s, and 15/15 again in the final file-by-file run.

**Not verified here**
- Search Console is not automated: the tool never clicks “Request indexing” and never reads index status. The owner opens the URL Inspection link and records “indexing requested” or “verified indexed”. Automating Search Console needs the owner's Google session, so it cannot be tested here.
- WP-Cron on a low-traffic production site can publish late. The tool reports “still future” and adds a hint after 24 hours, but cannot make WordPress publish.
- Live ChatGPT writing the workflow articles was not exercised (scripted answers only).

## M11a — Plagiarism Evidence Checker ✅

**Working**
- **Matching** (`src/lib/plagiarism/match.ts`, `text.ts`, pure and unit-tested):
  - 5-word anchors locate overlaps, which count only as **verified exact runs of ≥ 8 identical words** (extended word by word in the source text);
  - sentences without such a run are compared at **sentence level**: shared content words ÷ the sentence's content words (≥ 70 %, ≥ 6 words) and word order kept (longest common subsequence ≥ 60 %);
  - **quotations** (“…”, „…“, «…», "…", `<blockquote>`, `<q>`) and **recurring site text** (a paragraph found verbatim in ≥ 3 other articles of the same website) are exempt and listed separately;
  - fetched pages are read from their main content; navigation, footers, forms and scripts are dropped.
- **Sources** (`src/lib/plagiarism/sources.ts`):
  - the owner's saved articles on all websites (newest 500, excluding the checked one);
  - pages linked from the article (≤ 10, never the website's own pages) and up to 10 URLs the owner adds;
  - Wikipedia extracts for the topic, through the MediaWiki API (search + plain-text extracts, ≤ 3 articles);
  - **optional** licensed search through Serper. Only when `SERPER_API_KEY` is in `.env`: ≤ 5 distinctive passages as exact-phrase queries, ≤ 8 result pages read. The key goes only to the API in a header and is never logged or stored. Search-engine result pages are never scraped. Without a key, search is reported as “not configured” and everything else works.
  - Every page fetch uses the M7 SSRF-safe fetcher: public addresses only, re-checked on every redirect, size and time caps, no cookies.
- **Result:**
  - side-by-side evidence (your text | source, highlighted), per-source counts, and a coverage list of every source group and page (compared / could not read with the reason / skipped / not configured);
  - the exempt matches, and limitations stated every time: what was not searched, that identical wording does not show who copied whom or whether use is permitted, that near matches can be legitimate, and that no number proves or disproves plagiarism.
  - The counts shown are descriptive (“19 of 94 words in identical runs”, “in 1 of 4 documents compared”); there is **no score or verdict**.
- **Runs:** `PlagiarismCheck` (new table, migration `plagiarism_checks`).
  - Each check is a workflow-queue job run by its own worker loop, one at a time, so slow fetches never hold up campaign queueing. It is restart-safe (an interrupted check starts over) and can be cancelled.
  - Input under 50 words, bad URLs, more than 10 URLs, or no source selected are refused with the reason.
- **UI:**
  - `/plagiarism`: saved article or pasted text; choose sources and extra URLs; history; detail with summary, evidence filter by source, coverage, “Not counted”, limitations and an evidence `.json` export.
  - The article page has a new **Originality** tab (this article's checks plus “Check this article”).
  - README/Help updated; the Editorial Tools hub shows the tool as available.

**Commands run (all passed)**
```
bash scripts/dev-create-migration.sh plagiarism_checks     # PlagiarismCheck (new table only)
npx tsc --noEmit                                           # 0 errors
npx vitest run                                             # 24 files, 179 tests (new: text model + matching 7, end-to-end check 3)
npx vitest run --config vitest.integration.config.ts tests/integration/worker-toolchain.test.ts   # 1/1 (worker with the new loop)
npm run build                                              # compiled (/plagiarism + 4 API routes)
npm run start:all # UI smoke, throwaway data dir seeded with 5 saved articles on 2 websites, Chromium, real worker:
                  # article → Originality tab → “Check this article” (article preselected) → finished: 19 of 94 words in an
                  # identical run with another website's article, side by side; the shared newsletter line exempt as recurring
                  # site text (in 3 other articles); Wikipedia “could not read: DNS lookup failed” (no internet here), search
                  # “not configured”; pasted text → 26 of 61 words in 2 of 5 documents; evidence .json downloaded; text under
                  # 50 words refused (the one 400 in the run); the article tab lists the check; no other console errors
```
The end-to-end test runs against a local fake web: a linked page with a copied sentence and a quote, a reworded page, a JavaScript-only page, a private-address URL, a Wikipedia API and a Serper API that checks the key header. Results: exact runs from the linked page, Wikipedia, another website's saved article and a search result; a sentence-level near match for the rewording; the quote exempt; the call to action exempt as site text; the JavaScript-only page and the private address listed as could-not-read with their reasons; the website's own pages never fetched; the key sent only in the header and absent from the stored result.

**Found and fixed during M11a**
- The summary first said “across 4 sources” while the page showed 1 source with findings: it counted sites whose only overlap was exempt text. It now says “in N of M documents compared”.
- Recurring site text was listed once per article that repeats it. It is now listed once, with the count.

**Not verified here**
- Live Wikipedia, live web pages and the real Serper API (no internet in this environment; local fakes only). Serper's response format is taken from its documentation (`organic[].link`).
- The near-match thresholds (70 % content words, 60 % word order) and the 3-article boilerplate rule are first settings, untested on real articles; they may need tuning.
- German compound words and inflection are matched exactly (no stemming), so reworded German text yields fewer near matches than English.

## M11b — Hardening, diagnostics, accessibility, Windows README, release checklist ✅

**Working**
- **Diagnostics** (`/diagnostics`, `src/lib/diagnostics.ts`, spec §15):
  - **ChatGPT rate limits**: backoff state, last 429/usage limit with the reason, recent 429 count, current concurrency and step, last success.
  - **Extension capabilities** next to its version.
  - **Failing page snapshots**: what the extension saw when a ChatGPT step failed (page variant, composer, send/stop state; no cookies or page text).
  - **Failed stages**, with “Inspect stage” and, where the article has text, “Re-run SEO analysis”.
  - **Checks** that run the real thing: Chrome setup check, extension test prompt (polled to the answer), and a WordPress session test per website (queued for the worker).
  - The downloadable bundle carries all of the above plus the WordPress session states and whether a search key is configured (yes/no only). A new unit test plants a password, cookie, bearer/JWT, a token in a URL, the connection key and search key in logs, snapshots and settings, and checks that none appear in the bundle.
- **Security review** (code read plus the checks below):
  - Response headers: a strict CSP (no third-party origins, `frame-ancestors 'none'`, `object-src 'none'`), nosniff, `X-Frame-Options: DENY`, a referrer policy, a permissions policy and COOP were already in place.
  - SSRF: every fetch of an outside page goes through the SSRF-safe fetcher (link checks, link index, Commons, plagiarism pages and Wikipedia). The exceptions are deliberate: Serper (a fixed API host), the owner's WordPress through the logged-in session, and same-origin browser calls.
  - Path traversal (existing tests), secrets in client bundles (none; only the help-text name `SERPER_API_KEY`), and sharp (all inputs are buffers, so no locked files on Windows) were checked.
  - **Fixed — owner HTML could run script in the editor:**
    - The article editor put unsaved HTML (typed or pasted in HTML mode, or a draft restored from this browser) into the page unsanitized: the visual editor, the compare view and two text helpers that used a detached `div`.
    - Because the CSP allows inline scripts (`'unsafe-inline'`, needed by Next.js's inline bootstrap), inline event handlers could run. Under the app's CSP, `<img onerror>` in a detached `div` did run (checked in Chromium).
    - Now the display goes through DOMPurify with the same allow-list as the server sanitizer (shared `src/lib/html/allowlist.ts`), and the helpers parse with `DOMParser` (inert).
    - After the fix, the same input in the editor ran nothing and the `onerror` attribute was gone. Editing, saving and reloading still work.
  - **`npm audit --omit=dev`** has 5 findings, none fixable without a major upgrade, and accepted:
    - postcss 8.4.31 bundled inside Next.js 15 (4 advisories, plus Next listed for it). It processes only the app's own CSS at build time and never sees outside CSS. The fix is Next 16 (major), deferred.
    - deepmerge-ts < 8 (stack exhaustion on recursive objects) inside the Prisma CLI's config loader (`@prisma/config`), which merges only the local trusted config. Waiting for a Prisma release that updates it.
- **Accessibility**:
  - `npm run audit:a11y` (`scripts/a11y-audit.ts`, axe-core 4.13.0, WCAG 2.0/2.1 A and AA) audits all 21 dashboard pages plus an article page, in light and dark mode, against the running app. It refuses non-local URLs and fails on serious or critical issues.
  - First run: 37 serious violations, all fixed at the source:
    - the sidebar “soon” badge contrast;
    - progress bars without an accessible name (now labelled, e.g. “Progress of <keyword>”);
    - dark-mode contrast of `text-indigo-600` links and some amber and grey text.
  - Second run: **0 violations of any severity** on all 44 page/theme combinations.
- **Windows README**: first-run walkthrough, updating steps, a Windows troubleshooting table (execution policy, port in use, worker lock, Chrome/Edge choice, “Remember Me”, antivirus file locks, extension disconnected, diagnostic bundle), the new script and expanded security notes.
- **`RELEASE_CHECKLIST.md`**: install/upgrade, quality gates, safety rules, owner-PC live checks (including the throughput benchmark), hand-over. Each item says whether it can be checked here or only on the owner's PC.
- New dependencies, exact versions released weeks ago: `dompurify` 3.4.16 (runtime, browser only) and `axe-core` 4.13.0 (dev).

**Commands run (all passed)**
```
npx tsc --noEmit                                           # 0 errors
npx vitest run                                             # 25 files, 180 tests (new: diagnostic bundle redaction 1)
npx vitest run --config vitest.integration.config.ts <file>  # 7 files, 45 tests, file by file, first attempt: extension 15,
                                                           # images 6, links 5, drafts 7, session 5, toolchain 1, workflow-publish 6
npm run build                                              # compiled
npm run audit:a11y   # app running (start:all, throwaway data dir with articles): 1st run 37 serious → fixes → 2nd run
                     # “No serious or critical violations”, 44/44 page+theme combinations without any violation
npm audit --omit=dev # 5 findings, all requiring major upgrades, accepted with reasons above
npm run start:all # smokes in Chromium against the built app + real worker:
                  # Diagnostics: rate-limit card, “Check Chrome setup” (real result: Chrome not installed in this sandbox),
                  # “Test extension connection” queued and waiting for the extension, “Test session” queued for a website,
                  # bundle downloaded — 17 sections, no cookie or key pattern inside;
                  # editor: <img onerror> + <p onclick> typed in HTML mode, compare + visual views → handler never ran,
                  # onerror stripped; visual typing → HTML mode → Save edits → reload shows the edit; no console errors
```

**Not verified here**
- The live checks in `RELEASE_CHECKLIST.md` §4 (real ChatGPT, real WordPress sites, Rank Math, live web sources, backup/restore on the owner's PC) and the **throughput benchmark** (≥ 6 verified drafts/hour). They need the owner's accounts and internet.
- The CSP still allows inline scripts (`'unsafe-inline'`) because the Next.js bootstrap needs them. A nonce-based CSP would require rendering every page dynamically and is not done. HTML is sanitized before display instead.
- Screen-reader testing by a person (axe only finds what can be detected automatically).

## M12 — Duplicate Content Detector, unified quality report, router rules ✅

**Working**
- **Duplicate Content Detector** (upgrade 07; `src/lib/duplicates/`):
  - **Before drafting** (DUPLICATE_PRECHECK, before any ChatGPT prompt):
    - an exact or near-duplicate keyword on the same website (word order, plurals, small typos; different numbers stay different) pauses for review unless the owner allows a separate version;
    - a published post on the same website whose title covers every content word of the keyword becomes a warning;
    - the same keyword on other websites is noted, and their wording is compared at the quality gate.
  - **At the quality gate**: the article is compared with every saved article on all websites (newest 500) using the plagiarism matcher (verified identical runs of 8+ words, sentence-level near matches, identical paragraphs).
    - Runs made mostly of names, dates and numbers are counted as **shared facts**, not duplication, so two articles about the same person do not trip it. Text that recurs across the website (in 3+ other articles) is exempt.
    - Severity: **HIGH** = at least 45 % of the words in duplicated runs (setting `duplicateSimilarityReview`), a 60-word identical run, or 3 identical paragraphs; **MEDIUM** = a third of that share, a 25-word run, 1 identical paragraph, or 4 similar sentences; **LOW** otherwise.
    - HIGH stops the article before WordPress (hard stop `DUPLICATE_WORDING`); MEDIUM is a review warning; LOW is only recorded.
    - Paragraph fingerprints (`ContentFingerprint`) and every overlap with its evidence (`DuplicateMatch`) are stored.
  - **Duplicate Review** (`/duplicates`):
    - overlaps side by side (identical wording / similar sentence / shared facts) with counts and the other article and website;
    - actions: keep with a reason (at least 10 characters, audited `duplicate.override`, the paused article continues from the quality gate), write the text again (regenerates the writing stage), edit it yourself, or withdraw an override;
    - nothing is deleted or rewritten automatically.
- **ArticleQualityReport** (upgrade 12; `src/lib/quality/report.ts`):
  - one stored record per evaluation: the gate's hard stops and warnings, each linked to its source stage, plus per-area evidence (SEO readiness and unmet checks, structure, research sources/uncertainty, duplicates, links, images);
  - a second record after the WordPress step adds the draft read-back and Rank Math values as read from the editor;
  - status PASS / REVIEW / BLOCKED, shown as a **Quality report** card on the article Overview. Nothing is computed to make a check pass.
- **Smart Article Router — website rules** (upgrade 05):
  - per-site rules (“keyword contains *phrase* → writer”, whole words, case-insensitive, at most 50, de-duplicated, audited `website.routing-rules`);
  - precedence: the row's own choice > campaign default > website rule > classifier (UNKNOWN still asks you);
  - used by Bulk Campaigns and the workflow, which now store the decision source (`SITE_RULE`); invalid stored rules never route;
  - a **Writer rules** card on the website page with a “Try a keyword” preview; only the two active writers can be chosen.
- **Upgrade safety**: migration `duplicates_quality_reports` adds three tables and a `Website` column, which makes Prisma rebuild the `Website` table (copy, drop, rename).
  - Verified on a copy of a real smoke database (4 websites with categories, workflows, keywords, slot reservations, link targets and tasks): `npm run setup` took a backup, applied it, and left every row count identical, with no foreign-key violations.
  - A new integration test (`migration-upgrade`) repeats this with the real `prisma migrate deploy` for the latest Website rebuild.
- Test helper: scripted ChatGPT answers give every article identical text, which the detector rightly pauses. The test driver therefore records the owner's override (same path, with that reason) unless a test opts in with `detectDuplicates`. The new duplicate tests opt in.

**Commands run (all passed)**
```
bash scripts/dev-create-migration.sh duplicates_quality_reports   # 3 new tables + Website.routingRules (Website table rebuilt)
npm run setup  # on a copy of the M10b smoke database seeded with categories and link targets: backup written, 2 migrations
               # applied, Website 4 / Category 4 / Workflow 4 / WorkflowKeyword 12 / SlotReservation 11 / LinkTarget 4 /
               # ArticleTask 11 / ArticleStage 45 / QueueJob 14 / AuditLog 16 rows before and after; foreign_key_check empty
npx tsc --noEmit                                           # 0 errors
npx vitest run                                             # 27 files, 192 tests (new: comparison + router rules 8, pipeline 4)
npx vitest run --config vitest.integration.config.ts <file>  # 8 files, 46 tests, file by file, first attempt (new: migration-upgrade 1)
npm run build                                              # compiled
npm run start:all # UI smoke, throwaway data dir: two articles on two sites seeded with the real duplicate check + report;
                  # /duplicates: heavy overlap “98 % … longest run 265 words · 8 identical paragraphs”, passages expand,
                  # “Keep” disabled until a reason is typed, kept → “Kept by you” with the reason, withdraw → back to open;
                  # article Overview: Quality report “stopped before WordPress” with the hard stop; website Writer rules:
                  # rule added, “Try a keyword” → Celebrity Article Writer “Website rule: keyword contains ‘net worth’”,
                  # saved and still there after reload; no HTTP or console errors
npm run audit:a11y                                         # 46/46 page+theme combinations without any violation (incl. /duplicates)
```
Pipeline tests through the real engine:
- A second article repeating the first's wording stops at the gate as `DUPLICATE_WORDING`, before any WordPress call. One HIGH match with the evidence, fingerprints stored, report BLOCKED.
- A 2-character reason is refused. A proper reason is audited and the article continues to the WordPress step; the report records the override, and withdrawing it reopens the match.
- A near-duplicate keyword pauses at the precheck without a single ChatGPT prompt. A published post covering the keyword is a warning. The other website's identical wording is still caught at the gate, naming that website.
- A campaign preview routes by the website rule.

**Not verified here**
- How often real ChatGPT articles about the same person cross the thresholds. The fact-like rule (≥ 30 % names/dates/numbers in a run of ≤ 20 words) and the HIGH/MEDIUM thresholds are first settings and may need tuning on real output.
- Published posts not written by this app are compared by title only: their body text is not in the link index.

## M13 — Research & Fact Checker evidence ledger, intelligent internal linking ✅

**Working**
- **Evidence ledger** (upgrade 03; `src/lib/research/`), built in the celebrity RESEARCH_EVIDENCE stage (no extra ChatGPT prompt):
  - The research notes are split into **checkable claims**: birth, death, family/relationship, education, award, net worth, career. Each claim records its values: dates in English/German formats normalised to YYYY-MM-DD / YYYY-MM / YYYY, amounts, and names. It also records its nature (reported fact, estimate, or unverified claim/rumour) and its cited URLs. Birth, death, family and net worth count as **high impact**.
  - Every cited page is fetched with the SSRF-safe fetcher and stored as a `SourceRecord`: OK, DEAD, BLOCKED, NOT_HTML or FAILED, with the fetch time. Records are cached for 7 days; “Re-check sources” fetches them again.
  - A page counts as evidence only when it is **about the same person**: the name must appear, plus one context word from the notes (occupation groups with English/German equivalents; words inside URLs are ignored). Namesakes and disambiguation pages are not used, and are listed as off-topic.
  - Each source is judged per claim as supports / contradicts / no mention, with an excerpt. Claim status:
    - **VERIFIED** only with 2+ independent supporting sites;
    - **SINGLE_SOURCE**, **ESTIMATE**, **DISPUTED** (rumour);
    - **CONTRADICTED** (a source gives a different value; this is never hidden by other support);
    - **UNVERIFIED**.
  - Conflicting values inside the notes themselves (two birth dates) are surfaced.
  - Results are stored as `ClaimEvidence` rows.
- **Quality gate** (the `evaluateArticleEvidence` evidence section of the ArticleQualityReport):
  - **Hard stop**: research notes leaking into the article (raw URLs, “Sources:”, “research notes”).
  - **Review warning**:
    - a contradicted high-impact claim;
    - a high-impact claim that appears in the article without support (located by its values or names).
  - **Notes only**: dead or off-topic sources, and having no checkable sources at all.
- **Research Evidence page** (`/research-evidence`):
  - articles with claims to check; the claim list with status, sources, excerpts and the contradiction detail (“source gives 1989-10-01, the notes say 1989-09-01”);
  - every source with its status and fetch time.
  - Owner decisions, audited `research.decision`:
    - accept as it is;
    - leave it out of the article;
    - correct the value (a note of at least 5 characters is required; save stays disabled until then).
  - Decisions are keyed by the claim's signature, so they survive a rebuild and resolve the matching review reason; clearing a decision is also supported.
  - “Re-check sources” runs as a workflow job (`research.recheck`). “What changed since the last research” compares with the previous ledger of the same keyword.
- **Intelligent internal linking — stored decisions** (upgrade 06, on top of the M7 index and anchors):
  - every contextual-link decision is stored in `SuggestedInternalLink`:
    - the line link (SELECTED);
    - related posts placed in the body (SELECTED, with the anchor);
    - related posts not placed because the per-article limit was reached (PROPOSED, with the anchor that would be used);
    - no natural anchor, or only the focus keyword (NO_ANCHOR);
    - unreachable (UNREACHABLE, with the reason);
    - the top unrelated candidates (NOT_RELATED);
  - shown as “Contextual link decisions” on the article Links tab. Each run replaces the task's rows (at most 40).
- Migrations: `research_evidence` (SourceRecord, ClaimEvidence) and `internal_link_suggestions` (SuggestedInternalLink). Both are CREATE TABLE only, with no table rebuild.

**Commands run (all passed)**
```
bash scripts/dev-create-migration.sh internal_link_suggestions
npx tsc --noEmit                                           # 0 errors
npx vitest run                                             # 29 files, 206 tests (new: claims 8, ledger 6 on a local fake web)
npx vitest run --config vitest.integration.config.ts <file>  # 8 files, 46 tests, file by file, first attempt
                                                           # (links test now also checks the stored decisions:
                                                           # line SELECTED, unrelated post NOT_RELATED, one website only)
npm run build                                              # compiled
npm run setup + seed + npm run start:all  # UI smoke on a throwaway data dir: celebrity task with notes and three cached
                  # sources (one contradicting the birth date); /research-evidence lists it (1 sources disagree,
                  # 1 disputed / rumour, 1 estimate, 1 one source); contradiction detail shown; “Leave it out” saved
                  # only after a note; “Re-check sources” → this container has no internet, so all three sources
                  # became DEAD (“DNS lookup failed”), shown honestly; the owner decision was kept after the rebuild;
                  # no HTTP or console errors
npm run audit:a11y                                         # 48/48 page+theme combinations, no violations (incl. /research-evidence)
```
Unit tests through the real ledger on a local fake web:
- **Two independent sources** → VERIFIED. Estimates and rumours stay separate; dead links are notes.
- **Caching**: sources are cached for a week; a re-check fetches them again.
- **Conflicts and leaks**:
  - conflicting birth dates are surfaced;
  - an unsupported relationship claim in the article is a warning;
  - leaked notes are a hard stop.
- **No wrong-entity merge**: a TV presenter with the same name and a disambiguation page are not used as evidence for the musician.
- **Owner decisions**: a correction keeps the source links, survives a rebuild and resolves the review reason.
- **Stale facts**: changes since the previous research of the same keyword are listed.

**Not verified here**
- **Live sources**: real third-party pages, including Wikipedia, are not reachable from this container. The “about the same person” rule and the support/contradiction judgement are first settings, tested only on fixture pages.
- **Claim extraction** uses patterns on the research notes, not a language model. Claims worded in unusual ways are not extracted; they are not invented either.
- **Not used for linking yet**: the `Website.linkStrategy` column is still not used, and contextual anchors ignore headings (the anchor is the target post's own phrase found in body text).

## M14 — Image Studio and WordPress manager hardening ✅

**Working**
- **Alt text** (upgrade 08; `src/images/alt-text.ts`), applied to every rendered image before it is stored:
  - “Image of …” / “Bild von …” is dropped (“Photo of …” stays, it says what kind of image it is);
  - text over 125 characters is shortened at a word boundary;
  - file names (`IMG_2041.jpg`, `DSC_0042`), web addresses, one-word labels, a repeated keyword and the same text on two images are replaced with a neutral text: the article title for the featured image, “*Subject*: article image 2/3” for body images (German: “Artikelbild”). It never claims to know what an image shows;
  - every change is listed in the image notes. Alt text the owner edits in the article wins over the stored one.
- **Media uploads happen once**, even when an answer is lost (`src/wordpress/media.ts`):
  - each image is uploaded under a unique name (file name + asset tag), so its WordPress slug is known in advance;
  - `uploadStartedAt` is set before the upload and cleared with the answer. If it is still set on a retry, the Media Library is searched for that slug and a hit is adopted instead of uploading again;
  - one immediate retry per image; an image that still fails is left out of the draft with a note (featured image included — before, a failed featured upload failed the whole save); the text is always saved;
  - missing alt text on an adopted or reused WordPress item is filled in.
- **Site health** (upgrade 09; `SiteHealthObservation`, `src/lib/site-health.ts`), measured results only, kept 30 days:
  - recorded by session tests, the login window, editor detection, every draft save (with duration and outcome) and every upload run;
  - the website page's **Site health** card: overall healthy / needs attention / failing / no data yet with the reasons, the latest result per check, the last 24 hours (saves, failures, median save time) and recent observations;
  - a later successful save clears an older session/REST/permission *failure*; it does not clear a warning such as “may not upload images”.
- **Account permissions**: the session test reads `/wp/v2/users/me` (the account's own roles and capabilities):
  - may not create posts → failing;
  - may not upload images, or may not create tags when tag creation is on → warning;
  - a draft refused by WordPress (`rest_cannot_create`) stops with that reason and is recorded.
- **Session detection**: WordPress's own “session expired” pop-up (wp-auth-check) now counts as logged out, verified against the real markup of WordPress 6.7 and 6.5. In real WordPress the pop-up's wrapper has no size of its own, so the dialog box inside it is what is checked. The hidden pop-up present on every admin page does not count.
- **Batch re-save**: the Site health card lists the articles stopped at a WordPress step (draft, Rank Math, verification) with the error.
  - **Re-save selected** gives each one the WordPress tab's “Save to WordPress again”: the stored draft is reopened (never duplicated), reasons from the WordPress steps are re-evaluated, and a draft edited in WordPress still stops for the owner's decision.
  - It is refused while the site is paused or logged out; only listed articles can be re-saved; audited `wordpress.batch-resave`.
- **Change preview for conflicts**: when a draft was edited in WordPress, the WordPress version is captured at that moment. The article's WordPress tab shows **Changes made in WordPress**: the text blocks only in WordPress (what “Overwrite” would replace) and only in the app, compared without markup.
- Migration `site_health_media_upload_marker`: one nullable column and one new table, no table rebuild.

**Commands run**
```
bash scripts/dev-create-migration.sh site_health_media_upload_marker   # ALTER TABLE ADD COLUMN + CREATE TABLE (no rebuild)
npx tsc --noEmit                                           # 0 errors
npx vitest run                                             # 30 files, 215 tests (new: alt text, permissions, upload names,
                                                           # site health incl. pruning and superseding, version comparison)
npx vitest run --config vitest.integration.config.ts <file>  # 8 files, 49 tests, file by file
                                                           # (new: lost upload answers + alt text; permissions, health and
                                                           # the expired pop-up; no-permission draft + batch re-save)
npm run build                                              # compiled
npm run setup + seed + npm run start:all  # UI smoke on a throwaway data dir: WordPress tab “Changes made in WordPress”:
                  # 2 blocks only in WordPress, 1 only in the app; website Site health: needs attention, reasons
                  # “Account permissions: … may not upload images …” and “1 media upload(s) failed”, last 24 h line,
                  # 1 article stopped at a WordPress step; Re-save disabled with nothing selected; Re-save → queued →
                  # the worker ran the WordPress step, which failed here because this container has no Google Chrome
                  # (“Chromium distribution 'chrome' is not found”) and was recorded as a failed draft save;
                  # no HTTP or console errors
npm run audit:a11y                                         # 50/50 page+theme combinations, no violations (now also a
                                                           # website page and an article page)
WP_E2E_ADMIN_URL=… npm run test:e2e:wordpress              # WordPress 6.7-alpha: 9/10, WordPress 6.5.5: 9/10 (fresh databases)
WP_E2E_ADMIN_URL=… npx vitest run --config vitest.e2e.config.ts -t "session expired"   # after the fix: 1/1 on 6.7 and on 6.5
```
The real-WordPress run found a bug in the new pop-up detection. Real WordPress 6.7 and 6.5 show the session-expired pop-up with a zero-size wrapper, and the first version checked only that wrapper, so the real pop-up was not recognised. Fixed: each selector is now checked on its own, and the dialog box counts. The fake WordPress now mimics this layout, so the integration test would catch the old behaviour. The other new real-WordPress test passed on both versions on the first run: WordPress derives the predicted slug from the upload name, the lost upload is adopted, and only one media item exists.

The smoke's first seed attempt failed: the script tried to update a stage the engine had not created yet. Fixed in the seed (all stages before the WordPress step are created and marked done); app code was not involved.

**Not verified here**
- **Owner's setup**: the owner's Chrome profile, live WordPress sites (hosting overlays, security plugins, real Editor/Author accounts) and real timeouts during uploads. The lost-answer path is tested with a fake that drops the connection, and on real WordPress by simulating the lost answer.
- **Concurrent uploads**: an upload that WordPress finishes *after* the retry's slug lookup could still produce a second copy. The retry waits 1.5 s first; nothing else guards this.
- **Alt text**: the fallback text is generic by design; descriptive text still comes from the image plan, the photo check or the owner.

## M15 — Search Performance (verified data only) and Content Refresh ✅

**Working**
- **Search Performance** (upgrade 10; `src/lib/search-performance/`, `/search-performance`):
  - **Only owner-exported Search Console data**: Performance → Export → Download CSV, uploaded here as the zip or its CSV files. Nothing is fetched from Google, scraped or estimated.
  - Reads English and German exports, compare exports (both periods), Pages/Queries/Dates/Filters; other tables (countries, devices) are listed as not used. The zip reader is bounded (entry count, sizes, declared size checked, no ZIP64/encryption); numbers in EN/DE notation; formula-like CSV cells are escaped on export.
  - **Honest states**: no property → **NOT CONNECTED**; property but nothing imported → **NO VERIFIED DATA** (no numbers shown).
  - **Refused**: pages of another property (domain or URL-prefix), search types other than Web, a missing period (no Dates.csv and no dates entered), and the same export twice. Removing an import is audited.
  - **Trends**: 7/28/90-day windows with how many days have data; a change only when both periods are complete. Days are Search Console's Pacific-Time calendar days as exported, counted with UTC date arithmetic (tested across DST changes).
  - **Pages and queries**: the latest reports, with pages matched to the app's articles (host without www, path without trailing slash).
  - **Declining pages**: at least 10 clicks before and at most 70 % now, from a Compare export or the previous report of the same length.
  - **Published articles without impressions**: articles at least 14 days old at report end. Not counted when the page export hit the 1,000-row cap, because absence from a capped list proves nothing.
  - **Indexing**: requests (workflow), confirmed by the owner, and seen in search (impressions in imported data) are counted separately; a request is never indexing.
  - CSV exports for pages, queries, declining and zero-impression lists.
- **Content Refresh** (upgrade 11; `RefreshCandidate`, `ContentRevision`, `src/lib/refresh/`, `src/wordpress/refresh-apply.ts`, `/content-refresh`):
  - **Evaluation is read-only**: daily per active website (idempotent per day), or **Evaluate now**; it runs in the evidence-job loop.
  - **A candidate needs evidence**:
    - a past edition year in the title or a heading, or “as of / Stand: <year>” (birth or wedding years in sentences never count);
    - a dead link (HTTP 404/410; a missing domain only when other links in the run answered, so an offline PC does not report dead links — it says so);
    - a contradicted high-impact claim from the evidence ledger;
    - falling clicks or zero impressions from imported Search Console data.

    Age alone never creates a candidate, it only adds priority, so a current evergreen article is left alone. Re-evaluation updates instead of duplicating, resolves fixed articles, and keeps a dismissal unless the evidence changes.
  - **Revision**: a separate record proposed from the article's current text, with dead links unlinked (words kept) and the passages to update named. The owner edits the HTML (sanitized) and sees removed/new text blocks before approving. An unchanged revision cannot be approved, nor one whose article changed in the app meanwhile.
  - **Approval → the SAME WordPress post** (control job `wp.refresh-apply`):
    - only `content` is sent; status, date, slug and URL stay, and the read-back checks it (a changed state would open a critical recovery incident);
    - drafts are updated directly;
    - live posts need the site's “approved updates to live posts” switch (canPublish + typed acknowledgement, existing card) AND the typed `UPDATE LIVE POST`; it is checked again at apply time, so a post that went live after approval is **blocked**;
    - edits made in WordPress since the app's last save stop it as **CONFLICT** with nothing changed. **Start from the WordPress version** adopts that text (the app's text stays in the history) and proposes again;
    - a failed attempt (e.g. logged out) goes back to approved with the reason, the queued job retries, and the owner can **try again** or reject;
    - the local article changes only after WordPress confirmed the update; a retry after a crash finds the content already there.
  - **Rollback** proposes the previous text through the same approval and apply path. Everything is audited (`refresh.*`).
- Sidebar: Content Refresh and Search Performance are no longer marked “soon”.
- Migration `search_performance_content_refresh`: four CREATE TABLE statements, no table rebuild.

**Commands run**
```
bash scripts/dev-create-migration.sh search_performance_content_refresh   # 4 × CREATE TABLE, no rebuild
npx tsc --noEmit                                           # 0 errors
npx vitest run                                             # 33 files, 236 tests (new: zip/parser/trends/signals 9,
                                                           # Search Performance 6, Content Refresh 6)
npx vitest run --config vitest.integration.config.ts <file>  # 9 files, 54 tests, file by file, all on the first attempt
                                                           # (new: content-refresh 5 against the fake WordPress)
WP_E2E_ADMIN_URL=… npm run test:e2e:wordpress              # 11/11 on WordPress 6.7-alpha and 11/11 on 6.5.5, fresh
                                                           # databases (new: refresh of the now LIVE post)
npm run build                                              # compiled
npm run setup + seed + npm run start:all  # UI smoke on a throwaway data dir (see below)
npm run audit:a11y                                         # 54/54 page+theme combinations, no violations
```
- **Integration** (fake WordPress), through the real worker code:
  - a draft gets only `content` (request body checked), keeps status/date/slug/title, and the local text changes afterwards; a retry finds it applied;
  - a post that went live after approval is BLOCKED, then updated with permission and the typed acknowledgement, with status `publish` and its date unchanged;
  - an edit made in WordPress gives CONFLICT with nothing changed; continuing from the WordPress version applies cleanly and keeps the editor's paragraph;
  - a rollback restores the text;
  - an update while logged out goes back to approved with the reason, a second approval is refused while the job is queued, and it applies after login.
- **Real WordPress** 6.7 and 6.5: on the post WordPress itself published in the scheduling test, the refresh is refused while the site does not allow live updates. With permission it changes only the content (status, `date_gmt`, slug and link identical when read back), and a later edit made in WordPress stops the next refresh with nothing changed.
- **UI smoke** (Chromium, built app + real worker):
  - NOT CONNECTED for the site without a property, NO VERIFIED DATA (no numbers) before the import;
  - the fixture zip import, then the 7-day card “70 clicks −50 %”, the zero-impression list, the pages table linked to the article, the CSV export, and a duplicate import refused;
  - Content Refresh: two candidates with “Outdated year”, the evergreen article not listed;
  - proposed, edited and compared;
  - live post: approval refused with the reason;
  - draft: approval queued; the worker's attempt failed because this container has no Google Chrome, which is shown as “The update did not run: …”;
  - no console errors except the two deliberate 409 refusals.

The audit found one dark-mode contrast problem in existing code: job errors on the website page. Fixed.

**Not verified here**
- **Real Search Console exports**: no real Search Console account is available. The parser follows the export's column names (English and German, normal and Compare) and was tested on fixtures written to match. Unknown column names are reported as files not used rather than guessed.
- **Indexing**: a URL Inspection API or automated indexing checks are not built.
- **Content refresh text**: there is no ChatGPT-assisted rewrite. The owner writes the new text; only dead links are fixed automatically.
- **Freshness wording**: only the listed marker phrases are recognised.

## M16 — Productivity analytics, Website Control Center, recovery and the benchmark report ✅ (live benchmark NOT RUN)

**Working**
- **Productivity Analytics** (upgrades 01 and 15; `src/lib/analytics/`, `/productivity`):
  - **Evidence only**:
    - a verified draft is the `ARTICLE_VERIFIED` metric written once per article when its WordPress draft was read back and verified, with the post ID and edit URL as proof;
    - stage times are `STAGE` metrics;
    - unique metric keys mean retries and restarts never count twice (tested by recording the same event again);
    - metrics now carry the app version, so stage medians can be compared per release.
  - **Throughput**:
    - rolling 15/60/120-minute counts and rates (window boundaries tested to the second);
    - a 14-day trend in Pakistan days;
    - 7-day totals by website, writer and campaign;
    - the latest verified drafts with their WordPress posts.
  - **Where time goes**:
    - the slowest stages (p50/p90 by nearest rank, retries, failures) and the whole-article median/p90;
    - ChatGPT limits (24 h) and time in backoff;
    - review/approval/paused load, quality-gate results (7 days) and the top reasons articles stopped;
    - CSV of verified drafts and of stage timings.
  - **Target vs actual**: 6 verified drafts in EACH of the last two consecutive hours.
    - PASS or FAIL;
    - **claim suspended** when ChatGPT limits, a login/check pause or a stopped worker interfered (“target temporarily unattainable: …”);
    - **no work to measure** when nothing was queued.

    The capacity figure (slots × 60 ÷ measured median minutes per article) is labelled as an estimate.
  - **Alerts**: worker not running, an article job waiting 15+ min past its start time (queue stall), ≥ 30 % failed stage runs in the last hour (at least 5 runs), ChatGPT backoff.
  - **Speed profiles**: the existing high-throughput (3 adaptive slots, 1–5, halved on 429s) and quality-first (1 slot) profiles are shown with the current slot count. Both pass the same quality gate. The profile is chosen in Settings.
- **2-hour benchmark report** (`npm run benchmark:report -- <start>`; `src/lib/analytics/benchmark.ts`): for the owner's live test, from stored evidence only.
  - It lists:
    - the verified articles of each hour with their WordPress post and edit URL, minutes from start, ChatGPT interactions and per-stage times;
    - stage p50/p90 and retries in the window;
    - articles stopped or failed in the window;
    - logged pauses, ChatGPT limits, and the app/Node/worker/extension versions;
    - the PASS / FAIL / SUSPENDED / NO_WORK verdict.
  - It is saved as Markdown in `data/reports/`, and the exit code is 0 only on PASS.
- **Website Control Center** (upgrade 14; `src/lib/website-control.ts`, `/website-control`):
  - **One grid**: every website with language, time zone, WordPress session, measured health (M14), categories and default category, editor, internal-link line and index size, image template, prompt overrides, writer rules, Rank Math mode/target, workflow, Search Console property, publishing permission and article counts (incl. verified in 7 days).
  - **Per-site controls** (validated, audited `website.controls`):
    - **Pause/Resume** — the dispatcher starts no new articles for a paused site;
    - **Priority** (−10…10);
    - **Max in progress** (0 = no limit) — the dispatcher's per-site quota.
  - **Check all sessions** queues one session test per active site (never two at once for a site).
  - **Copy safe settings** (audited):
    - copied: overrides, writer rules, the Rank Math target, and the image design without the source's logo and fixed photos;
    - between sites of the same language only: the internal-link line and prompt overrides (skipped with the reason otherwise);
    - never copied: URLs, the WordPress profile, categories, publishing permission, the Search Console property and pause/priority.
  - **Isolation tests**: the same WordPress category ID on three sites — a task cannot use another site's category; publishing permission on one site stays off on the others; German/English text never crosses.
- **Recovery Center**: stalled articles (running, no update for 30+ minutes) get **Resume from <stage>**, continuing from the saved checkpoint without resetting finished stages. Open incidents already offered resume/retry (M2).
- **Search intent and SEO brief** (upgrade 04, the part that was missing; `src/lib/seo/intent.ts`, article SEO tab):
  - **Intent**: deterministic EN/DE rules classify each keyword as biography, family/relationship, net worth estimate, explainer, comparison or how-to, with the reason and a confidence.
    - Two person names → relationship.
    - Surnames such as “Mann” do not count as family words.
  - **Brief**: sections to cover in the article language, title/meta guidance, the FAQ focus, and the keyword guideline (a density guideline, “never repeat it unnaturally”). For net worth, figures are marked as estimates.
    - Stored when the task is created (`ArticleTask.seoBrief`).
    - Editable on the SEO tab (validated, audited `task.seo-brief`), with a reset to the suggestion.
  - **Use**: appended to the LONG_ARTICLE / ARTICLE prompt unless the template places `{{seo_brief}}` itself.
    - Setting “Add the SEO brief to writing prompts”, default on.
    - Saved prompts are not changed.
  - **Check**: an `info` SEO check shows which brief sections appear as headings. It never changes the score, and the gate ignores info checks.
- Production metrics carry the app version (per-release stage baselines on the Productivity page).
- Sidebar: no “soon” pages are left.

**Commands run**
```
bash scripts/dev-create-migration.sh article_seo_brief     # ALTER TABLE ArticleTask ADD COLUMN seoBrief (no rebuild)
npx tsc --noEmit                                           # 0 errors
npx vitest run                                             # 37 files, 254 tests (new: measurement + report 7, Website
                                                           # Control 4, benchmark report 2, search intent / SEO brief 5)
npx vitest run --config vitest.integration.config.ts <file>  # 9 files, 54 tests: 8 files passed on the first attempt;
                                                           # extension 14/15 (see below), 15/15 after the harness fix
npm run build                                              # compiled
npm run setup + seed + npm run start:all  # UI smoke on a throwaway data dir (see below)
npm run audit:a11y                                         # 58/58 page+theme combinations, no violations (now incl.
                                                           # /productivity and /website-control)
npm run benchmark:report  (smoke data dir)                 # Markdown report saved to data/reports/, verdict FAIL for the
                                                           # seeded 2 + 3 drafts, exit code 1
WP_E2E_ADMIN_URL=… npm run test:e2e:wordpress              # final: 11/11 on WordPress 6.7-alpha and 11/11 on 6.5.5 (fresh databases;
                                                           # two earlier runs hit test-harness races, see below)
```
- **Extension integration, first run**: one test failed before any prompt was sent. Playwright reported the extension's service worker before its `chrome.storage` API was bound (“Cannot read properties of undefined (reading 'local')” while pairing). This is a startup race in the test helper, not in the app. The helper now waits up to 15 s for the API; the whole file then passed 15/15.
- **Real WordPress e2e, three runs.** Both failures were races in the test harness; no app code changed.
  1. **6.7: 0/11 (all skipped); 6.5: 11/11.** The setup failed with `LOGIN_REQUIRED`.
     - The PHP built-in server is single-threaded. A `wp-cron` loopback held it for 35 s, so the login page appeared late.
     - The test's simulated owner checked for the login page once, after 1.5 s, and gave up. Nobody typed until the 90 s login window closed; the PHP log shows no login POST.
     - Fix: the simulated owner now waits for `wp-login.php`.
  2. **6.7: 10/11; 6.5: 11/11.** The “session expired” test timed out after 60 s.
     - The test runs as soon as the admin bar exists, which is before the footer scripts load. Its `wp.heartbeat.connectNow()` therefore did nothing.
     - The next regular dashboard heartbeat came 58 s later, too late for the test's 60 s wait.
     - Fix: the test waits for `heartbeat.js` and page load before dropping the cookies.
  3. **Final, fresh databases: 6.7 11/11 and 6.5 11/11**, at the commit with both fixes.
- **UI smoke** (Chromium, built app + real worker):
  - **Productivity**:
    - last 15/60/120 min = 1/3/5 verified (4, 3 and 2.5 per hour);
    - target vs actual “FAIL — 2 and 3 verified drafts…” with both windows listed;
    - slowest stage LONG_ARTICLE (p50 6.0 min, p90 7.0 min);
    - by website Celeb News 4 / Promi Welt 2; 6 proof rows;
    - the CSV has 6 rows.
  - **Website Control**: 2 cards; pause → “paused” shown; quota saved; copy EN → DE skipped the internal-link line because the language differs; session tests queued for 2 of 2 sites.
  - **Recovery Center**: “Resume from LONG_ARTICLE” on an article idle for 45 minutes → “Resuming from LONG_ARTICLE.”
  - No console errors.

  The first seed gave the idle article a status that does not exist (`GENERATING_ARTICLE`), so the page rightly did not list it. Corrected in the seed (`WRITING_ARTICLE`); no app change.

**Benchmark: NOT RUN.** The owner-authorized 2-hour live benchmark (6 verified drafts in each consecutive hour) needs the owner's signed-in ChatGPT, the paired extension and real WordPress sites. None of these exist in this container.
- No PASS or FAIL is claimed for the real target.
- The tooling to measure it is built and tested: the Productivity page and `npm run benchmark:report`.
- RELEASE_CHECKLIST §4 says how to run it and where to record the result.

**Not verified here**
- Real throughput, real stage timings, ChatGPT 429 behaviour and Chrome health under load; all figures above come from seeded or scripted runs.
- How well the intent rules match real keywords, and whether the appended brief improves real ChatGPT articles.
- Chrome memory/health as a signal for the adaptive slots: not measured. Slots adapt to ChatGPT 429s, as since M2.

## After M16 — first run on the owner's PC: TITLES stopped as “uncertain” (fixed; extension 3.1.1)

**Reported by the owner** (Windows, Node 26.12.0, Google Chrome; console output pasted into the session):
- `npm install`, `npm run setup` (15 migrations, 14 prompts, Chrome and Edge found), `npm run build` and `npm run start:all` worked.
- Automation Chrome launched and extension 3.1.0 connected.
- On a German site, the owner signed in to WordPress in the visible window. The app then detected Gutenberg, synced 9 categories and reported the session ACTIVE with Rank Math detected.
- The first Single Article stopped right after the TITLES prompt was sent. It went to **Needs review** with “UNCERTAIN: The app recorded this prompt as sent, but it is not visible in this conversation”.
- The article's **Retry** did not help (see below).

**Cause 1 — the extension gave up on a reloaded page too early.** Reproduced here.
- When the ChatGPT page reloads during a job, the extension restarts the job and first looks for the prompt it already sent, so it never sends it twice.
- It looked once, as soon as the composer appeared. The real ChatGPT shows the composer before the conversation's turns, so the prompt was not there yet.
- The fake ChatGPT now has an option that renders the turns 6 s after the composer. With the old extension, the new test fails with the owner's exact error. With 3.1.1 the extension keeps looking for up to 30 s, finds the prompt and recovers the answer; the fake counts one send.
- Why the page reloaded on the owner's PC is **not known yet**. The failure snapshot from Diagnostics was requested.

**Cause 2 — Retry after an uncertain prompt sent nothing.** Retry reset the stage to the same operation, which found the same uncertain prompt and stopped for review again; a new unit test failed this way. Retry is now the owner's decision to send again:
- the uncertain prompt is kept as history (SUPERSEDED);
- its Recovery Center incident is resolved;
- a fresh prompt is sent once.

**Also (test only)**: the backoff assertion in `tests/unit/engine.test.ts` compared with the current time and failed once on a loaded machine. It now measures from the failure.

**Commands run**
```
npx tsc --noEmit                                           # 0 errors
npx vitest run                                             # 37 files, 255 tests (new: Retry after an uncertain prompt)
npm run build                                              # compiled
npx vitest run --config vitest.integration.config.ts tests/integration/extension.test.ts -t "slowly rendered"
                                                           # old content.js: fails with “UNCERTAIN: The app recorded…”
                                                           # (reproduces the owner's error); with the fix: passes
npx vitest run --config vitest.integration.config.ts tests/integration/extension.test.ts   # 16/16 (15 earlier
                                                           # + the new slow-render test), first attempt
```

**Not verified here**
- The fix against the real ChatGPT on the owner's PC.
- What reloaded the ChatGPT page during the TITLES job.

### Second report: TITLES stopped again with 3.1.1 (extension 3.1.2)

**Reported by the owner** (screenshots):
- Retry worked: the uncertain prompt was superseded and a fresh one (`…:TITLES:a1:s1`) was sent.
- In ChatGPT, both prompts and both complete answers (with “Recommended Title:”) were visible, in two conversations.
- The task stopped again with the same UNCERTAIN message.

So the restarted job did not recognise its own prompt even though ChatGPT had answered it. Two things are **not known**, because this container cannot open the real ChatGPT:
- what restarts the job on the owner's PC;
- what exactly differs on the real page.

3.1.2 makes the recovery tolerant of the likely differences and reports the rest. Each change is tested on the fake page; three of the new tests fail with 3.1.1 with the owner's error.
- **Each turn counted once.** The adapter's selectors are alternatives, but a turn wrapped as `<article data-turn="user">` around `<div data-message-author-role="user">` matches two of them. Every turn then counted twice, and turn indexes could point at the wrong turn. The extension now keeps the innermost match, in page order.
  - Regression test: with nested markup, a follow-up prompt in the same conversation gets its own answer. It passes with 3.1.1 too, so it only guards against regressions.
- **Looser matching, only with evidence.** When the app has recorded that it sent this prompt, two more matches count:
  - the same text ignoring whitespace, quote and dash variants and Unicode compatibility forms;
  - the last user turn starting with the prompt's first 200 such characters, as when a long prompt is shown shortened.

  Without that record only exact matches count, as before. Test: nested markup, a long prompt shown shortened, page reloaded (fails with 3.1.1).
- **Reload into a new chat.** The extension opens the recorded conversation once and recovers the answer. The server now keeps the recorded conversation when a later progress report has none. Test (fails with 3.1.1).
- **Lost connection to the extension's background.** If Chrome restarts the background service worker, the page reconnects instead of silently dropping progress and the finished answer. The record of a finished job is always removed, so it is never resumed.
- **Clearer stop message.** If the prompt is still not found, the message now names what restarted the job (page reload, background restart, or the app offering the job again). It also says what the page showed: path, user turns, answers, lengths and the first difference. Test (fails with 3.1.1).

**Commands run**
```
npx tsc --noEmit                                           # 0 errors
npx vitest run --config vitest.integration.config.ts tests/integration/extension.test.ts -t "<the 4 new tests>"
                                                           # with 3.1.1: 3 failed (UNCERTAIN), the follow-up test passed
                                                           # with 3.1.2: 4 passed
npx vitest run                                             # 37 files, 255 tests
npx vitest run --config vitest.integration.config.ts tests/integration/extension.test.ts   # 20/20, first attempt
npx vitest run --config vitest.integration.config.ts tests/integration/worker-toolchain.test.ts   # 1/1
npm run build                                              # compiled
```

**Not verified here**
- 3.1.2 on the real ChatGPT.
- What restarts the job on the owner's PC; the new stop message will show it if it happens again.

### Third report: “0 user turn(s); 0 answer(s)” — the new ChatGPT layout (extension 3.1.3)

**Reported by the owner.** The detailed stop message from 3.1.2 read: “restarted after: the ChatGPT page reloaded; page /c/6ad13db5-…; 0 user turn(s); 0 answer(s)”. The ChatGPT window showed the prompt and the complete answer on that page, and the owner's sidebar showed Scheduled / Library / Plugins / Explore.

**Cause.** The extension found the composer, Send and Stop buttons, but no messages at all on the owner's page.
- Developer reports from September 2026 describe a new ChatGPT “Chat / Work” layout, rolled out per account. It drops the `data-message-author-role`, `conversation-turn` and `.markdown` markers this adapter relied on.
  - [steipete/oracle#517](https://github.com/steipete/oracle/issues/517)
  - [chetwerikoff/orchestrator-pack#2171](https://github.com/chetwerikoff/orchestrator-pack/issues/2171)
- Instead the turns carry:
  - `data-turn-key` on each turn;
  - `data-content-search-unit-key="…:user"` / `"…:assistant"` on the user and assistant units;
  - `data-user-message-bubble` around the prompt text;
  - `data-markdown-text-style="assistant-message"` around the answer;
  - a composer in `form[data-chatgpt-composer]`.
- These markers come from third-party reports, **not from the owner's page**. This container cannot open the real ChatGPT (HTTP 403, Cloudflare check).

**Changes (3.1.3)**
- **New selectors.** The new layout's markers are added as alternatives: user, assistant, turn, answer text, composer and Send. The old ones stay, and a turn matched by several selectors counts once (innermost match, from 3.1.2).
- **Self-explaining stop message.** If no user turn is found, the message and the Diagnostics snapshot now list:
  - which layout markers the page has (counts);
  - where the prompt's first words sit in the page: tag and data-attribute names of their ancestors, no text.

  A future layout change will then show its new markers directly.
- **Fake ChatGPT `turnMarkup: 'units'`**, rendering that layout. New tests:
  - one prompt gives one complete answer (headings and a table converted, the Copy control's text not included);
  - a reload recovers the answer, sent once;
  - a follow-up in the same conversation gets its own answer.
- **Reproduced.** With the 3.1.2 adapter, the reload test fails with the owner's exact message (“restarted after: the ChatGPT page reloaded; page /c/…; 0 user turn(s)”).

**Commands run**
```
npx vitest run --config vitest.integration.config.ts tests/integration/extension.test.ts -t "Chat/Work layout|really gone"
                                                           # 4 passed (3.1.3)
same reload test with the 3.1.2 adapter                    # failed: UNCERTAIN … 0 user turn(s) (reproduces the report)
npx tsc --noEmit                                           # 0 errors
npx vitest run                                             # 37 files, 255 tests
npx vitest run --config vitest.integration.config.ts tests/integration/extension.test.ts   # 23/23, first attempt
npm run build                                              # compiled
```

**Not verified here**
- 3.1.3 on the owner's real ChatGPT page. The new layout's markers come from third-party reports.
- **Citation chips inside answers** (the owner's screenshot shows a “BUNTE” source chip in a title option): their markup in the new layout is not known. Their text may end up in the saved answer until it is known.
- What reloads the ChatGPT page during a job on the owner's PC. A reload is now recovered from.

### Fourth report: TITLES → FINAL_ARTICLE worked; FAQS failed (extension 3.1.4)

**Reported by the owner** (screenshots), with 3.1.3:
- TITLES, RESEARCH, LONG_ARTICLE (18,494 characters) and FINAL_ARTICLE (8,927 characters) completed.
- FAQS failed after 3 attempts: “Only 0 of 5 FAQs could be parsed.”
- ChatGPT's answer was right: five “QUESTION: … / ANSWER: …” pairs, each pair on two lines.
- The logs show the same 1,015-character answer saved three times, twice “recovered after interruption”.

**Cause 1 — line breaks lost.**
- The extension's HTML → Markdown conversion collapsed all whitespace inside text.
- In the Chat/Work layout, a pair's two lines are most likely one paragraph whose line break is a newline kept by CSS (`white-space: pre-wrap`), not a `<br>`. This is inferred from the screenshot and the failure; the owner's page was not inspected.
- So every pair arrived as “QUESTION: … ANSWER: …” on one line, and the parser needs ANSWER on its own line.

**Cause 2 — retries reused the rejected answer.**
- A rejected answer makes the stage retry under a new attempt number. That attempt was not marked fresh, so the extension found the identical FAQ prompt as the conversation's last turn and “recovered” its answer — the rejected one — instead of asking again.
- Unit test: it fails on the old code (`fresh` false) and passes now.

**Changes**
- **Extension 3.1.4** keeps a text's newlines wherever the page shows them as line breaks (computed `white-space` pre / pre-wrap / pre-line / break-spaces) and collapses other whitespace as before.
  - The fake renders such paragraphs with `softBreaks`.
  - New integration test: five FAQ pairs arrive line by line and all parse. With the 3.1.3 adapter it fails with the pairs on one line, as in the owner's run.
- **FAQ parser** also accepts “QUESTION: … ANSWER: …” on one line, but only with the upper-case labels the prompt asks for (also FRAGE/ANTWORT). Prose such as “the question: …” is never split. Unit test.
- **Fresh retries:** after a REJECTED or SUPERSEDED answer for a stage, every later prompt for that stage is sent fresh; it is never recovered from the page.
- **Tab discarding:** the automation tabs are marked not auto-discardable, so Chrome's memory saver cannot unload a page during a job. What reloaded the page on the owner's PC is still unknown, and this is a precaution, not a proven fix.

**Commands run**
```
npx vitest run tests/unit/content.test.ts tests/unit/engine.test.ts   # new tests failed first (0 FAQs; fresh false), pass now
npx vitest run --config vitest.integration.config.ts tests/integration/extension.test.ts -t "line breaks the page shows"
                                                           # 3.1.3 adapter: failed (pairs on one line); 3.1.4: passed
npx tsc --noEmit                                           # 0 errors
npx vitest run                                             # 37 files, 257 tests
npx vitest run --config vitest.integration.config.ts tests/integration/extension.test.ts   # 24/24, first attempt
npm run build                                              # compiled
```

**Not verified here**
- 3.1.4 on the owner's page.
- The exact CSS of the new layout's answer paragraphs (inferred).
- Stages saved earlier with 3.1.3 may have lost line breaks inside paragraphs. That is harmless for article prose and tables; the saved RESEARCH notes were not checked.

### Fifth report: first live article reached WordPress (draft #7479); slow QUICK_BIO, Rank Math “0”, report download (extension 3.1.5)

**Reported by the owner** (screenshots and console output), with 3.1.4:
- The article went through every stage. WordPress draft #7479 was created and verified as a draft.
- The article stopped at **Needs review** with four reasons:
  - three unsupported family/relationship claims from the research evidence;
  - “Rank Math score 0 is below the target 75 after 0 correction round(s)”.
- **QUICK_BIO took 11.2 min:** “No complete answer within 600s → retry-reconcile”, then the answer was “recovered after interruption” a minute later.
- **EXTERNAL_LINKS took 6.1 min**, also “recovered after interruption”.
- The owner asked how to send the full details of an article.

**Cause 1 — the answer was looked up by position.**
- The extension counted the user turns on the page before sending and then waited for the answer after turn number N.
- Long ChatGPT conversations keep only their last turns in the page. After the long LONG_ARTICLE and FINAL_ARTICLE answers, turn N was not the new prompt, so the answer was never found until the job timed out.
- After the restart, the prompt was found by its text and the answer recovered at once.
- The fake ChatGPT can now keep only the last N turns in the page (`virtualize`). New test: three prompts in one long conversation. The current extension stalled on the second prompt (“Timed out waiting for ChatGPT response”), like the owner's QUICK_BIO.
- **3.1.5** finds the user turn of the prompt it just sent by its text and by a turn key that was not on the page before sending (search-unit key, message id or turn test id), never by position alone.

**Cause 2 — Rank Math's pre-analysis 0 was taken as the score.**
- Rank Math reports 0 (in its data store and its panel) until it has analysed the content. The reader accepted three equal reads of 0 as the score.
- Now 0 means “not analysed yet”. After 3 s of zeros the Rank Math panel is opened, and only a positive score that holds for three reads is a result.
- If Rank Math shows only 0 during the whole check, no score is claimed. The review reason then says so: “Rank Math showed 0 / 100 for the whole check …”.
- The fake WordPress can now simulate this (`rankMathPending`). Two new tests:
  - with the old reader, the delayed-score test fails with score 0, as in the owner's run; with the new reader it gets the real score;
  - a Rank Math that never analyses claims no score and gives the new reason.
- **Not verified on the owner's site:** whether their Rank Math analyses in the automated editor at all. If it never does, the draft will now say “not verified” instead of “0”.

**New — article report.** The article page has a **Report** button. It downloads one JSON file with everything about that article, for support. Strings pass through the diagnostic bundle's redaction. Unit test. The file holds:
- the task and its review reasons, every stage with its prompt and output, and every ChatGPT exchange (prompt, answer, status, recovered);
- the quality reports, SEO reports and the research evidence;
- internal-link decisions, WordPress / Rank Math verification, recovery incidents and the article's logs.

**Not investigated yet.** The three “unsupported family/relationship claim” reasons quote sentences that read like research commentary in the article: “Der geplante Titel … ist durch die Recherche eindeutig gedeckt”, “Diese Quellen reichen aus …”. Where they came from needs the article's report.

**Commands run**
```
npx vitest run --config vitest.integration.config.ts tests/integration/extension.test.ts -t "only the last turns in the page"
                                                           # 3.1.4: timed out on the second prompt; 3.1.5: passed
npx vitest run --config vitest.integration.config.ts tests/integration/wordpress-drafts.test.ts -t "Rank Math still at 0|never analyses"
                                                           # old reader: score 0 (fails); new: real score / no score + reason
npx vitest run tests/unit/article-report.test.ts           # 1 passed
npx tsc --noEmit                                           # 0 errors
npx vitest run                                             # 38 files, 258 tests
npx vitest run --config vitest.integration.config.ts tests/integration/extension.test.ts          # 25/25
npx vitest run --config vitest.integration.config.ts tests/integration/wordpress-drafts.test.ts   # 10/10
npx vitest run --config vitest.integration.config.ts tests/integration/wordpress-session.test.ts  # 6/6
npm run build                                              # compiled
```

### Sixth report: the article report of draft #7479 — research-evidence false alarms, no images, bold links

**What the owner's report file shows** (`article-report-gloria-krass.json`, from the new Report button):
- **Timings:** TITLES 49 s, RESEARCH 3.8 min, LONG_ARTICLE 2.8 min, FINAL_ARTICLE 78 s, FAQS 46 s, HUMANIZE 64 s. QUICK_BIO 11.2 min and EXTERNAL_LINKS 6.1 min were before 3.1.5.
- **Research sentences were not in the article.** The sentences quoted in two of the four review reasons (“Der geplante Titel … ist durch die Recherche eindeutig gedeckt”, “Diese Quellen reichen aus …”) appear **only in the research notes**; neither the body nor the assembled article contains them.
  - The research checker had taken this editorial commentary as family claims.
  - It matched them to an article paragraph that says Gloria Krass is Sascha Hehn's wife.
  - The warning then quoted the research sentence, not the article's.
- **Only 1 of 12 sources was used** (joyn.de); 10 were “off-topic”.
  - 6 were “about a different Gloria Krass”: the agency's own site and contact page, the XING profile, BUNTE and BILD. The “same person” check required one of the four secondary keywords as a whole phrase (“gloria krass alter”, “gloria krass kinder”, “sascha hehn gloria krass”, “gloria krass wikipedia”), and pages almost never contain SEO phrases verbatim.
  - 4 “did not mention Gloria Krass” in the fetched text. One of them, t-online 2015, names only “Gloria”. RTL and GALA may serve consent pages to automated fetches; the app does not get around those.
- **Images: none.** “Photo search unavailable: DNS lookup failed for commons.wikimedia.org”. The owner's PC returned no DNS address for Wikimedia Commons, while the other sites in the same run resolved. This must be checked on the owner's network.
- **Rank Math 0:** the pre-analysis zero fixed in 3.1.5.

**Changes**
- **“Same person” context:** taken from what each secondary keyword adds to the name, without generic SEO words (age, children, Wikipedia, wife, …). “Sascha Hehn Gloria Krass” gives “sascha hehn”; “Gloria Krass Alter” gives nothing.
  - Added the occupations film agent (DE/EN) and entrepreneur (DE/EN).
  - A namesake still never counts.
  - Unit test with the live run's keywords; a namesake page is still refused.
- **Editorial commentary is not a claim:** sentences about the planned title, the article to be written or the sources' adequacy are skipped. Unit test with the live run's sentences.
- **Clearer warning:** an unsupported-claim warning now quotes the **article's** paragraph and then the research note it was matched to.
- **Bold links (owner request; not in the spec):** a new setting, Settings → Content → Bold links, on by default. It wraps the text of every link in the assembled article in `<strong>`: source links, contextual internal links and the read-more line. Links that are already bold are left alone, and running it twice changes nothing. Unit test.

**Commands run**
```
npx vitest run tests/unit/research-claims.test.ts tests/unit/research-ledger.test.ts tests/unit/content.test.ts
                                                           # new tests failed first, all pass now
npx tsc --noEmit                                           # 0 errors
npx vitest run                                             # 38 files, 261 tests
npx vitest run --config vitest.integration.config.ts <each file>   # all 10 files pass. links.test.ts first failed 1/5:
                                                           # it expected link text without <strong>; expectations
                                                           # updated for bold links (on by default), then 5/5
npm run build                                              # compiled
```
Not re-run here: the real-WordPress e2e. Its one link assertion (`<a href="…"`, the start of the tag) still holds with bold links.

**Not verified here**
- The new same-person rule on the real pages: the fetched page texts are not in the report.
- Why commons.wikimedia.org does not resolve on the owner's PC.

**Follow-up (owner question: “images were off, why Wikimedia?”).**
- **Why the photo search ran:** the IMAGES stage runs only when the article's settings have images on. The settings are fixed when the article starts, and this article's settings had images on.
- **Not known from the report:** whether the owner switched off “Missing images → Needs review” rather than “Article images”, or switched images off after this article had started. The report did not include the settings snapshot.
- **Change:** the article report now includes the settings the article ran with (`settingsUsed`) and its form options. Unit test.
- **Image sources, as the spec says:** celebrity articles collect a photo gallery (Wikimedia Commons here) for the site's template; Tigram/general articles generate their images with ChatGPT.

## Owner request: celebrity photos as in the earlier tool (ChatGPT image search gallery; extension 3.2.0)

The owner asked for celebrity images to work as in their earlier tool ([markroger12/automation](https://github.com/markroger12/automation)). I read that tool's `src/worker/pipelines/stages/images.ts`, its `IMAGE_SEARCH_PROMPT` and its extension's `collectGallery`. It worked like this:
- ChatGPT is asked to “search the web for real photos of <name> and show them as an image gallery”.
- The extension opens the gallery, steps through it with “Next” and saves up to 10 large pictures plus the thumbnails.
- Pictures on hosts the extension may not read are reported as links; the app downloads them.
- Small pictures and duplicates are dropped, and the rest go into the featured design and two body images.

**Built the same way here**
- **Setting:** Settings → SEO, links & images → **Celebrity photo source**: ChatGPT image search gallery (default), gallery then Wikimedia Commons, or Commons only. The owner's own uploads always come first.
- **Prompt:** a new editable prompt, **Celebrity — Image search**, with the earlier tool's text. It uses the Quick Bio full name, otherwise the keyword. The prompt count is now 15.
- **Extension 3.2.0:**
  - for a job marked as an image search, after the answer it opens ChatGPT's picture viewer, steps through it, and saves up to 10 large pictures plus the thumbnails it may read (same origin, or ChatGPT's image hosts);
  - every other picture is reported as a link;
  - it adds host permissions for `images.openai.com` and `*.mm.bing.net`, as in the earlier tool.
- **Server:**
  - the completion accepts `imageLinks` (20 at most, http(s) only), stored on the response (migration `chatgpt_response_image_links`, ADD COLUMN);
  - the IMAGES stage downloads the links through the SSRF-safe fetcher (12 MB cap);
  - it skips pictures under 250 px, exact duplicates and near-duplicates, and orders the rest largest first;
  - then the existing photo check (optional), distinct photos per slot, the site template and alt text apply.
- **Images tab:** gallery entries are labelled “ChatGPT image search”.

**Tests**
- **Extension, fake ChatGPT:** the fake now shows a gallery with a viewer for image-search prompts, plus one picture from another site. The extension opens the viewer once, saves the four large pictures (1024×576) and the thumbnails, and reports the other site's picture as a link.
- **Pipeline (scripted ChatGPT):**
  - the image search was asked once, with the person's name;
  - 3 usable photos: two gallery pictures plus the link, downloaded; the 240×135 thumbnail was skipped;
  - FEATURED, BODY1 and BODY2 use distinct photos, and Commons was not asked.
- The existing Commons tests now set the Commons source explicitly.

**Not verified here**
- The real ChatGPT gallery markup: the thumbnails, the viewer (`[role="dialog"]`) and its Next / Close buttons. The selectors follow the earlier tool's extension, which worked against the real ChatGPT of its time.
- Whether the real gallery's pictures are readable by the extension or arrive as links.

**Commands run**
```
bash scripts/dev-create-migration.sh chatgpt_response_image_links   # ALTER TABLE ChatGPTResponse ADD COLUMN imageLinks
npx tsc --noEmit                                           # 0 errors
npx vitest run                                             # 38 files, 261 tests. 4 expectations changed with the
                                                           # feature and were updated:
                                                           # - the Single Article e2e lists one more prompt (IMAGES
                                                           #   photo search); the German-language-line check now
                                                           #   applies to text prompts only (the search is an image
                                                           #   prompt, as in the earlier tool);
                                                           # - the allowed host permissions now include the two
                                                           #   gallery hosts;
                                                           # - the prompt seed counts 15.
npx vitest run --config vitest.integration.config.ts <each file>   # all 10 files pass (extension 26/26, images 8/8)
npm run build                                              # compiled
```

## Owner report: a scrollbar on the Image Template Designer canvas

The owner's screenshot showed a vertical scrollbar beside the canvas while a full-height layer was selected.

**Cause**
- The selection handles are 12 px squares centred on the layer's edge, so they stick out 6 px.
- When the selected layer touches the bottom or right edge of the canvas, the handles overflowed the frame (`overflow: auto`) and Chrome showed a scrollbar.
- Separately, “Fit” sized the canvas by width only, so on a wide but short window the canvas could be taller than the frame (75vh).

**Fix** (`app/(dashboard)/image-templates/designer.tsx`)
- The frame has 8 px of padding around the canvas, so edge handles stay inside it.
- “Fit” now fits both width and height, also on a window resize, and centres the canvas.
- In “Fit” the frame never scrolls. Zoomed in, it scrolls as before.

**Reproduced first, in a real browser (Playwright Chromium against `next dev`)**
- The check ran against a migrated scratch copy of the local database; `data/` was not touched.
- At 1280×900, 1366×768, 1600×700 and 1920×1080 it selects each layer of the default template and measures the frame.
- Before the fix, selecting the photo or the bottom band (both touch an edge) gave `scrollHeight 332 > clientHeight 326` and a scrollbar: 8 failures.
- After the fix, the same check plus a 1920×650 window passes:
  - no overflow for any selection, and the whole canvas is inside the frame;
  - dragging a layer 50 px moves it 51 px, so pointer mapping is unchanged;
  - zoomed in, the frame still scrolls.
- The check was a script in the session scratchpad. No designer UI test exists in the repository, so none was added.

**Commands run**
```
DATABASE_URL=file:<scratch copy> npx prisma migrate deploy   # scratch copy only
DATABASE_URL=file:<scratch copy> npx next dev -p 3123         # + Playwright check: FAIL 8 before, PASS after
npx tsc --noEmit                                             # 0 errors
npx vitest run                                               # 38 files, 261 tests pass
npm run build                                                # compiled
```

## Owner report: a Polotno design imported wrongly

The owner imported their Polotno Studio design: a white page, a black and blue divider bar in the middle, blue right triangles in the top-left and bottom-right corners, and their “Teche Flux” logo embedded as a picture. The designer showed it wrongly:
- a dark page instead of the white one;
- squares instead of triangles;
- the bottom-right triangles missing;
- the logo turned into “Photo 1”.

**Causes** (`src/lib/image-template.ts`)
- **Background:** named colours such as `white` were refused, so the page fell back to the dark default.
- **Rotation:** Polotno rotates an element around its top-left corner (confirmed in Polotno's own HTML/SVG export: `transform-origin: top left`). Layers here rotate around their centre, so rotated elements landed elsewhere. The triangle rotated 180° about (1920, 1080) ended up off the canvas.
- **Figures:** every `figure` became a rectangle, whatever its `subType`, including circles.
- **Pictures:** every image became a photo slot, including a picture embedded in the file (the logo).
- **Polotno SVG elements:** they carry their SVG as a `data:` URL in `src`. The importer only read an inline `svg` string, so these were never imported.
- **SVG sanitizer:** it wrote names in lower case (`viewbox`, `lineargradient`, `clippath`). SVG is case-sensitive, so browsers and librsvg ignored them: viewBox scaling and gradients were lost on every SVG layer.

**Fix**
- **Colours:** common named colours are mapped to hex, and a page without a colour is white.
- **Rotation:** each element is moved so that, rotating around its centre, it lands exactly where Polotno shows it.
- **Groups:** groups are flattened.
- **Figures:**
  - rect and circle keep their type;
  - triangle, right triangle, diamond, pentagon, hexagon, star and cross become an SVG path, using Polotno's own geometry for the right triangle (`M 0 0 L w 0 L 0 h Z`), which stretches with the layer;
  - other figures are drawn as rectangles, with a note.
- **Embedded pictures:** pictures embedded as `data:` URLs (png, jpeg, webp, gif), including a `data:` page background, stay part of the design.
  - The designer decodes them (not fetched, because the CSP refuses `data:` fetches), applies Polotno's crop if any, and stores them in the site's template library through the existing upload route, which checks them with sharp.
  - They become fixed photos.
  - An image named like “photo” stays a photo slot. Image links are still never fetched and become photo slots.
- **Photo slots:** a design with no photo place gets photo slots behind it.
  - A full-height narrow bar near the centre is read as a divider, giving two slots, one on each side of it.
  - Otherwise one slot covers the canvas.
  - A note says so, and the slots can be moved or deleted.
- **SVG elements:** Polotno SVG `data:` URLs are decoded, `colorsReplace` is applied, and the result is sanitized.
- **SVG sanitizer:**
  - writes canonical names (`viewBox`, `linearGradient`, `clipPath`, …);
  - allows `preserveAspectRatio`;
  - adds the SVG namespace (an `<img>` needs it).
- **SVG drawing:** an SVG with `preserveAspectRatio="none"` stretches with its layer in the renderer and the designer.

**Tests**
- `tests/unit/images.test.ts`:
  - a new test imports the owner's design, with the same coordinates and a 1×1 logo;
  - a new test covers a Polotno SVG `data:` URL and the sanitizer's casing;
  - the existing import test's expectation for a rotated image now uses the top-left pivot.
- On the old importer, all three fail; on the new one, they pass.
- **The owner's real file** (338 KB) went through the importer and the production renderer, giving: a white page, the divider with black edges, both corner triangle pairs, the logo bottom-left, and photos left and right.
- **In Chromium** against `next dev`, on a migrated scratch copy of the database, the designer imported the real file:
  - 9 layers; the logo was stored and shown from `/api/media/…`;
  - the notes were shown;
  - no console errors.

**Not verified:** Polotno's other figures (speech bubble, arrows, cloud, blobs) are drawn as rectangles. Polotno text styling beyond size, weight, colour and alignment is not imported. This file has no text.

**Commands run**
```
npx tsc --noEmit                                                        # 0 errors
npx vitest run                                                          # 38 files, 263 tests pass
npx vitest run --config vitest.integration.config.ts tests/integration/images.test.ts   # 8/8
npm run build                                                           # compiled
```

## Owner report: scrollbars on the article tabs

The tab bar on an article page (Overview … Conversation, 14 tabs) showed a vertical and a horizontal scrollbar.

**Cause** (`src/components/client.tsx`, the shared `Tabs`)
- The bar was a horizontal scroll box (`overflow-x: auto`), which also makes `overflow-y` auto.
- The active tab's underline sits 1 px below the bar (`-mb-px`), so the bar always overflowed by 1 px vertically and showed a vertical scrollbar.
- On narrower windows the 14 tabs did not fit either, so a horizontal scrollbar appeared too.

**Fix:** the tabs wrap onto a second row instead of scrolling. Nothing in the bar scrolls any more.

**Reproduced first** (Playwright Chromium against `next dev`, a migrated scratch copy of the database with one test article)
- Before the fix, at 1600, 1366, 1024 and 390 px wide, the bar was a scroll box with `scrollHeight 38 > clientHeight 37`, and below 1600 px the last tabs were cut off: 4 failures.
- After the fix there is no scroll box at any of these widths and every tab is visible (two rows at 1366 and 1024 px, four at 390 px).

**Commands run**
```
npx tsc --noEmit         # 0 errors
npx vitest run           # 38 files, 263 tests pass
npm run build            # compiled
```

## Owner requests: humanizer in the article's chat; internal link to the previous article

**1. The humanizer opened a new ChatGPT chat for every batch.** The owner wants it to use the chat the article was written in.
- **HUMANIZE stage** (`src/worker/pipelines/humanize.ts`): the batches now go to the article's conversation, one after another. The next batch is sent only after the previous one is answered, because a chat answers one prompt at a time. Before, every batch opened its own new chat, all at once.
- **Humanizer page, source “article”** (`src/lib/humanizer/runs.ts`, `createRunChatGPTRequest`): a run continues in that article's chat, one batch at a time. If that conversation is lost, the remaining batches fall back to new chats. Pasted text still opens new chats.
- **Bug found on the way** (`src/lib/chatgpt/jobs.ts`, `src/worker/pipeline/context.ts`):
  - Every answer saved its conversation as the article's conversation, including the image search's own new chat (IMAGES runs before HUMANIZE), the photo check and image generation. Later prompts and stage regenerations would therefore have gone to the picture chat.
  - A stage's own new chat is now marked `sideChat`. It never replaces the article's conversation, and losing it does not clear the article's conversation either.
  - A conversation switch after a lost chat still moves the article to the new chat.

**2. The last-line internal link did not point to the previous article.**
- The report (`article-report-sascha-hehn-kinder.json`) shows the line “Das könnte Ihnen gefallen:” linked the most related published post (“Sebastian Ströbel Kinder”).
- The owner's earlier tool (`src/worker/pipelines/stages/internal-link.ts` in `markroger12/automation`) always linked the previous article it wrote for the same website.
- **New setting** (Settings → SEO, links & images): **Internal link line target**, with two options:
  - *Previous article of this website* (default, as in the earlier tool);
  - *Most related published post* (the previous behaviour).
- **Which article is “previous”:** the previous keyword of the same workflow, otherwise the latest earlier article of the same website (not failed or cancelled).
- **Which address is linked:**
  - its published post from the internal-link index, checked as reachable;
  - else, if it is a draft, its planned `/<slug>/` address. This is predicted only when the site's indexed posts use plain `/<slug>/` addresses (promizeiten.de does). The Links tab says the link works once that article is published.
  - If nothing fits, the line falls back to the most related post, with a note.
- Contextual links are unchanged. In this report, the related posts had no natural phrase in the body, so none were placed.

**Tests** (each fails on the old code and passes on the new)
- `tests/unit/humanize-stage.test.ts`: the HUMANIZE batches go to the article's conversation, never two at once. A Humanizer page run on an article does the same.
- `tests/integration/images.test.ts`, ChatGPT image search: the gallery prompt opens its own chat, and every later prompt, including HUMANIZE, stays in the article's chat. The task keeps the article's conversation.
- `tests/integration/links.test.ts`, on fake WordPress: the second article's line links the first article (published) instead of the closely related post. With *Most related*, it links the related post.
- `tests/unit/links.test.ts`: the previous article's post is found by its id or title; a draft gets its planned `/<slug>/` address only on `/<slug>/` sites.
- Test helper: `makeDriver` can report a separate conversation per chat and observe each claimed prompt.

**Not verified here:** live ChatGPT with the batches in the article's chat. The test checks one prompt at a time per chat, but not how the real page behaves with a long conversation.

**Commands run**
```
npx tsc --noEmit                                                     # 0 errors
npx vitest run                                                       # 38 files, 267 tests pass
npx vitest run --config vitest.integration.config.ts <each file>     # all 10 files pass (content-refresh 5,
                                                                     # extension 26, images 8, links 6, migration 1,
                                                                     # wordpress-drafts 10, wordpress-session 6,
                                                                     # worker-toolchain 1, workflow-publish 6)
npm run build                                                        # compiled
```

## Owner request: Automation Chrome opens when an article is queued and closes when the queue is done

Before, the ChatGPT Chrome (Automation Chrome, profile `data/chatgpt-chrome`) opened only from the “Open Automation Chrome” button.

**New worker loop** (`src/worker/chrome-autostart.ts`, every 10 s; two switches in Settings → Browser, both on by default)
- **Open:** Chrome opens when an article is queued or a ChatGPT prompt waits, the extension is not connected, and Automation Chrome is not running.
  - It uses the same launch as the button.
  - It tries at most once every 3 minutes, so a Chrome that cannot start does not open window after window.
  - A Chrome that is running, or locked by another host, is left alone.
- **Close:** once nothing is left for 2 minutes, the Chrome the worker opened is closed. “Nothing left” means no queued or running article, no Humanizer run, and no waiting or active ChatGPT prompt. A new article during those 2 minutes keeps it open.
  - **How it closes** (`closeAutomationChrome`): a normal close request, never a forced kill, because a forced kill can lose the ChatGPT sign-in that Chrome has not written to disk yet. On Windows this is `taskkill /PID <pid>` without `/F`; elsewhere it is SIGTERM.
  - **Only that Chrome:** the PID is checked to still be that Chrome before closing (`tasklist` image name on Windows; on Linux and macOS, the command line contains the profile folder), so a reused PID is never touched.
  - **Owner's Chrome is never closed:** a Chrome the owner opened (button or by hand) is not closed.
  - **State:** the PID of the Chrome the worker opened is kept in `data/chatgpt-chrome-auto.json`, so a worker restart still closes it. If the owner closes it while work remains, the worker forgets it and reopens it after the cooldown.

**Tests:** `tests/unit/chrome-autostart.test.ts`, 6 tests:
- open, then close after 2 idle minutes;
- a new article keeps it open;
- the owner's Chrome is never closed, and one the owner closed is forgotten;
- the switches, a connected extension and a failing launch;
- the real queue counts.
- On Linux, a real child process stands in for Chrome: only the process carrying the profile folder receives SIGTERM, and another process is left alone.

**Not verified here:** the Windows path (`taskkill` without `/F` closing Chrome's windows normally) and a real Chrome on the owner's PC.

**Commands run**
```
npx tsc --noEmit                                                       # 0 errors
npx vitest run                                                         # 39 files, 273 tests pass
npx vitest run --config vitest.integration.config.ts tests/integration/worker-toolchain.test.ts tests/integration/extension.test.ts   # 27/27
npm run build                                                          # compiled
```

## Owner report: Resume did nothing on a task paused for a ChatGPT usage limit

The owner's screenshot showed QUICK_BIO paused with “ChatGPT usage limit / rate limit — waiting until 6:15:39 AM”. Pressing Resume changed nothing.

**Cause**
- The extension reported ChatGPT's usage-limit notice (`USAGE_LIMIT`), so the app set the account-wide wait (`chatgpt.rate`, `backoffUntil`) and paused the task.
- Resume woke the article and its prompt, but every claim of a ChatGPT job is refused while that wait lasts. Nothing could happen until 6:15.

**Fix**
- **Resume means “try now”:** Resume on a task paused for a usage limit ends the wait (`clearBackoff`), puts the task back in the queue (“Resumed by you: trying ChatGPT again now.”) and logs that the wait was skipped. The prompt is claimed at once.
- **Next wait is longer:** the backoff step is kept. If ChatGPT is still limited, the extension reports it again and the next wait is longer, not shorter.
- **The task's hint now says:** “Resumes automatically after HH:MM, or press Resume to try ChatGPT now.”
- **Without Resume** the task still resumes by itself when the window passes, as before.

**Test:** `tests/unit/resume-usage-limit.test.ts`.
- After a `USAGE_LIMIT`, claims are refused.
- After Resume, the wait is gone and the same prompt is claimed.
- On the old code it fails: the wait was still set after Resume.

**Not verified here:** what ChatGPT showed on the owner's page. The notice text is stored with the failed prompt, and the article report shows it.

**Commands run**
```
npx tsc --noEmit                    # 0 errors
npx vitest run                      # 40 files, 274 tests pass
npx vitest run --config vitest.integration.config.ts tests/integration/{extension,workflow-publish,wordpress-drafts}.test.ts   # 26, 6, 10 pass
npm run build                       # compiled
```

## Owner report: external links are generated but never placed in the article

The owner's screenshot shows the EXTERNAL_LINKS answer.
- ChatGPT (with browsing) now returns every address as a link.
- The extension turns links into markdown, so each line reads `LINK: NOS | [https://nos.nl/…](https://nos.nl/…?utm_source=chatgpt.com)`.
- Sometimes the address is on the line after `LINK: Der Guardian |`.

**Cause** (`parseLinkCandidates`, `src/lib/links/verify.ts`)
- The parser accepted only `LINK: phrase | <plain URL>` at the end of the line, so every markdown line, and every line whose address was on the next line, was dropped.
- With nothing accepted from news or other sites, the “Wikipedia ≤ half” rule then left no link at all.

**Fix**
- **Address forms:** the parser reads a markdown link's target (also with `(…)` inside, as in Wikipedia's `X_(Band)`), `<url>` and plain URLs.
- **Next line:** it takes the address from the next line(s) when the `LINK:` line has none.
- **Clean addresses:** tracking parameters (`utm_*`, e.g. `utm_source=chatgpt.com`) are removed (`stripTracking`, new pure module `src/lib/links/url.ts`), so the article links the clean address.
- **Trailing `)`:** it is kept only when it closes a `(` in the URL.
- **Research notes:** the same cleaning applies to cited URLs in research notes (claims, ledger, service). A markdown link there names the same source twice, and it is now one citation.

**Tests**
- `tests/unit/links.test.ts`: the owner's answer lines (Guardian on the next line, NOS, BBC Sport), a Wikipedia URL with `(Band)` and two utm parameters, a utm parameter after another parameter, and an unbalanced `)`. The old parser read 2 of 6 links, with the tracking left on one.
- `tests/integration/links.test.ts`: the IMDb candidate now arrives as a markdown link with `utm_source=chatgpt.com`, on the next line. On the old parser, no external link was placed (accepted `[]`). Now it is placed with the clean address and no `utm_source` anywhere in the article.

**Commands run**
```
npx tsc --noEmit                    # 0 errors
npx vitest run                      # 40 files, 275 tests pass
npx vitest run --config vitest.integration.config.ts tests/integration/{links,content-refresh,images}.test.ts   # 6, 5, 8 pass
npm run build                       # compiled
```

## Owner requests: dropdowns and date fields in the theme; “Approve selected” on the queue

**Dropdowns** (“All writers” etc.; the owner asked for every dropdown)
- **Before:** the open list showed white text on a light-blue highlight in dark mode, which was hard to read.
- **Fix:** `app/globals.css` styles every `<select>` in the app, with nothing changed per page.
  - Options take the theme's colours; the chosen one is indigo with white text.
  - **Chrome 135+** (the owner's browser) gets the customizable select (`appearance: base-select`): the whole list is drawn in the theme, with a hover row, a rotating arrow and one-line labels (a long label is cut, as natively).
  - Other browsers keep the native list, with the option colours.

**Date fields:** the browser's calendar ignores the dark theme and cannot be styled.
- **New component** `src/components/date-picker.tsx`, the app's own calendar:
  - month navigation, today marked, Clear and Today;
  - keyboard: arrows, PageUp/PageDown, Enter, Escape;
  - From/To limits; the same `YYYY-MM-DD` value in local days.
- **Where it replaces `<input type="date">`:** History From/To, and Search Performance first/last day.

**Approve selected** (queue/history bulk bar), `approveWaiting` in `src/lib/tasks/actions.ts`, bulk action `approve`.
- Each selected task gets the approval it is waiting for, as on its article page:
  - **Title approval:** the chosen or recommended title.
  - **Article approval:** the article is approved.
  - **Needs review:** approved despite its review reasons (`overrideQuality`, with the owner's reason; the dialog asks for it only when such a task is selected). A same-site duplicate keyword is allowed instead.
- Other tasks are skipped, with the reason.
- Every approval is audited.

**Also:** “Worker offline” on the queue page failed colour contrast (rose-600). It now uses rose-700, or rose-400 in dark mode. The audit found it here because the worker was not running.

**Checked**
- **Chromium 141 against `next dev`** (scratch copy of the database), dark and light:
  - the writer dropdown opens in the theme and choosing works;
  - form dropdowns on Single Article and Settings stay one line high, and open above when there is no room below;
  - the date picker: keyboard choice, Clear, Escape, no console errors;
  - the Approve dialog.
- `tests/unit/bulk-approve.test.ts`: title, article, review (refused without a reason), duplicate, and skipping a running task; 4 audit entries.
- `npm run audit:a11y` (bundled Chromium): **58/58, no violations**. The first run found the rose-600 contrast, now fixed.

**Commands run**
```
npx tsc --noEmit                                              # 0 errors
npx vitest run                                                # 41 files, 276 tests pass
BROWSER_CHANNEL=chromium npx tsx scripts/a11y-audit.ts http://127.0.0.1:3123   # 58 ok, no serious/critical
npm run build                                                 # compiled
```

## Owner report: RANKMATH stops with “Could not place the complete prompt in the composer as text”, and Retry does not reopen Chrome

**1. The SEO-correction prompt was not placed in ChatGPT's composer** (RANKMATH, 5 times; once “composer did not become ready”).
- **What differs from prompts that work:** during RANKMATH the app sends SEO_CORRECTION with the whole article as markdown. EXTERNAL_LINKS sends the same article and works, but the RANKMATH copy is the finished article, with `[**anchor**](https://…)` links (bold links) and `**bold**`. The issue list was also written as `- ` lines.
- **Suspected cause (not verified on the real page):** a rich-text composer that turns typed markdown links into links. In the fake ChatGPT page (new option `markdownLinks`), such a composer reproduces exactly the owner's error. The humanizer's `{L1}…{/L1}` / `{b}…{/b}` marks are typed exactly in the real composer (HUMANIZE ran in the owner's live run).
- **Fix** (`src/lib/seo/correction.ts`, `src/worker/pipelines/wordpress.ts`):
  - The SEO-correction prompt carries links and bold/italic as those marks (`markRichText`), with a note to keep them, and numbered issues (`1.`) as the humanizer uses.
  - Each link keeps its original tag (URL, attributes, inner bold) and gets it back after the answer (`restoreRichText`).
  - A link ChatGPT drops stays dropped, so the existing correction guard rejects the correction and keeps the article.
  - Braces in the text become look-alikes and cannot forge a mark.
- **Extension 3.2.1:** when a prompt cannot be placed, the stop now says how many characters the composer showed, and where and what the first difference was (or that ChatGPT turned the prompt into a “Pasted text” attachment). The next real occurrence shows the actual cause.

**2. Retry did not bring Chrome back**
- On Retry the task is queued, and the auto-open does not open Chrome while the extension still counts as connected or while Automation Chrome is running.
  - **Connected:** this held for up to 2 minutes after the window closed. It is now 75 s; the extension polls every 30 s.
  - **Running:** Chrome may keep running after its window closes, and then no window comes back.
- **New:** a due ChatGPT prompt that nobody claims for 90 s (no other prompt running, no usage-limit wait) is “stuck”. The worker then opens the Automation Chrome profile again, which opens a ChatGPT window in the running Chrome. This happens once per stuck prompt, at most every 3 minutes.
- **Logs:** when Chrome is not opened for waiting work, Logs say why once: switched off, already running, or locked by another computer.

**Tests**
- `tests/unit/wordpress.test.ts`:
  - the marked prompt has no markdown link, URL or `**`, and the links, bold, italic and braces come back exactly;
  - an answer that drops a link is rejected by the guard.
- `tests/integration/extension.test.ts`:
  - with the fake rich-text composer, the old markdown-link prompt stops with the exact owner message plus the new detail (`… first difference at character N: expected "…[**NOS…"`) and is never sent;
  - the same text with marks is typed exactly and answered.
- `tests/integration/wordpress-drafts.test.ts`: SEO-correction prompts have no markdown links, URLs or `**`, use numbered issues, and carry the marks note. The fake WordPress article has no links, so this run passes on the old code too; the round trip itself is covered by the unit test.
- `tests/unit/chrome-autostart.test.ts`:
  - a stuck prompt with Chrome running opens a window once per prompt;
  - a usage-limit wait or a running prompt is not “stuck”;
  - the reason is logged once.

**Not verified here:** the real ChatGPT composer's behaviour with markdown links, and Windows Chrome opening a window when the profile is already running.

**Commands run**
```
npx tsc --noEmit                                                     # 0 errors
npx vitest run                                                       # 41 files, 280 tests pass
npx vitest run --config vitest.integration.config.ts <each file>     # all 10 pass: content-refresh 5, extension 27,
                                                                     # images 8, links 6, migration 1, wordpress-drafts 10,
                                                                     # wordpress-session 6, worker-toolchain 1, workflow-publish 6
                                                                     # (the first combined run hit the 10-minute command limit
                                                                     # before workflow-publish; it was run again on its own)
npm run build                                                        # compiled
```

## Owner request: live Search Console data, and indexing requested and proven after a workflow publish

The owner created a Google Cloud service account (no billing needed). Previously the app showed only exports the owner imported, so this changes the earlier rule “nothing is fetched from Google” at the owner's request. Only Google's official API is used, with the owner's own service account, and nothing is estimated.

**Connection** (`src/lib/gsc/client.ts`, Search Performance page → “Live data”)
- **Key file:** the owner uploads the service-account JSON key. It is stored in `data/credentials/gsc-service-account.json` (mode 600), and its private key is never returned, logged or reported. The redaction now also removes PEM private keys and `private_key` fields.
- **Login:** a service-account JWT is signed with Node's crypto (RS256, no new dependency) and exchanged for an access token (scope `webmasters`). One token request at a time: the sync's parallel queries share it; this was found in the test, where 6 tokens were requested at first.
- **Test connection** lists the properties the account can see and shows its permission for the website's property.
- **Errors say what to do:** 401/403 → “add <email> in Search Console → Users and permissions with Full”; 429 → quota, tried later; a key Google refuses → upload a new key.

**Live sync** (`src/lib/gsc/sync.ts`; worker loop every 30 s, one website per tick; a sync is due every 2 h, or 30 min after a failure; also “Sync now”)
- **One snapshot per sync** (source `GSC_API`). It replaces the previous live snapshot; imported exports are kept.
  - **DATE:** 16 months (`dataState: all`, fresh days included and marked by Google's `firstIncompleteDate`).
  - **PAGE:** the last 28 days with the 28 days before as the comparison, paged by 25,000 rows, up to 50,000.
  - **QUERY:** the same periods, top 5,000.
  - **HOUR:** the last 3 days (`HOURLY_ALL`); Google says the latest hours are incomplete.
- **The existing analysis works on it:** trends, declining pages, published articles without impressions, and Content Refresh evidence. The 1,000-row export cap no longer applies to live data.
- **Page:** a live badge in the text, the last sync (or its error), and a “Last hours (live)” table.

**Indexing after a workflow publish** (`indexingTick`) — *replaced on 2026-10-22: the request is now made in Search Console's URL Inspection by Automation Chrome, as the owner does it; see “Request indexing as the owner does it” below. The proof part is unchanged.*
- **Sitemap resubmit:** 35 s after a verified publish, if the workflow has “Request indexing after publishing” on, the sitemaps Search Console knows for the property are resubmitted (`sitemaps.submit`). If there are none, `<site>/sitemap_index.xml` is submitted.
  - The keyword becomes INDEXING_REQUESTED, with the note “a request is not proof of indexing”.
  - Google's “Request indexing” button has no API.
  - The Indexing API is not used: Google allows it only for job-posting and livestream pages.
- **Proof:** Google's URL Inspection API is asked 1 h, 6 h and 24 h after publishing, then daily for 14 days. This happens for every published workflow post, also without the switch.
  - INDEXED only when Google's verdict is PASS (“URL is on Google”), with its coverage state and last crawl time.
  - After 14 days the checks stop with “Not indexed 14 days after publishing (Google: …)”.
  - A quota or permission error retries in an hour without advancing the schedule.
- **Search Performance indexing counts:** “Indexed (Google says)” is now kept apart from “Indexed (confirmed by you)”.
- **Migration** `workflow_keyword_index_checks`: `ALTER TABLE WorkflowKeyword ADD COLUMN indexCheckAt / indexChecks`. Prisma proposed a table rebuild; it was replaced by two ADD COLUMN statements, and `prisma migrate diff` shows no drift.

**Tests:** `tests/unit/search-console-live.test.ts` runs against a fake Google (`tests/fixtures/fake-google.ts`): its token endpoint verifies the JWT signature with the test key's public half, and it serves the Search Console API.
- **Key:** wrong files are refused, and the private key is never returned; a key Google refuses gives a clear message.
- **Sync:**
  - 481 days, 30,000 pages over two API pages (`startRow` 0 and 25,000), queries with previous values, and 3 hours;
  - one token for the whole sync;
  - the analysis reads it (declining page 40 → 3 clicks, hourly rows, trends);
  - a new sync replaces the old live data and keeps the export;
  - a 403 is stored with the “add … with Full” message.
- **Indexing:**
  - nothing at 20 s; a sitemap resubmit at 36 s;
  - 1 h not indexed, so the next check is at 6 h; at 6 h INDEXED with Google's evidence;
  - without the switch, no request but still checked; after all 16 checks the checks stop;
  - nothing happens without a key.
- **Updated test:** the existing Search Performance unit test now has `indexedByGoogle: 0`. The owner's own confirmation is not Google's answer.
- **Chromium against `next dev`:** the “Live data” card before and after uploading a key; the key is stored on disk; no console errors.

**Not verified here:** the real Google API with the owner's property; a real sitemap resubmit; URL Inspection answers for promizeiten.de.

**Commands run**
```
bash scripts/dev-create-migration.sh workflow_keyword_index_checks   # then replaced by ADD COLUMN; migrate diff: empty
npx tsc --noEmit                    # 0 errors
npx vitest run                      # 42 files, 287 tests pass
npx vitest run --config vitest.integration.config.ts tests/integration/workflow-publish.test.ts tests/integration/content-refresh.test.ts   # 11 pass
npm run build                       # compiled
```

## Owner reports: EXTERNAL_LINKS stopped, review reasons that were not problems, images, and a fresh laptop

Reports: Antivirus FreeDoor2.4.6.8 and latest tech info beaconsoft (Tigram, FAILED at EXTERNAL_LINKS), Mary Joan Schutz and Dixie Brubaker (celebrity, NEEDS_REVIEW with 9 and 14 reasons), the image template screenshot, and a second laptop where `npm run start:all` failed.

**EXTERNAL_LINKS: “Could not place the complete prompt … found "]( https://…"”**
- **Cause:** ChatGPT's composer puts a space between `](` and an address typed after it. The extension compared the text exactly and stopped after 3 tries. The article's links came from the writer's own ChatGPT citations, with `?utm_source=chatgpt.com`.
- **Reproduced:** the fake ChatGPT got a `linkParenSpace` mode that does the same. The new extension test timed out on the old adapter and passes now (2/2, together with the earlier markdown-links test).
- **Extension 3.2.2:** a difference made only of whitespace counts as placed. Markdown reads `]( https://…` the same way.
- **Server side:**
  - the EXTERNAL_LINKS prompt carries the article's links as their text only;
  - `utm_` parameters are removed from the links an article is written with, and from bodies saved earlier when EXTERNAL_LINKS runs again.
  - This works without reloading the extension too.
- **Tigram images:** both Tigram tasks stopped at EXTERNAL_LINKS, before IMAGES, so no image was ever made. With the stop fixed they reach IMAGES. No report of a Tigram IMAGES failure itself was available; the generated-image flow is covered by the existing images integration test only (fake ChatGPT).

**Review reasons that were not real problems** (`tests/unit/owner-review-reasons.test.ts`, research-ledger test; all 4 new tests fail on the old code)
- **Research Evidence:**
  - headings and outline titles in the research notes (“Meet Dinesh D’Souza’s Ex-Wife”, “… — Cover the wedding …”), bracketed source titles, court case citations (“In re Marriage of …”) and “Recommended wording:” lines are no longer claims;
  - an article heading is never matched as stating a claim;
  - one review reason per article paragraph (Dixie's paragraph 1 had three), and one per kind of contradiction (two birth-date reasons became one);
  - “some smaller … websites identify”, “less authoritative”, “pending verification” mark a note as uncertain.
  - Unsupported claims that the article does state are still review reasons; nothing is marked verified without a source.
- **Rank Math field check:** Rank Math showed `D'Souza` for `D’Souza`. Quotes, dashes and ellipses are now compared in one form.
- **Meta description from the intro** ended mid-phrase (“… spent more”). It now ends at a sentence end, else at a clause (with a full stop), else at a word with “…”.
- **“Not publicly confirmed” appears N times** now counts prose only. In Quick Bio rows it is the intended fallback.

**Images** (`tests/integration/images.test.ts` 9/9, new `tests/integration/image-tools.test.ts` 3/3)
- **Your template first:** the featured template takes its photos first, as in markroger12/automation. With two photos the owner's two-photo design was replaced by the single-photo preset; now it gets both, and the body gets what is left. No photo is used twice.
- **Image search:**
  - prompt v2 asks for up to 10 photos and allows archival photos. v1 asked for “at least 10 recent” and ChatGPT answered with text only (Dixie) or said only two existed (Mary Joan). The old default is upgraded by setup unless edited;
  - a text-only answer is asked once more in a new chat, as in the earlier tool.
  - The new test fails on the old code (one search only).
- **Face locations (from the earlier tool):** MediaPipe BlazeFace runs in a headless browser from local files (`src/images/faces.ts`). Photos with a face come first and crops centre on the faces. Locations only, never identities.
  - The files are installed by `npm run tools:install`, and by `start:all` / `dev:all` the first time (MediaPipe tasks-vision 0.10.21 from npm, released 2025-02-06, plus the BlazeFace model). No npm dependency was added.
  - Tested for real here: 1 face in the public-domain portrait fixture (Lincoln, 1864), 0 in a plain picture, in about 1.3 s. In a celebrity run that portrait was ordered first and became the featured photo.
- **Upscayl (from the earlier tool):** `src/images/upscale.ts` runs `upscayl-bin -s 4 -n remacri-4x` from `data/tools/upscayl`. Photos stretched more than 1.5× are enlarged before cropping.
  - Setting “Enlarge small celebrity photos”, now on by default. A missing tool is named on the Images tab.
  - Tested with a FAKE `upscayl-bin` script (same arguments). The real Upscayl needs a GPU and was not run here.

**Fresh install: “The table main.WorkerStatus does not exist”**
- **Cause:** on the second laptop `npm run start:all` ran straight after `npm install`: no `npm run setup` (tables) and no `npm run build`.
- **Fix:** `prestart:all` and `predev:all` run `scripts/preflight.ts` by themselves:
  - the safe setup steps: data folders, `.env` only when missing, migrations with a backup and never a reset, missing settings and prompts, the face detector;
  - for `start:all` also a build, when there is none or the git commit changed since the last build (`postbuild` records it).
- **Worker message:** a database without tables now says to run setup.
- **Verified:** preflight on an empty data folder created every table (WorkerStatus readable) and installed the face detector.

**Not verified here**
- The real ChatGPT composer with extension 3.2.2.
- Real Tigram image generation after EXTERNAL_LINKS.
- The real Upscayl binary on Windows.
- MediaPipe in the owner's Chrome (headless).
- Whether ChatGPT shows a gallery for Dixie Brubaker on the second try.

**Commands run**
```
npx tsc --noEmit                    # 0 errors
npx vitest run                      # 43 files, 293 tests pass (after updating 4 expectations: Upscayl on by default, second photo search)
integration: extension 28/28, images 9/9, image-tools 3/3 (real MediaPipe with BAS_TEST_MEDIAPIPE_DIR; skipped without),
             links 6/6, content-refresh 5/5, migration-upgrade 1/1, worker-toolchain 1/1, wordpress-drafts 10/10
             (one wordpress-drafts test timed out once while running in parallel with the extension file; it passed alone and in the file rerun)
npm run build                       # compiled; postbuild recorded the commit; preflight --build then said "up to date"
npx tsx scripts/preflight.ts        # on an empty data folder: all tables, settings, prompts, face detector
```

## Owner requests (2026-10-21): delete, approved duplicates, review off, images from automation-old

**Delete articles and campaigns** (owner report: queued and completed articles could not be deleted; there was no delete at all)
- `src/lib/tasks/delete.ts`:
  - the article's report (stages, prompts, answers, logs) is written to `data/backups/deleted-articles/<id>-<slug>.json`;
  - its waiting queue jobs are removed; its campaign row becomes CANCELLED; its workflow keyword becomes SKIPPED and its slot is released;
  - the task row is deleted (stages, responses and reports cascade). WordPress is not touched.
- **A running article** (an ACTIVE job) gets `deleteWhenStopped`. It is cancelled and deleted when `markCancelled` runs.
- **Campaign delete:** `deleteCampaign(id, withArticles)`.
- **UI:**
  - queue/history: a row bin icon and “Delete selected”, with a confirmation;
  - article page: Delete;
  - campaign page: Delete, with an “also delete its articles” checkbox.
- **API:**
  - `DELETE /api/tasks/[id]`;
  - bulk action `delete`;
  - `DELETE /api/campaigns/[id]` with body `{ articles }`.

**An approved duplicate keyword continues** (owner report)
- **Cause:**
  - the pre-check's reasons read “Possible duplicate on this website: …”;
  - “Approve selected” and the article page only recognised “Duplicate keyword …”, so approval ran the plain review override;
  - that override reset only the quality gate, so the pre-check held the article again.
- **Fix:** `heldForDuplicate()` recognises both texts, and a FAILED pre-check stage. “Approve despite review reasons” on a duplicate hold also allows the duplicate.

**Review system off by default** (owner decision): `workflow.holdForReview`, default false.
- **Finalize:** a verified draft with review reasons is COMPLETED (“Verified WordPress draft #N. K note(s) on the article page.”).
- **Notes:** the reasons are kept and shown as Notes on the article page.
- **Quality-gate hard stop:** the draft is still saved, and `options.publishBlocked` records the problems. The workflow scheduler never publishes such a draft: its keyword becomes FAILED with the reason.
- **Turned on:** the previous behaviour.
- **Data migration** `2026-10-21-review-reasons-become-notes`: NEEDS_REVIEW tasks with a verified draft (VERIFIED_COMPLETE verified) become COMPLETED. A backup is written first. Tasks without a draft are unchanged.
- **Override migration key list:** the 2026-10-14 override-unpin migration keeps its original key list, so the new key does not change what it recognises.

**Images: the concepts of the owner's earlier tool** (`markroger12/automation-old`, uploaded by the owner; not the GitHub `Automation` repository, which is older)
- **Celebrity** (`images/choose.ts`, `similar.ts`, `faces.ts`, `enhance.ts`, `review.ts`):
  - up to 10 gallery photos;
  - a cropped copy (fingerprint of the area around the main faces, ≤ 6 bits with one face, ≤ 12 with several) counts once;
  - soft = sharpness below 0.4 × the gallery's median, with 3+ photos;
  - ordering: uploads first, then a face before no face, sharp before soft, biggest face first;
  - photo check: watermark last, collage last and never a body image, alt text “Name – description”;
  - Upscayl by the photo's place: stretched > 2× → enlarged 4×; a soft photo is sharpened from a quarter-size input. The tool is found in `data/tools/upscayl` or one folder below; it runs with the tool folder as cwd.
- **Renderer** (`src/images/render.ts`):
  - the earlier tool's face crop: centred across, a little above the middle with room over the heads;
  - a photo much taller than its place is shown whole on a blurred copy of itself.
- **Tigram:**
  - image plan v2 and generation prompt v2 (the earlier tool's texts: the featured picture shows the short title, the body pictures are flat illustrations without text);
  - `featuredImageTitle()`; the earlier tool's default descriptions for missing plan lines;
  - a missing or repeated picture is asked once more in a new chat (identical files are stored once, so a repeat arrives as no picture);
  - the featured picture gets the picture-with-logo design.
- **Logo on every picture:** without a body template, the logo goes in a corner.
- **Not changed:** the earlier tool's own Image Search Prompt is “Search On google and give me any random colors pic high quality 5 to 10 pic simple pic random color.” This app keeps its prompt for photos of the person. The owner can paste the old one in the Prompt Manager.

**Tests** (each new behaviour has a test; the duplicate and review ones fail on the previous code)
- `tests/unit/owner-delete-review.test.ts` (8): review off on the real engine, duplicate approval both ways, finalize notes, data migration, delete of queued/completed/running articles, campaign delete.
- `tests/unit/images.test.ts` (+3): old plan format, featured title, tall photo shown whole.
- `tests/integration/images.test.ts` (+1): title in the featured prompt, a repeat asked again, the logo in the corner of all three pictures.
- `tests/integration/image-tools.test.ts` (+2):
  - soft photo last;
  - photo check ordering, collage never body, alt text;
  - real MediaPipe face test (with `BAS_TEST_MEDIAPIPE_DIR`);
  - fake Upscayl with the earlier tool's arguments.
- **Updated tests:** two Tigram e2e lists (three image prompts now follow the default plan), and image test matchers for the new prompt texts.

**Not verified here:** the real ChatGPT image generation with the v2 prompts; the real Upscayl on Windows; deleting from the owner's real queue.

**Commands run**
```
npx tsc --noEmit                    # 0 errors
npx vitest run                      # 44 files, 304 tests pass
integration: images 10/10, image-tools 5/5 (real MediaPipe with BAS_TEST_MEDIAPIPE_DIR), wordpress-drafts 10/10 (two
             Rank Math tests now expect COMPLETED with notes), links 6/6, workflow-publish 6/6, content-refresh 5/5,
             migration-upgrade 1/1
npx next build                      # compiled
```

## Owner request: bulk category in Bulk Campaigns
- **New campaign → Preview:** when rows are selected, the bar has a **Category…** dropdown. It lists the categories of the website the selected rows are on, and sets that category on every selected row (the same preview correction as the per-row dropdown). If the rows are on several websites, the bar says to select one website at a time.
- **Campaign page:** the same dropdown for rows that are not queued yet. It uses the existing `category` row action, and `getCampaign` now returns the categories of the rows' websites.
- **Verified in Chromium against `next dev` (scratch database):**
  - preview: three celebrity rows were all set to “Biography”;
  - campaign page: a NEEDS_CATEGORY row became READY with its category, and “1 row(s) updated.” was shown;
  - no console errors on either page.
- **Commands:** `npx tsc --noEmit` (0 errors); `npx vitest run` (44 files, 304 tests pass).

## Owner report: Tigram pictures not made (pulsamento); Humanizer per website

The report showed three separate problems.

**1. The featured picture was drawn but never collected.**
- ChatGPT showed the picture, yet the job reported “generating (0 chars so far)” for 600 s and then “No complete answer”.
- Two things in extension 3.2.2 could cause this:
  - the page-wide check `[data-testid*="streaming"]` / `aria-label*="Stop"` stayed true;
  - pictures were only searched by the known address or alt patterns.
- The real page markup was not available. Both were reproduced on the fake page (`imageMarkup: 'unknown'`, `staleStreaming: true`), where the old code timed out.

**2. A recovered job took another article's answer.**
- After the timeout, a recovery attached a later prompt's answer from the same chat (another article's humanizer text, “Cy Kass …”) as the featured picture's answer.
- **Cause:** “the last answer after the prompt” was used.
- Reproduced on the fake page: the old code returned the “Cy Kass” text.

**3. Three pictures were sent at once into three new chats.**
- These ran in background tabs. Two prompts became uncertain (“not visible in this conversation”).

**Fixes**
- **Extension 3.2.3 — answer boundaries:** an answer and its pictures are taken only between the prompt and the next user turn (`inAnswerOf`).
- **Extension 3.2.3 — finding pictures,** as in `automation-old`:
  - any picture in that answer counts when it has loaded at 700×350 or more, as well as the known addresses;
  - drawing is detected by the composer's Stop button or “Creating image”, not by page-wide markers;
  - pictures must stay unchanged for 6 s;
  - a hidden ChatGPT tab is brought to the front while a picture is drawn (new `come-to-front` message).
- **App:** the Tigram pictures are made one after another in the article's chat, as the earlier tool did. Only a second try goes to a new chat.

**Humanizer per website** (owner request)
- **Website form:** a new “Humanizer” option (Inherit / On / Off). The override key already existed but was not in the form.
- **Default off:** the global default is now off.
- **Data migration** `2026-10-21-humanizer-off-by-default`: turns a saved global “on” off once. Websites set to On keep it.

**Tests**
- Extension: 2 new owner-report tests. Both fail on the old adapter/content (with the version string matching) and pass now; the existing image-answer test still passes.
- `owner-delete-review`: +1 test (humanizer default, migration, a website switching it on).
- Humanizer and e2e tests now switch the humanizer on in their setup.

**Not verified here:** the real ChatGPT image page with 3.2.3.

**Commands run**
```
npx tsc --noEmit                    # 0 errors
npx vitest run                      # 44 files, 305 tests pass
integration: extension 30/30, images 10/10, image-tools 5/5, wordpress-drafts 10/10, links 6/6,
             workflow-publish 6/6, content-refresh 5/5, migration-upgrade 1/1
npx next build                      # compiled
```

## Owner report: FINAL_ARTICLE stops with “Chat composer not found”, and Retry stops the same way (malaak compton rock; extension 3.2.4)

**What the report showed**
- FINAL_ARTICLE failed with “Chat composer not found” and later “the composer did not become ready within 60 seconds”.
- Every Retry did run, but stopped at the same step within a minute, so it looked as if Retry did nothing.
- The screenshots show ChatGPT open in the “Work” layout with the usual “Ask ChatGPT” box.

**Likely cause (inferred; the real page markup was not available)**
- The extension refuses text boxes inside canvas or document editors (`[class*="canvas"]` and similar), so it never types into a writing block.
- If the Work layout wraps the whole page in a canvas-styled container, that rule also refuses the real composer, and no composer is found.
- Reproduced on the fake page with a new `workLayout` option (the page inside `<div class="work-canvas-layout bg-token-canvas">`). The committed 3.2.3 adapter timed out there; the prompt was never sent.

**Fix — extension 3.2.4**
- A text box inside the chat's composer form (the form holding the send, stop or voice button) is taken as the composer, even inside a canvas-styled container. A writing block is still never used.
- If none is found, the earlier rule applies, then a visible text box whose placeholder is the chat prompt (“Ask ChatGPT”).
- `[contenteditable="true"][role="textbox"]` was added to the composer selectors.
- When no composer is found, the error now lists the page's text boxes (tag, role, visible or hidden, in the composer form or not, which exclusion refused it, and the first 30 characters of the placeholder). It never includes the text typed in them.
- The app expects extension 3.2.4 (`src/lib/agent/version.ts`).

**Tests**
- New extension test: “the chat composer inside a canvas-classed Work layout is still found (prompt sent once)”. It fails (timeout) on the 3.2.3 adapter and passes now.
- The alternate-DOM, markdown-link, `](` space and missing-DOM-marker tests still pass.

**Not verified here:** the real ChatGPT Work layout. The fix rests on the report and the screenshots. If the error comes back, its new “text boxes on the page” part shows what the page offers.

**Commands run**
```
npx tsc --noEmit                    # 0 errors
npx vitest run                      # 44 files, 305 tests pass
npx vitest run --config vitest.integration.config.ts
                                    # 10 files, 80 pass, 1 skipped (real MediaPipe: MP_SRC not set)
                                    # extension 31/31
```

### Second report: “still the same error” with 3.2.4 (extension 3.2.5)

**What the first report already showed, read again**
- TITLES, RESEARCH and LONG_ARTICLE worked in the same chat. About 20 s after LONG_ARTICLE, FINAL_ARTICLE's first try failed with **“Send button not available”**: the composer was found and the prompt typed, but there was no usable Send button.
- The next tries failed with “Chat composer not found” or “did not become ready”. The composer was there at one moment and gone the next.
- So the ChatGPT page itself had stopped working, whatever the markup.

**Why every Retry failed the same way**
- The extension marks a tab “ready” when its page loads, not when the composer works.
- A retry in the same conversation therefore ran on the same stuck page without loading it again. Each retry failed within a minute, and no retry could ever succeed.
- This was reproduced on the fake page. A new test helper (`__fakeStick`) makes the page stop working after an answer: either the composer is hidden, or a Stop button stays where Send should be. A reload clears it.
- With 3.2.4, the next prompt failed three times with the owner's exact messages (“composer did not become ready within 8 seconds …”, “Send button not available.”). The page was never reloaded.

**Fix — extension 3.2.5**
- **Reload during the job.** When the composer is missing, never becomes ready, or has no usable Send button, the job reloads the page once and runs again on the fresh page. These errors all come before Send, so nothing has been sent. The prompt is typed afresh, and a prompt the job typed is cleared first.
- **If it still fails,** the job stops with “… The ChatGPT page was reloaded once and it still did not work.” and the list of text boxes on the page.
- **Next attempt.** The tab is marked, so the next attempt on it starts from a freshly loaded page, even in the same conversation. The same happens after “Tab could not start the job”.
- **Checkpoints.** A step-only checkpoint (such as the new “reloading”) no longer erases a recorded send time. The send time is the evidence that stops a resend after a reload.
- **Article report.** It now has `chatgptPageSnapshots`: for each failed ChatGPT job, what the extension saw on the page. That covers composer found, Send or Stop visible, generating, page URL, layout markers and the list of text boxes. Page text is never included.

**Tests**
- 3 new extension tests:
  - stuck without a composer: reloaded, sent once;
  - stuck without a Send button: reloaded, sent once;
  - stuck even after the reload: stops with the reason and the text-box list, never sends; the next attempt reloads and succeeds.
- The first two fail on 3.2.4, which retries three times on the stuck page.
- With the background reload switched off, the third test times out on its second part. That proves the next attempt's reload is what makes it work.
- `article-report` unit test: the page snapshot of a failed job is in the report.

**Not verified here**
- The real ChatGPT page. It is not known *why* the owner's page stopped working. A reload is what a person would do, and it is what the fix does.
- If the page fails again right after the reload, the new report's `chatgptPageSnapshots` and the error's text-box list will show what the page offered.

**Commands run**
```
npx tsc --noEmit                    # 0 errors
npx vitest run                      # 44 files, 305 tests pass
npx vitest run --config vitest.integration.config.ts
                                    # 10 files, 83 pass, 1 skipped (real MediaPipe: MP_SRC not set); extension 34/34
stuck-page tests on 3.2.4           # 2 failed: three retries on the stuck page with the owner's messages
stuck-page retry test, background reload switched off   # failed (timed out), as expected
stuck-page, missing-DOM and handshake tests on the final 3.2.5 files   # 5 passed
next build                          # compiled
```

## Owner report: celebrity gallery pictures shown as broken-picture icons (extension 3.2.6)

**Reported by the owner** (screenshots):
- A celebrity image search sometimes answered with a grid of captioned cards (“1. Andre Rock portrait”, “2. Andre with Chris Rock” …). Each card showed only a broken-picture icon.
- Right-click → “Open image in new tab” showed the photo. So the address works, but the ChatGPT page could not show it.
- This happens only for celebrity photos.

**Cause**
- The extension takes gallery pictures from images of at least 60×60 px on the page.
- A picture the page cannot load is drawn as a small icon with its alt text, about 20 px high. So it never counted.
- After waiting 90 s the job reported “ChatGPT showed no picture gallery”, and the article got none of those photos.
- **Reproduced on the fake page** with a new `galleryBroken` option: captioned cards whose pictures the page cannot load, from a host that refuses them (HTTP 403 inside the page). The 3.2.5 extension reported no picture at all.

**Fix — extension 3.2.6**
- **Broken pictures count.** A picture the page failed to load still counts as a gallery picture when it has an address and a caption (alt text). This applies after the prompt only, never to avatars, icons, logos or the composer.
- **Sent as a link.** Such a picture cannot be read in the page, so the extension reports its address as a link. The app downloads it with its own safe fetcher, which works like “Open image in new tab”. That path already existed for pictures on other hosts and is covered by the `images` integration test (“downloaded links”).
- **Viewer.** The picture viewer is opened only from a picture the page shows. A broken card may be a link that opens another tab.

**Tests:** new extension test “gallery pictures the page cannot show (broken-picture icons) are reported as links”. It failed on 3.2.5 (no links, after the 90 s wait) and passes now. The existing image-search test still passes.

**Not verified here:** the real ChatGPT page with this answer. Which host refused the pictures, and why, is not known; the fake uses HTTP 403.

**Commands run**
```
new broken-picture test on 3.2.5    # failed: expected 4 links, received []
npx tsc --noEmit                    # 0 errors
npx vitest run                      # 44 files, 305 tests pass
npx vitest run --config vitest.integration.config.ts tests/integration/extension.test.ts   # 35/35
```
The app's code did not change in this step, only the expected extension version. The `images` integration test (10/10, including the downloaded gallery links) passed in the run before it.

## Owner report: another site's designed thumbnail became half of a featured image (photo check on by default)

**Reported by the owner** (screenshot, Techeflux):
- The two-photo featured image showed, on its right, another site's designed thumbnail: a photo with a green circle drawn around one man, and a second man cut in.
- “The earlier tool asked ChatGPT which picture is a collage and which is not.”

**Cause**
- The photo check (ChatGPT looks at the gallery photos and says watermark / collage / what is shown) had been ported, but it was **off by default**. The earlier tool had it on (`celebrityPhotoReview: z.boolean().default(true)` in `automation-old`). So it never ran.
- Its prompt only said “a collage made from multiple images”. The earlier tool also names “a designed thumbnail with shapes, borders or boxes around photos”.
- Even with the check on, the featured image could take a collage when the photos without one did not fill all its places.
- **Reproduced:** with the previous code, the new integration test puts the “collage” photo into the two-photo featured image.

**Fix**
- **On by default.**
  - The photo check is on by default.
  - Data migration `2026-10-21-celebrity-photo-check-on` turns a saved “off” on once. It does the same for unfinished celebrity articles, whose settings were fixed when they started. Finished articles keep the settings they ran with.
  - **Regenerate Images** uses today's switch.
- **Prompt v2.** It is the earlier tool's wording, plus “a photo inside another photo, or circles, arrows, shapes, borders or boxes drawn around or over people”. A prompt saved unchanged as v1 is upgraded; a customised prompt is kept.
- **Answer parser.** It reads answers as the earlier tool did: bold numbers, “Photo 2”, any field order, ja/nein. A description that calls the picture a collage (“side by side”, “photo grid”, “montage” …) counts as one.
- **Collages are never used while there is a single photo.**
  - With one usable photo, the two-photo design falls back to the single-photo design.
  - With only collages, the featured image takes one, and the notes say so (“Upload photos on the Images tab to replace it”).
  - Body images never use a collage.
- **A failed check never stops the images.** As in the earlier tool, the notes say “Photo check skipped (…)”.

**Tests**
- New integration test: a gallery with a designed thumbnail. The two-photo featured image uses the two plain photos and never the thumbnail. With only collages, the featured image takes one, with the note. The first part fails on the previous code, which used the thumbnail.
- Unit test: the migration (global and unfinished articles on; finished ones kept), and Regenerate Images refreshing the switch.
- Unit test: the earlier tool's answer formats. It fails on the previous strict parser.
- The existing photo-check test now runs with the default. The ChatGPT-gallery test allows the photo check's own new chat; the article chat stays the same.

**Not verified here:** ChatGPT's real answers to the v2 photo check.

**Commands run**
```
new collage test on the previous pipeline   # failed: the “collage” photo was in the featured image
new parser test on the previous parser      # failed: “Photo 2: watermark=ja | alt=… side by side …” not read
npx tsc --noEmit                    # 0 errors
npx vitest run                      # 44 files, 307 tests pass
npx vitest run --config vitest.integration.config.ts
                                    # 10 files, 85 pass, 1 skipped (real MediaPipe: MP_SRC not set)
images integration test after the Regenerate Images change   # 10/10
next build                          # compiled
```

## Owner reports (2026-10-21, evening): delete in the keyword queue; deleted articles counted as duplicates; “Writing” under the title; the Quick Bio before the introduction; 3 of 10 gallery photos (extension 3.2.7)

### 1. Delete in the workflow keyword queue
- **Asked for:** the queue (Workflow → Keyword queue) had Retry/Skip/Restore, but no Delete. Rows like “The article was deleted by you.” or “The post was changed to trash in WordPress” could not be removed.
- **Delete button:** the selection bar has **Delete** with a confirmation. It removes the keywords and their slot reservations.
- **Articles:** when a selected keyword has an article, a checkbox offers to delete the articles from the app too. It uses the same delete as the article queue, so a report backup is written first and a running article is deleted when it stops. Without it, the article stays; a running one continues as a normal article.
- **WordPress:** never changed.

### 2. A deleted article must not count as a duplicate when it is written again
- **Cause:** deleting an article removed the task, but its WordPress post stayed in the website's post index (used for internal links). Bulk Campaigns therefore marked the keyword **“Already published: …”** (EXISTING_POST → DUPLICATE), and the duplicate pre-check warned about it. Other articles' duplicate findings that pointed at the deleted article also stayed.
- **Fix:**
  - On delete, the article's post is remembered (setting `deleted-article-posts`). The campaign preview and the duplicate pre-check skip it. Its keyword is cleared in the post index.
  - The post stays in the index for internal links while it is on the website. WordPress is not changed.
  - Duplicate findings of other articles that pointed at the deleted one are removed with it.
- **Note:** if the old post is still published, writing the keyword again creates a second post. Trash the old one in WordPress if it is not wanted.

### 3. “Writing” under the title, the title repeated, the Quick Bio before the introduction
- **What happened:**
  - Every article showed “Writing” under its title.
  - Some showed the Quick Bio right after the title, then the title again as a heading, then the introduction.
- **Cause:**
  - ChatGPT now shows long answers in a **writing block** (owner's screenshot: a card labelled “Writing” with Copy and expand buttons). The extension took the label as the answer's first line.
  - With “Writing” as the first line, the cleaner did not recognise the following title line, so the title stayed in the body as an H2.
  - The assembly then took “Writing” as the introduction and put the Quick Bio after it.
- **Fix:**
  - **App:** `cleanModelMarkdown` drops a line that is only “Writing”/“Schreiben” before looking for the title. The title is compared loosely (case, punctuation).
  - **Assembly:** it drops such a paragraph, and a first heading that repeats the post title, so articles saved before the fix are cleaned when they are assembled again (for example by Regenerate). A line with real text (“Writing is his second career.”) stays.
  - **Extension 3.2.7:** it skips the writing block's label when it reads an answer.
- **Already-saved drafts in WordPress are not changed by this.** Regenerating the article's text or images re-assembles it, or remove the line in WordPress.

### 4. Only some of ChatGPT's 10 gallery photos were saved (Lola Simone Rock)
- **What happened:**
  - The answer showed 3 thumbnails with “+10”, and a viewer with a Next arrow.
  - The extension saved 10 pictures, but only 6 were different (exact copies are stored once), so 4 of ChatGPT's photos were missed.
  - The article itself uses 3 images (featured, body 1, body 2) by design.
- **Likely cause:**
  - The viewer keeps its other pictures in the page, hidden.
  - At each step the extension took the largest *file* in the viewer, not the picture it showed, and read it before a sliding viewer had changed. So it got the same pictures again.
  - Reproduced on the fake page (`galleryShown: 3`, `galleryViewer: 'strip'`): 3.2.6 saved 1 large picture of 10.
- **Fix — extension 3.2.7:**
  - each step takes the picture the viewer shows (visible, loaded, largest on screen);
  - it waits up to 6 s for a different picture after Next;
  - it stops when nothing new comes or the viewer comes back to a picture already taken.

### Tests
- **Unit:**
  - keyword Delete, with and without articles; slot reservation removed;
  - a deleted article's keyword is no longer a duplicate (campaign preview READY), and its duplicate findings are removed. Both fail on the previous code.
  - the Anika Bissel answer (“Writing”, title, article) cleans and assembles with the Quick Bio after the introduction;
  - a body saved before the fix is cleaned at assembly. Both fail on the previous code.
- **Extension (fake page):**
  - an answer in a writing block is saved without “Writing”. It fails on the 3.2.6 adapter.
  - 3 thumbnails with “+10”: all 10 large pictures are saved. 3.2.6 saved 1.

**Not verified here:** the real ChatGPT writing block and gallery viewer markup. The fixes rest on the screenshots.

### 5. Search Console: a website added as a URL-prefix property
- **Reported by the owner** (screenshots):
  - Easy Vibs is in Search Console as **https://easyvibs.co.uk/** (URL prefix);
  - the app asked for **sc-domain:easyvibs.co.uk**, and Google refused: “User does not have sufficient permission for site 'sc-domain:easyvibs.co.uk'”.
- **Fix:**
  - **Detection.** The service account's own list of properties (`GET /webmasters/v3/sites`) decides which property to use.
    - The configured property is kept when the account can use it.
    - Otherwise the first usable property of the same website is used: the domain property, then the URL prefix of the website address, then its www / non-www and http variants. An unverified entry or another website's property never stands in.
  - **Saved and logged.** A detected property is saved on the website and logged (“Search Console property https://… detected (…; sc-domain:… is not shared with it)”). The page then shows the property in use.
  - **Where it applies:** sync, the indexing checks and **Test connection**. Test connection now also says which properties the account can use.
  - **When nothing matches,** the error names the properties the account can use and how to add it in Search Console.
- **Tests (fake Google):**
  - only `https://easyvibs.example/` shared while `sc-domain:easyvibs.example` is set: the sync works on the URL-prefix property and saves it. On the previous code it fails with the owner's message.
  - the rules for picking (configured first, domain, address, www/http; unverified and other sites never);
  - a website without any shared property gets the new message.
- **Not verified here:** the owner's real Search Console account.

### Commands run
```
new tests on the previous code       # keyword delete, deleted-article duplicate, Writing/title (2), writing block,
                                     # 10-picture viewer (1 of 10 saved), URL-prefix property: all failed as expected
npx tsc --noEmit                     # 0 errors
npx vitest run                       # 44 files, 314 tests pass
npx vitest run --config vitest.integration.config.ts
                                     # 10 files, 87 pass, 1 skipped (real MediaPipe: MP_SRC not set); extension 37/37
next build                           # compiled
```
The integration run started before the Search Console change. That change touches no code the integration tests run; its own tests are unit tests (`search-console-live`, 9/9).
The keyword Delete button and its dialog were not clicked in a browser here (typecheck and build only).

## Owner requests (2026-10-22): Celebrity and Tigram image templates, a circle photo place, a search box and a clearer menu

### Celebrity and Tigram image templates
- **Image Template** has two template sets, **Celebrity image template** and **Tigram image template**. Each has a featured and a body design.
- The Tigram set is saved as `imageSettings.tigram`. Until it is changed it is the Celebrity designs (“Same as Celebrity until you change it”). Saved settings without it read as before.
- **Tigram featured design (on by default):**
  - ChatGPT is asked for the featured picture **without text**. The plan's sentences about written title text are dropped, and “No text, letters, words or numbers anywhere in the picture (the title is added later on top of it)” is added.
  - The picture goes into the Tigram featured design, whose title layer writes the title.
  - Switched off, the earlier behaviour returns: ChatGPT writes the short title on the picture, which gets the body design (logo).
- **Copy from Celebrity / Copy from Tigram** copies the other set's featured and body designs. Undo goes back; *Save templates* keeps it.
- A Tigram featured design with two picture places falls back to the single-photo preset with a note, because a Tigram article has one featured picture.

### Circle photo place
- Photo places (and fixed photos) have **Shape** (Rectangle / Circle) and a **Border** (colour, width).
- A circle cuts the photo to a circle, with the ring drawn inside the place. The editing canvas shows the same.
- **Toolbar:** *Circle photo slot* adds a square circle place with an accent ring.
- **Preset:** *Photo with circle photo* (owner's example): main photo across the canvas, the second photo in a circle with an accent ring, and the logo top left.

### Search box and clearer menu
- **Search box** above Overview (Ctrl+K or “/”):
  - it filters the menu pages, case- and accent-insensitive; a section that matches keeps its pages;
  - Enter opens the first page;
  - “Articles: …” opens Article History filtered by the words.
- **Menu headings:** Articles, Websites, Content tools, Growth & publishing, System, in the same order as before. Sub-pages sit on a guide line under their page.

### Tests
- **Renderer:** a circle place shows the second photo inside, the main photo in the box's corner outside the circle, and the accent ring at the edge; the preset uses slot 2 for the circle.
- **Template sets:** old settings read as before, and editing Tigram leaves Celebrity unchanged; the plan's title-text sentences are removed.
- **Pipeline (integration):** the Tigram featured design takes the featured picture (asked for without text) while Celebrity keeps its split design. The “title on the picture” behaviour is tested with the switch off.
- **Sidebar search:** filtering rules.
- **Chromium (`next dev`, scratch database):** clicked through Tigram tab, circle preset, circle slot (Shape = circle), Copy enabled, Save, and sidebar search “plag” then Enter opens Plagiarism Evidence. No console errors. The new menu was checked in dark and light themes.

### Commands run
```
npx tsc --noEmit                    # 0 errors
npx vitest run                      # 45 files, 321 tests pass
npx vitest run --config vitest.integration.config.ts   # 10 files, 88 pass, 1 skipped (real MediaPipe)
next build                          # compiled
```
The integration run started before the menu headings were added. They change only the sidebar markup; it was checked in Chromium.

## Owner requests (2026-10-22, later): request indexing as the owner does it; photos in the article's chat; optional variables in the Tigram image plan (extension 3.3.0)

### 1. Request indexing as the owner does it (URL Inspection → Request indexing), not by resubmitting the sitemap
The owner: “I first inspect the URL, then click Request indexing.” Google has no API for that button: the URL Inspection API only reads the status, and the Indexing API is not used. So **Automation Chrome clicks it**, with the Google account the owner signs in there.
- **Queue** (`src/lib/gsc/request-indexing.ts`, new queue `gsc`): about 35 s after a verified publish, with the workflow switch on, one request per keyword is queued (idempotent: `gsc-index:<keywordId>`). The keyword shows “Waiting for Automation Chrome to request indexing…”. It does not need the service-account key. Without a property the website's URL is used as a URL-prefix property, as the workflow page's link does.
- **Extension 3.3.0:**
  - `background.js` sees waiting requests in the `hello` answer and claims one (`gsc-claim`, 8-min lease). It opens `https://search.google.com/search-console/inspect?resource_id=<property>&id=<url>` in a background tab, and closes the tab afterwards.
  - The new content script `gsc.js` waits for the inspection result (≤ 90 s) and clicks **REQUEST INDEXING**. It then waits (≤ 4 min) while Google tests the live URL, and reports what Google said (`gsc-result`).
  - It reads English and German Search Console. It only reads the page text and clicks that one button.
  - While Google works, `gsc.js` sends a small “alive” message every 10 s, so Chrome does not stop the extension background in the middle. If Chrome restarted it anyway, the restarted background still reports the answer it receives (with the job id) and closes the tab.
  - A report is accepted only from the extension that holds the job (ACTIVE, `lockedBy`). A late or repeated report changes nothing.
  - Google's sign-in page and Search Console's start page for signed-out visitors (`/search-console/about`) both count as “not signed in”.
  - **New host permission:** `https://search.google.com/*`.
- **Outcomes:**

  | Outcome | What happens |
  | --- | --- |
  | Indexing requested | The keyword becomes INDEXING_REQUESTED with Google's sentence and “a request is not proof of indexing”. |
  | Daily limit (“Quota exceeded”) | Asked again in 20 h. |
  | Google sign-in page | “Sign in to Google (Search Console) in Automation Chrome”; asked again in 1 h. |
  | A Google check (reCAPTCHA) | Left to the owner; asked again in 1 h. |
  | No access / URL not in property | Failed, with what to do. |
  | Other errors | Retried hourly, failed after 4 tries with “request it yourself in Search Console”. |

  - Google's checks and sign-in are reported, never handled.
  - A request still waiting stays visible next to Google's index status (“· Request indexing: …”).
  - A late report never moves an INDEXED keyword back.
  - A request for a URL Google already shows as indexed, or for a deleted keyword, is cancelled instead of opened.
- **Proof unchanged:** INDEXED only from Google's URL Inspection API verdict PASS (needs the key). The sitemap code was removed (`listSitemaps`/`submitSitemap`).
- **Chrome autostart:** waiting `gsc` requests count as work, so Automation Chrome is opened for them like for ChatGPT work.
- **Workflow switch help text** describes the new flow.

### 2. Celebrity photo search and photo check in the article's chat
- The owner: a new ChatGPT chat was opened for the photo search, and another one for the collage check. They want the prompts in the chat where the article was written.
- Now `IMAGE_SEARCH` (first try) and `PHOTO_CHECK` are sent to the article's conversation (`newChat: false`). Stages run one after another, so nothing else is in that chat at the same time. The gallery is read only from the answer to its own prompt (turn-scoped, unchanged).
- Only when that search answers with text only is it asked **once more in a new chat**, as before.
- The Tigram image prompts already used the article's chat (only a repeat goes to a new chat).

### 3. Tigram image plan: `{{keyword}}` and `{{image_title}}` optional
- Both are now `required: false` in the shipped definition.
- The seed updates the variable list of existing prompt rows, without touching the owner's prompt text. An own image-plan prompt without them saves without “Required variable … is not used” warnings.

### Tests
- **Unit** (`search-console-live.test.ts`, fake Google):
  - the request is queued at 36 s; there is no sitemap call; the payload is right;
  - a second tick does not queue it again; a claim is leased;
  - REQUESTED → INDEXING_REQUESTED → INDEXED by URL Inspection;
  - signed out → retried in 1 h, with the note next to Google's answer;
  - a late REQUESTED never moves INDEXED back; an already-indexed URL is cancelled;
  - quota → +20 h; no access → failed; an unknown job is refused;
  - without a key the request is still queued; without a property the website URL is used.
- **Extension (Playwright Chromium with the real extension, fake Search Console** `tests/fixtures/fake-search-console.ts`):
  - the URL Inspection page opens with the right `resource_id`/`id`, REQUEST INDEXING is clicked once, the keyword becomes INDEXING_REQUESTED, and the tab is closed;
  - daily limit, a Google sign-in redirect and Search Console's signed-out start page are reported and scheduled again.
- **Images (integration):**
  - the photo search and photo check are claimed in the article's chat (`newChat` false, the article's conversation URL);
  - a text-only search is asked again in a new chat (`[false, true]`).
  - These two failed on the previous `images.ts` (checked by swapping it back).
- **Prompts:** IMAGE_PLAN variables optional after seeding over a row marked required; an own prompt without them saves with no warnings. This failed on the previous defaults.
- **Permission test:** the narrow host list now includes `https://search.google.com/*`; still no blanket permission.

### Commands run
```
npx tsc --noEmit                    # 0 errors
npx vitest run                      # 45 files, 324 tests pass
npx vitest run --config vitest.integration.config.ts   # 10 files, 90 pass, 1 skipped (real MediaPipe); extension 39/39
next build                          # compiled
```
- **Final code:** the full integration run started before the last extension changes (report only from the job's holder, “alive” messages, Search Console's start page as signed out). After them, tsc, the unit suite and the two Search Console extension tests were run again: all pass.
- **Checked by swapping the previous code back:**
  - without the start-page rule, the start-page case times out;
  - the image-chat tests and the prompt test also fail on the previous code.

### Not verified here
- The “background restarted while Google answered” path: Playwright keeps the extension background attached, so Chrome never stops it in tests.
- The real Search Console page: its button and dialog texts are matched in English and German from Google's wording, but they were not seen live here.
- Google's real daily limit.
- The owner's signed-in Google account in Automation Chrome.
- Live ChatGPT with the photo search in a long article chat.

## Owner report (2026-10-22): a draft stopped by the duplicate check could not be continued (“malaak compton-rock”); “Force continue”

**Report:** the keyword queue showed “failed” with “Draft #1344 saved but not published: 12 % of the wording (longest identical run 68 words, 5 identical paragraph(s)) repeats ‘Who Is Malaak Compton-Rock? All About Chris Rock's Ex-Wife’ on Techeflux … Fix the draft, then publish it yourself or retry here.” Then: “add an option, force continue”.

**Why it was stuck:**
- The article is COMPLETED with a verified draft and `publishBlocked` (a hard stop while review holds are off).
- Retry only retried FAILED, NEEDS_REVIEW or CANCELLED articles, so it put the keyword back to WRITING. The next scheduler tick found the same block and set it to FAILED again.
- Editing the draft in WordPress does not clear the block either.
- **Reproduced on the previous code:** Retry answered “1 updated”, and the next tick set FAILED with the same message.

**Fix:**
- **Force continue** on the keyword queue's selection bar (`keywordAction` action `force`):
  - a dialog lists every selected stopped keyword with its problems;
  - **a saved draft with `publishBlocked`:** the block is lifted, and the problems are kept as `publishForced {at, problems}` on the article;
  - **a duplicate finding** gets the existing duplicate override (reason “Force continue from the workflow keyword queue”), and its open Duplicate Review matches become OVERRIDDEN;
  - `task.force-continue` is audited;
  - the keyword goes back with the next free slot, and the scheduler treats the draft like any verified draft: READY, then scheduled for its slot.
  - **An article held for review** (review holds on) gets “Approve despite review reasons” with the same reason.
  - **An article that failed for another reason** (e.g. the composer) is not forced: “Use Retry”.
  - **A keyword that is not stopped** is left alone.
- Publishing still needs the website's publishing permission (acknowledgement); nothing else about publishing changed.
- **Retry** on such a keyword now changes nothing and says to use Force continue.
- **The keyword message** now says: “Publish it yourself in WordPress, or select it and use Force continue to publish it at the next free slot anyway.”

**Not changed:** the duplicate check itself. The draft really repeats about 12 % of the other article's wording, including 5 whole paragraphs; Force continue is the owner's decision to publish it anyway.

**Tests** (`tests/unit/workflow-force-continue.test.ts`, failing on the previous code):
- **Stopped draft:**
  - Retry changes nothing and gives the note;
  - Force continue lifts the block, records the problems, overrides the duplicate match, writes the audit row and reserves a slot;
  - the next scheduler tick makes it READY.
- **Not forced:** a waiting keyword and a technically failed article.
- **Held for review:** the article is re-queued with the quality override.
- **Chromium (`next dev`, scratch database):** select the stopped keyword → Force continue → the dialog lists the duplicate problem → confirm. The API answered `changed: 1`, the row shows “writing … Forced by you”, and there were no console errors. Checked on a warm and on a freshly started server.
  - A first try reported 200 but changed nothing, with no audit row. That script closed the browser about 3 s after the click, while the route was still compiling, so the request never reached the handler. Both later runs waited for the response.

**Found while running the suite:** `workflow-scheduler.test.ts` (“write-ahead horizon …”) had begun to fail on the unchanged code as well (checked with `git stash`).
- **Cause:** its calendar check looked for FREE slots in a fixed window (2026-10-20 to 10-23). `calendar()` counts free slots from the real clock, because a past slot is never free, so after 10:00 UTC on 2026-10-22 that window had none.
- **Fix:** the test now looks for free slots in the coming three days. The reserved-slot check keeps the fixed window. The app is unchanged.

**Commands run**
```
npx tsc --noEmit                    # 0 errors
npx vitest run                      # 46 files, 327 tests pass
npx vitest run --config vitest.integration.config.ts tests/integration/workflow-publish.test.ts   # 6 pass
next build                          # compiled
```
**Not verified here:** the owner's real keyword, draft #1344, and its publication in WordPress.

## Owner requests (2026-10-22): more fonts (“like Helvetica”), an editor that stays in view, pickers in the app's look

**Requests:**
- “Add more good fonts to the image text, like Helvetica.”
- “When I edit a text, the live preview / editor goes up and the text stays below; make it user friendly.”
- With a screenshot of Chrome's colour popup: “fix the UI of all menus of this type, calendar etc.”

### Fonts
- **Choices:** 20 free fonts are added to the 4 system fonts, grouped in the font list. Each name is shown in its own font (Chrome's customizable select).
  - Arimo has the same letter widths as Helvetica/Arial; Helvetica itself is not free to ship.
  - The others: Inter, Roboto, Open Sans, Montserrat, Poppins, Lato, Raleway, Nunito, Oswald, Bebas Neue, Anton, Archivo Black, Barlow Condensed, Playfair Display, Merriweather, Lora, DM Serif Display, Dancing Script and Pacifico.
- **Files:** `public/fonts/<font>/` holds the Fontsource 5.3.0 packages' Latin WOFF files (English and German letters) for weights 400/600/700/800 where they exist, plus each LICENSE.txt (SIL OFL 1.1). 1.8 MB in all.
- **Why the renderer draws them from the files:** before, text was SVG text, so it depended on the fonts installed on the computer, and Helvetica, for example, is not on Windows.
  - Now text in a bundled font is turned into shapes from the font file (new dependency `opentype.js` 1.3.4, published 2021, pinned; types `@types/opentype.js` 1.3.8). The picture is the same on every computer.
  - Lines are broken by the real letter widths instead of an estimate.
  - A text with a letter the font does not have (e.g. Chinese) is drawn with system fonts as before, never with boxes.
  - The 4 system fonts render exactly as before.
- **Missing weights:** a weight the font lacks uses the nearest one, in the picture and on the canvas. The weight list says so, and the browser never fakes a bold.
- **Designer canvas:** the same files are loaded with @font-face (served from `/fonts`; the CSP already allows `font-src 'self'`).

### Editor layout
- **Sticky editor:** on wide screens (≥ 1280 px) the toolbar, canvas and preview controls stay in view while the right-hand panels scroll. Fit-zoom sizes the canvas to the window.
- **Right-hand panels:** the selected layer comes first, then Layers, then Template. For a text layer, its Text, Font and Weight come before position and size.
- **Edit / Real output** switch above the canvas: Real output shows the production renderer's picture at the same size.
- **Preview controls:** the preview title, photo slots and **Check final size** sit in one row under the canvas.

### Pickers in the app's look
- **Colour:** new `src/components/color-picker.tsx` replaces both browser colour popups in the designer (layer colours and the accent).
  - Saturation/brightness area and hue bar, with mouse and keyboard (arrows, Shift ×10);
  - hex and R G B fields;
  - the screen eyedropper in Chrome;
  - swatches with the template's accent;
  - opens above or to the left near a window edge; Escape closes it.
  - The designer's arrow-key nudge and Delete ignore keys typed inside such popups.
- **Time:** new `src/components/time-picker.tsx` for Workflow → Publishing slots (hour, minute and AM/PM columns, every minute). It replaces typing “3:30 PM”.
- **Dates:** date fields already use the app's own calendar (`DatePicker`). No `<input type="date">` or `type="color"` is left in the app.

### Checked
- **Unit tests** (`images.test.ts`):
  - every bundled weight loads and has its license, and nearest weights are right;
  - the schema accepts the new fonts and refuses unknown ones;
  - real-width line breaking (“iiiiiiii iiiiiiii” fits on one line where “WWWWWWWW WWWWWWWW” needs two), with an ellipsis when cut;
  - rendered ink: Montserrat > 1000 px wide, Bebas Neue under 75 % of it;
  - Chinese letters fall back to system fonts.
- **A rendered sample sheet** of all 24 fonts with German letters, checked by eye.
- **Chromium against `next dev`** (scratch database, dark theme):
  - 24 fonts in 5 groups; Montserrat chosen;
  - after scrolling the page 900 px, the canvas stays at the top of the window;
  - the colour picker opens, an area click and Shift+→ on the hue set `#cc4429` on the field;
  - Real output shows the renderer's Montserrat text;
  - the slot picker gives “4:45 PM”;
  - no console errors.
- **`scripts/a11y-audit.ts`:** 58/58 pages (dark and light) with no serious or critical violations, the designer and Workflow included. The pickers were closed during the audit.

**Commands run**
```
npx tsc --noEmit                    # 0 errors
npx vitest run                      # 46 files, 329 tests pass
npx vitest run --config vitest.integration.config.ts tests/integration/images.test.ts tests/integration/image-tools.test.ts   # 16 pass, 1 skipped
next build                          # compiled
BROWSER_CHANNEL=chromium npx tsx scripts/a11y-audit.ts http://127.0.0.1:3100   # 58 ok
```

**Not verified here:** the owner's Windows PC and Chrome; the font list's per-font preview needs Chrome's customizable select (Chrome 135+), and other browsers show plain names.

## Owner report (2026-10-22): “published today, but the calendar shows it tomorrow” (malaak compton-rock)

**Report:** the Publishing Calendar showed “malaak compton-rock — published (verified)” on Friday 23 October, 5:00 PM, although it was published on the 22nd. The owner asked for a way to correct it.

**Cause:**
- The owner published the stopped draft in WordPress (the old keyword message said “publish it yourself”).
- Force continue then gave the keyword the next free slot, Friday 5:00 PM.
- When the scheduler came to schedule it, WordPress already showed the post as published. `scheduleKeywordPost` recorded PUBLISHED with the real publish time (`publishedAt`), but kept `scheduledAt` (the slot the calendar shows) and the slot's reservation.
- `verifyKeywordPublished` had the same gap.
- **Reproduced first:** an integration test on the fake WordPress, with the post published 2 h ago and the slot tomorrow. On the previous code `scheduledAt` stayed on tomorrow's slot.

**Fix:**
- **One place records a publication** (`markPublished` in `src/wordpress/schedule.ts`). When WordPress's publish time differs from the slot by a minute or more:
  - the keyword's calendar time becomes the real publish time;
  - the reserved slot is released, so another article can use it;
  - a log line says so.
- A post published at its slot is unchanged.
- **Data migration `2026-10-22-published-at-real-time`:** published, indexing-requested and indexed keywords recorded before this get the same correction once. It runs with the next `npm run start:all`, and a backup is written to `data/backups/migrations/` first.
- No button is needed: it corrects itself.

**Tests:**
- `workflow-publish.test.ts`, new: published by the owner before its slot → PUBLISHED at the real time, the reservation is gone, the calendar entry is at the real time, and no publish permit was used.
- `workflow-force-continue.test.ts`, new: the migration moves the off-slot keyword and frees its slot, keeps the on-slot one with its reservation, runs only once, and writes a backup.

**Commands run**
```
npx tsc --noEmit                    # 0 errors
npx vitest run                      # 46 files, 330 tests pass
npx vitest run --config vitest.integration.config.ts tests/integration/workflow-publish.test.ts tests/integration/migration-upgrade.test.ts   # 8 pass
next build                          # compiled
```
**Not verified here:** the owner's database; the migration runs there at the next start.

## Owner report (2026-10-22): “how do I know indexing was requested? I never signed in to Search Console in Automation Chrome”

**Report:** four published keywords showed “Sign in to Google (Search Console) in Automation Chrome, then the request is made automatically. Asked again …”. The extension had found Google's sign-in page, as designed, but the owner had no way to see the state at a glance, or to sign in from the app.

**Added:**
- **“Indexing in Search Console” panel** on the Workflow page (when the switch is on or posts are published) and on the Automation Chrome page (`src/components/indexing-panel.tsx`, `GET /api/search-console/indexing`). It shows:
  - whether Automation Chrome is signed in to Google, judged from the last answer: a request or the daily limit means signed in, Google's sign-in page means not;
  - how many requests were made and how many wait;
  - what they wait for (sign-in, daily limit, Google check);
  - the last answer, with its URL and time.
- **Sign in to Google in Automation Chrome:** a new control job `chrome.google-signin` opens Google's sign-in page in Automation Chrome, continuing to Search Console (a new window when it is already running).
  - The owner types the password themselves; the app never sees it.
  - Automation Chrome is a normal Chrome without automation flags, so Google allows the sign-in, as it does for ChatGPT.
- **Request now:** the requests that waited for the sign-in, a check or an error are made now instead of within the hour. The daily limit still waits.
- **After the first successful request**, requests that waited for the sign-in are made next, without pressing anything.
- **How the owner knows:** the keyword changes from “published” to “indexing requested”, with Google's sentence and the time. The panel counts it.

**Tests** (`tests/unit/indexing-signin.test.ts`):
- **Signed out:**
  - the overview reports two waiting for sign-in and one for the daily limit;
  - “Request now” makes the two due and leaves the daily limit;
  - a successful request brings the rest forward, and the overview then says signed in.
- **Sign-in button:** it enqueues one `chrome.google-signin` control job (no duplicate while one waits); an unknown action is refused; the worker has the handler; the sign-in URL is fixed.
- **Chromium (`next dev`, scratch database):**
  - both panels show “Google not signed in”, 2 waiting, and the last answer;
  - the sign-in button queued the job;
  - Request now answered `count: 2`;
  - no console errors.
- **`scripts/a11y-audit.ts`:** 58/58, no serious or critical violations.

**Commands run**
```
npx tsc --noEmit                    # 0 errors
npx vitest run                      # 47 files, 332 tests pass
next build                          # compiled
BROWSER_CHANNEL=chromium npx tsx scripts/a11y-audit.ts http://127.0.0.1:3100   # 58 ok
```
**Not verified here:** Google's real sign-in page in the owner's Automation Chrome.

## Owner request (2026-10-22): a screenshot as proof that indexing was requested (extension 3.4.0)

**Request:** with a screenshot of Search Console's green “Indexing requested” dialog: “after the indexing request, show a screenshot like this as proof, so I know.”

**Why not a plain screen capture:**
- `chrome.tabs.captureVisibleTab` needs either access to every website (`<all_urls>`) or a click on the extension at that moment. It also fails when the window is minimized (the owner keeps Automation Chrome minimized), and the requests run in a background tab.
- This project keeps the extension's website access narrow, so the screen capture was not used.

**How it works:**
- **Extension:** the new `pageCapture` permission lets the extension save the page itself as it stands: an MHTML copy of the page with its styles and pictures. It works in a background tab and a minimized window.
  - After Search Console answers “Indexing requested” (or the daily limit), the extension waits for the dialog to finish opening and saves the copy.
  - It uploads the copy before reporting the result, because the dashboard takes it only while the request is still open. A copy that cannot be saved never stops the request.
  - Chrome keeps the copy in a temporary file that it sometimes drops before it can be read (“A requested file or directory could not be found”): about half of the runs at first. A fresh copy is now taken, up to three times; after that, 6 of 6 runs passed.
- **Dashboard** (`POST /api/extension/gsc-proof`, `src/lib/gsc/proof.ts`):
  - **Who may upload:** only the extension holding that request (ACTIVE, `lockedBy`), with the connection key, from localhost.
  - **What is accepted:** only an MHTML file (its MIME header) of at most 15 MB, stored in `data/uploads/gsc-proof` with mode 600.
  - **Rendering:** a `gsc.proof` control job makes the worker open the copy in a headless browser with scripts off and every network request blocked, and take a 1366×900 PNG.
  - **Storage:** the PNG is stored with the article (media role `INDEXING_PROOF`, the post URL as its source), and the copy is deleted.
- **Where the owner sees it:**
  - **Search Console screenshot** link on the keyword in the keyword queue;
  - the latest screenshot (thumbnail) in the Indexing in Search Console panel.
- **What it proves:** the screenshot shows what Search Console showed after the click. Whether the page is indexed still comes only from Google's URL Inspection.

**Tests:**
- **Extension, real extension in Chromium with the fake Search Console:**
  - after the request, the page copy was saved and uploaded (it contains “Indexing requested”);
  - the worker made a 1366×900 PNG stored as `INDEXING_PROOF` with the post URL;
  - the copy was deleted;
  - the keyword queue links the screenshot.
  - The fake page has no styles, so its screenshot is plain text; a styled page renders with its styles, as checked separately.
- **Permission test:** the narrow host list is unchanged. The permissions add `pageCapture`, with the reason written in the test.

**Not verified here:**
- The real Search Console page saved and rendered.
  - Its styles are in the copy only if Chrome had loaded them.
  - A page that only draws with scripts would look different offline.
- Chrome's permission prompt for `pageCapture` on the owner's PC: an unpacked extension normally gets it on reload.
- **Unit test** (`indexing-signin.test.ts`): the upload is refused before the extension takes the request, refused for another extension, refused for a file that is not a page copy, and refused with a wrong key. Accepted, the copy is stored and a `gsc.proof` job is queued.

**Commands run**
```
npx tsc --noEmit                    # 0 errors
npx vitest run                      # 47 files, 332 tests pass (before the upload unit test); then indexing-signin + extension-version: 5 pass
npx vitest run --config vitest.integration.config.ts tests/integration/extension.test.ts   # 39/39
next build                          # compiled
```


## Owner report (2026-10-22): the tool's URL Inspection link opens Google's “404. That's an error” (extension 3.4.1)

**Report:**
- A screenshot of Google's 404 at `search-console/inspect?resource_id=sc-domain%3Atecheflux.com&id=https%3A%2F%2Ftecheflux.com%2Fandre-rock%2F`, next to the working property page `search-console?resource_id=sc-domain:techeflux.com`.
- The owner asked: “make the tool inspect the URL in Search Console”, with a video of how they do it by hand.

**Cause:**
- The `id` of a URL Inspection link is a token Google makes (in the owner's video: `id=SOXOcM6XHI3ojqg9m4ZYAhA`), not the post's URL. Google answers 404 for a link with the URL there, so the request could never be made.
- Also, the extension's Search Console script was only allowed on `search-console/*`, so it never ran on the property's own page `search-console?resource_id=…`.

**Now, as in the owner's video:**
1. Automation Chrome opens the property's Search Console page (`search-console?resource_id=<property>`).
2. It types the post's URL into **“Inspect any URL in …”** and presses Enter.
3. When the result shows that URL, it clicks **REQUEST INDEXING**, waits for “Testing if live URL can be indexed”, and reports what Google answered (“Indexing requested”, the daily limit, …). The proof screenshot is saved as before.

**Safety:**
- Before clicking, the result must show the article's URL. Otherwise nothing is requested, and the keyword says so.
- **Fallback:** if the box is not found or nothing loads, the tab opens Google's own inspection link instead. That link (`inspectionResultLink`) comes from the URL Inspection API when the Search Console key is set; it is fetched when the request is queued.
- A 404 page sends the tab back to the property page once. Over four page changes in one request end it as an error.
- The extension's site access is unchanged (`https://search.google.com/*`); only the content script's page pattern is now `https://search.google.com/search-console*`.
- **What changed in the app:** the keyword queue link now opens Google's inspection link when the app has one (“inspect in Search Console”), otherwise the property's Search Console page (“open Search Console”). It never builds a link with the post's URL again.

**Tests:**
- **Reproduced first.** The fake Search Console now answers like Google: 404 for an inspection link whose `id` is not one of its tokens. It has a property page with the “Inspect any URL in …” box. With the old code the request timed out on that 404.
- **Extension, real extension in Chromium:**
  - **Normal path:** the property page opened, the URL was typed once, REQUEST INDEXING was clicked once, INDEXING_REQUESTED was recorded, the proof was saved, and the tab was closed.
  - **New test, no box on the page:** Google's inspection link from the API is opened instead; nothing is typed, there is one click, and INDEXING_REQUESTED is recorded.
  - **Daily limit and signed out:** still reported and asked again later.
- **Unit:** a claimed request carries the property page, plus Google's link as the fallback, and the queued request keeps that link. The scheduler test uses the new property-page link.

**Not verified here:**
- The real Search Console page.
- Whether Google's real “Inspect any URL” box accepts the typed URL and the synthetic Enter. If it does not, the fallback link is used when the Search Console key is set; otherwise the keyword shows “The ‘Inspect any URL’ box was not found…” or “did not load within 90 seconds after typing the URL”.
- The box is found by its label (“Inspect any URL in …”, German “URL … prüfen/untersuchen”). Other UI languages are not recognised.

**Commands run**
```
npx vitest run                      # 47 files, 333 tests pass
npx vitest run --config vitest.integration.config.ts tests/integration/extension.test.ts -t "Search Console"   # 3/3 (typing 8.5 s, fallback 51 s, limit/sign-out 9 s)
npx vitest run --config vitest.integration.config.ts tests/integration/extension.test.ts tests/integration/workflow-publish.test.ts   # 2 files, 47/47 (extension 40, publish 7)
npx tsc --noEmit                    # 0 errors
next build                          # compiled
```

## Owner request (2026-10-22): a “Request indexing” option on the keyword queue

**Request:** with a screenshot of the keyword queue's selection bar: “add a request indexing option here”.

**What it does:**
- **Request indexing** (new, on the selection bar): Automation Chrome makes the Search Console request now for the selected published keywords, as described in the 3.4.1 section above.
  - It also works when the workflow switch “Request indexing after publishing” was off.
  - It works when an earlier request was answered (requested, daily limit, error). That request is asked again, so there is still one request per keyword.
  - A request Automation Chrome is making right now is left alone.
  - An indexed keyword is left out (“already on Google”), and an unpublished one too.
  - The keyword shows “Waiting for Automation Chrome to request indexing … (asked by you …)”, and the Indexing in Search Console panel updates at once (it refreshed only every 15 s).
  - The action is audited like the other keyword actions.
- **Labels:** the two existing buttons only record what the owner did by hand, so they are now **Mark requested** and **Mark indexed**, with a tooltip. They were “Indexing requested” and “Verified indexed”, next to which a “Request indexing” button would be confusing. Their behaviour is unchanged.
- **Found while testing:** a request made a second time got no proof screenshot. The render job's key was the request's id, so the second one was taken as a repeat. The key now also carries the run's start time.

**Also in the owner's screenshot: “Index status not checked: fetch failed”.**
- That is all Node says when Google's API cannot be reached from the PC. The error behind it is now named, e.g. “Google could not be reached from this computer (ECONNREFUSED); asked again in an hour.”
- The message used to replace what happened to the indexing request. Now the request's state stays after it: waiting and why, being made now, or “Indexing requested in Search Console at …”.
- A request asked again for a keyword already marked as requested also stays visible next to Google's answer. Before, this showed only for published keywords.

**Tests (reproduced first):**
- **`indexing-signin.test.ts`, new test:** the action was refused (“Invalid option”) before.
  - It requests two published keywords: one requested before, one never queued.
  - It leaves out the indexed and the unpublished ones, with notes.
  - It shows the status, leaves a running request alone, and a second proof screenshot is queued.
  - With the old proof key, the test fails (1 proof instead of 2).
- **`search-console-live.test.ts`, new test:** with Google's API unreachable (a closed port), the status read “Index status not checked: fetch failed” before. Now it names ECONNREFUSED and keeps the request's state.
- **Chromium smoke (scratch database, dev server):**
  - three keywords like the owner's selected (two published with “fetch failed”, one indexed);
  - the bar shows Request indexing, Mark requested and Mark indexed;
  - the toast says 2 requested, and that “Jordan Rock” is already on Google;
  - both rows show “Waiting for Automation Chrome …”;
  - the panel went from no waiting request to “1 waiting” 0.46 s after the click; no console errors.

**Not verified here:**
- The request itself on the real Search Console page (as for 3.4.1 above).
- The real network error behind the owner's “fetch failed”: it is on the owner's PC; the new message will name it.

**Commands run**
```
npx tsc --noEmit                    # 0 errors
npx vitest run                      # 47 files, 335 tests pass
npx vitest run --config vitest.integration.config.ts tests/integration/extension.test.ts -t "Search Console"   # 2/2 (request with proof; limit/sign-out)
npx vitest run --config vitest.integration.config.ts tests/integration/extension.test.ts -t "404"              # 1/1 (fallback link)
next build                          # compiled
```

## Owner report (2026-10-22): faces cut in half in a group photo (“Michael Joseph Consuelos”, featured image)

**Report:** a screenshot of a two-photo featured image (WordPress media #1362). In the left photo, four people stand side by side, and the faces at both edges are cut in half.

**Cause:**
- **The crop:** it centred on the area around all main faces, the earlier tool's rule. When that area was wider than the place, the faces at both edges were cut through. The left half of the split design is 952×1080, so it keeps only about 58 % of a 3:2 photo's width.
- **The choice of photos:** it never looked at whether a photo fits its place. Photos are ordered by the biggest face, so a group photo often comes first and lands in the narrow half.

**Fix (face locations only, never who it is):**
- **Crop** (`cropBox`, `src/images/render.ts`):
  - When the main faces fit, the crop is as before.
  - Otherwise its edges are placed between faces, padded for hair and ears, never on one. It keeps as many whole faces as fit: the bigger ones first, then those nearest the middle of the group, centred when that cuts no other face.
  - If no whole face can be kept, it centres on the biggest face.
- **Choice of photos** (`photosForPlaces`, `fitsPlace`):
  - Each place takes, of the photos just as good as the next one, one whose main faces fit it whole. “Just as good” means the same photo-check flag and the same rank (face, soft).
  - A wide group photo then moves on to the 16:9 body image, where it fits.
  - A worse photo (soft, watermarked, no face) is never taken over a better one just because it fits, and the owner's uploads keep their places.
  - The Images tab notes how many photos were placed this way.
- **What is stored:** the measured face boxes and the photo's shape are kept with the stage's photo facts.
  - A stage result saved before this change has no face boxes, so it crops as before.
  - **Regenerate images** measures again (the stage state is cleared), so it uses the new crop.

**Tests (reproduced first):**
- **Unit, `images.test.ts`:**
  - **reproduction:** a 3:2 photo with four faces side by side in the split design's left place. Before, the edge faces showed 8 % and 7 % (cut). Now each face shows whole or not at all, and at least two show whole;
  - the crop window never runs through a padded face, the 16:9 place keeps everyone, and focus without face boxes crops as before;
  - **choice:** the featured halves take the pair and the single photo, the group photo goes to the body place, and a worse photo is not preferred because it fits.

**Not verified here:** the owner's photos with the real face detector. The real MediaPipe test needs `BAS_TEST_MEDIAPIPE_DIR`; the boxes here are given, not detected.

**Commands run**
```
npx tsc --noEmit                    # 0 errors
npx vitest run tests/unit/images.test.ts   # 26/26
npx vitest run                      # 47 files, 338 tests pass
npx vitest run --config vitest.integration.config.ts tests/integration/image-tools.test.ts tests/integration/images.test.ts   # 16 pass, 1 skipped (real MediaPipe)
next build                          # compiled
```

## Owner report (2026-10-23): after “Regenerate images” — a stop at “already future”, only one photo used, crops still wrong; and a pen tool

**Report, with four screenshots:**
- The WordPress step stopped: “WordPress post #1367 is already ‘future’. The app does not change live or scheduled posts in this step.”
- Two featured images were still wrong after regenerating:
  - Linda Ripa: a close-up of two faces, one cut;
  - Michael Joseph Consuelos: a selfie of three, two faces cut.
- Omikaye Phifer: “ChatGPT gave so many images and only one was used”. The Images tab listed nine collected photos, but there were no body images.
- The owner asked to try a Google tool or another idea, and to test with 12–15 real people's photos.
- Later: “add a pen tool to the image editor, to make custom photo slots and custom elements, easy like Illustrator”.

### 1. Regenerate on a post the workflow scheduled
- **Cause:** the draft step refuses every post that is “future”, “publish” or “private”. After a regenerate, the article ran the draft step again on a post the workflow itself had scheduled.
- **Now:** the post may be updated when a workflow keyword of this article is SCHEDULED and the website still allows publishing.
  - The client never sends a status, so the post stays scheduled for its slot and nothing is published early.
  - Edits made in WordPress are still never overwritten, as before.
  - The draft step's read-back and the final check accept “future” in this case only.
- **Still left alone:** a post scheduled by anyone else, or already live.
- **Test (`workflow-publish`, reproduced first):**
  - before: NEEDS_REVIEW with the owner's message;
  - now: the title change reaches the scheduled post, which stays “future” with the same date, and the only publish permit is the scheduling itself;
  - a post scheduled outside the workflow still stops, unchanged.

### 2. Regenerate used only the new search's photos
- **Cause:** a regenerate clears the stage state, so the gallery was collected again. The new search brought back two photos, the featured design took both, and the body images had none.
- **Now:**
  - the photos collected for the article before (not removed with *Don't use*) are used again, after your uploads;
  - a new search runs only when there are fewer than four;
  - the Images tab says so.
- **Test (`image-tools`, reproduced first):** after a regenerate whose search would return one picture, all three images are made from the earlier five photos with no new search. A photo marked *Don't use* is not used again.

### 3. Crops: a face or a person is never cut
- **No search engine:**
  - Google Images is not scraped: the project's rule, and Google's terms.
  - Cloud “crop hint” services would send every photo out and need a paid key.
  - The fix stays local and offline.
- **Tested on 17 real photos.** They are free-licence photos of real people from Wikimedia Commons (credits in the scratch folder; not committed): Comic-Con and conference panels, red carpets, families, a selfie of four, a B/W group, portraits.
  - The real MediaPipe detector ran on them in Chromium here.
  - Each was rendered into the split design's 952×1080 half and a 16:9 body image, and looked at.
- **Found and fixed:**
  - **The crop rule:** keeping only some of the people (the previous fix) left half bodies at the edges, as in the owner's Linda Ripa image. Now, when the main faces do not all fit a place, the photo is shown whole on a blurred copy of itself, as the earlier tool does for tall photos. Framing “Center” or “Top” still crops. Photo choice already prefers photos that fit.
  - **False faces:** in tiles, BlazeFace found “faces” on a jacket, a man's back, a logo and a poster, and an oversized box over a turned head. They all scored 0.53–0.59, while the real small faces scored 0.6–0.89. Tile detections now need 0.6 (the whole picture keeps 0.5). The oversized box had made the four real panel faces “background”, so the crop cut them.
  - **Missed faces:** a panel guest with glasses, and most of the B/W group, were cut because their faces were never found. A person detector now runs too: MediaPipe EfficientDet-Lite0, people only, score ≥ 0.5, installed by `tools:install` and preflight.
    - A person whose face was not found gets a head box at the top of their body box: a seventh of a standing person's height, about a third of a seated one's.
    - Only people at least 40 % as tall as the tallest count.
    - The head box counts like a face for fitting and centring.
    - A single portrait (a person as wide as the photo) is unaffected, because the found face is what counts.
- **Result on the 17 photos:**
  - in the narrow half, no face or person is cut through;
  - groups of four or more and the B/W group are shown whole;
  - the Comic-Con panel keeps its four seated guests whole;
  - portraits are cropped as before.
  - One panel host turned to the microphone is found by neither detector, and is left out of that crop entirely rather than cut.
- **Unit tests:**
  - the whole-photo rule, with every face whole, and the crop as before without face boxes;
  - `cropBox` for the 16:9 and narrow places, and a fitting pair cropped around both;
  - `headsOfPeople`: seated, standing, background, and a portrait with its face.

### 4. Pen tool (Image Template designer)
- **Data:**
  - pen points are stored as fractions of the layer box, with cubic-curve handles, so resizing the box keeps the shape;
  - a photo place can have shape “path”;
  - a new `path` layer draws a filled shape or an open line;
  - the template schema validates both.
- **Drawing:**
  - **Pen shape** (key P) and **Pen photo slot** in the toolbar, with a hint bar, **Finish** and **Cancel**;
  - click for a corner, click and drag for a curve (mirrored handles);
  - click the first point to close; Enter or a double click finishes; Backspace or Ctrl+Z removes the last point; Esc cancels.
- **Editing a selected pen layer:**
  - drag a square to move a point, drag a round handle to bend the curve (Alt: one side only);
  - double-click a point: corner ↔ curve; double-click the line: add a point, splitting the curve so the shape stays; Alt-click a point: remove it;
  - each drag is one undo step, and the layer box follows the drawn line, curves included.
- **Properties:** fill, border and “Closed shape”. *Use as photo slot* turns a closed shape into a photo place; a photo place offers Shape “Pen shape”.
- **Renderer:**
  - the photo is cut to the shape, with its border inside it;
  - a pen shape's border is drawn whole, half outside its box;
  - the designer shows the same (CSS clip-path for photos, SVG for shapes).
- **Tests:**
  - **unit:** geometry (curve bounds, back to the canvas), schema, point insert/toggle, and renderer pixels (photo inside the triangle, background outside, a 40 px border above an 8 px-tall line);
  - **Chromium smoke on a scratch database:**
    - drew a photo slot with one curve: 4 points and 2 handles shown;
    - dragged a point: X and width followed;
    - drew a shape with Enter, checked the Real output from the production renderer, and saved;
    - no console errors;
    - clicked coordinates landed exactly (300, 200, 400 × 400).

**Not verified here:**
- The owner's own photos and post #1367.
- The person model download on the owner's PC: `npm run start:all` installs it; if it fails, crops use faces only.
- How fast detection runs on the owner's PC: here, about 2–3 s per photo for both models.
- Touch or pen-tablet input in the designer (mouse only).

**Commands run**
```
npx tsc --noEmit                    # 0 errors
npx vitest run tests/unit/images.test.ts   # 30/30
npx vitest run --config vitest.integration.config.ts tests/integration/workflow-publish.test.ts   # 8/8
npx vitest run --config vitest.integration.config.ts tests/integration/image-tools.test.ts -t "Regenerate images"   # 1/1
real-photo harness (scratch): 17 Commons photos, real MediaPipe face + person detection, contact sheets checked by eye
Chromium smoke of the pen tool (scratch database, dev server)
npx vitest run                      # 47 files, 342 tests pass (final head)
BAS_TEST_MEDIAPIPE_DIR=<scratch mediapipe> npx vitest run --config vitest.integration.config.ts tests/integration/image-tools.test.ts tests/integration/images.test.ts tests/integration/workflow-publish.test.ts   # 3 files, 26/26 (the real-MediaPipe test ran: not skipped)
next build                          # compiled
```

## Owner request (2026-10-23): the tool as a Windows program (.exe), on its own branch

**Request:**
- “start the .exe work”, on another branch, without ending the Node.js tool;
- it need not use Chrome (“you can build your own browser”);
- the way it works may change, but every feature stays, and it should not take long.

**Branch:** `claude/desktop-app`, on top of `claude/confident-brown-pwlrz6`. The Node.js tool (`npm run start:all`) is unchanged and keeps working.

**What the app is** (`desktop/`, Electron 44.7.0 for the window only):
- **Startup:** one window with the dashboard; the server (`next start`) and the worker run hidden on a bundled Node.js 26.11.1 (Windows build, SHA-256 checked against nodejs.org). The migration and settings steps (preflight, with a backup first) run at every start, and a start-up page shows each step.
- **Data folder:** chosen at the first start, either the one `npm run start:all` uses or a new one. The `.env` next to it is read too. Both cannot run at once: if port 3000 is busy, the app says so and offers Retry.
- **Tray:** closing the window keeps the app there, so the workflow keeps running. The tray offers Open, Automation Chrome, the data folder, the log, Start with Windows, Keep running, Another data folder, and Quit.
- **Quit:** stops the worker over its IPC channel (Windows has no signals for child processes), then the server. A worker change makes this safe: it stops as on Ctrl+C, and also when the app's channel closes.
- **Window security:**
  - sandboxed and context-isolated, with no Node access;
  - only `localhost:3000` is shown; every other address opens in the default browser;
  - no permissions except copying text;
  - the dashboard's own Host, Origin and CSRF checks still apply.
- **Browser for ChatGPT and Search Console:** still Automation Chrome with the extension.
  - An embedded browser would hit Google's block on sign-ins in embedded browsers, and could only pass it by pretending to be Chrome, which this project does not do.
  - Porting the extension would change working features.
  - So every feature stays as it is, as the owner asked.
- **Installer** (`electron-builder` 26.17.0, NSIS):
  - per user, no administrator, desktop and Start-menu shortcuts;
  - the data folder is never inside the installation and never deleted;
  - not code-signed, so SmartScreen may warn.
- **Build:** `.github/workflows/desktop.yml` builds it on `windows-latest` (npm ci, build, typecheck, `desktop/prepare.mjs`, `electron-builder --win nsis`) and uploads the installer as the artifact `Blog-Automation-Studio-Setup`.

**Found while testing:** electron-builder silently leaves `node_modules` out of a folder copied as `extraResources`, so the first packaged app failed at the migration step (`prisma/build/index.js` missing). `node_modules` is now listed as its own resource.

**Tested here (Linux, the same code packaged with `--linux` and `electron-builder --dir`, under Xvfb with Playwright's Electron driver):**
- the start-up page showed, then the dashboard opened 12 s after launch on a new data folder (migrations, settings), with the Overview page and the worker online;
- the worker held its lock while running;
- Quit took under 1 s: the log shows “Worker stopped (desktop app)” and the lock was released.

**Not verified here:**
- **The Windows installer itself:** it is built by the workflow on GitHub's Windows runner. Its first run is the check of the Windows build.
- The app on the owner's PC: SmartScreen, the tray, Start with Windows, the owner's data folder, Automation Chrome launched from it.
- Unit tests on Windows: the workflow runs the typecheck only; tests run on Linux as before.

**Commands run**
```
cd desktop && npm install                      # electron 44.7.0, electron-builder 26.17.0 (allowScripts: electron only)
node desktop/prepare.mjs --linux               # bundle: app 757 MB, runtime 144 MB; SHA-256 checked
npx electron-builder --dir --linux             # desktop/dist/linux-unpacked
xvfb-run node <smoke>                          # start, Overview, worker online, Quit with a safe worker stop

## Owner report (2026-10-23): ChatGPT showed about 6 photos, the article got 2 (extension 3.4.2)
The Images tab listed only `upload:gallery-1` and `upload:gallery-5`, while ChatGPT's gallery showed about six photos (one a broken-picture icon, two the same winter photo, one a collage).

**Cause (reproduced in the fake ChatGPT before the fix):**
- **Viewer read wrongly.** The extension took “the largest picture in the viewer”, measured without looking at where it was.
  - A viewer that slides its pictures side by side keeps the others just beside its window.
  - A viewer that fades keeps them all stacked with opacity 0.
  - In both, every picture counted as fully shown, so the first one won at every step. The loop then stopped after one large picture.
  - Tests with the old adapter: carousel saved 1 of 6 large pictures, fade 1 of 4.
- **Viewer without “Next”.** It gave one large picture (lightbox test: 1 of 5).
- **Thumbnails only.** The rest of the photos were then only the small thumbnails, and the app leaves those out (smaller than 250 px). That fits the numbering: pictures 2–4 were dropped.
- **Regenerate reused thumbnails.** “Regenerate images” reused *every* gallery picture saved before, including those small thumbnails (test: “6 photo(s) collected before”, a 240×135 thumbnail among the photos).

**Fix:**
- **Extension 3.4.2:**
  - `shownPicture` counts only the part of each picture really on screen: inside the window and every clipping parent, times its opacity.
  - When the viewer did not go through all its pictures (no “Next”, or a picture that stopped changing), each gallery photo is opened by itself, as a person would, and its large picture is saved.
  - A viewer that ended by itself (“Next” turned off, or back to the first picture) is not opened again.
  - That pass never clicks a picture that links to another site (it would open a tab), and it stops after two pictures that open no viewer.
  - Large pictures are never left out for a caption word such as “style icon”; the avatar/logo/icon words now apply only to pictures under 120 px.
  - Pictures inside the viewer are not counted as gallery thumbnails.
- **Task log:** the extension reports what it saw, and the task log shows it with the answer. It reads like “Gallery: 6 picture(s) in the gallery (0 not shown by the page), 6 opened large, … saved, … reported as link(s).” (the carousel test).
- **App:**
  - The Images tab notes say how many pictures came in (saved by Automation Chrome / links), how many were skipped as small, and how many as near-duplicates of a larger copy. These notes come before the notes about each link.
  - Regenerate reuses only earlier gallery photos of at least 250 px on both sides.

**Tests:**
- **Extension integration (fake ChatGPT):** new viewers `carousel` (6), `fade` (4) and `lightbox` (5). Each saves every large picture, all different, and the task log carries the report. The earlier gallery tests (4 + link opens the viewer once, “+10”, broken pictures) still pass.
- **Integration:**
  - The ChatGPT image-search pipeline test checks the new “4 gallery picture(s) received (3 saved by Automation Chrome, 1 link(s))” note.
  - The regenerate test has a thumbnail in the first search, and it is not reused (5 photos, not 6).

**Not verified here:**
- The real ChatGPT viewer. Its markup was not available, so the fix covers the three viewer kinds above.
- After the owner updates and reloads the extension (3.4.2), the next image search's task log line shows what the real page gave.
- Two tiles of the same photo still count once, and another site's collage is still kept out of the body images by the photo check. This is unchanged and intended.

**Commands run**
```
npx vitest run --config vitest.integration.config.ts tests/integration/extension.test.ts -t "viewer: the large picture"   # before: carousel 1/6, lightbox 1/5 (fail); after: 3/3
old adapter.js with the new tests: carousel 1 of 6, fade 1 of 4 (fail), restored
npx vitest run --config vitest.integration.config.ts tests/integration/image-tools.test.ts -t "Regenerate images"   # before: “6 photo(s) collected before” (fail); after: pass
npx tsc --noEmit                    # 0 errors
npx vitest run                      # 47 files, 342 tests pass
npx vitest run --config vitest.integration.config.ts tests/integration/image-tools.test.ts tests/integration/images.test.ts   # 17 passed, 1 skipped (real MediaPipe, no BAS_TEST_MEDIAPIPE_DIR)
npx vitest run --config vitest.integration.config.ts tests/integration/extension.test.ts   # 43/43
(after the last change: the link/no-viewer guard) the 6 gallery tests of extension.test.ts   # 6/6; npx tsc --noEmit   # 0 errors
next build                          # compiled (final head)
```
Merged into `claude/desktop-app` as well (typecheck 0 errors there), so the Windows installer carries it.

## Owner report (2026-10-23): the installed app stopped at “The data could not be prepared”
The owner installed the Windows app (to `C:\New folder\Blog Automation Studio`) with the data folder `F:\claude\Automation-2\data`. The app stopped with “prisma migrate deploy failed”, and the log showed `Cannot find module 'fast-check'` (required by `prisma → @prisma/config → effect`).

**Cause:**
- `desktop/prepare.mjs` copied `node_modules` minus a hand-written list of “test tools”, and `fast-check` was on that list. The Prisma CLI loads it for every migration.
- The Linux check passed only because the bundle sat inside the repository: Node.js found `fast-check` in the repository's own `node_modules`, which an installed app does not have.
- **Reproduced here:** the old bundle, copied outside the repository, fails with the owner's exact error.

**Fix (desktop 3.0.1):**
- **`prepare.mjs`:** the bundle's `node_modules` now holds exactly what the tool loads. That is found as Node.js finds it: the tool's dependencies plus the Prisma CLI (migrations) and tsx (the worker and the start-up steps), and everything those depend on, which on this machine came to 111 packages. Packages for other systems are left out, and a needed package that is not installed stops the build.
- **New `desktop/check-bundle.mjs`:** copies the bundle to a new temporary folder outside the repository and runs it there with its own Node.js:
  - the start-up steps on a new data folder;
  - then the dashboard server and the worker;
  - it fails unless the dashboard answers HTTP 200 and the worker runs.
- **Windows workflow:** runs this check before it builds the installer.

**Tests:**
- `check-bundle.mjs` on the old bundle: “Cannot find module 'fast-check'”, exit 1.
- On the new bundle: migrations and settings ✓, dashboard HTTP 200 and worker running ✓, exit 0.

## Owner request (2026-10-23): a two-photo featured image shows at most 2 people per photo
“If the featured image has 2 photos, each photo should have at most 2 people. If there is no photo with 2, then 3; if none with 3, then 4, then 5 … If the featured image has 1 photo, any number of people.”

**What changed:**
- **New `chooseFeatured`** (`src/worker/pipelines/images.ts`) picks the featured photos.
  - **Two or more photo places:** each place takes the best photo with at most 2 people. When there are no more such photos, the limit goes up one person at a time (3, then 4 …), place by place.
  - **Inside that limit, nothing else changes:** photos keep the existing order (face, size, sharpness, watermark last), and a place still takes an equally good photo whose people fit it whole.
- **Single-photo featured design:** works as before, with any number of people.
- **Left alone:**
  - Your uploads keep their places.
  - Photos whose people are unknown (no face detector) are not moved.
  - The photos not picked keep their order for the body images.
- **What counts as people:** the main faces plus the people whose face was not found (head boxes from the person detector). The same counts are already used for the crops.
- **Images tab notes:**
  - when a photo with more than 2 people had to be used;
  - how many photos with more people went to the body images instead.

**Tests:**
- **Unit, 5 new:**
  - two places take the photos with 1 and 2 people, and the rest keep their order;
  - the limit goes up to 3 when only one photo with 2 exists, and to 4 when there is none with 2 or 3;
  - one place takes the first photo, with no limit;
  - uploads and unknown counts stay in place;
  - the fit rule still applies within the limit.
- **Real photos (scratch, 13 Commons photos, real face and person detectors):**
  - counted 4, 2, 1, 2, 7, 4, 4, 1, 1, 4, 0, 5, 1 people;
  - in file order, the two-photo design picked the ones with 2 and 1, and skipped the first photo (4 people);
  - with only group photos left, it picked the two with 4.
  - Two photos counted lower than a viewer might expect. Both were checked by eye:
    - 08 shows one woman in front, and the people behind her are small, so they don't count;
    - 13 is a graduation cap toss with faces turned up, where the detectors found 1 person.

**Not verified here:**
- The owner's own articles.
- **Crowds whose faces are turned away can count low,** as photo 13 did. Such a photo can then pass as “at most 2 people”.

**Commands run**
```
npx tsc --noEmit                    # 0 errors
npx vitest run                      # 47 files, 347 tests pass
npx vitest run --config vitest.integration.config.ts tests/integration/image-tools.test.ts tests/integration/images.test.ts   # 17 passed, 1 skipped
BAS_TEST_MEDIAPIPE_DIR=<scratch> npx vitest run --config vitest.integration.config.ts tests/integration/image-tools.test.ts -t "real MediaPipe"   # 1/1
scratch harness: 13 real photos, people counts and featured picks (above)
```

## Owner request (2026-10-23): the desktop app without a “port system” (shared parts, extension 3.4.3)
The owner sent a screenshot of the desktop app's “Port 3000 is already in use. Is npm run start:all still running?” and asked to remove the port system. These are the parts the desktop app (markroger12/Automation-2#3) needs from the tool itself.

- **`GET /api/instance`** (new, loopback only like every route) answers which tool this is and a fingerprint of its data folder. That is a SHA-256 of the folder's path, 16 hex digits; the path itself is never shown.
  - The desktop app checks the ports 3000–3010 with it.
  - When the tool already runs on the same data folder (e.g. `npm run start:all`), the window shows that one instead of starting a second copy.
  - Otherwise the dashboard starts on the first free port.
- **Extension 3.4.3:** when the saved dashboard address answers nothing, or answers but does not know the connection key (another data folder), the extension looks on 127.0.0.1 ports 3000–3010.
  - It keeps the first one whose dashboard accepts its key, then saves that address.
  - It looks at most once every 15 s.
  - The next tick sends a full hello again.
- **Start-up steps in the desktop app (`BAS_DESKTOP=1`):**
  - no `.env` is written into the installation folder;
  - no “Node.js 26+ required” warning (the app runs the tool on its own Node.js);
  - messages without `npm run …`;
  - the migration error names the real backup folder.

**Tests:**
- **Integration (extension), reproduced first:**
  - The dashboard moved to another free port in 3000–3010, and the saved address answers nothing.
  - The old 3.4.2 code, with only its version number changed, timed out (“Timed out waiting for ChatGPT response”).
  - 3.4.3 completes the job on the new port and saves that address.
- **Unit:** the data-folder fingerprint is the same with a trailing slash, different for another folder, and the answer never contains a path.

**Commands run**
```
npx tsc --noEmit                    # 0 errors
npx vitest run                      # 48 files, 348 tests pass
npx vitest run --config vitest.integration.config.ts tests/integration/extension.test.ts -t "moved to another local port"   # old background.js: fail (timeout); new: pass
```

## Owner request (2026-10-23): desktop app 3.1.0 — no port errors, nothing to install, lighter
Owner, after installing: fix “The data could not be prepared” (the desktop 3.0.1 entry above). Also:
- “make it so the laptop needs no Node.js or anything, like Discord”;
- “end this port system, since it runs directly in Windows” (with a screenshot of “Port 3000 is already in use”);
- “make it light”.

**What changed:**
- **Nothing to install:**
  - The tool now runs on Electron's built-in Node.js (24.21.0, Electron 44.7.0) instead of a separate Node.js 26.11.1 download.
  - The whole test suite passes on that Node.js: unit 347/347, and integration 9 files, 54 passed, 1 skipped (real MediaPipe not set).
  - Desktop runs use no npm wording, and no `.env` is written into the installation.
- **No port system:**
  - **Already running:** when the tool already runs on the same data folder (`/api/instance` fingerprint), the window shows that dashboard.
  - **Free port:** otherwise the dashboard starts on the first free port from 3000 to 3010, and the extension (3.4.3) finds it there.
  - **No stray copies:**
    - the dashboard server gets a channel to the app plus `desktop-child-guard.cjs`, and the worker already had one;
    - both stop by themselves when the app is gone, even after a crash, so no stray copy keeps a port.
  - The “Port 3000 is already in use” dialog is gone. The only case left is “no free port from 3000 to 3010”.
- **Lighter:**
  - **Packages:** `prepare.mjs` takes only what the tool loads at run time. That is the imports of the worker and start-up steps (found with esbuild), the packages the built server requires, plus Next.js, React, the Prisma CLI and tsx, with their dependencies.
  - **Left out:** the icons (compiled into the pages), TypeScript (an optional peer) and Next.js's compiler.
  - **Next.js settings:** they ship as `next.config.mjs`. Before this, without its compiler, `next start` tried to install packages by itself; `check-bundle.mjs` now fails if anything is installed while the app runs.
  - **Other trims:** source maps, Electron locales other than English, and maximum installer compression.
  - **Sizes on Linux:**
    - the bundle: 520 MB (before: `node_modules` alone 707 MB, plus Node.js);
    - the packaged app: 793 MB (before: 1.2 GB).
- **Installer:** one click like Discord, for this Windows user only, and it starts the app.
- **Windows workflow:**
  - `check-bundle.mjs` runs on Electron's Node.js;
  - then the installer is installed silently;
  - then the app is started once with `--smoke-test` on a new data folder. It must report “dashboard answers; worker running; data folder matches”.

**Tests (Linux, the packaged app outside the repository, Xvfb):**
1. **New data folder:** passed on port 3000. Quitting stopped the worker safely (“Worker stopped (desktop app)”), and no process was left.
2. **Same data folder already running:** the tool's dashboard ran on 3000 with the same data folder, and the app showed it without starting a second copy.
3. **Port 3000 held by another data folder's dashboard:** the app started its own on 3001 and passed.
4. **Crash:**
   - `kill -9` of the app's main process: its server and worker were gone within 6 s.
   - The next start on that data folder passed (worker running).
5. **Extension (3.4.3):** finds a dashboard moved to another port (the shared entry above).

**Windows ([run 39942387564](https://github.com/markroger12/Automation-2/actions/runs/39942387564), windows-latest):**
- **Bundle check:** on Electron's Node.js, outside the repository: migrations ✓, dashboard HTTP 200, worker running, nothing installed.
- **Installer:** `Blog-Automation-Studio-Setup-3.1.0.exe` is 220 MB (the artifact zip 230 MB; before: 322 MB). It installed silently to `%LOCALAPPDATA%\Programs\blog-automation-studio-desktop`, which takes 782 MB.
- **First start of the installed app (`--smoke-test`, new data folder):**
  - migrations and settings ran, and the face and person detectors were downloaded;
  - the dashboard came up on port 3000;
  - the worker started on “Node 24.21.0”;
  - result: “dashboard http://localhost:3000 answers; worker running; data folder matches”;
  - Quit stopped the worker safely (“Worker stopped (desktop app)”).

**Not verified here:**
- The installer on the owner's Windows PC.
- That the one-click installer replaces the earlier install in `C:\New folder\Blog Automation Studio`. If that copy stays, it can be removed in Windows Settings → Apps; the data folder is never deleted.

## Owner report (2026-10-23): Search Console's tab closed before the request finished, no screenshot (extension 3.4.4)
The owner sent:
- a keyword row stuck at “Automation Chrome is requesting indexing … 12:10:46Z”;
- the indexing panel's “Google showed a check (‘I'm not a robot’) … human check for techeflux.com/michael-consuelos/ · 5:11 pm”;
- a screen recording.

In the recording, Automation Chrome:
- typed the URL;
- Search Console showed “Retrieving data from Google Index”, then the result;
- REQUEST INDEXING was clicked, and the “Testing if live URL can be indexed” dialog was running;
- about 15 s later the tab closed.

No check was ever on screen.

**Cause:**
- `gsc.js` counted any reCAPTCHA frame on the page (`iframe[src*="recaptcha"]`) as a check.
- Google's pages load an invisible reCAPTCHA: a hidden badge (`size=invisible`) and a challenge frame kept off screen.
- So the request was reported as HUMAN_CHECK during the live test and the tab was closed.
- The screenshot is made only for an answered request, so there was none.
- **Reproduced first:** with the fake Search Console carrying an invisible reCAPTCHA as Google loads it, 3.4.3 reported HUMAN_CHECK within 7 s.

**Fix (extension 3.4.4):**
- **What counts as a check:**
  - a reCAPTCHA frame that is shown: not `size=invisible`, visible, on screen and at least 60 × 60 px;
  - or Google's “unusual traffic” form.
- **A check Google really shows:**
  - the tab and its window come to the front, with a notification “Search Console wants a check”;
  - the request waits until the owner completes it, up to Settings → Advanced → human-check pause (10 min by default, as for ChatGPT);
  - then it goes on: live test, Google's answer, screenshot;
  - when Google's answer appears while a check seems to be there, it is taken.
- **Not completed in time:** HUMAN_CHECK, with “… it was not completed within 10 min”. The keyword and panel say to press “Request now” and complete the check in the window that comes to the front.
- **Background timer:** 6 min plus twice the pause (before: a fixed 6 min).

**Tests (integration, the real extension in Chromium):**
- **Invisible reCAPTCHA on the page:** INDEXING_REQUESTED and a screenshot (before: HUMAN_CHECK).
- **A shown check that the owner completes after 3 s:** the live test goes on, INDEXING_REQUESTED and a screenshot (before: HUMAN_CHECK at once).
- **A shown check never completed:** HUMAN_CHECK only after the pause (6 s in tests), with “not completed within 6 s”.
- **The earlier Search Console tests:** typing path, inspection link, daily limit and signed out still pass.

**Not verified here:**
- The real Search Console with 3.4.4 (it needs the owner's signed-in account).
- How the real “I'm not a robot” challenge is laid out. The rule is a reCAPTCHA frame shown on screen.

**Commands run**
```
npx vitest run --config vitest.integration.config.ts tests/integration/extension.test.ts -t "invisible reCAPTCHA|really shows waits"   # 3.4.3: 2 failed (HUMAN_CHECK); 3.4.4: 2 passed
npx vitest run --config vitest.integration.config.ts tests/integration/extension.test.ts -t "Search Console|indexing is requested|inspection link|daily limit|reCAPTCHA|really shows"   # 5/5
npx tsc --noEmit                    # 0 errors
npx vitest run                      # 48 files, 348 tests pass
npx vitest run --config vitest.integration.config.ts tests/integration/extension.test.ts   # 46/46
```

## Owner report (2026-10-23): indexing works, but only after the owner opens Automation Chrome (extension 3.4.5)
“Indexing happens, but I have to open Automation Chrome myself; make it open Chrome for indexing if it is closed.”

**What was already there:** the worker opens Automation Chrome when an indexing request is due and Chrome is not running (`currentWork` counts due and running Search Console requests).

**What was missing, the closed-windows case:**
- With all its windows closed, Chrome can keep running in the background (Windows: “Continue running background apps when Google Chrome is closed”).
- The worker then saw “already running” and opened nothing.
- The extension, still connected, claimed the request, but `chrome.tabs.create` needs a window, so the request never started.
- For ChatGPT prompts, the worker already opened a window in such a Chrome (“stalled prompt”). For indexing requests it did not.
- **Reproduced first:**
  - **extension:** the real extension in Chromium with every window closed; the request never finished (“Timed out waiting for indexing outcome”);
  - **worker (unit):** the old `chrome-autostart.ts` failed the new tests.

**Fix:**
- **Extension 3.4.5:** when Chrome has no normal window, the Search Console tab is opened in a new, unfocused window. The Search Console tab is closed after the request, as before.
- **Worker:** a due indexing request nobody picks up for 90 s, while none is being made, is “stuck” like a prompt. A window is opened in the running Chrome, once per request, with the same cooldown and a line in Logs (“A Search Console indexing request waited 90 s+ … a ChatGPT window was opened in it”). A request waiting behind one being made does not count.
- **README:** says the worker opens Chrome for due indexing requests too, and that Logs says why when it did not.

**Tests:**
- **Integration:** Automation Chrome running with no window open → the request completes (INDEXING_REQUESTED) and its tab is closed.
- **Unit:**
  - with the real database: a due request waiting 2 minutes is stuck; with another request running, it is not;
  - the tick with Chrome running: a window is opened once for that request, and the log line is written.

**Not verified here:**
- The owner's Windows Chrome in background mode.
- If Chrome still does not open, check Settings → Browser (“open Automation Chrome by itself”) and Logs: the reason is written there once.

**Commands run**
```
npx vitest run tests/unit/chrome-autostart.test.ts   # old chrome-autostart.ts: 3 failed; new: 10/10
npx vitest run --config vitest.integration.config.ts tests/integration/extension.test.ts -t "no window open"   # 3.4.4: timed out; 3.4.5: pass
npx tsc --noEmit                    # 0 errors
npx vitest run                      # 48 files, 350 tests pass
npx vitest run --config vitest.integration.config.ts tests/integration/extension.test.ts   # 47/47
```

## Owner report (2026-10-23): articles queued by the workflow get no category chosen

**Cause:**
- A workflow keyword has no category of its own. Every workflow article took the website's default category, which a category sync sets to “Uncategorized” (or the first category).
- Tigram's CATEGORY stage (ChatGPT chooses one existing category) runs only when the task has no category. The default looked like the owner's choice, so the stage was skipped: in the workflow, and in Single Article / Bulk when the category was left to the writer (“Let the CATEGORY stage choose”, “chosen by the writer”).
- Celebrity had no category stage at all.
- **Reproduced first:** the new `tests/unit/category-choice.test.ts` failed 7/7 on the old code.

**Fix (owner decision: ChatGPT chooses):**
- **One CATEGORY stage for both writers** (`src/worker/pipelines/category.ts`):
  - ChatGPT chooses one of the website's synced categories; “Uncategorized” is offered only when there is no other;
  - with one category left it is taken without a prompt;
  - an answer naming no existing category keeps the website's default, with a warning.
- **When it runs:**
  - for a task without a category, and for every workflow task (also those queued before this fix, which carry the default as a placeholder);
  - never once the WordPress draft exists (`wpPostId`): the saved post keeps its category, which the draft checks compare.
- **Celebrity:** a CATEGORY stage after QUICK_BIO, with its own prompt (Prompt Manager: “Celebrity — Category”, seeded at start). A category chosen in Single Article or a Bulk row skips it. Celebrity tasks still get the website default at creation, so the pre-check is unchanged.
- **Tigram:** without a chosen category the task no longer takes the website default at creation, in Single Article and Bulk too. The CATEGORY stage chooses, with the default as the fallback.

**Tests:**
- **New `tests/unit/category-choice.test.ts` (7):**
  - workflow Celebrity: one category prompt, without “Uncategorized”, result “Celebrities”;
  - workflow Tigram on a website whose default is “Uncategorized”: the stage runs;
  - Single Article Tigram left to the stage: no default at creation, the stage runs;
  - an owner-chosen category: no prompt, the stage is skipped;
  - no matching answer: the default is kept, with a note;
  - an existing draft: no prompt, the category is unchanged;
  - Bulk preview: a Tigram row without a category stays empty, a Celebrity row takes the default.
- **`prompt-seed.test.ts`:** 16 shipped prompts instead of 15.

**Not verified here:**
- The owner's own websites and their category names (German installs: “Unkategorisiert”/“Ohne Kategorie” are treated as “Uncategorized”, “Allgemein” is not).

**Commands run**
```
npx vitest run tests/unit/category-choice.test.ts   # old code: 7 failed; new: 7/7
npx tsc --noEmit                    # 0 errors
npx vitest run                      # 49 files, 357 tests: 356 pass, prompt-seed failed on the old count of 15
npx vitest run tests/unit/prompt-seed.test.ts   # after the update to 16: 3/3
npx vitest run --config vitest.integration.config.ts tests/integration/migration-upgrade.test.ts tests/integration/images.test.ts tests/integration/workflow-publish.test.ts   # 20/20
```

## Owner report (2026-10-23): “sometimes the tool uses the default template by itself”

**Cause:**
- The owner's screenshot (“Who Is Linda Ripa? All About Kelly Ripa's Sister”) shows the built-in single-photo design (`presetSingle`: title band, accent bar, corner logo).
- That design replaces the owner's two-photo featured design when the article has only one usable photo. The image search had run once, and a search that found one photo was not repeated.
- **Reproduced first:** a new integration test with one photo from the first search; the old code searched once only (`[false]`, expected `[false, true]`).

**Fix (owner decision: search again first):**
- When the featured design has more photo places than the usable photos (collages not counted), ChatGPT is asked for photos once more, in a new chat (`IMAGE_SEARCH`, part `gallery-more`). This happens once per run, unless the photo source is Commons only or the gallery already holds 10.
- The new photos join the ones found before, and the selection runs again. The photo check is asked again for the bigger set (part `check-2`), so an answer for the old set is never reused.
- Only when that brings nothing more is the single-photo design used, with the note as before.
- The Images tab says “Only N photo(s) for the M-photo featured design: ChatGPT image search once more (new chat): K usable photo(s).”

**Tests:**
- **`tests/integration/images.test.ts`, new:**
  - another photo found: two searches (article chat, then a new chat), the two-photo design takes both, no single-photo note;
  - nothing found: two searches only, then the single-photo design with its note.

**Not verified here:**
- Real ChatGPT answers. A person with very few photos online still gets the single-photo design.

**Commands run**
```
npx vitest run --config vitest.integration.config.ts tests/integration/images.test.ts -t "once more in a new chat first"   # old code: failed ([false]); new: pass
npx tsc --noEmit                    # 0 errors
npx vitest run                      # 49 files, 357 tests pass
npx vitest run --config vitest.integration.config.ts tests/integration/images.test.ts tests/integration/image-tools.test.ts   # 18 pass, 1 failed: "general article" stopped at the fake WordPress login (60 s timeout, before any image step)
npx vitest run --config vitest.integration.config.ts tests/integration/images.test.ts -t "general article: plan"   # re-run alone: pass
```

## Owner request (2026-10-23): “the browser inside the app” — dashboard side (extension 3.4.6)

The desktop app (markroger12/Automation-2#3) gets its own ChatGPT tab, in which the extension's ChatGPT scripts run. Google and Search Console stay in Automation Chrome: Google refuses sign-ins in a browser built into another app, and the app is never disguised as Chrome. This branch has the dashboard's part, which changes nothing without the desktop app.

**Dashboard (`src/lib/agent/desktop.ts`, `handler.ts`):**
- **The app's key:** the desktop app makes a key at each start and gives it to its dashboard server in `BAS_DESKTOP_AGENT_KEY` (never stored). The agent endpoints accept it as well as the connection key.
- **Bound to its install id:**
  - the app's key works only with install id `desktop-app`, and that id only with the app's key;
  - so the extension can never act as the app, nor the app as the extension (403);
  - without the env variable (npm run start:all), nobody can use the id (401).
- **While the app's ChatGPT tab is connected** (a hello within 75 s, not paused):
  - prompts go to it only, and the extension's claims get `reason: 'in-app'`;
  - the extension's hello says `chatgptInApp: true`;
  - the app is never given a Search Console request (`gsc-claim` → `not-here`);
  - a paused hello (the owner switched ChatGPT back to Automation Chrome) ends this at once; 75 s without a hello (app closed) ends it too.
- **Log:** the first hello writes “The desktop app's ChatGPT tab connected (scripts v…)”.

**Extension 3.4.6:**
- with `chatgptInApp` it opens no ChatGPT tab, claims nothing and polls at the idle rate. The badge is “APP”, and the popup says that ChatGPT runs in the desktop app;
- Search Console requests run as before.

**Worker (`chrome-autostart.ts`):**
- **While the app runs ChatGPT:** queued articles and prompts no longer open Automation Chrome. A due indexing request opens it as Chrome's own **app window with Search Console** (`--app=https://search.google.com/search-console`; the real Chrome, its profile, no automation flags).
- **When the window opens:** if Chrome is not running, or for a request stuck 90 s while Chrome runs without a window. Chrome closes again 2 minutes after the requests, as before.
- **“Extension connected”** now counts Automation Chrome's extension only, not the app's tab.

**Tests:**
- **`agent.test.ts`, new:**
  - the app's key with its id (200), with another id (403);
  - the extension's key with the app's id (403), a wrong key (401);
  - the extension told `chatgptInApp` and refused (`in-app`), the app given the prompt, `gsc-claim` → `not-here`;
  - 75 s later or paused, the extension takes ChatGPT again;
  - no env variable → 401.
- **`chrome-autostart.test.ts`, new:**
  - with the app connected, a waiting prompt needs no Chrome;
  - a due request launches `{ searchConsole: true }`, or `{ allowRunning: true, searchConsole: true }` when it is stuck in a running Chrome;
  - the launch command has `--app=https://search.google.com/search-console` and the Automation Chrome profile, with no remote-debugging or automation flags.
- **`extension.test.ts`, new (real extension in Chromium):**
  - with the app's agent connected: no chatgpt.com tab, no claim, the prompt still WAITING, and the Search Console request completes (INDEXING_REQUESTED);
  - on 3.4.5's background the test fails (a ChatGPT tab is opened).

**Not verified here:**
- Chrome's `--app` window with the owner's Google account on Windows (the window is Chrome itself; Google's rule is about embedded browsers and automation).

**Commands run**
```
npx vitest run tests/unit/agent.test.ts tests/unit/chrome-autostart.test.ts tests/unit/extension-version.test.ts   # 7 + 12 + 2 pass
npx vitest run --config vitest.integration.config.ts tests/integration/extension.test.ts -t "desktop app's own ChatGPT"   # 3.4.5 background: failed (ChatGPT tab opened); 3.4.6: pass
npx tsc --noEmit                    # 0 errors
npx vitest run                      # 49 files, 360 tests pass
npx vitest run --config vitest.integration.config.ts tests/integration/extension.test.ts   # 48/48
```

## Desktop app 3.2.0 (owner request, 2026-10-23): “the browser inside the app”

The owner: “the app still uses Chrome the same way as before; I said the browser should be inside the app.” (The app still used Chrome as before; the browser should be inside the app.)

**Research first (owner asked to look up which browsers Google trusts):**
- Google's sign-in accepts real browsers (Chrome, Edge, Firefox, Safari, Opera).
- Since 2021 it blocks browsers embedded in another application (Electron, CEF, WebView2) and browsers controlled by automation (“This browser or app may not be secure”).
- Disguising the app as Chrome would break Google's rules and this project's own rule.
- **Owner decision:** ChatGPT (email + password) inside the app; Google and Search Console in the real Chrome, opened by the app.

**The window** (`main.cjs`, `shell.html`, `shell-preload.cjs`):
- **Tab bar:** Dashboard, ChatGPT (with a status dot and text), and Google (Chrome), which opens the Automation Chrome page.
- **Views:** the dashboard and ChatGPT are two `WebContentsView`s below the bar. Both stay in the window; the one shown is on top, so ChatGPT keeps working behind the dashboard.
- **Menus:** the start-up status shows in the same page until the dashboard answers. App menu: Dashboard, ChatGPT (Ctrl+Shift+G), and **Run ChatGPT prompts in this app** (the owner's way back to Automation Chrome). Tray: ChatGPT, Automation Chrome.

**The ChatGPT tab** (`chatgpt-tab.cjs`, `chatgpt-preload.cjs`, `content-shim.js`):
- **Storage:** ChatGPT's own page in a sandboxed, context-isolated view with its own storage (`persist:chatgpt`), apart from the dashboard. The app's normal user agent is used (never disguised).
- **Scripts:** on every chatgpt.com page, the extension's own `adapter.js` and `content.js` start in a world of their own (1001), as Chrome starts content scripts. `content-shim.js` gives them the part of `chrome.runtime` they use (sendMessage, onMessage, connect) over the preload's channel.
  - The page's own world never sees the channel or a `chrome.runtime` (tested).
  - Only the tab's own main frame may use the channel.
- **Navigation:** the tab stays on chatgpt.com and OpenAI's sign-in. Other links open in the default browser, and pop-ups are refused.
- **Permissions:** only copying text.

**Its background** (`chatgpt-agent.cjs`, a port of the extension background's ChatGPT part for one tab):
- **Dashboard API:** hello, claim, progress, complete, fail, release; the outbox is kept on disk (`chatgpt-agent.json` in the app's folder).
- **Jobs:**
  - it opens the conversation a job needs and waits for the page's scripts;
  - it resumes after a page reload with the checkpoint, so a prompt is never sent twice;
  - attachments come from the dashboard, and pictures are fetched with the tab's own ChatGPT session (ChatGPT's image hosts only).
- **The owner's part:**
  - a sign-in page or a check is never automated: the tab is shown, a notification is sent, and the job waits as in Chrome;
  - a ChatGPT page that never got ready is reloaded at most 5 times, but never OpenAI's sign-in page (the owner may be typing there).
- **Start and quit:** a job left from an app closed mid-job is released at the next start, and a job in progress is released at Quit. The queue reconciles both before any resend.
- **The key:** the app makes it at each start and gives it to its own dashboard server (`BAS_DESKTOP_AGENT_KEY`). The dashboard part is in markroger12/Automation-2#2 (prompts go only to the app's tab while it is connected; extension 3.4.6 then leaves ChatGPT alone; the app is never given Search Console).
- **Attached mode:** when the window only shows a dashboard started by `npm run start:all`, there is no agent and the prompts stay with Automation Chrome.

**Google / Search Console:** the worker opens Automation Chrome only for a due indexing request, as Chrome's own app window with Search Console (`--app=https://search.google.com/search-console`), and closes it 2 minutes after the requests.

**Found while testing:** started from the repository (`npm start` in `desktop/`, not installed), the dashboard server never started: `--require ./desktop-child-guard.cjs` exists only in the installed tool. The guard is now taken from `desktop/child-guard.cjs` there (the smoke test found it).

**Tests:**
- **`tests/unit/desktop-agent.test.ts` (5, plain Node, fake tab and dashboard):**
  - never reloads OpenAI's sign-in page, but does reload a stuck ChatGPT page (fails without the fix: 1 reload on the sign-in page);
  - its own install id; claims only on a ready page;
  - an answer kept on disk while the dashboard is down and sent later, once;
  - a leftover job released at start;
  - paused by the owner: says so at once and claims nothing.
- **`tests/integration/desktop-chatgpt.test.ts` (4, real Electron 44.7.0 under Xvfb):**
  - the harness runs the real tab, agent, preload and shim, with the extension's scripts, against the fake ChatGPT app and the dashboard's agent handlers;
  - one prompt → one saved answer (sent once), with the page's own world seeing no channel;
  - a reload in the middle of an answer → recovered, sent once;
  - an image answer → the picture fetched through the tab's session and uploaded (1024 px);
  - a sign-in page → LOGIN_REQUIRED, no prompt sent, the owner notified and the tab shown.
- **Smoke test of `main.cjs` (dev mode, Xvfb):** “dashboard http://localhost:3000 answers; worker running; ChatGPT tab connected to the dashboard (scripts v3.4.6); data folder matches”. The installed app's smoke test in the Windows workflow now checks the ChatGPT connection too, and the workflow runs both test files on Windows.
- **Screenshots (Xvfb, 1500×1000):** the tab bar with the dashboard below it, and “ChatGPT: ready”. In this sandbox chatgpt.com answers its assets with Cloudflare's 403 (curl gets the same), so the real page could not be shown here.

**Not verified here:**
- The real chatgpt.com in the app: its sign-in by email and password, Cloudflare's checks for this app, its CSP for the scripts' world, and a long article run.
- Windows notifications and the tab shown while the window is in the tray; pictures ChatGPT draws while the window is hidden.
- Chrome's `--app` window with the owner's Google account.

**Commands run** (desktop branch, Linux; Electron 44.7.0 under Xvfb)
```
npx vitest run tests/unit/desktop-agent.test.ts   # 5/5 (without the sign-in-page rule: the reload test fails)
npx vitest run --config vitest.integration.config.ts tests/integration/desktop-chatgpt.test.ts   # 4/4
BAS_DESKTOP_DATA_DIR=… xvfb-run -a desktop/node_modules/electron/dist/electron desktop --smoke-test --smoke-result=… --no-sandbox   # before the guard fix: "the dashboard did not start"; after: passed (ChatGPT tab connected)
npm run build                       # compiled
npx tsc --noEmit                    # 0 errors
npx vitest run                      # 50 files, 365 tests pass
npx vitest run --config vitest.integration.config.ts tests/integration/desktop-chatgpt.test.ts tests/integration/extension.test.ts   # 52/52
## Owner request (2026-10-29): Celebrity images — uploaded photos are used as they are

The owner: “when I upload images myself and regenerate, it should not bring images from ChatGPT; use the images I gave. Only if they are too few to complete the site's images, collect from ChatGPT again.”

**What happened before (reproduced first, 3 new integration tests failed):**
- **The search:** it ran whenever uploads plus earlier photos were fewer than 4, whether or not the uploads filled every place. Three uploads on a one-photo featured design (3 places) still brought a ChatGPT search.
- **The photo check:** uploads went to ChatGPT's photo check together with the search's photos; regenerating with uploads asked it again. A flag from that check could even move an upload behind a searched photo.
- **Notes on a first run:** the search's own photos, saved while the stage waited for ChatGPT, were counted as “photos collected before”. So the gallery step (its notes, and downloading the pictures given only as links) was skipped once the extension had saved 4 or more.

**Now (`src/worker/pipelines/images.ts`):**
- **The places:** the featured design's photo places plus the two body images.
- **Uploads fill every place:** only the uploads are used, with no earlier photos, no image search and no photo check. The note says “N photo(s) you uploaded fill every place (featured F, body 2): no image search.”
- **Fewer uploads:** the photos collected before for the article are added, and an image search runs only if that is still not enough for the places. The note says which one added the rest.
- **The photo check** sees only the photos the search or Commons brought; uploads are never checked or moved down.
- **“Collected before”** now means saved before this run of the stage started (`createdAt < stage.startedAt`). A regenerate still reuses them, as before.

**Tests (`tests/integration/image-tools.test.ts`, new):**
- **enough uploads on a new article:** no search, no photo check, only the uploads in the three images;
- **regenerate after uploading 4 for a two-photo design:** no new search, no photo check, the gallery lists only the uploads;
- **2 uploads for 4 places:** one search; the featured design takes the uploads and the body images come from the search; the photo check gets the 5 searched photos only.

- **Changed test (`images.test.ts`, template designer):** after “Don't use” on a photo, the upload and the two photos left fill the 3 places, so no new Commons search is made (before, a search ran and skipped the removed photo). The test now checks that, and then removes the upload too: the photos are too few, a new search runs, and the removed photo is skipped (“removed by you earlier”).

**Not verified here:** the owner's own uploads and articles.

**Commands run**
```
npx vitest run --config vitest.integration.config.ts tests/integration/image-tools.test.ts -t "owner request: photos you upload"   # old code: 3 failed; new: 3/3
npx vitest run --config vitest.integration.config.ts tests/integration/images.test.ts tests/integration/image-tools.test.ts tests/integration/workflow-publish.test.ts   # 28 pass, 1 skipped, 1 failed: the template-designer test expected the Commons search that the new rule leaves out (test updated)
npx vitest run --config vitest.integration.config.ts tests/integration/images.test.ts tests/integration/image-tools.test.ts   # after the update: 21 pass, 1 skipped (real MediaPipe)
npx tsc --noEmit                    # 0 errors
npx vitest run                      # 49 files, 360 tests pass
```

## Owner report (2026-10-29): uploaded photos not used in their order (featured, body 1, body 2)

The owner sent a screenshot of the Images tab. Three photos were uploaded in this order: “Split-Scene Portraits” (1672×941), “GettyImages-2225631505” (2560×1440) and “moellerjon” (1200×675). The featured image took the second, body 1 the first, and body 2 the third. The Images tab itself says “in upload order: featured, body 1, body 2”.
- **Cause:** two sorts in the Celebrity images step reordered the uploads too.
  - The near-duplicate pass put the bigger photo first.
  - The photo order put the biggest face first, then the bigger photo.
  - So the largest upload became the featured image.
- **Fix (`src/worker/pipelines/images.ts`):**
  - uploads keep the order they were uploaded in, in both sorts (searched photos are still ordered by face and size);
  - of two near-duplicate uploads, the one uploaded first stays.
- **Test (`image-tools`, reproduced first):** the owner's sizes in the owner's order. The old code gave FEATURED = the second upload and BODY1 = the first; now FEATURED, BODY1 and BODY2 are the uploads in order, with no search.

**Commands run**
```
npx vitest run --config vitest.integration.config.ts tests/integration/image-tools.test.ts -t "keep their upload order"   # old code: failed (FEATURED = 2nd upload); new: pass
npx vitest run --config vitest.integration.config.ts tests/integration/image-tools.test.ts -t "owner request: photos you upload"   # 4/4
npx tsc --noEmit                    # 0 errors
npx vitest run --config vitest.integration.config.ts tests/integration/images.test.ts tests/integration/image-tools.test.ts   # 22 pass, 1 skipped (real MediaPipe)
npx vitest run                      # 49 files, 360 tests pass
```

## Owner request (2026-10-30): “I have to scroll so much” — and a UI like a reference dashboard

The owner sent two screen recordings:
- **the workflow keyword queue**, scrolled for a long time (every keyword on one page, each row two to eight lines high because of Google's long answers, next to a narrow settings column);
- **a reference dashboard** to copy the look of (“ignore its content, only the UI”): a menu with folding groups and a fold button, a top bar with a search (Ctrl K) and a bell, the page in a rounded panel, a title with a description and the main button on the right, Filter / View buttons, a bordered table, “Results per page” with “Page 1 of 1” and first/previous/next/last buttons, icon buttons with tooltips, and editing in a window with small capital section headings and a switch row.

**Reproduced first:** a scratch database with 68 workflow keywords (the owner's names and Google answers). The Workflow page was **7334 px** tall; it is now **1632–1728 px** with 20 keywords a page (the page height depends on the panel above the queue).

**What changed (the npm tool only; the desktop app is updated when the owner asks):**
- **Look:** neutral greys in dark and light (new colour tokens in `app/globals.css`), the main button dark-on-light / light-on-dark, square-cornered badges, buttons of fixed heights, neutral focus rings and checkboxes.
- **Frame (`src/components/sidebar.tsx`, `Shell`):**
  - **menu:** groups (Articles, Websites, …) that fold, remembered; the group of the open page stays open; the fold button turns the menu into an icon rail, remembered and applied before paint (no flash); “Owner · Runs on this PC only” with the theme switch at the bottom;
  - **top bar:** the search moved here (Ctrl+K or “/”), with a list of matching pages (↑/↓, Enter) and “Articles: …”; a **bell** listing the same health warnings as the banner, with their links;
  - **page panel:** rounded and bordered; the health banner sits at its top.
- **Pieces (`src/components/data-table.tsx`, `client.tsx`, `form.tsx`):** `Pagination` (10–50 per page, remembered per list), `Menu` with check and item rows (Filter, View, More), `Modal` with `DialogSection`, `Switch`, icon buttons with a tooltip (`data-tip`), `.table-box` (bordered table with column lines).
- **Workflow page:**
  - **header:** the website, **Settings** and **Add keywords**; both open in a window (the settings in sections: Writer, Schedule, Images, Indexing; “Workflow on” and “Request indexing” as switches);
  - **status line:** workflow on/off, drafts only / publishing allowed, the next slot, and the links;
  - **indexing card:** its two buttons moved into its header;
  - **queue:** full width; a search, a Filter by status (with counts and removable chips), View (hide Writer, Slot, Article, Links, Google / notes, remembered), one line per keyword, Google's answer on one line with its UTC times shown in Pakistan time and an arrow for the whole message, links as icon buttons, pages;
  - **selection:** Retry, Force continue, Request indexing and Delete; under More the writer, To top, Skip, Restore, Mark requested and Mark indexed. The actions are the same API calls as before.
- **Article Queue and Article History:** pages from the server (limit/offset) instead of “Show more”; an emptied last page moves to the new last page. The CSV export still exports every row.
- **Settings:** one group at a time, picked on the left, with a dot for unsaved changes (the others' unsaved edits are kept).
- **Small fixes found on the way:**
  - cards in a grid could not shrink on a phone, so the Overview was 270 px wider than the screen;
  - Calendar's free slots were too pale in light mode (axe: colour contrast).

**Tests:**
- **`tests/unit/workflow-queue-view.test.ts` (7):** pages (68 → 4 pages of 20, the last with 8, a page past the end), the search and status filter, the counts, and Google's times in Pakistan time.
- **`tests/unit/nav-search.test.ts`:** 4 new tests for the top bar search and the menu groups (8 in all).

**Chromium smoke (scratch database, dev server, dark and light):**
- **Workflow:** 20 rows of 68 on “Page 1 of 4”; next → page 2; last → 8 rows; 50 per page → “Page 1 of 2”; Filter “writing” → 4 rows; search “tariq” → 4 rows; View without “Google / notes” → that column gone; the arrow shows the whole message; selecting the page → “20 selected” and More lists its 7 actions.
- **Windows:** Settings opens and Cancel closes it; Add keywords previews “Add 2 keyword(s)”.
- **Top bar and menu:** the search “plag” lists Plagiarism Evidence and Articles, and Enter opens /plagiarism; Ctrl+K focuses it; the bell lists the 2 warnings; the fold button gives a 60 px menu, still folded after a reload.
- **Settings:** “SEO, links & images” alone, 1327 px instead of 4239 px.
- **History:** “7 articles · Page 1 of 1”, page size 10.
- **Phone (390 px):** no sideways scrolling on /workflow, /queue and /; the menu opens as a drawer and closes after a link.
- **Console:** no console errors on any of the 26 pages.

**Not verified:**
- the owner's Windows PC and Chrome, and the owner's data;
- touch use;
- the desktop app (not updated, as asked).

**Commands run**
```
npx vitest run tests/unit/nav-search.test.ts                 # 8 pass
npx vitest run tests/unit/workflow-queue-view.test.ts        # 7 pass
npx tsc --noEmit                                             # 0 errors
npx vitest run                                               # 50 files, 371 tests pass
BAS_DATA_DIR=<scratch> npx next dev -H 127.0.0.1 -p 3100     # scratch database with 68 workflow keywords
node <scratch>/shot.mjs …; node <scratch>/smoke.mjs …; node <scratch>/mobile.mjs …; node <scratch>/overflow.mjs   # results above
BROWSER_CHANNEL=chromium npx tsx scripts/a11y-audit.ts http://127.0.0.1:3100   # first run: 1 serious (Calendar free slots, light); after the fix: 58/58, no serious or critical violations
```

## Owner report (2026-10-30): “5 pictures here, it took only 3” (extension 3.4.7)

The owner sent a screenshot of a ChatGPT answer: three photo tiles, the third with a stacked-pictures icon and “5”, and the caption “Five archival photographs of John William McDonald …”. The next prompt (the photo check) attached only 3 photos. The owner had reported the same kind of thing before (3.2.7: “3 thumbnails with +10”; 3.4.2: 6 shown, 2 used).
- **Cause:**
  - The two other photos are only reachable in ChatGPT's viewer.
  - The extension steps through the viewer only with a button named “Next”. When it finds none, it opens each tile on the page by itself, and there are only 3 tiles.
  - So a viewer whose Next has no name, which steps with the arrow keys, or which shows a row of small pictures, gave 3.
- **Reproduced first:** the fake ChatGPT page now has the owner's gallery: 3 tiles, the last with the icon and “5”. Its viewer comes in three kinds: `arrows` (icon-only, unnamed Previous/Next), `keys` (arrow keys only) and `filmstrip` (a row of small pictures). On 3.4.6 each kind saved 3 large photos of 5.
- **Fix (extension 3.4.7, `adapter.js` and `content.js`):**
  - **The count:** the extension reads the gallery's own count (“5”, or “+2” for two more than the tiles) and keeps going while photos are missing.
  - **Next:** a button named Next as before; otherwise an icon-only button at the viewer's right edge, halfway down. Buttons with words are left alone: Close, Download, Share.
  - **Arrow keys:** with no Next, → is pressed while photos are missing. When the picture does not change within 2.5 s, it stops.
  - **Small pictures:** a row of at least 3 small pictures in the viewer is clicked one by one. Never one that links to another site.
  - **Tiles:** then, as before, each tile is opened by itself.
  - **The viewer** is also found as `aria-modal="true"` or an open `<dialog>`.
  - **The task log** now adds what the gallery said and how the viewer was stepped, e.g. “…; the gallery says 5; viewer stepped by: arrow keys.”
- **Tests (integration, real extension in Chromium, fake ChatGPT):**
  - **new:** “3 tiles with “5” on the last” × arrows / keys / filmstrip, 5 of 5 each (3 each on 3.4.6);
  - **unchanged and passing:** the earlier strip, carousel, fade and lightbox gallery tests.

**Not verified:** the real ChatGPT viewer. Its markup is not available here, so the fix covers the three likely kinds. The task log line of the next image search says which one the real page is.

**Commands run**
```
npx vitest run --config vitest.integration.config.ts tests/integration/extension.test.ts -t "3 tiles with"   # 3.4.6: 3 failed (3 of 5 large photos each)
npx vitest run --config vitest.integration.config.ts tests/integration/extension.test.ts -t "3 tiles with|viewer: the large picture|“\+10”"   # 3.4.7: 7/7
npx tsc --noEmit                    # 0 errors
npx vitest run                      # 50 files, 371 tests pass
npx next build                      # compiled successfully (UI and 3.4.7 together)
```

The whole extension integration file on 3.4.7 (both changes together):
```
npx vitest run --config vitest.integration.config.ts tests/integration/extension.test.ts   # 51/51
```

## Owner request (2026-10-30): drag and drop and paste for “Your photos”

The owner sent a screenshot of an article's Images tab (no usable photo of Annie Mae Keith was found). They asked: “here there is only the upload button; add drag and drop too, and when I paste an image it should come in as well.”
- **Images tab (`app/(dashboard)/articles/[id]/images-tab.tsx`):**
  - **Box:** a dashed box under the uploads says “Drop photos here, or paste one with Ctrl+V”; a click opens the file chooser.
  - **Drop:** picture files can be dropped anywhere on the tab, not only on the box. A file dropped beside the box no longer makes the browser open it instead.
  - **Paste:** Ctrl+V on the tab adds a copied picture. It is ignored while typing in a text field.
  - **Order:** uploads go one after another, so photos keep the order they were added in (their order in the article).
  - **Links:** a picture dragged from another web page arrives only as a link. The tab then says to use Copy image and Ctrl+V.
  - **Unchanged:** the “Upload photos” button and the server's rules (the same upload API: 8 at a time, 12 MB each, its checks).
- **`src/lib/client/image-input.ts`:**
  - only PNG, JPEG, WebP and GIF, in the order given, at most 8, with the reason for each file left out;
  - a pasted “image.png” is named `pasted-<date>-<time>.png`.
- **Tests:**
  - **`tests/unit/image-input.test.ts`:** 4 new;
  - **Chromium smoke (scratch database, dev server):** a picture dragged over the page heading shows “Drop to add the photos”; dropping it adds “dropped-photo.png”; a pasted picture is added as “pasted-20261030-111200.png” after it, in that order; a text file is refused with its reason; a dropped link gets the Copy image hint; no console errors.

**Not verified:** pasting from the owner's Windows clipboard and dropping from Windows Explorer. The browser events are standard ones, but here they were made by Playwright.

**Commands run**
```
npx vitest run tests/unit/image-input.test.ts   # 4 pass
node <scratch>/photos.mjs <out>                 # results above
npx tsc --noEmit                                # 0 errors
npx vitest run                                  # 51 files, 375 tests pass
```

## Owner report (2026-10-30): “Notes (10)” — “look how bad it looks”

The owner sent a screenshot of an article's Notes: a large blue box with ten long sentences, each with cut quotes, the research notes in brackets and a `[RESEARCH_EVIDENCE]` / `[DUPLICATES]` tag at the end.
- **Cause:** the notes are stored as one sentence each (with the source in brackets) and the page printed them as they are.
- **Now (`src/lib/review-notes.ts`, `app/(dashboard)/articles/[id]/review-notes.tsx`):**
  - **Parts:** each note becomes a short title (“Sources disagree on the birth date”, “3 unsupported family/relationship claims · paragraph 1”, “2 % of the wording repeats an article on Techeflux”), the quoted text under it on one line, and, on a click, the research notes, “and N more notes” and the advice.
  - **Groups:** notes are grouped by where they came from (Research evidence, Duplicates, Article, SEO, Images, …), each group with a link: **Open Research Evidence** (this article), **Open Duplicate Review**, or the right tab.
  - **Shown:** the first 4, then **Show all 10**. Reasons that hold an article for review are all shown, with the approve buttons as before.
  - **Text clean-up:**
    - a quote cut at its length ends in “…”;
    - a table row from the research (“| December 25, 2008 | … |”) reads “December 25, 2008 · …”.
  - **Nothing is lost:** the full text of every note stays, and a note of another shape keeps its first sentence as the title.
- **Tests:** `tests/unit/review-notes.test.ts`, 5, with the owner's notes as stored.
- **Chromium smoke:** the owner's 10 notes on a scratch article, dark and light.
  - The box is 290 px with 4 notes and 633 px with all 10 and one opened (the owner's box was about 700 px with every note open).
  - The link goes to `/research-evidence?task=<id>`.
  - No console errors.

**Commands run**
```
npx vitest run tests/unit/review-notes.test.ts   # 5 pass
npx tsc --noEmit                                 # 0 errors
node <scratch>/notes.mjs <out> <task id file>    # results above
```

## Owner report (2026-10-30): the Search Console proof shows the page, not “Indexing requested” (extension 3.4.8)

The owner sent three proof screenshots (easyvibs.co.uk/jordan-rock/, /lola-simone-rock/, techeflux.com/cy-kass/). Each showed the URL Inspection page (“URL is not on Google”, REQUEST INDEXING) without Google's “Indexing requested”, and icon names as text (“keyboard_arrow_down”, “home”, “info”). The owner said “mostly”: sometimes it was right.
- **Cause:**
  - The extension saves the page as soon as “Indexing requested” is in the page's text.
  - The Search Console tab is in the background, where Chrome does not run the dialog's opening animation. So the dialog was in the page, still transparent and small, and the saved copy showed the page under it. When the tab happened to be in front, it was right; that explains “mostly”.
  - The icons are a font the copy does not carry, so offline their names show as text.
- **Reproduced first:** the fake Search Console can now show its answer as a dialog whose opening never ran (`dialog: 'opening'`, a green panel in the middle), and it has two icon-font icons. On 3.4.7 the proof's middle pixel was the white page.
- **Fix:**
  - **Extension 3.4.8 (`gsc.js`):** before the answer is reported (and the page saved), the dialog that says it is found.
    - Its animations are finished.
    - If it is still not on screen after 1.5 s, it is set as it is once open: fully opaque and full size, with its own text. Nothing else on the page is changed, and the tab is closed right after.
    - The popup's state records whether it was “shown” or “set as open”.
  - **Worker (`src/lib/gsc/proof.ts`):** in the offline copy, elements in an icon font whose text is a single icon name are hidden. The page's own scripts still never run.
- **Tests (integration, real extension in Chromium):**
  - **new:** “the proof shows Google's ‘Indexing requested’ also when its opening animation did not run, without icon names”. Its middle pixel is the dialog's green, and 2 icons are hidden;
  - **unchanged:** the indexing request test, which also renders its proof.

**Not verified:** the real Search Console dialog. If Google draws it differently (e.g. not as an element of the page), the copy may still miss it; the popup's state then says “not on screen”.

**Commands run**
```
npx vitest run --config vitest.integration.config.ts tests/integration/extension.test.ts -t "the proof shows Google"   # 3.4.7: failed (middle pixel white: 16,16,16 of 16)
npx vitest run --config vitest.integration.config.ts tests/integration/extension.test.ts -t "the proof shows Google|indexing is requested in Search Console"   # 3.4.8: 2/2
npx tsc --noEmit                    # 0 errors
npx vitest run                      # 52 files, 380 tests pass
```

The whole extension integration file on 3.4.8:
```
npx vitest run --config vitest.integration.config.ts tests/integration/extension.test.ts   # 52/52
```

## Owner report (2026-10-30): “the image problem is still not fixed” — Sira Martínez, 3 tiles with “10” (extension 3.4.9)

The owner sent a screenshot: 3 tiles, the third with “10”; the photo check got 3. Then a screen recording of ChatGPT's viewer.
- **The viewer in the recording:**
  - a full-screen layer: “Image ▾” at the top left; zoom (“32 %”), Download and Close at the top right;
  - the picture in the middle; unnamed → at the right edge halfway down, and ← from the second picture on;
  - “1 of 10” with the source site and its link at the bottom;
  - “6 of 10” showed nothing for a moment while the picture loaded.
- **What could not have worked (3.4.8):**
  - **the viewer itself:** the extension took the first `role="dialog"` of the page. ChatGPT keeps other, hidden dialogs in its page, and a full-screen layer need not be a dialog at all. Either way no picture was found, and only the 3 tiles' pictures were left. The photo check sends up to 8 photos and got 3, so only 3 were usable;
  - **loading:** a picture still loading made the walk stop.
- **Reproduced first:** the fake ChatGPT page has the recording's viewer (`overlay`): the layer is not a dialog, a hidden dialog is in the page, → and ← are unnamed, there is “1 of 10” with the source's link, and each next picture loads for 0.9 s. 3.4.8 saved 0 large photos of 10 there.
- **Fix (extension 3.4.9):**
  - **The viewer:** a dialog on screen with a large picture; else the fixed layer covering most of the window around a large picture; else a dialog on screen. Hidden dialogs are never taken.
  - **Its count:** “1 of 10” is read. The walk wants that many, stops at “10 of 10”, and the task log adds “the viewer counts 10”.
  - **Loading:** a picture still loading (or a moment with no picture) is waited for, up to 12 s after →.
  - **A → that changes nothing:** the arrow keys are tried once.
  - **Close:** the viewer's own Close button, else Escape.
- **Test (integration, real extension in Chromium):** “the viewer from the owner's recording … all 10 photos are saved”. On 3.4.8 it gave 0 of 10; on 3.4.9 it gives 10 of 10, and the log has “10 opened large” and “the gallery says 10”.

**Not verified:** the real ChatGPT page's markup (the recording shows how it looks, not how it is built). If the next image search still brings fewer photos, its task log line (“Gallery: … viewer stepped by: …”) says how far the viewer was walked.

**Commands run**
```
npx vitest run --config vitest.integration.config.ts tests/integration/extension.test.ts -t "viewer from the owner"   # 3.4.8: failed (0 of 10 large); 3.4.9: pass (10 of 10)
npx tsc --noEmit                    # 0 errors
npx vitest run                      # 52 files, 380 tests pass
```

The whole extension integration file on 3.4.9:
```
npx vitest run --config vitest.integration.config.ts tests/integration/extension.test.ts   # 53/53
```

## Owner request (2026-10-30): the Search Console screenshot opens in the same tab

“Make the Search Console screenshot open in the same tab, not a new one.”
- **Before:** the keyword queue's screenshot button and the indexing panel's picture were links to `/api/media/<id>` with `target="_blank"`.
- **Now (`src/components/screenshot-modal.tsx`):**
  - both open the screenshot in a window over the page, with the keyword and the post's URL (or the time, for the latest one);
  - **Download** saves it; **Close** or Esc returns to the page as it was.
- **Chromium smoke (scratch database, a proof on “mekhi phifer net worth”):**
  - the queue's button opens the window on the same page, with no new tab, and the picture loads (1366 px wide); Esc closes it;
  - the panel's picture opens the latest one; Close closes it; still no new tab;
  - no console errors.

**Commands run**
```
npx tsc --noEmit                                # 0 errors
node <scratch>/proofmodal.mjs <out>             # results above
npx vitest run                                  # 52 files, 380 tests pass
```

## Owner request (2026-10-30): one-click update (Settings → App updates)

“Ek click me update”: instead of `git pull`, `npm run start:all` and reloading the extension by hand.
- **`npm run start:all` → `scripts/start-all.mjs`** (plain Node.js; replaces `concurrently` for start:all only, dev:all is unchanged):
  - it starts the dashboard (`next start`) and the worker (`node --import tsx`, one process), with the `[web]` / `[worker]` prefixes as before;
  - when one of them stops by itself, the other is stopped too, as `concurrently -k` did;
  - Ctrl+C stops both. The worker gets its shutdown over IPC, because on Windows a signal to a child ends it at once. A worker whose start:all is gone stops too.
- **Settings → App updates** (`src/components/app-updates.tsx`, `src/lib/update/service.ts`, `app/api/update/*`):
  - **Check for updates** runs `git fetch` on the branch's upstream (`GIT_TERMINAL_PROMPT=0`, no password prompt) and lists the new commits. Notes show when packages, migrations or the extension change.
  - It refuses, saying why:
    - outside start:all;
    - in the desktop app;
    - with tracked files changed on this computer;
    - with local commits GitHub does not have.
- **Update now** (after a confirm dialog that names the running steps): the dashboard checks again and asks start:all over IPC to update to exactly the commit shown. start:all then:
  1. stops both;
  2. answers on port 3000 with a small “updating” page and the progress JSON;
  3. `git merge --ff-only <commit>`;
  4. `npm install` only when package.json / package-lock.json changed;
  5. `prisma generate` + `next build` + build marker;
  6. migrations with backup and seed (`scripts/preflight.ts`);
  7. starts both again and waits for the dashboard.
  - Progress goes to `data/update/status.json`; the card follows it and reloads the page when done.
  - When installing or building fails, it runs `git reset --keep <previous>` (refuses to overwrite changes), installs/builds the previous version and starts it; the card says “Went back to the previous version”.
  - A migration failure is reported with the backup location (not undone).
  - An update interrupted by a closed window is marked failed at the next start.
- **Extension 3.5.0 reloads itself after an update:**
  - When the app expects another version, every poll says hello.
  - When the extension folder on disk (`fetch(chrome.runtime.getURL('manifest.json'))`) has exactly the expected version and no ChatGPT or Search Console job runs, it records `selfReload` (once per version) and calls `chrome.runtime.reload()`.
  - After the reload it reloads the ChatGPT tabs it managed (their old page scripts no longer reach it) and keeps them.
  - The app's version message now says this.

**Tests**
- **Unit `tests/unit/app-update.test.ts`:**
  - git log parsing;
  - change kinds;
  - the refusal reasons;
  - start:all's steps, package check, interrupted status, loopback Host check, ANSI stripping and HTML escaping.
- **Integration `tests/integration/extension-update.test.ts` (real extension, Load unpacked):**
  - a prompt runs on 3.4.99;
  - the app expects 3.5.0 while the folder is old: no reload, the version message;
  - the folder gets 3.5.0: the extension reloads itself, reports 3.5.0, reloads its ChatGPT tab, and the next prompt runs in the same tab.
  - The first version of this test failed: the restore was read before the start-up finished. The test now waits for it; 3/3 runs passed.
- **An experiment that shaped the test:** an extension loaded with `--load-extension` (how the other tests load it) is removed, not reloaded, by `chrome.runtime.reload()`. One loaded as with Load unpacked (CDP `Extensions.loadUnpacked`) reloads from its folder with the new version. The owner's setup is Load unpacked (README, First run).
- **End to end, `npm run start:all` in a scratch clone with a local “GitHub” (bare repo):**
  - **A → B:** the Settings card listed “1 new change”. Update now ran: stop, code, packages “not needed”, build, database, start — all done. While stopped, any page showed “Blog Automation Studio is updating · Now: Build the dashboard”. After it, Settings showed B's text and “Last update · done”.
  - **B → C:** the card showed the steps live, then the page reloaded by itself on C (2 page loads), with no page errors.
  - **C → D, a version whose build fails:** `next build failed` → `git reset --keep` to C → rebuilt → C running. The card said “Went back to the previous version · next build failed (exit code 1)” after 107 s.
  - **Ctrl+C (SIGINT to start:all):** the worker logged “Worker stopped (stopped by start:all)”; the dashboard stopped; nothing was left running.

**Not verified here:**
- Windows:
  - Ctrl+C in a Windows console;
  - `npm.cmd` when start:all is not run through npm;
  - file locks during `npm install`. The design stops every app process first, and start:all loads neither tsx nor Prisma, but this was not run on Windows.
- The owner's GitHub sign-in for `git fetch` (Git's own credential store).
- The `npm install` and migration steps with real changes (the test versions changed neither).
- The real Chrome on Windows with Load unpacked.
- Getting there takes one manual step: the owner gets this version with one `git pull` + `npm run start:all`, and reloads the extension by hand once, to 3.5.0.
- A change to `scripts/start-all.mjs` itself takes effect only when the window is started again.

**Commands run**
```
npx tsc --noEmit                                                                        # 0 errors
npx vitest run                                                                          # 54 files, 388 tests pass
npx vitest run --config vitest.integration.config.ts tests/integration/extension-update.test.ts   # 3/3 runs pass (after the wait fix)
node <scratch>/update-follow.mjs, update-e2e.mjs C, update-e2e.mjs D                     # results above
```

## Owner request (2026-10-30): page structure copies (gallery, Search Console)

“Proposal 1, the diagnostic copy”: fixes have been guesses from screenshots, because the real ChatGPT markup is not available here.
- **`extension/outline.js`** (content script for ChatGPT and Search Console; no new permission) makes an outline of elements. Each element gives:
  - tag, role, data-testid, class (first 4), aria states;
  - button names (aria-label/title, or a button's own text up to 24 characters);
  - box, hidden, position/z-index/transform;
  - for pictures: address host + path end (no query), natural size, alt (60).
- **It never includes page text.** An element says only how many characters of its own text it has. Links give their host only (a chat's title or address stays out). At most 350 elements per outline.
- **ChatGPT (content.js):**
  - It outlines the gallery's tiles, the viewer when opened (or the layers over the page when no viewer is found), and the viewer where the walk stopped, with the reason (e.g. “step 2: the picture did not change”).
  - It sends this with the answer only when fewer large pictures were taken than the gallery or viewer says.
  - The app saves `data/page-copies/chatgpt-gallery-….json`, and the task log line names it.
- **Search Console (gsc.js):** on an ERROR, or when the proof may miss Google's answer (“not found” / “not on screen”), it sends the answer's dialog, Request button, search box and layers with the result. The app saves `search-console-….json` and logs it.
- **Logs / Diagnostics → Page structure copies:** the newest 8 with Download (`/api/diagnostics/page-copies/<name>`, names checked by pattern). Only the newest 40 are kept.

**Tests**
- **Unit `tests/unit/page-copies.test.ts`:**
  - only JSON objects of the right kind are saved;
  - newest first;
  - read by a checked name only (`../app.db` refused);
  - 40 kept.
- **Integration (real extension):**
  - **ChatGPT:** 3 tiles with “5” and a viewer that cannot be stepped (`lightbox`) → 3 photos and one copy (`said: 5, large: 3`, a stop reason, tiles with `img`, the viewer found with its “Close” button). It contains neither the prompt's words nor the answer's lines, and the log names the file.
  - **Search Console:** no “Inspect any URL” box → one `search-console` copy (`outcome: ERROR`, `page: /search-console`). It contains neither the keyword nor the URL slug, and the log names it.

**Not verified here:** the real ChatGPT and Search Console pages. That is the point of the copy: the next time photos are missing, the owner can send it.

**Commands run**
```
npx vitest run tests/unit/page-copies.test.ts                                             # 2 pass
npx vitest run --config vitest.integration.config.ts tests/integration/extension.test.ts -t "fewer photos than the gallery says"   # pass
npx vitest run --config vitest.integration.config.ts tests/integration/extension.test.ts -t "does not take the request"           # pass
```

## Owner request (2026-10-30): Windows notifications

“Just Windows notification … also an alert for the workflow when an article is waiting for review.”
- **Shown by Windows itself** (`src/lib/notify/windows.ts`): a toast through the built-in Windows PowerShell 5.1 WinRT API, with PowerShell's own app id (no registration, nothing installed, no outside service).
  - The script goes in through stdin. The text goes in as XML (escaped) through an environment variable, so nothing the app writes is run as a command.
  - A click (or **Open**) opens the dashboard page.
  - On other systems nothing is shown.
- **What** (`src/lib/notify/events.ts`, worker loop every 15 s):
  - **Review:** articles in a review status (needs review, title/article approval). Workflow ones say “Workflow: …”. More than 3 new at once come as one toast with the count (link: Article Queue → review).
  - **ChatGPT signed out:** a connected extension reports `loggedIn: false`, or tasks are paused for the ChatGPT sign-in. It is notified when this changes.
  - **Campaign finished:** a campaign COMPLETED (in the last 7 days).
  - What was already notified is stored (`notify.windows.state`). The first look only remembers, so nothing that already waited floods in. An article back in review after a retry is notified again.
- **Settings → Notifications:** on/off overall and per kind (all on), plus **Send a test notification** (`POST /api/notifications/test`).

**Tests:** unit `tests/unit/windows-notifications.test.ts` (6):
- once per event, the first look remembers only;
- back in review → again;
- signed out on change;
- more than 3 → one with the count;
- switched-off kinds;
- the XML is escaped and the script never holds the text;
- nothing happens off Windows;
- the worker tick against the database (a workflow article in review and a signed-out extension → 2 toasts, then none; switched off → none).

**Not verified here:** a real Windows toast (no Windows here), including whether Focus assist holds it back and the click opening the browser. The test button shows the result on the owner's PC.

**Commands run**
```
npx vitest run tests/unit/windows-notifications.test.ts   # 6 pass
npx tsc --noEmit                                         # 0 errors
```

## Owner request (2026-10-30): keyword ideas on the Workflow page

“Proposal 4”: Search Console queries with impressions and no article, and Serper's related searches / People also ask, with Add to queue.
- **`src/lib/workflow/keyword-ideas.ts`** (verified sources only):
  - **Search Console:** the latest snapshot with query rows (live API or an imported export). Queries with impressions, most first, at most 100, are left out when the website already has them as a workflow keyword (any state) or an article keyword (normalised).
  - **Google:** one Serper search (`hl` = the website language) on the owner's Find. It takes `relatedSearches` and `peopleAlsoAsk` (deduplicated, text only) and marks those already in the queue or written.
  - It says clearly when there is no key (`SERPER_API_KEY`), when the key is refused, or when the limit is reached.
- **API:** `GET/POST /api/websites/<id>/workflow/ideas`.
- **UI:** **Workflow → Keyword ideas** opens a window with two tabs:
  - Search Console: a table with impressions / clicks / average position and the data's dates and source;
  - Google suggestions: a seed box, plus the newest queue keywords as quick seeds.
  - Ticked ideas → **Add N to queue** through the same Add keywords path (duplicates left out, writer detected).

**Tests:** unit `tests/unit/keyword-ideas.test.ts` (2), against the database and a local fake Serper:
- **Search Console:** queued / written queries are left out, the order is by impressions, PAGE rows are ignored, and the data dates are returned.
- **Google:** no key → the .env message; a short seed refused; the request body `{ q, hl: 'de', num: 10 }` with the key in the header; duplicates and non-text left out; a queued keyword marked `covered`.
- **Chromium smoke (scratch database, 8 seeded queries):**
  - the window lists 8 ideas, most impressions first;
  - 2 ticked → “2 keyword(s) added to the queue.”;
  - Google without a key shows the .env message;
  - no page errors.

**Not verified here:** the real Serper answer for the owner's keywords (the format follows Serper's documented `relatedSearches` / `peopleAlsoAsk`), and the owner's live Search Console data.

**Commands run**
```
npx vitest run tests/unit/keyword-ideas.test.ts   # 2 pass
npx tsc --noEmit                                 # 0 errors
node <scratch>/ideas.mjs <out>                   # results above
```

## Owner request (2026-10-30): every page good-looking and user friendly

“Make this page good looking and user friendly too. Do it for the whole tool, every page” (with a screenshot of Website Control).
- **Method:** every page in the menu, plus an article, a website and a new campaign, was screenshotted on the scratch database at 1440 px. The worst ones were redone, then checked again in light, dark and at 390 px.
- **Website Control:** summary tiles; one card per site with its health problem in one line, facts with icons, articles by state (review and failed link to the queue) and the controls in a footer; Copy settings in a window.
- **Publishing Calendar:** a two-week grid (seven days per row), slots coloured by state with a legend, free slots on one dashed line, today outlined. 4,061 px → 1,141 px.
- **Overview:** the worker/extension warnings were shown twice (banner and page); now only in the banner. Short stat labels with hints; recent work as article + website/writer. 1,387 px → 1,085 px.
- **Article Queue / History:** the website and writer go under the keyword (the keyword had wrapped onto three lines); two columns fewer.
- **Links:** the 65 indigo links now use the text colour with a soft underline (`.link` in globals.css).
- **Prompt Manager:** preview, variables, history and sent prompts are tabs of one card. 1,674 px → 1,316 px.
- **Website page:** tabs (Session & categories, Health, Settings, Writer rules, Publishing; `?tab=`). 3,376 px → 966 px for the first tab. Links to a site's settings open that tab.
- **Diagnostics:** the migration list folds into one line; cards no longer stretch. 2,098 px → 1,798 px. The same for Automation Chrome's setup card.
- **Help:** start:all as the daily start, numbered sections, and new sections for Updates and for Notifications and keyword ideas.
- **Article page:** Delete is a quieter (outlined, red text) button next to Report.
- **Statuses** without a label read as words (“generating article”, not GENERATING_ARTICLE).
- **Left as they were (they already looked right):** Single Article, Settings, Workflow, Image Template, Productivity, Writers, Websites, Campaigns, Logs, the editorial tools, Recovery and Search Performance. They are consistent with the new look in light and dark.

**Checks**
- **Accessibility audit** (`scripts/a11y-audit.ts`, light and dark, every page in the menu plus an article and a website): the first run flagged one contrast problem, green text on Website Control. It was fixed (emerald-700 / emerald-400), and then there were no serious or critical violations.
- **Page checks:** no horizontal scrolling at 1440 px or 390 px on the redone pages, and no page errors.

**Not verified here:** the owner's Windows PC and data. Only scratch data was used (2 websites, 7 articles, 18 reserved slots).

**Commands run**
```
node <scratch>/page.mjs <out> 1440 light|dark <pages>      # heights above, overflow 0, errors 0
BROWSER_CHANNEL=chromium npx tsx scripts/a11y-audit.ts http://localhost:3100   # after the fix: no serious or critical violations
npx tsc --noEmit                                           # 0 errors
npx vitest run                                             # 56 files, 396 tests pass
npx next build                                             # compiled successfully
```

## Owner request (2026-10-30): Add website window, and automatic WordPress login

“Fix the Add website popup's UI … remove the manual login, let me enter the password together with Add website, then it signs in by itself.”
- **A rule changed at the owner's request.** Until now the tool never asked for, stored or typed a WordPress password (the owner logged in once in a visible window). The owner now wants the password given with the website and the app to log in by itself. How the password is protected:
  - **Storage:** `src/lib/wp-credentials.ts` stores the user name and password per website with AES-256-GCM, bound to the website id, in `data/credentials/wordpress-logins.json`. The random key is next to it in `wordpress-logins.key`; both files are mode 600.
  - **Where it never goes:** the database, logs (which also redact password keys), backups, the diagnostic bundle, and the browser. The dashboard API returns only the user name, when it was saved, and the last automatic login.
  - **Honest limit (README Security notes):** this protects against a copied database, log or screenshot, not against someone with the whole data folder.
  - **Where it is typed:** only into the website's own login form, on the same host as its admin address, with “Remember me” ticked. A login form on another host is not filled in.
  - **Refused password:** recorded and not tried again until it is changed, so security plugins do not lock the account.
  - **CAPTCHA and 2-step codes** are never solved. The automatic login stops, and `wp.login` opens the visible window with the user name and password filled in. A CAPTCHA page is not submitted; the owner does the check and clicks Log In. On a 2-step page the owner types only the code.
  - **No saved sign-in:** **Log in yourself (window)** still opens the window for the whole sign-in.
- **Automatic login, three ways:**
  - **From the dashboard:** Add website with a sign-in → `wp.login` (automatic, else the window).
  - **During a job:** a job that finds the session gone signs in again and retries once (`withWordPress`).
  - **Worker loop (every 5 min):** sites with LOGIN_REQUIRED and a saved sign-in are signed in again, so paused articles resume.
  - **Limits:** at most once per site every 10 minutes, and never after a refusal or a step that needs the owner, until the owner acts.
- **Add website window** (`app/(dashboard)/websites/add-website.tsx`, a Modal in the new look):
  - **Website:** address (the name is filled in from it), name, language as two buttons (German sets Germany and Europe/Berlin), country, time zone.
  - **WordPress login:** user name and password with show/hide, and a note on how it is kept.
  - **More options (closed):** admin address, internal-link line, editor, Search Console property.
  - **Button:** “Add and log in”.
- **Website → Session tab → WordPress login card:**
  - shows “Saved for <user>”, when it was saved, and the last automatic login (worked / refused by WordPress / needed your step) with its reason;
  - **Log in now**, **Change**, **Remove** (with a confirm);
  - without a sign-in, a form with **Save and log in**.
- **Texts** in the app, Help and README describe the new way. The article pause message points to the Session tab.

**Tests**
- **Unit `tests/unit/wp-credentials.test.ts` (3):**
  - the file never holds the password, and only the user name comes back;
  - mode 600 for both files;
  - an entry copied to another website does not decrypt, nor does one with another key;
  - the last result, a fresh start after saving again, removal, and empty or oversized input.
- **Integration `tests/integration/wordpress-auto-login.test.ts` (6, real Chromium against the fake WordPress, which now has a real password check, a 2-step code and a CAPTCHA):**
  - **Add website through the API with a sign-in:** a login job is queued; the password is not in the file, the API answer, the logs, the audit, the website, the profile or the jobs. The automatic login signs in (1 form post), and the session survives a browser restart.
  - **Wrong password:** “refused” with WordPress's message. Neither a job nor the worker loop tries it again (still 1 post); after a change it signs in.
  - **2-step code:** the automatic login stops (needs the owner). The window sends the saved sign-in, and the owner types only the code → active.
  - **CAPTCHA:** nothing is sent automatically (0 posts). The window has the user name filled in; the owner does the check and clicks Log In → active (1 post).
  - **Session ended:** the worker loop signs in again, and the article paused for the sign-in goes back to QUEUED. A second try within 10 minutes is skipped.
  - **Remove:** the sign-in is gone, and there is no automatic login any more.
- **The earlier WordPress tests still pass:** `wordpress-session`, `wordpress-drafts`, `workflow-publish` (with the new file: 4 files, 30 tests).
- **Chromium screenshots (scratch database):**
  - the Add website window in light and dark: name “Celeb News” from www.celeb-news.de, and German → Germany / Europe/Berlin;
  - More options opened;
  - the Session tab with the login card;
  - no page errors.

**Not verified here:**
- real WordPress sites and their security plugins (login pages that differ from WordPress's own form);
- the owner's Windows PC.
- **Unit runs:** one full run had 1 failing file (7 tests skipped). Three more runs were clean, 57 files and 399 tests each. The failing file was not captured, because the output was filtered.

**Commands run**
```
npx tsc --noEmit                                                           # 0 errors
npx next build                                                             # compiled successfully
npx vitest run tests/unit/wp-credentials.test.ts                           # 3 pass
npx vitest run                                                             # 57 files, 399 tests (3 runs; one earlier run: 1 file failed, not reproduced)
npx vitest run --config vitest.integration.config.ts tests/integration/wordpress-auto-login.test.ts   # 6 pass (the first run failed 2: the test's owner typed into the closing automatic-login window; fixed in the test)
npx vitest run --config vitest.integration.config.ts tests/integration/wordpress-auto-login.test.ts tests/integration/wordpress-session.test.ts tests/integration/wordpress-drafts.test.ts tests/integration/workflow-publish.test.ts   # 30 pass
node <scratch>/addsite.mjs <out> light|dark                                 # screenshots, no page errors
```

## Owner request (2026-10-31): choose the writer in Add keywords

Screenshot of Workflow → Add keywords with “choose writer later” chips: “add the choose-writer option right here”.
- **Preview** now shows the keywords in a bordered list. Each line has a writer dropdown: Celebrity / Tigram / Choose later, with the detected one marked “(detected)” and the detection's reason as its tooltip.
  - **Writer for all** (“Set all to…”) sets every line at once.
  - The header says how many keywords are still without a writer.
  - Duplicates keep their “keep anyway” box.
- `addKeywords` takes `writers` by line number (CELEBRITY / TIGRAM / UNKNOWN, validated):
  - a choice that differs from the detection is saved with `detectionSource: OVERRIDE` and “Chosen by you.”, the same as the queue's writer action;
  - “Choose later” on a detected line gives “Left for you to choose.”;
  - lines without a choice keep the detection.

**Tests**
- **Unit `tests/unit/workflow-add-writers.test.ts` (2):** the chosen writers are saved as overrides, “choose later” keeps a line undecided, unchosen lines keep the detection, and an unknown writer or a non-number line is refused. `workflow-scheduler` still passes (9).
- **Chromium (a fresh scratch database in `tests/.tmp`, git-ignored):**
  - 6 keywords → Preview → Writer for all = Celebrity → the WordPress keyword set to Tigram → “6 keyword(s) added.”;
  - the database then had Celebrity (override) for the 4 undetected names, Celebrity (rule) for the detected one, and Tigram (rule) for the WordPress keyword;
  - light and dark screenshots, no page errors.

**Commands run**
```
npx tsc --noEmit                                                           # 0 errors
npx vitest run tests/unit/workflow-add-writers.test.ts tests/unit/workflow-scheduler.test.ts   # 11 pass
npx vitest run                                                             # 58 files, 401 tests pass
node tests/.tmp/ui/addkw.mjs <out> light|dark                              # results above
```

## Owner request (2026-10-31): the workflow keyword links to its article

Screenshot of the Workflow queue: “add the article's link on the keyword”, then “the tool's article page”.
- In the queue, the keyword is now a link to the app's article page (`/articles/<task id>`) when an article was started for it. The tooltip says “Open the article: …”.
- A keyword without an article yet stays plain text (tooltip “… — no article yet”).
- Nothing else changed: the live-post, Search Console and inspect buttons under **Links** are as before.

**Verified**
- `next dev` in this container kept recompiling (the scratch data lives inside the repo), so client-side navigation did not finish there. This also happened for the existing Article Queue links, so it is not caused by this change.
- The check was therefore done on a production build (`next build` + `next start` on port 3100, scratch database in `tests/.tmp`, git-ignored, deleted afterwards), in Chromium:
  - the keyword with an article had `href="/articles/<id>"`;
  - the keyword without one had no link;
  - clicking opened the article page with that keyword as its heading;
  - no page errors.
- **Not verified:** on the owner's Windows PC.

**Commands run**
```
npx tsc --noEmit                                                           # 0 errors
npx next build                                                             # compiled successfully
npx vitest run                                                             # 58 files, 401 tests pass
node tests/.tmp/ui/<scratch>.mjs                                           # results above
```

## Owner request (2026-10-31): move keywords to another day

Screenshot of the Workflow queue: one keyword had moved to tomorrow (“not ready by its slot”), and the owner wants all of them on tomorrow.
- **Workflow → select keywords → Move to day:** Tomorrow / Day after / Today, or any day within 60 days.
  - The window shows each keyword's current slot and its new one before anything changes (a preview run of the same code).
  - The selected keywords take that day's free slots in queue order. The slots of the keywords being moved count as free, so they can swap. When the day has too few free slots, the rest go to the next day(s).
- **What happens to each keyword (`moveKeywords` in `src/lib/workflow/service.ts`):**
  - The slot reservations and the keywords change in one transaction.
  - **Scheduled in WordPress:** back to READY, and one `wp.schedule` job changes the post's time through the existing approved path (`withPublishPermit`, read back). Refused, with a note, when WordPress publishes the post within 10 minutes, or when publishing has been switched off for the website since.
  - **Not started yet:** keeps the slot as its planned slot. The scheduler starts it within the write-ahead time before that slot, and uses that slot. A keyword that was not selected may still use the slots that became free. A skipped planned keyword gives its slot back; a planned slot that passes before the article could start is given back.
  - **Being written:** only the slot changes. An old “Moved to the next free slot” note is cleared, and `retries` (the automatic moves) is not changed.
  - **Published, finished, stopped or skipped:** not moved, with a note.
  - Audited as `workflow.keywords.move`.
- **Job key:** a schedule job key used before (a move back to an earlier time) gets a fresh key. Otherwise the scheduler's own key is used, so the tick does not queue a second job.

**Tests**
- **Unit `tests/unit/workflow-move.test.ts` (5), the owner's queue from the screenshot:**
  - preview without changes, including the spill to Monday and a slot owned by a keyword that was not selected;
  - the move: reservations, READY plus one schedule job, retries unchanged, audit;
  - the scheduler afterwards: nothing moves back, no second job, the planned keyword waits and then starts at its slot;
  - refusals: a past day, an impossible date, a post WordPress publishes within minutes, publishing switched off;
  - skip gives the slot back, and the `move` action works through `keywordAction`.
  - First run on the old code: 5 of 5 failed (no move).
- **Integration `workflow-publish` (+1):** a post scheduled in the fake WordPress, moved to the day after tomorrow through `keywordAction`, then the schedule job: the post's `date_gmt` in WordPress is the new slot, `future`, and the keyword is SCHEDULED again.
- **Chromium, production build:** `next build` + `next start` on port 3100, with a scratch database in `/tmp` (deleted afterwards) holding the owner's queue on today's clock.
  - Select all → Move to day: the preview listed all 5 on Sun 1 Nov, 5:00–7:00 pm, with isabella's “time in WordPress changes too”.
  - Day after → Mon 2 Nov.
  - Move → toast “5 keyword(s) moved to Sun, 1 Nov. 1 post(s) get the new time in WordPress in a moment.”
  - The queue and the database then showed those slots and reservations, and one `wp.schedule` job.
  - Light and dark screenshots; no page errors.
- **Limits:**
  - The new time reaches WordPress only when the worker runs the schedule job with a WordPress session. The app logs in again by itself; a CAPTCHA or 2-step code needs the owner.
  - Until the job has run, the post keeps its old time in WordPress. If WordPress publishes it at that time first, the queue shows it as published at the real time, as before.
  - When the worker takes one of the free slots during a move, the whole move is rolled back (“A slot was taken while moving … Try again.”).
- **Not verified:** on the owner's Windows PC, and against the owner's real WordPress (the fake WordPress takes the new `date_gmt` the way WordPress's REST API does).

**Commands run**
```
npx tsc --noEmit                                                           # 0 errors
npx vitest run tests/unit/workflow-move.test.ts                            # before the change: 5 failed; after: 5 pass
npx vitest run tests/unit/workflow-scheduler.test.ts                       # 9 pass
npx vitest run --config vitest.integration.config.ts tests/integration/workflow-publish.test.ts   # 9 pass
npx vitest run                                                             # 59 files, 406 tests pass
npx next build                                                             # compiled successfully
node tests/.tmp/ui/move.mjs <out> light|dark                               # results above
```

## Owner request (2026-10-31): the article page, tidied

Screenshots of the “morgan carey” article (Overview, Research, Images, Links, WordPress): “make the UI here better too”.
- **Tabs on one row:** the technical tabs (Stages, Prompt / Response, Logs, Conversation) open from **More** (a new optional `more` list on the shared `Tabs`). The menu's tab shows the name of the open tab. Tab padding went from 12 to 10 px a side.
  - Measured: the row needs 926 px; there is 950 px at a 1280 px window. Before: 970 px of tabs, two rows from 1440 px down.
- **Overview (`overview-tab.tsx`):**
  - secondary keywords as chips (8, then “+N more”);
  - options in words instead of JSON (unknown keys are still listed, with the value in the tooltip);
  - the source in words;
  - “same as the title” when the SEO title equals it;
  - the meta description's length;
  - scores as chips;
  - the WordPress post with its status;
  - the timeline as steps with the time between them, and the total;
  - incidents and errors as rows with a kind chip, a status chip and the text shortened to 180 characters, with “more”.
- **Research → Evidence summary:**
  - each page once: `utm_*` parameters are removed only for display and the link, and the stored sources are unchanged;
  - the header gives the page count and the cited count (“11 pages, 15 cited” for the owner's list);
  - each source shows as the site with its path below on one line;
  - empty sections say “none”.
- **Images:** Featured / Body 1 / Body 2 tiles (ready with its size, or missing). The step notes are folded under “How the images were made (N steps)”.
- **Links:**
  - external links as rows: the phrase, a kind chip (none for “other”), then the site and the page on one line;
  - **Automatic** and **Remove line** as buttons with icons;
  - candidates as rows with **Use this** on the right, and “in use” for the chosen one.

**Checked:**
- A production build (`next build` + `next start` on port 3100) with a scratch database in `/tmp`, holding an article like the owner's: 16 secondary keywords, 15 cited sources (6 of them repeats), 2 of 3 images, 4 + 3 links, an incident and an error.
- Screenshots before and after, dark at 1440 px and light at 1280 px. The tab row was 75 px tall before (two rows) and 38 px after.
- More → Logs opens Logs, and Escape closes the menu. No page errors, and no sideways scrolling.
- `scripts/a11y-audit.ts` (light and dark, every page plus the article and a website): no serious or critical violations.
- **Not verified:** on the owner's Windows PC with the owner's articles.

**Commands run**
```
npx tsc --noEmit                                                           # 0 errors
npx next build                                                             # compiled successfully
npx vitest run                                                             # 59 files, 406 tests pass
BROWSER_CHANNEL=chromium npx tsx scripts/a11y-audit.ts http://127.0.0.1:3100   # no serious or critical violations
node <scratch>/article.mjs, more.mjs, measure.mjs                          # results above
```

## Owner report (2026-10-31): photos not enhanced

Owner screenshot: a blurry two-photo featured image. The article's Images tab said “A 512×384 photo is stretched 2.8×, but Upscayl (remacri-4x) is not installed in data\tools\upscayl — the original was used.” The owner asked to test with real people's photos.

**Causes**
- Upscayl was a manual download, and the owner's PC never had it, so every small photo was used as it was.
- Below a 2× stretch nothing was done at all. A 512-pixel photo in a half of the two-photo design is stretched 1.98×.

**Changes**
- **Automatic install** (`installUpscayl` in `scripts/install-tools.ts`), run by `npm run tools:install` and by `npm run start:all` (preflight) while Upscayl is missing:
  - the files: `upscayl-ncnn` release 20251207-174704 (the Windows or Linux zip) and `remacri-4x.param` / `.bin` from the Upscayl app at v2.15.0;
  - SHA-256 checks: each file is checked against the hash taken from these exact downloads here, and a mismatch refuses the install and keeps nothing;
  - writing: files are written as `.part` and renamed, and the licence is kept as `LICENSE-upscayl.txt`;
  - a small zip reader, so no new dependency.
  - Other systems get the manual instructions. A failed download warns, uses the built-in sharpener meanwhile, and is tried again at the next start.
- **Built-in sharpener** (`enhanceLocally` in `src/images/upscale.ts`): 2× Lanczos steps, each with a light unsharp mask, then the place's size and one more sharpen. A soft photo that is big enough is only sharpened.
  - It is used for photos stretched 1.3–2× (Upscayl would take minutes there for little change).
  - It is used when Upscayl is missing or fails; before, the original was stretched.
  - The Images tab's note says which was used.
- `findEnhancer` now also requires `remacri-4x.param`.

**Checked with real photos**
- The photos: 4 photos of Dinesh D'Souza from Wikimedia Commons (CC BY-SA 2.0 / 3.0, Gage Skidmore and others; scratch only, not committed), made 512 px wide.
  - Google was not scraped (project rule). The Commons API answered 429 after a few queries, so the photos were taken from its image server.
- **Comparison at 2.8×:** a plain stretch, a single sharpen, and the stepped version. Face crops were checked by eye, and the stepped version looked the most natural.
- **Edge measure** (mean absolute Laplacian), plain → built-in, with a real photo of that size for reference:
  - 1.93 → 2.70 (6.12);
  - 1.46 → 2.00 (3.13);
  - 1.67 → 2.46 (3.23);
  - 1.96 → 2.74 (6.48).
  - The built-in sharpener does not recover detail the way an AI model would.
- **The two-photo featured design rendered with two of them** (`renderTemplate`, `presetSplit`): the right photo, stretched 2.0×, is visibly crisper (glasses, microphone, hand). No halos were seen.

**Tests**
- **Unit `tests/unit/upscale-install.test.ts` (6):**
  - install from a local server: verified, executable, found by the app, not downloaded twice;
  - a wrong zip or model hash: nothing kept;
  - the pinned URLs and hashes;
  - built-in enlargement at 2.8× on the repo's public-domain portrait: crisper than a plain stretch;
  - soft photo sharpened; a sharp, big photo left alone;
  - the owner case at 1.98×: the built-in sharpener, and Upscayl not run.
  - First run on the old code: 5 of 5 failed (the owner-case test was added afterwards).
- **Integration:** `image-tools` and `images`, 22 pass and 1 skipped (real MediaPipe). The no-Upscayl note now names the built-in sharpener.
- **Not verified:**
  - the real Upscayl binary. Running a downloaded program was not allowed in this session; it needs Vulkan, which a GPU driver on Windows provides;
  - the download on the owner's PC;
  - the owner's own photos and template.

**Commands run**
```
npx tsc --noEmit                                                           # 0 errors
npx vitest run tests/unit/upscale-install.test.ts                          # before: 5 failed; after: 6 pass
npx vitest run --config vitest.integration.config.ts tests/integration/image-tools.test.ts tests/integration/images.test.ts   # 22 pass, 1 skipped
npx vitest run                                                             # 60 files, 412 tests pass
npx tsx <scratch>/edges.mjs, featured-real.ts, enhance-compare.mjs        # results above
```

## Owner request (2026-10-31): the Quality report, tidied

Screenshot of an article's Quality report (Mallory Plotnik: 1 hard stop, a long list of warnings with “RESEARCH_EVIDENCE” links): “fix the UI here now”.
- **Shared parts:** the findings go through the same parser as the article's Notes (`parseReviewNote`). Its group and row rendering moved into `NoteGroups` / `NoteRow` in `review-notes.tsx`, used by both.
  - Each row has a short title (“4 unsupported family/relationship claims · paragraph 38”) and a one-line quote.
  - A click shows the research notes and what to do.
  - Each group has its count and its page link (“Open Research Evidence →”, “Open Duplicate Review →”), or a button that switches the article's tab (SEO, Editor, Images, Stages).
- **Card layout:**
  - a summary line (“1 hard stop · 12 warnings” and the groups);
  - hard stops in a red box;
  - warnings with the first 4 shown and “Show all N”;
  - the checks as tiles with a green, amber or red dot.
  - Nothing is dropped: every finding and every check value is still there.

**Checked:**
- A production build with a scratch database in `/tmp` holding a report shaped like the owner's.
- Before and after screenshots: the card went from 1,115 px to 708 px tall.
- One row opened (research notes and advice shown); Show all → every warning; “Open the SEO tab” switches to SEO.
- The article's Notes block still works: 4 rows, then Show all 12, and a row opens.
- `scripts/a11y-audit.ts`: no serious or critical violations, light and dark, including this article.
- **Not verified:** the owner's articles on Windows.

**Commands run**
```
npx tsc --noEmit                                                           # 0 errors
npx next build                                                             # compiled successfully
npx vitest run                                                             # 60 files, 412 tests pass
BROWSER_CHANNEL=chromium npx tsx scripts/a11y-audit.ts http://127.0.0.1:3100   # no serious or critical violations
node <scratch>/quality.mjs, notes.mjs                                      # results above
```

## Owner report (2026-11-01): 3 tiles with “7”, again only 3 photos (extension 3.5.1)

Owner screenshot: Melissa Esplana's gallery has 3 tiles, the last with a stacked-pictures icon and “7”. The owner sent the task log line and the page structure copy, and tried it by hand: a click on the “7” tile opened “3 of 7”, and → stepped on.
- **The log line:** “3 picture(s) in the gallery (0 not shown by the page), 0 opened large, 3 saved; the gallery says 7; viewer stepped by: nothing”.
- **The copy (`chatgpt-gallery-20261101-113642-f863f7.json`, extension 3.5.0):** `said: 7`, `large: 0`, `stop: "step 1: no large picture in the viewer"`, and no viewer layer after the click.
- **The tile's markup:** the `img` sits beside an `Overlay` div holding `button[name="Open <alt>"]` (same box as the picture), with the count inside that button. There is also a hidden `Add to Favorites` button.
- **Cause:** the extension clicked the `img` (`img.click()`). The handler is on the sibling “Open …” button over it, not on an ancestor, so nothing opened. The per-tile fallback clicked the `img` too. A person's click lands on the button.

**Fix (extension 3.5.1):** `tileOpener(img)` in `extension/adapter.js` returns what a person's click on the picture reaches, and both the first open and the per-tile fallback click it.
- **Order:** a button or link around the picture (the old markup), then a button over the picture (same box ±15 %, preferring an “Open …” name), then the button on top at the picture's middle, then the picture itself.
- **Never clicked:** a Favorites, Share, Download, Copy, Save, Like or Report button, or anything outside the picture.
- **Version:** the app expects 3.5.1. A 3.5.0 extension reloads itself from the folder when idle.

**Tests**
- **The fake ChatGPT page** gained `galleryTiles: 'overlay-button'`, built from the owner's copy:
  - each picture has an “Open …” button over it;
  - the count is inside the last tile's button;
  - each tile has a hidden “Add to Favorites” that counts presses;
  - a click on the picture opens nothing;
  - the viewer is the owner's full-screen viewer with “N of 7”.
- **Integration `extension` (+1):**
  - on 3.5.0: 0 large photos, the owner's result;
  - on 3.5.1: 7 different large photos, “7 opened large”, “the gallery says 7”, no favourites pressed, the prompt sent once.
- **Whole suites:** `extension` + `extension-update` 57/57 on 3.5.1, so the older gallery and viewer kinds still pass. Unit 60 files / 412 tests; `tsc` 0 errors.
- **Not verified:** the real ChatGPT page with 3.5.1. If it differs again, the next page copy shows how.

**Commands run**
```
npx vitest run --config vitest.integration.config.ts tests/integration/extension.test.ts -t "over the picture"   # 3.5.0: 0 of 7 large; 3.5.1: pass
npx vitest run --config vitest.integration.config.ts tests/integration/extension.test.ts tests/integration/extension-update.test.ts   # 57 pass
npx vitest run                                                             # 60 files, 412 tests pass
npx tsc --noEmit                                                           # 0 errors
```

## Owner report (2026-11-01): finished titles stuck on “generating” (extension 3.5.2)

Owner screenshots (chassidy celeste blackstock):
- **The app:** TITLES waiting, “ChatGPT (TITLES): generating (770 chars so far)”, for 3–4 minutes.
- **ChatGPT:** the 10 titles and “Recommended Title: …” were finished, with the answer's Copy / like / read-aloud buttons and the composer back to its voice button.

**Cause:** the text was read (770 characters), but the answer counted as unfinished. A text answer counted as “still writing” while either of these was true:
- any visible button on the page had “Stop” in its name, not only the composer's Stop;
- any `.result-streaming` / `[data-testid*="streaming"]` element was on the page, even a hidden one.
- The image path had already stopped using the page-wide marker (owner report: 600 s “generating” after a picture). The text path still used both.

**Fix (extension 3.5.2):**
- **`findStopButton`:** `button[data-testid="stop-button"]`, else a Stop button inside the composer's form or area only.
- **`isGenerating`:** only streaming markers that are on screen count.
- **Safety net in `waitForAnswer`:** for a text answer that has its own Copy button (`answerFinishedMarks`) and has not changed for 8 seconds, a stray marker or a Stop elsewhere no longer holds it.
- **Version:** the app expects 3.5.2.

**Tests**
- **The fake ChatGPT page:**
  - the answer's Copy button now appears only when the answer is finished (as in ChatGPT);
  - new option `stuckStreamingShown`: a visible streaming marker that stays, and a “Stop reading aloud” outside the composer.
- **Integration `extension` (+2):**
  - a hidden page-wide marker (`staleStreaming`) with a text answer;
  - a visible stale marker plus a stray Stop.
  - On 3.5.1 both waited until the test gave up (60 s; the app's limit is 600 s). On 3.5.2 they completed in 6.6 s and 13.6 s, sent once.
- **Whole suites:** `extension` + `extension-update` 59/59 on 3.5.2. Unit 60 files / 412 tests; `tsc` 0 errors.
- **Not verified:** which element the real page kept. The fix covers both possible signals, and the Copy-button rule covers markers not seen yet.

**Commands run**
```
npx vitest run --config vitest.integration.config.ts tests/integration/extension.test.ts -t "streaming marker"   # 3.5.1: 2 timed out; 3.5.2: 3 pass
npx vitest run --config vitest.integration.config.ts tests/integration/extension.test.ts tests/integration/extension-update.test.ts   # 59 pass
npx vitest run                                                             # 60 files, 412 tests pass
npx tsc --noEmit                                                           # 0 errors
```

## Owner report (2026-11-01): research stuck for hours, and Retry sent nothing (extension 3.5.3)

Owner's article report (Jelena Djokovic, Promizeiten, German):
- **The failure:** RESEARCH failed after 3 attempts, each 3 × “No complete answer within 600s.” (about 2 hours of waiting in all).
- **The page snapshots:** at 16:16, 17:02 and 19:48 they were identical: `generating: true`, `stopVisible: true`, `sendVisible: false`, step “generating (20094 chars so far)”, 2 user and 2 assistant turns.
- **What the owner saw:** the answer had stopped at 20,094 characters hours earlier, but ChatGPT kept showing its Stop button. Closing the tab and reloading did not change it either.
- **Retry:** at 19:57–19:58 RESEARCH failed three more times within 90 seconds, and no new ChatGPT attempt was created.

**Cause 1, Retry:**
- `retryTask` resets a failed stage to attempt 0.
- `askChatGPT` names each attempt's operation `…:RESEARCH:a<attempt>`. For attempts 1–3 it found the old FAILED answers and threw their error again, without sending anything.
- **Fix:** Retry now marks those failed answers SUPERSEDED (kept as history), as it already did for “uncertain” prompts. The stage then sends a new operation, fresh, so the stuck answer on the page is not taken again.
- A failed answer from a lost conversation (`CONVERSATION_LOST`) stays, so the next prompt still opens a new chat with the saved context.

**Cause 2, the stalled answer:**
- The text had not changed for hours, but the composer's Stop button stayed. 3.5.2's Copy-button rule did not apply: an answer that ChatGPT still shows as running has no Copy button.
- **Fix (extension 3.5.3):** when there has been no new text for `stallStopSec` (new setting, Settings → Browser → “Take a stalled answer after”, 180 s by default, 10–1800) while Stop is shown, the extension presses Stop, as a person would, and takes the answer as it stood.
- It sends a notice that the task log appends: “ChatGPT wrote no new text for 180 s but kept showing its Stop button; the extension pressed Stop and took the answer as it stood (N characters).”
- The answer then goes through the stage's usual checks.
- **Not the image fix:** the owner suspected the gallery fix (3.5.1). It changed only how gallery tiles are clicked. This article started failing at 15:33, and its snapshots show the composer's own Stop.

**Tests**
- **Unit `engine` (+1):** a ChatGPT stage that fails 3 times, then Retry.
  - Before: “retry” at once, nothing sent, the owner's case.
  - After: the 3 failed answers are SUPERSEDED, a new PENDING operation is created with `fresh: true`, and the answer completes the stage.
- **The fake ChatGPT page:** new option `stallStream` keeps the composer's Stop (and no Copy) after the text ends, until Stop is pressed. Stop then ends the answer and counts presses.
- **Integration `extension` (+1), with `stallStopSec` 12:**
  - the answer is taken after more than 12 s, Stop is pressed once, the log carries the notice, and the prompt is sent once;
  - with 1800 s, as if there were no rule, it never completed (test timed out at 90 s).
- **Unit:** 60 files, 413 tests; `tsc` 0 errors.
- **Whole suites:** `extension` + `extension-update` 60/60 on 3.5.3.
- **Not verified:** the real ChatGPT page with 3.5.3, and why ChatGPT kept Stop for hours. The rule takes the answer as it stood. If ChatGPT really stopped mid-sentence, the research checks see what is there.

**Commands run**
```
npx vitest run tests/unit/engine.test.ts                                   # before the fix: the new test got “retry”; after: 15 pass
npx vitest run --config vitest.integration.config.ts tests/integration/extension.test.ts -t "stops changing while"   # stallStopSec 1800: timed out (no rule); 12: pass
npx vitest run --config vitest.integration.config.ts tests/integration/extension.test.ts tests/integration/extension-update.test.ts   # 60 pass
npx vitest run                                                             # 60 files, 413 tests pass
npx tsc --noEmit                                                           # 0 errors
```

## Owner request (2026-11-01): the keyword queue newest first

Screenshot of the Workflow queue: 42 keywords, the newest on “Page 5 of 5”.
- **Default order:** the queue is now shown newest first. The latest batch is on top, and within a batch the later lines come first (by `createdAt`, then `position`).
- **View → Order:** Newest first or Queue order (as written). The choice is remembered in this browser, and changing it goes back to page 1.
- **Unchanged:** the order the articles are written and scheduled in (positions).
- **Tests:** unit `sortKeywords` in `tests/unit/workflow-move.test.ts`: newest first, queue order, input unchanged.
- **Checked:** `tsc` 0 errors, unit 60 files / 414 tests, `next build` compiled.
- **Not verified:** a browser check. The container's disk was full: `next build` first failed with ENOSPC, and the project's `.next/cache` was deleted to make room.

## Owner request (2026-11-04): back to the code before the gallery fix (extension 3.5.4)

Owner: “since this fix the whole tool is broken … put the earlier code back again”. Images were sometimes not taken, and ChatGPT had problems before the research stage completed.
- **Reverted:** `git revert` of 1b6a9d2 (Retry with a fresh prompt, extension 3.5.3 stall rule), cbb593b (extension 3.5.2) and c3501a8 (extension 3.5.1). The three sections above stay as history; their code is gone.
- **Version 3.5.4:** the extension code is 3.5.0's again under a new number. An extension on 3.5.1–3.5.3 then sees a version mismatch and reloads itself from the folder when idle; the Automation Chrome page shows 3.5.4.
- **Kept:** the keyword queue newest first, and everything before 3.5.1.
- **Checked:** `git diff 98b901b` (the commit before 3.5.1) shows only the version numbers, the README note, the newest-first change and this file.
- **What comes back with the old code:**
  - galleries can again give only the first 3 photos;
  - an answer can again stay on “generating”;
  - after a ChatGPT stage failed for good, Retry can again fail at once without sending a prompt.
- **Not changed:** the black parts of the Mary Joan Schutz images. They most likely come from the image enhancement (Upscayl, before 3.5.1), so they can still happen. The owner will say how images should be fixed.
- **Not verified:** the restored code on the owner's PC and the real ChatGPT page.

**Commands run**
```
git revert --no-commit 1b6a9d2 cbb593b c3501a8                             # BUILD_STATUS.md conflicts kept ours (history); 3 revert commits
npx tsc --noEmit                                                           # 0 errors
npx vitest run                                                             # 60 files, 413 tests pass (the Retry test left with its code)
npx vitest run --config vitest.integration.config.ts tests/integration/extension.test.ts tests/integration/extension-update.test.ts   # 56 pass (as on the 3.5.0 head)
```

## Owner request (2026-11-04): a new writer “Celebrity 2” with the owner's own prompt

Owner: “add another celebrity writer module named Celebrity 2”, with the full prompt, a video of ChatGPT's answer and the answer pasted (Andrea Soros).
- **Images:** “use its own images prompt” (use the app's own image prompts).
- **Owner's answers to the questions:**
  - Title: “keep the title step” — with or without a title, a title is generated.
  - Category: celebrity writers always use “Celebrity”; German websites use “Prominente”. This applies to both celebrity writers.
  - Writer: for a person keyword the owner chooses which writer writes it.

**The writer (`celebrity2-writer`, a new key; the retired 2.0 stays `celebrity-writer-2`)**
- **Stages:** PRECHECK, DUPLICATE_PRECHECK, TITLES, TITLE_APPROVAL, CATEGORY (local), ARTICLE, link check, INTERNAL_LINKS, IMAGES, HUMANIZE, ASSEMBLY, SEO_CHECK, QUALITY_GATE, ARTICLE_APPROVAL, WORDPRESS_DRAFT, RANKMATH, VERIFIED_COMPLETE.
- **Titles:** TITLES is the Celebrity writer's own prompt (the example title only guides it).
- **Image prompts:** IMAGE_SEARCH and PHOTO_CHECK are the Celebrity writer's prompts, through `promptModuleFor`, which borrows from `celebrity-writer`.
- **ARTICLE:** the owner's prompt (`src/modules/celebrity2-writer/prompt.ts`), as sent. Only its inputs became variables:
  - the approved title → `{{selected_title}}`;
  - `{{KEY}}` → `{{keyword}}`;
  - the secondary keywords → `{{secondary_keywords}}`, and “Use {{SKEYWORDS}} selectively” reads “Use the secondary keywords from INPUTS selectively”;
  - “US English” → `{{language_variant}}` (German websites: German).
  - Doubled quotation marks became single ones, and “tablr” became “table”.
- **No SEO brief:** the app's SEO brief is not appended to this prompt. Without that rule it was, and for Andrea Soros it read “SEO brief (search intent: Net worth (estimate))”, against the owner's own intent rules.
- **Parser** (`parseCelebrity2Article`):
  - reads SEO title, meta description and URL slug; when any is missing, it is filled as for the Celebrity writer;
  - drops the H1 (the post keeps the approved title);
  - turns a table in a code block back into a table, and rebuilds the Family Profile table as the clean two-column table;
  - reads the five FAQs.
  - A missing table or FAQ section sends the prompt again.
- **Link check (EXTERNAL_LINKS):** no link prompt is sent.
  - Every source link of the answer is checked as candidate links are: allowed site, reachable, not a 404 or disambiguation page.
  - The page has to be about the anchor or about the article's person. `verifyLink` gained `alsoIdentifies` for this.
  - A failing link keeps its text and loses the link. With external links switched off, all links become text.
- **Assembly:** the article keeps ChatGPT's order (… Conclusion, then the FAQs). The SEO check and quality gate count its table and its five FAQs (`expectedFaqCount`, `wordRangeFor` in `src/lib/writer-config.ts`).

**Category always “Celebrity” (both celebrity writers)**
- **Matching:** `findCelebrityCategory` matches “Celebrity”, “Celebrities” and “Celebs” on English websites, and “Prominente”, “Promis” and “Promi” on German ones. It matches by name or slug, the website's language first.
- **Where it is applied:** at creation (a chosen category is not used), in PRECHECK (also for articles queued before), and in the CATEGORY stage (no prompt). It is also applied in Bulk preview and row actions and in the workflow scheduler.
- **Without the category:** the owner gets the message “<site> has no “Celebrity” category … Create it in WordPress, then Websites → <site> → Sync categories”.
- **Celebrity CATEGORY prompt:** removed from the defaults. A stored copy stays in the database but is no longer listed in Prompt Manager.
- **Single Article:** for celebrity writers the category field is read-only, showing “Celebrity” or the missing message.
- **Tigram:** unchanged.

**The owner chooses the writer of person keywords**
- **Router:** `resolveWriter` no longer gives a celebrity writer by itself. A person keyword returns `writer: null, detected: 'celebrity'`, with the reason “Choose Celebrity or Celebrity 2.” Tigram detection is unchanged.
- **Workflow → Add keywords:**
  - person keywords show “(person)” and “Choose: Celebrity or Celebrity 2”;
  - a new **Person keywords** choice sets all of them, and **Writer for all** sets every line;
  - More → Writer → **Celebrity 2**; the Settings writer can also be Celebrity 2 for every keyword.
- **Bulk:**
  - person rows are “choose writer”;
  - Celebrity 2 is available in the writer choices, the buttons and the summary;
  - the category column shows the celebrity category.
- **Also updated:** routing rules, Prompt Manager, the task filter, productivity and duplicates labels, the Writers and Help pages, and the README.

**Tests**
- **New: unit `celebrity2-writer`, 9 tests, with the owner's real answer** (`tests/fixtures/chatgpt/celebrity2-andrea-soros.md`).
- **Parsing:**
  - SEO title, meta description and slug;
  - no H1 and no code;
  - the Family Profile table, 14 rows;
  - the FAQs as Conclusion → FAQ, 5 of them;
  - 8 links;
  - a fenced table becomes a table;
  - a missing table or FAQ section → asked again;
  - no metadata lines still give the article.
- **The prompt:**
  - the exact text with the inputs;
  - German → “German”;
  - all 17 sections are kept;
  - Prompt Manager lists ARTICLE and hides the old Celebrity CATEGORY prompt.
- **Category:** by name or slug in both languages, and a chosen category is not used (both writers). A website without the category gets the message; Tigram keeps its choice.
- **End to end (real engine, scripted ChatGPT):**
  - TITLES, then the ARTICLE prompt exactly as the owner's template plus the language line (no SEO brief);
  - category Celebrity;
  - assembled with Conclusion before the FAQs and the 14-row table;
  - 8 links opened, the 404 one became text;
  - SEO check: FAQ 5/5, the table, the category and the word count pass (1,564 words, SEO 94).
- **Workflow:** a CELEBRITY2 keyword starts a `celebrity2-writer` article in “Celebrity”. A website without the category leaves the keyword waiting with the message.
- **Updated for the owner's decisions:**
  - category tests: celebrity always “Celebrity”, ChatGPT choosing only for Tigram;
  - router matrix: detection is measured, and a celebrity writer is never given automatically;
  - Bulk preview: person rows NEED_WRITER, and the Celebrity 2 override → READY with the celebrity category;
  - retirement: three writers, “celebrity-writer-2” is still no writer;
  - fixtures that named the celebrity category “Stars” now use “Celebrity”.
- **Workflow Add keywords:** person keywords are undecided; CELEBRITY2 is saved, and `writerFor` and More → Writer → Celebrity 2 work.

**Checked**
- `tsc` 0 errors.
- Unit: 61 files, 424 tests.
- Integration: `wordpress-drafts`, `workflow-publish`, `links`, `images`, `image-tools` and `content-refresh`, 52 passed and 1 skipped (real MediaPipe).
- `next build` compiled.
- **Chromium on the production build** (scratch data: an English site with “Celebrity”, a German one with “Prominente”, one without):
  - Single Article shows three writer cards. For Celebrity 2 the category field reads “Celebrity”, “Prominente”, or “No “Celebrity” category on No Celebs” with the message on Generate. The FAQ count field is hidden.
  - Workflow → Add keywords: “Andrea Soros” shows “Choose: Celebrity or Celebrity 2” with “(person)” options, and the keyboard keyword shows Tigram.
  - **Person keywords → Celebrity 2** set both person lines and left Tigram. The queue shows “celebrity 2”. The Settings writer offers Celebrity 2. No page errors.

**Not verified**
- The real ChatGPT page with this prompt (the extension's writing-block reading was not run against it here). The parser was tested on the owner's pasted answer, and the extension turns tables and links into the same Markdown.
- The owner's websites' real category names: a name other than Celebrity/Celebrities/Celebs or Prominente/Promis/Promi is not matched, and the article then waits with the message.
- A real WordPress draft and Rank Math score for a Celebrity 2 article (the draft step is shared and was not run with this writer).
- The real source pages: the link check was tested with stubbed pages.

**Commands run**
```
npx vitest run tests/unit/celebrity2-writer.test.ts       # 9 pass; without the brief rule the prompt carried “SEO brief (search intent: Net worth (estimate))”
npx vitest run                                            # first run 25 failures (old category/router expectations), updated for the owner's decisions; then 61 files, 424 tests pass
npx vitest run --config vitest.integration.config.ts tests/integration/wordpress-drafts.test.ts tests/integration/workflow-publish.test.ts tests/integration/links.test.ts tests/integration/images.test.ts tests/integration/image-tools.test.ts tests/integration/content-refresh.test.ts   # 52 pass, 1 skipped
npx tsc --noEmit                                          # 0 errors
npx next build                                            # compiled
node tests/.tmp/c2-smoke.mjs                              # Chromium check above (scratch data, port 3100)
```

## Owner report (2026-11-04): “SEO Title / Meta Description / URL Slug” at the top of a Celebrity 2 article

Screenshot of the WordPress article “Who Is Ricardo Joel Gomez? All About Selena Gomez's Father”: the body started with “SEO Title: …”, “Meta Description: …” and “URL Slug: …”.
- **Cause:** the owner's prompt asks for each label on its own line and the value on the next (“**SEO Title:**  ↵ [title]”).
  - The extension's `toMarkdown` turns that line break into a newline.
  - The parser (`parseTigramArticle`, used by Celebrity 2) read a value only on the label's own line, and only in the first 12 lines.
  - So the three lines stayed in the article, and the meta description was taken from them (“SEO Title: …”). The owner's pasted answer had them on one line, so the first tests missed this form.
- **Fix:**
  1. **Parser:** `extractMetaLines` (`src/lib/content/meta-lines.ts`) reads the value on the label's line or on the next line. It also handles bold, plain, a heading or list mark before the label, and non-breaking spaces, and searches up to the first “## ” section. It leaves out a short lead-in before the lines. Tigram uses it too.
  2. **Assembly:** paragraphs of the introduction that are such lines are taken out, and their values become the SEO title, meta description and slug. This also cleans an article saved before the fix: open it → Regenerate → **Assembly**. The WordPress draft and Rank Math fields are then updated by the following stages.
  3. **Quality gate:** an SEO line left anywhere in a person article is a hard stop (`SEO_LINES_IN_TEXT`) before WordPress. Tigram is not checked, because a how-to about SEO may quote one.
- **Tests (unit `celebrity2-writer` +3; all three fail on the previous code):**
  - the owner's answer with the values on the next line (bold, plain, a non-breaking space, the writing block's title before them) is parsed, and Tigram reads the same forms;
  - a saved article with the three paragraphs → Regenerate Assembly takes them out and sets the SEO fields from them;
  - a line left in the text → hard stop for Celebrity 2, none for Tigram.
- **Checked:** unit 61 files / 427 tests; `tsc` 0 errors; integration `wordpress-drafts` + `workflow-publish` 19/19.
- **Not verified:** the owner's Ricardo Joel Gomez answer itself. The form was inferred from the screenshot (label and value in one paragraph, no bold) and from the extension's `<br>` → newline.

**Commands run**
```
npx vitest run tests/unit/celebrity2-writer.test.ts -t "owner report"   # on the previous parser/assembly/gate: 3 fail; after the fix: pass
npx vitest run                                                            # 61 files, 427 tests pass
npx tsc --noEmit                                                          # 0 errors
npx vitest run --config vitest.integration.config.ts tests/integration/wordpress-drafts.test.ts tests/integration/workflow-publish.test.ts   # 19 pass
```

## Owner request (2026-11-04): one indexing request a day; “indexed” from Google search, not Search Console

Owner: “request indexing for an article only once a day … check … with the Google search API, not Search Console”. Answer to the question: “one request a day, and after 24 hours check whether it was indexed. If it was not indexed, request again”.
- **One request per article per day** (`REQUEST_EVERY_MS`, `nextRequestAllowedAt`): a request is not made within a day of the last one.
  - The last one is the last request Google accepted, or one the owner marked as made, or an attempt that ended in an error (the click may have reached Google).
  - The rule is applied when Automation Chrome takes a request, so it covers every way of asking: automatic, again after a search, the owner's **Request indexing** (“requested less than a day ago; the next request is made at …”), and **Request now**.
  - An error is tried again a day later (was: an hour). “Request now” no longer pulls errors forward.
  - Not signed in and Google's check stay hourly, because no request was made there.
- **Is it on Google?** (`src/lib/gsc/google-index.ts`)
  - One Google search through the search API (Serper, `SERPER_API_KEY`): `site:` + the post's address. It counts only when Google's results contain that exact address (scheme, “www.”, trailing slash, query and fragment ignored).
  - Search Console's URL Inspection is no longer asked for the status. Its link is still fetched as the request's fallback when the key is connected.
- **Cycle** (`indexingTick`):
  1. Publish → request queued; the first search is due a day after publishing.
  2. On REQUESTED, the next search is 24 h after the request.
  3. Found → INDEXED (“Google: found in Google search (site:…)”), and a waiting request is cancelled.
  4. Not found → requested again (one a day) and searched 24 h after it.
  5. After 14 days without it, requests and searches stop.
  - Without the workflow switch: searched daily, nothing requested.
  - Without a Serper key: nothing is searched, and the keyword says what to add.
  - Search API errors: network or HTTP → an hour; key or credits → a day.
- **Texts:** the workflow switch help, the README indexing section, and Search Performance (“Indexed (found in Google search)”).

**Tests**
- **Unit `search-console-live`:** the indexing tests were rewritten for the new rules, against a fake Serper.
  - Queued ~35 s after publishing, the search a day after the request, not found → requested again, then found → INDEXED.
  - One a day: the owner's Request indexing → “later”; a pulled-forward run time is held back when taken; an error retry a day later; Request now leaves it.
  - Without the switch: searched daily, stops after 14 searches.
  - INDEXED never stepped back; the daily limit and no access as before.
  - Without either key; and the search API unreachable → “asked again in an hour”, with the request's state kept.
- **Unit `indexing-signin`:** the owner's Request indexing right after a request → “the next request is made at …” a day later; then made.

**Checked**
- `tsc` 0 errors.
- Unit: 61 files, 428 tests.
- Integration: `extension.test.ts -t "Search Console|indexing|reCAPTCHA|Indexing requested"` 6/6 with the real extension; `workflow-publish` 9/9 (a first run while `next build` ran at the same time failed to start; run alone it passed).
- `next build` compiled.

**Not verified**
- Serper's real answers for the owner's posts.
- How soon a `site:` search shows a newly indexed post (it can lag behind Search Console).
- The Serper credits used (one per search, at most 14 per article).

**Commands run**
```
npx vitest run tests/unit/search-console-live.test.ts tests/unit/indexing-signin.test.ts   # 17 pass
npx vitest run                                                                           # 61 files, 428 tests pass
npx tsc --noEmit                                                                         # 0 errors
npx vitest run --config vitest.integration.config.ts tests/integration/extension.test.ts -t "Search Console|indexing|reCAPTCHA|Indexing requested"   # 6 pass
npx vitest run --config vitest.integration.config.ts tests/integration/workflow-publish.test.ts   # 9 pass
npx next build                                                                           # compiled
```

## Owner report (2026-11-05): two uploads, and ChatGPT's photo was not used

Screenshot (Fausto Xavier Aguilera, Images tab): the two-photo featured image used the owner's two uploads. The one ChatGPT photo under “Collected photos” was not used anywhere. Owner: “until I set ChatGPT's images to don't use, keep using them”.
- **Cause (reproduced):** on Regenerate images, the uploads were too few for the 4 places, so the run searched ChatGPT again.
  - That search brought nothing, so the stage came back to ask once more in a new chat.
  - On that second pass, the photos collected before for the article (the ChatGPT photo) were not added to the gallery any more: the code skipped them after an empty search.
  - Also, a photo the photo check calls a collage (it takes “side by side” in the description for one) was never a body image, and a photo that looked like a cropped copy of another was dropped.
- **Fix:**
  1. The photos collected before stay in the gallery on every pass, without being added twice.
  2. Owner rule: a collected photo is used until “Don't use”.
     - A likely cropped copy is no longer dropped: it comes last, for a place still free (also the featured image, after the extra search).
     - A collage still never takes half of the featured image while there is another photo, but it fills a body image that is still free.
  3. The Images tab says why an unused collected photo was not used (the same photo as another one, a likely cropped copy, a collage, or every place taken).
- **Test (integration `images`, new):** the owner's case with real stages.
  - Run 1: ChatGPT gives one photo, then none.
  - The owner uploads two photos (767×967 and 461×712) and regenerates. ChatGPT gives none again, and the photo check describes the photo as “side by side”.
  - Result: featured = the two uploads in upload order, body 1 = ChatGPT's photo (used), with a note. After “Don't use” it is left out.
  - On the previous code: BODY1 missing, the photo unused. With only the first fix: still unused (the collage rule).
- **Updated (integration `image-tools`):** the two collage tests now expect the collage in a free body image (never in the featured image while there is another photo).
- **Checked:** unit 61 files / 428 tests; `tsc` 0 errors; integration `images` 13/13 and `image-tools` 10 + 1 skipped; `next build` compiled.
- **Not verified:** the owner's article itself; its stage notes were not seen, so which rule left the photo out there was inferred from the reproduction.

**Commands run**
```
npx vitest run --config vitest.integration.config.ts tests/integration/images.test.ts -t "Fausto"   # previous code: fail (BODY1 undefined); after both fixes: pass
npx vitest run --config vitest.integration.config.ts tests/integration/images.test.ts tests/integration/image-tools.test.ts   # 13 + 10 pass, 1 skipped
npx vitest run                                                                                       # 61 files, 428 tests pass
npx tsc --noEmit                                                                                     # 0 errors
```

## Owner report (2026-11-05): “approved 100 times, it is not approved” (Willie Beir)

Article report and screenshot: Celebrity 2 article, NEEDS_REVIEW at WORDPRESS_DRAFT. “Draft #8098 was edited in WordPress after the app saved it (modified 2026-11-04T23:46:21 UTC). The app did not overwrite those edits.” The quality gate ran 6 times (“All quality checks passed”).
- **Cause:** the content of draft #8098 changed in WordPress at 23:46 UTC.
  - The draft was saved at 23:08 and scheduled by the workflow at 23:09. Who changed it at 23:46 (the owner, or a plugin) is not in the report.
  - After Regenerate images (23:55), the draft step found that change and stopped, as designed, without overwriting it.
  - The card offered only **Approve despite review reasons**. That approves quality reasons: it re-ran the quality gate (“continuing”) and the draft step stopped again at the same place, every time.
  - **Overwrite** was only on the WordPress tab, and **keep the WordPress version** had no button at all.
- **Fix:**
  - **The card:** for this stop it offers **Keep the WordPress version…**, **Overwrite with the app version…** and **See what changed**, instead of Approve. The next action names the two choices.
  - **Keep the WordPress version** (`resaveToWordPress` mode `keep-remote`):
    - the captured WordPress text becomes the article's text in the app (`editedHtml`), and the app's version is saved as a revision;
    - the stored content hash is that of the WordPress text, so the draft step finds nothing to overwrite;
    - the WordPress steps then finish.
    - If no WordPress version was captured, it says to press Save again first (nothing is overwritten).
  - **Approve refuses this stop:** “Approve despite review reasons” and the queue's “Approve selected” answer that approving does not decide which version to keep. The workflow's “Force continue” leaves the keyword with a note saying the same.
- **Tests (all failing on the previous code):**
  - integration `wordpress-drafts`: a draft edited in the fake WordPress, then re-assembly → the stop with both choices named; Approve refused; Keep → completed with the owner's paragraph in WordPress and in the app, and one revision; then an edit, Save again → the stop; Overwrite → completed with the app version;
  - unit `workflow-force-continue`: Force continue and Approve selected on such a task.
- **Checked:** unit 61 files / 429 tests; `tsc` 0 errors; integration `wordpress-drafts` + `workflow-publish` 20/20; `next build` compiled.
- **Not verified:** the owner's real draft #8098, and what changed it at 23:46. For it, choose **Keep the WordPress version** (or Overwrite) on the article page after updating.

**Commands run**
```
npx vitest run --config vitest.integration.config.ts tests/integration/wordpress-drafts.test.ts -t "Willie Beir"   # previous code: fail; after: pass
npx vitest run                                                                                                     # 61 files, 429 tests pass
npx vitest run --config vitest.integration.config.ts tests/integration/wordpress-drafts.test.ts tests/integration/workflow-publish.test.ts   # 20 pass
npx tsc --noEmit                                                                                                   # 0 errors
npx next build                                                                                                     # compiled
```

## Owner request (2026-11-05): 30 secondary keywords instead of 20

Screenshot: a workflow/import row was **invalid**: “More than 20 secondary keywords.” The owner: “make this one 30 too”.
- **Change:** one limit, `MAX_SECONDARY_KEYWORDS = 30` (`src/lib/content/text.ts`), used by both checks:
  - the import / workflow keyword parser (`src/lib/campaigns/parse.ts`): “More than 30 secondary keywords.”;
  - the article input (`src/lib/tasks/create.ts`, Single Article, bulk rows, workflow tasks): “At most 30 secondary keywords”.
- **Size limits raised with it:** the pasted text may be 6,000 characters (was 4,000) and the list 60 items before de-duplication (was 40). The prompt preview was raised to 6,000 characters too.
- **Unchanged:** every secondary keyword still reaches the prompt as before (no other cap). Tags still take the keyword and the first 5 secondary keywords.
- **Test:** unit `campaigns` gets a new test (30 pass, 31 refused, 21 pass, in both checks). It fails on the previous code with “More than 20 secondary keywords.”.
- **Checked:** unit 61 files / 430 tests; `tsc` 0 errors.
- **Not verified:** `next build` (not run for this change); the owner's own keyword list.
- **Already-invalid rows:** a row marked invalid before updating stays as it was imported. Import it again after updating.

**Commands run**
```
npx vitest run tests/unit/campaigns.test.ts   # previous code: the new test fails; after: 8 pass
npx vitest run                                # 61 files, 430 tests pass
npx tsc --noEmit                              # 0 errors
```

## Owner request (2026-11-05): a notification when the tool has an update

The owner: “set up something like a notification for tool updates”. Before, a new version was only seen after pressing **Check for updates** in Settings → App updates.
- **The worker looks by itself** (`src/lib/update/auto-check.ts`, loop `app-update-check`, a tick every 5 min):
  - It looks at GitHub every hour, and at once after it starts, so a finished update or a `git pull` is seen right away. The look is the same `git fetch` comparison as Check for updates.
  - It does not look in the desktop app (that updates with its installer) or while an update runs.
  - Nothing is installed by itself.
- **Windows notification:** “App update available”, with the number of changes and the newest change title. A click opens Settings → App updates.
  - It comes once per new GitHub version; an even newer version is notified again.
  - It is not shown again for a version the owner already saw with Check for updates.
  - New setting: Settings → Notifications → “A new app version is available” (on by default). Off means no Windows notification; the bell still shows it.
- **The bell and the banner:** “App update available” with an **Update** link to `/settings#app-updates`, until updated.
  - When the button cannot update (for example, not started with `npm run start:all`), it says why.
  - It is listed after the warnings that block work. It is hidden while an update runs and once an update finished after the look.
  - If GitHub cannot be reached, nothing is shown, and the failure is logged once per kind.
- **Settings → App updates:**
  - the card has an anchor (`#app-updates`);
  - it shows the last automatic look;
  - when that look found a new version, it checks again on opening, so the changes and **Update now** are there at once;
  - a manual check also refreshes the bell.
- **Tests:** new unit file `app-update-notify` (8 tests), covering:
  - the notification and bell texts;
  - a look at start, then hourly;
  - one notification per version, and again for a newer one;
  - nothing after updating;
  - the setting off (no Windows notification, the bell still shows it);
  - a version seen in Settings not notified again;
  - GitHub not reached;
  - no look in the desktop app or during an update;
  - the setting is on by default.
- **Checked:**
  - unit 62 files / 438 tests;
  - `tsc` 0 errors;
  - `next build` compiled;
  - Chromium against a scratch database with an available update, light 1440 px and dark 390 px, with no page errors and no sideways scrolling:
    - the bell lists “App update available”, and its **Update** link opens Settings at the card;
    - the card checks again (here: newest version);
    - the setting shows under Notifications.
- **Not verified:**
  - a real Windows notification for an update (Windows only);
  - a real new version arriving on the owner's PC.
  - With three other warnings (as on the scratch database), the banner shows only the first three and the update is in the bell.

**Commands run**
```
npx vitest run tests/unit/app-update-notify.test.ts   # 8 pass
npx vitest run                                        # 62 files, 438 tests pass
npx tsc --noEmit                                      # 0 errors
npx next build                                        # compiled
node scratchpad/upd-smoke.mjs                         # Chromium: bell, Settings card, setting (1440 light, 390 dark)
```

## Owner report (2026-11-05): “7:15 and still scheduled” (morgan carey, slot 7:00 pm)

Screenshot: Workflow, Celebrity 2 keyword “morgan carey”, status **scheduled**, slot Thu 5 Nov 7:00 pm, no note, at 7:15 pm.
- **How publishing works:** the app schedules the verified draft in WordPress (“future”) for its slot. WordPress publishes it with its own scheduler (WP-Cron). After the slot, a check job reads the status back.
- **Causes found:**
  1. **Missed schedule:** on many hosts WP-Cron runs late or never, because it needs a visit and a working loopback. The post then stays “future” after its time, and the app only waited. Before: “WP-Cron may be delayed” every 30 min; after 24 h: “WP-Cron may not be running”.
  2. **Silent failed check:** when the check could not reach WordPress (signed out, browser error), the keyword kept no note. The next check waited for the next half hour.
  3. **Checks piling up:** a check waiting behind another browser job for the website was joined by a new one every window.
  - Which one happened on the owner's PC is not known (no logs here). The empty note fits cause 2, or a check still waiting.
- **Fix:**
  - **Missed schedule handled** (`verifyKeywordPublished`, `src/wordpress/schedule.ts`), only when the post's own time has passed by 2 min and it is still “future”:
    1. The app starts WordPress's scheduler (a plain request to `wp-cron.php`, as any visit does) and reads the status back up to 3 times. WordPress publishes the post itself.
    2. If WP-Cron still does not run, the app publishes the post itself, with its scheduled date kept (`WpClient.publishMissedSchedule`). This is the approved path: only from the scheduler, only inside `withPublishPermit` (`canPublish` + acknowledgement re-read), audited as `workflow.published-missed-schedule`, with a log line that suggests a real cron job on the host.
    - Nothing is ever published before its time.
    - Publishing off for the website: not published, and the note says so.
  - **Check cadence** (`schedulerTick`):
    - the first check comes 2 min after the slot;
    - then every 5 min for 2 h, then every 30 min;
    - only one check job per keyword at a time.
  - **Notes:**
    - a failed check writes “Could not check WordPress after the slot: … Checked again in a few minutes.”;
    - a post not yet due says “Scheduled in WordPress for … UTC”, or “(changed in WordPress)” when its time differs;
    - a scheduled row whose time passed without a note shows “Its time has passed: the app is checking that WordPress published it …” in the Workflow table.
  - **Guard test** (`tests/unit/wordpress.test.ts`): the client's only status changes are now “future” and “publish”. Each is called only by `schedule.ts`, once, inside `withPublishPermit`, and the publish only for an overdue post.
- **Tests:**
  - **Fake WordPress:** new `cron` option: 'visits' (as before), 'missed' (only `wp-cron.php` publishes) and 'never'.
  - **Integration `workflow-publish`, new tests** (failing on the previous code):
    - missed schedule 15 min after the slot: one check queued, not one per tick; WP-Cron started; published with the slot as its date;
    - `wp-cron.php` blocked: the app publishes, date kept, audited;
    - a post not yet due stays “future”;
    - signed out: the note says why, and it is tried again in the next 5-minute window (not the next half hour).
- **Checked:**
  - integration `workflow-publish` 11/11;
  - unit `wordpress` 15/15 and `workflow-scheduler` 9/9;
  - full unit suite 438/438 (437/438 before the guard-test update, the one failure being that test);
  - `tsc` 0 errors.
- **Not verified:** the owner's site, and which cause it was. After updating, the next check (within 5 min) publishes “morgan carey” if WordPress still has it as “future”, or says why it cannot.

**Commands run**
```
npx vitest run --config vitest.integration.config.ts tests/integration/workflow-publish.test.ts   # previous code: 3 fail; after: 11 pass
npx vitest run tests/unit/wordpress.test.ts tests/unit/workflow-scheduler.test.ts                  # 15 + 9 pass
npx vitest run                                                                                     # 438 pass (437 before the guard-test update)
npx tsc --noEmit                                                                                   # 0 errors
```

## Owner report (2026-11-05): Celebrity 2 “Family Profile” is not an H2

Screenshot: a Celebrity 2 article (Maison Thomas). “Family Profile” above the person table is bold text, not an H2 heading. The owner asked to fix the prompt.
- **Cause:** the owner's prompt shows the output as `**Family Profile**` (a bold line), and the parser kept that line as a paragraph.
- **Fix:**
  - **Prompt** (`CELEBRITY2_ARTICLE_PROMPT`, default v2):
    - the output format now has `## Family Profile`;
    - the “Family Profile Table” section asks for the H2 heading `## Family Profile` (“an H2 heading, not bold text”) with the table directly under it.
    - A saved prompt still as shipped (v1, not edited) is upgraded at the next start or update (seed, `previousHashes`). An edited one is kept.
  - **Parser** (`profileHeadingAsH2`, `src/lib/content/profile-heading.ts`, used by `parseCelebrity2Article`):
    - the line right above the table becomes an H2 with its own words, whether it was bold, bold with a colon, an H3, or German “Familienprofil”;
    - with no such line, “Family Profile” (German “Familienprofil”) is added;
    - the direct answer above it stays a paragraph.
  - **Assembly:**
    - **Older Celebrity 2 articles:** the bold line becomes the H2, so **Regenerate → Assembly** fixes an article saved before.
    - **Body images:** the Family Profile section stays after the introduction, and body image 1 keeps its place between the article's first and second own sections.
- **Tests** (unit `celebrity2-writer`, 15 tests):
  - the owner's sample answer gives an H2 above the table;
  - six variants (colon, H3, H2, German, missing, missing German);
  - Assembly of an article saved before gives the H2, with the image in the same place and the same HTML as the new form;
  - the prompt asks for the H2, and the seed upgrades v1 but keeps an edited prompt.
  - The parser tests and the end-to-end test failed on the previous code.
- **Checked:** unit 441/441; `tsc` 0 errors; `next build` compiled (this head, with the missed-schedule change).
- **Not verified:** a real ChatGPT answer to the new prompt; the owner's Maison Thomas draft. For that draft: Regenerate → Assembly, then the draft is saved again.

**Commands run**
```
npx vitest run tests/unit/celebrity2-writer.test.ts   # previous code: 3 fail; after: 15 pass
npx vitest run                                        # 441 pass
npx tsc --noEmit                                      # 0 errors
npx next build                                        # compiled
```

## Owner request (2026-11-05): writers built in the app (Writers → New writer), “fully advanced + user friendly”

The owner: “now when I want to add a new writer I have to ask you … I should be able to add a module whenever I want” — then chose Option 1 (a writer builder in the app).
- **Data:**
  - `CustomWriter` (new migration `20261105150000_custom_writers`, a new table only). The writer's prompts are `PromptTemplate` rows under its key `custom-…`, so every save is a version and Prompt Manager lists them under the writer's name.
  - Settings (`src/lib/writers/types.ts`):
    - title step: the app's / own prompt / off;
    - answer rules: words, FAQs exact or about, facts table and its H2 heading in English and German, conclusion, SEO lines, no lists;
    - category: celebrity / a fixed category by name with a German name / chosen-else-ChatGPT;
    - photos, link check, internal links, SEO brief;
    - routing: phrases, and offered for person keywords.
- **One place for writer rules** (`src/lib/writers/rules.ts`): category rule, image kind and designs, answer order, facts table, prompt-as-written, FAQ count and word range. The built-in writers' rules are unchanged; pipelines, assembly, the SEO check, the quality gate, the category stage, pre-check, task creation, the scheduler and campaigns ask there instead of comparing keys.
- **Running:**
  - A custom writer runs Celebrity 2's steps (`src/worker/pipelines/custom.ts`, manifest `src/modules/custom/manifest.ts`). Its settings decide which steps run; a skipped step shows as skipped.
  - Its answer is read by `parseCustomArticle`, using the writer's rules.
  - Photo, category and title prompts are borrowed: person writers from Celebrity, general writers from Tigram.
  - The worker loads the writers at start and every 15 s, and on an unknown `custom-…` article. Drafts and archived writers' articles still run.
- **Known everywhere:**
  - an in-process catalog (`src/lib/writers/catalog.ts`), filled by the API wrapper, the pages and the worker, and handed to the browser by `WritersHydrator`;
  - active writers appear in Single Article, Workflow (per line, Person keywords, Writer for all, the More menu, the workflow writer), Bulk Campaigns, website routing rules, Prompt Manager and the article filters;
  - imports accept their name;
  - their phrases route keywords (`WRITER_RULE`).
- **UI:**
  - **Writers page:** your writers (status, kind, last test, articles), **New writer** (start from Celebrity 2, Celebrity, Tigram, empty person/general, or a copy), and “Use as a start” on the built-in writers.
  - **The writer's page:** 8 sections — Basics, Title step, Article prompt (variable buttons, live checks, a preview with example values), Answer rules, Category, Photos & links, Keywords, Test with a ChatGPT answer.
  - **The Test section:** words, FAQs, table rows and SEO lines against the rules; notes; SEO fields; the H2 outline; the article in a sandboxed frame. It says whether the answer would be used or asked again.
  - **The side panel:** a “ready” checklist and the steps of an article, with the ones that are off greyed out.
  - **Actions:** save (with an unsaved-changes bar), make active, back to draft, archive, duplicate, delete (only when unused).
- **Also fixed:** the Single Article form still refused more than 20 secondary keywords in the browser after the 30-keyword change; it now uses the same limit (30).
- **Tests:**
  - unit `custom-writers` (8 tests):
    - created from Celebrity 2 as a draft, not usable or offered;
    - names unique and never a built-in name;
    - bad placeholders and template syntax refused;
    - test with the owner's real Andrea Soros answer (1,564 words, 5 FAQs, 14 table rows) saved in the checklist, and an answer without the table would be asked again;
    - active: offered everywhere, found by name, routing phrase;
    - end to end with scripted ChatGPT: the title step, then the owner's prompt as written; the Family Profile H2 and table, 5 FAQs, the SEO checks pass;
    - a general writer from Tigram with a fixed category and no title step: no TITLES or CATEGORY prompt, its title from the answer, a website without the category gets a clear message;
    - archived: hidden, its articles still run, not deletable while used; an unused writer is deleted with its prompts;
    - the built-in rules are unchanged.
  - `single-article-e2e`: the expected text of the retired-writer message changed; it is still refused.
- **Checked:**
  - unit 62 files / 449 tests; `tsc` 0 errors; `next build` compiled;
  - integration `images` 13/13; `workflow-publish` 11/11 and `wordpress-drafts` 11/11, each run alone (run together with `images`, the shared browser made one login wait time out);
  - Chromium against a scratch database, with no page errors and no sideways scrolling at 390 px:
    - Writers → New writer → Create and open → set FAQs → paste the Andrea Soros answer → “This answer would be used” → Make active;
    - the writer then appears on Writers, Single Article, the Workflow page and Prompt Manager;
    - a fixed category without a name shows in the checklist, and Discard clears the unsaved bar.
- **Not verified:**
  - a real ChatGPT run of a custom writer, and its images and WordPress draft on the owner's sites;
  - the owner's own prompts.

**Commands run**
```
npx vitest run tests/unit/custom-writers.test.ts                         # 8 pass
npx vitest run                                                           # 62 files, 449 tests pass
npx vitest run --config vitest.integration.config.ts tests/integration/images.test.ts            # 13 pass
npx vitest run --config vitest.integration.config.ts tests/integration/workflow-publish.test.ts  # 11 pass
npx vitest run --config vitest.integration.config.ts tests/integration/wordpress-drafts.test.ts  # 11 pass
npx tsc --noEmit                                                         # 0 errors
npx next build                                                           # compiled
node scratchpad/cw-smoke.mjs, cw-smoke2.mjs                              # Chromium: builder flow, lists, Prompt Manager
```

## Owner request (2026-11-05): “Use in featured / Use in body” on uploaded and ChatGPT photos

Screenshot: the Images tab of an article, with one upload (Your photos) and one ChatGPT photo (Collected photos), each offering only “Don't use”. The owner: “add an option for images … use in featured, use in body … for uploaded images and for ChatGPT's images too”.
- **Data:** `MediaAsset.usePlace` (FEATURED | BODY | null), new migration `20261105170000_media_use_place` (ADD COLUMN, no data change).
  - It is set with `setTaskImagePlace` through `PATCH /api/tasks/[id]/images/[assetId]` (`{ place }`).
  - Only an upload or a collected photo the article may use can be given a place.
- **Images tab:** every upload and collected photo has **Auto · Featured · Body**.
  - The “used” chip says where the photo is used (*used: featured / body 1 / body 2*).
  - After a choice a message says it is applied at the next Images run.
- **Celebrity photos** (`celebrityImages`):
  - Photos chosen for Featured fill the featured design's places first, in their order on the tab. Photos chosen for Body take the body images first.
  - This also applies to a photo the checks had put last (a cropped copy, another site's collage).
  - The app chooses only for the places left, with its usual rules.
  - More chosen than places: extra featured ones go to the body; an extra body one is not used, with the reason shown.
  - A note says what was chosen.
- **General writers** (`generalImages`, `assignOwnedSlots`): marked uploads and marked pictures ChatGPT made earlier take their places first. Unmarked uploads fill the rest in upload order, and only the remaining places are drawn again.
- **Tests:**
  - integration `images`, new test: two uploads plus a ChatGPT photo.
    - Without a choice: featured = upload 1, body 1 = upload 2, body 2 = ChatGPT.
    - ChatGPT → Featured and upload 1 → Body: featured = ChatGPT, body 1 = upload 1, body 2 = upload 2.
    - Auto again: back to the app's order.
    - A rendered image cannot be given a place.
  - unit `image-places` (general writers' assignment).
- **Checked:**
  - integration `images` 14/14;
  - unit 64 files / 451 tests; `tsc` 0 errors; `next build` compiled;
  - Chromium against a scratch article (1440 dark and 390 light, no page errors, no sideways scrolling): the two photos show the selector; ChatGPT's photo as Featured; a click on Body for the upload saves and highlights it.
- **Disk:** the build first failed with “no space left”. Old scratch folders of this session were removed. Deleting the test runs' leftover folders in the shared `/tmp` was not allowed here.
- **Not verified:** the owner's own article; real ChatGPT photos.

**Commands run**
```
npx vitest run --config vitest.integration.config.ts tests/integration/images.test.ts   # 14 pass
npx vitest run tests/unit/image-places.test.ts                                          # 2 pass
npx vitest run                                                                          # 64 files, 451 tests pass
npx tsc --noEmit                                                                        # 0 errors
npx next build                                                                          # compiled
node scratchpad/img-smoke.mjs                                                           # Chromium: Auto/Featured/Body on the Images tab
```

## Owner report (2026-11-05): the disk was full during an update; now `npm run start:all` fails

On the owner's PC (`F:\claude\Automation-2`):
- `npm run start:all`: the two new migrations applied (with a backup), then `next build` failed with “Type error: Parameter 'c' implicitly has an 'any' type” in `app/(dashboard)/writers/[key]/page.tsx:18`.
- `git pull` (8ae01f5..5227f14) refused: the files of the new version are there as local changes and untracked files.
- **Cause:**
  - The one-click update ran out of disk space. The code was left half-way: the working tree has the new files, but git is still on the old commit, and going back could not finish.
  - Its build step, which runs `prisma generate`, did not complete. The Prisma client is still made from the old schema (no `CustomWriter`, no `usePlace`).
  - `npm run start:all` never runs `prisma generate` itself; only `npm install` (postinstall) and the update's build step do.
  - **Reproduced here:** a client generated from 8ae01f5's schema gives exactly the owner's first error (`writers/[key]/page.tsx(18,38)` TS7006); with the current client, `tsc` has 0 errors.
  - The same would happen after a manual `git pull` that changes the schema but no package.
- **Fix:**
  - **`scripts/ensure-prisma-client.mjs`:** runs first in `prestart:all`, `predev:all` and `setup`. It compares `prisma/schema.prisma` with the copy in the generated client (`node_modules/.prisma/client/schema.prisma`, line ends ignored). When they differ it runs `prisma generate` in its own process, before anything has loaded the Prisma engine (Windows cannot replace a loaded engine). When generate fails, it says to close other app windows and free space.
  - **Settings → App updates:** an update does not start with less than 1.5 GB free on the app's disk (`UPDATE_MIN_FREE_BYTES`, `fs.statfsSync`). The card says how much is free; the bell's update note gives the same reason.
  - **README troubleshooting:** how to recover a half-finished update — free space, `git stash push --include-untracked`, `git pull`, `npm run start:all`.
- **Tests:**
  - unit `ensure-prisma-client`: same schema with Windows line ends → nothing; changed or missing → generate; the three npm scripts run it;
  - unit `app-update`: below 1.5 GB → the message; enough or unknown → no block.
  - **Manual:** a client generated from the old schema → the script reports a mismatch, runs `prisma generate`, and `tsc` is clean again.
- **Checked:** unit 65 files / 453 tests; `tsc` 0 errors.
- **Not verified:** on the owner's Windows PC.

**Commands run**
```
npx prisma generate --schema <8ae01f5 schema> && npx tsc --noEmit   # the owner's error, reproduced
node scripts/ensure-prisma-client.mjs                                # regenerated; tsc 0 errors
npx vitest run tests/unit/ensure-prisma-client.test.ts tests/unit/app-update.test.ts   # pass
npx vitest run                                                       # 65 files, 453 tests pass
```

### Follow-up: the check did not see the owner's half-made client

After `git pull` (c01df41) the owner's `npm run start:all` ran `ensure-prisma-client.mjs`. It found nothing to do, and `next build` failed again at `writers/[key]/page.tsx:18:38`.
- **Cause:** the client's schema copy (`node_modules/.prisma/client/schema.prisma`) was already the new one, but its types were still the old ones.
  - A `prisma generate` that stopped half-way leaves this state. On Windows that happens when a running or stuck app process keeps the engine file locked (EPERM), or when the disk is full.
  - **Reproduced here:** a client generated from 8ae01f5's schema, then the new `schema.prisma` copied over its copy → the owner's exact error; the earlier check said “matches”.
  - **Ruled out:** Next's incremental type-check cache (`.next/cache/.tsbuildinfo`). The same incremental program with the new client reports 0 errors.
- **Fix:**
  - A finished `prisma generate` now writes a stamp with the schema's fingerprint (`node_modules/.prisma/client/bas-schema.sha256`). Without the stamp, or with one of another schema, the client is generated again before start. The first start after `npm install` generates once more (a few seconds).
  - The one-click update's build step uses the same stamped generate (`ensure-prisma-client.mjs --force`).
  - On Windows the “run directly” check of the script ignores the case of the path.
  - When generate fails, the message says to close every app window or restart the PC, and to free disk space.
- **Tests:** unit `ensure-prisma-client`:
  - the owner's state (new schema copy, no stamp) → generate;
  - with the stamp → nothing;
  - a changed schema or no client → generate;
  - the npm scripts and the update's build use it.
  - **Manual:** the owner's state reproduced → the script generates → `tsc` 0 errors.
- **Checked:** unit 65 files / 453 tests.

**Commands run**
```
npx prisma generate --schema <8ae01f5 schema>; cp prisma/schema.prisma node_modules/.prisma/client/   # the owner's state: TS7006 at writers/[key]/page.tsx:18:38
node scripts/ensure-prisma-client.mjs                                                                 # generates; tsc 0 errors
npx vitest run                                                                                        # 65 files, 453 tests pass
```

## Owner request (2026-11-06): “add a writer import/export option”

Your own writers can now be saved to a file and brought back, on this PC or another one.
- **Export:**
  - **Export** on a writer's page downloads that writer (`GET /api/writers/export?key=custom-…` → `writer-<name>.json`). It is disabled while the page has unsaved changes, because the file holds the saved version.
  - **Export all** on Writers → Your writers downloads every writer (`writers-<date>.json`).
  - The file (`format: "blog-automation-studio/writers"`, `version: 1`) holds each writer's key, name, short name, description, person/general, status, settings and current article and title prompts. It holds no test results, ids, websites, articles, passwords or keys.
  - Only the owner's writers can be exported (built-in writers: 400). Like every dashboard request, it is answered only on localhost.
- **Import** (Writers → Your writers → Import, also in the empty state):
  - The page reads the file (at most 1.9 MB) and asks the server for a preview (`POST /api/writers/import` with `preview: true`). Nothing is written yet.
  - Each writer of the file is checked as a save on its page would check it:
    - its settings are checked with `customWriterConfigSchema`;
    - its prompts are checked with `checkPrompt` (template syntax, unknown `{{variables}}`);
    - its name must be free and not a built-in writer's.
  - A broken writer is shown with the reason and can only be skipped. A file that is not a writer file, one made by a newer app version, an empty file, or a file with more than 50 writers is refused with a clear message.
  - It is compared with the writers here: the same key means the same writer; the same name means another writer with that name. The dialog says whether the prompt and/or the settings differ.
  - **The choice for each writer:**
    - **Add as a new writer:** a draft, `startedFrom: 'import'`, prompt version 1. A name already used gets “Name 2”, which can be edited; a taken short name falls back to the new name.
    - **Update the same writer:** through `updateCustomWriter`. The prompt becomes a new version with the note “Imported from the file …”, and the old one stays under Versions. Name and status stay. This is not offered while that writer's articles are running and the file changes person/general.
    - **Skip.**
  - **Defaults:** identical → Skip; the same key → Update; otherwise → Add.
  - A tick box makes the writers that were active in the file active here, through `setWriterStatus`, so only with a complete checklist; otherwise the writer stays a draft with the reason.
  - Every choice is checked before anything is written. If one cannot be done, nothing is written, and the dialog shows the reason under that writer.
  - Audit entries: `writer.export` and `writer.import`.
- **Files:**
  - `src/lib/writers/file-format.ts` (client-safe shapes and limits) and `src/lib/writers/transfer.ts` (export, preview, import);
  - `app/api/writers/export/route.ts` and `app/api/writers/import/route.ts`;
  - `app/(dashboard)/writers/import-writers.tsx` (the dialog);
  - Export buttons on `writers/page.tsx` and `writers/[key]/builder.tsx`;
  - `nameProblem` in `store.ts`, which the import and `assertNameFree` share.
- **Tests:** unit `writer-transfer` (9):
  - export: the file's contents and the download route (localhost only, own writers only);
  - the same file again → nothing to import;
  - a backup restores a changed writer as a new prompt version;
  - on another PC → new drafts (active when asked);
  - name conflicts (“Name 2”, a taken or built-in name typed);
  - broken files and writers → nothing written;
  - an update blocked by running articles;
  - the route's CSRF, origin and size checks.
- **Chromium (production build, scratch database):**
  - Export all and Export download their files; Export is disabled with unsaved changes;
  - a non-writer file shows the reason;
  - a file with a new writer, a changed one and a broken one shows Add / Update / Skip (disabled) and imports 2;
  - the same file again → all Skip;
  - phone 390 px in dark mode has no horizontal scroll.
- **Checked:** unit 66 files / 462 tests; `tsc` 0 errors; `next build` compiled.
- **Not verified:** on the owner's PC with their own writers.

**Commands run**
```
npx vitest run tests/unit/writer-transfer.test.ts      # 9 pass
npx vitest run                                         # 66 files, 462 tests pass
npx tsc --noEmit                                       # 0 errors
npx next build                                         # compiled (/api/writers/export, /api/writers/import)
node scratchpad/transfer-smoke.mjs                     # Chromium: export, import preview, import, again, phone dark
```

## Owner request (2026-11-07): “request indexing again after 48 hours”

When Google search does not show a published workflow post, indexing is now requested again 48 hours after the last request. Before, it was requested again at once, a day after the last request.
- **Flow:**
  1. Request.
  2. Google search 24 hours later (unchanged).
  3. Not found: the request is made again 48 hours after the last one.
  4. Search again 24 hours after that request.
  5. After 14 days without the post on Google, requests and searches stop (unchanged).
- **Code:**
  - `REQUEST_AGAIN_AFTER_MS` (48 h) in `src/lib/gsc/request-indexing.ts`;
  - `nextRequestAllowedAt(keywordId, everyMs)`;
  - `requestIndexingAgain` waits for 48 h;
  - the keyword's note says “Indexing is requested again at … (48 hours after the last request)”;
  - the Workflow switch help and the README are updated.
- **Unchanged:** the owner's own **Request indexing** and **Request now** still only wait for the one-a-day rule. An error retry still waits a day.
- **Tests:** unit `search-console-live`:
  - the publish → request → search test now expects the re-request at 48 h. It fails on the previous code (“requested again now (one request a day)”).
  - new: 14 days without the post on Google → 8 requests, each 48 h apart, a search 24 h after each, then both stop.
- **Checked:** unit 66 files / 463 tests; `tsc` 0 errors.
- **Not verified:** on the owner's site.

**Commands run**
```
npx vitest run tests/unit/search-console-live.test.ts   # before the fix: fails (re-request “now”); after: 14 pass
npx vitest run                                          # 66 files, 463 tests pass
npx tsc --noEmit                                        # 0 errors
```

## Owner request (2026-11-07): image file names from the keyword (“example-keyword.png”)

Before, an image was uploaded to WordPress under its local file name plus a tag from the asset id (for example `featured-rendered-1762…-av8cp5phns.webp`).
- **Now** (`wpUploadName` in `src/wordpress/media.ts`):
  - The featured image is `<keyword>.<ext>`.
  - The images in the article are `<keyword>-2.<ext>`, `<keyword>-3.<ext>` … in their order. They start at 1 when the article has no featured image.
  - **The keyword in the name** (`keywordFileStem`):
    - lower case, with words joined by “-”;
    - accents removed; on German websites ä/ö/ü/ß become ae/oe/ue/ss, as WordPress writes them;
    - at most 80 characters.
  - A keyword with nothing usable (another script) keeps the earlier name. The file keeps its format.
- **Lost upload answers:** the upload now sends its attachment slug (`?slug=<keyword>-<tag>`), so it is still known before the upload.
  - The slug does not depend on the image's place, so a lost answer is found again even after the article changed.
  - An upload started with the older name is still looked up by the older slug.
  - When a file name exists, WordPress adds “-1” itself. The fake WordPress now does the same and takes the `slug` parameter.
- **Tests:**
  - unit `image-studio-health`: names, German umlauts, a non-Latin keyword, the length limit, the stable slug;
  - integration `images`:
    - a Tigram article's three uploads are `how-to-install-wordpress`, `-2` and `-3`; the featured media is the first, and the article's `<img>` tags use `-2` and `-3`;
    - a re-save uploads nothing new;
    - lost answers are found by the sent slug.
- **Checked:** unit 66 files / 464 tests; integration `images` 14/14; `tsc` 0 errors.
- **Not verified:**
  - on a real WordPress, that the `slug` sent with the upload is kept. That check was not run, because running the downloaded WordPress was not allowed here. If WordPress ignored it, the only effect would be a second copy of an image whose upload answer was lost.
  - on the owner's websites.

**Commands run**
```
npx vitest run tests/unit/image-studio-health.test.ts                                  # 10 pass
npx vitest run --config vitest.integration.config.ts tests/integration/images.test.ts  # 14 pass
npx vitest run                                                                          # 66 files, 464 tests pass
npx tsc --noEmit                                                                        # 0 errors
```

## Owner request (2026-11-07): “a custom photo prompt in a custom writer”

A writer of your own can now use its own photo prompts instead of the app's.
- **Setting:** `config.photoPrompts` (`app` by default, or `own`) in `src/lib/writers/types.ts`. The Photos & links section shows it when photos are on.
- **Stages** (`photoPromptStages`):
  - general writers: `IMAGE_PLAN` and `IMAGE_GENERATION` (instead of Tigram's);
  - person writers: `IMAGE_SEARCH` (instead of Celebrity's).
  - `PHOTO_CHECK` stays the app's, because the app reads its fixed answer format.
- **Storage:**
  - the prompts are `PromptTemplate` rows under the writer's key (“<writer> — Image plan / Image generation / Photo search”), versioned and listed in Prompt Manager;
  - they start as a copy of the app's current prompt (`photoDefaults`).
- **Used** by `promptModuleFor` when photos are on and `photoPrompts` is `own`. The prompt has the same kind as the app's (`loadPromptTemplate`), so an image prompt gets no language line.
- **Checks** (`checkPrompt` per stage):
  - **variables:** only the general ones plus that prompt's own; `{{image_title}}` is for the plan, `{{image_brief}}` for generation, `{{person_name}}` for the search;
  - **errors:** generation without `{{image_brief}}`; a search without `{{person_name}}`/`{{keyword}}`;
  - **warnings:** a plan without the `IMAGE 1 PROMPT:` lines; a search that does not ask for photos;
  - **checklist:** a “Photo prompts” item;
  - an active writer cannot switch to its own photo prompts without them.
- **Duplicate, Export and Import** carry the photo prompts. Older files without them still import.
- **Tests:**
  - unit `custom-writers` (+2): defaults, checks, prompt choice, kind, Prompt Manager rows, back to the app's, copy, export, the person writer's search, the active guard, photos off;
  - unit `writer-transfer` (+1): the prompts in a file are checked, imported and updated as versions;
  - integration `images` (+1): a writer of your own with its own image plan and image prompt.
    - Its plan prompt is sent once and its image prompt three times, with the plan's descriptions and no language line.
    - The app's photo prompts are never sent (the scripted answer fails the test if they are).
    - The pictures are uploaded with the plan's alt texts and the keyword file names.
- **Checked:** unit 66 files / 467 tests; integration `images` 15/15; `tsc` 0 errors.
- **Not verified:**
  - the writer page in a browser: no production build was possible, the container disk being full of earlier test data in /tmp;
  - real ChatGPT image runs.

**Commands run**
```
npx vitest run tests/unit/custom-writers.test.ts tests/unit/writer-transfer.test.ts           # 10 + 10 pass
npx vitest run --config vitest.integration.config.ts tests/integration/images.test.ts      # 15 pass
npx vitest run                                                                              # 66 files, 467 tests pass
npx tsc --noEmit                                                                            # 0 errors
```

## Desktop app (2026-11-08): all features of the main branch, and several ChatGPT prompts at once

Owner request: “put all the features in the app too”, and “only one ChatGPT runs in the app; only one tab is active at a time”. The desktop app stays on its own branch (`claude/desktop-app`), as the owner asked.
- **Merge:** `claude/confident-brown-pwlrz6` (up to d564901) merged into `claude/desktop-app`. It brings the features since the upload-order fix: custom writers, writer import/export, own photo prompts, keyword image names, photo places, the missed-schedule fix, 48-hour indexing, update notifications and the rest.
  - One conflict, in `src/worker/runtime.ts`: the worker now stops over IPC for both the desktop app (`shutdown`) and `npm run start:all` (`bas:shutdown`).
- **Cause of the one-at-a-time:** the app's ChatGPT agent (`desktop/chatgpt-agent.cjs`) knew a single tab (`app-1`). Automation Chrome's extension runs 1–5 tabs (Settings → ChatGPT tabs; the dashboard already sends `maxTabs`/`wantedTabs` per hello and owns jobs per tab).
- **Fix:**
  - **`chatgpt-agent.cjs`:** a pool of tabs, the same way as `extension/background.js`.
    - **New tabs:** it opens one new tab per round while prompts wait, up to `min(5, maxTabs, max(wantedTabs, busy))`. It does this only after the pages said ChatGPT is signed in without a check.
    - **Claims:** each idle ready tab claims its own prompt; hello lists every tab.
    - **Job channels:** they are kept per tab, since two pages can use the same channel id.
    - **Idle tabs:** an extra idle tab closes after 10 minutes, or at once when Settings → ChatGPT tabs is lowered; `app-1` is never closed.
    - **Quit:** every running prompt goes back to the queue with its own tab id, also after the window closed the tabs.
    - The single-tab interface (`deps.tab`) still works.
  - **`chatgpt-tab.cjs`:** `createChatGPTTabs`, a pool of `WebContentsView`s in the one ChatGPT partition (one sign-in).
    - Each page's messages are routed by sender to its tab, and a request is answered only by the page it went to.
    - The window is told when a tab opens or closes.
  - **`main.cjs`:** the ChatGPT tab shows all ChatGPT pages side by side (1–3 columns, 4–5 in two rows), because ChatGPT draws pictures only in a page that is shown. A closed tab's view is removed. The status line counts prompts and tabs.
  - **The Electron test harness** lays out the tabs the same way and reports every page (`PAGES`).
- **Tests:**
  - unit `desktop-agent`: 5 earlier tests plus 3 new ones.
    - Three waiting prompts → `app-2`/`app-3` open one per round and each runs its own prompt; the job channels are kept apart by tab.
    - No new tab while ChatGPT is signed out or shows a check; never more tabs than allowed.
    - An idle extra tab closes after 10 minutes; one closes at once when the setting is lowered.
  - integration `desktop-chatgpt` (Electron, Windows CI): new test “two prompts at once run in two ChatGPT tabs side by side, each sent once”.
  - The sign-in test now expects `FRONT app-1`.
- **Checked here:** `tsc` 0 errors; unit `desktop-agent` 8/8; `app-update` and `ensure-prisma-client` pass.
- **Windows run [42484321938](https://github.com/markroger12/Automation-2/actions/runs/42484321938):** the new Electron test failed at its page check.
  - Both prompts were answered and a second tab opened (“TABS 2”). The check “each page sent one prompt” could never pass: the fake ChatGPT page keeps its send counter and last prompt in `localStorage`, which every ChatGPT tab of the one sign-in shares, as tabs of one browser do.
  - The test now checks it through the dashboard's records: the two prompts were claimed by `app-1` and `app-2`, the second started before the first finished, the two conversations differ, and there were two sends in all. On a timeout it prints the pages and the app's log.
- **Not run here:**
  - the whole unit suite: the container's disk is full of earlier test data;
  - the Electron test: Electron cannot be installed without disk space. The Windows workflow runs it, builds the installer and starts the app once.
- **Not verified:** the owner's real ChatGPT account with several tabs.

**Commands run**
```
npx vitest run tests/unit/desktop-agent.test.ts                                  # 8 pass
npx vitest run tests/unit/app-update.test.ts tests/unit/ensure-prisma-client.test.ts   # 8 pass
npx tsc --noEmit                                                                 # 0 errors
```

## Desktop app (2026-11-08): a Search Console tab, for the owner's Google sign-in test

Owner request: “add Search Console to the app too; I will check it by signing in”.
- **The tab:**
  - New **Search Console** tab in the app's tab bar, and in the App and tray menus.
  - **`desktop/google-tab.cjs`:** a sandboxed, context-isolated `WebContentsView` with storage of its own (`persist:google`). It has no preload and runs no scripts; the app reads nothing from it, and the owner types the Google sign-in.
  - It is made and loaded only the first time the tab is opened (`https://search.google.com/search-console`). Permissions: only copying text.
  - It keeps the app's normal user agent and is never disguised as Chrome. Google may refuse the sign-in (“This browser or app may not be secure”); then Search Console stays in Automation Chrome, as before.
- **Allowed pages:** `desktop/google-hosts.cjs` lets the tab show Search Console and the pages Google signs in through (`*.google.com`, country domains such as `google.com.pk`, `accounts.youtube.com`, `gstatic`). Every other address, look-alike or `http:` page opens in the default browser, including pages a Google page opens in a new window.
- **Indexing requests:** they are still made by Automation Chrome. If the owner's sign-in works in the app, they can move into the app next.
- **Installer:** `electron-builder.yml` now lists the two new files (its file list is explicit; without them the installed app would not start).
- **Tests:**
  - unit `desktop-google` (2): allowed pages and refused ones (other sites, look-alikes, `http:`, `javascript:`). The Windows workflow runs it too.
  - `desktop-agent` 8/8; `tsc` 0 errors.
  - The Windows workflow's install-and-start check covers the app starting with the new files.
- **Not verified:** Google's answer to a sign-in in this app, on the owner's PC.

**Commands run**
```
npx vitest run tests/unit/desktop-google.test.ts tests/unit/desktop-agent.test.ts   # 10 pass
npx tsc --noEmit                                                                     # 0 errors
```

## Desktop app (2026-11-12): the app on the main line, Search Console requests in the app, a stuck-tab watchdog, app updates, the tool's theme

Owner request: “finish the app and put it on the main branch, and move the npm version to another branch. Add the update feature to the app too. Use the app's own Search Console … ChatGPT sometimes gets stuck in the app, fix that too. Make the app fully advanced and user friendly, and give it the tool's theme.”
- **Branches:**
  - `claude/npm-version`: the npm-only version as it was before the app joined the main line (d564901).
  - `claude/confident-brown-pwlrz6` (PR #2 → `main`) now carries the app too (the desktop line was fast-forwarded into it, so PR #3 is merged with it).
  - The Windows workflow now also runs on pushes to `main` and `claude/confident-brown-pwlrz6`.
- **Search Console requests in the app:**
  - The app's agent says it can make them (capability `gsc-request-indexing`, only when it has its own Search Console tab). The dashboard then gives the requests to the app (`gscWaiting`), the extension's `gsc-claim` answers `in-app`, and the worker opens no Automation Chrome for them (`chrome-autostart`).
  - `desktop/google-tab.cjs` now runs the extension's Search Console script (`gsc.js`, with `content-shim.js` and `outline.js`) in a separate world on Search Console pages only, through `google-preload.cjs` (IPC `bas-gsc:*`). The agent claims a request, loads the property's inspection page, hands the job to the page's script, saves the proof first (`/api/extension/gsc-proof`, with the app's key) and reports through its outbox, as the extension does.
  - A Google sign-in page or Search Console's signed-out page ends the request with `NOT_SIGNED_IN`; the owner's texts now name “the app's Search Console tab” when the app made the request. Google's checks are never handled.
- **Stuck ChatGPT tab:**
  - A busy tab with no word from its page for 3 minutes (progress, checkpoint, page load, URL change), and no sign-in or check waiting for the owner, is reloaded once (the script finds the prompt there, never sends it twice).
  - Still nothing 3 minutes later: the tab is freed and reloaded. A prompt that was not sent yet is failed as `ERROR` (released and retried by the dashboard); one whose checkpoint shows a send step is failed as `uncertain` (held for the owner, never resent blindly).
  - A page that stops responding is reloaded after 1 minute.
- **App updates (`desktop/updates.cjs`, electron-updater 6.8.12):**
  - The installed app checks the repository's GitHub Releases 30 s after start and every 6 h (and *Check for updates* in the menus), downloads in the background, then shows **Restart to update**; that stops the work as Quit does, then installs silently and starts the new version. Off in the smoke test and when started from the repository.
  - Each workflow run sets the version to 3.3.*run number*; `electron-builder.yml` has the GitHub `publish` settings.
  - **Releases (owner's go-ahead: “yes, publish the release”):** a new `publish` job in the Windows workflow, after the build job passed, for `main` only. It is the only job with `contents: write`, runs on Ubuntu, checks out nothing and runs no code of the repository or its packages: it downloads the build's update artifact and runs `gh release create v3.3.N` with the installer, its blockmap and `latest.yml`. The build job checks on every branch that the three files exist and that `latest.yml` names the version and the installer.
- **The tool's theme in the app's tab bar (`desktop/shell.html`):**
  - The dashboard's greys, dark main button and Segoe UI font; light and dark follow the dashboard's own switch (read from its page every 3 s) or Windows.
  - Icons on the tabs; status chips for ChatGPT and Search Console (green, amber, red, or pulsing while working; hover for the whole text); the version; the update button.
  - The start card shows the three start steps and stops its bar on a failure.
- **Tests:**
  - The first Windows run of this head failed at `tsc`: the test's `Agent` type lacked `capabilities()` (fixed in 424cdcd).
  - unit `desktop-agent` 14/14: new watchdog tests (sent prompt held as uncertain, unsent prompt back to the queue, never while the owner is needed), and the Search Console tab (proof before the result, sign-in page, no capability without the tab).
  - unit `desktop-updates` 2/2 (states, install only when downloaded), `desktop-google` 2/2.
  - unit `agent`: the app with the capability gets the request, the extension gets `in-app`. Unit `chrome-autostart`: no Chrome when the app does both. Unit `indexing-signin` and `search-console-live` pass.
  - `tsc` 0 errors. The tab bar was checked in a browser in light and dark, with the chips and the update button at 1280 px.
- **Not verified:** Google's indexing pages in the app on the owner's PC; an update from one release to the next (the first release is made when this reaches `main`); whether Smart App Control lets the unsigned update installer run.

**Commands run**
```
npx vitest run tests/unit/desktop-agent.test.ts tests/unit/desktop-updates.test.ts tests/unit/desktop-google.test.ts   # 18 pass
npx vitest run tests/unit/agent.test.ts tests/unit/chrome-autostart.test.ts tests/unit/indexing-signin.test.ts tests/unit/search-console-live.test.ts   # pass
npx tsc --noEmit                                                                                                        # 0 errors
```

## Desktop app (2026-11-12): a professional finish, and a test prompt for the owner's PC

Owner request: “make it professional, smooth, advanced and user friendly, from the installer to every corner of the app … it should feel like we are using a professional app … add more features too and check for every bug … if you cannot check it, give me a prompt”.
- **First release:** `main` (f27c0b6) built and published **v3.3.19** with the installer, its blockmap and `latest.yml` (run 43134633799, `publish` job green).
- **The window (`desktop/ux.cjs`, `desktop/main.cjs`):**
  - Right-click menu in every page but the tab bar: undo/redo/cut/copy/paste/select all in text boxes, Copy for a selection, Copy link address, and Open link in browser for website links (never other schemes).
  - Ctrl+1/2/3 switch tabs (the tab bar's tooltips already promised them; the old menu used Ctrl+Shift+H/G). Ctrl+, opens Settings.
  - Reload (Ctrl+R, F5) and zoom (Ctrl+=, Ctrl+-, Ctrl+0) act on the page shown. The old View menu's roles acted on the tab bar.
  - The window's size, place and maximized state are saved (debounced) and restored only if they still fit on a connected screen. It is shown once painted, on the tool's own background colour.
  - Menus File / Edit / View / Help, with About (version, Electron, Node.js, Windows, the data folder, Copy details), Keyboard shortcuts, User guide, and Troubleshooting (open the log, copy details with the last log lines, developer tools of the page shown).
  - What's new: the first start of a newer version notifies once, with a link to that version's release.
  - The dashboard tab: a failed load shows `desktop/offline.html` (“Reconnecting to the dashboard…”, in the tool's look) and retries every 5 s; a crashed page is loaded again at the same address. The Search Console tab reloads after a crash too.
  - A friendlier first-start dialog; the installer's copyright and the uninstall entry's name (“Blog Automation Studio 3.3.N”).
  - The smoke test also checks that the reconnect page is in the installed app.
- **The dashboard:**
  - The top bar search shows **Quick actions** as soon as it opens (New article, Add a website, New bulk campaign, Plan keywords, Writers, Queue, Settings, Help), found by name or keyword too (`QUICK_ACTIONS`, `searchActions`).
  - Inside the app (`BAS_DESKTOP=1`, `src/lib/runtime.ts`): the worker, ChatGPT and database messages name the app and its tabs instead of `npm run …` and Automation Chrome (health banner, Single Article, Productivity, task API, Recovery); Help / Setup has the app's own cards (start, the tabs and shortcuts, ChatGPT and Search Console, updates, backups, troubleshooting).
  - Everywhere: a network error says the dashboard may be restarting; the sidebar no longer shows a stale “Studio 3.0”; the settings warning uses an icon instead of an emoji.
- **Checked here:**
  - unit suite: 69 files / 486 tests before the changes, **70 files / 498 tests after** (new: `desktop-ux` 10, quick actions 2).
  - `tsc` 0 errors; `next build` compiled.
  - Every sidebar page (27) loaded in desktop mode at 1024 × 700 in Chromium: all 200, no console errors, no sideways scrolling; `npm run` appears only where it belongs (the npm copy).
  - Screenshots of the search with quick actions (light and dark), Help / Setup and Single Article in desktop mode.
- **Not run here:** Electron itself (no room for it in this container); the Windows workflow runs the Electron tests, builds, installs and starts the app.
- **For the owner's PC:** `docs/windows-qa-prompt.md`, a full test prompt for an AI agent with access to the PC: install with the checksum, first start, the window, every page, ChatGPT and Search Console with the owner, updates and robustness, and a report in a fixed format. Its safety rules: no passwords, no CAPTCHA, drafts only, no Windows security changes, nothing deleted outside its own test folder.

**Commands run**
```
npx vitest run                                                     # 69 files / 486 tests before, 70 files / 498 tests after
npx vitest run tests/unit/desktop-ux.test.ts tests/unit/nav-search.test.ts   # pass
npx tsc --noEmit                                                   # 0 errors
npm run build                                                      # compiled
node crawl.cjs   # 27 pages in desktop mode: 200, no console errors
```

## Desktop app (2026-11-12): less lag and less memory, from the installer on

Owner request: “remove all of the app's lag, from the installer to every corner of the app, and free up RAM too”.
- **What was measured first:**
  - Windows run 43134633799: installing took about **110 s** for 787 MB (the start itself took about 6 s).
  - The bundle had **18,037 files / 464 MB**, of which about 7,500 files / 117 MB were only for developers.
- **Installer (`desktop/prepare.mjs`, `desktop/bundle-rules.mjs`):**
  - Packages are copied without source maps, TypeScript sources and declarations (Node.js never runs .ts inside node_modules), read-me and change-log files (licences stay), and top-level `test`, `docs` and `example` folders.
  - The TypeScript sources (`src`, `scripts`) and tsx with its esbuild are no longer carried.
  - Bundle now **9,688 files / 353 MB** (counted here on Linux).
- **Start:**
  - The worker and the start-up steps are compiled once into `dist/worker.mjs` and `dist/preflight.mjs` (esbuild, packages left outside); `main.cjs` and `check-bundle.mjs` start these.
  - A script that starts itself when run directly (migrate, seed, install-tools) would also start inside another bundle, because its `import.meta.url` becomes the bundle's. `entryGuardPlugin` keeps that test only for the entry; a test proves a bundled helper no longer starts itself and fails without the plugin.
  - Measured here: the worker ready in ~0.65 s instead of ~1.0 s (1.5 s with a cold tsx cache), using ~150 MB instead of 185–234 MB (tsx also ran esbuild beside it).
- **Memory:**
  - The dashboard server and the worker start with `--max-semi-space-size=2` and no total limit. The dashboard server measured 252 → 223 MB at rest and 319 → 259 MB after rendering all 27 pages, all pages clean.
  - Memory saver every minute (`main.cjs`):
    - Search Console's page goes to about:blank 10 minutes after it was last shown or used (sign-in kept; loads again on opening or for a request).
    - The dashboard page is put away after 10 minutes in the tray and restored at the same page when the window is shown.
    - A ChatGPT tab that is not shown, idle for 5 minutes (`agent.isIdle`) and over 700 MB loads chatgpt.com afresh, at most every 30 minutes.
  - Extra ChatGPT tabs close after 5 minutes idle instead of 10.
  - The tab bar's theme check skips while the window is hidden.
- **Checked here:**
  - the real trimmed bundle (`node desktop/prepare.mjs`), run in place: start-up steps on a new data folder (all migrations), the dashboard (HTTP 200) and the worker (running); then every page (27) in Chromium, all 200 with no console errors;
  - unit `desktop-bundle` (5), `desktop-agent` (16, incl. the idle check and the 5-minute close), all desktop tests 34/34; `tsc` 0 errors.
- **Windows run [43161313119](https://github.com/markroger12/Automation-2/actions/runs/43161313119) (48e6ca4, green):**
  - installer 221 → **191 MB**;
  - install time about 110 → **72 s**;
  - installed 787 → **652 MB in 9,706 files**.
  - The bundle check and the smoke test passed on the compiled worker and start-up steps: “updater loaded; Search Console tab ready for indexing requests; reconnect page present; version 3.3.21”.
- **Not measured:** the memory saver inside Electron (it uses Electron's process metrics), and the owner's PC.

**Commands run**
```
node desktop/prepare.mjs                       # 101 packages, 9,688 files, 353 MB
node dist/preflight.mjs; next start; node dist/worker.mjs   # in desktop/bundle/app: migrations ok, 200, worker running
node crawl.cjs                                 # 27 pages: 200, no console errors
npx vitest run tests/unit/desktop-*.test.ts    # 34 pass
npx tsc --noEmit                               # 0 errors
```

## Desktop app (2026-11-12): an installer that asks where to install, ChatGPT tabs as in Chrome, fewer files again

Owner reports:
- “why does the install take so long, and it did not even ask where to install … everything should be user friendly and advanced”;
- “it has been stuck here for about 5 minutes” (the one-click installer at about 60 %);
- “make 2 ChatGPT tabs here, and when Settings has 1 active tab the second one goes away, not both in one tab like in Chrome”.

- **Installer (`desktop/electron-builder.yml`, `desktop/build/`):**
  - An assisted installer instead of one click: welcome, the install folder, progress and a last page that starts the app, with the tool's own sidebar and header images (drawn to 164 × 314 and 150 × 57 BMP).
  - A first install suggests `…\AppData\Local\Programs\Blog Automation Studio`. `installer.nsh` writes it as the install location only when none is recorded, so an app already installed is updated in its folder.
  - Per user, no administrator. The app's own updates and the workflow still install silently (`/S`).
- **Fewer files:**
  - The desktop build sets `BAS_STANDALONE=1`, so `next.config.ts` adds `output: 'standalone'`. `prepare.mjs` then takes Next.js's standalone `server.js`, its `.next` and the traced `node_modules` (Next.js: 1,158 of its files instead of 3,485).
  - The worker's packages are copied whole over them, as before. `.next/static` is added; the project's `.env`, which the standalone build copies, is never taken (`check-bundle.mjs` fails if a `.env` is in the bundle).
  - `main.cjs` and `check-bundle.mjs` start `server.js` with `PORT` and `HOSTNAME=127.0.0.1`, set by the app, never taken from the computer.
  - Bundle: **6,482 files / 294 MB** (was 9,683 / 353 MB; 18,037 / 464 MB before the earlier trim).
- **The 5-minute stop:** not reproduced here. Likely causes are Windows' scan of each new unsigned file, or an older copy still running from the tray and holding its files. Fewer files helps with the first; the owner was told to quit the tray app before installing.
- **ChatGPT tabs (`desktop/main.cjs`, `desktop/shell.html`):**
  - Each open ChatGPT page has its own tab button: “ChatGPT 1”, “ChatGPT 2” …, or just “ChatGPT” when one is open, with a pulsing dot while it works (`busyIds` in the agent's status).
  - One is shown at a time at full size; the others stay attached underneath, at full size, so they keep working, as ChatGPT kept working behind the dashboard before. There is no side-by-side grid any more.
  - The number of buttons follows the open tabs, which Settings → ChatGPT tabs caps; with 1 there is one. `front(id)` and `chatgpt:<id>` select a given tab.
  - The memory saver skips only the ChatGPT tab shown.
  - The Electron test harness now stacks the tabs the same way, so the Windows test “two prompts at once in two tabs” checks this layout.
- **Checked here:**
  - `BAS_STANDALONE=1 npm run build`, then `node desktop/prepare.mjs`, then the bundle run in place: start-up steps on a new data folder; `server.js` on 127.0.0.1 answered 200; the worker running; all 27 pages in Chromium with no console errors; API routes 200.
  - The standalone server used 234 MB after all pages (`next start`: 259 MB with the same option, 319 MB without).
  - The tab bar with one and two ChatGPT tabs, rendered in Chromium.
  - Desktop unit tests 34/34 (the agent's `busyIds`); `tsc` 0 errors.
- **Not verified here:** the assisted installer's pages and its install time on Windows; the workflow builds, installs silently and starts it.

**Commands run**
```
BAS_STANDALONE=1 npm run build                  # compiled; .next/standalone written
node desktop/prepare.mjs                        # 6,482 files, 294 MB, no .env
node dist/preflight.mjs; node server.js; node dist/worker.mjs   # in desktop/bundle/app: ok, 200 on 127.0.0.1, worker running
node crawl.cjs                                  # 27 pages: 200, no console errors
npx vitest run tests/unit/desktop-*.test.ts     # 34 pass
npx tsc --noEmit                                # 0 errors
```

## Desktop app (2026-11-12): “The data could not be prepared” in C:\Program Files, and the App updates card in the app

Owner reports:
- In the app, Settings → App updates showed “Installed: unknown (git did not answer)” and “Could not check: This folder is not a git copy …”.
- After installing into `C:\Program Files\Blog Automation Studio`, the app stopped at “The data could not be prepared”: `EPERM: operation not permitted, mkdir 'C:\Program Files\Blog Automation Studio\resources\app\node_modules\.cache\prisma'`, then `prisma migrate deploy failed`.

- **Cause of the stop:**
  - On Windows, the Prisma CLI's engine cache uses find-cache-dir. That finds `node_modules\.cache\prisma` next to the program and creates it.
  - Windows' `access(W_OK)` does not read folder permissions, so the folder looks writable, and `mkdir` then fails in Program Files.
  - The start-up steps ran the CLI at every start, even with no migration pending.
- **Fix (`scripts/migrate.ts`, `desktop/main.cjs`, `desktop/check-bundle.mjs`):**
  - With every shipped migration applied, the Prisma CLI is not started at all: 0.36 s here instead of a CLI start.
  - When it runs, its caches go to the data folder: `CACHE_DIR=<data>\cache`, which find-cache-dir honours, and `JITI_FS_CACHE`. The app sets both for all its processes.
  - The Windows workflow now denies the runner's user write access to the installed app folder (`icacls … /deny …:(OI)(CI)W`) before the smoke test, as Program Files does. A write into the installation then fails the build.
- **The App updates card in the app** (`src/components/desktop-updates.tsx`, `desktop/dashboard-preload.cjs`):
  - The card shows the installed version (`BAS_APP_VERSION`) and the updater's state: newest with the time of the check, looking, downloading with its percentage and a bar, ready with **Restart to update**, an error, or “this copy does not update itself”.
  - It has **Check for updates** and a What's new link.
  - The dashboard tab's preload exposes only `basApp.updates` (state, check, install, onState). `main.cjs` answers only the dashboard tab's own main frame on the local origin.
  - Settings no longer runs git in the app, and the git copy's “App update available” banner is not shown there.
- **Checked here:**
  - unit suite 71 files / 504 tests; `tsc` 0 errors;
  - the card rendered in Chromium in four states (no bridge, newest, downloading 42 %, ready);
  - migrations on a new data folder (CLI with the data cache), then again (skipped, 0.36 s).
- **Not verified here:** Program Files itself; the workflow's read-only installation stands in for it.

**Commands run**
```
npx vitest run                      # 71 files, 504 tests
npx tsc --noEmit                    # 0 errors
BAS_DATA_DIR=… npx tsx scripts/migrate.ts   # twice: applied, then skipped in 0.36 s
```


## Desktop app (2026-11-12): setup checklist, tray and taskbar status, live article timeline, pause and quiet hours, help assistant

Owner request: “do 1, 3, 4, 5 … use Gemini Flash, add 6 too” (from the list of ideas for a more advanced, user-friendly app).

- **1 · Setup checklist** (`src/lib/setup.ts`, `src/components/setup-checklist.tsx`, `/setup`, `/api/setup`):
  - Every step is read from the app's real state:
    - required: ChatGPT connected, a website added (and whether WordPress asks to sign in again), the first article finished;
    - optional: settings saved once, Search Console (an indexing request made, or waiting for the Google sign-in), the help assistant's key.
  - The Overview shows the next needed step with its button until those are done; **×** hides it (setting `setup.dismissed`).
  - The full list is under Logs / Diagnostics → Setup checklist and in Ctrl+K. It reads the state again every 8 s while it is shown.
  - In the desktop app, **Open the ChatGPT tab** / **Open the Search Console tab** switch the app's tab. The dashboard preload gained `basApp.tabs.show`, and `main.cjs` accepts only those two tabs, only from the dashboard's own page.
- **3 · Tray and taskbar** (`desktop/status.cjs`, `desktop/tray/*.png`, `main.cjs`):
  - From `/api/work` every 15 s:
    - the tray icon and tooltip show idle, busy, needs-you or paused;
    - the taskbar shows the running articles' progress bar (yellow while paused) and an overlay badge, and flashes once when something starts needing the owner while the window is in the background.
  - The tray and File menus have the status line and Pause / Resume, and the tab bar gets a work chip.
- **4 · Live article timeline** (`app/(dashboard)/articles/[id]/timeline.tsx`, `src/lib/tasks/timeline*.ts`):
  - The card shows every step with its state and time, the running step's time so far against its usual time, a progress bar, and the time left.
  - Estimates are the median of this PC's own finished runs of each step (at least 3 runs, else no estimate).
- **5 · Pause and quiet hours** (`src/lib/work-pause.ts`, `/api/work`, `src/components/work-pause.tsx`, `src/lib/agent/handler.ts`):
  - While paused (the switch, or Settings → Workflow → Quiet hours, which wrap past midnight), `claim` and `gsc-claim` hand out no new job, and `hello` reports `claimsPaused`, `pauseReason` and `pausedUntil`. Running prompts finish.
  - Found and fixed while checking in Chromium: `/api/work` spread the paused-article count over the `paused` switch, which read `0`, so the button and the tray never showed “paused”. The two values are now `paused` and `pausedArticles` (`workView`, with a test).
- **6 · Help assistant with Google Gemini** (`src/lib/assistant/*`, `/api/assistant`, `/api/assistant/settings`, `/api/assistant/test`, `src/components/assistant*.tsx`):
  - **The owner's API key:**
    - stored AES-256-GCM in `data/credentials/assistant.json` (mode 600) with its own random key file;
    - write-only to the dashboard, which sees only the last 4 characters;
    - sent only in the `x-goog-api-key` header, never in the address. Logs also redact `AIza…` keys and `x-goog-api-key`. Backups copy only the database and media.
  - **Models:** default `gemini-flash-latest`, with `gemini-flash-lite-latest` or any typed name. Plain messages for a refused key, a used-up free quota, an unknown model, no answer, or an unreachable service.
  - **What a question sends:** the question, the last 10 turns, and `appContext()`, a short status (worker, ChatGPT, pause, counts, website names and session states, a few settings, stopped or waiting articles with the app's own messages, the last day's warnings). No passwords, keys, cookies, prompts or article texts. The panel shows that text under “What the assistant sees”.
  - **Where to ask:** the top bar's **Ask** (Sparkles), Ctrl+K “Ask the help assistant”, or Help / Setup. Suggested questions are in plain English.
  - **What it does:** it explains and points to pages; it cannot change anything. The ChatGPT tab stays for articles only.
- **Checked here:**
  - unit suite 76 files / 523 tests, with the new tests: setup checklist, help assistant with mocked fetch (header, errors, encryption, redaction), work pause, desktop status, article timeline;
  - `tsc` 0 errors; `next build` (standalone) green.
  - In Chromium against a fresh data folder in desktop mode: Overview banner, checklist (light, dark, 390 px), the assistant panel (not set up, ready, dark), the Settings card (save, saved state), Ctrl+K “gemini” opening the panel, the live timeline with estimates from 3 seeded finished articles, Pause → “Paused · Resume” → Resume.
  - A question with a made-up key reached Google and came back as “Google refused the API key …”. The key appeared in no log.
- **Not verified here:** a real Gemini answer (no key here); the tray, taskbar and tab switching on Windows (the Windows workflow builds and smoke-tests the app; the look is checked on the owner's PC).

**Commands run**
```
npx vitest run                                  # 76 files, 523 tests
npx tsc --noEmit                                # 0 errors
BAS_STANDALONE=1 npx next build                 # green
BAS_DATA_DIR=<scratch> npx tsx scripts/setup.ts # fresh data folder for the Chromium checks
```

### Follow-up: a README for the app

Owner request: “also write a new README for the app”.

- **`README.md`** is now about the desktop app:
  - the download link, a short quick start, and a feature table;
  - installing, the first start and the Setup checklist;
  - everyday use: tabs, Ctrl+K, tray and taskbar, articles, pause and quiet hours, help;
  - updates, the data folder, privacy and security, an app troubleshooting table, and links.
- **Nothing was dropped.** The detailed sections moved word for word:
  - every page and setting, and the desktop app in detail, went to `docs/user-guide.md`. Its data-folder table gains `credentials\` and `cache\`.
  - npm requirements, install, run, the npm first run, git updating, npm troubleshooting, scripts, the disposable-WordPress test, building the installer, command-line backup and restore, and the technical security notes went to `docs/development.md`.
- Every menu and button the README names was checked against the app's code (File → Run ChatGPT prompts in this app, Help → Troubleshooting → Copy details for a report, Logs / Diagnostics → Download diagnostic bundle, Setup checklist).

## Desktop app (2026-11-12): the dashboard no longer falls over; errors reach the log

Owner report (3.3.31): after saving the Gemini key and asking “how do i add website”, the dashboard tab showed only “Application error: a client-side exception has occurred while loading localhost”.

- **Not reproduced here.** These showed the same flow with list answers, follow-up questions and reopening the panel, all without an error:
  - the dev server, from Settings and from the Overview, with Gemini-style Markdown answers to questions in English and in other languages;
  - the answer renderer minified with Next.js's own SWC minifier and rendered.
  The exact cause on Windows is still open: the changes below keep the page alive and record the error with its stack.
- **Error boundaries everywhere it matters:**
  - **Pages:** `app/(dashboard)/error.tsx` shows “This page ran into a problem” with Try again, Reload the page, Copy details and Go to the Overview. The menu and the top bar stay.
  - **The frame:** `app/global-error.tsx` replaces Next.js's bare message with a calm page and Reload.
  - **The new parts** have their own `ErrorBoundary`: the help assistant, an answer (falls back to plain text), the pause button, the setup banner, and the article timeline.
  - If the assistant panel fails, it closes, its saved conversation is forgotten, and an amber **Ask** button opens a fresh panel.
- **Errors go to the app's log:**
  - `reportClientError` sends `/api/client-error` → `log({ level: 'error', category: 'dashboard', … })`, with the place, the page, the message and the first 15 stack lines. Secrets are redacted by `log()`, and at most 5 a minute are sent.
  - The frame also reports errors outside rendering: `window` `error` and `unhandledrejection`.
  - Checked here by forcing an error in an answer and in the panel: the page stayed up, the answer showed as plain text, the panel reopened fresh, and both “Dashboard error in help assistant …” lines with stacks were in the log.
- **Answers:**
  - `src/lib/assistant/format.ts` (`answerBlocks`, `inlineParts`, with tests) turns Gemini Markdown into blocks:
    - numbered lists keep their numbers after indented sub-points and blank lines (before, item 4 started again at 1);
    - code fences, Windows line ends and non-text values are handled;
    - unclosed `**` stays text.
  - A non-text answer or context from the server is never put into the conversation. Stored conversations are checked on load, and history sent back is trimmed to what the server accepts (10 turns, 6,000 characters each).
- **Test runs no longer fill the disk:**
  - `tests/helpers/run-tmp.ts` (globalSetup of the unit, integration and e2e configs) gives each run one temporary folder and removes it at the end.
  - Before, every run left dozens of `bas-test-*` / `bas-isolated-*` folders behind; here they had grown to 26 GB.
- **`docs/windows-qa-prompt.md`** was rewritten for the owner's AI agent: tray and taskbar, the setup checklist and its tab buttons, pause and quiet hours, the help assistant with the steps to capture a crash (Developer tools console, the “Dashboard error” log lines), real ChatGPT, Search Console and Gemini, updates and memory.
- **Checked here:** the unit suite in batches, 77 files / 526 tests, leaving no temporary folders; `tsc` 0 errors.
- **Not verified here:** the owner's crash itself; the QA prompt's section H captures it.

**Commands run**
```
TMPDIR=<scratch> npx vitest run <8 files at a time>   # 77 files, 526 tests
npx tsc --noEmit                                       # 0 errors
```

## Desktop app (2026-11-13): fixes from the owner's Windows QA report (3.3.34)

The owner's AI agent tested 3.3.34 on Windows 11 (42 tests: 34 passed, 6 failed). Its report found the help assistant crash's root cause.

- **Help assistant crashed on every answer (blocker):**
  - **Cause:**
    - `useEffect(() => end.current?.scrollIntoView(...), [...])` returned the call's value. In the app's Chromium 152, `scrollIntoView()` returns a Promise.
    - React kept that Promise as the effect's cleanup. When the answer changed the state, it called it: `TypeError: u is not a function`.
    - Our Chromium here returns `undefined`, so it never happened here.
  - **Fix:**
    - All 14 one-line effects in the dashboard now have block bodies.
    - `tests/unit/react-effects.test.ts` fails on any effect that returns an expression. It flags the old line and passes now.
    - The amber **Ask** after an error now reopens the panel in one click, instead of two.
- **ChatGPT counted as ready while signed out:**
  - **Cause:** signed out, ChatGPT still shows its composer, with "Log in / Sign up for free" in its header. `pageState()` checked for sign-in buttons only when there was no composer.
  - **Fix:**
    - A visible sign-in or sign-up button now means `login`, composer or not.
    - The ChatGPT scripts are bumped to **3.5.5**.
    - The setup checklist counts ChatGPT as done only when the page reports signed in. It says "open but signed out", or "checking", otherwise.
    - The dashboard warns "ChatGPT is signed out", and the Automation Chrome check says so.
  - **Test:** the new integration test (fake ChatGPT page, mode `login-composer`) fails on the old adapter (the prompt was sent) and passes now (held for sign-in, nothing sent).
- **Tray menu stuck at "Starting…":** it was set once, before `/api/work` answered. It is now set again whenever its status line, the pause state or the updater changes (`refreshTrayMenu`).
- **Search Console status wrong both ways:**
  - The Search Console tab now reports whether Google is signed in, from its own storage. Only whether a Google session cookie exists is checked; no value is read.
  - The chip says "sign in to Google in this tab" instead of "ready".
  - The setup step ticks itself as soon as Google is signed in, before any indexing request.
- **Notifications titled "Windows PowerShell":**
  - The app sets its Windows identity (`local.blogautomationstudio.desktop`, the installer's shortcut id) and passes it to the worker.
  - Toasts now show "Blog Automation Studio" and its icon. The npm copy keeps PowerShell's.
- **React #418 and a light page in dark mode:**
  - Reproduced here: a time formatted with the browser's clock or zone differed from the server's. React then rebuilt the page and set `<html>`'s attributes from the server, which dropped `dark`.
  - The times that change between server and browser are now hydration-safe: the queue's "last update", the ChatGPT wait time, list dates, site health times, the backoff time, the key dates.
  - A `ThemeKeeper` in the root layout puts the saved theme back whenever the class list changes.
  - Checked in Chromium: no hydration error on /settings any more, and dark mode survives removing the class.
- **Smaller fixes:**
  - **Wording:**
    - "1 tab / 3 tabs" instead of "tab(s)" through a shared `plural()`, about 60 places;
    - Add website says "Address" in its errors too; the ChatGPT-off chip names the **File** menu;
    - no developer wording on Productivity, Writers, Overview or in the welcome dialog; Diagnostics lists capabilities by name;
    - a log line shows a forced end as `exit -1`, not `4294967295`.
  - **Behaviour:**
    - the keyboard shortcuts dialog is readable and lists Ctrl+W, Ctrl+Comma, F5, Alt and Ctrl+Shift+I;
    - the start card says what the app waits for: worker, then dashboard;
    - Add website no longer opens by itself on every visit;
    - the retired 2.0 writer card shows only when such articles exist;
    - a proper 404 page;
    - the Search Console tab loads again when the window comes back;
    - the help assistant sees local times.
- **Not changed:**
  - **Code signing:** it needs a certificate.
  - **The installer's "per-user installation.(C:…)" spacing:** electron-builder's own NSIS text.
  - **A Settings field for the Serper key**, instead of `.env`: a follow-up.
- **Checked here:** unit suite in batches, 78 files / 530 tests; `tsc` 0 errors; the integration tests for sign-in and human checks against the fake ChatGPT page (3 passed); the 404 page and the theme keeper in Chromium.
- **Not verified here:** Windows itself (tray menu, toasts, the Search Console cookie check, Chromium 152). A QA rerun with `docs/windows-qa-prompt.md` covers them.

**Commands run**
```
TMPDIR=<scratch> npx vitest run <8 files at a time>       # 78 files, 530 tests
npx tsc --noEmit                                           # 0 errors
TMPDIR=/tmp/bq xvfb-run -a npx vitest run --config vitest.integration.config.ts tests/integration/extension.test.ts -t "pauses for login|signed-out ChatGPT|human check"   # 3 passed
```

### Follow-up: the help assistant always answers in English

Owner (2026-11-13, with a screenshot of an English question answered in another language): "the answer should be in English only".

- **Instructions:**
  - The assistant's instructions now say: always answer in clear, simple English, whatever language the question is in.
  - The request repeats it as its last line (`assistantInstructions()`, used by `/api/assistant`, with a test).
- **Panel:**
  - It says it "answers in English (you can ask in any language)".
  - The suggestion that was not in English became "Why was no WordPress draft made for my article?".
- **Text elsewhere:** the setup step, README and user guide say the same.
- **Checked here:** `tsc` 0 errors; help assistant and setup checklist tests, 11 passed.
- **Not checked here:** Gemini's actual reply. It follows the instruction, but no key is available here to see it.

### Follow-up: "← back" returns to the page an article was opened from

Owner (2026-11-13, screenshot): an article opened from Workflow had "← Article Queue", so Back went to the queue instead of Workflow.

- **The trail:** `NavTrail` in the dashboard frame remembers the pages visited in this window, with their filters, in sessionStorage. A page's filter changes keep only its newest address.
- **The link:** `BackLink` goes to the last page before this one, named as in the sidebar (`pageLabelFor`, tested). Without such a page it uses the old target.
- **Where:** the article page (fallback Article Queue), a website's page (fallback Websites) and a campaign's page (fallback All campaigns).
- **Checked in Chromium:**
  - opened directly: "← Article Queue";
  - from `/workflow?page=1`: "← Workflow / Calendar", and the click returns to `/workflow?page=1`;
  - from `/history?q=…`: "← Article History";
  - no page errors.
- **Tests:** `tsc` 0 errors; nav-search tests, 11 passed.

## Desktop app (2026-11-13): a ChatGPT gallery in the app's tab gives all its photos

Owner report (app 3.3.40, two screenshots: a gallery of 3 tiles with "10" on the last; ChatGPT's viewer showing "3 of 10" with ← / → at the edges). Only 3 photos were taken. The number varies by gallery (4, 5 … 10): all of them should be taken.

- **Evidence:**
  - The task log said: "Gallery: 3 picture(s) in the gallery …, 3 opened large, 6 saved …; the gallery says 10; viewer stepped by: each tile."
  - So the viewer opened, but it never moved on to its next picture. The tool then fell back to opening each of the 3 tiles.
  - No page structure copy was made for that article; the newest was from 12 Nov.
- **Cause 1:**
  - ChatGPT loads the viewer's next picture only in a tab that is shown. The app's own code already notes this for drawn pictures, and brings the tab forward for them.
  - In the app, the ChatGPT tab sits behind the dashboard, so the gallery's viewer stood still.
  - In Automation Chrome the ChatGPT tab was usually shown, so the same gallery worked there.
- **Cause 2 (bug):** the app's agent dropped `pageCopy` from the answer it reports, so the app never saved a gallery structure copy. Automation Chrome forwards it.
- **Fixes (ChatGPT scripts 3.5.6):**
  - **Bringing the tab forward:** before opening the viewer, a hidden page asks to come to the front (`come-to-front`, reason `gallery`). It waits up to 5 s until it is shown.
  - **Giving the window back:** when the photos are taken, it sends `front-done`. The app then shows the tab the owner had, and puts the window back in the tray or minimized if it was, unless the owner used the window meanwhile.
  - **Page copy:** the agent forwards `pageCopy` with the answer.
  - **Unchanged:**
    - Automation Chrome leaves the tab shown, as after a drawn picture.
    - A page that is already shown is not affected.
    - All photos up to 10 are taken, per the gallery's own count and the viewer's "N of M".
- **Tests:**
  - **New agent unit test:** checks `front`/`unfront` with reason `gallery`, and that the page copy reaches the dashboard. It fails on the old agent (`['app-1', undefined]`) and passes now.
  - **Gallery integration tests (fake ChatGPT page):** all 11 still pass:
    - "+10", broken pictures, carousel, fade, lightbox;
    - 3 tiles with "5" (arrows, keys, filmstrip);
    - the overlay "1 of 10";
    - the structure copy.
  - Unit suite 78 files / 533 tests; `tsc` 0 errors.
- **Not verified here:**
  - Hidden pages can't be reproduced in the test browser: Playwright reports even background tabs as visible. A test built for it passed on the old code too, so it was not kept.
  - The real check is the owner's next celebrity article in the app. Its log should say "10 opened large … stepped by: Next" (or arrow keys).

## Desktop app (2026-11-13): “Restart to update” shows the update, and no longer ends with a main-process error

Owner report (app 3.3.46, screenshot): after **Restart to update**, a Windows dialog said "A JavaScript error occurred in the main process … Error [ERR_STREAM_WRITE_AFTER_END]: write after end … at logLine … at NsisUpdater.quitAndInstall". It went away by itself and the update still installed. The owner also asked for something on screen after the click: "a popup like an installer or an updating window".

- **Cause of the error:**
  - Once its work had stopped, the app closed its log file and only then called the updater.
  - The updater's first act is to log "Install on explicit quitAndInstall". That line went to the closed file.
  - Node.js reports a write after the end as an error event. The log had no listener for it, so it became an uncaught exception in the main process.
- **Fix (`desktop/log-file.cjs`):**
  - A line that comes after the log is closed is added to the file directly.
  - A log that cannot be written (for example a full disk) never stops the app.
- **What the owner sees now, after Restart to update:**
  1. **An “Updating” window at once (`desktop/updating.html`).** It shows "Version 3.3.N → 3.3.M" and three steps: finishing the running work safely, installing (the installer's window shows the progress), and opening the new version. It follows the app's light or dark theme. The app's own window hides meanwhile, and the tray tooltip says it is updating.
  2. **The installer's own window with its progress.** The update no longer installs silently: `quitAndInstall(false, true)`. On an update the installer (`build/installer.nsh`):
     - keeps the install mode the app has, so the "who is this for" page is not shown;
     - leaves out the folder page (electron-builder already does) and the last page;
     - says "Updating Blog Automation Studio" in its header;
     - opens the new version by itself (`--force-run`).
  3. **The new version opens**, with the existing "Updated to version …" notification.
- **First installs are unchanged.** A first install from the downloaded .exe still shows every page as before.
- **If the installer cannot start** (no downloaded file, the updater refuses), the Updating window says why. The app then opens again as it was. Before, it stayed running without its dashboard or worker.
- **Second start while updating:** clicking the app's icon while the update runs shows the Updating window, not the half-stopped dashboard.
- **Packaging:** `updating.html` and `log-file.cjs` are in the installer's file list. The smoke test of the installed app now also checks that `updating.html` is there.
- **Tests:**
  - **Log file:** the old pattern still throws `ERR_STREAM_WRITE_AFTER_END` (checked in the test). The new log keeps both lines, and an unwritable log never throws.
  - **Updates:** the installer is asked for with its window (`[false, true]`) and to open the app after (`autoRunAppAfterInstall`). An updater that refuses or throws makes `install()` report false, with the reason.
  - **File-list guard (new):** every file that the app's own files require or load from their folder must be in `electron-builder.yml` `files:`. With `updating.html` removed from the list, it fails.
  - **Installer script:** compiled here with electron-builder 26.17.0 and makensis, warnings counted as errors as in the release build. Both the uninstaller and the installer pass compile. A `!warning` put into each of the four new macros confirmed that all four are used.
  - **Windows workflow (new step):** after the silent install, the installer runs as "Restart to update" runs it (`--updated --force-run`, with its window). It must close by itself within 5 minutes (a page that waits for a click fails the step), end with exit code 0, leave a single installation in the same folder, and open the app.
  - The Updating window in light, dark and error states was looked at in Chromium.
  - Unit suite 78 files / 537 tests; `tsc` 0 errors.
- **Note:** the first update to this version is still run by the old app's code: silent, possibly with the old error dialog. The Updating window and the installer's window show from the update after that.

## Internal links (2026-11-15): the previous article at the end and a related article in the middle

Owner request: "add an internal links option: a link to a related article … in the middle of the article or on a word". After the plan, the owner's decision: "2 internal links are enough, one previous and one related, with an on/off button in Settings".

- **Before:**
  - One "Also read:" line at the end. Its post was the previous article or the most related post (a setting chose which).
  - Up to 2 word links, only where a related post's whole keyword or title start stood word for word in the text, so often none.
- **Now, two links:**
  - **Previous article, at the end.** The "Also read:" line works as before. If the previous article is still a draft, its planned address is used. Without a previous article, the most related post.
  - **Related article, in the middle.** The most related published post of the website, else one of the same category. Never the end line's post.
    - It goes on words the article already uses: the related post's keyword, the start of its title, or the person it is about (`subjectOf`: "Sarah Jones Net Worth 2026: How Rich Is She?" → "Sarah Jones"; English and German topic words).
    - The article's own subject is never linked away, for example "Heidi Klum" in an article about Heidi Klum.
    - Only text a link can go on counts: paragraphs, lists and table cells. Headings, existing links and the app's own lines don't. A paragraph is preferred to the Quick Bio table.
    - When no word fits, it is an "Also read:" line after the middle section. It never goes before the first H2, nor in the Quick Bio, the FAQs or the conclusion.
    - If a later edit (the humanizer) took the word away, the assembly falls back to the line and notes it.
  - **The article text is never changed** for a link.
- **Settings:**
  - Two switches: Settings → SEO, links & images → "Internal link: previous article (end)" and "Internal link: related article (middle)".
  - The same two are on a website's page, to differ per site. Both off: the stage is skipped.
  - The old "Max contextual internal links" and "Internal link line target" settings are gone. Articles linked before keep their word links when assembled again.
- **Links tab:**
  - One box per link, showing what it links, where (on the word "…" / as a line between two sections / the "Also read:" line at the end) and why.
  - Buttons: **Automatic** and **Remove** for each. The related link also has **Choose the word**: if the article does not use the typed words, the line in the middle is used and a note says so.
  - The website's posts have **At the end** / **In the middle**. A post that is already the end line cannot be the related link; the reason is shown.
- **Fixes on the way:**
  - The SEO check "exactly one internal-link line at the end" no longer counts the middle line. It is not required when the end link is switched off.
  - Internal word links were counted as external links in the SEO metrics. They no longer are.
  - The old one-time migration that unpins site overrides keeps its original key set (`LATER_KEYS`).
- **Tests:**
  - **Unit tests:**
    - finding the person a title is about, and the words the link goes on (keyword first, whole words, never the article's own subject);
    - the owner's own word;
    - placeable text, and paragraphs preferred to the table;
    - where the middle line goes (4 sections, the celebrity writer with Quick Bio and image, one section), and that assembling again keeps one of each line;
    - the SEO check.
  - **Integration tests (fake WordPress, the real pipeline):**
    - previous article at the end with the related post as a middle line;
    - a related post linked on the words "family life" in the text;
    - each switch off;
    - the owner's choices: refused when it is the end line's post; another post on the word "interviews"; a word the article does not use (line plus a note); removed; the end line removed on its own; Automatic brings the related link back.
  - **The six pipeline integration test files:** 59 passed, 1 skipped, as before.
  - **Unit suite:** 78 files / 544 tests; `tsc` 0 errors.
- **Checked in Chromium** on a seeded data folder:
  - the Links tab boxes, the word and line cases, and the word dialog (the choice is saved and the stage runs again);
  - the two switches in Settings: off, saved and still off after a reload, then on again.
- **Not verified here:** live WordPress sites and the owner's real posts. The word choice depends on the words the real articles use.

## Workflow (2026-11-15): keywords no longer stuck on "Could not check WordPress after the slot: … not logged in"

Owner report (screenshot): three keywords stayed "scheduled" with "Could not check WordPress after the slot: Easy Vibs: not logged in to WordPress (session missing or expired). Checked again in a few minutes." The owner said the site was signed in. They asked for a permanent solution: "iska permanent solution nikal".

- **Cause:**
  - The draft path signs in again by itself when the WordPress session has ended. The scheduling path and the check after a slot did not: they only failed and tried again a few minutes later.
  - They also never recorded that the session had ended. The website page kept showing "signed in", and the worker's automatic sign-in loop only acts on websites marked signed out, so nothing ever signed in again.
  - The check also needed a sign-in even for a post WordPress had already published, which is the usual case.
- **Fixes:**
  - **Published posts are seen without a sign-in (`public-post.ts`).** The check after a slot first reads the post from the site's public REST API, with a cache-busting query. WordPress shows a post to visitors only once it is published, so a published post is marked published at once, with no browser and no sign-in.
  - **WordPress's own scheduler is started as a visit does.** If the post is not public yet, the app requests `wp-cron.php` with no cookies and looks again. Only if it is still not published does the signed-in check run. That check can publish a missed schedule on the approved path, as before.
  - **One WordPress session for all jobs (`withWordPressSession` in session.ts).** Drafts, scheduling, the check after a slot and content refreshes all use it:
    - a website known to be signed out is signed in again first, with the saved password;
    - a session that ends during a job is recorded as ended (website page, site health), the app signs in again once, and the job runs once more;
    - otherwise the job waits with the reason.
    - The automatic sign-in's limits stay: once per website every 10 minutes, and never again after a refused password or a CAPTCHA or code.
  - **Reasons you can act on.**
    - The keyword now says why it waits: no saved password, the last automatic sign-in's reason, or that it signs in again within 10 minutes.
    - The session check now says what WordPress answered, for example `HTTP 200 “0”`.
    - If WordPress redirects the admin address to another address, the message names the address to set on the website page.
  - **Failed scheduling tries are retried.** Before, a failed try was made again only when its slot came too close and moved. Now it is made again within 10 minutes.
- **The owner's three keywords:** after this update, the next check (within minutes) reads them from the public site. If WordPress published them, they are marked published without any sign-in.
- **Tests:**
  - **The fake WordPress** now hides unpublished posts from visitors (401 `rest_forbidden`), as WordPress does.
  - **New integration tests:**
    - a published post with the sign-in ended is marked published, and no admin, login or nonce request is made;
    - a missed schedule is published by wp-cron.php without a sign-in;
    - with no saved password, the keyword gives the exact reason and the website is marked signed out;
    - with a saved password, the app signs in again by itself and publishes the missed schedule;
    - a failed scheduling try is retried once per 10 minutes.
  - **On the old code:** the first four fail against the old `schedule.ts`, and the retry test fails against the old scheduler.
  - **The 9 WordPress, workflow and links integration test files:** 77 passed, 1 skipped (as before).
  - **Unit suite:** 78 files / 544 tests; `tsc` 0 errors.
- **Not verified here:** the owner's site (Easy Vibs). If its REST API is closed to visitors, the signed-in path is used, with the automatic sign-in and the clearer reason.

## Update to Latest (2026-11-27): old published posts brought up to date, also those the app did not write

Owner request: "shall we add a way to update old articles to the latest? Also update the articles whose data is not in the tool, collecting the data from the website". Their decisions on the plan: phase 1 (read the posts from WordPress) yes; phase 2: give ChatGPT the whole article with a good prompt ("Update this article to latest information so that my website's article ranks again and Google does not penalize the website … and make this prompt better too"); phases 3 (checks, compare) and 4 (write to the same post, undo, reindex) yes; phase 5 (a daily queue) removed.

- **Where:** Editorial Tools → **Update to Latest** (`/update-posts`), and a card on the Editorial Tools page.
- **1 · Read the posts (`importSitePosts`, `WpClient.listPublishedPosts`):**
  - read only: published posts with their stored content (`context=edit`), 50 per request, oldest change first, up to 5,000;
  - filters: not changed for 6, 12 or 24 months (also checked by the app, for WordPress before 5.7), and a category;
  - saved as `SitePost` rows (new table); a post the app wrote is linked to its article by its WordPress id;
  - runs in the shared WordPress session (`withWordPressSession`), so an ended sign-in is handled as for drafts.
- **2 · ChatGPT updates it (`startPostUpdate`, prompt `shared/POST_UPDATE`):**
  - the post is read again first, so ChatGPT gets the current text;
  - **only text goes to ChatGPT** (`src/lib/posts/editable.ts`). Gutenberg paragraphs, headings, lists and tables without styles are editable. Images, embeds, iframes, shortcodes, styled, nested and other blocks become marks (`{K1}`) and come back byte for byte. Links, bold and italic keep their place with the existing `{L1}`/`{b}`/`{i}` marks. Classic posts are split into paragraphs as WordPress shows them;
  - the new default prompt ("Shared — Update a post to the latest information", editable in Prompt Manager) asks ChatGPT, as a senior editor and fact-checker, to:
    - search the web and check every time-sensitive statement (ages from a verified birth date, numbers, dates, FAQ answers, table rows);
    - add new developments where they belong, keeping structure, headings, intent and keyword;
    - never invent anything, and keep the original wording when a fact cannot be verified;
    - put a newer year in the title only when the content really changed;
    - follow Google's helpful-content and spam policies;
    - answer in a fixed format: title, meta description, changes, sources, article;
  - the keyword is the article's focus keyword, or for other posts the title's topic without its year (`keywordFromTitle`).
- **3 · The app checks it (`src/lib/posts/checks.ts`, `processPostUpdate`):**
  - stops the update when it:
    - drops a kept part;
    - is much shorter or longer (0.85–1.6 of the words, for posts of 150+ words);
    - loses more than 30% of the headings;
    - is in another language;
    - stuffs the keyword over the website's density ceiling;
    - has chatbot remarks;
    - puts a future year in the title or meta description;
  - warns about removed links, missing sources, a new title year with almost no changed text, and a meta description outside 110–170 characters;
  - "No changes needed" from ChatGPT ends as **No change**; an answer without the format fails with the reason.
- **4 · You approve; the same post is updated (`applyPostUpdate`):**
  - the page shows what changed (replaced or removed, new or changed, or the whole text side by side), the title and meta description, ChatGPT's changes and sources, the checks and the history;
  - **Approve and update** writes the content, and the title when it changed. A live post needs **Allow approved updates to live posts** and the typed `UPDATE LIVE POST`, as for content refreshes. Status, date, slug and URL are never sent (`updatePost` strips a status);
  - the meta description goes to Rank Math's description when Rank Math is active on the website;
  - if the post was edited in WordPress after it was read, nothing is written (**Conflict**);
  - the write is read back. The app's own article (when linked) gets the new text with a revision;
  - indexing is requested through the app's Search Console tab when the website has a property (outside the daily limit for new articles; cancelled if the update is undone first);
  - **Undo** restores the text, title and meta description from before, unless the post was edited since.
- **Nothing runs on a schedule.** Every update starts from the owner's click and is written only after their approval.
- **Safety:**
  - the publish-guard test now allows exactly one more `status: 'publish'` in the WordPress client: the GET filter of `listPublishedPosts`. It checks that it is a GET;
  - no new dependency;
  - the database change is one additive migration (`20261127120000_site_post_updates`: two new tables, one new nullable column on `ChatGPTResponse`).
- **Tests:**
  - **unit** (`tests/unit/post-updates.test.ts`, 8): block splitting; kept parts byte for byte; a block mark inside a sentence; invented marks dropped; answer parsing (bolded or spaced markers, sources with notes, "No changes needed", no format); checks (a real update passes; date-only freshness is a warning; a future year, lost structure, stuffing, chatbot remarks and another language stop it); keywordFromTitle;
  - **integration** (`tests/integration/post-updates.test.ts`, 6, fake WordPress + scripted ChatGPT): import with age and category filters and the link to the app's article; the whole path read → ChatGPT → checks → approve with the typed phrase → written to the same post → read back → indexing queued → undo; checks stopping an update; No change and a non-format answer; a conflict; a classic post;
  - updated: `nav-search` (the new page), `prompt-seed` (17 default prompts), `wordpress` (the read-only filter);
  - the WordPress, workflow, links, images, content refresh and migration integration files: post-updates 6, workflow-publish 16, wordpress-drafts 11, images 15, image-tools 10 + 1 skipped, wordpress-session 6, links 7, wordpress-auto-login 6, content-refresh 5, migration-upgrade 1.
- **UI:** checked in Chromium on seeded data: the list, a ready update, a stopped update, the whole-text view, Update to latest, Read posts, Reject, and Approve turned off while live updates are off; no page errors.
- **Accessibility:** axe (WCAG 2.1 A/AA) on the list, a ready and a stopped update and the Editorial Tools page, light and dark: 0 violations. `/update-posts` is added to `npm run audit:a11y`.
- **Extension and toolchain tests** (with this container's Chromium 1243, `BROWSER_EXECUTABLE_PATH`): worker-toolchain 1/1; extension 54/56 and extension-update 0/1. The same 3 tests fail the same way on `main` here:
  - the no-window test;
  - the filmstrip gallery test;
  - the folder reload test.

  They are a Chromium-version difference from the pinned 1194, not this change. The indexing tests that go through the changed claim/report code pass.
- **Not verified here:** live ChatGPT answers to the new prompt, and the owner's real websites (real WordPress posts with other plugins' blocks).

**Commands run**
```
npx tsc --noEmit                                   # 0 errors
TMPDIR=/tmp/bq npx vitest run                      # 552 tests passed
TMPDIR=/tmp/bq xvfb-run -a npx vitest run --config vitest.integration.config.ts <10 files>   # 83 passed, 1 skipped (as before)
npx prisma migrate diff --from-migrations prisma/migrations --to-schema-datamodel prisma/schema.prisma --shadow-database-url file:…   # No difference detected
```

### Follow-up: filters and sorting on the Update to Latest list

The owner's screenshot showed 717 posts in one list with only a title search and one checkbox: "add filters here, and sorting too; I told you to make everything user friendly".

- **State buttons with counts:** All posts, Not updated yet, In progress, Ready for your approval, Updated, Nothing outdated, Needs attention, Rejected or undone. A state with no posts is hidden, unless it is the one chosen.
- **Filters:**
  - search over title and address, ignoring case and accents (`dorthe` finds "Dörthe");
  - not changed for 3, 6, 12 months or 2 years;
  - category, by name (from the website's synced categories);
  - published year;
  - length (under 600, 600–1,500, over 1,500 words);
  - written by the app or not.
- **Counts that follow the other filters:** each category and year shows how many posts it has with the other filters on, as do the state buttons.
- **Chips for active filters:** each filter that is on shows as a chip with ×, and **Clear all filters** removes them all. "No post matches" offers the same.
- **Sorting:** a **Sort by** menu with 10 orders, plus clickable column headers (Post, Published, Last changed, Words, Update). A header's arrow shows the direction (`aria-sort`), and a second click turns it round. Posts without a date always go last.
- **The page's address keeps the filters, order and page,** so they are still there after a reload or after "← back" from an update.
- **Pages:** the app's usual Results per page (10–50, remembered) with first/last page.
- **New columns and details:**
  - a **Published** date column;
  - category names under each title;
  - when the last update started, under its chip.
- **Readable ages:** "Last changed" reads "2 years 8 months ago" (the exact date on hover) instead of "1002d ago".
- **More than 50 selected:** posts start in batches of 50. With more selected, the button is off and a note says so, instead of quietly starting only 50. **Clear selection** is next to it.
- **How it works:** a website has at most 5,000 posts read, so the list is filtered and sorted in memory (`src/lib/posts/list-view.ts`, pure). The latest update of each post comes from one query, and the schema is unchanged.
- **Tests:**
  - **unit:** 3 new tests: the default and every order, with missing dates last; each filter and combinations; accent-free search; counts with the other filters on; readable ages;
  - **integration:** `post-updates` now also lists through the database query: order, counts, search, a state with no posts, and a page past the end.
- **UI:** checked in Chromium with 25 seeded posts. The checks:
  - a state button, the category and a column header change the list, and the address follows;
  - the order is right;
  - a reload keeps the filters;
  - Clear all filters works;
  - no page errors;
  - looked right in light, dark and a narrow window.

  axe in light and dark: 0 violations.

**Commands run**
```
npx tsc --noEmit                                   # 0 errors
TMPDIR=/tmp/bq npx vitest run                      # 79 files, 555 tests passed
TMPDIR=/tmp/bq xvfb-run -a npx vitest run --config vitest.integration.config.ts tests/integration/post-updates.test.ts   # 6 passed
```

### Follow-up: links brought up to date by Update to Latest

The owner's request: "in Update, do this: update the external links and the internal links too. Keep the previous article's ones exactly as they are. Add 1 to 2 more internal links on any word of the article".

- **The "Also read" lines stay exactly as they are** (`src/lib/posts/editable.ts`):
  - A paragraph with one link to the same website and at most a short label before it is an internal-link line. Examples: "Also read:", "Das könnte Ihnen gefallen:", the website's own line label, or the app's `data-bas-internal-link`.
  - The line at the end (the previous article), and any kept part after it, is never given to ChatGPT. It is put back after ChatGPT's text, byte for byte, so it stays the post's last line even when ChatGPT adds a section.
  - A line in the middle (the related article) is a kept `{K}` part like an image.
  - Its posts are never linked a second time.
- **Every other link is opened** (`src/wordpress/post-links.ts`, own website through its trusted host, everything else through the guarded fetch: no private addresses, no redirects to another website):
  - moved within its website: the new address is used;
  - dead (HTTP 404/410, a "not found" page, a deep page that now opens the home page, or a website whose name no longer resolves while other websites answered): ChatGPT's newer page when it passes `verifyLink`, the same check as new articles' links. Otherwise the words stay as plain text;
  - a page of the website that only changed its address (the same slug among its published posts) keeps its link with the new address;
  - blocked, slow, or no connection: left exactly as it is. Nothing is removed on a guess.
- **ChatGPT's link proposals** (prompt `Shared — Update a post to the latest information` v2, with a new optional `{{links}}` variable and a `===LINKS===` part):
  - the prompt lists the article's external links with their numbers;
  - ChatGPT may give a newer page for any of them (`L3 | https://…`) and up to 2 new source links on exact words of its updated article;
  - every address is opened and checked; links ChatGPT writes into the text itself are checked the same way, and its internal links are left out;
  - new source links follow Settings → SEO → External links and Max external links, never sit on the main keyword, and are at most 2 per update;
  - the v1 default is upgraded automatically when the owner has not changed it. An owner-changed prompt is kept, and links are still checked.
- **1 or 2 new internal links:**
  - published posts of the same website (the internal-link index, refreshed when old, plus the posts read for Update to Latest) that the article already mentions (a person's name, a title);
  - placed on those words as the article writes them, at most 2 links in a paragraph, each post opened first;
  - never the post itself, a post it already links, or the "Also read" posts;
  - new setting **Settings → SEO → Update to Latest: new internal links per post** (0, 1 or 2; default 2); Internal links off means none.
- **The update page:** a new **Links** card lists:
  - new links, new addresses, removed dead links, and the "Also read" lines kept;
  - links that could not be checked, links checked and fine, and ChatGPT's proposals that failed the check;
  - for each, the words, old → new address, and the reason.
- **Link-only updates:** an update whose text is still current but whose links change is ready with only the link changes. "Links kept" no longer counts links fixed on purpose.
- **Updates already in progress:**
  - each update stores how its post was read (`format: 2`);
  - updates started before this change are put back exactly as before, without the link step;
  - a link check that fails as a whole leaves the links as they were.
- **Lease:** the post-update worker keeps its job lease while many links are opened.
- **Safety:**
  - no new dependency and no database change;
  - nothing is written to WordPress without the owner's approval;
  - the publish-guard test lists `post-links.ts` as a reader, because its `status: 'publish'` is a database filter of the app's own post list.
- **Tests:**
  - **unit** (`tests/unit/post-update-links.test.ts`, 14):
    - line detection (labels, other websites, sentences);
    - the end line kept last when ChatGPT adds a section, and the classic-editor line kept as written;
    - old updates read as before;
    - `===LINKS===` parsing and the prompt's link list;
    - moved, dead, relocated, unchecked and replaced links;
    - DNS failure online vs. offline;
    - new source links (words, keyword, limit, switched off);
    - links ChatGPT wrote itself;
    - new internal links (count, no mention, a dead related post);
    - "Links kept" with fixed links;
  - **integration** (`tests/integration/post-updates.test.ts`, 7, fake WordPress and a local fake web): the whole path for a post with a moved, a dead, a fine and a dead internal link plus an "Also read" line. The prompt lists the links; ChatGPT's newer page and new source are checked; one proposal is refused; Lena Fox's post is linked on her name; written to WordPress with the line still last and exact. The earlier tests now also cover the new internal link and the link-only update;
  - updated: `wordpress` (the reader list).
- **UI:** checked in Chromium on seeded data:
  - the Links card with every group open, in light and dark, with no page errors;
  - the new setting on Settings → SEO, links & images.

  axe (WCAG 2.1 A/AA) on the update page and Settings, light and dark: 0 violations.
- **Not verified here:** live ChatGPT answers to the v2 prompt, and the owner's real websites' links.

**Commands run**
```
npx tsc --noEmit                                   # 0 errors
TMPDIR=/tmp/bq npx vitest run                      # 80 files, 569 tests passed
TMPDIR=/tmp/bq xvfb-run -a npx vitest run --config vitest.integration.config.ts tests/integration/post-updates.test.ts   # 7 passed
TMPDIR=/tmp/bq xvfb-run -a npx vitest run --config vitest.integration.config.ts <links, content-refresh, migration-upgrade, workflow-publish, wordpress-drafts, images>   # 55 passed
```

## Owner report (2026-12-05): ChatGPT's gallery gave 3 of its 4–10 photos in every celebrity article (ChatGPT scripts 3.5.7)

The owner sent screenshots and **23 page structure copies** (2026-11-15 … 12-04, scripts 3.5.6). One example is Buster Timothy Miller: 3 tiles with “4”, and the photo check got 3. Every copy shows the same thing:
- **The log line:** “3 picture(s) in the gallery, 3 opened large …; the gallery says 4 (5, 6, 8, 9, 10); viewer stepped by: each tile”.
- **The stop:** “step 1: no large picture in the viewer”.
- **The viewer was never walked.** The 3 photos came from opening each tile by itself.

**What the copies show (the real ChatGPT page):**
- **The tiles.**
  - Each tile is a button “Open image N” around its picture, with Share and a hidden “Add to Favorites” over it.
  - The count is on the last tile: an icon, “4”, and “4 images” for screen readers.
  - In the 11-30 copies a tile holds a second, see-through picture, so 3 tiles were counted as “6 pictures”.
- **After the first click, three variants:**
  - Nothing at all (the November copies).
  - A copy of the clicked picture over the page at the tile, unmoved 7 s later, and no viewer (the December copies).
  - The viewer (the 11-30 copies): `role="dialog"` over the whole window with “File actions for …”, “Download image”, “Share image”, “Close viewer”, “Next image” at the right edge, and “1 of 6” (`role="status"`). Its picture stayed 2×2 and unloaded. Even the tiles' own pictures were unloaded (0×0), and so was the source's favicon.

**Cause:** the page was not drawn.
- An unmoved opening animation, a picture that never gets its size, and lazy pictures that never load all wait for the page's frames.
- **The app's ChatGPT tab was not on screen:** behind the dashboard, or the window in the tray, during night runs (02:3x).
- **Proved in Electron 44.7.0 here (Linux, xvfb):** a page whose tabs keep working in the background (`backgroundThrottling: false`, as the app's ChatGPT tab) always says `document.hidden = false` and `visibilityState = "visible"`. That holds even with the window hidden or minimized, and with its view out of the window, where it draws no frame at all (0 `requestAnimationFrame` calls in 2 s).
- **Why 3.5.6 never helped:** the gallery came to the front only when `document.hidden` was true. In the app that never happens, so the tab never came forward.
- **Under another page:** in the test below, a ChatGPT tab under another page (as under the app's dashboard) was still drawn just after loading, but no longer when the gallery came. On Linux, a hidden window still draws.

**Fix (ChatGPT scripts 3.5.7, `extension/content.js`, `extension/adapter.js`):**
- **Is the page drawn?** The scripts ask the page for a frame (`pageDraws`: a frame within 0.7 s) instead of reading `document.hidden`.
  - If no frame comes, the tab asks to come to the front, as before for drawn pictures.
  - It then waits up to 8 s until the page draws.
  - When the photos are taken, the app shows what it showed before (`front-done`, unchanged).
- **Clicks:**
  - A tile below the window's edge is scrolled into view before it is clicked. In the copies the gallery sat at the bottom edge, mostly below it.
  - When the first click shows no picture within 8 s, what it left is closed (Close, else Escape) and the picture is clicked a second time. The copies show that later clicks did open the viewer.
- **One picture per tile:** the see-through second picture no longer counts, so “6” on 3 tiles again means 6 photos.
- **The viewer's count** (“1 of 6”) is read from its `role="status"` first.
- **Task log:** the line adds “the ChatGPT tab was not on screen (brought to the front)” and “the viewer was clicked a second time” when that happened. The structure copy adds `offScreen`, `drawnInFront`, `drawsNow` and `secondClick`.

**App (`desktop/main.cjs`):**
- **Keyboard focus:** a ChatGPT tab brought forward for a gallery no longer takes the keyboard, and the tab shown before gets it back without taking it either. Nothing typed goes into ChatGPT's composer while the photos are taken.
- **Windows only:** Chromium's native window occlusion is switched off (`--disable-features=CalculateNativeWinOcclusion`).
  - Chromium stops drawing a window it counts as unseen: covered by other windows, or the screen off or locked.
  - The app's tabs work in the background, so the window keeps drawing.
  - Not verifiable here (Linux); the Windows build's smoke test starts the app with it.

**Tests:**
- **The fake ChatGPT page** gains ChatGPT's gallery as the copies show it (`galleryViewer: 'codex'`), with:
  - the tiles, Share, Favorites and the count;
  - the copy of the picture that grows over a few drawn frames before the viewer opens;
  - the viewer with “Next image”, “Close viewer” and “N of M”, whose picture gets its size only on a drawn page (`ResizeObserver`, `loading="lazy"`);
  - `galleryLayer` (the second picture);
  - `galleryStuckOpen` (a first click that leaves the copy standing on a drawn page).
- **Desktop app, `tests/integration/desktop-chatgpt.test.ts`:** the real ChatGPT tab, agent and scripts in Electron. The harness gains `--hidden` (the view out of the window) and `--covered` (under another page, as under the dashboard).
  - **Out of the window**, on 3.5.6: **0 of 6** photos (the owner's 11-30 copy). On 3.5.7: 6 of 6, `FRONT app-1 gallery` then `UNFRONT app-1`, “the ChatGPT tab was not on screen (brought to the front)”.
  - **Under another page** (as under the dashboard): on 3.5.6 **0 of 6**. On 3.5.7 6 of 6: the page was drawn after loading but no longer at the gallery, so it came to the front. The test accepts either way and prints which it was, so the Windows build's run shows what Windows does.
  - **On screen:** 6 of 6, no FRONT. On 3.5.6 it also got 6, but counted “6 pictures” and missed “the gallery says 6”.
- **Chrome extension, `tests/integration/extension.test.ts` (+2):** the real gallery, first click opening the viewer; and the first click leaving the copy standing. On 3.5.6 the second gave **3 of 6** (the owner's symptom on a drawn page); on 3.5.7 both give 6 of 6, and the log says “clicked a second time”.
- **Unchanged and passing:** the earlier gallery tests (“+10”, broken pictures, carousel, fade, lightbox, 3 tiles with “5” × 3 viewers, the overlay “1 of 10”, the structure copy).

**Failing here, and the same on the unchanged `main` (this container's Chromium):**
- “3 tiles with “5”, a viewer with filmstrip” (3 of 5 on 3.5.6 and on 3.5.7);
- “Automation Chrome runs with no window open”;
- the `extension-update` reload test.

None of them runs in the Windows build.

**Not verified here:**
- The real ChatGPT page on the owner's PC.
- Whether Windows draws a ChatGPT tab under the dashboard (the Windows build's test output says).
- That the occlusion switch keeps the window drawn with the screen locked.

The next celebrity article's task log line should read “… 4 opened large …; viewer stepped by: Next”, with “the ChatGPT tab was not on screen (brought to the front)” when the tab was off screen.

**Commands run**
```
# Electron 44.7.0 (scratch install, linked as desktop/node_modules/electron)
xvfb-run electron <experiment>     # backgroundThrottling:false: document.hidden false in every state; view out of the window: 0 frames
npx vitest run --config vitest.integration.config.ts tests/integration/desktop-chatgpt.test.ts -t gallery   # 3.5.6: out of the window 0/6, under another page 0/6
npx vitest run --config vitest.integration.config.ts tests/integration/extension.test.ts -t "gallery as it is now"   # 3.5.6: stuck first click 3/6
npx vitest run --config vitest.integration.config.ts tests/integration/desktop-chatgpt.test.ts   # 3.5.7: 8 passed
npx vitest run --config vitest.integration.config.ts tests/integration/extension.test.ts tests/integration/extension-update.test.ts tests/integration/desktop-chatgpt.test.ts   # 63 passed, 4 failed: the 3 above (same on main) and the covered case (assertion fixed, then 8/8)
npx tsc --noEmit                   # 0 errors
npx vitest run                     # 80 files, 569 tests passed
```

## Owner report (2026-12-05): “sometimes my own writers are not used, the built-in ones are”

**Cause (reproduced first):**
- The workflow's writer (Workflow settings → Writer: “Celebrity 2 for every keyword”) replaced every keyword's writer, also a writer the owner had chosen for that keyword (Add keywords, More → Writer) or that the owner's writer's own keywords had given it.
- The queue's Writer column kept showing the keyword's own writer, so the owner saw their writer there and got a built-in one. The owner's 2026-12-05 logs show Techeflux articles started with `celebrity2-writer`.
- **Reproduced on the old code:** a keyword given the owner's writer, workflow writer Celebrity 2. The queue showed `custom-my-celebrity-writer`, and the article was written with `celebrity2-writer`.
- **Also:**
  - Add keywords saved a writer the owner chose as theirs only when it differed from the detection.
  - Writers with a long name (key over 40 characters) could not be set with More → Writer, a campaign row, or the articles filter (`max(40)`).

**Fix:**
- **`scheduler.writerChoice`:**
  - A keyword's own writer wins when the owner gave it: `OVERRIDE` (chosen), `SITE_RULE` (the website's routing rules) or `WRITER_RULE` (the writer's own keywords).
  - The workflow's writer takes the keywords whose writer was only detected (`RULE`) or not chosen.
  - With the workflow on “Per keyword”, nothing changes.
  - The article's route decision says `WORKFLOW` only when the workflow's writer was used.
- **`addKeywords`:** every choice in Add keywords is saved as the owner's (`OVERRIDE`), also one equal to the detection.
- **Queue view:**
  - `workflowView` returns each keyword's writer as used, and where it comes from: the article's own (`article`), the keyword's (`keyword`), or the workflow's (`workflow`).
  - The Writer column shows it, with “(workflow)” and a tooltip.
  - Add keywords shows the workflow's writer, marked “(workflow)”, for the lines that will get it.
- **Settings → Writer:** the options read “… for keywords without a writer of their own”, with a help line saying that a writer given to a keyword is always used.
- **Writer key length:** 80 characters allowed in More → Writer, campaign rows and the articles filter.
- **No change:**
  - with no workflow writer, an undecided keyword still waits for the owner, never a built-in by itself;
  - campaigns and Single Article (their writer is shown per row before anything starts);
  - no database change.

**Tests:**
- **New `tests/unit/workflow-writer-choice.test.ts` (3):**
  - **workflow writer Celebrity 2:** the owner's chosen writer and their writer's keyword rule are used. A detected and an undecided keyword get Celebrity 2. Tigram chosen equal to the detection stays Tigram. The queue shows each writer and its source before and after the start, and the route decision says `OVERRIDE` / `WORKFLOW`.
  - **“Per keyword”:** an undecided keyword waits and shows no writer.
  - **Long names:** a writer with a 47-character key can be set in Add keywords and with More → Writer.
- On the old code these fail; the probe above showed the chosen writer replaced by `celebrity2-writer`.

**Not verified here:** the owner's own workflow settings. The queue's Writer column now shows what each keyword will be written with.
- **UI, checked in Chromium** (`next dev` on a scratch database: Techeflux, workflow writer Celebrity 2, one of the owner's writers chosen for “buster timothy miller”). No page errors.
  - **Queue:** “celebrity 2 (workflow)” for the two keywords without a writer of their own, “My Celebrity Writer” for buster.
  - **Settings → Writer:** the new option names and help line.
  - **Add keywords:** two new lines previewed as “Celebrity 2 (workflow)”, “every keyword has a writer”.

**Commands run**
```
npx vitest run tests/unit/<old-code probe>          # old code: queue showed custom-my-celebrity-writer, article written with celebrity2-writer
npx vitest run tests/unit/workflow-writer-choice.test.ts   # old code: 3 failed; new: 3 passed
npx tsc --noEmit                                     # 0 errors
npx vitest run                                       # 81 files, 572 tests passed
```

## Owner report (2026-12-06): photos shown as “Unverified image”, and an article stuck 40 minutes on its photo search (ChatGPT scripts 3.5.8)

**What the owner sent:**
- **Article 1 (Eric Keoghan): stuck about 40 minutes on IMAGES.**
  - Its log shows 4 × “No complete answer within 600s” (02:33–03:07), then the stage was retried.
  - **03:10:** an answer of 54 chars and no gallery.
  - **03:12, second try in a new chat:** “1 picture(s) …, 1 reported as link(s)”. The page structure copy shows one picture from goss.ie (not loaded) and one “Load image” placeholder.
  - The Images tab: 0 of 3 images.
- **Screenshots:** ChatGPT now shows photos from other websites as **“Unverified image”** with a **“Load image”** button. It opens “Load image from evoke.ie? Loading contacts this website …” with the picture's address and its own “Load image” and “Cancel”. Only then the photo shows. The owner loads them by hand.

**Cause of the missing photos:** the gallery step knew only pictures in the page.
- With all photos as “Unverified image” there was no picture at all. It waited 90 s and said “ChatGPT showed no picture gallery”.
- With one shown, it took that one.

**Reproduced first:** the fake ChatGPT page gains these answers (`galleryUnverified`, `galleryLoadedFirst`: placeholders, the question with the address, the picture after “Load image”). On 3.5.7: **0 of 3** links (all placeholders, after the 90 s wait), and **1 of 3** (the first shown), the owner's two results.

**Fix (scripts 3.5.8, `extension/content.js`, `extension/adapter.js`):**
- **Loading:** in the gallery step, each “Load image” button of this prompt's answer is pressed, as the owner does. Never one in a dialog, the composer or another turn, and at most 12.
  - The tab first comes to the front if its page is not drawn.
  - The question's address is kept and its “Load image” pressed.
  - When the question does not come, the button is passed over.
- **Addresses:** the kept addresses go to the app as links. The app downloads them like any picture of another website (its safe fetcher), also when the page did not show the picture.
- **Waiting:** a gallery made only of such pictures no longer waits 90 s for one.
- **Task log:** adds “N “Load image” picture(s) loaded”.

**Test cleanup (`tests/integration/desktop-chatgpt.test.ts`):**
- On Linux the Electron test app runs under `xvfb-run`. Stopping the test killed `xvfb-run` but left the app running, and its agent then claimed the next test's prompt. The sign-in test timed out after the gallery tests, also on the unchanged `main`.
- The app now runs in its own process group and the whole group is stopped. The Windows build, without `xvfb-run`, is unchanged.

**Tests:**
- **Chrome extension (+2):** all three as “Unverified image”, and the first shown with two placeholders. Each gives the 3 addresses, “N “Load image” picture(s) loaded”, no placeholder left, a question asked per placeholder only, and the prompt sent once. On 3.5.7: 0 and 1 links.
- **The other gallery tests:** “+10”, broken pictures, carousel, fade, lightbox, 3 tiles with “5” (arrows, keys), the overlay, ChatGPT's tiles ×2 and the structure copy all pass. The filmstrip test fails here as on the unchanged `main` (this container's Chromium).
- **Desktop app:** 8/8, and no test app left running.

**Not fixed yet: the 40-minute wait.**
- For 40 minutes the tool did not see ChatGPT's answer to the photo prompt, although the screenshot shows it (photos and a caption with a source chip).
- The page snapshots of those 4 failures (Logs / Diagnostics → Failing page snapshots) say how many answers the page had and how long the last one was. The owner is asked for one; the fix waits for it.

**Not verified here:**
- the real ChatGPT “Load image” question;
- whether the websites of those photos let the app download them (the goss.ie photo of 2026-12-05 was not downloaded; the reason is in the Images tab's “How the images were made”).

**Commands run**
```
npx vitest run --config vitest.integration.config.ts tests/integration/extension.test.ts -t "Unverified image"   # 3.5.7: 0/3 and 1/3 links (fail); 3.5.8: 2 passed
npx vitest run --config vitest.integration.config.ts tests/integration/extension.test.ts -t "gallery|image search|viewer|tiles|thumbnails|broken|Unverified"   # 14 passed, filmstrip failed (same on main)
npx vitest run --config vitest.integration.config.ts tests/integration/desktop-chatgpt.test.ts   # 8 passed, no harness left (before the cleanup fix: sign-in timed out, also on main)
npx tsc --noEmit                   # 0 errors
npx vitest run                     # 81 files, 572 tests passed
```

## Owner report (2026-12-06): back from an article, the Workflow page started over

The owner was on Workflow (Techeflux, scrolled down the keyword queue). After opening an article and going back, Workflow started over: the first website, page 1, the top of the page.

**Cause:**
- **Workflow:** the website, search, status filter and page lived only in the page's memory, and a return mounts the page again.
- **Article Queue / Article History:** they kept their filters (sessionStorage) but not the page.
  - `usePersistentState` saved its initial value before the stored one was shown. In development, the double effect run then lost the stored value.
  - A list's scroll position was not kept anywhere.

**Fix:**
- **Workflow (`app/(dashboard)/workflow`):**
  - The website, search, status filter and page are kept in the address (`?site=…&q=…&status=…&page=…`, `history.replaceState`). `page.tsx` reads them back.
  - `notePlace()` (`src/components/nav-trail.tsx`) gives the back trail that address. The article's “← Workflow / Calendar” and the browser's Back both return to it.
  - Without a website in the address, the one looked at last is opened (localStorage).
  - A search, filter or website change starts on page 1. The page brought back by the address is no longer reset when the page opens.
- **Scroll position (`useScrollPlace`, `src/components/client.tsx`):**
  - **Saving:** it is kept per place (website, search, filter, page, or the list's query) while scrolling. It is also taken when a link is clicked. Nothing after that click counts, because opening the next page first shows a shorter loading page and the browser scrolls up.
  - **Restoring:** the position comes back once the list has loaded. It is tried again for up to 2.5 s while the rest of the page loads, and never against the owner's own scrolling.
  - **Where:** used by Workflow and by the Article Queue and Article History lists (`task-table.tsx`).
- **Article Queue / History:** the page is kept with the filters (`usePersistentState`), and a filter or sort change sets page 1 where the owner makes it. `usePersistentState` now saves only once the stored value is shown.

**Checked in Chromium** (`next dev` on a scratch database, 2 websites, 37 started keywords), no page errors:
- **Workflow:** Techeflux, page 2, scrolled; then an article; then “← Workflow / Calendar”. Back on Techeflux, page 2, the same scroll. The browser's Back gives the same.
- **Workflow from the sidebar:** Techeflux again, page 1 at the top.
- **Workflow page 1 scrolled to 619:** after opening an on-screen article link and coming back, 619 again.
- **Article Queue and Article History, page 2 scrolled to 600:** back on page 2 at 600. Before the fix: page 1 at the top.

**Commands run**
```
npx tsc --noEmit                   # 0 errors
npx vitest run                     # 81 files, 572 tests passed
node <chromium checks above>       # results above
```

## Owner request (2026-12-06): “Check indexing” on the keyword queue, through Serper

Owner (screenshot of the selection bar: Retry, Force continue, Request indexing, Move to day, More, Delete): “add a Check indexing option, through Serper”.

**Before:** whether a post is on Google was only checked automatically, a day after publishing and then a day after each request (`indexingTick`, Serper `site:` search since 2026-11-04). The owner could only mark a keyword “indexed” by hand.

**Now — Check indexing** (selection bar, beside Request indexing):
- **`checkIndexNow`** (`src/lib/gsc/sync.ts`) runs the same Google search as the daily check (`googleIndexCheck`: Serper, `site:` + the post's address, the same address comparison), now.
  - **Found:** INDEXED, “Google: found in Google search (…) · checked … (Check indexing)”, and a waiting request in Search Console is cancelled.
  - **Not found:** the line says “not in Google search yet (…, checked … with Check indexing). The next automatic search is at …”. The automatic schedule is left as it was.
  - **An INDEXED keyword is never stepped back:** a search that does not show it says it stays indexed.
  - **Search API errors** (key, credits, network) are reported per keyword and change nothing.
- **`keywordAction('check-indexing')`** (`src/lib/workflow/service.ts`):
  - **Limit:** at most 50 keywords per click, one search each.
  - **Not published yet:** a keyword without a post is counted as such and not searched.
  - **Message:** the first note sums it up: “Google search: 2 on Google, 1 not in Google search yet, 1 not published yet.”
  - **No key:** it says to add `SERPER_API_KEY` and searches nothing.

**Tests:** new `tests/unit/workflow-check-indexing.test.ts` (3), with a fake Serper that shows Google's own spelling of the address (“www.”, no slash):
- **Mixed keywords:** found → INDEXED with its waiting request cancelled; not found → note and schedule kept; not published → counted. The searches made are exactly the two `site:` queries.
- **Edge cases:** an indexed post not in this search stays indexed; Serper's 429 → reported and nothing changed.
- **No key:** the message, and no search.

The move test's type cast reads the action's result through `unknown`, because the result type gained this action's shape.

**UI, checked in Chromium** (scratch database, no Serper key there): the button sits beside Request indexing with its tooltip. A click shows “Check indexing needs a Serper key: add SERPER_API_KEY=… (serper.dev) to the .env file, then restart the app.” No page errors.

**Not verified here:** Serper's real answers for the owner's posts (the owner's key is on their PC).

**Commands run**
```
npx vitest run tests/unit/workflow-check-indexing.test.ts   # 3 passed
npx tsc --noEmit                   # 0 errors
npx vitest run                     # 82 files, 575 tests passed
```

## Owner request (2026-12-06): English only on GitHub

The owner asked for every text in the repository that was not in English (their quoted requests and notes) to be replaced with English.

**What changed** (wording only; no behaviour changes):
- **README:** the quick start is now in English (“Quick start”), and the help assistant row says it answers in English whatever language you ask in.
- **Docs:** `docs/user-guide.md` (help assistant) and `docs/windows-qa-prompt.md` (the owner's note and the two sample questions) are in English.
- **Owner quotes in code comments and test descriptions** are now English translations: desktop (`google-tab.cjs`, `google-hosts.cjs`, `main.cjs`, `updates.cjs`, `build/installer.nsh`), `.github/workflows/desktop.yml`, `src/` (assistant, writers transfer, post updates and links, settings schema, media names, request indexing, auto update check, Celebrity 2), the writer import page, the links card, the post-update prompt's description, and the matching unit tests.
- **Help assistant:**
  - The panel's hint reads “answers in English (you can ask in any language)”.
  - Its instructions say “Always answer in clear, simple English, whatever language the question is in”.
  - It still always answers in English.
- **Test data:** the “keyword in another script” example in `image-studio-health.test.ts` is now Chinese (王菲) instead of Arabic script; the test still checks that such a keyword gives no file name.
- **This file:** the owner's quotes and the notes about the assistant's languages are in English.

**Not changed:** messages of commits already on `main` stay as they are, because changing them would rewrite the branch's history.

**Commands run**
```
npx tsc --noEmit                   # 0 errors
npx vitest run                     # 82 files, 575 tests passed
```

## Owner report (2026-12-07): photos shown in one row, and the article stopped at its images (ChatGPT scripts 3.5.9)

The owner's screenshots:
- ChatGPT answered the photo search with 2 photos in one row (same height, different widths), one caption line and the source's chip.
- The article (Celebrity 2 writer) failed at IMAGES after 4 attempts: “No complete answer within 600s”.
- The failing page snapshot: `step: "waiting for the answer to start"`, `generating: false`, `stopVisible: false`, `assistantTurns: 3`, `lastAnswerLength: 152`.

The page showed the answer (152 characters in the last answer element, the caption and its chip), but the answer readers got no text from it, so the job never saw the answer start. The owner's earlier gallery layout (tiles with a count) still works.

**Reproduced first:**
- The fake ChatGPT page has a new answer layout, `galleryRow`: a row of photos of different widths that open the viewer, then the caption line and a source chip.
- The real caption markup is not known. In the fake the sentence sits in a cited-text highlight that the readers leave out, as they leave out citation pills. That gives the same page as the owner's: the answer shown, no text read.
- With scripts 3.5.8 the new test timed out (no answer recognised in 150 s with a 60 s answer limit).

**Fix (`extension/content.js`, `extension/adapter.js`), only for a photo search (`expectGallery`):**
- **Text fallbacks:** when the usual reader gets no text, the whole answer turn is read, then the plain text the page shows in this prompt's answer. The plain text leaves out buttons, icons, hidden and screen-reader-only text, the user's own turn and later turns (`answerPlainText`).
- **Photos count as the answer:** this prompt's answer pictures (`answerPictures`, plus “Load image” placeholders) count as an answer when they stay the same for 3 checks, ChatGPT is not generating and the composer is ready. The progress says “checking that the answer is complete (2 picture(s), no text)”.
- **Unchanged:** the gallery step after it; it opens the viewer and saves both photos. Articles, titles and drawn images read their answers exactly as before.

**When an answer is still not recognised in time** (any job):
- **Failing page snapshot:** gets `answerArea`, which lists the answer elements found after the prompt (tag, data attributes, first classes), how many characters each reader got, the pictures with their sizes, and the “Load image” buttons. No page text.
- **Structure copy:** for a photo search, a copy of that part of the page's structure is saved under Logs / Diagnostics → Page structure copies (`kind: chatgpt-gallery`, `stage: "waiting for the answer"`). It has no chat text, and the task log names the copy.
- **Plumbing:** the `fail` message carries it from Automation Chrome (`background.js`) and from the desktop app's ChatGPT tab (`desktop/chatgpt-agent.cjs`); the app checks and saves it (`schemas.ts`, `handler.ts`, `failChatGPTJob`).
- **Safety:** building the report can never stop the failure from being sent.

**Version:** scripts 3.5.9 (`manifest.json`, `background.js`, `content.js`, `src/lib/agent/version.ts`, test fixtures).

**Tests** (`tests/integration/extension.test.ts`, new):
- **Photos in one row, with a one-line caption (2 photos):** the answer is recognised, both photos saved large, the caption kept as the answer text, the prompt sent once.
- **Photos in one row, without a caption:** the photos alone are the answer; both saved.
- **A photo search with no answer in time** (60 s limit): the failure snapshot has `error` and `answerArea`, and one structure copy is saved. The copy has the report, the outline and version 3.5.9, but not the prompt's text, and the task log names it.
- **Earlier gallery tests:** still pass (tiles with “6”, “Unverified image”, the structure copy).

**Not verified here:**
- **Real markup:** the real ChatGPT page's markup of this answer is not known. If it is still not recognised, the new failure snapshot and structure copy will show where the text and photos are.
- **The owner's stopped article:** it needs **Retry** after the update. The prompt is already in the conversation, so it is found and its answer recovered, not sent again.

**Commands run**
```
npx tsc --noEmit                                       # 0 errors
npx vitest run                                         # 82 files, 575 tests passed
xvfb-run -a npx vitest run --config vitest.integration.config.ts tests/integration/extension.test.ts tests/integration/desktop-chatgpt.test.ts
  # 69 passed, 2 failed: “3 tiles with 5 … filmstrip” and “Automation Chrome runs with no window open”, which fail the same way on main in this container
```

## Owner request (2026-12-07): “Use my photos only” on the Images tab (regenerate without a ChatGPT search)

The owner's screenshot of an article's Images tab (Edit template, Regenerate images; 1 of 3 images): add an option to regenerate without the ChatGPT search. For example, 3 photos uploaded and a template with 4 places: no ChatGPT search, the photos placed, only the uploaded photos used.

**What it does:**
- **The button:** **Use my photos only** sits beside Regenerate images. It is on once the article has an uploaded photo (its tooltip says how many); otherwise it says to upload photos first.
- **The dialog:** says what happens. The uploads go to featured, body 1 and body 2 in upload order (or where Featured or Body was chosen). Nothing else is used, and a place without a photo stays empty. Then the article is re-assembled and the same WordPress draft updated.
- **`regenerateStage(taskId, 'IMAGES', { uploadsOnly: true })`** (API `POST /api/tasks/:id/regenerate` with `uploadsOnly: true`):
  - It refuses without an uploaded photo (“Upload at least one photo on the Images tab first.”) and for any stage but the images.
  - It marks only the Images stage's run (`privateState.uploadsOnly`). The next ordinary Regenerate works as before.
- **Person writers (`celebrityImages`):**
  - the gallery is the uploads alone: no photos collected before, no ChatGPT image search, no Commons, no extra search for a two-photo featured design, no photo check (it only checks searched photos);
  - placement is unchanged: e.g. 3 uploads for a two-photo featured design and two body images fill the featured image and body 1;
  - the note: “Your photos only (Images tab → Use my photos only): 3 photo(s) for 4 place(s) (featured 2, body 2); no image search, and photos collected before are not used.”
- **General writers (`generalImages`):**
  - no image plan and no drawn picture; the uploads fill the slots;
  - the alt texts come from the last run's image plan (kept as a stage revision), else the default plan;
  - the note names the slots left without an image.

**Tests:**
- `tests/integration/image-tools.test.ts` (2 new):
  - **3 uploads for 4 places after a first run with a search:** still 1 search and no new photo check; featured = uploads 1–2, body 1 = upload 3, no body 2; the gallery holds only the uploads; then an ordinary Regenerate fills all 3 places again without a search.
  - **Refusals:** without an upload, and for TITLES.
- `tests/integration/images.test.ts` (1 new): a general article with 1 upload makes no ChatGPT request, gets the featured image from the upload with the last plan's alt text, and the note lists BODY1 and BODY2 as left without an image.
- **UI, checked in Chromium** (scratch article: 1 photo found, 3 uploads): the button and its tooltip “Make the images from your 3 uploaded photos only: no ChatGPT search, no other photos”, the dialog, and after confirming the stage “Regeneration requested (your photos only)” and the toast. No page errors.

**Commands run**
```
npx tsc --noEmit                   # 0 errors
npx vitest run                     # 82 files, 575 tests passed
xvfb-run -a npx vitest run --config vitest.integration.config.ts tests/integration/image-tools.test.ts tests/integration/images.test.ts
  # 28 passed, 1 skipped (real MediaPipe files not present here)
```

## Owner report (2026-12-12): “Clicked Send but no new message appeared; cannot prove the prompt was submitted” (ChatGPT scripts 3.5.10)

The owner's screenshot: a Tigram article stopped at ARTICLE with “ChatGPT could not prove whether the ARTICLE prompt was answered: UNCERTAIN: Clicked Send but no new message appeared; cannot prove the prompt was submitted”, and the next action “Open Recovery Center”.

**Why it stopped:**
- After clicking Send, the scripts waited 15 s for a new user turn (by count) or for ChatGPT to start answering.
- When neither came, the job failed as uncertain: the prompt may have reached ChatGPT, so it is never sent again blindly, and the article waits for the owner.
- Nothing in that path told apart “the click did nothing” from “ChatGPT took it but the page did not show it”, and nothing gave a slow page more time.
- A long conversation that keeps only its last turns on the page could also keep the count the same.

**Reproduced first** (fake ChatGPT page, new options; tests below), both ending FAILED/UNCERTAIN with scripts 3.5.9:
- `sendIgnored`: Send clicks that do nothing.
- `sendSilent`: Send empties the composer and ChatGPT gets the prompt, but the page shows nothing until it is reloaded.
- `sendLost`: Send empties the composer but the prompt never arrives.

**Fix (`extension/content.js`, `sendOnce`):**
- **Taken:** a prompt counts as taken when there are more user turns, ChatGPT is generating, or the newest user turn has a turn key that was not on the page before.
- **Not taken:** ChatGPT empties the composer the moment it takes a prompt. When the prompt is still in the composer after 15 s, Send is pressed once more. If it is still there 15 s later, nothing was sent: the error (`pageStuck`, not uncertain) reloads the page once and the prompt is typed afresh. A second failure is an ordinary error, retried by the queue.
- **Unclear:** the composer emptied, but no proof within 60 s. A `sent` checkpoint is written and the page reloaded once; the job then resumes as an already-sent prompt:
  - found in the conversation: its answer is recovered as usual (`recovered: true`);
  - not found: it stops for review with “After Send, ChatGPT emptied the composer but showed no new message; the page was reloaded and the prompt is not in this conversation either, so it was most likely not sent … Retry sends it once more.”
- **Unchanged:** a prompt is never sent twice blindly. Retry by the owner still sends a fresh prompt.

**Version:** scripts 3.5.10 (`manifest.json`, `background.js`, `content.js`, `src/lib/agent/version.ts`, test fixtures).

**Tests** (`tests/integration/extension.test.ts`, 4 new):
- **First Send click not taken:** Send is pressed again, the answer saved, sent once.
- **Send never taken:** it fails as not sent (“it stayed in the composer after Send was pressed twice (nothing was sent). The ChatGPT page was reloaded once and it still did not work.”), not uncertain, with 0 sends.
- **Taken but not shown:** after the reload the prompt is found and its answer recovered, sent once.
- **Lost:** after the reload it stops as uncertain with the new explanation, with 0 sends.

## Owner question (2026-12-13): how to force-continue a “duplicate?” line in a bulk campaign

The owner's screenshot: line 9 “Anna McEnroe” (Celebrity 2) is marked “duplicate?” with “Very similar to line 8 (“Ava McEnroe”).”, and the line is selected.

**What already existed:** the selection bar's “Keep as separate” (confirm-variant), the last of many buttons at the far end of the bar. It was not clear that this was the way to write the line anyway.

**What changed:**
- **Campaign page:**
  - **Write anyway** sits under the reason of each “duplicate?” line. It queues that line as its own article, and a toast says so.
  - The selection bar's button is now **Write anyway**, primary, with a tooltip. It shows only when a selected line is a “duplicate?”.
- **New campaign (preview):** the same wording, “Write anyway”, on the line and in the selection bar (was “Keep as a separate article”).
- **The line's notes:** after Write anyway they say “Written anyway (your choice): its own article, not a duplicate.” (also in the preview). The article itself carries `allowDuplicate`, so its own duplicate check lets it through, as before.
- **Docs:** the user guide's Bulk Campaigns section says how.

**Tests and checks:**
- `tests/unit/campaign-service.test.ts` now also checks the note after confirm-variant.
- **UI, checked in Chromium** (dark theme, scratch campaign “Ava McEnroe / Anna McEnroe / Tom Hardy wife”): the button under the reason, and after a click the line turns “ready” with the toast. No page errors.

**Commands run**
```
npx tsc --noEmit                   # 0 errors
npx vitest run                     # 82 files, 575 tests passed
```

## Owner request (2026-12-13): the macOS-style look on the whole app, on Windows, with a New UI / Legacy switch

The owner saw a macOS-style mockup of the Article Queue (light and dark) and asked: “can this be on the whole app? On Windows? With a button, New UI and Legacy.”

**How it works:**
- **A layer over Legacy:** the New UI is a style layer over the existing look, active only when `<html>` has the class `ui-new`. Every New UI rule in `app/globals.css` starts with `.ui-new`, and a unit test checks that, so Legacy is exactly the look it was.
- **The switch:** **New UI | Legacy** (`src/components/look-switch.tsx`) sits under the side menu and in **Settings → Look**. It sets the class at once and keeps the choice in localStorage `bas-ui`.
- **Before the first paint:** the start script (`src/lib/look-script.ts`, used by `app/layout.tsx`) applies the look, so no page flashes in the other one. ThemeKeeper puts the class back if React rebuilds `<html>`.
- **Default:** the app starts in Legacy until New UI is chosen.
- **Hooks:** stable class names on the shared parts, so the layer can style them without changing Legacy: `btn btn-<variant>`, `chip`, `card` / `card-head`, `stat`, `alert`, `field`, `dialog`, `page-title`, `app-mark`, and `data-shell` on the frame, side menu, top bar, search and page panel.
- **What the New UI changes:**
  - **Side menu and page:** a grey side menu with blue icons and a rounded grey selection; the page white and flush with the menu, under a translucent title bar with a grey search field.
  - **Cards and controls:** cards and figures 12 px round with a soft shadow; white push buttons and a blue gradient main button; rounded fields with a blue focus ring; capsule status labels.
  - **Tables:** without grid lines, with alternating rows and a blue-tinted hover.
  - **Small parts:** thin rounded scroll bars; Inter (`@fontsource-variable/inter` 5.3.0, built into the pages, so no install on Windows).
  - **Dark mode:** works as before (macOS dark greys, blue `#0a84ff`).
- **Desktop app:** the tab bar (`desktop/shell.html`) follows the look, as it already followed light and dark. `main.cjs` reads `ui-new` from the dashboard page with the theme and sends `look` with the tab bar's state. The New UI tab bar is a grey toolbar with the tabs as a segmented control, blue icons and a blue update button. The window keeps Windows' own title bar buttons.

**Checks:**
- **Unit tests** (`tests/unit/new-ui-look.test.ts`, 4):
  - the start script applies New UI, Legacy and no choice correctly, together with the theme;
  - ThemeKeeper restores the look, and the switch saves and clears it;
  - every New UI selector in `globals.css` and in the tab bar's styles starts with `.ui-new` / `html.ui-new`;
  - the tab bar applies the look it is sent, and `main.cjs` reads and sends it.
- **Chromium, scratch database** (3 websites, 6 articles, a campaign):
  - **New UI:** Overview, Article Queue, an article, Settings, Workflow, Websites and Bulk Campaigns in light and dark, the folded menu and a narrow window;
  - **Legacy:** unchanged;
  - **The switch:** starts on Legacy; New UI applies at once and stays after a reload; Legacy chosen in Settings updates the switch under the menu;
  - no page errors.
- **Desktop tab bar:** rendered in New UI light and dark, and Legacy.
- **Build:** `next build` passes, and the font files are in `.next/static/media`.

**Not verified here:** the real Windows desktop app (its tab bar and the dashboard inside the Electron window); the Windows workflow builds and tests it.

**Commands run**
```
npx tsc --noEmit                   # 0 errors
npx vitest run                     # 83 files, 579 tests passed
npx next build                     # passes
```

## Owner request (2026-12-13): a wiki with screenshots of the entire tool

The owner asked for the repository's [wiki](https://github.com/markroger12/Automation-2/wiki) with screenshots of the whole tool.

**How it is published:**
- The wiki is a separate git repository (`Automation-2.wiki.git`). GitHub creates it only when its first page is made on the website, and this session could not reach it.
- So the pages and screenshots live in `docs/wiki/`, and the new workflow `.github/workflows/wiki.yml` copies that folder to the wiki whenever it changes on `main`, and on demand (Actions → Wiki → Run workflow).
- It uses the workflow's own `GITHUB_TOKEN` (`contents: write`) and replaces the wiki's pages with `docs/wiki` (its `README.md` describes the folder and is not copied).
- If the wiki does not exist yet, the job fails with the steps: Wiki → **Create the first page** → Save, then run the workflow again.

**The pages:** 20 pages in English:
- **Start:** Home, Getting Started, The Desktop App, New UI and Legacy.
- **Articles:** Writing Articles, The Article Page, Images, Bulk Campaigns, Workflow and Calendar, Writers and Prompts.
- **Websites and tools:** Websites, Editorial Tools, Update to Latest, Search Performance and Productivity, Settings / Help and the Assistant, Logs / Diagnostics and Recovery.
- **Help:** Troubleshooting, Privacy and Safety.
- Plus a sidebar and a footer.
- The text follows the README, the user guide and each page's own description in the app.

**The screenshots:** 48 WebP images (3.7 MB, 1800 px wide), New UI light unless the caption says otherwise, plus the Legacy and dark looks for the look page.
- **Sample data:** taken from the real app on a scratch database built through the app's own code paths. That means 3 websites, each a fake WordPress signed in with the test sign-in hook. Four articles were written to WordPress drafts with the test ChatGPT answers, one failed, and three are queued. There is also a bulk campaign with a duplicate line, a workflow keyword queue, imported posts for Update to Latest and a sample custom writer.
- **Addresses:** the fake sites' local addresses were replaced with `*.example` domains in the scratch database.
- **Banners:** the “Worker is not running” and “extension not connected” banners were kept off the screenshots by writing a worker and a ChatGPT heartbeat into the scratch database only.
- Every page says the screenshots show sample data.
- **Checks:**
  - every image is used, and every link between pages points to a page that exists;
  - two pages were rendered locally with a Markdown renderer to check images and tables;
  - the workflow's copy step was dry-run locally against a test git repository (20 pages + 48 images, the folder's README left out).

**Not verified here:** the workflow run itself (it needs the wiki to exist and runs on GitHub).

## Owner request (2026-12-13): website icons (favicons)

The owner asked to add the websites' favicons on the Websites page "to make it look better, and wherever else it is needed".

**What changed:**
- **Where the icon comes from:** `src/lib/site-icons.ts` reads it from the website itself, as a browser does:
  1. the `<link rel="icon" | "apple-touch-icon">` and `msapplication-TileImage` tags of the home page, preferring the smallest icon of at least 96 px;
  2. `/favicon.ico`;
  3. the `site_icon_url` WordPress lists in `/wp-json`.
- **No outside service:** no third-party favicon service is asked, so no one else learns which sites the owner runs.
- **Safety:**
  - Every download goes through `safeFetch` (SSRF-safe, pinned DNS, 8 s per step, 20 s in all, 3 MB page / 1 MB icon caps, no cookies), with an honest user agent.
  - Only the site's own host (with or without `www.`) may be on a private address.
- **The picture is redrawn, never served as downloaded:**
  - PNG, JPEG, GIF, WebP, ICO and self-contained SVG are decoded. ICO files can hold PNG or old BMP pictures, with their transparency mask.
  - An SVG with a DTD, outside files, fonts or style sheets is refused.
  - The icon is drawn again as a 128 px PNG. A full square icon stays edge to edge; one with see-through edges gets some room, like an app icon.
  - A 1 × 1 blank or a strip is not taken.
- **Cache:** `data/site-icons/<website id>.png` + `.json`; a cache, not in backups.
  - A found icon is checked again after a week; the old one is shown meanwhile, and kept when the site does not answer.
  - A site without an icon is asked again after a day, an unreachable one after 30 minutes.
  - A changed website address starts over.
  - The same site is fetched only once at a time.
- **Serving:** `GET /api/websites/[id]/favicon` (`private, max-age=3600` + ETag). A site without an icon gets a 1 × 1 transparent PNG, not an error, so the browser console stays clean.
- **On the page:** `SiteIcon` / `SiteName` in `src/components/site-icon.tsx`.
  - A rounded tile shows the site's initials on a colour of its own (a steady hue from the name) until the icon has loaded, and for a site without one.
  - The icon fades in on a white tile with a hairline ring, in both looks and both colour modes.
- **Used on:**
  - the Websites cards (36 px), Website Control (replacing the two-letter tile) and the website page header (48 px, a new `icon` slot on `PageHeader`);
  - the Overview (recent articles and the websites table), the Article Queue / History rows and the Bulk Campaigns list;
  - the article page header and its Overview tab, the Update to Latest post page, Content Refresh and Productivity's "By website" list.
- **Docs:** README, the user guide ("Website icons", data folder) and the wiki's Websites page with three new screenshots (sample icons on the sample sites).

**Checks:**
- **Unit tests:** 12 new tests in `tests/unit/site-icons.test.ts`.
  - The home-page tag parsing.
  - BMP-form and PNG-form ICO decoding.
  - Padding and refusals (blank, HTML, unsafe SVG).
  - The initials and colours.
  - The fallbacks home page → favicon.ico → wp-json.
  - "no icon" and "unreachable" are told apart.
  - The cache: no second request, a new address starts over, a site without one is asked again only after a day.
  - An id that could name another file is refused.
- **In Chromium**, on a scratch dashboard with sample sites served locally (three with an icon, one without):
  - every icon loaded;
  - the site without one kept its initials;
  - no console errors, in New UI light and Legacy dark.

**Not verified here:** the owner's real websites (this container cannot reach them), and the Windows desktop app (the Windows workflow builds and tests it).

**Commands run**
```
npx tsc --noEmit                   # 0 errors
npx vitest run                     # 84 files, 591 tests passed
```

## Owner report (2026-12-14): “The worker keeps stopping”

The owner's screenshot shows the app's dialog. The worker exited at every start with:

> Worker failed to start: A worker process (PID 10368) still exists but its heartbeat is 69660s old. It may be hung; stop it before starting a new worker.

After three restarts the app gave up and showed the dialog.

**Cause:**
- **The lock stays behind:** when the computer restarts, or the app is ended abruptly, the worker cannot remove `data/worker.lock`.
- **"PID alive" was not proof enough:** the lock was taken over only when its PID no longer ran.
- **Windows reuses PIDs:** it soon gives the same PID to another program. So a lock with a 19-hour-old heartbeat looked "alive", and no worker could start until someone found and ended "PID 10368". That number may well have been an unrelated program.

**Fix:** `src/worker/lock.ts`. For a lock on this computer with a live PID and no heartbeat for over a minute, the worker asks the system about the process:
- **How:** PowerShell `Get-CimInstance Win32_Process` on Windows, `/proc` on Linux. It reads when the process started and its command line.
- **Started after the lock was written, or not running a worker** → the PID was reused. The lock is taken over at once and that program is left alone. This is the owner's case.
- **A worker of this app (`worker.mjs` / `src/worker/index.ts`) with no heartbeat for 2 minutes** → it has stopped answering (it heartbeats every 10 s). It is stopped (`endProcess`, waiting until it is gone), then the lock is taken. If it cannot be stopped, the error says how: Task Manager → Details → that PID, or restart the computer.
- **A process that cannot be checked** → the lock is taken over once it has had no heartbeat for 30 minutes, without stopping anything. An old worker that wakes up sees that the lock is no longer its own at its next heartbeat and stops (as before).
- **Its own PID in an old lock** → taken over. The worker never stops itself.
- **While an earlier owner may still answer,** the new worker waits and checks again (`acquireWorkerLock`, up to 40 minutes) instead of exiting. So the app no longer counts restarts and shows "keeps stopping". A stop request from the app while waiting ends it quietly.
- **What it did is logged:** in the console and in **Logs** (category worker, warning), e.g. "The worker lock was left behind by a worker that ended without closing (19 h 21 min ago); its PID … now belongs to another program. This worker took it over."
- **Docs:** the user guide's data-folder table and the wiki's Troubleshooting page.

**Checks:**
- **Unit tests:** 7 new tests in `tests/unit/worker-lock.test.ts`.
  - The holder rules.
  - Reading a real running process (command line and start time).
  - Taking over a lock whose PID belongs to another live program, and leaving it running.
  - Stopping a real "hung" worker process, then taking over.
  - Waiting without stopping anything (a recent heartbeat; a process that cannot be checked).
  - Taking over an unverifiable lock after 30 minutes.
  - The Task Manager message when the stop fails, and no second stop of the same PID.
  - Giving up quietly when asked to stop.
  - Never stopping itself.
- **On Windows:** the Windows workflow now also runs this file, so the PowerShell path is tested on real Windows.
- **The real worker,** started against a scratch data folder whose lock named another live program, with a 19 h 21 min old heartbeat:
  - it took the lock over and logged why;
  - the other program kept running;
  - SIGINT stopped it cleanly, with the lock released.
- **A note from testing:** in one early run, started through `npx tsx` with its output piped through `grep | head`, the worker kept running after it had logged "Worker stopped (SIGINT)".
  - It used 400 % CPU and 8 GB and never released its lock; it was ended by hand.
  - Three more runs, through the same `npx` pipeline and through `node --import tsx`, stopped cleanly.
  - The desktop app runs the compiled `dist/worker.mjs`.
  - A worker stuck like that is what the new "stopped answering" rule handles: the next worker stops it after 2 minutes without a heartbeat.

**On Windows (the PR's workflow run):** the 11 lock tests passed (PowerShell reads the process).

**Found on the way: a Windows test failure that CI did not show.**
- The same run showed `tests/unit/desktop-bundle.test.ts › names every file the app loads from its own folder` failing on Windows. It also fails on `main`.
- **Why it failed:** Git checks `electron-builder.yml` out with CRLF line ends there, and the test's `^files:\n` pattern found nothing.
- **Why nobody saw it:** the step stayed green. PowerShell runs on after a failed command and reports only the last one.
- **Fixes:**
  - the test now reads the file with `\r\n` turned into `\n` (shown failing on CRLF content and passing once normalized);
  - the two multi-command PowerShell steps (installing Electron, and the Windows tests) now stop at the first failure (`if ($LASTEXITCODE) { exit $LASTEXITCODE }`).

**Not verified here:** the owner's computer itself.

**Commands run**
```
npx tsc --noEmit                   # 0 errors
npx vitest run                     # 84 files, 598 tests passed
```

## Owner request (2026-12-18): the end link — previous, related or random

The owner asked for an option in the website settings:

> The link in the last line ("Also read") should go to a random, a related or the previous article. If no related article is found, put a random link; a link is a must.

**What changed:**
- **The setting:** `seo.endLinkTarget` (`previous` | `related` | `random`, default `previous`, so nothing changes until chosen).
  - **Per website:** website → Settings → **End line (“Also read”) links to** (Global default / The previous article / A related article (random if none) / A random article).
  - **For all websites:** Settings → SEO, links & images → **End line links to**.
  - It is frozen into each article's settings when the article starts. Earlier articles read it as `previous`.
- **How the INTERNAL_LINKS stage picks the end line** (`src/worker/pipelines/links.ts`). A post the owner chose in the Links tab still comes first.
  - **related:** the closely related published posts, most related first (up to 6 checked). If none is related or none opens, a random published post (up to 10 checked). A note says a random post stood in.
  - **random:** a random published post (up to 10 checked).
  - **previous:** as before: the previous article, its planned address while it is a draft, then the most related, previous or latest post.
- **"A link is a must":** when the chosen way finds nothing that opens, the other ways follow (the previous article and its planned address, then related / previous / latest). There is no link only when the website has no post at all and no previous article.
- **Every link is checked first.** A post that does not open is skipped and noted, and never checked twice.
- **The random pick is steady per article:** the posts in post-id order are shuffled with a seed from the article's id (`seededRandom`, `randomOrder` in `src/lib/links/internal.ts`). The same article keeps its post when the step runs again (Retry, "Automatic"), while different articles get different posts.
- **The middle link** (related article) is still never the end line's post.
- **The Links tab** heading says "Previous article / Related article / Random article · end of the article" (`endTarget` in the stage data).
- **Labels:** the switch is renamed "Internal link: end line (“Also read”)", since it no longer always links the previous article.
- **Docs:** the user guide, the wiki (Websites, The Article Page), the README and the help assistant's facts.

**Checks:**
- **Integration test** `End line links to: …` (fake WordPress):
  - **related:** with a published previous article and a related post, the related post is linked. With no related post, a random published post is linked, a note says so, and the same post is linked again when the step re-runs.
  - **random:** a random published post is linked, even when a related one exists.
  - **previous:** works as before.
  - The links file passes in full (8 tests).
- **Unit test:** `randomOrder` + `seededRandom` shuffle every post exactly once, the same way per article, and every post comes first for some article.
- **In Chromium:** the option shows on a website's Settings tab with its four choices, and in Settings → SEO, links & images; no console errors.

**Commands run**
```
npx tsc --noEmit                   # 0 errors
npx vitest run                     # 84 files, 599 tests passed
npx vitest run --config vitest.integration.config.ts tests/integration/links.test.ts   # 8 passed
```

## Owner correction (2026-12-19): the end link is two switches, one or the other

The owner wrote back after v3.3.113 (which had a three-choice list):

> I meant 2 options: the previous article's link, or random/related. If I turn previous on, random/related goes off; if I turn random/related on, previous goes off.

**What changed:**
- **Website → Settings → End link:** two switches replace the list.
  - **Previous article:** the article this app wrote before for this website.
  - **Related article (random if none):** the most related published post; a random one when none is related.
- **How they behave** (`src/lib/end-link.ts`):
  - turning one on turns the other off;
  - turning the lit one off leaves both off, which means no end line (as the old on/off switch did);
  - the switches show the global setting until the website sets its own, and **Follow the global setting** removes the website's own choice.
- **What they store:**
  - previous on → `previousArticleLink: true, endLinkTarget: 'previous'`;
  - related on → `previousArticleLink: true, endLinkTarget: 'related'`;
  - both off → `previousArticleLink: false`.

  That way the article stage reads the same two settings as before. The separate "Internal link: end line" on/off list on the website form is gone; the two switches cover it.
- **"Random" is gone as a choice.** `endLinkTarget` is `previous` | `related`, and a stored `random` (possible for one day, on v3.3.113) is read as `related`. Articles that already started with `random` keep it, and the stage still handles them.
- **Global Settings → SEO, links & images → End line links to** has the same two choices.
- **Docs:** the user guide, the wiki (Websites, The Article Page), the README, the help assistant's facts and the Links tab text.

**Checks:**
- **Unit tests:** 4 new tests in `tests/unit/end-link.test.ts`:
  - one switch on turns the other off; turning the lit one off leaves both off;
  - what each choice stores, and the global setting shown until the site sets its own;
  - a stored `random` is read as related, and articles get the website's choice;
  - an unknown value is refused.
- **Integration test:** `links.test.ts` (8 passed). The old "random" part now checks that a website that kept `random` gets the related post.
- **In Chromium:** on a website's Settings tab, the switches behaved as follows:
  - turning on Related turned off Previous, and the other way round;
  - turning off the lit one left both off;
  - the choice stayed after Save and reload;
  - **Follow the global setting** brought back the global choice;
  - no console errors.

**Commands run**
```
npx tsc --noEmit                   # 0 errors
npx vitest run                     # 85 files, 603 tests passed
npx vitest run --config vitest.integration.config.ts tests/integration/links.test.ts   # 8 passed
```

## Owner report (2026-12-19): every article failed at TITLES — scripts 3.5.11

**What the owner saw** (screenshots): every new article failed with "Titles failed after 3 attempt(s): The TITLES answer had no parseable “Recommended Title:” line".
- The article's log said "ChatGPT answer saved (68 chars)" / "(72 chars)".
- The ChatGPT tab showed the whole answer: a first sentence "**Correction:** … confirms this relationship." with a source pill (legacy.com), then 9 numbered titles, then "Recommended Title: …".

**Cause:**
- ChatGPT now checks facts on the web in such answers and shows a source pill.
- The scripts read the answer from one text block: the last "markdown" block of the last assistant element.
- With a source, a short block can come last: a sources line after the answer, a short second assistant part, or a markdown-classed label inside the pill in the Chat/Work layout.
- So only that block was read: 72 characters, the same count as in the owner's log, reproduced below.
- The scripts had not changed since 3.5.10 (13 Dec). ChatGPT's page changed, so this was not caused by the app's recent updates.

**Fix** (`extension/adapter.js`, `extension/content.js`, scripts **3.5.11**):
- **Not part of the answer:** a text block inside a button, a source pill, a reasoning or tool block, a pop-up (a source's preview card, a menu, a tooltip) or a hidden copy.
- **Chat/Work layout:** the answer element is itself the text block and is read whole.
- **Several blocks:** the last is taken only when it is at least 40 % of the largest; otherwise the largest.
- **Safety net:** when what was read is less than half of the answer the page shows (and the page shows more than 200 characters), the whole answer is read instead. That means every assistant part after the prompt, without buttons, pills, reasoning or pop-ups. Image and photo-search answers are left as they were.

**Checks:**
- **The fake ChatGPT page** now shows the owner's answer: the corrected first sentence with a legacy.com pill, 9 numbered titles (numbered lists are drawn now) and the "Recommended Title:" line. It comes in three layouts: a sources block after the answer, a short second assistant part, and a markdown-classed pill label in the Chat/Work layout.
- **With the old scripts**, the three new tests failed exactly as in the owner's log: 72, 72 and 10 characters read.
- **With 3.5.11** they pass:
  - the whole answer is read (more than 500 characters, the 9th title included, no "legacy.com");
  - `parseTitles` finds the recommended title and 9 options;
  - one send.
- `npx tsc --noEmit` clean; `npx vitest run`: 85 files, 603 tests passed.
- Full `extension.test.ts` and `desktop-chatgpt.test.ts`: see the PR.

**Not verified here:** the live ChatGPT page itself (only the owner's screenshots of it). The articles that failed need **Retry**; their finished steps are not repeated.

## Owner request (2026-12-20): the Safe Bio Writer

The owner's sites were hit by Google's 2025–2026 updates. They asked for deep research (two reports in `reports/`, kept local, not in git) and then for "a writer so the articles do not get hit, now and in the coming updates".

**What was built:** a new, separate writer, **Safe Bio Writer** (`safe-bio-writer`, workflow type `SAFEBIO`). The other writers are unchanged.

**Steps** (`src/modules/safe-bio-writer/`, `src/worker/pipelines/safe-bio.ts`):
1. Pre-check, then the duplicate pre-check (shared).
2. **ONE_SITE:** stops when another of the owner's websites already has an article (or a published post) about this person.
3. **RESEARCH_DOSSIER:** ChatGPT researches first and answers with one JSON fact sheet:
   - every fact with source URL, outlet, date, source type and confirmations;
   - what is not documented, conflicts, errors other sites repeat, the news hook, unique facts and privacy flags;
   - a WRITE / SHORT / SKIP verdict.
4. **The code applies the rules** (`applySafeGates`):
   - **Sources:** no bio, net-worth, age/height, fan-wiki or forum site counts as a source.
   - **Birth, family, death and money facts** need 2 confirmations or one primary source (own words, interview, memoir, obituary, record). Money facts are kept only for public figures in their own right.
   - **Stops before writing** for a child (never, even on approval), a private person, an unconfirmed identity, a SHORT or SKIP verdict, fewer than 3 reliable source websites, or no unique fact.
   - **What the owner sees:** the research and what was left out (and why) are written to the Research tab.
   - **Rejected values stay out of the prompts.** A rejected fact reaches the later prompts only as its kind (e.g. "birth date / age (no reliable source)"). A unit test caught the first version passing "$1 million" along.
5. **TITLES:** from the checked fact sheet only. Titles promising net worth, age, marriage or children without a matching checked fact are dropped (`titleOverpromises`).
6. **ARTICLE:** from the checked fact sheet only.
   - **Content:** answer first, unique facts, attributed quotes, corrections of common errors, an optional facts table (checked rows only), up to 3 optional FAQs, and a Sources list.
   - **No targets:** no keyword counts, no word count, no SEO brief appended.
7. **FACT_CHECK:** in a new chat (`newChat`).
   - Every sentence is checked against the fact sheet and its sources; unsupported ones are removed, and nothing may be added.
   - **Rewrite guard** (`factCheckRewrote`): a version that is longer, or whose sentences are mostly new, is asked again.
   - **Unresolved claims:** a birth, family, death or money claim becomes a quality-gate hard stop, so the draft is never published automatically. Other unresolved claims become warnings.
8. Shared later stages: link check, internal links, images, humanizer, assembly, SEO check, quality gate, approval, WordPress draft, Rank Math and verified complete.

**Other settings for this writer:**
- **Photos:** Wikimedia Commons only, plus uploads (`photoSourceFor`).
- **Category:** always the "Celebrity" category.
- **Order and prompts:** the answer's own order is kept, and the prompts are sent as written.
- **SEO check:** no FAQ count, an optional facts table, a 400–2,400 word sanity range, and no keyword-count target (`hasKeywordTarget`).

**"Write anyway":**
- **Approve despite review reasons…** on a stopped Safe Bio article records the reason in `options.safeOverrides[gate]` (`heldBySafeGate` in `src/lib/tasks/actions.ts`) and re-runs only that step.
- The research is not asked again.
- It is never a general quality override: fact-check publish blocks still apply.
- A child is refused (409).

**Also:**
- the writer is listed in Single Article, Bulk Campaigns, the workflow, the queue filter, Productivity and Prompt Manager (4 prompts, editable);
- campaign rows can name it "Safe Bio";
- Preview Prompts labels the fact sheet and article as available later;
- docs: user guide, wiki (Writers and Prompts), README and the help assistant.

**Checks:**
- **11 new tests** in `tests/unit/safe-bio-writer.test.ts`:
  - fact-sheet parsing (typographic quotes in text, trailing comma);
  - source rules;
  - fact rules;
  - every stop;
  - title promises;
  - article parsing (optional table and FAQs, sources);
  - the fact-check rewrite guard;
  - end to end with scripted ChatGPT on the real engine:
    - the prompts carry only checked facts, the net-worth title is dropped and the check runs in a new chat;
    - the unverified family claim blocks publishing;
    - no FAQ or keyword-count check;
  - a child is refused even on approval;
  - a thin subject plus the owner's reason continues without re-asking the research, and the reason is shown;
  - one person, one website stops before any prompt.
- **Updated tests:** 4 existing tests that list the writers and prompts (17 → 21 prompts, 3 → 4 built-in writers).
- **In Chromium:** the writer appears on the Writers page and in Single Article; Preview Prompts shows all four steps with no missing values; no console errors.

**Not verified here:** live ChatGPT answers to these prompts (JSON with web search on), and whether articles written this way hold their rankings. The reports explain why no tool can guarantee that.

**Commands run**
```
npx tsc --noEmit                   # 0 errors
npx vitest run                     # 86 files, 614 tests passed
npx next build                     # passes
```

## Owner report (2026-12-20): “Approve despite review reasons…” does nothing

**What the owner saw:** a Safe Bio article (“evelyn melendez”, Pairmagazine) stopped at **One person, one website**, because the same person already has an article on Newswritten. Pressing **Approve despite review reasons…** did nothing.

**Cause:**
- The button asked for the reason with `window.prompt()`.
- Electron does not support `window.prompt()`: it returns nothing, so the button stopped silently and no request was sent.
- The same was true of **Save as a template** (new campaign) and **Mark verified** (Recovery).
- The stop itself was correct, and the server side of “write it anyway” worked.

**Fix:**
- New `useAskText()` (`src/components/ask-text.tsx`): the app's own dialog for a short text answer (title, explanation, a minimum length, Ctrl+Enter to confirm). The confirm button stays disabled until the answer is long enough.
- The article page, the new-campaign page and Recovery use it instead of `window.prompt()`.
- On a stopped Safe Bio article the dialog says what it does: “Write this article anyway?”, the reason is saved with the article and in the audit log, and only that stop passes (the fact check and the quality gate still apply).
- A guard test fails if `prompt('…')` comes back anywhere in `app/`, `src/` or `desktop/`.

**Checks:**
- `tests/unit/no-window-prompt.test.ts` (new): no `prompt('…')` call in the app's code. It finds the old line.
- `tests/unit/safe-bio-writer.test.ts`: the one-person-one-website stop, then the owner's reason, then the article continues to the WordPress step; the reason is in `safeOverrides` and shown as a warning.
- **In Chromium with `window.prompt` returning nothing (as in Electron):** a Safe Bio article held at One person, one website: the button opens the dialog, confirm is disabled until typing, the request returns 200, and the article is queued again with the reason saved and an audit row. No console errors.

**Not verified here:** the Windows desktop app itself (the dialog is ordinary page code, the same in both).

**Commands run**
```
npx tsc --noEmit                   # 0 errors
npx vitest run                     # 87 files, 615 tests passed
npx next build                     # passes
```

## Owner report (2026-12-22): many Safe Bio articles fail at FACT_CHECK — scripts 3.5.12

**What the owner saw:** “Fact check failed after 3 attempt(s): The fact check had no report (the JSON block at the end). A fresh prompt will be sent.” on many Safe Bio articles. The log shows ChatGPT answered each time (7,414, 7,399 and 8,187 characters).

**Cause:**
- The fact check asks for the corrected article and, at the end, one JSON code block with the report.
- ChatGPT draws a code block with a header: the language (“json”) and a “Copy code” button.
- The ChatGPT scripts (up to 3.5.11) read the whole block as text, header included, so the block read “jsonCopy code{…}”. That is not JSON, so the app found no report and refused the answer three times.
- The research step (also JSON) only worked because it also looked for the outermost “{ … }” in the whole answer. It still failed when the text before the block had a brace.
- The fake ChatGPT page used by the tests drew no code blocks, so the tests could not see this.

**Fix (both sides, so the app alone is enough even before the scripts update):**
- **The app** (`src/modules/safe-bio-writer/json-block.ts`, used by the research and the fact check):
  - reads a code block with a short header before the “{”;
  - reads JSON written without a code block, also with a sentence after it;
  - finds the right object by its keys (the report: removed / corrected / unresolved; the fact sheet: person / facts / verdict);
  - removes leftover header lines and unwraps an article ChatGPT put in a Markdown code block.
- **ChatGPT scripts 3.5.12** (`extension/adapter.js`, `codeBlockMd`): a code block is read as a fenced block with its language and the code itself — without the header or the button. Editor-style blocks keep one line per line.
- **Test page:** the fake ChatGPT page now draws code blocks the way ChatGPT does (header, “Copy code” button, `code.language-json`).

**Checks:**
- **Reproduced first:**
  - the new unit tests fail on the old parsers with exactly the owner's error (“expected null” for the report);
  - the new integration test fails with the old scripts (the read answer has no clean JSON block).
- `tests/unit/safe-bio-writer.test.ts`, 2 new tests:
  - the report is read with the header read in (English and German ChatGPT), from a clean block, with no code block, with a sentence after it, and with the article in a markdown block; each time the article parses, has no leftovers and passes the rewrite guard;
  - an answer with no report is still refused;
  - the research fact sheet is read with the header read in and with braces in the text before it.
- `tests/integration/extension.test.ts`, 2 new tests (standard and units layouts): a fact-check answer with a JSON code block on the fake ChatGPT page is read as a clean block without “Copy code”, and the app reads its report.
- Script version 3.5.11 → 3.5.12 in the manifest, background, content script, `EXPECTED_EXTENSION_VERSION` and the tests that name it.

**For the owner:** update, then **Retry** the failed articles. Finished steps are not repeated; the fact check is asked again in a new chat.

**Not verified here:** live ChatGPT. The header text (“json”, “Copy code”) is taken from ChatGPT's current code blocks; the app also reads the report when the header is different or missing.

**Commands run**
```
npx tsc --noEmit                   # 0 errors
npx vitest run                     # 87 files, 617 tests passed
npx vitest run --config vitest.integration.config.ts tests/integration/extension.test.ts
                                   # 70 passed; 2 failed that also fail on main in this
                                   # environment (no window open; 3 tiles with 5, filmstrip)
npx next build                     # passes
```

## Owner request (2026-12-26): regenerate a step for the selected articles

**What the owner asked:** a screenshot of the Article Queue's selection bar (20 selected: Approve, Retry, Cancel, Delete) with “add a regenerate option for a step here”.

**What was built:**
- **Regenerate step…** in the selection bar (Article Queue, Article History and a campaign's article list). It opens a window (`src/components/regenerate-steps.tsx`):
  - **Step:** every step the selected articles' writers can regenerate, each with how many of the articles have reached it and how many failed there. The step most of them failed at is chosen first;
  - the step's description, the steps that run again (this one and those that depend on it), and how many articles will be regenerated or skipped, and why;
  - the confirm button names the number of articles that will be regenerated.
- **Server:**
  - `regenerableSteps(ids)` in `src/lib/tasks/actions.ts` (route `POST /api/tasks/bulk/steps`);
  - `regenerateFromQueue(taskId, stageKey)`: the article page's `regenerateStage`, only for a step the writer can regenerate and that has run (finished, failed or skipped), as the Stages tab offers it;
  - `POST /api/tasks/bulk` gets the action `regenerate` with `stageKey`. Each article is handled on its own; the reasons for skipped ones come back and are shown once each, with a count.

**Checks:**
- `tests/unit/bulk-regenerate.test.ts` (new), on the real engine with scripted ChatGPT:
  - a Celebrity and a Tigram article run to the WordPress step, and a third waits unstarted;
  - the step list counts them right (Internal links: 3 have it, 2 ready); steps that run once (the duplicate check, the WordPress draft) are not offered;
  - regenerating Internal links on one article keeps the earlier result as a revision, runs the step again and the article settles again;
  - a step the writer does not have, a step that cannot be regenerated and a step not reached yet are refused with their reasons; the other articles are not touched.
- **In Chromium** (6 articles of 3 writers selected): the window lists the steps with their counts; “Regenerate for 2 articles” regenerated 2 and the message listed the 4 skipped, with reasons. No console errors.

**Commands run**
```
npx tsc --noEmit                   # 0 errors
npx vitest run                     # 88 files, 618 tests passed
npx next build                     # passes
```

## Owner request (2026-12-26): three celebrity writers that add their own analysis

**What the owner asked:** “Celebrity Article Writer and Celebrity 2 Article Writer — combine them and add 2–4 celebrity writers with different methods. In all of them ChatGPT should not only use what Google says but do its own analysis and add something of its own. Make strong writers.” Then: “make 3”.

**What was built** (`src/modules/celebrity-pro/`, `src/worker/pipelines/celebrity-pro.ts`, keys in `src/lib/writers/celebrity-pro.ts`):
- **Same frame as Celebrity 2:** the Celebrity writer's title step, the Celebrity category, its photo search, link check, humanizer, assembly, SEO check, quality gate and WordPress steps.
- **One shape for the article:** the Celebrity 2 format, read by the same parser (SEO lines, title, introduction, quick answer, Family Profile table, sections, conclusion, five FAQs after it).
- **What all three add (prompt rules shared by the three):**
  - every section ends with 1–3 sentences of analysis, and each writer adds an analysis section;
  - analysis interprets the facts and never adds facts; it is written as a reading of the public record;
  - generic praise is cut; popular wrong claims are pointed out;
  - accuracy rules: a source for every fact, "not publicly known" instead of guesses, net worth only as a named outlet's estimate, quotes word for word, no bio or net-worth sites;
  - privacy rules for relatives and children; prose without lists; AI phrases avoided.
- **Celebrity Insight Writer** (`RESEARCH` → `ARTICLE`): research notes (identity, verified facts with sources, disputed, not public, what other pages get wrong, angles for analysis, reader questions); then the article from those notes, with an “Our Analysis: …” section.
- **Celebrity Story Writer** (`TIMELINE` → `ARTICLE`): a dated timeline (a source per event, ★ turning points, key people, quotes, gaps, the arc); then the life in 4–6 chapters, each turning point explained, with a “What … Story Tells Us” section.
- **Celebrity Editor Writer** (`DRAFT` → `EDIT`): a complete researched draft; then a senior editor's pass that checks the facts against the sources, removes what it cannot confirm, fills gaps, adds analysis and an “Our Take” section and cuts filler. The editor's version is the article; the draft is kept as its step's output.
- **The app checks:**
  - a research answer under 400 characters or without sources is asked again;
  - an article not in the format (no Family Profile table, no FAQs, under 400 words) is asked again;
  - a missing analysis section is a note, not a failure.
- **Six new prompts** (seeded at start, editable in Prompt Manager under each writer). The research notes, the timeline and the draft reach the next prompt as `{{research_notes}}`, `{{timeline}}` and `{{draft}}`; Preview Prompts labels them as available later.
- **Registered everywhere:**
  - writer lists, short names (Insight, Story, Editor), person writers, the Celebrity category, the Family Profile table (required), five FAQs and a 1,100–2,100-word range;
  - the no-lists check, ChatGPT's order (FAQs after the conclusion), and the Celebrity writer's titles and photo prompts;
  - import names (“insight”, “celebrity story”, …), workflow types (INSIGHT, STORY, EDITOR), the queue filter, campaigns, Productivity, Prompt Manager and the help assistant.
- **Small fixes found on the way:**
  - the Bulk Campaigns preview counted only Celebrity, Celebrity 2 and Tigram rows (Safe Bio rows showed nowhere): it now shows one count per writer with ready rows;
  - Prompt Manager listed the owner's writers between the built-in ones: now built-in writers, then the owner's, then the shared steps;
  - “Use as a start” on the Writers page is shown only for the writers a new writer can start from (Celebrity, Celebrity 2, Tigram); on Safe Bio it silently started an empty writer.

**Checks:**
- `tests/unit/celebrity-pro-writers.test.ts` (new, real engine with scripted ChatGPT, the real Celebrity 2 answer as the article):
  - **Insight:** prompts in order (titles, research, article, then the photo search); the article prompt carries the research notes and the analysis rules with nothing unfilled; Family Profile, five FAQs, the analysis section before the conclusion and the FAQs after it; Celebrity category.
  - **Story:** on a German website (Prominente, German prompts and headings); a research answer without sources is refused and asked again; the timeline reaches the article prompt.
  - **Editor:** the editor gets the draft; the final article is the editor's version; the draft gives no analysis note; without an analysis section the article is written with the note.
  - the parser and research checks;
  - the writers in every writer list, import names, workflow types and rules.
- Updated 4 tests that list the writers or count the prompts (21 → 27 prompts).
- **In Chromium:**
  - the Writers page shows the three with their steps; Single Article and Prompt Manager list them;
  - Preview Prompts renders all their steps with nothing missing (the research, timeline and draft shown as available later);
  - no console errors.

**Not verified here:** live ChatGPT answers to these prompts, and how Google ranks articles written this way.

**Commands run**
```
npx tsc --noEmit                   # 0 errors
npx vitest run                     # 89 files, 623 tests passed
npx next build                     # passes
```

## Owner request (2026-12-27): Keywords — a keyword library with suggestions per website

**What the owner asked:** “Add an option named Keywords. All keywords in it: the ones I used before fetched, and the ones I add myself, in my format (Primary Keyword, Secondary Keywords, Title, Related Details). When I write an article for a website, there should be an option to suggest keywords from the keyword database: random keywords, as many as I select, and next time on that website a keyword already used there is not suggested again.”

**What was built:**
- **Data:** a `KeywordEntry` table (migration `20261227120000_keyword_library`: one new table, nothing existing changes): keyword, secondary keywords, title, related details, source (added by the owner / from earlier articles), and `removedAt`.
- **Which websites use a keyword is not stored:** it is read live, so it is always current. Used means:
  - an article on that website that is not cancelled;
  - a keyword in its workflow (not skipped);
  - a campaign line waiting to be written there;
  - a published post of it (a link target with that keyword).
  - A deleted article frees its keyword, as in the duplicate checks.
- **Keywords used before** (`syncKeywordHistory`): articles, campaign lines and workflow keywords not in the library yet are added. This happens when the page opens and before suggestions; the most complete version is taken (with secondary keywords and a title). Entries already in the library are never changed.
- **Adding** (`addKeywords`):
  - the campaign parser now reads a **Related Details** column, also as the 4th field of `keyword | secondary | title | details` lines;
  - the owner's sheet is pasted as it is; empty entries in the secondary list are dropped;
  - a keyword pasted again keeps one entry (new title and details, secondary keywords merged);
  - up to 20,000 lines at once; more than 30 secondary keywords keeps the first 30, with a note.
- **Suggestions** (`suggestKeywords`): random keywords (Fisher–Yates) not used on the website and not already in the keyword box, as many as asked, with how many are available.
- **Removing** hides a keyword for good (it is not fetched back from the articles); pasting it again brings it back.
- **Keywords page** (menu → Articles → Keywords; Ctrl+K “Add or suggest keywords”):
  - **Add keywords:** paste or load a file;
  - **Suggest for a website:** the suggestions open in a new Bulk Campaign;
  - **The list:** search, a website filter (“Not used on …”, “Used there”, “All” with counts), the websites each keyword is used on, its source, and remove.
- **Suggest from Keywords** button (`src/components/suggest-keywords.tsx`) in Bulk Campaigns, Single Article (“Suggest a keyword”: keyword, secondary keywords and title filled in) and Workflow → Add keywords:
  - choose how many; tick or untick; “Shuffle again”;
  - the keywords go into the box in the owner's sheet format (or the box's own line format); another CSV format is replaced only after the owner agrees.
- **Bulk Campaigns:** the Related Details column no longer shows “Ignored unknown column”; it is kept as the line's notes.

**Checks:**
- `tests/unit/keyword-library.test.ts` (new, 4 tests):
  - fetching an earlier article's keyword (once);
  - the owner's sheet with Related Details and empty secondary entries;
  - merging a pasted-again keyword; search by related details;
  - suggestions for a website, with a fixed random sequence: never a keyword used there by an article, a workflow keyword or a published post; a cancelled article does not count; keywords already in the box are left out; another website gets all;
  - a campaign created from the sheet keeps Related Details as notes, and its keyword is then not suggested for that website;
  - removing hides for good, and pasting again brings it back;
  - the keyword-box formats round-trip through the campaign parser.
- **In Chromium:**
  - the Keywords page fetched 22 keywords of earlier articles and added the owner's 7 sheet lines;
  - the website filter shows the counts;
  - Bulk Campaigns' Suggest put 3 unused keywords into the box in the sheet format and the preview read 3 lines;
  - Single Article's Suggest filled in an unused keyword;
  - no console errors.
- `prisma migrate diff` from the migrations to the schema: empty.

**Commands run**
```
npx tsc --noEmit                   # 0 errors
npx vitest run                     # 90 files, 627 tests passed
npx next build                     # passes
```

## Owner request (2026-12-27): Plugins — install and activate a plugin from a link, on one website or many

**What the owner asked:** “Add an option to install plugins on a site: I put the plugin's link in the tool and it installs it, with activation. A bulk option too.”

**What was built:**
- **Data:** a `PluginInstall` table (migration `20261227160000_plugin_installs`: one new table, nothing existing changes). One row per website per install, a batch id for many websites.
- **The link** (`src/wordpress/plugins.ts`, `parsePluginLink`): a wordpress.org plugin page (any language), a wordpress.org download link, the plugin's name (`rank-math`), or any http(s) link to a ZIP. Dropbox (`dl=1`) and Google Drive (download link, its “can't scan” page followed once) share links are turned into downloads. Other schemes are refused.
- **Check before installing** (`checkPluginLink`):
  - **wordpress.org:** the plugin is looked up on api.wordpress.org (name, version, author, requirements); an unknown plugin is refused.
  - **ZIP:**
    - downloaded through the app's safe fetcher (no private addresses, at most 64 MB);
    - it must be a ZIP whose top level or one folder down has a PHP file with a `Plugin Name:` header, as WordPress reads it (`readZipPlugin`, a small ZIP reader, no new dependency);
    - refused: a theme, file names leaving the folder, unpacked size over 300 MB, a web page instead of the file;
    - kept in `data/plugins/<sha256>.zip`, so every website gets exactly the checked file.
- **Install** (control job `wp.install-plugin`, `src/wordpress/plugin-install.ts`), with each website's own WordPress session (`withWordPressSession`, saved sign-in when needed):
  - the account must have `install_plugins`;
  - **wordpress.org:** `POST /wp/v2/plugins {slug, status}` (WordPress downloads it itself). “folder_exists”: the installed plugin is left as it is and activated if asked;
  - **ZIP:** WordPress's own **Upload Plugin** form (its form key), in the WordPress client (`WpClient.uploadPluginZip`), so only the client talks to WordPress. When the plugin is installed, WordPress's “Replace current with uploaded” is followed only with **Replace an installed copy**;
  - **WordPress's plugin list confirms** the plugin and its version after the upload, then it is activated (`POST /wp/v2/plugins/<id> {status: active}`). An activation error leaves the plugin installed and says WordPress's reason;
  - plugin calls read WordPress's error codes on status 500 (`codedErrors`) instead of treating them as passing errors;
  - each result (active / installed / failed with WordPress's message) is stored on the row, logged and audited (link, SHA-256, websites).
- **Plugins page** (menu → Websites → Plugins; Ctrl+K “Install a plugin”):
  1. **The plugin:** the link, **Check**, the plugin's details, “Activate after installing” (on) and “Replace an installed copy” (off).
  2. **The websites:** checkboxes with sign-in state and **Select all**, then “Install on N websites”. A confirmation names the plugin and the websites and warns that a plugin runs code on the website.
  3. **Installs:** each website's result, refreshed while installs run, with **Retry** per row and **Retry failed installs**.

**Checks:**
- `tests/unit/plugins.test.ts` (new):
  - link forms (wordpress.org pages, download links, names, Dropbox, Drive; refused schemes and non-plugin wordpress.org pages);
  - ZIPs stored and packed, a single-file plugin, and the refusals (theme, no plugin header, file names leaving the folder, not a ZIP).
- `tests/integration/plugin-install.test.ts` (new): two fake WordPress websites with a real browser session:
  - a wordpress.org plugin on both at once, installed and activated; again: left as it is;
  - a ZIP link checked (name, version, author, requirements, SHA-256), uploaded through Upload Plugin, confirmed and activated;
  - not replaced without “Replace”; replaced with it (1.2.0 → 1.3.0);
  - an activation error kept as “installed” with WordPress's reason;
  - a website with uploads switched off fails with that reason, also on Retry;
  - a link to a web page and an unknown wordpress.org plugin are refused.
- **The fake WordPress** got plugins:
  - the plugin REST routes;
  - the Upload Plugin page and update.php, with “Replace current with uploaded”;
  - `fileMods: false`, and the administrator's install/activate rights.
- WordPress integration tests (drafts, session, post updates, workflow publishing, auto-login, plugins): 6 files, 50 tests passed.
- **Existing safety tests kept:**
  - “only the WordPress client sends requests to WordPress”: the upload is in the client;
  - the quick-search test: the new action does not answer “website”, “WordPress” or “bulk”.
- **In Chromium:**
  - a web page link is refused with the reason;
  - the wordpress.org link showed Classic Editor 1.7.0 with its requirements;
  - Select all, confirm and 4 installs queued with their state; no console errors (only the expected 400 of the refused link).
- `prisma migrate diff` (migrations vs schema): empty.

**Not verified here:** a real WordPress website (only the fake); Google Drive's “can't scan” page for large files.

**Commands run**
```
npx tsc --noEmit                   # 0 errors
npx vitest run                     # 91 files, 630 tests passed
npx vitest run --config vitest.integration.config.ts <6 WordPress files>   # 50 passed
npx next build                     # passes
```

## Owner report (2026-12-28): German keywords suggested for an English website — strict language and type

**What the owner saw:** “Suggest keywords from your library” for an English website (Fuzzcrust) offered “Christa Müller”, used on the German website Promizeiten. The owner asked: “German apart, Tigram apart, Celebrity apart”. Then: “make the keyword filter very strong, no mistakes in the filtering, even if ChatGPT is used.”

**What was built:**
- **Two new facts per keyword:** language (`en` | `de`) and type (`PERSON`: the celebrity writers | `GENERAL`: Tigram), each with where it came from:
  - `OWNER`: set by the owner (the Add form's choice, a Language or Writer column, or **Set as**);
  - `USAGE`: the keyword's own articles, campaign lines or workflow keywords agree on the website's language and on the writer;
  - `CHATGPT`: confirmed by ChatGPT;
  - `GUESS`: worked out from the words (German words or letters; the app's keyword router; “Who is …” titles);
  - `UNSURE`: ChatGPT could not tell.
  - Migration `20261228120000_keyword_language_kind`: new nullable columns only; the app fills them.
- **ChatGPT checks** (`requestKeywordChecks` / `applyKeywordChecks`):
  - keywords whose language or type is only a guess are sent to ChatGPT in batches of 100, at most 10 prompts waiting;
  - each is a new chat, an app prompt with no article (`createAppChatGPTRequest`, stage `KEYWORD_CHECK`);
  - the answer, one line per keyword (`<n> | EN/DE/UNSURE | PERSON/TOPIC/UNSURE`), replaces guesses only, never the owner's choice or what the articles say;
  - “UNSURE” marks the keyword for the owner;
  - a failed check, or an answer without readable lines, is asked again;
  - a guess is replaced as soon as the keyword's own articles show its language or writer.
- **Suggestions:**
  - only keywords in the website's language, of the chosen type (Celebrity / Tigram / Both; the window starts on the writer's type), and **confirmed**;
  - the window says how many are not suggested yet (being checked or unsure).
- **Keywords page:**
  - filters by language, type and check state (confirmed / ChatGPT is checking / unsure);
  - chips on each keyword (English / German, Celebrity / Tigram, “checking…”, “unsure: set it”);
  - a line with how many are being checked or unsure;
  - **Set as: English / German / Celebrity / Tigram** for selected keywords;
  - the Add form's Language and Type choices (default: ChatGPT checks).

**Checks:**
- `tests/unit/keyword-library.test.ts` (6 tests, 2 new):
  - a keyword written on the German website is German even with an English title;
  - German sheets, an English Tigram keyword and Language/Writer columns are read;
  - English websites never get a German keyword; Celebrity and Tigram stay apart;
  - guesses wait for ChatGPT (answered through the same job bridge the extension uses) and are not suggested before;
  - “UNSURE” is never suggested until the owner sets it;
  - older keywords get their language and type;
  - the check prompt and answer parsing; a check without readable lines is asked again.
- **In Chromium:**
  - the Keywords page showed 11 keywords being checked and the filters;
  - the Suggest window for an English website showed only the 9 confirmed English celebrity keywords and said that 13 wait for their check;
  - no console errors.
- `prisma migrate diff` (migrations vs schema): empty.

**Not verified here:** live ChatGPT answers to the check prompt.

**Commands run**
```
npx tsc --noEmit                   # 0 errors
npx vitest run                     # 91 files, 632 tests passed
npx next build                     # passes
```

## Owner report (2026-12-28): Article Queue filters take time to update

**What the owner saw:** on the Article Queue (about 1,400 articles), every filter took a while before its articles showed.

**Cause:**
- **Server:** each article's row holds its text (research notes, outputs, article HTML) before columns such as `updatedAt`, `seoScore`, `seoTitle`, `campaignId` and `source`. SQLite stores long text in overflow pages, so reading a later column means reading the article's whole text. Sorting by "Recently updated", the search, the History date filter and the campaign filter therefore read every article in full on every request. The page asks again every 3 seconds, too.
- **Page:**
  - a new filter's request could wait behind the previous one;
  - an older answer could arrive last and show the wrong list (also when saved filters were restored on opening the page);
  - the search asked once per letter typed;
  - nothing showed that new rows were coming.

**What was built:**
- **Server:**
  - Migration `20261228140000_task_list_index`: one index `ArticleTask_list_idx` holding every small column the list filters and sorts on (status, updatedAt, createdAt, seoScore, websiteId, moduleKey, campaignId, source, keyword, selectedTitle, seoTitle, id).
  - `listTasks` finds the page's ids and the tab counts in that index alone (`pageIdsSql` / `statusCountsSql`, `INDEXED BY`, parameterized SQL), then reads only the page's rows.
  - The total comes from the tab counts; equal values are ordered by id, so pages never overlap.
  - The search is literal: % and _ are no longer wildcards.
- **Page** (`src/components/task-table.tsx`):
  - a new filter cancels the old request; an answer for filters no longer shown is ignored;
  - a timed refresh never starts while one is on its way;
  - the last 40 lists are kept, so going back to one shows it at once (then it is refreshed);
  - the search is asked for 250 ms after typing pauses (a restored or cleared search at once);
  - after 200 ms of waiting, the old rows are dimmed under a thin moving bar.

**Checks:**
- `tests/unit/task-list.test.ts` (3 tests, new):
  - for 11 filter sets × 9 tabs × 5 sorts × 2 directions × 2 pages (1,980 lists), the rows, totals and tab counts equal the plain Prisma query's;
  - the search is literal;
  - `EXPLAIN QUERY PLAN` shows that the page and count queries use the covering list index only, for every filter and sort.
- **Test copy with 1,508 articles of about 150 KB text each** (production build, a second request each):

  | Filter | Before | After |
  |---|---|---|
  | All | 54 ms | 9 ms |
  | Drafts | 42 ms | 8 ms |
  | Queued | 18 ms | 7 ms |
  | Page 30 | 55 ms | 7 ms |
  | SEO sort | 50 ms | 6 ms |
  | Search | 221 ms | 6 ms |

- **In Chromium:**
  - a tab click showed its rows in 11–28 ms, and 9–17 ms when going back to a tab already seen;
  - typing "keyword 77" sent one request instead of ten;
  - no overlapping timed refreshes;
  - with a 1.5 s delay, the rows dimmed under the bar and came back when the answer arrived;
  - no console errors.
- The database upgrade test (all migrations on an older database) passes.

**Not verified here:** the owner's own database on Windows. The old time grows with the size of the article text; the new one does not.

**Commands run**
```
npx tsc --noEmit                   # 0 errors
npx vitest run                     # 92 files, 635 tests passed
npx next build                     # passes
```

## Owner report (2026-12-28): “The data could not be prepared … database or disk is full” after updating to v3.3.146

**What the owner saw:** after the update to v3.3.146 the app did not start. Log: `Raw query failed. Code: 13. Message: database or disk is full`.

**Cause** (reproduced on a 400 MB test disk with the released code; same error):
- **The failing step:** before applying pending migrations, the app makes a full backup with `VACUUM INTO` into `data\backups`. The drive had less free space than the database's size, so the backup failed.
- **Backups pile up:** every release with a migration adds a full copy, and none is ever removed. There were 4 such releases on 2026-12-27/28.
- **The half-written copy:** the failed backup left a partial database (no manifest.json) that took the drive's last free space. In the reproduction: 85 MB, 0 MB left.

**What was built:**
- `src/lib/backup.ts`:
  - `freeBytes` (fs.statfsSync), `backupBytesNeeded` (database + WAL + 64 MB), `isCompleteSqliteFile` (the SQLite header's page count × page size equals the file size), `backupSpace` (free space, need, backups' total, what to delete), `formatBytes`;
  - `createBackup` removes its own partial files when `VACUUM INTO` fails, and turns a full drive into `BackupSpaceError` with free space, need and the backups' size;
  - `removeIncompleteBackups` removes the partial database files of backup folders without manifest.json (written last by every backup since 2026-10-15) whose database is not whole, older than 2 minutes. A finished backup, a whole database, a backup being made, or another file in the folder is never removed;
  - `deleteBackup(name)`: only a listed backup, through `safeJoin`.
- `scripts/migrate.ts`, `backupBeforeMigrating`:
  1. remove unfinished backups;
  2. make the backup when it fits;
  3. without room, migrations that only add (`isAdditiveMigration`: only CREATE TABLE, CREATE INDEX, ALTER TABLE ADD COLUMN) run without a backup, when at least 64 MB is free for the update itself;
  4. otherwise stop: “Not enough free space for the backup … Nothing was changed.”
- `desktop/main.cjs`: when preparing fails for lack of space, the window's title is “Not enough free space on the drive.”, with a button **Open the backups folder**. Any other preparing failure gets **Open the data folder**.
- `src/lib/health.ts`: a banner when the drive is almost full (less than 1 GB, or less than the next backup needs), with the backups' size and a link to Recovery. The disk is checked at most once a minute.
- **Recovery → Local backups:**
  - every backup with its date, its kind (before an update / made by you) and size;
  - the total, the drive's free space and the next backup's need;
  - a red line when it does not fit;
  - **Delete** per backup (asks first, names the newest; `POST /api/diagnostics/backup/delete`, audited).
- **Not done (the owner decides):** removing older automatic backups by itself.

**Checks:**
- `tests/unit/backup-space.test.ts` (7 tests, new):
  - whole vs half-written database files;
  - which folders are cleaned and which never are;
  - a backup that hits a full drive removes its partial copy and says what to free;
  - additive vs other migrations, including every table rebuild shipped;
  - before updating: a backup when it fits, additive updates without one, others stop, nothing at all below 64 MB;
  - the banner (once a minute; warning vs danger);
  - deleting a backup, and refusing other names.
- **Reproduction on a real full disk** (tmpfs, 400 MB): a 99 MB database in the v3.3.143 state, one finished backup and a filler file, 82 MB free.
  - The v3.3.146 code failed with the owner's error and left an 85 MB partial backup (0 MB free).
  - The fixed code removed the partial backup (free space back to 82 MB) and logged why there was no backup. It applied the list index; all 1,200 articles were there; `PRAGMA quick_check` was ok; the finished backup was kept.
- **In Chromium, on that disk:**
  - the banner showed “The drive with your data is almost full: 81 MB free”, with the backups' size;
  - Recovery listed the backup (date, “before an update”, 99 MB), the red line and Delete;
  - Delete asked (naming the newest backup), deleted it and said “99 MB freed”;
  - no console errors.

**Not verified here:** the owner's own drive (its size and what fills it).

**Commands run**
```
npx tsc --noEmit                   # 0 errors
npx vitest run                     # 93 files, 642 tests passed
npx next build                     # passes
```

## Owner request (2026-12-29): Suggest from Keywords, how many Celebrity and how many Tigram

**What the owner asked** (screenshot of the Suggest window's How many / Celebrity / Tigram / Both row): an option to choose how many Tigram and how many Celebrity keywords.

**What was built:**
- `src/lib/keywords/library.ts`, `suggestKeywords`:
  - new optional `mix: { PERSON, GENERAL }` (0–500 each, 1–500 in total), used with `kind: 'ANY'`;
  - that many of each type, each a fair random pick, Celebrity first, then Tigram; fewer when fewer are unused;
  - every answer now has `byKind`: the unused keywords of each type for the website, whatever type is chosen;
  - the `SuggestResult` type is exported for the window.
- `src/components/suggest-keywords.tsx`:
  - with **Both** (not in Single Article), **How many** becomes two fields, **Celebrity** and **Tigram**; a line says the total;
  - each type button shows its number of unused keywords;
  - a warning names a type with fewer unused keywords than asked;
  - each suggestion shows its type with Both;
  - the list updates 350 ms after typing (a type button at once), and an older answer never replaces a newer one;
  - the split is remembered in the browser (`bas:keyword-mix`); zero in total disables Shuffle and says to choose at least one.
- Keywords page: the Type choice has **Both (how many of each)**.

**Checks:**
- `tests/unit/keyword-library.test.ts`: the split (1 + 5 asked with 2 Tigram unused gives Celebrity, Tigram, Tigram), the per-type counts, a split with 0 of one type, the split ignored for one type, and 0 in total refused.
- **In Chromium** (dev server, an English website, 30 celebrity, 8 Tigram and 1 German keyword):
  - the buttons showed Celebrity 30, Tigram 8, Both 38 (the German keyword not counted);
  - Both opened with 5 / 5; 7 and 3 gave 7 celebrity, then 3 Tigram, and “Add 10 keywords”;
  - 12 Tigram gave the warning “Only 8 unused tigram keywords for this website, not 12” and “Add 15 keywords”;
  - 0 and 0 disabled Shuffle with “Choose at least one keyword.”;
  - typing 7 then 3 quickly sent one request;
  - the window reopened from the Keywords page's “Both” with the last split (6 / 2);
  - after the fields were narrowed, the row fits on one line in light and dark mode;
  - no console errors.

**Commands run**
```
npx tsc --noEmit                   # 0 errors
npx vitest run                     # 93 files, 642 tests passed
npx next build                     # passes
```

## Owner decision (2026-12-29): keep the newest 3 automatic backups

**Asked:** “Should the app delete older automatic backups by itself, keeping the newest 3?” **Answer:** “Yes keep newest 3”.

**Found while building it (a bug from the v3.3.149 change):** `listBackups` listed every folder in `data\backups`. That included `deleted-articles` (reports of deleted articles) and `migrations` (what undoes an older update).
- Recovery → Local backups showed both as “unfinished” backups, each with a Delete button. That button would have deleted their files.
- `removeIncompleteBackups` touched no file in them: it removes only `app.db` and its journal files, which they never have. But it would have named them as “removed” in the start log at every start.

**What was built:**
- `src/lib/backup.ts`:
  - a backup is a folder named `<time>-<reason>`, as since backups exist, or one with a manifest.json; other folders are never listed, cleaned or deleted;
  - `removeIncompleteBackups` names a folder only when it removed something;
  - `pruneAutomaticBackups(keep = 3)`: of the finished `pre-migrate` backups (newest first by manifest time), those after the newest `keep` are removed. The newest always stays. Backups the owner made (`dashboard`, `manual`), unfinished ones and copies under another name are never removed;
  - `automaticBackupsBeyond(keep)`: what that would free.
- `scripts/migrate.ts`:
  - `tidyBackups()` at every start: unfinished backups, then the automatic ones beyond the newest 3, each named in the log;
  - before an update: with no room, the oldest of the 3 is removed first only when that makes the new backup fit; after the new backup, the automatic ones beyond the newest 3 go.
- **Recovery page:** the backups text says the newest 3 automatic backups are kept and the owner's own stay.

**Checks:**
- `tests/unit/backup-space.test.ts`, 3 new tests:
  - the other folders: never listed, cleaned or deleted; a renamed copy of a backup is never removed; the newest automatic backup always stays;
  - every start: of 5 automatic backups the newest 3 stay; the owner's `dashboard` and `manual` backups and a backup being made stay; the log line; nothing at the next start;
  - before an update, on a simulated drive whose free space follows the backups folder:
    - with room, the new backup is one of the 3;
    - without room, the oldest goes first when that is enough;
    - when that is not enough, nothing is removed and an additive update runs without a backup.
- **A real disk** (tmpfs, 700 MB): the v3.3.143-state database (99 MB), 5 automatic backups (99 MB each), one owner backup, `deleted-articles` and `migrations` with a file each, 103 MB free.
  - One start removed the 2 oldest automatic backups (199 MB), made the new backup, then removed the next oldest (99 MB), and applied the update.
  - Left: 3 automatic backups (2 old ones and the new one) and the owner's backup; both other folders with their files; 302 MB free.
- **Chromium, Recovery on that disk:** “Local backups (4, 299 MB)”, the 4 backups only (no “unfinished” rows), the new text; no console errors.

**Commands run**
```
npx tsc --noEmit                   # 0 errors
npx vitest run                     # 93 files, 645 tests passed
npx next build                     # passes
```

## Owner report (2026-12-29): Safe Bio research answers “the six web searches were not completed”, and the articles stop

**Reported (two screenshots, only in the Safe Bio Writer):**
- Many articles stop in **Needs review** at RESEARCH_DOSSIER (Tashera Simmons on Shellmagazine): “ChatGPT's research verdict: SKIP — Temporary editorial hold because the required six web searches and original source-page verification were not completed”, “Only 0 reliable source website(s)”, “Nothing new”.
- An article written anyway (Fred Levy) got ChatGPT's “Editorial notice: The supplied fact sheet contains no verified facts or source URLs”, not an article.

**Causes found:**
1. The app only asked in the prompt text to “search the web now”. ChatGPT answered without searching, from no sources at all.
2. Retry read the same saved research answer again (the prompt was unchanged, so the saved answer was reused), so the article stopped again with the same reasons.
3. “Approve despite review reasons” let an article be written from a fact sheet with no fact at all.

**Checked in ChatGPT's current public code (its JavaScript, read with curl; no live ChatGPT here):**
- On its home page ChatGPT reads `?hints=search` (or `system_hints`) when it is the only parameter, and opens the new chat with the **Web search** tool selected (the composer label “Web search”).
- The selected tool is shown as a chip under the message box with a “Remove Web search” button, not as text in the box.

**What was built:**
- **Research opens its own new chat with Web search switched on.** A new `webSearch` option of `askChatGPT` → the job (`webSearch`) → the desktop app's ChatGPT tabs and the Chrome extension open `https://chatgpt.com/?hints=search` for that new chat.
  - The owner's own start page (a custom GPT) is kept as it is: ChatGPT reads the hint only on its home page.
  - A new chat's address may now carry parameters (`NEW_CHAT_URL`), for the navigation and the page-ready check.
  - The research chat is a side chat: the titles and the article start a new plain chat (they get the whole checked fact sheet in their prompts). ChatGPT keeps a chosen tool for the next message of a chat, so writing there would also have run with Web search.
  - A finished research also forgets a chat saved by an earlier research (articles that stopped before this change had their research chat saved as the article's chat, with the old empty answer in it).
- **ChatGPT scripts 3.5.13:** an empty message box is no longer “cleared” before typing (a delete in an empty box can remove the tool chip under it). For research, the article's status line says whether the Web search chip was seen.
- **Research prompt v2** (uncustomized v1 prompts are upgraded; an edited prompt is kept): “Use your web search tool now…”; when ChatGPT cannot search, it answers with `"searches_run": 0` and no facts instead of a verdict; the fact sheet says how many searches were run.
- **An answer without a search is asked again by itself** (`noWebSearch` in `dossier.ts`):
  - `"searches_run": 0`;
  - or the answer says it did not or could not search (with fewer than 3 sourced facts), the owner's “searches … were not completed” included;
  - or an answer without `searches_run` (an edited prompt) without any source address.
  - A real search that found little is not this: it still stops for the owner as before.
  - The answer is put aside (REJECTED, “No web search: …”) and the research is sent again in a new Web search chat, up to Settings → Workflow & throughput → Automatic retries per stage (2: 3 tries). Then the article fails with what to check in ChatGPT (+ → Web search; ChatGPT Settings → Personalization; the plan) and Retry.
- **Retry on a research stop researches again:** the saved research answer is kept as history (SUPERSEDED) and a new one is asked. “Approve despite review reasons…” still writes from the research shown.
- **No article from nothing:** a research without one sourced fact is the first stop (“The research has no fact with a source, so there is nothing to write the article from.”). “Approve despite review reasons” refuses it, also for stops written before this change (“Only 0 reliable source website(s)”), and says to press Retry.

**Checks:**
- `tests/unit/safe-bio-writer.test.ts`, 7 new tests:
  - the no-search check: the owner's answer, `searches_run` 0, “I cannot browse”, no source at all; never a normal answer, a search that found nothing reliable, or a sourced answer that could not open two pages;
  - no sourced fact: the first stop, marked as nothing to write from;
  - end to end: a no-search answer is asked again in a new Web search chat, and the article goes on; the titles start a plain new chat;
  - ChatGPT never searches: 3 tries, then Failed with what to check; Retry researches again and the article goes on;
  - no sourced fact (Fred Levy): Needs review, “Approve despite” refused, no article prompt; Retry researches again (the old answer SUPERSEDED), and the titles start a new chat although an old research chat was saved;
  - an old “Only 0 reliable source website(s)” stop cannot be written anyway either;
  - the v1 research prompt is upgraded; an edited one is kept.
- `tests/unit/desktop-agent.test.ts`, 3 new tests: research opens `chatgpt.com/?hints=search`, the page that dropped the parameter is accepted, the next prompt opens the plain new chat; a custom GPT start page is kept; the extension has the same code.
- `tests/integration/extension.test.ts`, 1 new test with the Chrome extension and the fake ChatGPT page. The fake now reads `?hints=search` like ChatGPT: it shows a Web search chip and drops the parameter. The research prompt is typed and sent with the chip still selected; the plain prompt after it opens a new chat without it.
- **Chromium with the Chrome extension** (`tests/integration/extension.test.ts`, 73 tests: the whole file in 23 minutes, then the failures and the new test again):
  - the new test and every ChatGPT typing, sending and answer test pass;
  - two tests fail the same way on `main` without this change (checked by running them on bd8b725): the Search Console request with no window open (times out) and the filmstrip photo viewer (2 of 5 photos). They are not touched by this change and are left for a separate fix.
- No live ChatGPT here: chatgpt.com shows Cloudflare's check to the headless browser, and getting around it is not allowed. The `?hints=search` behaviour was read in ChatGPT's current JavaScript.

**Commands run**
```
npx tsc --noEmit                   # 0 errors
npx vitest run                     # 93 files, 655 tests passed
npx next build                     # passes
npx vitest run --config vitest.integration.config.ts tests/integration/extension.test.ts   # 71 passed, 2 failing on main too
```

## Owner request (2026-12-29): the Article Queue like the owner's mockup (New UI)

**Asked:** a macOS-style mockup of the Article Queue (toolbar with All | Running | Needs You | Drafts, four cards, a list with each article's step, a panel with the chosen article), then “Build mockup layout”.

**What was built (New UI only; Legacy keeps its list exactly as before):**
- **The board** (`src/components/queue-board.tsx`), shown by `QueueViews` when the look is New UI (`useLook()` in `look-switch.tsx`; only the active look's view is mounted):
  - **Toolbar:** title with live counts (and a note when the worker is not running or ChatGPT is slowed down), All | Running | Needs You | Drafts, search, a filter menu (other states with counts, website, writer incl. custom and retired, sort, Clear filters) and + (new single article).
  - **Four cards:** Running (ChatGPT tabs busy, queued), Needs you (the largest kinds), Drafts today (WordPress drafts since local midnight and their average time from start to draft), Indexed this week (Workflow keywords INDEXED in 7 days, requests waiting; “Set up Search Console” without a key). A card shows its articles.
  - **The list:** article (title, keyword or where it came from: “Bulk campaign · line 9”), website, writer, step (“Images 8 / 17”, “Draft #5616”, “Waiting for a slot” / “Starts 21:30”) with a bar, status with a coloured dot, updated. Arrow keys, Enter, Space; double-click opens the article. Bulk Approve / Retry / Regenerate step / Cancel / Delete as in Legacy.
  - **The panel:** photo (an uploaded one first, then the found photos, then the rendered featured image), title, website · writer · language · country, words, SEO / Rank Math, photos (count and source), time so far / time taken, “What to do”, every step with its time, the current step's message, and the usual time of steps still to come (median of this computer's last 40 finished runs; none below 3). Retry / Resume / Cancel / WordPress and Open Article. On a narrow window it is a sheet over the list.
  - Columns hide by the list's own width (container queries), so it fits 1280 px with the panel and a phone without it.
- **Side menu (New UI):** the number of articles that need you on Article Queue (orange; grey with the unfinished ones otherwise), the websites with their article counts (a click filters the queue; the first 6), and ChatGPT · Search Console · Worker with a coloured dot, each linking where it is fixed (`shell-status.tsx`, `/api/shell`, every 15 s while visible).
- **Data (`src/lib/tasks/board.ts`, `board-view.ts`):** `GET /api/tasks/summary`, `GET /api/tasks/:id/glance` (no article text), `GET /api/shell`; `/api/tasks?view=board` adds each row's step and source line, and the list has a Needs You group (approvals, reviews, sign-in/pause, failed). Nothing is made up: every number is counted from the app's own records.

**Speed (2,000-article database, 22,750 steps):** the list in board view 7.6 ms for 20 rows (24 ms for 100), the cards 3 ms, the side menu 1.3 ms, the panel 1.7 ms.

**Checks:**
- `tests/unit/queue-board.test.ts` (13 tests): status labels and dots; the step (skipped steps count as done); the Step column texts; the time texts; the Needs-you counts and line; photos (the rendered image is not counted; an upload is shown first); the source line; the board rows' step and source line; the Needs You tab and its count; the cards (only drafts made in the period count); the side menu; the panel (steps, message, estimates only for steps to come, from 3 runs elsewhere); the endpoints (404 for an unknown article, 403 for a request not addressed to this computer).
- `tests/unit/task-list.test.ts`: the Needs You tab is checked against the plain query for every filter, sort and page, like the other tabs.
- In Chromium (production build, demo data): every tab, card, search, filter, website link, keyboard selection, double-click, the sheet at 1100 px, a phone at 390 px, dark mode, and the New UI ↔ Legacy switch both ways (Legacy shows its unchanged list and no side-menu additions); no page or console error.

**Commands run**
```
npx tsc --noEmit                   # 0 errors
npx vitest run                     # 94 files, 668 tests passed
npx next build                     # passes
```

## Owner request (2026-12-29): “app ko thora fast bana or little bits animations bhi add krde”

**Measured first** (production build, a demo database grown to 2,000 articles, 22,750 steps, 10,250 queue jobs, 9,000 audit lines, 4,000 site posts; 240 MB):
- Server time of every page: 4–72 ms (the Overview the slowest; the article page 39–53 ms). Every data request a page makes: under 60 ms, except the image-template preview (an image is drawn, 356 ms) and the keyword library (123 ms).
- A click through every page in Chromium: the page changes in 6–60 ms and its data is loaded in under 0.4 s; with the browser's CPU 6 times slower, under 0.2 s and 1 s. Main-thread blocking: 0–210 ms.
- Scrolling with and without the New UI's blurred bars: 60 frames per second either way (CPU 4× slower).
- Background pre-loads of article links: 4 ms each and 0.2 kB (no page is rendered), so they are not a cost.
- The dashboard server's memory setting (`--max-semi-space-size=2`, owner request 2026-11-12 for less RAM): about 7% slower than Node's default on 300 mixed requests; kept for the RAM it saves.
- Startup: preparing the data 0.7 s (no migration to run), the dashboard server answers after 1.5 s, the first Overview in 85 ms.
- Timers on 12 parts of the app keep asking while the window is hidden: about 1 s of server work per minute; left as they are.

**So the app is fast; what felt slow was the wait after a click.** A click showed nothing until the next page was ready, which on a busy PC (ChatGPT tabs, the worker) took long enough to feel stuck.

**What was built:**
- **A click answers at once, in both looks** (`src/components/nav-progress.tsx`): a click on a link of the app (or a page opened from code: the top search, an article opened from the queue board) marks that page in the side menu straight away; the page shown stays until the new one is ready (nothing goes blank). A thin line at the top appears only when it takes longer than 120 ms (indigo in Legacy, blue in the New UI) and completes when the page is shown. Another site, a download, an API address and the same page are not marked; a click that opens nothing is forgotten after 10 s.
- **Small animations, New UI only** (all under `.ui-new`; the keyframes alone sit in the shared part and draw nothing):
  - the new page eases in (before its first paint, so it never flashes; not for a filter on the same page);
  - menus (`menu-pop`), windows (`dialog[open]` and its backdrop), messages (`toast`) and tooltips fade in;
  - buttons give when pressed, cards lift under the mouse, side-menu items press;
  - the Article Queue board: the white highlight slides between All, Running, Needs You and Drafts (measured, follows resizing); changed numbers slide in; new rows fade in; step bars grow; the bulk bar, the panel and the narrow-window sheet ease in;
  - the Article Queue number in the side menu pops when it changes; the green “Worker · running” dot breathes;
  - light and dark mode cross-fade (a view transition; Legacy switches at once).
  - Every animation is at most 260 ms and only moves or fades things (opacity and transform). The existing reduced-motion rule turns them off (Windows: Animation effects off); the repeating dot runs only when motion is on.

**Checks:**
- `tests/unit/nav-progress.test.ts` (5 tests): which links mark a page being opened; the line waits 120 ms fully hidden; a repeating animation only when motion is on; every animation at most 260 ms.
- In Chromium (production build): with the server held back 900 ms the side menu marks the page at once, the old page stays, the line shows after 400 ms and is gone when the page shows; on a quick page change the line never shows (0 of 34 frames); the page eases in only in the New UI and not with reduced motion; the board's highlight slides from All to Needs You and sits exactly under the chosen tab; the filter menu pops in; light/dark cross-fades only in the New UI; Legacy, New UI and reduced motion: no page or console error.

## Owner report (2026-12-30): “upper 4 show krva rha ha lakin ek bhi show nahi ho rha”

The New UI Article Queue with a website chosen (Article Queue · Pairmagazine), tab Needs You: the card said 4 need you, the list was empty.

- **Cause:** the cards, the tab counts and the line under the title came from `/api/tasks/summary`, which counted every website; the list followed the chosen website (and the writer and search filters). The 4 articles were on other websites (one waiting for a WordPress sign-in on Promizeiten, per the banner).
- **Fix:**
  - The list (`listTasks` with `view: 'board'`) now also returns the counts of each kind with its own filters (`buckets`); the cards Running and Needs you, the tab counts and the line under the title use them, so a card never counts an article its tab does not show.
  - `boardSummary` takes the board's filters: “Drafts today” follows the website, writer and search; “Indexed this week” the website (through its workflows). Its `counts` stay for every website (the side menu's number) and say how many are outside the filters. The ChatGPT tabs are shared by all websites, so “ChatGPT tabs busy” stays for all.
  - An empty tab with articles on other websites says so: the card “3 on other websites”, the list **Nothing in “Needs You” on Pairmagazine** · “3 articles are there on other websites.” · **Show all websites** (with a writer or search: **Clear the filters**).
  - Changing the website keeps the last numbers until the new ones come (no flash of “–”).
- **Checks:** `tests/unit/queue-board.test.ts` (+4): for every website (none, one, the other) × writer (any, Tigram) × all 9 tabs, the tab's count is the number of rows the list returns; the owner's case (the chosen site 0, the other 3); the summary follows the website, writer and search; the summary address refuses an over-long website id (400). In Chromium on a copy of the demo data with a second website like the owner's (3 drafts, nothing waiting): Pairmagazine · Needs You shows 0, “3 on other websites” and the button; after **Show all websites**, 3 and the same 3 rows; no console errors.

## Owner request (2026-12-30): “har page ka ui set krde” — every page in the mockup style, batch 1

Asked which style; the owner chose **Full mockup style**: every page in the New UI like the Article Queue mockup, in batches, most-used pages first. Legacy keeps every page exactly as it was.

- **Every page's top bar** (`PageHeader` → `src/components/page-heading.tsx`, CSS after the New UI marker): the same heading, description and buttons in both looks; in the New UI they are drawn as a slim bar under the title bar (17 px title, the buttons on the right), sticky from 768 px wide (on a narrower window it scrolls away). Under the title one line: the page's live counts when it passes `line` (the Overview does), else the description clamped to one line; a click on it (or on the ⓘ when there is a line) shows the full text. Legacy: the new classes have no Legacy CSS, the line is hidden and the ⓘ is `new-only`.
- **Overview (New UI):** the live line, four cards (Running, Needs you, Drafts, Websites; the Article Queue's card, now shared as `src/components/summary-card.tsx`), Recent work as the board's list, System health as a panel beside it, the websites below in the board's table. The Legacy view is rendered as before inside `legacy-only`; the setup card is shared.
- **Article History (New UI):** the Article Queue's board with `mode: 'history'`: tabs All | Drafts | Needs You | Failed, cards All articles / Drafts / Needs you / Failed, newest first, a Created column, **Created from / to** (the date picker) in the filter menu, Export CSV with exactly the board's filters (`exportHref`: the board's query without `view`, `limit`, `offset`), refreshed every 15 s, `?q=` from the top search. Its saved filters, page, page size and chosen article are separate from the Article Queue's (`history-board:*`, `tasks-board-history`). Legacy keeps `TaskTable` as before.
- **Checks:**
  - `tests/unit/page-layout.test.ts` (7 tests): `PageHeader` renders the Legacy classes it always had plus the new ones; with a line, the line and the ⓘ; the line hidden for both looks before the New UI marker; the sticky rule only from 768 px; Overview renders both views; Article History's two views and separate storage; the loading outline's title; Export CSV keeps every filter and drops the paging. `vitest.config.ts` uses React's automatic JSX runtime (as Next.js does) so the test can render components.
  - Full suite: 96 files, 684 tests passed. `npx tsc --noEmit` and `npx next build` passed.
  - In Chromium (production build, a copy of the demo data with a second website): all 35 pages in the New UI load with the bar and no page error; Overview and Article History in New UI light and dark and in Legacy (unchanged), no console error; Article History's cards, tabs and Created column; picking a from-date in the filter menu keeps the menu open, narrows the list and the export link, and the export answers 200 CSV; at 1024 px and 390 px no sideways scrolling; the bar sticks at 800 and 1280 px, not at 390 px.
- Next batches: Single Article, Bulk Campaigns, Keywords; then Websites, Website Control, Plugins, Writers; then Workflow, Calendar, Search Performance, Content Refresh, Update to Latest, Editorial tools; then the remaining pages.

## Owner request (2026-12-30): every page in the mockup style — batch 2 (Bulk Campaigns, a campaign, Keywords, Single Article)

Legacy keeps every page as it was.

- **Shared list-and-panel parts** (`src/components/board-layout.tsx`): `BoardSplit` (the list, and a panel on the right from 1280 px that stays in view), `useRowChoice` (click chooses — on a narrower window it opens —, double-click or Enter opens, arrow keys move), `PanelHead` / `PanelFacts` / `PanelList` / `PanelFoot`, `StatusDot`, `BoardTabs` and `BoardSearch`; the Article Queue's sliding tab strip (`Segmented`) moved here and the queue uses it from here. `SummaryCard` takes `display` for an action card.
- **Bulk Campaigns (New UI):** tabs All / Active (also paused) / Needs You (an article to review, failed, or held by a sign-in or a limit) / Finished (done or cancelled) and a search by name or website in the bar; the live line; cards Active, Needs you, Drafts, Finished; the list with progress and a status dot; the panel with rows, articles, writer, created, the articles by state, **Open campaign**, **Pause / Resume** (the same requests as the campaign page) and **Export CSV**. One request every 10 s feeds both looks; tab, search and chosen campaign are remembered.
- **A campaign (New UI):** the bar has the campaign's name, a line (website, writer, rows, state) and the same buttons as the Legacy card; cards Drafts, Running, Needs you (lines to choose, articles to review or waiting), Failed set the line filter; the progress; the line filters as the tab strip. Legacy renders its header and card exactly as before.
- **Keywords (New UI):** tabs All / Celebrity / Tigram, search, a filter menu (language, check, website, used there), **Suggest** and **Add keywords** (each opens a window with the same form as the Legacy cards: the forms are now one piece used in both); cards Keywords, Not used there (with a website) or Suggest, Being checked, To set; the list with checkboxes and the same bulk buttons; the panel with the keyword's facts, one-click **Set it as** English / German / Celebrity / Tigram (the existing `/api/keywords/info`), related details, secondary keywords, the websites it is used on and **Remove from library** (the same confirmation, naming the keyword). On a narrow window a keyword opens in a window.
- **Keywords' header in Legacy:** its new buttons are New UI only (`PageHeader newOnlyActions` hides the whole buttons area in Legacy, which had none). Checked in Chromium: Legacy no buttons area, New UI 6 buttons.
- **Sticky parts under the bar:** the bar reports its height (`--page-bar`, from its own header, so a page with one header per look measures the one shown); Single Article's Generate column, the Settings menu, the Image Template preview and the list panels stick just under it (`.below-bar`).
- **Checks:**
  - `tests/unit/page-layout.test.ts` (+7, 14 in all): the campaign tabs, needs and line; the campaign search; the keyword check states and line; the action card; the below-the-bar rule and its users; the Legacy trees kept, and the Keywords header without a buttons area in Legacy (`PageHeader newOnlyActions`); one keyword set from the panel leaves the ticks alone.
  - Full suite: 96 files, 691 tests passed. `npx tsc --noEmit` and `npx next build` passed.
  - In Chromium (production build, demo data): Bulk Campaigns — Finished tab empty state and **Show all campaigns**, search (no match / one match), **Pause** then **Resume** from the panel, the four cards in one row, double-click opens the campaign; Keywords — click and arrow keys choose, **German** then **English** from the panel change the row and toast, **Remove** asks with the keyword's name (cancelled), **Add keywords** and **Suggest** open their windows, the Tigram tab, the website filter turns the second card into “Not used there 3 on Techeflux”; Settings — its menu sticks 16 px under the bar; at 1024 px a keyword opens in a window and a campaign opens its page; New UI light and dark and Legacy (unchanged): no page or console error.

## Owner request (2026-12-30): every page in the mockup style — batch 3 (Websites, a website, Website Control, Plugins, Writers, a writer)

Legacy keeps every page as it was (its trees are rendered unchanged inside `.legacy-only`).

- **Websites (New UI):** tabs All / Signed in / Needs login (not signed in, not checked or an error) / Paused (paused or inactive) and a search (name or address) in the bar next to **Add website**; the live line; cards Websites, Signed in, Drafts (→ Article History drafts), Can publish (→ Website Control); the list (language, sign-in dot, articles, needs you, publishing); the panel with the address, sign-in and when it was checked, language and country, time zone, categories, editor, publishing, verified in 24 h, the articles by state, **Open website**, **Its articles** (the queue on that website) and **WordPress**. The page reads the per-state counts on the server; the list's helpers are in `site-view.ts` (no `'use client'`) because the website's page uses them on the server.
- **A website (New UI):** a slim bar with the site's icon, a line (address, sign-in, publishing, articles, session checked) and its sections as a link tab strip (`LinkTabs` in `board-layout.tsx`; the Health tab keeps its warning dot) with **WordPress**; the Session section starts with cards Articles (→ the queue on this website), Drafts (→ Article History on this website: the History board now takes `?website=`), Needs you, Health (a word: Healthy / Warning / Failing / Not checked; → the Health section).
- **Website Control (New UI):** tabs All / Needs attention / Paused, the existing **Copy settings** and **Check all sessions**; cards Websites, Need attention, Queued or running, To review; the list (health, session, priority, at once, in progress, publishing); the panel with every fact the Legacy card shows, the articles by state and the same controls (**Pause / Resume**, **Priority**, **Max in progress**, **Save**: one `Controls` component, moved to `website-control/board.tsx`, used by both looks). On a window narrower than 1280 px a website opens in a window, so its controls stay reachable.
- **Plugins (New UI):** the header moved into the installer so its line counts the live installs; cards Active, Not activated, Failed, Working link to the install list. Installing is unchanged.
- **Writers (New UI):** tabs All / Your writers / Built-in, **Import** and **Export all** in the bar next to **New writer** (**Write a single article** stays in Legacy; the New UI has it in the sidebar, so the bar fits one row at 1280 px); cards Built-in, Your writers, Not tested, Articles; every writer in one list (about, status, last test, articles); the panel with the description, facts, what it does, its steps, **Open writer** / **Make a copy** (yours) or **Use as a start** / **Edit prompts** (built-in).
- **A writer (New UI):** the slim bar (back link, name, a line with status, kind, articles, prompt version, saved time and “not saved yet”) with the same buttons as the Legacy header (one `actions` element used by both). Its section list and checklist stick under the bar (`.below-bar`).
- **Shared fixes:** the sliding highlight of a tab strip no longer covers link tabs (`.segmented-live a` above it); a link to part of a page (`#plugin-installs`, a writer's sections) stops below the title bar and the page's bar (`scroll-padding-top`).
- **Found and fixed while checking:** the website page returned 500 because it called a helper from a `'use client'` file (on the server that is only a reference). New guard `tests/unit/server-client-imports.test.ts`: a server page or layout takes only components and types from a client file.
- **Checks:**
  - `tests/unit/page-layout.test.ts` (+6): the website sign-in words, tabs, search and line; Website Control's health and session words, tabs and line; the writer tabs, status and line; the plugin install counts and line; the link tab strip and its CSS; the Legacy trees kept. `tests/unit/server-client-imports.test.ts` (2).
  - `npx tsc --noEmit` and `npx next build` passed.
  - In Chromium (production build, demo data): Websites — Needs login tab, search, choosing and double-click opening; the website page — the chosen section is readable above the highlight, the Health tab opens its section, the card links; the Drafts card opens Article History on that website on Drafts; Website Control — priority 3 saved from the panel and shown in the list, then 0 again, **Pause** (line and Paused tab follow) then **Resume**; Writers — one-row bar (57 px), the Your writers tab and its panel buttons, double-click opens the writer, **Use as a start** opens New writer; the writer page's buttons in the bar (Save greyed until a change); Plugins — line and cards; New UI light and dark and Legacy (unchanged): no page or console error; 1024 and 390 px: no sideways scrolling, and at 1024 px a Website Control row opens in a window.

## Owner request (2026-12-30): every page in the mockup style — batch 4 (Workflow, Publishing Calendar, Search Performance, Content Refresh, Update to Latest, Editorial tools)

Legacy keeps every page as it was (its rows are rendered unchanged inside `.legacy-only`).

- **Workflow (New UI):** the line (`workflowLine` in `src/lib/workflow/queue-view.ts`: website, on or off, drafts only or may publish, next slot, keywords — “no keywords yet” when empty —, waiting, failed); cards Workflow (On / Off with the next slot; opens the workflow settings), Waiting, Written (`WRITTEN_STATUSES`), Failed. A card sets the same status filter as the keyword filter (and the address), and a second click clears it. The Legacy chip row stays as it was.
- **Publishing Calendar (New UI):** the header moved into the calendar so the bar holds the two-week arrows with **Today**, the website, **Free slots** and refresh (`newOnlyActions`; Legacy keeps its control card); the line (range, reserved, free); cards Coming up (hides free slots), Free slots (shows them), Done (→ Article History), Failed (→ that website's workflow with `status=FAILED`: the chosen website, else the first one with a failure). `slotCounts` counts the slots by state.
- **Search Performance (New UI):** the website in the bar; the line (`searchLine`: property, live or imported, data up to); with data, cards for the last 28 days (`cardTrend`, else the shortest trend): Clicks, Impressions (with the change against the period before), CTR, Average position. These cards only show numbers, so `SummaryCard` without `href` or `onClick` now renders a plain box (`board-card-still`, no hover lift) instead of a button.
- **Content Refresh (New UI):** Needs attention / Applied / Dismissed / Resolved as tabs, the website and **Evaluate now** in the bar; the line (`refreshLine`); cards by reason (`REASON_GROUPS`: dead links, outdated year, facts changed, search traffic) that narrow the list, with “Show every reason” when a reason has none.
- **Update to Latest (New UI):** the website and **Read posts** in the bar; the line (`updateLine`); cards Not updated yet, In progress, Ready for you, Updated that set the same state filter as the state buttons.
- **Editorial tools (New UI):** `src/lib/editorial/lines.ts` counts what each tool stores (humanizer runs, plagiarism checks, research claims, duplicate overlaps) and writes each page's line; the hub has cards Ready to compare, Overlaps to review, Claims to decide (contradicted or disputed, not decided), To refresh. These pages are now `force-dynamic` so the counts are current.
- **Found and fixed while checking:** in Legacy the rows wrapped in `.legacy-only` (`display: contents`) lost the `space-y` gap below them (Search Performance, Calendar, Content Refresh, Update to Latest); each row now keeps its own margin. The Content Refresh website menu stretched across the bar; it has a fixed width. The Calendar's Free slots card said “Every slot is taken” when there were no slots; it now says “No slots in these two weeks”.
- **Checks:**
  - `tests/unit/page-layout.test.ts` (+7): the Workflow, Calendar, Search Performance, Content Refresh, Update to Latest and editorial lines; slot counts; reason groups; the 28-day trend; the card filters; the Legacy rows and their gaps; a number-only card is not a button.
  - Full `npx vitest run` (97 files, 706 tests), `npx tsc --noEmit` and `npx next build` passed.
  - In Chromium (production build, demo data), 10 pages in New UI light and dark and Legacy: no page or console error, no sideways scrolling. Workflow — the line with 8 waiting keywords, the Waiting and Failed cards switch the filter (and the address) and clear it, the Workflow card opens the settings; Calendar — next two weeks and Today change the line, Coming up / Free slots switch the free slots, the Failed link; Content Refresh — one-row bar (57 px), the Applied tab; Update to Latest — the Not updated yet card sets and clears the state button; the hub's card links; 390 px no sideways scrolling; Legacy gaps 16–24 px.

## Owner request (2026-12-30): every page in the mockup style — batch 5 (an article, Logs, Logs / Diagnostics, Recovery Center, Productivity, Setup, Prompts, and the rest)

With this batch every page has the New UI layout. Legacy keeps every page as it was.

- **An article (New UI):** the line under the title is a status dot with `articleLine` (`src/lib/tasks/board-view.ts`: state, writer, website, language, progress, WordPress draft number); it is drawn by the article view, so it follows the article while it runs.
- **Logs (New UI):** All / Errors / Warnings / Info / Debug as link tabs in the bar (each keeps the category, search and task filters); the line counts the last 24 hours (`logsLine`); cards Errors, Warnings, Entries (last 24 hours, each opening that level) and Categories (the most frequent). The filter form stays.
- **Logs / Diagnostics (New UI):** the line (`diagnosticsLine`: worker, extension, jobs waiting or running, recent errors); cards Worker (Online / Not responding / Stopped, last heartbeat), ChatGPT extension (→ Automation Chrome), Jobs, Recent errors (→ the error log).
- **Recovery Center (New UI):** the line (`recoveryLine`); cards Open incidents, Slow articles, Expired leases, Backups jump to their list (the cards got ids).
- **Productivity, Setup checklist, Prompt Manager (New UI):** a line with their numbers (`productivityLine`, `setupLine`, `promptsLine` in `src/lib/page-lines.ts`). The Setup checklist now draws its own header, so its line follows the checklist as it refreshes every 8 seconds.
- **Image Templates, Automation Chrome, Settings, Help:** keep the slim bar with what the page does under the title (a server-made line there would go stale while the page changes the state it describes).
- **Logs / Diagnostics and Recovery Center, both looks:** their wide tables scroll inside their card, so a narrow window no longer scrolls sideways (found by the 390 px check; it was there before).
- **Checks:**
  - `tests/unit/page-layout.test.ts` (+2): every line's wording, including empty states; the Logs tabs keep the other filters; the Recovery card anchors; the queue states counted; the article dot; the Setup header inside the live checklist.
  - Full `npx vitest run` (97 files, 708 tests), `npx tsc --noEmit` and `npx next build` passed.
  - In Chromium (production build, demo data), 11 pages in New UI light and dark and Legacy: no page or console error. The Errors tab keeps `category=worker`, and the tab and card show as chosen; a Recovery card jumps to its list below the bars; the Diagnostics extension card links to Automation Chrome, and the Worker card is not a button; the Setup line matches the checklist; at 390 px nothing scrolls sideways.

## Owner request (2026-12-30): keywords used on a German website are German

“Keywords used on a German website must not show under English, even when they are in English.” Before, a keyword's language came from its words, its articles (when they all agreed) or ChatGPT, so an English-looking name written for Promizeiten could stay English (ChatGPT said English, or it was also used on an English website).

- **The rule** (`src/lib/keywords/library.ts`, `keepGermanSiteKeywords`): a keyword used on a German website (the same “used” as the **Used on** column: an article that is not cancelled, its workflow, a campaign line waiting for it, a published post) gets language German, confirmed (`USAGE`). It wins over a guess, ChatGPT's answer and an earlier choice, and runs each time the library is listed or suggested from, before new ChatGPT checks are asked (so its language is not sent to ChatGPT). The usage map is now read once per list and shared.
- **Suggestions:** an English website never gets a keyword used on a German website; this is also checked when suggesting, not only stored.
- **Set as English:** `setKeywordsInfo` leaves such keywords German and returns `keptGerman`; the type is still set. The page's message says how many stayed German.
- **Keywords page:** `LibraryEntry.germanSite` and each **Used on** website's language. The panel shows a line “Used on a German website, so it stays German” and a locked **English** button; its Language fact, the Language cell (New UI) and the chip (Legacy) explain it on hover.
- **Checks:**
  - `tests/unit/keyword-library.test.ts` (+1): an English-looking keyword that ChatGPT confirmed English and that is suggested for an English website becomes German once written for Promizeiten (and for an English website too); not in the English list, in the German list, not suggested for English; Set as English keeps it German and still sets its type; a stored English is put right on the next list; a cancelled article no longer marks it.
  - Speed: 20,000 keywords with 5,000 used (2,500 on a German website), the English list: about 400 ms before and after the change (the first list, which moves the 2,500, 470 ms).
  - Full `npx vitest run` (97 files, 709 tests), `npx tsc --noEmit` and `npx next build` passed.
  - In Chromium (production build, a German website with two English-looking keywords that ChatGPT had confirmed English, one also used on an English website): the English list leaves both out and the German list has them; the panel note and locked **English** button; **Set as: English** on both says “2 keywords stayed German: used on a German website.” and they stay German; the Legacy chip explains it on hover; no page or console error.

## Owner request (2026-12-31): Safe Bio research is sent without choosing Web search

“Why does the tool select Web search in ChatGPT? Just send the prompt.” Since 2026-12-29 (owner report: many Safe Bio articles stopped with “the six web searches were not completed”) each Safe Bio research prompt opened `chatgpt.com/?hints=search`, which chooses ChatGPT's **Web search** tool for the message (and leaves it chosen in the box).

- **Now** (`src/worker/pipelines/safe-bio.ts`): the research asks for a new chat (`newChat: true`, still a side chat) and is sent as it is; no writer asks for `webSearch` any more. The research prompt still asks ChatGPT to search and to report `searches_run`.
- **Kept:** an answer that says no search ran is put aside and asked again in a new chat, up to the retry setting; after that the article fails with “ChatGPT answered from memory without searching the web, so its facts could not be checked against sources. Press Retry to send the research again, or cancel this article.” (the old text sent the owner to look for Web search under **+**). An article is still never written from an empty fact sheet.
- **The `webSearch` option** (jobs, extension `newChatUrl`, desktop agent) stays and is tested, but is not used; the extension and the desktop agent need no update.
- **Prompt descriptions** (`src/lib/prompts/seed.ts`): the stored description now always follows the shipped one (the owner cannot edit it), also for a customized prompt, so the Prompt Manager no longer says “with Web search on” on installs that have it. The prompt text itself is never touched.
- **Docs:** the user guide (Safe Bio research), the wiki (Writers and Prompts, Troubleshooting).
- **Checks:**
  - `tests/unit/safe-bio-writer.test.ts`: every research prompt opens a new chat without Web search; the stop message and its next step no longer mention Web search.
  - `tests/unit/prompt-seed.test.ts` (+1): the old “with Web search on” description is replaced for an untouched and for a customized prompt; a customized prompt's text is kept.
  - `tests/integration/extension.test.ts` (the real extension against the fake ChatGPT page): a prompt in a new chat without `webSearch` opens plain `chatgpt.com/` and is sent with no tool chosen.
  - Full `npx vitest run` (97 files, 710 tests), `npx tsc --noEmit` and `npx next build` passed.

## Owner request (2026-12-31): two more celebrity writers, Cloud and Sixposts

“Can you add one more writer? Named with cloud”, then “one more named sixposts”. The owner chose: through ChatGPT like the other writers, celebrity / people articles, steps and prompts designed by the app. Both join the Celebrity Insight / Story / Editor family (`src/lib/writers/celebrity-pro.ts`): the Celebrity writer's titles, the Celebrity category, celebrity photos, link checks, the humanizer, Rank Math, and one article in the Celebrity 2 format (SEO lines, Family Profile table, sections, conclusion, five FAQs) with ChatGPT's own analysis in every section (interpretation, never new facts).

- **Celebrity Cloud Writer** (`celebrity-cloud-writer`, short name **Cloud**, workflow type `CLOUD`):
  1. **Question cloud** (`QUESTIONS`, research only): the search intent of the keyword and of each related search (the secondary keywords), 12–20 reader questions grouped into 4–6 topics, each with a one-line answer and its source, marked CONFIRMED (two or more independent sources) / SINGLE SOURCE / NOT PUBLIC / FALSE CLAIM; rumors and what reliable sources say; latest dated news; the topics in order of reader interest.
  2. **Answer-first article** (`ARTICLE`): one section per topic, named after what readers ask, each opening with the direct answer, then the sourced detail, then the analysis; single-source answers attributed; false claims corrected; a **What We Don't Know About …** section (German **Was über … nicht bekannt ist**); FAQs from the questions no heading answers.
- **Celebrity Sixposts Writer** (`celebrity-sixposts-writer`, short name **Sixposts**, workflow type `SIXPOSTS`):
  1. **Six key things** (`SIX_THINGS`, research only): the six most important verified things to know, ranked, each a headline, 3–5 sourced details and why it matters; fewer (at least three) when fewer are documented; what was left out and why; what is not public; the thread that connects them.
  2. **Six-part article** (`ARTICLE`): numbered sections “1. …” to “6. …” (as many as the research has, never invented to reach six), each the fact, the details and why it matters, and a **The Bigger Picture** section (German **Das Gesamtbild**).
- **Code:** the manifests (`src/modules/celebrity-pro/manifest.ts`), the four prompts (`src/modules/celebrity-pro/prompts.ts`, seeded from `src/modules/prompt-defaults.ts`, version 1), the analysis headings the parser looks for (`parsers.ts`) and the two pipelines (`src/worker/pipelines/celebrity-pro.ts`, the same research and article stages as Insight and Story). Registered as built-in writers (`src/lib/domain.ts`: names, short names, workflow types), in the Prompt Manager groups, the Article Queue, Article History and Productivity writer lists, the campaign labels and the import names (`cloud`, `celebrity cloud`, `sixposts`, `six posts` …), the workflow's writer words, the prompt previews and the help assistant. Word range, five FAQs, the Family Profile rule, the person keyword type and the photos follow from the family list, as for the other three.
- **Kept:** existing articles, prompts and writers are unchanged; the new prompts are created on the next start (31 shipped prompts instead of 27) and can be edited in the Prompt Manager.
- **Checks:**
  - `tests/unit/celebrity-pro-writers.test.ts` (+2): on the real engine with scripted ChatGPT, Cloud on a German website (the question cloud in the article prompt, German headings asked for, Prominente category, “What We Don't Know” found) and Sixposts on an English website (a short research answer asked again, only three documented things kept, “The Bigger Picture” found); the German headings and the missing-section notes; both writers offered everywhere, by name in imports, as person writers and in the workflow.
  - `tests/unit/retirement.test.ts`, `tests/unit/prompt-seed.test.ts`: the active writers and the 31 shipped prompts.

  - Full `npx vitest run` (97 files, 712 tests), `npx tsc --noEmit` and `npx next build` passed.
  - In Chromium (production build, New UI and Legacy): Single Article offers both writers and shows Cloud's description when chosen; the Writers page lists both (New UI: the panel shows Cloud's description, highlights and 18 steps); the Prompt Manager has both groups and opens “Celebrity Cloud — Question cloud” and “Celebrity Sixposts — Six key things”; no page or console error. Like Insight, Story and Editor, they are not offered under **Use as a start**.

### The release build after Cloud and Sixposts: a test read a log line before it was written

The Windows build of the merge (`820bd4d`) failed in `tests/integration/desktop-chatgpt.test.ts` (“ChatGPT's gallery … in a ChatGPT tab on screen”): all 6 photos were saved, but the “Gallery:” log line was read as missing. The same commit passed on the branch. Cause: `completeChatGPTJob` marks the answer done, then saves the page structure copy to a file, then writes that log line; the test read the log as soon as the answer was done, which a slower disk on the Windows runner lost. The app was right (the line is written a moment later); the test now waits up to 15 seconds for the line.

- Reproduced locally with Electron 44.7.0 under Xvfb by delaying the log line 1.5 s (not committed): the old test failed with the same error, the new one passed. Without the delay, the whole file (8 tests) passed.

### The update check survives sleep, and a new Settings page (owner report 2027-01-02)

The owner's screenshot (v3.3.190, Settings → App updates): “Could not look for updates · net::ERR_NETWORK_IO_SUSPENDED. The app tries again by itself in a few hours.” Windows stops all network traffic while the PC goes to sleep, and Chromium fails a running request with that code. Nothing was wrong with the update, but the card showed a raw error and waited 6 hours. The owner also asked to “make the Settings page right”.

- **Updater** (`desktop/updates.cjs`): a failed check is sorted into `sleep` (ERR_NETWORK_IO_SUSPENDED), `offline` (no connection, DNS, reset or timeout, GitHub 502/503/504) or `failed` (any other answer, for example a 404). Sleep and offline are tried again after 1, 2, 5, 15, 30, then every 60 minutes, and 20 seconds after Electron's `powerMonitor` reports `resume` (also when the last check is older than 6 hours, since timers do not run during sleep). `failed` is tried again after 60 minutes. A success resets the count. One failure reported twice by electron-updater (error event and rejected check) counts once. The state carries `problem`, `detail` (the raw code) and `retryAt`. The Help menu's dialog and the dashboard card say it in plain words (“Update check paused while the PC slept … looks again by itself at HH:MM”), with the code only under “Details”.
- **Settings page** (`app/(dashboard)/settings/`): one menu for everything, one section at a time. *This app* has General (Look and App updates), Help assistant and ChatGPT connection; *Articles* has the six settings groups, long groups split by small headings (`section` in `settings-fields.ts`). Added: **Find a setting** (jumps to the setting, marks it for 1.6 s with a CSS transition, focuses its field), one row per setting (text left, switch or field right; switches use the shared `Toggle`), dimmed “Used while Quiet hours is on” rows (`when`; still editable, since websites can override them), unsaved dots per section, one save bar that saves every changed section in one request (also Ctrl+S), a question before leaving with unsaved changes (link clicks; `beforeunload` only outside the desktop app so it cannot block Restart to update), and hash links (`#app-updates`, `#assistant`, `#workflow`, `#workflow-quietHours`). The “Above 3 slots…” warning showed twice (as help and as a warning) and now shows once. The quiet-hours links in the top bar and the tray open `#workflow`.

Checks (all run in this repository):

- `npx tsc --noEmit -p .` clean; `npx vitest run` **98 files, 719 tests passed** (new: `tests/unit/settings-page.test.ts` — every `/settings#…` link in the code opens a section or an element inside one, `when` points at a switch of the same group, fields are real settings, the warning is not passed as help; `tests/unit/desktop-updates.test.ts` — the back-off 1, 2, 5, 15, 30, 60, 60 min and reset on success, resume after 20 s, a stale check on resume, a pressed check replacing the scheduled one, listeners removed on stop, 404 → `failed` after 60 min, 503 → `offline`).
- `npx next build` exit 0.
- `tests/integration/desktop-chatgpt.test.ts` (Electron 44.7.0 under Xvfb, starts the real `desktop/main.cjs` with `powerMonitor` wired in): 8 tests passed.
- Chromium against `next start` (38 checks, no console errors): New UI dark and light, Legacy light and dark; General opens first; sub-headings; the dimmed quiet times; the warning once; edits in two sections → two unsaved dots and one bar; leaving asks and Cancel stays; Ctrl+S saved both values (read back from `/api/settings`, then restored); an empty number shows “Enter a number.” and opens Content; search “quiet”, “upscayl” (Enter opens SEO, focuses and marks the row), “gemini”, no match; `#assistant`, `#app-updates`, `#connection`, `#notifications`, `#workflow-quietHours`; 390 px wide: no sideways scroll, switches stay right, the menu scrolls to the open section. The desktop card (`BAS_DESKTOP=1`, a stand-in `window.basApp.updates` returning each state) shows the sleep, offline and failed texts with the next-try time.
- The wiki picture `docs/wiki/images/settings.webp` is the new page (the test setup's “worker not running” banners hidden in that picture only).

## Owner report: test runs filled the temp folder (about 25 GB) in a cloud session

- **Cause:** every test file made folders in the system temp folder and nothing removed them:
  - `bas-isolated-*` (setup file), `bas-test-*` (`setupTestDb`), `bas-ext-*` (one Chromium profile per extension test), and folders made in test files (`bas-lock-*`, `bas-toolchain-*`, `bas-upscayl-*`, `bas-wp-cred-*`, `bas-assistant-*`, `bas-copies-*`, `bas-ext-folder-*`);
  - a WordPress browser left open by `seo-brief.test.ts` kept writing into its profile in the data folder;
  - `playwright-artifacts-*`: Playwright makes this folder before it checks that the browser exists. In this cloud image the hard-coded `/opt/pw-browsers/chromium-1194` is gone, so every extension launch failed and left one.
- **Fix:** each test file now removes its own folders when it ends. This adds to `tests/helpers/run-tmp.ts`, which removes the whole run's temp folder when the run ends: disk is freed during long runs, open files are closed first, and a run that is stopped early leaves little behind.
  - `tests/helpers/temp-dirs.ts` records the exact folders `mkdtempSync` returned. Only those are removed.
  - The setup file removes them in an `afterAll` that runs after the test file's own hooks, also after failing tests. A process exit hook would not run: vitest ends each worker with SIGTERM.
  - Before removing, it disconnects the Prisma clients (the app's `db` and the test client) and closes WordPress and extension browsers (Windows cannot delete open files).
  - The extension helper's `close()` removes its profile at once.
  - `configureTestBrowser()` also uses `/opt/pw-browsers/chromium`.
  - `images.test.ts` (2026-12-30): its stand-in owner now signs in only once the app has ticked “Remember Me”. With this Chromium the 1200 ms timer could submit first, so WordPress gave a session-only cookie and the login read `LOGIN_REQUIRED` (seen 3 times, each in the first run in a new container). Submitting as soon as the login page showed reproduced it 3 times in 8 runs; with the wait, 16 of 16 passed. The other WordPress tests use the same timer and were not changed.
  - Set `BAS_KEEP_TEST_DATA=1` to keep the folders; the output lists them. `run-tmp.ts` then keeps the run's `bas-vitest-run-*` folder too (2026-12-28: it removed it, kept folders included).
- **Verified:** before/after listings of the temp folder, with the repo's configs and with `run-tmp.ts` switched off (to see each file's own cleanup). Also checked: a failing test, a failing `beforeAll`, and `BAS_KEEP_TEST_DATA=1`.
- **Left to `run-tmp.ts`:** a file whose tests are all skipped runs no hooks, so its empty `bas-isolated-*` folder stays until the run ends (here: `desktop-chatgpt.test.ts` without Electron).

**Not verified here**
- Windows (file locks); a locked folder is retried for about 10 s, then a warning names it.
- Two extension tests, with this container's Chromium 1243: `extension-update.test.ts` (no new service worker after the reload) and “3 tiles … viewer with filmstrip” (2 of 5 photos). Both fail the same way on `main` with that browser; the other 55 tests in `extension.test.ts` pass.

**Commands run** (Node 26.13.0, after merging main)
```
npx tsc --noEmit                    # 0 errors
npx vitest run                      # 78 files, 544 tests pass; no new folder in /tmp (also without run-tmp.ts)
npx vitest run --config vitest.integration.config.ts tests/integration/images.test.ts   # 15/15; no new folder in /tmp
integration suite without run-tmp.ts: 133 pass, 2 fail (the two above), 6 skipped (desktop-chatgpt needs Electron,
  MediaPipe needs BAS_TEST_MEDIAPIPE_DIR); left only the skipped file's empty bas-isolated-* folder; no Chrome left
# before (first round, 43 unit files): the unit run left 76 folders (43 bas-isolated, 29 bas-test, 4 bas-lock); the images run left 2.
```
