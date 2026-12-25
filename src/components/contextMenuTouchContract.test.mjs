import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

function readCss(relative) {
  return readFileSync(join(repoRoot, relative), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
}

const contextMenuCss = readCss('src/components/context-menu.css');
const contextMenuTs = readFileSync(join(repoRoot, 'src/components/ContextMenu.tsx'), 'utf8');

describe('context menu keycaps on touch', () => {
  it('hides the shortcut keycap whenever the app runs as the mobile shell', () => {
    // The menu is portaled to <body>, so the shell flag must be matched from
    // the document instead of relying on an ancestor selector inside the menu.
    expect(contextMenuCss).toMatch(
      /body:has\(\.app-shell\.is-mobile-app\)\s+:is\(\.context-menu-surface,\s*\.context-menu-items\)\s+kbd\s*\{[^}]*display:\s*none/,
    );
  });

  it('keeps the pointer/touch media fallback for narrow desktop windows', () => {
    expect(contextMenuCss).toMatch(/@media\s*\(max-width:\s*720px\),\s*\(hover:\s*none\)\s*and\s*\(pointer:\s*coarse\)\s*\{[^}]*\.context-menu-items kbd\s*\{\s*display:\s*none/);
  });

  it('renders the keycap only when a menu item carries a shortcut', () => {
    expect(contextMenuTs).toContain('{item.shortcut && <kbd>{item.shortcut}</kbd>}');
  });
});
