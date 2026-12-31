import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = process.cwd();
const stripComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');

function cssFiles(dir) {
  const out = [];
  for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
    const child = `${dir}/${entry.name}`;
    if (entry.isDirectory()) out.push(...cssFiles(child));
    else if (entry.name.endsWith('.css')) out.push(child);
  }
  return out;
}

const files = [...cssFiles('src/styles'), ...cssFiles('src/components')]
  .filter((file) => !file.endsWith('/design-tokens.css') && !file.endsWith('/settings-tokens.css'));

/*
 * A few sizes are deliberately literals:
 *  - list date header 12px, reader body 15px and mobile reader title 22px are
 *    pinned by their existing de-AI/reader contracts and regression tests;
 *  - composer `font[size="5|6|7"]` mirrors the email document's own heading
 *    sizes, so they belong to content rather than product chrome.
 */
const allowedLiterals = new Set([
  'src/styles/message-list.css:12',
  'src/styles/reader.css:15',
  'src/styles/product.css:22',
  'src/components/composer/composer-polish.css:20',
  'src/components/composer/composer-polish.css:24',
  'src/components/composer/composer-polish.css:32',
]);

describe('typography contract — one ladder, no fractional drift', () => {
  it('uses only 400 / 500 / 600 / 700 weights across product CSS', () => {
    const offenders = [];
    for (const file of files) {
      const css = stripComments(readFileSync(join(root, file), 'utf8'));
      for (const match of css.matchAll(/font-weight:\s*(\d+)/g)) {
        if (!['400', '500', '600', '700'].includes(match[1])) offenders.push(`${file}: ${match[1]}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('uses the semantic font-size ladder except for contract-pinned and email-content literals', () => {
    const offenders = [];
    for (const file of files) {
      const css = stripComments(readFileSync(join(root, file), 'utf8'));
      for (const match of css.matchAll(/font-size:\s*([0-9.]+)px/g)) {
        const relativeFile = relative(root, file).replaceAll('\\', '/');
        if (!allowedLiterals.has(`${relativeFile}:${match[1]}`)) offenders.push(`${relativeFile}: ${match[1]}px`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('never uses 10px, 12.5px, 13.5px or an arbitrary intermediate weight as a UI step', () => {
    const small = [];
    const fractional = [];
    for (const file of files) {
      const css = stripComments(readFileSync(join(root, file), 'utf8'));
      for (const match of css.matchAll(/font-size:\s*([0-9.]+)px/g)) {
        if (Number(match[1]) < 11) small.push(`${file}: ${match[1]}px`);
        if (!Number.isInteger(Number(match[1]))) fractional.push(`${file}: ${match[1]}px`);
      }
    }
    expect(small).toEqual([]);
    expect(fractional).toEqual([]);
  });
});
