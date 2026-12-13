import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as net from '@/lib/links/net';
import { dataPaths } from '@/lib/paths';
import { SITE_ICON_SIZE, fetchSiteIcon, iconCandidates, icoPicture, siteIcon, toIconPng } from '@/lib/site-icons';
import { siteHue, siteInitials } from '@/components/site-icon';

const square = (size: number, rgb: [number, number, number], alpha = 1) => sharp({ create: { width: size, height: size, channels: 4, background: { r: rgb[0], g: rgb[1], b: rgb[2], alpha } } }).png().toBuffer();

/** A Windows icon with one 16 × 16 picture in the old BMP form (24-bit colour + 1-bit mask): blue, top-left pixel see-through. */
function bmpIco(): Buffer {
  const w = 16;
  const h = 16;
  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0);
  header.writeInt32LE(w, 4);
  header.writeInt32LE(h * 2, 8);
  header.writeUInt16LE(1, 12);
  header.writeUInt16LE(24, 14);
  const stride = Math.floor((w * 24 + 31) / 32) * 4;
  const pixels = Buffer.alloc(stride * h);
  for (let row = 0; row < h; row++) for (let x = 0; x < w; x++) pixels[row * stride + x * 3] = 255; // B G R
  const maskStride = 4;
  const mask = Buffer.alloc(maskStride * h);
  mask[(h - 1) * maskStride] = 0x80; // rows are stored bottom-up: the last row is the top one
  const dib = Buffer.concat([header, pixels, mask]);
  const dir = Buffer.alloc(22);
  dir.writeUInt16LE(0, 0);
  dir.writeUInt16LE(1, 2);
  dir.writeUInt16LE(1, 4);
  dir[6] = w;
  dir[7] = h;
  dir.writeUInt16LE(1, 10);
  dir.writeUInt16LE(24, 12);
  dir.writeUInt32LE(dib.length, 14);
  dir.writeUInt32LE(22, 18);
  return Buffer.concat([dir, dib]);
}

function pngIco(png: Buffer, size: number): Buffer {
  const dir = Buffer.alloc(22);
  dir.writeUInt16LE(1, 2);
  dir.writeUInt16LE(1, 4);
  dir[6] = size >= 256 ? 0 : size;
  dir[7] = size >= 256 ? 0 : size;
  dir.writeUInt16LE(1, 10);
  dir.writeUInt16LE(32, 12);
  dir.writeUInt32LE(png.length, 14);
  dir.writeUInt32LE(22, 18);
  return Buffer.concat([dir, png]);
}

async function pixel(png: Buffer, x: number, y: number) {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const o = (y * info.width + x) * 4;
  return { r: data[o], g: data[o + 1], b: data[o + 2], a: data[o + 3], width: info.width, height: info.height };
}

describe('finding the icon a home page names', () => {
  it('reads WordPress Site Icon tags and prefers the smallest icon of at least 96 px', () => {
    const html = `<!doctype html><html><head>
      <link rel="icon" href="https://celeb.example/wp-content/uploads/cropped-logo-32x32.png" sizes="32x32" />
      <link rel="icon" href="https://celeb.example/wp-content/uploads/cropped-logo-192x192.png" sizes="192x192" />
      <link rel="apple-touch-icon" href="/wp-content/uploads/cropped-logo-180x180.png" />
      <link rel="mask-icon" href="/safari.svg" color="#000" />
      <link rel="stylesheet" href="/style.css" />
      <meta name="msapplication-TileImage" content="https://celeb.example/wp-content/uploads/cropped-logo-270x270.png" />
    </head><body></body></html>`;
    const found = iconCandidates(html, 'https://celeb.example/');
    expect(found.map((c) => c.url)).toEqual([
      'https://celeb.example/wp-content/uploads/cropped-logo-180x180.png',
      'https://celeb.example/wp-content/uploads/cropped-logo-192x192.png',
      'https://celeb.example/wp-content/uploads/cropped-logo-270x270.png',
      'https://celeb.example/wp-content/uploads/cropped-logo-32x32.png',
    ]);
    expect(found.some((c) => c.url.endsWith('.svg') || c.url.endsWith('.css'))).toBe(false);
  });

  it('resolves relative addresses (and <base>), decodes entities and skips data: and other schemes', () => {
    const html = `<head><base href="https://cdn.example/assets/">
      <link rel='shortcut icon' href='icons/fav.ico?v=2&amp;x=1'>
      <link rel="icon" href="data:image/png;base64,AAAA">
      <link rel="icon" href="javascript:alert(1)">
      <link href="/logo.svg" rel="icon" type="image/svg+xml" sizes="any"></head>`;
    const found = iconCandidates(html, 'https://site.example/blog/');
    expect(found.map((c) => c.url)).toEqual(['https://cdn.example/logo.svg', 'https://cdn.example/assets/icons/fav.ico?v=2&x=1']);
    expect(found[0].svg).toBe(true);
  });
});

