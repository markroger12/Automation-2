import { describe, expect, it } from 'vitest';
import { makeZip, pluginHeader } from '../helpers/plugin-zip';
import { PluginLinkError, parsePluginLink, readZipPlugin } from '@/wordpress/plugins';

/** Owner request (2026-12-27): install a plugin from its link — what the link is, and what the ZIP holds. */
describe('plugin links', () => {
  it('reads wordpress.org pages, download links and plugin names; Dropbox and Google Drive links become downloads', () => {
    expect(parsePluginLink('https://wordpress.org/plugins/seo-by-rank-math/')).toEqual({ kind: 'WPORG', slug: 'seo-by-rank-math', url: 'https://wordpress.org/plugins/seo-by-rank-math/' });
    expect(parsePluginLink('de.wordpress.org/plugins/akismet')).toMatchObject({ kind: 'WPORG', slug: 'akismet' });
    expect(parsePluginLink('https://downloads.wordpress.org/plugin/wordpress-seo.24.1.zip')).toMatchObject({ kind: 'WPORG', slug: 'wordpress-seo' });
    expect(parsePluginLink('  Classic-Editor ')).toMatchObject({ kind: 'WPORG', slug: 'classic-editor' });
    expect(parsePluginLink('https://example.com/files/my-plugin.zip')).toEqual({ kind: 'ZIP', url: 'https://example.com/files/my-plugin.zip' });
    expect(parsePluginLink('https://www.dropbox.com/s/abc/plugin.zip?dl=0')).toEqual({ kind: 'ZIP', url: 'https://www.dropbox.com/s/abc/plugin.zip?dl=1' });
    expect(parsePluginLink('https://drive.google.com/file/d/1AbC_dEf/view?usp=sharing')).toEqual({ kind: 'ZIP', url: 'https://drive.google.com/uc?export=download&id=1AbC_dEf' });
    expect(() => parsePluginLink('https://wordpress.org/news/')).toThrow(/not a plugin page/);
    expect(() => parsePluginLink('ftp://example.com/x.zip')).toThrow(PluginLinkError);
    expect(() => parsePluginLink('')).toThrow(/Paste a plugin link/);
  });
});

describe('plugin ZIPs', () => {
  it('finds the plugin, its id, name, version and author, packed or stored', () => {
    for (const deflate of [false, true]) {
      const zip = makeZip([
        { name: 'my-plugin/', content: '' },
        { name: 'my-plugin/includes/helper.php', content: '<?php // Plugin Name: not the main file (too deep)', deflate },
        { name: 'my-plugin/readme.txt', content: '=== My Plugin ===', deflate },
        { name: 'my-plugin/my-plugin.php', content: pluginHeader('My Plugin', '2.3.1'), deflate },
      ]);
      expect(readZipPlugin(zip)).toMatchObject({ folder: 'my-plugin', id: 'my-plugin/my-plugin', name: 'My Plugin', version: '2.3.1', author: 'Test Author', requiresWp: '6.0', requiresPhp: '7.4', files: 3 });
    }
    // A single-file plugin at the top of the ZIP.
    expect(readZipPlugin(makeZip([{ name: 'hello.php', content: pluginHeader('Hello', '1.0') }]))).toMatchObject({ folder: null, id: 'hello', name: 'Hello' });
  });

  it('refuses what is not a plugin: a theme, a ZIP without a plugin header, file names leaving the folder, not a ZIP', () => {
    expect(() => readZipPlugin(makeZip([{ name: 'my-theme/style.css', content: '/*\nTheme Name: My Theme\n*/' }, { name: 'my-theme/index.php', content: '<?php' }]))).toThrow(/a WordPress theme, not a plugin/);
    expect(() => readZipPlugin(makeZip([{ name: 'stuff/notes.txt', content: 'hi' }, { name: 'stuff/a.php', content: '<?php echo 1;' }]))).toThrow(/no WordPress plugin in it/);
    expect(() => readZipPlugin(makeZip([{ name: '../evil.php', content: pluginHeader('Evil', '1') }]))).toThrow(/leave its folder/);
    expect(() => readZipPlugin(Buffer.from('<html>Download page</html>'))).toThrow(/did not give a ZIP/);
  });
});
