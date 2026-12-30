import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/*
 * A server page may render a component from a 'use client' file, but never call a function or read a value from one:
 * on the server those are only references, and the page fails with a 500 (found while restyling the website page,
 * 2026-12-30: it called sessionState() from the Websites list's client file). Plain helpers live in a file without
 * 'use client' (e.g. app/(dashboard)/websites/site-view.ts).
 */
const root = path.resolve(__dirname, '../..');
const isClient = (src: string) => /^['"]use client['"]/.test(src.trimStart());

function serverFiles(): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/^(page|layout)\.tsx$/.test(e.name) && !isClient(fs.readFileSync(p, 'utf8'))) out.push(p);
    }
  };
  walk(path.join(root, 'app'));
  return out;
}

function resolveImport(from: string, spec: string): string | null {
  const base = spec.startsWith('@/') ? path.join(root, 'src', spec.slice(2)) : path.resolve(path.dirname(from), spec);
  for (const ext of ['.tsx', '.ts', '/index.tsx', '/index.ts']) if (fs.existsSync(base + ext)) return base + ext;
  return null;
}

describe('server pages and client files', () => {
  it('a server page takes only components (and types) from a client file', () => {
    const files = serverFiles();
    expect(files.length).toBeGreaterThan(30);
    const bad: string[] = [];
    for (const f of files) {
      const src = fs.readFileSync(f, 'utf8');
      for (const m of src.matchAll(/import\s+(type\s+)?\{([^}]*)\}\s+from\s+'([^']+)'/g)) {
        if (m[1] || !(m[3].startsWith('.') || m[3].startsWith('@/'))) continue;
        const target = resolveImport(f, m[3]);
        if (!target || !isClient(fs.readFileSync(target, 'utf8'))) continue;
        for (const raw of m[2].split(',')) {
          const name = raw.trim().split(/\s+as\s+/)[0];
          if (!name || name.startsWith('type ')) continue;
          if (!/^[A-Z][a-z]/.test(name)) bad.push(`${path.relative(root, f)}: ${name} from ${m[3]}`);
        }
      }
    }
    expect(bad).toEqual([]);
  });

  it('finds the mistake it guards against', () => {
    const src = "import { sessionState } from '../site-view';";
    // site-view.ts has no 'use client', so a server page may use its helpers…
    expect(isClient(fs.readFileSync(path.join(root, 'app/(dashboard)/websites/site-view.ts'), 'utf8'))).toBe(false);
    // …and the list's board is a client file.
    expect(isClient(fs.readFileSync(path.join(root, 'app/(dashboard)/websites/board.tsx'), 'utf8'))).toBe(true);
    expect(src).toContain('site-view');
  });
});
