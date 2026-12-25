import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

function read(relative) {
  return readFileSync(join(repoRoot, relative), 'utf8');
}

/* Prose must not satisfy a token check. */
function rulesOnly(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

const tokensCss = rulesOnly(read('src/components/settings/settings-tokens.css'));
const designTokensCss = rulesOnly(read('src/design-tokens.css'));
const settingsCssFiles = [
  'src/components/settings/settings-tokens.css',
  'src/components/settings/settings-foundation.css',
  'src/components/settings/settings-primitives.css',
  'src/components/settings/settings-components.css',
  'src/components/settings/settings-pages.css',
  'src/components/settings/settings-shell.css',
  'src/components/settings/settings-responsive.css',
  'src/components/settings/settings-loading.css',
];
const settingsCss = settingsCssFiles.map((file) => rulesOnly(read(file))).join('\n');

const definedSettingsTokens = new Set(
  [...tokensCss.matchAll(/^\s*(--st-[a-z0-9-]+)\s*:/gm)].map((match) => match[1]),
);
const referencedSettingsTokens = new Set(
  [...settingsCss.matchAll(/var\(\s*(--st-[a-z0-9-]+)/g)].map((match) => match[1]),
);
const applicationTokens = new Set(
  [...designTokensCss.matchAll(/^\s*(--[a-z0-9-]+)\s*:/gm)].map((match) => match[1]),
);

describe('settings token contract — every referenced --st-* token resolves', () => {
  it('defines every --st-* token the settings stylesheets read', () => {
    const unresolved = [...referencedSettingsTokens]
      .filter((token) => !definedSettingsTokens.has(token))
      .sort();
    expect(unresolved).toEqual([]);
  });

  it('declares the control elevation and scrim tokens the surfaces share', () => {
    expect(definedSettingsTokens.has('--st-shadow-control')).toBe(true);
    expect(definedSettingsTokens.has('--st-scrim')).toBe(true);
    expect(tokensCss).toMatch(/--st-shadow-control:\s*0 1px 2px oklch\(0\.2 0\.02 var\(--primitive-hue-neutral\) \/ 0\.18\)/);
    expect(tokensCss).toMatch(/--st-scrim:\s*oklch\(0\.1 0\.01 var\(--primitive-hue-neutral\) \/ 0\.35\)/);
  });

  it('keeps one definition of the scrim for the settings workspace and its body portal', () => {
    expect(tokensCss).toMatch(/\.settings-workspace[\s\S]*?\.contact-import-backdrop\s*\{/);
  });

  it('points every --st-* alias at a token that exists in design-tokens.css', () => {
    const aliases = [...tokensCss.matchAll(/--st-[a-z0-9-]+:\s*var\(\s*(--[a-z0-9-]+)/g)]
      .map((match) => match[1]);
    const missing = [...new Set(aliases)].filter((token) => !applicationTokens.has(token)).sort();
    expect(missing).toEqual([]);
  });

  it('keeps raw colour literals inside the token file', () => {
    const surfaceCss = settingsCssFiles
      .filter((file) => file !== 'src/components/settings/settings-tokens.css')
      .map((file) => rulesOnly(read(file)))
      .join('\n');
    expect(surfaceCss).not.toMatch(/oklch\(/);
    expect(surfaceCss).not.toMatch(/rgba?\(/);
  });

  it('never falls back to a bare --st-radius or a hardcoded control shadow', () => {
    expect(settingsCss).not.toMatch(/var\(\s*--st-radius\s*[,)]/);
    expect(settingsCss).not.toMatch(/box-shadow:\s*0 1px 2px/);
  });
});
