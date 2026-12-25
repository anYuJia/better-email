import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (relativePath) => readFileSync(join(repoRoot, relativePath), 'utf8');
const rulesOnly = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');

function cssFiles(dir) {
  const out = [];
  for (const entry of readdirSync(join(repoRoot, dir), { withFileTypes: true })) {
    const child = `${dir}/${entry.name}`;
    if (entry.isDirectory()) out.push(...cssFiles(child));
    else if (entry.name.endsWith('.css')) out.push(child);
  }
  return out;
}

const tokens = rulesOnly(read('src/design-tokens.css'));
const sharedMotion = rulesOnly(read('src/styles/shared-motion.css'));

describe('motion rhythm contract', () => {
  it('pins the three shared beats: 80ms press, 120ms micro feedback, 180ms surface switch', () => {
    expect(tokens).toMatch(/--ui-motion-press:\s*80ms/);
    expect(tokens).toMatch(/--ui-motion-fast:\s*120ms/);
    expect(tokens).toMatch(/--ui-motion-normal:\s*180ms/);
    expect(tokens).toMatch(/--ui-motion-none:\s*0ms/);
    expect(sharedMotion).toMatch(/--ui-control-duration:\s*var\(--ui-motion-press\)/);
    expect(sharedMotion).toMatch(/--ui-control-scale-duration:\s*var\(--ui-motion-press\)/);
  });

  it('keeps prefers-reduced-motion as an immediate end-state kill switch', () => {
    const block = sharedMotion.slice(sharedMotion.lastIndexOf('@media (prefers-reduced-motion: reduce)'));
    expect(block).toMatch(/animation-duration:\s*var\(--ui-motion-none\)\s*!important/);
    expect(block).toMatch(/transition-duration:\s*var\(--ui-motion-none\)\s*!important/);
    expect(block).toMatch(/animation-iteration-count:\s*1\s*!important/);
    expect(block).toMatch(/scroll-behavior:\s*auto\s*!important/);
  });

  it('has no literal transition/animation durations outside the token layer', () => {
    const offenders = [];
    for (const file of [...cssFiles('src/styles'), ...cssFiles('src/components')]) {
      if (file === 'src/styles/design-tokens.css') continue;
      const css = rulesOnly(read(file));
      for (const line of css.split('\n')) {
        if (!/(?:^|[\s;{])(?:transition|animation)(?:-duration)?\s*:/.test(line)) continue;
        if (/0\.01ms/.test(line)) continue; // reduced-motion fallback in settings-responsive.css
        const literals = line.match(/(?<![-\w.])[0-9]*\.?[0-9]+m?s\b/g);
        if (literals) offenders.push(`${relative(repoRoot, join(repoRoot, file))}: ${line.trim()}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
