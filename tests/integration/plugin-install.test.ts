import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PrismaClient, Website } from '@prisma/client';
import type { BrowserContext } from 'playwright';
import { setupTestDb } from '../helpers/test-db';
import { configureTestBrowser } from '../helpers/browser';
import { makeZip, pluginHeader } from '../helpers/plugin-zip';
import { startFakeWordPress, type FakeWp } from '../fixtures/fake-wordpress';

/**
 * Plugins (owner request 2026-12-27: “install a plugin on a site from the link I paste, with activation; also in
 * bulk”) against two fake WordPress websites with a real browser session: a wordpress.org plugin through WordPress's
 * plugin API, a ZIP through WordPress's own “Upload Plugin” page, an installed plugin left as it is or replaced, an
 * activation error, and a website where uploads are switched off.
 */
let client: PrismaClient;
let wpA: FakeWp;
let wpB: FakeWp;
let siteA: Website;
let siteB: Website;
let browser: typeof import('@/wordpress/browser');
let service: typeof import('@/lib/plugins/service');
let installer: typeof import('@/wordpress/plugin-install');
let net: typeof import('@/lib/links/net');
let files: http.Server;
let filesPort = 0;

const zips: Record<string, Buffer> = {
  '/seo-helper-1.2.zip': makeZip([{ name: 'seo-helper/', content: '' }, { name: 'seo-helper/seo-helper.php', content: pluginHeader('SEO Helper', '1.2.0') }, { name: 'seo-helper/readme.txt', content: 'readme', deflate: true }]),
  '/seo-helper-1.3.zip': makeZip([{ name: 'seo-helper/seo-helper.php', content: pluginHeader('SEO Helper', '1.3.0') }]),
  '/broken-tool.zip': makeZip([{ name: 'broken-tool/broken-tool.php', content: pluginHeader('Broken Tool', '0.1') }]),
};

/** Run the queued install jobs as the worker does. */
async function runQueued() {
  const jobs = await client.queueJob.findMany({ where: { kind: 'wp.install-plugin', status: 'WAITING' }, orderBy: { createdAt: 'asc' } });
  for (const job of jobs) {
    await installer.runPluginInstall(JSON.parse(job.payload).installId);
    await client.queueJob.update({ where: { id: job.id }, data: { status: 'COMPLETED' } });
  }
}
const rowsOf = async (batchId: string) => client.pluginInstall.findMany({ where: { batchId }, orderBy: { websiteId: 'asc' } });

