import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { navigationTarget } from '@/components/nav-progress';

/**
 * Owner request (2026-12-29: “app ko thora fast bana or little bits animations bhi add krde”). Measured on a
 * 2,000-article database, every page answers in under 0.1 s, but a click showed nothing until the next page was ready.
 * Now the side menu marks the page being opened at once, a thin line shows a page that takes longer than 120 ms, and
 * the New UI has small animations (none when Windows' animation effects are off).
 */
describe('a click answers at once', () => {
  const here = { origin: 'http://localhost:3000', pathname: '/queue', search: '?group=needs' };

  it('a page of the app is a page being opened', () => {
    expect(navigationTarget('/keywords', here)).toEqual({ path: '/keywords', key: '/keywords' });
    expect(navigationTarget('/queue?website=abc', here)).toEqual({ path: '/queue', key: '/queue?website=abc' });
    expect(navigationTarget('http://localhost:3000/articles/x1', here)).toEqual({ path: '/articles/x1', key: '/articles/x1' });
    expect(navigationTarget('articles/x1', { ...here, pathname: '/history/' })).toEqual({ path: '/history/articles/x1', key: '/history/articles/x1' });
  });

  it('nothing is marked for the same page, another site, a download or an API address', () => {
    expect(navigationTarget('/queue?group=needs', here)).toBeNull();
    expect(navigationTarget('#steps', here)).toBeNull();
    expect(navigationTarget('https://techeflux.com/wp-admin/', here)).toBeNull();
    expect(navigationTarget('http://localhost:3001/queue', here)).toBeNull();
    expect(navigationTarget('/api/backups/download?id=1', here)).toBeNull();
    expect(navigationTarget('/_next/static/x.js', here)).toBeNull();
    expect(navigationTarget('http://[bad', here)).toBeNull();
  });
});

describe('the loading line and the animations (app/globals.css)', () => {
  const css = fs.readFileSync(path.join(process.cwd(), 'app', 'globals.css'), 'utf8');
  const rule = (selector: string) => {
    const i = css.indexOf(`${selector} {`);
    expect(i, selector).toBeGreaterThan(-1);
    return css.slice(i, css.indexOf('}', i));
  };

  it('the line waits 120 ms fully hidden, so a quick page change shows nothing', () => {
    expect(rule('.nav-progress')).toMatch(/transform: scaleX\(0\)/);
    const loading = rule(".nav-progress[data-state='loading']");
    expect(loading).toMatch(/120ms forwards;/);
    expect(loading).not.toMatch(/120ms both/);
  });

  it('a repeating animation runs only when motion is on (Windows animation effects)', () => {
    const repeating = [...css.matchAll(/animation:[^;]*\binfinite\b/g)].map((m) => m.index ?? 0);
    expect(repeating.length).toBeGreaterThan(0);
    for (const at of repeating) {
      const before = css.slice(0, at);
      const media = before.lastIndexOf('@media (prefers-reduced-motion: no-preference)');
      expect(media, css.slice(at - 80, at + 40)).toBeGreaterThan(-1);
      // Still inside that @media block: no block closed at the top level since.
      const between = before.slice(media);
      const depth = [...between].reduce((d, c) => d + (c === '{' ? 1 : c === '}' ? -1 : 0), 0);
      expect(depth).toBeGreaterThan(0);
    }
  });

  it('every animation is short (at most 260 ms), except the loading line and the live dot', () => {
    const durations = [...css.matchAll(/animation: (bas-[\w-]+) ([\d.]+)(ms|s)/g)].map((m) => ({ name: m[1], ms: Number(m[2]) * (m[3] === 's' ? 1000 : 1) }));
    expect(durations.length).toBeGreaterThan(10);
    for (const d of durations.filter((d) => !['bas-nav-grow', 'bas-live', 'bas-updating'].includes(d.name))) expect(d.ms, d.name).toBeLessThanOrEqual(260);
  });
});
