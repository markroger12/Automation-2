import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { dataPaths } from '@/lib/paths';
import { safeFetch } from '@/lib/links/net';

/**
 * Plugins from a link (owner request 2026-12-27: “an option to add plugins to a site from the plugin's link, with
 * activation; also in bulk”). What a link is, what its ZIP holds, and the ZIP kept for the websites. No WordPress here
 * (see plugin-install.ts).
 *
 * A plugin runs code on the website, so a ZIP is checked before anything is installed: it must be a real ZIP with a
 * WordPress plugin header (“Plugin Name:”), and the owner sees its name, version, author and SHA-256 first.
 */

export class PluginLinkError extends Error {}

export type PluginLink = { kind: 'WPORG'; slug: string; url: string } | { kind: 'ZIP'; url: string };

const SLUG = /^[a-z0-9][a-z0-9-]{0,99}$/;

/**
 * What the owner pasted: a wordpress.org plugin page (any language), a wordpress.org download link, a plugin's
 * directory name (“rank-math”), or a link to a ZIP file (Dropbox and Google Drive share links are turned into
 * download links).
 */
export function parsePluginLink(raw: string): PluginLink {
  const text = raw.trim();
  if (!text) throw new PluginLinkError('Paste a plugin link.');
  if (SLUG.test(text.toLowerCase()) && !text.includes('.')) {
    const slug = text.toLowerCase();
    return { kind: 'WPORG', slug, url: `https://wordpress.org/plugins/${slug}/` };
  }
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text) && !/^https?:\/\//i.test(text)) throw new PluginLinkError('Only http(s) links can be used.');
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    throw new PluginLinkError('This is not a link. Paste a wordpress.org plugin page, a plugin name (e.g. rank-math) or a link to the plugin’s ZIP file.');
  }
  if (!['http:', 'https:'].includes(url.protocol)) throw new PluginLinkError('Only http(s) links can be used.');
  const host = url.hostname.toLowerCase();
  if (host === 'wordpress.org' || host.endsWith('.wordpress.org')) {
    const page = /^\/plugins\/([a-z0-9-]+)\/?/i.exec(url.pathname);
    if (page && host !== 'downloads.wordpress.org') return { kind: 'WPORG', slug: page[1].toLowerCase(), url: `https://wordpress.org/plugins/${page[1].toLowerCase()}/` };
    const dl = /^\/plugin\/([a-z0-9-]+)(?:\.[^/]*)?\.zip$/i.exec(url.pathname);
    if (host === 'downloads.wordpress.org' && dl) return { kind: 'WPORG', slug: dl[1].toLowerCase(), url: `https://wordpress.org/plugins/${dl[1].toLowerCase()}/` };
    throw new PluginLinkError('This wordpress.org link is not a plugin page. Open the plugin on wordpress.org/plugins and copy its address.');
  }
  // Share links that open a page, not the file.
  if (host.endsWith('dropbox.com')) {
    url.searchParams.set('dl', '1');
    return { kind: 'ZIP', url: url.toString() };
  }
  if (host === 'drive.google.com') {
    const id = /\/file\/d\/([^/]+)/.exec(url.pathname)?.[1] ?? url.searchParams.get('id');
    if (id) return { kind: 'ZIP', url: `https://drive.google.com/uc?export=download&id=${encodeURIComponent(id)}` };
  }
  return { kind: 'ZIP', url: url.toString() };
}

export interface ZipPlugin {
  /** The plugin's folder in the ZIP (WordPress installs it under wp-content/plugins/<folder>); null for a single file. */
  folder: string | null;
  /** WordPress's id of the plugin: folder/main-file without “.php” (e.g. “akismet/akismet”). */
  id: string;
  name: string;
  version: string | null;
  author: string | null;
  description: string | null;
  requiresWp: string | null;
  requiresPhp: string | null;
  files: number;
  /** Size of the files when unpacked. */
  unpackedBytes: number;
}

const MAX_ENTRIES = 30_000;
const MAX_UNPACKED = 300 * 1024 * 1024;

interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  size: number;
  localOffset: number;
}