describe('drawing an icon again as a square PNG', () => {
  it('reads an old BMP-form .ico picture with its transparency mask', async () => {
    const picture = icoPicture(bmpIco());
    expect(picture && 'raw' in picture).toBe(true);
    if (!picture || !('raw' in picture)) return;
    const { data, width, height } = picture.raw;
    expect([width, height]).toEqual([16, 16]);
    expect([...data.subarray(0, 4)]).toEqual([0, 0, 255, 0]); // top-left: see-through
    expect([...data.subarray(4, 8)]).toEqual([0, 0, 255, 255]); // the next one: blue
    const png = await toIconPng(bmpIco());
    expect(png).not.toBeNull();
    const middle = await pixel(png!, SITE_ICON_SIZE / 2, SITE_ICON_SIZE / 2);
    expect(middle).toMatchObject({ width: SITE_ICON_SIZE, height: SITE_ICON_SIZE, b: 255, a: 255 });
    expect(middle.r).toBeLessThan(10);
  });

  it('takes the largest PNG picture inside an .ico, and keeps a full square icon edge to edge', async () => {
    const red = await square(64, [220, 20, 20]);
    const picture = icoPicture(pngIco(red, 64));
    expect(picture && 'png' in picture).toBe(true);
    const png = await toIconPng(pngIco(red, 64));
    const corner = await pixel(png!, 2, 2);
    expect(corner).toMatchObject({ width: 128, height: 128, a: 255 });
    expect(corner.r).toBeGreaterThan(200);
  });

  it('gives an icon with see-through edges some room, like an app icon on a tile', async () => {
    const dot = await sharp({ create: { width: 64, height: 64, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
      .composite([{ input: await square(32, [0, 160, 0]), left: 16, top: 16 }])
      .png()
      .toBuffer();
    const png = await toIconPng(dot);
    expect((await pixel(png!, 4, 4)).a).toBe(0);
    expect(await pixel(png!, 64, 64)).toMatchObject({ g: 160, a: 255 });
  });

  it('refuses what is not an icon: a 1 × 1 blank, a web page, an SVG that loads outside files', async () => {
    expect(await toIconPng(await square(1, [0, 0, 0], 0))).toBeNull();
    expect(await toIconPng(Buffer.from('<!doctype html><title>Not found</title>'))).toBeNull();
    expect(await toIconPng(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><image href="file:///etc/passwd" width="16" height="16"/></svg>'))).toBeNull();
    expect(await toIconPng(Buffer.from('<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]><svg xmlns="http://www.w3.org/2000/svg">&x;</svg>'))).toBeNull();
    const plain = await toIconPng(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" fill="#f0a"/></svg>'));
    expect(plain).not.toBeNull();
    expect(await pixel(plain!, 64, 64)).toMatchObject({ r: 255, b: 170, a: 255 });
  });
});

describe('the initials tile', () => {
  it('uses the first letters of the first two words, and one steady colour per site', () => {
    expect(siteInitials('Celebritytalks Co')).toBe('CC');
    expect(siteInitials('Infofolks')).toBe('I');
    expect(siteInitials('verified-facts.com')).toBe('VF');
    expect(siteInitials('Über Leben')).toBe('ÜL');
    expect(siteInitials('  ')).toBe('?');
    expect(siteHue('Easy Vibs')).toBe(siteHue('easy vibs'));
    expect(siteHue('Easy Vibs')).not.toBe(siteHue('Wellbrity'));
  });
});

describe('fetching and caching a website icon', () => {
  let server: http.Server;
  let port = 0;
  const hits: string[] = [];
  let red192: Buffer;
  let blue32: Buffer;
  const hosts = ['wp.example', 'ico.example', 'bare.example', 'wpjson.example', 'moved.example'];

  beforeAll(async () => {
    red192 = await square(192, [230, 30, 30]);
    blue32 = await square(32, [20, 40, 230]);
    server = http.createServer((req, res) => {
      const host = (req.headers.host ?? '').split(':')[0];
      const url = req.url ?? '/';
      hits.push(`${host}${url}`);
      const send = (status: number, type: string, body: Buffer | string) => {
        res.writeHead(status, { 'content-type': type });
        res.end(body);
      };
      if (host === 'wp.example') {
        if (url === '/') return send(200, 'text/html', `<head><link rel="icon" href="/up/icon-32x32.png" sizes="32x32"><link rel="icon" href="/up/icon-192x192.png" sizes="192x192"></head>`);
        if (url === '/up/icon-192x192.png') return send(200, 'image/png', red192);
        if (url === '/up/icon-32x32.png') return send(200, 'image/png', blue32);
      }
      if (host === 'ico.example') {
        if (url === '/') return send(200, 'text/html', '<head><title>No icon tags</title></head>');
        if (url === '/favicon.ico') return send(200, 'image/x-icon', bmpIco());
      }
      if (host === 'bare.example' && url === '/') return send(200, 'text/html', '<head><title>Plain</title></head>');
      if (host === 'wpjson.example') {
        if (url === '/') return send(403, 'text/html', 'Forbidden');
        if (url.startsWith('/wp-json/')) return send(200, 'application/json', JSON.stringify({ site_icon_url: `http://wpjson.example:${port}/site-icon.png` }));
        if (url === '/site-icon.png') return send(200, 'image/png', red192);
      }
      if (host === 'moved.example' && url === '/') return send(200, 'text/html', `<head><link rel="icon" href="/fav.png"></head>`);
      if (host === 'moved.example' && url === '/fav.png') return send(200, 'image/png', blue32);
      send(404, 'text/html', 'Not found');
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    port = (server.address() as AddressInfo).port;
    net.setLinkNetworkForTests(async (host) => {
      if (hosts.includes(host)) return [{ address: '127.0.0.1', family: 4 }];
      throw new Error('ENOTFOUND');
    }, hosts);
  });

  afterAll(async () => {
    net.setLinkNetworkForTests(null);
    await new Promise((r) => server.close(r));
  });

  const at = (host: string) => `http://${host}:${port}/`;

  it('uses the best icon the home page names (192 px over 32 px)', async () => {
    const icon = await fetchSiteIcon(at('wp.example'));
    expect('png' in icon).toBe(true);
    if (!('png' in icon)) return;
    expect((await pixel(icon.png, 64, 64)).r).toBeGreaterThan(200);
    expect(hits).toContain('wp.example/up/icon-192x192.png');
    expect(hits).not.toContain('wp.example/favicon.ico');
  });

  it('falls back to /favicon.ico, then to the Site Icon WordPress names in /wp-json', async () => {
    const ico = await fetchSiteIcon(at('ico.example'));
    expect('png' in ico && ico.source).toBe('favicon.ico');
    const wp = await fetchSiteIcon(at('wpjson.example'));
    expect('png' in wp && wp.source).toBe('wordpress-site-icon');
  });

  it('tells a site without an icon apart from one that could not be reached', async () => {
    expect(await fetchSiteIcon(at('bare.example'))).toMatchObject({ unreachable: false });
    expect(await fetchSiteIcon('https://offline.example/')).toMatchObject({ unreachable: true });
  });

  it('keeps the icon in data/site-icons, asks the site again only when due, and starts over for a new address', async () => {
    const site = { id: 'site_cache_1', publicUrl: at('wp.example') };
    hits.length = 0;
    const first = await siteIcon(site);
    expect(first?.png.length).toBeGreaterThan(100);
    expect(fs.existsSync(path.join(dataPaths.siteIcons(), 'site_cache_1.png'))).toBe(true);
    const asked = hits.length;
    expect(asked).toBeGreaterThan(0);
    const second = await siteIcon(site);
    expect(second?.etag).toBe(first?.etag);
    expect(hits.length).toBe(asked); // from the cache

    // The same website moved to another address: its icon is looked up again.
    const moved = await siteIcon({ ...site, publicUrl: at('moved.example') });
    expect(moved?.etag).not.toBe(first?.etag);
    expect(hits).toContain('moved.example/fav.png');

    // A site without an icon is not asked again for a day.
    const bare = { id: 'site_cache_2', publicUrl: at('bare.example') };
    expect(await siteIcon(bare)).toBeNull();
    const afterBare = hits.length;
    expect(await siteIcon(bare)).toBeNull();
    expect(hits.length).toBe(afterBare);
    expect(await siteIcon(bare, Date.now() + 25 * 3600_000)).toBeNull();
    expect(hits.length).toBeGreaterThan(afterBare);
  });

  it('refuses a website id that could name a file elsewhere', async () => {
    await expect(siteIcon({ id: '../app', publicUrl: at('wp.example') })).rejects.toThrow(/Invalid website id/);
  });
});
