import fs from 'node:fs';
import { load } from 'cheerio';
import { db } from '@/lib/db';
import { audit } from '@/lib/audit';
import { log } from '@/lib/log';
import { LoginRequiredError } from '@/lib/pipeline-errors';
import { WpApiError, WpClient, type WpPlugin } from './client';
import { siteRef, withWordPressSession } from './session';
import { pluginZipPath, readZipPlugin } from './plugins';

/**
 * Install a plugin on one website (control job wp.install-plugin; owner request 2026-12-27), with the owner's own
 * WordPress session: a wordpress.org plugin through WordPress's plugin API (WordPress downloads it itself), a ZIP
 * through WordPress's own “Upload Plugin” page. WordPress's plugin list then confirms the plugin and its version, and
 * it is activated when asked. Nothing is installed without the install_plugins right of the signed-in account.
 */

export class PluginInstallError extends Error {}

type Outcome = { status: 'ACTIVE' | 'INSTALLED'; message: string; plugin: WpPlugin };

const ACTIVE = (p: WpPlugin | undefined) => p?.status === 'active' || p?.status === 'network-active';

/** The text WordPress shows on its result page (an error, or what it did), for the owner. */
function pageMessage(html: string): string {
  const $ = load(html);
  const parts = $('.wrap p, .wrap .error, #error-page p, .wp-die-message')
    .toArray()
    .map((e) => $(e).text().replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  return [...new Set(parts)].join(' ').slice(0, 400);
}

/** Activate when asked; an activation error leaves the plugin installed and says why. */
async function activateIfAsked(client: WpClient, plugin: WpPlugin, activate: boolean, done: string): Promise<Outcome> {
  if (!activate || ACTIVE(plugin)) return { status: ACTIVE(plugin) ? 'ACTIVE' : 'INSTALLED', message: `${done}${ACTIVE(plugin) ? ' It is active.' : ''}`, plugin };
  try {
    const p = await client.setPluginStatus(plugin.plugin, 'active');
    return { status: ACTIVE(p) ? 'ACTIVE' : 'INSTALLED', message: `${done} Activated.`, plugin: p };
  } catch (error) {
    const reason = error instanceof WpApiError ? error.message.replace(/^WordPress answered \d+ for [^:]+: /, '') : (error as Error).message;
    return { status: 'INSTALLED', message: `${done} WordPress could not activate it: ${reason}`, plugin };
  }
}

async function fromDirectory(client: WpClient, slug: string, activate: boolean): Promise<Outcome> {
  try {
    const p = await client.installDirectoryPlugin(slug, activate);
    return { status: ACTIVE(p) ? 'ACTIVE' : 'INSTALLED', message: `Installed ${p.name}${p.version ? ` ${p.version}` : ''} from wordpress.org.${ACTIVE(p) ? ' Activated.' : ''}`, plugin: p };
  } catch (error) {
    if (error instanceof WpApiError && error.code === 'folder_exists') {
      const existing = (await client.listPlugins()).find((p) => p.plugin.split('/')[0] === slug);
      if (!existing) throw new PluginInstallError(`WordPress says a folder “${slug}” already exists, but lists no such plugin. Check Plugins in WordPress.`);
      return activateIfAsked(client, existing, activate, `Already installed (version ${existing.version ?? 'unknown'}); WordPress updates it from its Updates screen.`);
    }
    if (error instanceof WpApiError) {
      if (error.code === 'plugins_api_failed') throw new PluginInstallError(`wordpress.org has no plugin “${slug}”.`);
      if (error.status === 403) throw new PluginInstallError('WordPress refused: the signed-in account may not install plugins on this website.');
      throw new PluginInstallError(error.message.replace(/^WordPress answered (\d+) for [^:]+: /, 'WordPress answered $1: '));
    }
    throw error;
  }
}

async function fromZip(client: WpClient, sha256: string, activate: boolean, replace: boolean): Promise<Outcome> {
  const file = pluginZipPath(sha256);
  if (!fs.existsSync(file)) throw new PluginInstallError('The checked ZIP is no longer on this PC. Check the link again and install again.');
  const zip = fs.readFileSync(file);
  const info = readZipPlugin(zip);
  const label = `${info.name}${info.version ? ` ${info.version}` : ''}`;
  const find = (list: WpPlugin[]) => list.find((p) => p.plugin === info.id) ?? list.find((p) => p.name === info.name);
  const before = find(await client.listPlugins());
  if (before && before.version === info.version && !replace) return activateIfAsked(client, before, activate, `${label} is already installed.`);
  const up = await client.uploadPluginZip(zip, `${info.folder ?? info.id}.zip`, replace);
  if (up.noForm) {
    const said = pageMessage(up.page);
    throw new PluginInstallError(`WordPress showed no “Upload Plugin” form${said ? ` (“${said.slice(0, 160)}”)` : ''}. Plugin uploads may be switched off on this website (DISALLOW_FILE_MODS), or the account may not install plugins.`);
  }
  const after = find(await client.listPlugins());
  if (!after) {
    const said = pageMessage(up.page);
    throw new PluginInstallError(`WordPress did not install the plugin${said ? `: “${said}”` : '.'}`);
  }
  if (up.existed && !up.replaced) {
    return activateIfAsked(client, after, activate, `Already installed with version ${after.version ?? 'unknown'}; not replaced by ${info.version ?? 'the uploaded version'} (tick “Replace an installed copy” to install it).`);
  }
  if (info.version && after.version && after.version !== info.version) throw new PluginInstallError(`WordPress lists version ${after.version} after the upload, not ${info.version}: ${pageMessage(up.page) || 'the upload did not take effect.'}`);
  return activateIfAsked(client, after, activate, up.replaced ? `Replaced with ${label}.` : `Installed ${label}.`);
}

/** Run one install (the worker). The result is stored on the row; the job itself always finishes. */
export async function runPluginInstall(installId: string): Promise<{ status: string; message: string }> {
  const row = await db.pluginInstall.findUnique({ where: { id: installId }, include: { website: true } });
  if (!row) return { status: 'MISSING', message: 'The install was deleted.' };
  const site = row.website;
  await db.pluginInstall.update({ where: { id: row.id }, data: { status: 'RUNNING', message: 'Installing…' } });
  let status: string;
  let message: string;
  let pluginFile: string | null = row.pluginFile;
  let version: string | null = row.pluginVersion;
  try {
    const out = await withWordPressSession(site, `install the plugin ${row.pluginName ?? row.slug ?? ''}`.trim(), async (context) => {
      const client = await WpClient.connect(context, siteRef(site));
      const me = await client.currentUser();
      if (!me.capabilities.install_plugins) throw new PluginInstallError(`The signed-in account (${me.name}) may not install plugins on this website: an administrator account is needed.`);
      if (row.kind === 'WPORG') return fromDirectory(client, row.slug!, row.activate);
      return fromZip(client, row.zipSha256!, row.activate, row.replace);
    });
    status = out.status;
    message = out.message;
    pluginFile = out.plugin.plugin;
    version = out.plugin.version ?? version;
  } catch (error) {
    status = 'FAILED';
    message = error instanceof LoginRequiredError ? `${error.message.trim()} Then press Retry.` : (error as Error).message;
  }
  await db.pluginInstall.update({ where: { id: row.id }, data: { status, message, pluginFile, pluginVersion: version, finishedAt: new Date() } });
  await log({ category: 'wordpress', message: `${site.name}: plugin ${row.pluginName ?? row.slug ?? row.link} — ${message}` });
  await audit('plugin.install', 'Website', site.id, { installId: row.id, link: row.link, kind: row.kind, sha256: row.zipSha256, status, pluginFile, version });
  return { status, message };
}
