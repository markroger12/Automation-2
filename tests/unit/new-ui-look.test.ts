import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { afterEach, describe, expect, it } from 'vitest';

/**
 * Owner request (2026-12-13): “the whole app like the MacBook apps, on Windows, with a button: New UI and Legacy”.
 * The look is a class on <html> (ui-new), chosen with the New UI | Legacy switch and kept in localStorage “bas-ui”;
 * every New UI style applies only under that class, so Legacy stays exactly as it was.
 */
class Classes {
  set = new Set<string>();
  add(c: string) {
    this.set.add(c);
  }
  remove(c: string) {
    this.set.delete(c);
  }
  contains(c: string) {
    return this.set.has(c);
  }
  toggle(c: string, on?: boolean) {
    if (on ?? !this.set.has(c)) this.set.add(c);
    else this.set.delete(c);
    return this.set.has(c);
  }
}
const store = (init: Record<string, string>) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
};
const page = (saved: Record<string, string>) => {
  const classList = new Classes();
  const localStorage = store(saved);
  const window = { matchMedia: () => ({ matches: false }), dispatchEvent: () => true };
  return { classList, localStorage, globals: { document: { documentElement: { classList } }, localStorage, window } };
};
const g = globalThis as Record<string, unknown>;
const saved = { document: g.document, localStorage: g.localStorage, window: g.window };
afterEach(() => Object.assign(g, saved));

describe('New UI / Legacy look', () => {
  it('the start script applies the saved look before the first paint (with the theme and the folded menu)', async () => {
    const { LOOK_SCRIPT } = await import('@/lib/look-script');
    for (const [ui, expected] of [['new', true], ['legacy', false], [null, false]] as const) {
      const p = page({ 'bas-theme': 'dark', ...(ui ? { 'bas-ui': ui } : {}) });
      vm.runInNewContext(LOOK_SCRIPT, p.globals);
      expect(p.classList.contains('ui-new')).toBe(expected);
      expect(p.classList.contains('dark')).toBe(true);
    }
  });

  it('ThemeKeeper puts the saved look back (e.g. after React rebuilt <html>), and the switch saves and clears it', async () => {
    const { applySavedLook } = await import('@/components/theme-keeper');
    const { setLook, savedLook } = await import('@/components/look-switch');
    const p = page({ 'bas-ui': 'new' });
    Object.assign(g, p.globals);
    applySavedLook();
    expect(p.classList.contains('ui-new')).toBe(true);
    setLook('legacy');
    expect(p.classList.contains('ui-new')).toBe(false);
    expect(p.localStorage.m.get('bas-ui')).toBe('legacy');
    expect(savedLook()).toBe('legacy');
    setLook('new');
    expect(p.classList.contains('ui-new')).toBe(true);
    expect(savedLook()).toBe('new');
  });

  /** Every selector of a stylesheet part (comments and @media wrappers aside). */
  const selectors = (css: string) =>
    css
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .split('}')
      .map((block) => block.split('{').slice(-2, -1)[0] ?? '')
      .map((sel) => sel.replace(/@media[^{]*$/, '').trim())
      .filter((sel) => sel && !sel.startsWith('@'))
      .flatMap((sel) => sel.split(',').map((s) => s.trim()));

  it('every New UI style in the dashboard applies only under html.ui-new (Legacy is untouched)', () => {
    const css = fs.readFileSync(path.join(process.cwd(), 'app', 'globals.css'), 'utf8');
    const part = css.slice(css.indexOf('/* =====', css.indexOf('New UI (owner request 2026-12-13') - 400));
    expect(part).toContain('.ui-new {');
    const all = selectors(part);
    expect(all.length).toBeGreaterThan(40);
    expect(all.filter((s) => !s.startsWith('.ui-new'))).toEqual([]);
  });

  it('the desktop tab bar: its New UI styles apply only under html.ui-new, and it follows the look the app sends', () => {
    const html = fs.readFileSync(path.join(process.cwd(), 'desktop', 'shell.html'), 'utf8');
    const style = html.slice(html.indexOf('/* New UI (the dashboard'), html.indexOf('</style>'));
    const all = selectors(style);
    expect(all.length).toBeGreaterThan(10);
    expect(all.filter((s) => !s.startsWith('html.ui-new'))).toEqual([]);
    expect(html).toContain("document.documentElement.classList.toggle('ui-new', s.look === 'new')");
    const main = fs.readFileSync(path.join(process.cwd(), 'desktop', 'main.cjs'), 'utf8');
    expect(main).toMatch(/classList\.contains\('ui-new'\)/);
    expect(main).toMatch(/look: shellLook/);
  });
});
