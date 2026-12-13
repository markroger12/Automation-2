import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import sharp, { type Sharp } from 'sharp';
import { LinkFetchError, safeFetch } from '@/lib/links/net';
import { dataPaths, safeJoin } from '@/lib/paths';

/**
 * Website icons (favicons) for the dashboard (owner request 2026-12-13: "add the websites' favicons, to make it look
 * better, and wherever else it is needed").
 *
 *  - The icon comes from the website itself, the way a browser finds it: the `<link rel="icon">` tags of its home page,
 *    then /favicon.ico, then the Site Icon that WordPress names in /wp-json. No third-party favicon service is asked,
 *    so no one else learns which sites the owner runs.
 *  - Every download goes through safeFetch (SSRF-safe, size and time caps, no cookies). Only the website's own host may
 *    be on a private address (a WordPress on the LAN), as for the app's other requests to its own sites.
 *  - The bytes are never served as they came: they are decoded (ICO included) and drawn again as a 128 × 128 PNG, so
 *    the dashboard only ever shows a plain picture the app made itself.
 *  - Cached in data/site-icons (not user data, not in backups): a found icon is checked again after a week (the old
 *    one is shown meanwhile), a site without one after a day, and after half an hour when the site could not be
 *    reached. A new website address starts over.
 */

export const SITE_ICON_SIZE = 128;
const FRESH_MS = 7 * 24 * 3600_000;
const NONE_RETRY_MS = 24 * 3600_000;
const UNREACHABLE_RETRY_MS = 30 * 60_000;
const STEP_TIMEOUT_MS = 8_000;
const TOTAL_BUDGET_MS = 20_000;
const PAGE_BYTES = 3_000_000;
const ICON_BYTES = 1_000_000;
const USER_AGENT = 'Mozilla/5.0 (compatible; BlogAutomationStudio-SiteIcon/3.0)';
const MAX_CANDIDATES = 4;

type Meta = { publicUrl: string; checkedAt: string; found: boolean; etag?: string; source?: string; reason?: string; unreachable?: boolean };

export type SiteIconResult = { png: Buffer; etag: string; source: string } | null;

/* ------------------------------------------------------------------ discovery */

export type IconCandidate = { url: string; rel: string; size: number; svg: boolean };

function decodeEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_m, dec: string) => String.fromCodePoint(Number(dec)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function attributes(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(tag))) {
    const name = m[1].toLowerCase();
    if (!(name in out)) out[name] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? '').trim();
  }
  return out;
}

function largestSize(sizes: string | undefined): number {
  if (!sizes) return 0;
  if (/\bany\b/i.test(sizes)) return 512;
  let best = 0;
  for (const m of sizes.matchAll(/(\d{1,4})\s*[xX×]\s*(\d{1,4})/g)) best = Math.max(best, Math.min(Number(m[1]), Number(m[2])));
  return best;
}

/** Smaller is better: the smallest icon of at least 96 px, then unknown sizes and SVG, then the largest small one. */
function rank(c: IconCandidate): number {
  if (c.svg) return 3000;
  if (c.size >= 96) return c.size - 96;
  if (c.size === 0) return 5000;
  return 10_000 + (96 - c.size);
}

