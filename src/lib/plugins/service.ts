import crypto from 'node:crypto';
import { z } from 'zod';
import { db } from '../db';
import { audit } from '../audit';
import { enqueue } from '../queue';
import { AppError } from '../errors';
import { PluginLinkError, checkPluginLink, type PluginCheck } from '@/wordpress/plugins';

/**
 * Plugins (owner request 2026-12-27): check a link, then install the plugin on one website or many (one control job
 * per website; the worker runs them with each website's WordPress session).
 */

export const checkSchema = z.object({ link: z.string().trim().min(2).max(2000) });

export async function checkPlugin(raw: unknown): Promise<PluginCheck> {
  const { link } = checkSchema.parse(raw);
  try {
    return await checkPluginLink(link);
  } catch (error) {
    if (error instanceof PluginLinkError) throw new AppError(400, 'VALIDATION', error.message);
    throw error;
  }
}

export const installSchema = z.object({
  link: z.string().trim().min(2).max(2000),
  websiteIds: z.array(z.string().min(1).max(40)).min(1, 'Choose at least one website.').max(500),
  activate: z.boolean().default(true),
  replace: z.boolean().default(false),
});

async function queueInstall(row: { id: string; websiteId: string }, attempt: number) {
  await enqueue({ queue: 'control', kind: 'wp.install-plugin', websiteId: row.websiteId, relatedId: row.id, idempotencyKey: `plugin-install:${row.id}:${attempt}`, payload: { installId: row.id }, maxAttempts: 1 });
}

/** Install on the chosen websites: the link is checked again, so every website gets exactly the checked plugin. */
export async function installPlugin(raw: unknown): Promise<{ batchId: string; queued: number; plugin: PluginCheck }> {
  const input = installSchema.parse(raw);
  const plugin = await checkPlugin({ link: input.link });
  const sites = await db.website.findMany({ where: { id: { in: [...new Set(input.websiteIds)] } }, select: { id: true, name: true, active: true } });
  if (!sites.length) throw new AppError(400, 'VALIDATION', 'None of the chosen websites exists.');
  const batchId = crypto.randomUUID();
  for (const site of sites) {
    const row = await db.pluginInstall.create({
      data: { batchId, websiteId: site.id, link: plugin.link, kind: plugin.kind, slug: plugin.slug, zipSha256: plugin.sha256, pluginName: plugin.name, pluginVersion: plugin.version, pluginFile: plugin.pluginId, activate: input.activate, replace: input.replace, message: 'Waiting for the worker…' },
    });
    await queueInstall(row, 1);
  }
  await audit('plugin.install-requested', 'PluginInstall', batchId, { link: plugin.link, kind: plugin.kind, sha256: plugin.sha256, name: plugin.name, version: plugin.version, websites: sites.map((s) => s.name), activate: input.activate, replace: input.replace });
  return { batchId, queued: sites.length, plugin };
}

export interface InstallRow {
  id: string;
  batchId: string;
  websiteId: string;
  websiteName: string;
  link: string;
  kind: string;
  pluginName: string | null;
  pluginVersion: string | null;
  status: string;
  message: string | null;
  activate: boolean;
  replace: boolean;
  createdAt: string;
  finishedAt: string | null;
}

/** The latest installs, newest first. */
export async function listInstalls(limit = 200): Promise<{ rows: InstallRow[]; running: number }> {
  const rows = await db.pluginInstall.findMany({ orderBy: [{ createdAt: 'desc' }], take: Math.min(500, Math.max(1, limit)), include: { website: { select: { name: true } } } });
  return {
    rows: rows.map((r) => ({ id: r.id, batchId: r.batchId, websiteId: r.websiteId, websiteName: r.website.name, link: r.link, kind: r.kind, pluginName: r.pluginName, pluginVersion: r.pluginVersion, status: r.status, message: r.message, activate: r.activate, replace: r.replace, createdAt: r.createdAt.toISOString(), finishedAt: r.finishedAt?.toISOString() ?? null })),
    running: rows.filter((r) => r.status === 'QUEUED' || r.status === 'RUNNING').length,
  };
}

export const retrySchema = z.object({ ids: z.array(z.string().min(1).max(40)).min(1).max(500) });

/** Try failed installs again (e.g. after logging in to the website). */
export async function retryInstalls(raw: unknown): Promise<{ queued: number }> {
  const { ids } = retrySchema.parse(raw);
  const rows = await db.pluginInstall.findMany({ where: { id: { in: ids }, status: 'FAILED' } });
  for (const row of rows) {
    const attempts = await db.queueJob.count({ where: { kind: 'wp.install-plugin', relatedId: row.id } });
    await db.pluginInstall.update({ where: { id: row.id }, data: { status: 'QUEUED', message: 'Waiting for the worker…', finishedAt: null } });
    await queueInstall(row, attempts + 1);
  }
  return { queued: rows.length };
}
