import type { APIRequestContext, APIResponse, BrowserContext } from 'playwright';
import { FatalError, LoginRequiredError, TransientError } from '@/lib/pipeline-errors';
import { assertRequestAllowed } from './publish-guard';
import type { SiteRef } from './browser';
import { load } from 'cheerio';

/**
 * The ONLY place that sends requests to WordPress on the app's behalf. It uses
 * the logged-in admin session of the site's persistent profile (cookies + the
 * REST nonce WordPress hands to logged-in users) — never passwords or
 * Application Passwords — and checks every request with the publish guard
 * before sending it. `tests/unit/publish-guard.test.ts` fails if any other
 * module sends WordPress requests directly.
 */

export interface WpPost {
  id: number;
  status: string;
  type: string;
  slug: string;
  generated_slug?: string;
  link: string;
  date_gmt: string | null;
  modified_gmt: string;
  title: { raw?: string; rendered: string };
  content: { raw?: string; rendered?: string };
  categories: number[];
  tags: number[];
  featured_media: number;
}

export interface WpTerm {
  id: number;
  name: string;
  slug: string;
}

export class WpApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code: string | null,
    public readonly data: unknown = null,
  ) {
    super(message);
    this.name = 'WpApiError';
  }
}

type RestKind = 'pretty' | 'query';

interface CallOptions {
  query?: Record<string, string | number | undefined>;
  json?: unknown;
  body?: Buffer;
  headers?: Record<string, string>;
  timeoutMs?: number;
  /**
   * Answers with a WordPress error code are the result, not a passing problem (plugin installs: “folder_exists”,
   * an activation error come with status 500): thrown as WpApiError with the code instead of a retryable error.
   */
  codedErrors?: boolean;
}

const decodeEntities = (s: string) =>
  s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');

/** An installed plugin as the REST API lists it. */
export interface WpPlugin {
  /** “folder/main-file” (without .php). */
  plugin: string;
  status: 'active' | 'inactive' | 'network-active' | string;
  name: string;
  version: string | null;
}

export class WpClient {
  private constructor(
    private readonly request: APIRequestContext,
    readonly site: SiteRef,
    private readonly kind: RestKind,
    private nonce: string,
    readonly namespaces: string[],
    private readonly timeoutMs: number,
    private readonly taskId: string | null,
  ) {}

  get siteBase(): string {
    return this.site.adminUrl.replace(/wp-admin\/?$/, '');
  }

  get hasRankMath(): boolean {
    return this.namespaces.includes('rankmath/v1');
  }

  editUrl(postId: number): string {
    return `${this.site.adminUrl}post.php?post=${postId}&action=edit`;
  }

  /** Connect with the profile's session: fetch a REST nonce (proves login) and find the REST root. */
  static async connect(context: BrowserContext, site: SiteRef, options: { timeoutMs?: number; taskId?: string | null } = {}): Promise<WpClient> {
    const timeoutMs = options.timeoutMs ?? 60_000;
    const request = context.request;
    const nonce = await fetchNonce(request, site, timeoutMs);
    const siteBase = site.adminUrl.replace(/wp-admin\/?$/, '');
    for (const kind of ['pretty', 'query'] as const) {
      const url = kind === 'pretty' ? `${siteBase}wp-json/?_fields=namespaces,name` : `${siteBase}?rest_route=/&_fields=namespaces,name`;
      const res = await request.get(url, { headers: { 'X-WP-Nonce': nonce }, timeout: timeoutMs, failOnStatusCode: false }).catch(() => null);
      if (!res || !res.ok()) continue;
      const json = (await res.json().catch(() => null)) as { namespaces?: string[] } | null;
      if (json && Array.isArray(json.namespaces) && json.namespaces.includes('wp/v2')) {
        return new WpClient(request, site, kind, nonce, json.namespaces, timeoutMs, options.taskId ?? null);
      }
    }
    throw new FatalError(
      `The WordPress REST API of ${site.name} is not reachable for the logged-in user (tried /wp-json/ and ?rest_route=/). A security plugin may block it.`,
      'Allow the REST API for logged-in users (the block editor needs it too), then Retry.',
    );
  }

