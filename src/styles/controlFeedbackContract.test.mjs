import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path) => readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

const sharedMotion = read('src/styles/shared-motion.css');
const sidebar = read('src/styles/sidebar.css');
const messageList = read('src/styles/message-list.css');
const reader = read('src/styles/reader.css');
const composerLayout = read('src/components/composer/composer-layout.css');
const product = read('src/styles/product.css');
const mobile = read('src/styles/mobile.css');
const settingsResponsive = read('src/components/settings/settings-responsive.css');

const pressed = String.raw`var\(--ui-control-pressed\)`;

describe('pressed feedback — app chrome and navigation', () => {
  it('keeps the sidebar toggle in the shared icon-button pressed surface', () => {
    const rule = sharedMotion.match(/\.app-shell :is\(\.titlebar-refresh[^{]*\{[^}]*\}/)?.[0] ?? '';
    expect(rule).toContain('.titlebar-sidebar-toggle');
    expect(rule).toContain('var(--ui-control-pressed)');
  });

  it('acknowledges presses on folder rows and footer utilities without moving them', () => {
    for (const selector of [
      String.raw`\.folder:active:not\(\.active\)`,
      String.raw`\.settings-button:active`,
      String.raw`\.sidebar-tools > summary:active`,
    ]) {
      const rule = sidebar.match(new RegExp(`${selector}\\s*\\{[^}]*\\}`))?.[0] ?? '';
      expect(rule, selector).toMatch(new RegExp(`background:\\s*${pressed}`));
      expect(rule, selector).not.toMatch(/(?:transform|translate|scale)\s*:/);
    }
  });
});

describe('pressed feedback — mail and reader content', () => {
  it('darkens unselected mail/thread rows one step beyond hover while keeping selection tint', () => {
    const rule = messageList.match(/\.message-card:has\(> \.message-card-main:active\)[^{]+\{[^}]*\}/)?.[0] ?? '';
    expect(rule).toContain('.message-card-main:active');
    expect(rule).toContain(':not(.is-current)');
    expect(rule).toContain(':not(.is-selected)');
    expect(rule).toContain('.thread-card:active:not(.is-current)');
    expect(rule).toMatch(new RegExp(`background:\\s*${pressed}`));
    expect(rule).not.toMatch(/(?:transform|translate|scale)\s*:/);
  });

  it('gives reader disclosures, inline links and attachments touch/keyboard press feedback', () => {
    expect(reader).toMatch(new RegExp(String.raw`\.app-shell \.reader-details-toggle:active\s*\{[^}]*background:\s*${pressed}`, 's'));
    expect(reader).toMatch(/@media \(max-width: 720px\) and \(hover: hover\) and \(pointer: fine\)\s*\{\s*\.app-shell \.reader-details-toggle:hover:not\(:active\):not\(\[aria-expanded="true"\]\)\s*\{[^}]*background:\s*var\(--quiet-row-hover\)/s);
    expect(reader).toMatch(/\.app-shell \.reader-sender-email:active\s*\{[^}]*opacity:\s*0\.72/);
    expect(reader).toMatch(new RegExp(String.raw`\.label-tools \.label-menu summary:active\s*\{[^}]*background:\s*${pressed}`, 's'));
    expect(reader).toMatch(new RegExp(String.raw`\.attachment-section-header > button:active:not\(:disabled\)\s*\{[^}]*background:\s*${pressed}`, 's'));
    expect(reader).toMatch(new RegExp(String.raw`\.attachment-actions button:active:not\(:disabled\)\s*\{[^}]*background:\s*${pressed}`, 's'));
    expect(reader).toMatch(/\.reader-security-disclosure:active\s*\{[^}]*opacity:\s*0\.72/);
    expect(reader).toMatch(new RegExp(String.raw`\.reader-warning-more > summary:active\s*\{[^}]*background:\s*${pressed}`, 's'));
  });

  it('keeps the mobile reader back control distinct from its resting hover surface', () => {
    const rule = mobile.match(/\.mobile-app-surface \.narrow-reader-navigation button:active\s*\{[^}]*\}/)?.[0] ?? '';
    expect(rule).toMatch(new RegExp(`background:\\s*${pressed}`));
  });
});

describe('pressed feedback — composer and mobile layer overrides', () => {
  it('gives Cc/Bcc actions hover, focus, expanded and pressed states', () => {
    expect(composerLayout).toMatch(/@media \(hover: hover\) and \(pointer: fine\)\s*\{\s*\.composer \.composer-recipient-actions button:where\(:not\(:disabled\)\):hover/);
    expect(composerLayout).toMatch(/\.composer \.composer-recipient-actions button:focus-visible\s*\{[^}]*background:\s*var\(--ui-control-hover\)/s);
    expect(composerLayout).toMatch(/\.composer \.composer-recipient-actions button\[aria-expanded="true"\]\s*\{[^}]*background:\s*var\(--ui-accent-soft\)/s);
    expect(composerLayout).toMatch(new RegExp(String.raw`\.composer \.composer-recipient-actions button:active:not\(:disabled\)\s*\{[^}]*background:\s*${pressed}`, 's'));
  });

  it('restores pressed feedback after the transparent mobile row/tool base rules', () => {
    const rowBase = product.indexOf('.app-shell.is-mobile-app .mobile-settings-row {\n    padding: 7px 16px;\n    background: transparent;');
    const rowPressed = product.indexOf('.app-shell.is-mobile-app .mobile-settings-row:active:not(:disabled)');
    expect(rowBase).toBeGreaterThan(-1);
    expect(rowPressed).toBeGreaterThan(rowBase);
    expect(product.slice(rowPressed, rowPressed + 180)).toMatch(/background:\s*var\(--quiet-row-selected\)/);

    const toolBase = product.indexOf('.app-shell.is-mobile-app .composer .composer-footer-tool-group > button {\n    width: 44px;');
    const toolPressed = product.indexOf('.app-shell.is-mobile-app .composer .composer-footer-tool-group > button:active:not(:disabled)');
    expect(toolBase).toBeGreaterThan(-1);
    expect(toolPressed).toBeGreaterThan(toolBase);
    expect(product.slice(toolPressed, toolPressed + 180)).toMatch(new RegExp(`background:\\s*${pressed}`));
    expect(product.slice(toolBase, toolPressed)).toMatch(/\[aria-pressed="true"\]/);
  });

  it('acknowledges drawer, account summary and settings search presses with semantic tokens', () => {
    expect(product).toMatch(new RegExp(String.raw`\.app-shell\.is-mobile-app \.mobile-mailbox-row:active:not\(\.active\)\s*\{[^}]*background:\s*${pressed}`, 's'));
    expect(product).toMatch(/\.app-shell\.is-mobile-app \.mobile-settings-account-summary:active\s*\{[^}]*background:\s*var\(--quiet-row-selected\)/s);
    expect(settingsResponsive).toMatch(/\.settings-search-toggle:hover\s*\{[^}]*background:\s*var\(--st-surface-muted\)/s);
    expect(settingsResponsive).toMatch(/\.settings-search-toggle:active:not\(:disabled\)\s*\{[^}]*background:\s*var\(--st-surface-pressed\)/s);
  });
});