beforeAll(async () => {
  configureTestBrowser();
  ({ client } = await setupTestDb());
  const { seedAll } = await import('@/lib/seed');
  await seedAll(client);
  browser = await import('@/wordpress/browser');
  const session = await import('@/wordpress/session');
  service = await import('@/lib/plugins/service');
  installer = await import('@/wordpress/plugin-install');
  net = await import('@/lib/links/net');
  browser.onWordPressContext(async (context: BrowserContext) => {
    setTimeout(async () => {
      const page = context.pages()[0];
      if (!page || !/wp-login\.php/.test(page.url())) return;
      await page.fill('#user_login', 'owner').catch(() => {});
      await page.fill('#user_pass', 'owner-typed-this').catch(() => {});
      await page.click('#wp-submit').catch(() => {});
    }, 1200);
  });
  // A local “download site” for the ZIP links (a TEST-ONLY name resolved to 127.0.0.1).
  files = http.createServer((req, res) => {
    const zip = zips[req.url ?? ''];
    if (zip) {
      res.writeHead(200, { 'Content-Type': 'application/zip' });
      return res.end(zip);
    }
    if (req.url === '/download-page') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      return res.end('<!doctype html><html><body><a href="/seo-helper-1.2.zip">Download</a></body></html>');
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((r) => files.listen(0, '127.0.0.1', r));
  filesPort = (files.address() as AddressInfo).port;
  net.setLinkNetworkForTests(async (host) => {
    if (host === 'downloads.example') return [{ address: '127.0.0.1', family: 4 }];
    throw new Error('ENOTFOUND');
  }, ['downloads.example']);

  const directory = { 'classic-editor': { name: 'Classic Editor', version: '1.6.7' } };
  wpA = await startFakeWordPress({ directory, plugins: [{ plugin: 'akismet/akismet', name: 'Akismet Anti-spam', version: '5.3', status: 'inactive' }] });
  wpB = await startFakeWordPress({ directory, fileMods: false });
  const websites = await import('@/lib/websites');
  for (const [wp, name] of [
    [wpA, 'Plugin Site A'],
    [wpB, 'Plugin Site B'],
  ] as const) {
    const created = await websites.createWebsite({ name, publicUrl: wp.url, language: 'en', targetCountry: 'United States', timezone: 'UTC' });
    const site = await client.website.findUniqueOrThrow({ where: { id: created.id } });
    expect((await session.interactiveLogin(site, async () => true, 60_000)).state).toBe('ACTIVE');
  }
  [siteA, siteB] = await client.website.findMany({ orderBy: { name: 'asc' } });
}, 180_000);

afterAll(async () => {
  net.setLinkNetworkForTests(null);
  await browser.closeAllContexts();
  await wpA.close();
  await wpB.close();
  await new Promise((r) => files.close(r));
});

describe('Plugins: install from a link, on one website or many', () => {
  it('a wordpress.org plugin on two websites at once: installed through WordPress’s plugin API and activated', async () => {
    const check = await service.checkPlugin({ link: 'https://wordpress.org/plugins/classic-editor/' });
    expect(check).toMatchObject({ kind: 'WPORG', slug: 'classic-editor', sha256: null });
    const { batchId, queued } = await service.installPlugin({ link: 'https://wordpress.org/plugins/classic-editor/', websiteIds: [siteA.id, siteB.id], activate: true });
    expect(queued).toBe(2);
    await runQueued();
    for (const row of await rowsOf(batchId)) {
      expect(row, row.message ?? '').toMatchObject({ status: 'ACTIVE', pluginFile: 'classic-editor/classic-editor', pluginVersion: '1.6.7' });
      expect(row.message).toBe('Installed Classic Editor 1.6.7 from wordpress.org. Activated.');
    }
    expect(wpA.plugins.get('classic-editor/classic-editor')?.status).toBe('active');
    expect(wpB.plugins.get('classic-editor/classic-editor')?.status).toBe('active');
    // Again: already installed, left as it is.
    const again = await service.installPlugin({ link: 'classic-editor', websiteIds: [siteA.id], activate: true });
    await runQueued();
    expect((await rowsOf(again.batchId))[0]).toMatchObject({ status: 'ACTIVE', message: 'Already installed (version 1.6.7); WordPress updates it from its Updates screen. It is active.' });
  }, 180_000);

  it('a ZIP link: checked first (name, version, SHA-256), uploaded through “Upload Plugin”, confirmed in WordPress’s plugin list and activated', async () => {
    const link = `http://downloads.example:${filesPort}/seo-helper-1.2.zip`;
    const check = await service.checkPlugin({ link });
    expect(check).toMatchObject({ kind: 'ZIP', name: 'SEO Helper', version: '1.2.0', author: 'Test Author', pluginId: 'seo-helper/seo-helper', requiresWp: '6.0', requiresPhp: '7.4' });
    expect(check.sha256).toMatch(/^[0-9a-f]{64}$/);
    const { batchId } = await service.installPlugin({ link, websiteIds: [siteA.id], activate: true });
    await runQueued();
    const [row] = await rowsOf(batchId);
    expect(row, row.message ?? '').toMatchObject({ status: 'ACTIVE', message: 'Installed SEO Helper 1.2.0. Activated.', pluginFile: 'seo-helper/seo-helper' });
    expect(wpA.plugins.get('seo-helper/seo-helper')).toMatchObject({ version: '1.2.0', status: 'active' });
    expect(wpA.uploads()).toBe(1);
  }, 180_000);

  it('an installed plugin is not replaced unless asked; with “Replace”, WordPress’s “Replace current with uploaded” installs the new version', async () => {
    const link = `http://downloads.example:${filesPort}/seo-helper-1.3.zip`;
    const kept = await service.installPlugin({ link, websiteIds: [siteA.id], activate: true, replace: false });
    await runQueued();
    expect((await rowsOf(kept.batchId))[0]).toMatchObject({ status: 'ACTIVE', message: 'Already installed with version 1.2.0; not replaced by 1.3.0 (tick “Replace an installed copy” to install it). It is active.' });
    expect(wpA.plugins.get('seo-helper/seo-helper')?.version).toBe('1.2.0');
    const replaced = await service.installPlugin({ link, websiteIds: [siteA.id], activate: true, replace: true });
    await runQueued();
    expect((await rowsOf(replaced.batchId))[0]).toMatchObject({ status: 'ACTIVE', message: 'Replaced with SEO Helper 1.3.0. It is active.', pluginVersion: '1.3.0' });
    expect(wpA.plugins.get('seo-helper/seo-helper')).toMatchObject({ version: '1.3.0', status: 'active' });
  }, 180_000);

  it('says what went wrong: an activation error, uploads switched off, a link to a web page, a missing wordpress.org plugin', async () => {
    const broken = await service.installPlugin({ link: `http://downloads.example:${filesPort}/broken-tool.zip`, websiteIds: [siteA.id, siteB.id], activate: true });
    await runQueued();
    const [a, b] = await rowsOf(broken.batchId);
    const rowA = a.websiteId === siteA.id ? a : b;
    const rowB = a.websiteId === siteA.id ? b : a;
    expect(rowA).toMatchObject({ status: 'INSTALLED' });
    expect(rowA.message).toMatch(/^Installed Broken Tool 0\.1\. WordPress could not activate it: The plugin generated 312 characters of unexpected output/);
    expect(rowB.status).toBe('FAILED');
    expect(rowB.message).toMatch(/WordPress showed no “Upload Plugin” form .*DISALLOW_FILE_MODS/);
    // A failed one can be tried again (here it fails the same way: uploads are still off).
    expect(await service.retryInstalls({ ids: [rowB.id] })).toEqual({ queued: 1 });
    await runQueued();
    expect((await client.pluginInstall.findUniqueOrThrow({ where: { id: rowB.id } })).status).toBe('FAILED');

    await expect(service.checkPlugin({ link: `http://downloads.example:${filesPort}/download-page` })).rejects.toThrow(/opens a web page, not the ZIP file/);
    const missing = await service.installPlugin({ link: 'no-such-plugin-xyz', websiteIds: [siteA.id], activate: true });
    await runQueued();
    expect((await rowsOf(missing.batchId))[0]).toMatchObject({ status: 'FAILED', message: 'wordpress.org has no plugin “no-such-plugin-xyz”.' });
  }, 180_000);
});
