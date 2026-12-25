import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

function readCss(relative) {
  return readFileSync(join(repoRoot, relative), 'utf8');
}

/* Comment stripping keeps the contract focused on real rules, not prose. */
function rulesOnly(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

const layoutCss = rulesOnly(readCss('src/styles/layout.css'));
const responsiveCss = rulesOnly(readCss('src/styles/responsive.css'));
const sidebarCss = rulesOnly(readCss('src/styles/sidebar.css'));
const darkModeCss = rulesOnly(readCss('src/styles/dark-mode.css'));
const windowChromeCss = rulesOnly(readCss('src/styles/window-chrome.css'));
const accountSwitcherCss = rulesOnly(readCss('src/components/account-switcher.css'));

/**
 * App-shell / sidebar design contract (de-AI guard):
 *
 * The workspace is quiet desktop productivity — opaque planes, 1px dividers,
 * luminance hierarchy. These invariants are intentionally few and long-lived:
 *
 * 1. No persistent glass: the workspace panes never carry backdrop-filter;
 *    only the native window chrome strip may blur (platform chrome exception).
 * 2. layout.css owns shell geometry only — no sidebar component styling.
 * 3. No gradient, no 999px pill, no floating shadow on sidebar controls.
 * 4. Selected / hover states must stay distinguishable without heavy chrome.
 * 5. The pane-divider visual stays a 1px line with a larger hit target.
 */
describe('app shell de-AI contract', () => {
  it('layout.css keeps persistent panes free of backdrop-filter', () => {
    expect(layoutCss).not.toMatch(/backdrop-filter/);
    expect(layoutCss).not.toMatch(/blur\(/);
  });

  it('layout.css owns shell geometry only — no sidebar component styling', () => {
    expect(layoutCss).not.toMatch(/(^|})\s*\.sidebar\s*\{/);
    expect(layoutCss).not.toMatch(/(^|})\s*\.brand\s*\{/);
    expect(layoutCss).not.toMatch(/(^|})\s*\.compose-button\s*\{/);
    expect(layoutCss).not.toMatch(/(^|})\s*\.settings-button\s*\{/);
  });

  it('app-shell pane surfaces are opaque planes, not floating glass', () => {
    expect(layoutCss).not.toMatch(/-webkit-backdrop-filter/);
    expect(layoutCss).not.toMatch(/rgba\(/);
    expect(layoutCss).not.toMatch(/box-shadow:\s*var\(--ui-shadow/);
  });

  it('keeps the pane divider as a 1px line with a wider hit target', () => {
    expect(layoutCss).toMatch(/\.app-shell \.pane-resizer::before\s*\{[^}]*width:\s*1px/);
    expect(layoutCss).toMatch(/\.app-shell \.pane-resizer::after\s*\{[^}]*inset:\s*0 -4px/);
    expect(layoutCss).toMatch(/\.app-shell \.pane-resizer\s*\{[^}]*cursor:\s*col-resize/);
  });

  it('keeps compact desktop pane separators visible after gutters are hidden', () => {
    expect(responsiveCss).toMatch(/@media\s*\(min-width:\s*721px\)\s*and\s*\(max-width:\s*1040px\)/);
    expect(responsiveCss).toMatch(
      /\.app-shell > \.sidebar,\s*\.app-shell > \.message-list-panel\s*\{[^}]*border-right:\s*1px solid var\(--ui-border\)/,
    );
  });
});

describe('sidebar de-AI contract', () => {
  it('compose button has no gradient and no pill radius', () => {
    const block = sidebarCss.match(/\.compose-button\s*\{([^}]*)\}/);
    expect(block).not.toBeNull();
    expect(block[1]).not.toMatch(/gradient/);
    expect(block[1]).not.toMatch(/999px/);
    expect(block[1]).toMatch(/align-self:\s*stretch/);
    expect(block[1]).toMatch(/width:\s*100%/);
  });

  it('folder rows stay flat: no pill radius, no floating shadow, no scale', () => {
    expect(sidebarCss).not.toMatch(/\.folder\s*\{[^}]*999px/);
    expect(sidebarCss).not.toMatch(/\.folder\s*\{[^}]*box-shadow:\s*var\(--ui-shadow/);
    expect(sidebarCss).not.toMatch(/transform:\s*scale\(/);
  });

  it('settings rows use the same flat language', () => {
    expect(sidebarCss).not.toMatch(/\.settings-button\s*\{[^}]*999px/);
    expect(sidebarCss).not.toMatch(/\.settings-button\s*\{[^}]*gradient/);
  });

  it('account switcher trigger is a flat row, not a raised card', () => {
    const block = accountSwitcherCss.match(/\.account-switcher-trigger\s*\{([^}]*)\}/);
    expect(block).not.toBeNull();
    expect(block[1]).not.toMatch(/999px/);
    expect(block[1]).not.toMatch(/gradient/);
    expect(block[1]).not.toMatch(/box-shadow:\s*var\(--ui-shadow/);
  });

  it('selected state combines a muted accent surface, stronger text and an accent icon', () => {
    const selected = sidebarCss.match(/\.folder\.active,\s*\.folder\.active:hover\s*\{([^}]*)\}/);
    expect(selected).not.toBeNull();
    expect(selected[1]).toMatch(/background:\s*var\(--quiet-row-selected\)/);
    expect(selected[1]).toMatch(/color:\s*var\(--ui-text\)/);
    expect(sidebarCss).toMatch(/\.folder\.active \.folder-main\s*\{[^}]*font-weight:\s*600/);
    expect(sidebarCss).toMatch(/\.folder\.active \.folder-name > svg\s*\{[^}]*color:\s*var\(--ui-text-accent\)/);
  });

  it('selected folder stays tint + weight + accent icon — no coloured side rail on the rounded row', () => {
    const selected = sidebarCss.match(/\.folder\.active,\s*\.folder\.active:hover\s*\{([^}]*)\}/);
    expect(selected).not.toBeNull();
    expect(selected[1]).not.toMatch(/inset/);
    expect(selected[1]).toMatch(/box-shadow:\s*var\(--ui-box-shadow-none\)/);
    expect(selected[1]).not.toMatch(/box-shadow:[^;]*accent/);
    expect(sidebarCss).not.toMatch(/\.folder\.active(?:::before|::after|:not\([^)]*\))*\s*\{[^}]*background:\s*var\(--ui-accent\)/);
    expect(sidebarCss).not.toMatch(/\.folder\.active::(?:before|after)\s*\{/);
    expect(sidebarCss).not.toMatch(/border-(?:inline-)?start:\s*2px/);
  });

  it('keeps keyboard focus visible on interactive rows', () => {
    expect(sidebarCss).toMatch(/\.folder-main:focus-visible\s*\{[^}]*outline:/);
    expect(sidebarCss).toMatch(/\.settings-button:focus-visible\s*\{[^}]*outline:/);
    expect(sidebarCss).toMatch(/\.compose-button:focus-visible\s*\{[^}]*outline:/);
    expect(accountSwitcherCss).toMatch(/\.account-switcher-trigger:focus-visible\s*\{[^}]*outline:/);
  });

  it('sidebar motion animates colour only, at fast speed', () => {
    expect(sidebarCss).not.toMatch(/transform:\s*scale\(/);
    expect(sidebarCss).toMatch(/transition:\s*var\(--ui-transition-fast-color-background\)/);
  });

  it('reduced-motion kill switch remains for rows', () => {
    expect(sidebarCss).toMatch(/@media \(prefers-reduced-motion: reduce\)/);
    expect(sidebarCss).toMatch(/transition:\s*var\(--ui-transition-none\)/);
  });
});

describe('dark mode sidebar contract', () => {
  it('dark workspace removes persistent glass too', () => {
    // The only allowed blur in dark-mode.css is the window chrome strip;
    // `backdrop-filter: none` declarations (glass removal) are fine.
    const nonChrome = darkModeCss.replace(/\.window-chrome[\s\S]*?\}/g, '');
    expect(nonChrome).not.toMatch(/backdrop-filter:\s*blur\(/);
    expect(nonChrome).not.toMatch(/blur\(/);
  });

  it('dark sidebar surfaces stay on the semantic neutral scale', () => {
    expect(darkModeCss).not.toMatch(/\.sidebar\s*\{[^}]*gradient/);
    expect(darkModeCss).not.toMatch(/\.sidebar\s*\{[^}]*linear-gradient/);
    expect(darkModeCss).not.toMatch(/\.sidebar\s*\{[^}]*box-shadow:\s*var\(--ui-shadow/);
  });
});

describe('window chrome contract', () => {
  it('the only persistent backdrop-filter is the native chrome strip', () => {
    // Window chrome is platform chrome, not workspace glass.
    expect(windowChromeCss).toMatch(/\.window-chrome/);
    expect(layoutCss).not.toMatch(/backdrop-filter:\s*blur\(/);
    expect(darkModeCss.replace(/\.window-chrome[\s\S]*?\}/g, '')).not.toMatch(/backdrop-filter:\s*blur\(/);
  });

  it('keeps the titlebar identity anchored while narrow desktop widths yield the count first', () => {
    expect(windowChromeCss).toMatch(
      /\.titlebar-brand\s*\{[\s\S]*?flex:\s*0 0 auto;[\s\S]*?overflow:\s*hidden;/,
    );
    expect(windowChromeCss).toMatch(
      /\.titlebar-brand > span\s*\{[\s\S]*?text-overflow:\s*ellipsis;/,
    );
    expect(windowChromeCss).toMatch(
      /@media \(max-width: 820px\)[\s\S]*?\.titlebar-context-count\s*\{[\s\S]*?display:\s*none;/,
    );
  });
});