  url(route: string, query: CallOptions['query'] = {}): string {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) if (v !== undefined) params.set(k, String(v));
    const qs = params.toString();
    if (this.kind === 'pretty') return `${this.siteBase}wp-json${route}${qs ? `?${qs}` : ''}`;
    return `${this.siteBase}?rest_route=${encodeURIComponent(route)}${qs ? `&${qs}` : ''}`;
  }

  async call<T>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', route: string, options: CallOptions = {}): Promise<{ status: number; data: T; headers: Record<string, string> }> {
    const url = this.url(route, options.query);
    const bodyText = options.json !== undefined ? JSON.stringify(options.json) : options.body ? '[binary]' : null;
    const contentType = options.json !== undefined ? 'application/json' : (options.headers?.['Content-Type'] ?? null);
    await assertRequestAllowed(this.site.id, { method, url, body: bodyText, contentType, headers: options.headers }, this.taskId);
    let res: APIResponse;
    for (let attempt = 0; ; attempt++) {
      try {
        res = await this.request.fetch(url, {
          method,
          headers: { 'X-WP-Nonce': this.nonce, Accept: 'application/json', ...(options.headers ?? {}) },
          ...(options.json !== undefined ? { data: options.json } : options.body ? { data: options.body } : {}),
          timeout: options.timeoutMs ?? this.timeoutMs,
          failOnStatusCode: false,
          maxRedirects: method === 'GET' ? 5 : 0,
        });
      } catch (error) {
        throw new TransientError(`WordPress request ${method} ${route} failed: ${(error as Error).message.split('\n')[0]}`);
      }
      const status = res.status();
      if ((status === 401 || status === 403) && attempt === 0) {
        const code = ((await res.json().catch(() => ({}))) as { code?: string }).code;
        if (code === 'rest_cookie_invalid_nonce') {
          this.nonce = await fetchNonce(this.request, this.site, this.timeoutMs);
          continue;
        }
      }
      break;
    }
    const status = res.status();
    const text = await res.text().catch(() => '');
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    if (status >= 200 && status < 300) return { status, data: data as T, headers: res.headers() };
    const err = (data ?? {}) as { code?: string; message?: string; data?: unknown };
    if (status === 401 || err.code === 'rest_not_logged_in') {
      throw new LoginRequiredError('wordpress', `${this.site.name}: the WordPress session expired (${err.code ?? status}).`, this.site.id);
    }
    if ((status >= 500 || status === 429 || status === 408) && !(options.codedErrors && err.code)) {
      throw new TransientError(`WordPress answered ${status} for ${method} ${route}${err.message ? `: ${stripTags(err.message)}` : ''}`);
    }
    throw new WpApiError(`WordPress answered ${status} for ${method} ${route}: ${stripTags(err.message ?? text.slice(0, 200))}`, status, err.code ?? null, err.data ?? null);
  }

  // ---------------- posts ----------------

  async getPost(id: number): Promise<WpPost | null> {
    try {
      const { data } = await this.call<WpPost>('GET', `/wp/v2/posts/${id}`, { query: { context: 'edit' } });
      return data;
    } catch (error) {
      if (error instanceof WpApiError && (error.status === 404 || error.status === 410)) return null;
      throw error;
    }
  }

  async findPosts(query: { search?: string; slug?: string; modifiedAfter?: string; perPage?: number }): Promise<WpPost[]> {
    const { data } = await this.call<WpPost[]>('GET', '/wp/v2/posts', {
      query: {
        context: 'edit',
        status: 'draft,pending,future,private,publish',
        per_page: query.perPage ?? 20,
        orderby: 'date',
        order: 'desc',
        search: query.search,
        slug: query.slug,
        modified_after: query.modifiedAfter,
      },
    });
    return Array.isArray(data) ? data : [];
  }

  /**
   * Published posts with their stored content (context=edit), oldest change first (“Update to latest”: read only).
   * `modifiedBefore`: only posts not changed since (WordPress 5.7+; older versions ignore it, the caller checks too).
   */
  async listPublishedPosts(query: { page: number; perPage: number; modifiedBefore?: Date | null; categories?: number[] }): Promise<{ posts: WpPost[]; totalPages: number }> {
    try {
      const { data, headers } = await this.call<WpPost[]>('GET', '/wp/v2/posts', {
        query: {
          context: 'edit',
          status: 'publish',
          per_page: query.perPage,
          page: query.page,
          orderby: 'modified',
          order: 'asc',
          modified_before: query.modifiedBefore ? query.modifiedBefore.toISOString().replace(/\.\d+Z$/, '') : undefined,
          categories: query.categories?.length ? query.categories.join(',') : undefined,
          _fields: 'id,status,type,slug,link,date_gmt,modified_gmt,title,content,categories,tags,featured_media',
        },
      });
      const totalPages = Number(headers['x-wp-totalpages'] ?? '1') || 1;
      return { posts: Array.isArray(data) ? data : [], totalPages };
    } catch (error) {
      // Past the last page WordPress answers 400 (rest_post_invalid_page_number).
      if (error instanceof WpApiError && error.status === 400 && error.code === 'rest_post_invalid_page_number') return { posts: [], totalPages: query.page - 1 };
      throw error;
    }
  }

  /** Create a post as a DRAFT. `status` is fixed here; callers cannot change it. */
  async createDraft(fields: { title: string; content: string; slug?: string; categories?: number[]; tags?: number[]; featured_media?: number; excerpt?: string }, timeoutMs?: number): Promise<WpPost> {
    const { data } = await this.call<WpPost>('POST', '/wp/v2/posts', { json: { ...fields, status: 'draft' }, timeoutMs });
    return data;
  }

  /** Update content/metadata of an existing post. Never sends a status. */
  async updatePost(id: number, fields: { title?: string; content?: string; slug?: string; categories?: number[]; tags?: number[]; featured_media?: number }, timeoutMs?: number): Promise<WpPost> {
    const { status: _ignored, ...safe } = fields as Record<string, unknown>;
    const { data } = await this.call<WpPost>('POST', `/wp/v2/posts/${id}`, { json: safe, timeoutMs });
    return data;
  }

  /**
   * Schedule a draft for a future time (with publishMissedSchedule below, the
   * only status changes this client sends). The publish guard refuses it unless
   * the caller holds a permit from withPublishPermit for this site and post
   * (canPublish + acknowledgement).
   */
  async scheduleFuture(id: number, at: Date): Promise<WpPost> {
    const dateGmt = at.toISOString().replace(/\.\d+Z$/, '');
    const { data } = await this.call<WpPost>('POST', `/wp/v2/posts/${id}`, { json: { status: 'future', date_gmt: dateGmt } });
    return data;
  }

  /**
   * Let WordPress run its due scheduled jobs (WP-Cron), as any visit to the site does: a scheduled post whose time has
   * come is then published by WordPress itself. A plain request to wp-cron.php changes nothing else.
   */
  async runCron(): Promise<void> {
    const url = `${this.siteBase}wp-cron.php`;
    await assertRequestAllowed(this.site.id, { method: 'GET', url, body: null, contentType: null }, this.taskId);
    await this.request.get(url, { timeout: 30_000, failOnStatusCode: false, maxRedirects: 3 }).catch(() => null);
  }

  /**
   * A scheduled post whose time has passed and that WordPress did not publish (“Missed schedule”): published with its
   * scheduled date kept. Like scheduleFuture, the publish guard refuses it outside withPublishPermit for this post.
   */
  async publishMissedSchedule(id: number, dateGmt: string): Promise<WpPost> {
    const { data } = await this.call<WpPost>('POST', `/wp/v2/posts/${id}`, { json: { status: 'publish', date_gmt: dateGmt.replace(/Z$/, '') } });
    return data;
  }

  // ---------------- terms ----------------

  /** Find a tag by exact name (case-insensitive), creating it when allowed. */
  async ensureTag(name: string, create: boolean): Promise<{ id: number | null; created: boolean; error?: string }> {
    const wanted = name.trim().toLowerCase();
    const { data } = await this.call<WpTerm[]>('GET', '/wp/v2/tags', { query: { search: name.trim(), per_page: 100, _fields: 'id,name,slug' } });
    const hit = (Array.isArray(data) ? data : []).find((t) => decodeEntities(t.name).trim().toLowerCase() === wanted);
    if (hit) return { id: hit.id, created: false };
    if (!create) return { id: null, created: false, error: `Tag “${name}” does not exist (creating tags is turned off).` };
    try {
      const res = await this.call<WpTerm>('POST', '/wp/v2/tags', { json: { name: name.trim() } });
      return { id: res.data.id, created: true };
    } catch (error) {
      if (error instanceof WpApiError) {
        const termId = (error.data as { term_id?: number } | null)?.term_id;
        if (error.code === 'term_exists' && termId) return { id: termId, created: false };
        return { id: null, created: false, error: `Tag “${name}” could not be created (${error.code ?? error.status}).` };
      }
      throw error;
    }
  }

  async categoryExists(id: number): Promise<boolean> {
    try {
      await this.call('GET', `/wp/v2/categories/${id}`, { query: { _fields: 'id' } });
      return true;
    } catch (error) {
      if (error instanceof WpApiError && (error.status === 404 || error.status === 400)) return false;
      throw error;
    }
  }

  // ---------------- media ----------------

  async uploadMedia(file: { bytes: Buffer; filename: string; slug?: string | null; mime: string; altText?: string | null; title?: string | null }): Promise<{ id: number; url: string }> {
    const safeName = file.filename.replace(/[^a-zA-Z0-9._-]+/g, '-').slice(0, 120) || 'image';
    const { data } = await this.call<{ id: number; source_url: string }>('POST', '/wp/v2/media', {
      // The attachment slug (else WordPress takes it from the file name): known before the upload, so a lost answer can be found again.
      ...(file.slug ? { query: { slug: file.slug } } : {}),
      body: file.bytes,
      headers: { 'Content-Type': file.mime, 'Content-Disposition': `attachment; filename="${safeName}"` },
      timeoutMs: Math.max(this.timeoutMs, 120_000),
    });
    if (file.altText || file.title) {
      await this.call('POST', `/wp/v2/media/${data.id}`, { json: { ...(file.altText ? { alt_text: file.altText } : {}), ...(file.title ? { title: file.title } : {}) } });
    }
    return { id: data.id, url: data.source_url };
  }

  async getMedia(id: number): Promise<{ id: number; source_url: string; alt_text: string } | null> {
    try {
      const { data } = await this.call<{ id: number; source_url: string; alt_text: string }>('GET', `/wp/v2/media/${id}`, { query: { context: 'edit', _fields: 'id,source_url,alt_text' } });
      return data;
    } catch (error) {
      if (error instanceof WpApiError && (error.status === 404 || error.status === 410)) return null;
      throw error;
    }
  }

  /**
   * Media item by its exact slug. WordPress derives an attachment's slug from
   * the uploaded file name, so a unique upload name finds an upload whose
   * answer was lost (timeout) instead of uploading it twice.
   */
  async findMediaBySlug(slug: string): Promise<{ id: number; source_url: string; alt_text: string } | null> {
    const { data } = await this.call<{ id: number; source_url: string; alt_text: string; slug: string }[]>('GET', '/wp/v2/media', { query: { slug, context: 'edit', _fields: 'id,source_url,alt_text,slug', per_page: 5 } });
    const hit = Array.isArray(data) ? data.find((m) => m.slug === slug) : undefined;
    return hit ? { id: hit.id, source_url: hit.source_url, alt_text: hit.alt_text } : null;
  }

  async updateMediaAlt(id: number, altText: string): Promise<void> {
    await this.call('POST', `/wp/v2/media/${id}`, { json: { alt_text: altText } });
  }

  /** The signed-in account (name, roles and capabilities; WordPress returns these to the account itself). */
  async currentUser(): Promise<{ id: number; name: string; roles: string[]; capabilities: Record<string, boolean> }> {
    const { data } = await this.call<{ id: number; name: string; roles?: string[]; capabilities?: Record<string, boolean> }>('GET', '/wp/v2/users/me', { query: { context: 'edit', _fields: 'id,name,roles,capabilities' } });
    return { id: data.id, name: data.name, roles: data.roles ?? [], capabilities: data.capabilities ?? {} };
  }

  // ---------------- plugins ----------------

  /** The installed plugins (id “folder/main-file”, status, name, version). Needs the activate_plugins capability. */
  async listPlugins(): Promise<WpPlugin[]> {
    const { data } = await this.call<WpPlugin[]>('GET', '/wp/v2/plugins', { query: { context: 'edit', _fields: 'plugin,status,name,version' } });
    return Array.isArray(data) ? data.map((p) => ({ plugin: p.plugin, status: p.status, name: decodeEntities(String(p.name ?? '')), version: p.version ?? null })) : [];
  }

  /** Install a plugin from the wordpress.org directory (WordPress downloads it itself), and activate it when asked. */
  async installDirectoryPlugin(slug: string, active: boolean): Promise<WpPlugin> {
    const { data } = await this.call<WpPlugin>('POST', '/wp/v2/plugins', { json: { slug, status: active ? 'active' : 'inactive' }, timeoutMs: Math.max(this.timeoutMs, 180_000), codedErrors: true });
    return { plugin: data.plugin, status: data.status, name: decodeEntities(String(data.name ?? '')), version: data.version ?? null };
  }

  /** Activate (or deactivate) an installed plugin. */
  async setPluginStatus(plugin: string, status: 'active' | 'inactive'): Promise<WpPlugin> {
    const { data } = await this.call<WpPlugin>('POST', `/wp/v2/plugins/${plugin}`, { json: { status }, timeoutMs: Math.max(this.timeoutMs, 120_000), codedErrors: true });
    return { plugin: data.plugin, status: data.status, name: decodeEntities(String(data.name ?? '')), version: data.version ?? null };
  }

  /**
   * Upload a plugin ZIP through WordPress's own “Upload Plugin” form (with its form key), as the owner would. When
   * the plugin is already installed, WordPress (5.5+) offers “Replace current with uploaded”: followed only with
   * `replace`. Returns WordPress's result page; the caller checks the plugin list.
   */
  async uploadPluginZip(zip: Buffer, filename: string, replace: boolean): Promise<{ page: string; existed: boolean; replaced: boolean; noForm: boolean }> {
    const formUrl = `${this.site.adminUrl}plugin-install.php?tab=upload`;
    await assertRequestAllowed(this.site.id, { method: 'GET', url: formUrl }, this.taskId);
    const formRes = await this.request.get(formUrl, { timeout: this.timeoutMs, failOnStatusCode: false });
    if (/wp-login\.php/.test(formRes.url())) throw new LoginRequiredError('wordpress', `${this.site.name}: the WordPress session ended while opening “Upload Plugin”.`, this.site.id);
    const html = await formRes.text();
    const $ = load(html);
    const form = $('form[action*="upload-plugin"]').first();
    if (!form.length) return { page: html, existed: false, replaced: false, noForm: true };
    const action = new URL(form.attr('action')!, formRes.url()).toString();
    const fields: Record<string, string> = {};
    form.find('input[type="hidden"]').each((_, el) => {
      const name = $(el).attr('name');
      if (name) fields[name] = $(el).attr('value') ?? '';
    });
    await assertRequestAllowed(this.site.id, { method: 'POST', url: action, body: '[plugin zip]', contentType: 'multipart/form-data' }, this.taskId);
    const res = await this.request.post(action, { multipart: { ...fields, pluginzip: { name: filename, mimeType: 'application/zip', buffer: zip }, 'install-plugin-submit': 'Install Now' }, timeout: Math.max(this.timeoutMs, 300_000), failOnStatusCode: false });
    const page = await res.text();
    const overwrite = load(page)('a[href*="overwrite=update-plugin"], a[href*="overwrite=downgrade-plugin"]').first().attr('href');
    if (!overwrite) return { page, existed: false, replaced: false, noForm: false };
    if (!replace) return { page, existed: true, replaced: false, noForm: false };
    const url = new URL(overwrite.replace(/&amp;/g, '&'), res.url()).toString();
    await assertRequestAllowed(this.site.id, { method: 'GET', url }, this.taskId);
    const again = await this.request.get(url, { timeout: Math.max(this.timeoutMs, 300_000), failOnStatusCode: false });
    return { page: await again.text(), existed: true, replaced: true, noForm: false };
  }

  // ---------------- Rank Math ----------------

  /** Rank Math's own REST endpoint used by its editor sidebar. */
  async rankMathUpdateMeta(postId: number, meta: Record<string, string>): Promise<void> {
    await this.call('POST', '/rankmath/v1/updateMeta', { json: { objectType: 'post', objectID: postId, meta } });
  }
}

