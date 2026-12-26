import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const srcComponents = join(repoRoot, 'src/components');
const composerWindowSource = readFileSync(join(srcComponents, 'ComposerWindow.tsx'), 'utf8');
const composerIndex = readFileSync(join(srcComponents, 'composer/composer.css'), 'utf8');
const nativeGeometry = JSON.parse(
  readFileSync(join(repoRoot, 'src/app/nativeWindowGeometry.json'), 'utf8'),
);
const composerStyles = readdirSync(join(srcComponents, 'composer'))
  .filter((name) => name.endsWith('.css'))
  .map((name) => ({ name, css: readFileSync(join(srcComponents, 'composer', name), 'utf8') }));
const composerIndexImports = [...composerIndex.matchAll(/@import\s+['"]\.\/(.+?)['"]/g)].map((match) => match[1]);
const contactsPanelSource = readFileSync(join(srcComponents, 'composer/ComposerContactsPanel.tsx'), 'utf8');
// Files that own the compact (<640px) composer layout.
const compactStyles = [
  'composer-responsive.css',
  'composer-polish.css',
  'composer-states.css',
  'contact-scan.css',
];

describe('composer compact breakpoint below 640px', () => {
  it('starts the compact composer layout at max-width: 639px, not 720px', () => {
    for (const name of compactStyles) {
      const entry = composerStyles.find((style) => style.name === name);
      expect(entry, `${name} must exist`).toBeTruthy();
      expect(entry.css).toContain('@media (max-width: 639px)');
      // 640–720 is the native composer window's desktop range (spec §17).
      expect(entry.css).not.toMatch(/@media\s*\(max-width:\s*720px\)/);
    }
    // These stylesheets are reachable from the composer window entry:
    // contact-scan.css via the contacts panel, the rest via composer.css.
    expect(contactsPanelSource).toContain("import './contact-scan.css'");
    for (const name of compactStyles.filter((file) => file !== 'contact-scan.css')) {
      expect(composerIndexImports, `${name} must stay imported by composer.css`).toContain(name);
    }
    // No composer stylesheet keeps a 720px-wide compact rule behind our back.
    for (const style of composerStyles) {
      expect(style.css, style.name).not.toMatch(/@media\s*\(max-width:\s*720px\)/);
    }
  });

  it('keeps the desktop-compact overrides inside the 639px block and leaves phone touch rules alone', () => {
    const css = (name) => composerStyles.find((style) => style.name === name).css;
    const compactBlock = (name) => {
      const source = css(name);
      const start = source.indexOf('@media (max-width: 639px)');
      expect(start, `${name} must have a 639px block`).toBeGreaterThanOrEqual(0);
      const open = source.indexOf('{', start);
      let depth = 0;
      for (let index = open; index < source.length; index += 1) {
        if (source[index] === '{') depth += 1;
        if (source[index] === '}') {
          depth -= 1;
          if (depth === 0) return source.slice(open, index + 1);
        }
      }
      throw new Error(`${name}: unterminated 639px block`);
    };
    const responsive = compactBlock('composer-responsive.css');
    expect(responsive).toContain('--compose-field-label-width: 3.5em');
    expect(responsive).toMatch(/\.composer-send-split\s*\{[^}]*min-width:\s*148px/);
    const polish = compactBlock('composer-polish.css');
    expect(polish).toMatch(/\.composer \.composer-body-attachments\s*\{[^}]*flex-direction:\s*column/);
    const states = compactBlock('composer-states.css');
    expect(states).toMatch(/\.composer footer\s*\{[^}]*justify-content:\s*flex-end/);
    const scan = compactBlock('contact-scan.css');
    expect(scan).toMatch(/\.composer-contacts-scan\s*\{[^}]*min-height:\s*44px/);
    // Phone/coarse-pointer touch sizing stays on its own (max-width: 767px) query.
    expect(css('composer-polish.css')).toContain('@media (max-width: 767px), (pointer: coarse)');
    expect(css('composer-tools.css')).toContain('@media (max-width: 767px), (pointer: coarse)');
    expect(css('composer-transfers.css')).toContain('@media (max-width: 767px), (pointer: coarse)');
  });

  it('mirrors the 639px threshold in ComposerWindow while-viewport checks', () => {
    expect(composerWindowSource).toContain('const COMPOSER_COMPACT_MAX_WIDTH = 639;');
    expect(composerWindowSource).toContain('`(max-width: ${COMPOSER_COMPACT_MAX_WIDTH}px)`');
    expect(composerWindowSource).toContain('window.innerWidth <= COMPOSER_COMPACT_MAX_WIDTH');
    expect(composerWindowSource).toContain('window.innerWidth > COMPOSER_COMPACT_MAX_WIDTH');
    expect(composerWindowSource).not.toMatch(/innerWidth\s*(?:<=|>)\s*720\b/);
    expect(composerWindowSource).not.toContain("matchMedia('(max-width: 720px)')");
  });

  it('keeps the whole native composer default range in desktop density', () => {
    const { width, height, minWidth, minHeight } = nativeGeometry.composer;
    // Spec §17: ~640–720 wide, ~520–640 high; all of it must be >= 640 so the
    // native window never falls into the compact layout by default.
    for (const value of [width, minWidth]) expect(value).toBeGreaterThanOrEqual(640);
    for (const value of [width, minWidth]) expect(value).toBeLessThanOrEqual(720);
    for (const value of [height, minHeight]) expect(value).toBeGreaterThanOrEqual(520);
    for (const value of [height, minHeight]) expect(value).toBeLessThanOrEqual(640);
    // 639 is exactly one pixel below the 640px lower bound of the desktop range.
    const declared = Number(/COMPOSER_COMPACT_MAX_WIDTH = (\d+)/.exec(composerWindowSource)?.[1]);
    expect(declared).toBe(639);
    expect(declared + 1).toBe(640);
    expect(declared).toBeLessThan(Math.min(width, minWidth));
  });
});

describe('composer contacts sidebar split stays at 900px', () => {
  // Decision (kept, not a placeholder): below 900px of composer width the
  // contacts panel stays a drawer/overlay. The 304px rail would leave only
  // ~376px for the editor inside the native composer window's default
  // 680×580 (spec §17: 640–720 wide), so a 640–720 standalone window showing
  // the contacts drawer is the expected layout.
  const SPLIT_MIN_WIDTH = 900;
  const MIN_USABLE_EDITOR_WIDTH = 480;

  it('declares the 900px split in ComposerWindow and gates compact contacts below it', () => {
    const declared = Number(/COMPOSER_CONTACTS_SPLIT_MIN_WIDTH\s*=\s*(\d+)/.exec(composerWindowSource)?.[1]);
    expect(declared).toBe(SPLIT_MIN_WIDTH);
    // Narrower than the split means drawer; the split width itself is already
    // side-by-side, matching `@container composer (min-width: 900px)`.
    expect(composerWindowSource).toContain('window.innerWidth < COMPOSER_CONTACTS_SPLIT_MIN_WIDTH');
    expect(composerWindowSource).toContain('setCompactContacts(width < COMPOSER_CONTACTS_SPLIT_MIN_WIDTH)');
    // No second, conflicting declaration hides in the file.
    expect([...composerWindowSource.matchAll(/COMPOSER_CONTACTS_SPLIT_MIN_WIDTH\s*=\s*(\d+)/g)].map((match) => match[1]))
      .toEqual([String(SPLIT_MIN_WIDTH)]);
  });

  it('keeps every composer contacts container-query threshold in sync with the constant', () => {
    const declared = Number(/COMPOSER_CONTACTS_SPLIT_MIN_WIDTH\s*=\s*(\d+)/.exec(composerWindowSource)?.[1]);
    const thresholds = composerStyles.flatMap((style) => (
      [...style.css.matchAll(/@container\s+composer\s*\(min-width:\s*(\d+)px\)/g)].map((match) => ({
        name: style.name,
        value: Number(match[1]),
      }))
    ));
    expect(thresholds.length).toBeGreaterThan(0);
    for (const threshold of thresholds) {
      expect(threshold.value, threshold.name).toBe(declared);
    }
    const responsive = composerStyles.find((style) => style.name === 'composer-responsive.css').css;
    const splitBlock = /@container\s+composer\s*\(min-width:\s*(\d+)px\)\s*\{\s*\.composer-workspace\.has-contacts\s*\{\s*grid-template-columns:\s*minmax\(0,\s*1fr\)\s*(\d+)px;/.exec(responsive);
    expect(splitBlock, 'contacts rail must live in the min-width container query').toBeTruthy();
    expect(Number(splitBlock[1])).toBe(SPLIT_MIN_WIDTH);
    const railWidth = Number(splitBlock[2]);
    // Editor space at the split boundary must stay usable, while the native
    // default composer window width would not.
    expect(declared - railWidth).toBeGreaterThanOrEqual(MIN_USABLE_EDITOR_WIDTH);
    expect(nativeGeometry.composer.width - railWidth).toBeLessThan(MIN_USABLE_EDITOR_WIDTH);
    expect(nativeGeometry.composer.width).toBeLessThan(declared);
    // The non-queried default (drawer) must remain the overlay panel.
    expect(responsive).toMatch(/\.composer-contacts-layer\s*>\s*\.composer-contacts-panel\s*\{[^}]*width:\s*min\(360px,\s*100%\)/);
  });
});
