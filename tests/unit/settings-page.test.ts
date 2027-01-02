import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SETTING_GROUPS } from '@/lib/settings-fields';
import { defaultSettings } from '@/lib/settings-schema';

/**
 * The Settings page (owner request 2027-01-02: “make the Settings page right”): one menu, one section at a time, links
 * such as /settings#app-updates open their section. These checks keep the links and the field notes valid.
 */
const root = join(__dirname, '..', '..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');

function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(join(root, dir))) {
    if (name === 'node_modules' || name.startsWith('.')) continue;
    const path = join(dir, name);
    if (statSync(join(root, path)).isDirectory()) files(path, out);
    else if (/\.(ts|tsx|cjs|js)$/.test(name)) out.push(path);
  }
  return out;
}

describe('Settings page', () => {
  const page = read('app/(dashboard)/settings/page.tsx');
  const appSections = [...page.matchAll(/id: '([a-z-]+)',\s*\n\s*title:/g)].map((m) => m[1]);
  // Elements inside a section that a link may point at (the section opens and scrolls to them).
  const anchors = [...page.matchAll(/\bid="([a-z-]+)"/g)].map((m) => m[1]);
  for (const component of ['src/components/app-updates.tsx', 'src/components/desktop-updates.tsx', 'src/components/assistant-settings.tsx']) {
    anchors.push(...[...read(component).matchAll(/\bid="([a-z-]+)"/g)].map((m) => m[1]));
  }

  it('lists the app sections first, then every article settings group', () => {
    expect(appSections).toEqual(['general', 'assistant', 'connection']);
    expect(SETTING_GROUPS.map((g) => g.id)).toEqual(['workflow', 'content', 'seo', 'browser', 'notifications', 'advanced']);
  });

  it('every link into Settings opens a section or something inside one', () => {
    const sections = new Set([...appSections, ...SETTING_GROUPS.map((g) => g.id)]);
    const rows = new Set(SETTING_GROUPS.flatMap((g) => g.fields.map((f) => `${g.id}-${f.key}`)));
    const links = new Set<string>();
    for (const file of [...files('src'), ...files('app'), ...files('desktop')]) {
      for (const m of read(file).matchAll(/\/settings#([A-Za-z0-9_-]+)/g)) links.add(m[1]);
    }
    expect(links.size).toBeGreaterThan(0);
    for (const hash of links) expect(sections.has(hash) || rows.has(hash) || anchors.includes(hash), `/settings#${hash}`).toBe(true);
    expect(anchors).toContain('app-updates');
  });

  it('field notes are valid: a dependency is a switch of the same group, every field is a real setting', () => {
    const defaults = defaultSettings() as unknown as Record<string, Record<string, unknown>>;
    for (const group of SETTING_GROUPS) {
      const keys = group.fields.map((f) => f.key);
      expect(new Set(keys).size, group.id).toBe(keys.length);
      for (const field of group.fields) {
        expect(field.key in defaults[group.id], `${group.id}.${field.key}`).toBe(true);
        if (field.when) expect(group.fields.find((f) => f.key === field.when)?.type, `${group.id}.${field.key} when`).toBe('boolean');
      }
      // A group split into parts starts with a part heading, so no setting sits above the first heading.
      if (group.fields.some((f) => f.section)) expect(group.fields[0].section, group.id).toBeTruthy();
    }
  });

  it('warns once: a warning is not also passed as the help text', () => {
    const form = read('app/(dashboard)/settings/settings-form.tsx');
    expect(form).not.toMatch(/help=\{warn \?\?/);
    expect(form).toContain('below-bar');
  });
});
