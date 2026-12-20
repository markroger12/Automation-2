import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Owner report (2026-12-20): “Approve despite review reasons…” did nothing in the desktop app. The page asked for the
 * reason with window.prompt(), which Electron does not support (it returns nothing). Questions use the app's own
 * dialog (src/components/ask-text.tsx).
 */
const root = path.resolve(__dirname, '..', '..');
function files(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === 'node_modules' ? [] : files(p);
    return /\.(tsx?|jsx?|cjs|mjs)$/.test(e.name) ? [p] : [];
  });
}

describe('no browser prompt() in the app (the desktop app cannot show it)', () => {
  it('app/, src/ and desktop/ never call window.prompt', () => {
    const calls = [...files(path.join(root, 'app')), ...files(path.join(root, 'src')), ...files(path.join(root, 'desktop')).filter((f) => !f.includes(`${path.sep}dist${path.sep}`))]
      .flatMap((f) =>
        fs
          .readFileSync(f, 'utf8')
          .split('\n')
          .map((line, i) => ({ f, i, line }))
          .filter(({ line }) => /(?:^|[^\w.])(?:window\.)?prompt\s*\(\s*['"`]/.test(line) && !/^\s*(?:\/\/|\*)/.test(line)),
      )
      .map(({ f, i, line }) => `${path.relative(root, f)}:${i + 1}: ${line.trim()}`);
    expect(calls).toEqual([]);
  });
});