/** The ZIP's file list (central directory). Throws PluginLinkError when it is not a ZIP. */
function zipEntries(buf: Buffer): ZipEntry[] {
  if (buf.length < 22 || buf.readUInt32LE(0) !== 0x04034b50) throw new PluginLinkError('The link did not give a ZIP file.');
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new PluginLinkError('The ZIP file is damaged (its file list is missing). Download it again.');
  const count = buf.readUInt16LE(eocd + 10);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (count === 0xffff || cdOffset === 0xffffffff) throw new PluginLinkError('This ZIP is too large for a plugin (ZIP64).');
  if (count > MAX_ENTRIES) throw new PluginLinkError(`The ZIP has ${count} files: too many for a plugin.`);
  const entries: ZipEntry[] = [];
  let p = cdOffset;
  for (let i = 0; i < count; i++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new PluginLinkError('The ZIP file is damaged (its file list is broken). Download it again.');
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    entries.push({ method: buf.readUInt16LE(p + 10), compressedSize: buf.readUInt32LE(p + 20), size: buf.readUInt32LE(p + 24), localOffset: buf.readUInt32LE(p + 42), name: buf.subarray(p + 46, p + 46 + nameLen).toString('utf8') });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

function zipRead(buf: Buffer, e: ZipEntry, maxBytes: number): Buffer {
  const p = e.localOffset;
  if (p + 30 > buf.length || buf.readUInt32LE(p) !== 0x04034b50) throw new PluginLinkError('The ZIP file is damaged. Download it again.');
  const start = p + 30 + buf.readUInt16LE(p + 26) + buf.readUInt16LE(p + 28);
  const data = buf.subarray(start, start + e.compressedSize);
  if (e.method === 0) return data.subarray(0, maxBytes);
  if (e.method === 8) {
    try {
      return zlib.inflateRawSync(data, { maxOutputLength: Math.max(maxBytes, e.size) });
    } catch {
      throw new PluginLinkError('The ZIP file is damaged (a file could not be unpacked). Download it again.');
    }
  }
  throw new PluginLinkError(`The ZIP uses a packing method WordPress cannot read (${e.method}).`);
}

/** A header line of a plugin's main file (as WordPress's get_file_data). */
function header(text: string, field: string): string | null {
  const m = new RegExp(`^[ \\t/*#@]*${field}:(.*)$`, 'mi').exec(text);
  const v = m?.[1].replace(/\s*(?:\*\/|\?>).*$/, '').trim();
  return v ? v : null;
}

/**
 * What a plugin ZIP holds: like WordPress, the plugin is the PHP file at the top of the ZIP or of its one folder that
 * has a “Plugin Name:” header. A theme or any other ZIP is refused.
 */
export function readZipPlugin(buf: Buffer): ZipPlugin {
  const entries = zipEntries(buf);
  const files = entries.filter((e) => !e.name.endsWith('/'));
  if (files.some((e) => e.name.includes('..') || e.name.startsWith('/') || e.name.includes('\\'))) throw new PluginLinkError('The ZIP has file names that leave its folder; it is not a normal plugin and was refused.');
  const unpackedBytes = files.reduce((n, e) => n + e.size, 0);
  if (unpackedBytes > MAX_UNPACKED) throw new PluginLinkError(`The ZIP unpacks to ${Math.round(unpackedBytes / 1024 / 1024)} MB: too large for a plugin.`);
  // The main file: a .php at the top level or one folder down (WordPress looks no deeper).
  const candidates = files.filter((e) => /\.php$/i.test(e.name) && e.name.split('/').length <= 2).sort((a, b) => a.name.split('/').length - b.name.split('/').length || a.name.length - b.name.length);
  for (const e of candidates.slice(0, 200)) {
    const text = zipRead(buf, e, 8192).subarray(0, 8192).toString('utf8');
    const name = header(text, 'Plugin Name');
    if (!name) continue;
    const parts = e.name.split('/');
    const folder = parts.length === 2 ? parts[0] : null;
    return {
      folder,
      id: e.name.replace(/\.php$/i, ''),
      name,
      version: header(text, 'Version'),
      author: header(text, 'Author')?.replace(/<[^>]+>/g, '') ?? null,
      description: header(text, 'Description'),
      requiresWp: header(text, 'Requires at least'),
      requiresPhp: header(text, 'Requires PHP'),
      files: files.length,
      unpackedBytes,
    };
  }
  const style = files.find((e) => /^([^/]+\/)?style\.css$/i.test(e.name));
  if (style && header(zipRead(buf, style, 8192).toString('utf8'), 'Theme Name')) throw new PluginLinkError('This ZIP is a WordPress theme, not a plugin.');
  throw new PluginLinkError('The ZIP has no WordPress plugin in it (no PHP file with a “Plugin Name:” header at its top).');
}

export interface PluginCheck {
  kind: 'WPORG' | 'ZIP';
  /** The link as given and the address used. */
  link: string;
  url: string;
  slug: string | null;
  name: string;
  version: string | null;
  author: string | null;
  requiresWp: string | null;
  requiresPhp: string | null;
  /** ZIP: its SHA-256 (also its file name in data/plugins), size, and WordPress's id of the plugin. */
  sha256: string | null;
  bytes: number | null;
  pluginId: string | null;
  notes: string[];
}

const MAX_ZIP_BYTES = 64 * 1024 * 1024;

/** The plugin's details from wordpress.org (null when wordpress.org cannot be reached). */
async function directoryInfo(slug: string): Promise<{ name: string; version: string | null; author: string | null; requires: string | null; requiresPhp: string | null } | 'missing' | null> {
  try {
    const res = await safeFetch(`https://api.wordpress.org/plugins/info/1.2/?action=plugin_information&request%5Bslug%5D=${encodeURIComponent(slug)}&request%5Bfields%5D%5Bsections%5D=0`, { timeoutMs: 20_000, maxBytes: 2_000_000 });
    const json = JSON.parse(res.body) as { name?: string; version?: string; author?: string; requires?: string | false; requires_php?: string | false; error?: string };
    if (json.error || res.status === 404) return 'missing';
    if (!json.name) return null;
    return { name: json.name.replace(/&#8211;/g, '–').replace(/&amp;/g, '&'), version: json.version ?? null, author: json.author ? json.author.replace(/<[^>]+>/g, '') : null, requires: json.requires || null, requiresPhp: json.requires_php || null };
  } catch {
    return null;
  }
}

/** Where a checked ZIP is kept until it is installed. */
export const pluginZipPath = (sha256: string) => path.join(dataPaths.plugins(), `${sha256}.zip`);

/** Google Drive answers big files with a “can't scan for viruses” page: its download button is followed once. */
function driveConfirmUrl(html: string, base: string): string | null {
  const form = /<form[^>]+id="download-form"[^>]+action="([^"]+)"[^>]*>([\s\S]*?)<\/form>/i.exec(html);
  if (!form) return null;
  const url = new URL(form[1].replace(/&amp;/g, '&'), base);
  for (const m of form[2].matchAll(/<input[^>]+name="([^"]+)"[^>]+value="([^"]*)"/gi)) url.searchParams.set(m[1], m[2].replace(/&amp;/g, '&'));
  return url.toString();
}

/**
 * Check a link before installing: a wordpress.org plugin is looked up there; a ZIP is downloaded, checked and kept in
 * data/plugins by its SHA-256 (the websites get exactly the file the owner saw).
 */
export async function checkPluginLink(raw: string): Promise<PluginCheck> {
  const link = parsePluginLink(raw);
  if (link.kind === 'WPORG') {
    const info = await directoryInfo(link.slug);
    if (info === 'missing') throw new PluginLinkError(`wordpress.org has no plugin “${link.slug}”. Check the link.`);
    return {
      kind: 'WPORG',
      link: raw.trim(),
      url: link.url,
      slug: link.slug,
      name: info?.name ?? link.slug,
      version: info?.version ?? null,
      author: info?.author ?? null,
      requiresWp: info?.requires ?? null,
      requiresPhp: info?.requiresPhp ?? null,
      sha256: null,
      bytes: null,
      pluginId: null,
      notes: info ? ['WordPress downloads it from wordpress.org itself, in its newest version.'] : ['wordpress.org could not be reached from this PC to show the details; WordPress installs it from wordpress.org itself.'],
    };
  }
  let res;
  try {
    res = await safeFetch(link.url, { timeoutMs: 180_000, maxBytes: MAX_ZIP_BYTES, maxRedirects: 8 });
    if (/^text\/html/i.test(res.contentType) && /drive\.google\.com|drive\.usercontent\.google\.com/.test(res.finalUrl)) {
      const next = driveConfirmUrl(res.body, res.finalUrl);
      if (next) res = await safeFetch(next, { timeoutMs: 180_000, maxBytes: MAX_ZIP_BYTES, maxRedirects: 8 });
    }
  } catch (error) {
    throw new PluginLinkError(`The ZIP could not be downloaded: ${(error as Error).message}`);
  }
  if (res.status !== 200) throw new PluginLinkError(`The link answered ${res.status} instead of the ZIP file. Check that it is a direct download link (not a page that needs a login).`);
  const buf = res.buffer;
  if (buf.length >= MAX_ZIP_BYTES) throw new PluginLinkError('The file is larger than 64 MB: too large for a plugin.');
  if (buf.length < 4 || buf.readUInt32LE(0) !== 0x04034b50) {
    const isPage = /^text\/html/i.test(res.contentType) || /^\s*</.test(res.body.slice(0, 200));
    throw new PluginLinkError(isPage ? 'The link opens a web page, not the ZIP file. Use the file’s direct download link (on the download page, copy the address of the download button).' : 'The link did not give a ZIP file.');
  }
  const plugin = readZipPlugin(buf);
  const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
  fs.mkdirSync(dataPaths.plugins(), { recursive: true });
  const file = pluginZipPath(sha256);
  if (!fs.existsSync(file)) fs.writeFileSync(file, buf);
  return {
    kind: 'ZIP',
    link: raw.trim(),
    url: link.url,
    slug: plugin.folder,
    name: plugin.name,
    version: plugin.version,
    author: plugin.author,
    requiresWp: plugin.requiresWp,
    requiresPhp: plugin.requiresPhp,
    sha256,
    bytes: buf.length,
    pluginId: plugin.id,
    notes: [`${plugin.files} files, ${Math.max(1, Math.round(plugin.unpackedBytes / 1024))} KB unpacked.`],
  };
}