function stripTags(s: string): string {
  return s.replace(/<[^>]+>/g, '').trim();
}

async function fetchNonce(request: APIRequestContext, site: SiteRef, timeoutMs: number): Promise<string> {
  let res: APIResponse;
  try {
    res = await request.get(`${site.adminUrl}admin-ajax.php?action=rest-nonce`, { timeout: timeoutMs, failOnStatusCode: false, maxRedirects: 0 });
  } catch (error) {
    throw new TransientError(`${site.name}: WordPress is not reachable (${(error as Error).message.split('\n')[0]}).`);
  }
  const text = (await res.text().catch(() => '')).trim();
  // WordPress nonces are short hex strings; "0" / "-1" mean "not logged in".
  if (res.ok() && /^[a-z0-9]{6,40}$/i.test(text)) return text;
  if (res.status() >= 500) throw new TransientError(`${site.name}: WordPress answered ${res.status()} while checking the session.`);
  throw new LoginRequiredError('wordpress', `${site.name}: not logged in to WordPress (session missing or expired; ${nonceAnswer(site, res.status(), text, res.headers()['location'])}).`, site.id);
}

/**
 * What WordPress answered instead of a session (owner report 2026-11-15: “not logged in” while the website page said
 * signed in). A redirect to another address means the sign-in is kept for that address, not the saved admin address.
 */
export function nonceAnswer(site: Pick<SiteRef, 'adminUrl'>, status: number, text: string, location?: string): string {
  if (status >= 300 && status < 400 && location) {
    try {
      const from = new URL(site.adminUrl);
      const to = new URL(location, site.adminUrl);
      if (/wp-login\.php/.test(to.pathname)) return `WordPress sent the app to its login page (HTTP ${status})`;
      if (to.origin !== from.origin) return `WordPress redirects ${from.origin} to ${to.origin}; set the website's admin address to ${to.origin}${from.pathname} on the website page`;
      return `WordPress redirected the session check to ${to.pathname} (HTTP ${status})`;
    } catch {
      return `WordPress redirected the session check (HTTP ${status})`;
    }
  }
  const shown = text.replace(/\s+/g, ' ').slice(0, 60);
  return `the session check answered HTTP ${status}${shown ? ` “${shown}”` : ''}`;
}