/** The icons a home page names, best first (only http(s) URLs; `mask-icon` is a one-colour stencil and is left out). */
export function iconCandidates(html: string, pageUrl: string): IconCandidate[] {
  const head = html.slice(0, 600_000);
  let base = pageUrl;
  const baseTag = /<base\b[^>]*>/i.exec(head);
  if (baseTag) {
    const href = attributes(baseTag[0]).href;
    if (href) {
      try {
        base = new URL(href, pageUrl).toString();
      } catch {
        /* keep the page address */
      }
    }
  }
  const seen = new Set<string>();
  const found: IconCandidate[] = [];
  const add = (href: string | undefined, rel: string, size: number, type?: string) => {
    if (!href || href.startsWith('data:')) return;
    let url: URL;
    try {
      url = new URL(href, base);
    } catch {
      return;
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return;
    url.hash = '';
    const key = url.toString();
    if (seen.has(key)) return;
    seen.add(key);
    const svg = /svg/i.test(type ?? '') || /\.svgz?$/i.test(url.pathname);
    found.push({ url: key, rel, size, svg });
  };
  for (const m of head.matchAll(/<link\b[^>]*>/gi)) {
    const a = attributes(m[0]);
    const rels = (a.rel ?? '').toLowerCase().split(/\s+/).filter(Boolean);
    const rel = rels.find((r) => r === 'icon' || r === 'apple-touch-icon' || r === 'apple-touch-icon-precomposed');
    if (!rel) continue;
    const size = largestSize(a.sizes) || (rel.startsWith('apple-touch-icon') ? 180 : 0);
    add(a.href, rel, size, a.type);
  }
  for (const m of head.matchAll(/<meta\b[^>]*>/gi)) {
    const a = attributes(m[0]);
    if ((a.name ?? '').toLowerCase() === 'msapplication-tileimage') add(a.content, 'msapplication-TileImage', 270);
  }
  return found.sort((x, y) => rank(x) - rank(y));
}

/* ------------------------------------------------------------------ decoding */

type Raw = { data: Buffer; width: number; height: number };

/** One picture of a Windows icon (BMP/DIB form) as RGBA, or null when it is a form this does not read. */
function decodeDib(buf: Buffer): Raw | null {
  if (buf.length < 40) return null;
  const headerSize = buf.readUInt32LE(0);
  if (headerSize < 40 || headerSize > 124 || headerSize > buf.length) return null;
  const width = buf.readInt32LE(4);
  const fullHeight = buf.readInt32LE(8);
  const height = Math.abs(fullHeight) / 2;
  const bpp = buf.readUInt16LE(14);
  const compression = buf.readUInt32LE(16);
  if (width < 1 || width > 256 || height < 1 || height > 256 || !Number.isInteger(height)) return null;
  if (compression !== 0 && !(compression === 3 && bpp === 32)) return null;
  if (![1, 4, 8, 24, 32].includes(bpp)) return null;
  const colours = bpp <= 8 ? buf.readUInt32LE(32) || 1 << bpp : 0;
  const paletteAt = headerSize;
  const pixelsAt = paletteAt + colours * 4;
  const stride = Math.floor((width * bpp + 31) / 32) * 4;
  const maskAt = pixelsAt + stride * height;
  const maskStride = Math.floor((width + 31) / 32) * 4;
  if (maskAt > buf.length) return null;
  const hasMask = maskAt + maskStride * height <= buf.length;
  const out = Buffer.alloc(width * height * 4);
  let anyAlpha = false;
  for (let y = 0; y < height; y++) {
    const row = fullHeight > 0 ? height - 1 - y : y; // bottom-up unless the height is negative
    const at = pixelsAt + row * stride;
    for (let x = 0; x < width; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 255;
      if (bpp === 32) {
        b = buf[at + x * 4];
        g = buf[at + x * 4 + 1];
        r = buf[at + x * 4 + 2];
        a = buf[at + x * 4 + 3];
        if (a) anyAlpha = true;
      } else if (bpp === 24) {
        b = buf[at + x * 3];
        g = buf[at + x * 3 + 1];
        r = buf[at + x * 3 + 2];
      } else {
        const bitAt = x * bpp;
        const byte = buf[at + (bitAt >> 3)];
        const index = (byte >> (8 - bpp - (bitAt & 7))) & ((1 << bpp) - 1);
        if (index >= colours) return null;
        const p = paletteAt + index * 4;
        b = buf[p];
        g = buf[p + 1];
        r = buf[p + 2];
      }
      const o = (y * width + x) * 4;
      out[o] = r;
      out[o + 1] = g;
      out[o + 2] = b;
      out[o + 3] = a;
    }
  }
  // Without an alpha channel (or with an empty one), the 1-bit mask after the colours says what is transparent.
  if ((bpp !== 32 || !anyAlpha) && hasMask) {
    for (let y = 0; y < height; y++) {
      const row = fullHeight > 0 ? height - 1 - y : y;
      const at = maskAt + row * maskStride;
      for (let x = 0; x < width; x++) {
        const transparent = (buf[at + (x >> 3)] >> (7 - (x & 7))) & 1;
        out[(y * width + x) * 4 + 3] = transparent ? 0 : 255;
      }
    }
  } else if (bpp === 32 && !anyAlpha) {
    for (let i = 3; i < out.length; i += 4) out[i] = 255;
  }
  return { data: out, width, height };
}

/** The largest picture inside a .ico file: PNG bytes as they are, or a BMP-form picture as RGBA. */
export function icoPicture(buf: Buffer): { png: Buffer } | { raw: Raw } | null {
  if (buf.length < 6 || buf.readUInt16LE(0) !== 0 || buf.readUInt16LE(2) !== 1) return null;
  const count = Math.min(buf.readUInt16LE(4), 64);
  const entries: { size: number; bpp: number; offset: number; length: number }[] = [];
  for (let i = 0; i < count; i++) {
    const at = 6 + i * 16;
    if (at + 16 > buf.length) break;
    const length = buf.readUInt32LE(at + 8);
    const offset = buf.readUInt32LE(at + 12);
    if (!length || offset + length > buf.length) continue;
    entries.push({ size: buf[at] || 256, bpp: buf.readUInt16LE(at + 6), offset, length });
  }
  entries.sort((x, y) => y.size - x.size || y.bpp - x.bpp);
  for (const e of entries) {
    const part = buf.subarray(e.offset, e.offset + e.length);
    if (part.subarray(0, 8).equals(PNG_SIGNATURE)) return { png: part };
    const raw = decodeDib(part);
    if (raw) return { raw };
  }
  return null;
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function kindOf(buf: Buffer): 'png' | 'jpeg' | 'gif' | 'webp' | 'ico' | 'svg' | null {
  if (buf.subarray(0, 8).equals(PNG_SIGNATURE)) return 'png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (buf.subarray(0, 4).toString('latin1') === 'GIF8') return 'gif';
  if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return 'webp';
  if (buf.length >= 6 && buf.readUInt16LE(0) === 0 && buf.readUInt16LE(2) === 1) return 'ico';
  const text = buf.subarray(0, 2048).toString('utf8').replace(/^﻿/, '').trimStart();
  if (/^(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(text)) return 'svg';
  return null;
}

/** An SVG is drawn only when it is self-contained: no DTD, no outside files, fonts or style sheets. */
function plainSvg(text: string): boolean {
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) return false;
  if (/\bhref\s*=\s*["']\s*(?!#|data:image\/(?:png|jpeg|gif|webp);)/i.test(text)) return false;
  if (/url\(\s*["']?\s*(?!#)/i.test(text) || /@import/i.test(text)) return false;
  return true;
}

/**
 * Draw any icon picture again as a square PNG. A picture that fills its square (the usual WordPress Site Icon) keeps
 * it; one with see-through edges gets a little room around it, like an app icon on a tile.
 */
export async function toIconPng(buf: Buffer): Promise<Buffer | null> {
  const kind = kindOf(buf);
  if (!kind) return null;
  let input: Sharp;
  if (kind === 'ico') {
    const picture = icoPicture(buf);
    if (!picture) return null;
    input = 'png' in picture ? sharp(picture.png, { limitInputPixels: 4096 * 4096 }) : sharp(picture.raw.data, { raw: { width: picture.raw.width, height: picture.raw.height, channels: 4 } });
  } else if (kind === 'svg') {
    if (!plainSvg(buf.toString('utf8'))) return null;
    input = sharp(buf, { density: 300, limitInputPixels: 4096 * 4096 });
  } else {
    input = sharp(buf, { limitInputPixels: 4096 * 4096, animated: false });
  }
  try {
    const meta = await input.metadata();
    const width = meta.width ?? 0;
    const height = meta.height ?? 0;
    // A 1 × 1 pixel or a strip is not an icon (some sites answer /favicon.ico with a blank).
    if (width < 10 || height < 10 || width / height > 3 || height / width > 3) return null;
    const square = await input
      .clone()
      .ensureAlpha()
      .resize(SITE_ICON_SIZE, SITE_ICON_SIZE, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .raw()
      .toBuffer({ resolveWithObject: true });
    const { data, info } = square;
    const alphaAt = (x: number, y: number) => data[(y * info.width + x) * info.channels + 3];
    const inset = Math.round(SITE_ICON_SIZE * 0.06);
    const far = SITE_ICON_SIZE - 1 - inset;
    const fills = [alphaAt(inset, inset), alphaAt(far, inset), alphaAt(inset, far), alphaAt(far, far)].every((a) => a > 200);
    const raw = sharp(data, { raw: { width: info.width, height: info.height, channels: info.channels as 4 } });
    if (fills) return await raw.png({ compressionLevel: 9 }).toBuffer();
    const pad = Math.round(SITE_ICON_SIZE * 0.14);
    const inner = await raw.resize(SITE_ICON_SIZE - pad * 2, SITE_ICON_SIZE - pad * 2, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
    return await sharp(inner)
      .extend({ top: pad, bottom: pad, left: pad, right: pad, background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png({ compressionLevel: 9 })
      .toBuffer();
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ fetching */

function ownHosts(publicUrl: string): string[] {
  const host = new URL(publicUrl).hostname.toLowerCase();
  return host.startsWith('www.') ? [host, host.slice(4)] : [host, `www.${host}`];
}

const unreachableCodes = new Set(['DNS', 'TIMEOUT', 'NETWORK']);

/** Find and draw a website's icon. `unreachable` says the site did not answer at all (try again soon). */
export async function fetchSiteIcon(publicUrl: string): Promise<{ png: Buffer; source: string } | { reason: string; unreachable: boolean }> {
  const started = Date.now();
  const trustedHosts = ownHosts(publicUrl);
  const home = new URL(publicUrl);
  const left = () => TOTAL_BUDGET_MS - (Date.now() - started);
  const get = (url: string, accept: string, maxBytes: number) => safeFetch(url, { trustedHosts, timeoutMs: Math.max(1_000, Math.min(STEP_TIMEOUT_MS, left())), maxBytes, accept, userAgent: USER_AGENT });
  let reason = 'the site names no icon';
  let answered = false;
  const tryIcon = async (url: string, source: string) => {
    if (left() <= 0) return null;
    try {
      const res = await get(url, 'image/avif,image/webp,image/png,image/svg+xml,image/*;q=0.8,*/*;q=0.5', ICON_BYTES);
      answered = true;
      if (res.status !== 200) return null;
      const png = await toIconPng(res.buffer);
      return png ? { png, source } : null;
    } catch (error) {
      if (!(error instanceof LinkFetchError) || !unreachableCodes.has(error.code)) answered = true;
      return null;
    }
  };

  const tried = new Set<string>();
  try {
    const page = await get(home.toString(), 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5', PAGE_BYTES);
    answered = true;
    if (page.status === 200) {
      for (const c of iconCandidates(page.body, page.finalUrl).slice(0, MAX_CANDIDATES)) {
        tried.add(c.url);
        const icon = await tryIcon(c.url, c.rel);
        if (icon) return icon;
      }
    } else reason = `the home page answered HTTP ${page.status}`;
  } catch (error) {
    reason = `the home page could not be read (${(error as Error).message.split('\n')[0].slice(0, 120)})`;
    if (error instanceof LinkFetchError && !unreachableCodes.has(error.code)) answered = true;
  }

  const ico = new URL('/favicon.ico', home).toString();
  if (!tried.has(ico)) {
    tried.add(ico);
    const icon = await tryIcon(ico, 'favicon.ico');
    if (icon) return icon;
  }

  // WordPress names its Site Icon in the REST index (WordPress 5.9 and later).
  if (left() > 0) {
    try {
      const base = publicUrl.replace(/\/?$/, '/');
      const res = await get(`${base}wp-json/?_fields=site_icon_url`, 'application/json', 2_000_000);
      answered = true;
      const json = res.status === 200 ? (JSON.parse(res.body) as { site_icon_url?: unknown }) : null;
      const url = typeof json?.site_icon_url === 'string' ? json.site_icon_url : '';
      if (/^https?:\/\//i.test(url) && !tried.has(url)) {
        const icon = await tryIcon(url, 'wordpress-site-icon');
        if (icon) return icon;
      }
    } catch {
      /* not WordPress's REST API, or not reachable */
    }
  }
  return { reason, unreachable: !answered };
}

/* ------------------------------------------------------------------ cache */

function cacheFiles(websiteId: string): { png: string; meta: string } {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(websiteId)) throw new Error('Invalid website id');
  const dir = dataPaths.siteIcons();
  return { png: safeJoin(dir, `${websiteId}.png`), meta: safeJoin(dir, `${websiteId}.json`) };
}

function readMeta(file: string): Meta | null {
  try {
    const meta = JSON.parse(fs.readFileSync(file, 'utf8')) as Meta;
    return typeof meta?.publicUrl === 'string' && typeof meta.checkedAt === 'string' ? meta : null;
  } catch {
    return null;
  }
}

function writeAtomic(file: string, data: Buffer | string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}

const inFlight = new Map<string, Promise<void>>();

async function refresh(websiteId: string, publicUrl: string): Promise<void> {
  const key = `${websiteId}\n${publicUrl}`;
  const running = inFlight.get(key);
  if (running) return running;
  const job = (async () => {
    const files = cacheFiles(websiteId);
    const result = await fetchSiteIcon(publicUrl).catch((error: Error) => ({ reason: error.message, unreachable: true }));
    const checkedAt = new Date().toISOString();
    if ('png' in result) {
      const etag = crypto.createHash('sha256').update(result.png).digest('hex').slice(0, 20);
      writeAtomic(files.png, result.png);
      writeAtomic(files.meta, JSON.stringify({ publicUrl, checkedAt, found: true, etag, source: result.source } satisfies Meta));
      return;
    }
    const old = readMeta(files.meta);
    // A site that did not answer keeps the icon it had (the network may be down for a moment).
    if (result.unreachable && old?.found && old.publicUrl === publicUrl && fs.existsSync(files.png)) {
      writeAtomic(files.meta, JSON.stringify({ ...old, checkedAt } satisfies Meta));
      return;
    }
    writeAtomic(files.meta, JSON.stringify({ publicUrl, checkedAt, found: false, reason: result.reason.slice(0, 300), unreachable: result.unreachable } satisfies Meta));
  })().finally(() => inFlight.delete(key));
  inFlight.set(key, job);
  return job;
}

function cached(files: { png: string }, meta: Meta | null): SiteIconResult {
  if (!meta?.found || !meta.etag) return null;
  try {
    return { png: fs.readFileSync(files.png), etag: meta.etag, source: meta.source ?? 'icon' };
  } catch {
    return null;
  }
}

/** A website's icon as a 128 px PNG, or null when it has none (the dashboard then shows its initials). */
export async function siteIcon(site: { id: string; publicUrl: string }, now = Date.now()): Promise<SiteIconResult> {
  const files = cacheFiles(site.id);
  let meta = readMeta(files.meta);
  if (meta && meta.publicUrl !== site.publicUrl) meta = null; // the website moved: start over
  const age = meta ? now - Date.parse(meta.checkedAt) : Infinity;
  if (meta?.found) {
    // Show the icon we have; look for a newer one in the background once a week.
    if (age > FRESH_MS) void refresh(site.id, site.publicUrl).catch(() => undefined);
    const icon = cached(files, meta);
    if (icon) return icon;
  } else if (meta && age < (meta.unreachable ? UNREACHABLE_RETRY_MS : NONE_RETRY_MS)) {
    return null;
  }
  await refresh(site.id, site.publicUrl).catch(() => undefined);
  const next = readMeta(files.meta);
  return next && next.publicUrl === site.publicUrl ? cached(files, next) : null;
}

/** A 1 × 1 transparent PNG: the answer for a site without an icon (the page then keeps showing its initials). */
export const BLANK_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
