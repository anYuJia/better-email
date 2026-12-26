import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

function readCss(relative) {
  return readFileSync(join(repoRoot, relative), 'utf8');
}

function readTs(relative) {
  return readFileSync(join(repoRoot, relative), 'utf8');
}

/* Comment stripping keeps the contract focused on real rules, not prose. */
function rulesOnly(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

const messageListCss = rulesOnly(readCss('src/styles/message-list.css'));
const darkModeCss = rulesOnly(readCss('src/styles/dark-mode.css'));
const layoutTs = readTs('src/components/messageListLayout.ts');
const threadTs = readTs('src/components/ThreadListView.tsx');

/* ----------------------------------------------------------------------- *
 * Helpers
 * ----------------------------------------------------------------------- */

/** Extract all rule blocks for a selector (content inside braces). */
function extractBlock(css, selector) {
  const blocks = [];
  // Escape regex special chars in the selector, then build pattern.
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(
    `(?:^|\\n)\\s*${esc}\\s*\\{([^}]*)\\}`,
    'g',
  );
  let match;
  while ((match = pattern.exec(css)) !== null) {
    blocks.push(match[1]);
  }
  return blocks;
}

/** Extract a numeric value from a CSS declaration string. */
function extractDecl(block, prop) {
  const m = block.match(new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([0-9]+)(?:px)?`));
  return m ? parseInt(m[1], 10) : null;
}

/** Resolve a border-radius declaration to pixels, following a --ui-radius-* token. */
function extractRadius(block) {
  const value = block.match(/(?:^|;)\s*border-radius\s*:\s*([^;]+)/)?.[1] ?? '';
  const token = value.match(/var\(--(ui-radius-[\w-]+)\)/);
  if (token) {
    const tokenValue = readCss('src/design-tokens.css')
      .match(new RegExp(`--${token[1]}:\\s*([0-9.]+)px`))?.[1];
    return tokenValue ? Number(tokenValue) : null;
  }
  const literal = value.match(/([0-9.]+)px/);
  return literal ? Number(literal[1]) : null;
}

/** Extract the TS constant value. */
function extractTsConst(ts, name) {
  const m = ts.match(new RegExp(`export\\s+const\\s+${name}\\s*=\\s*(\\d+)`));
  return m ? parseInt(m[1], 10) : null;
}

/* ----------------------------------------------------------------------- *
 * Contract: message list is a continuous list, not a card feed
 * ----------------------------------------------------------------------- *
 *
 * The inbox is quiet desktop productivity: opaque planes, 1px dividers,
 * luminance hierarchy. These invariants are intentionally few and
 * long-lived:
 *
 *  1. Rows are flat lines, not rounded cards with gaps.
 *  2. No persistent glass / blur on workspace surfaces.
 *  3. No !important crutches.
 *  4. No hardcoded hex — everything flows through semantic tokens.
 *  5. Attachment is metadata, not a 999px pill.
 *  6. Date headers are quiet metadata, not dashboard section headings.
 *  7. CSS row heights match the TS virtualization constants (height chain).
 *  8. Thread list speaks the same quiet list language as mail rows.
 *  9. Avatar tones are muted neutral in light mode.
 * 10. Toolbar is an opaque bar, not a SaaS glass header.
 * ----------------------------------------------------------------------- */

describe('message list de-AI contract — canonical stylesheet hygiene', () => {
  it('message-list.css contains no !important declarations', () => {
    expect(messageListCss).not.toContain('!important');
  });

  it('message-list.css contains no hardcoded hex colours', () => {
    // Only var(--...) references are allowed; no #abc or #aabbcc.
    expect(messageListCss).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });

  it('message-list.css contains no rgb()/rgba() literals', () => {
    expect(messageListCss).not.toMatch(/rgba?\(/);
  });

  it('message-list.css has no leftover pass-section comments', () => {
    const raw = readCss('src/styles/message-list.css');
    expect(raw).not.toMatch(/pass\s*\d/i);
    expect(raw).not.toMatch(/20\d{2}.*pass/i);
  });
});

describe('message list de-AI contract — rows are flat lines, not cards', () => {
  it('message-card has border-radius: 0 (not a rounded card)', () => {
    const blocks = extractBlock(messageListCss, '.message-card');
    expect(blocks.length).toBeGreaterThan(0);
    expect(blocks[0]).toMatch(/border-radius:\s*0/);
  });

  it('keeps flat rows with a one-pixel separator aligned to the text column', () => {
    const blocks = extractBlock(messageListCss, '.message-card');
    expect(blocks.length).toBeGreaterThan(0);
    expect(blocks[0]).toMatch(/box-shadow:\s*none/);
    expect(blocks[0]).toMatch(/--mail-row-text-start:\s*64px/);
    const divider = extractBlock(messageListCss, '.message-card::after,\n.thread-card::after')[0];
    expect(divider).toMatch(/inset:\s*auto var\(--mail-row-divider-end\) 0 var\(--mail-row-text-start\)/);
    expect(divider).toMatch(/height:\s*1px/);
    expect(divider).toMatch(/pointer-events:\s*none/);
  });

  it('message-list-item has no margin/padding gap between rows', () => {
    const blocks = extractBlock(messageListCss, '.message-list-item');
    expect(blocks.length).toBeGreaterThan(0);
    expect(blocks[0]).toMatch(/padding:\s*0/);
    expect(blocks[0]).not.toMatch(/margin/);
  });

  it('message-card background is transparent by default (list surface shows through)', () => {
    const blocks = extractBlock(messageListCss, '.message-card');
    expect(blocks.length).toBeGreaterThan(0);
    expect(blocks[0]).toMatch(/background:\s*transparent/);
  });
});

describe('message list avatar behavior', () => {
  it('keeps the sender avatar visible in the app shell by default', () => {
    const blocks = extractBlock(messageListCss, '.app-shell .message-card .message-leading');
    expect(blocks.length).toBeGreaterThan(0);
    expect(blocks[0]).toMatch(/opacity:\s*1/);
  });
});

describe('message list de-AI contract — no persistent glass', () => {
  it('message-list-panel has no backdrop-filter blur', () => {
    const blocks = extractBlock(messageListCss, '.message-list-panel');
    expect(blocks.length).toBeGreaterThan(0);
    expect(blocks[0]).toMatch(/backdrop-filter:\s*none/);
    expect(blocks[0]).not.toMatch(/blur\(/);
  });

  it('toolbar has no backdrop-filter blur', () => {
    const blocks = extractBlock(messageListCss, '.toolbar');
    expect(blocks.length).toBeGreaterThan(0);
    expect(blocks[0]).toMatch(/backdrop-filter:\s*none/);
    expect(blocks[0]).not.toMatch(/blur\(/);
  });

  it('date header has no backdrop-filter blur', () => {
    const blocks = extractBlock(messageListCss, '.message-date-header');
    expect(blocks.length).toBeGreaterThan(0);
    expect(blocks[0]).toMatch(/backdrop-filter:\s*none/);
    expect(blocks[0]).not.toMatch(/blur\(/);
  });
});

describe('message list de-AI contract — attachment is metadata, not a pill', () => {
  it('message-attachment has no 999px pill radius', () => {
    const blocks = extractBlock(messageListCss, '.message-attachment');
    expect(blocks.length).toBeGreaterThan(0);
    expect(blocks[0]).not.toMatch(/999px/);
    expect(blocks[0]).toMatch(/border-radius:\s*0/);
  });

  it('message-attachment has no border or background (just icon + text)', () => {
    const blocks = extractBlock(messageListCss, '.message-attachment');
    expect(blocks.length).toBeGreaterThan(0);
    expect(blocks[0]).toMatch(/border:\s*0/);
    expect(blocks[0]).toMatch(/background:\s*transparent/);
  });
});

describe('message list de-AI contract — date headers are quiet metadata', () => {
  it('date header has no text-transform: uppercase', () => {
    const blocks = extractBlock(messageListCss, '.message-date-header');
    expect(blocks.length).toBeGreaterThan(0);
    expect(blocks[0]).toMatch(/text-transform:\s*none/);
    expect(blocks[0]).not.toMatch(/uppercase/);
  });

  it('date header has no exaggerated letter-spacing', () => {
    const blocks = extractBlock(messageListCss, '.message-date-header');
    expect(blocks.length).toBeGreaterThan(0);
    expect(blocks[0]).toMatch(/letter-spacing:\s*0/);
    // No letter-spacing value > 0.01em
    const lsMatch = blocks[0].match(/letter-spacing:\s*([0-9.]+)em/);
    if (lsMatch) {
      expect(parseFloat(lsMatch[1])).toBeLessThanOrEqual(0.01);
    }
  });

  it('date header font-size is small (<= 12px) and weight is medium (<= 600)', () => {
    const blocks = extractBlock(messageListCss, '.message-date-header');
    expect(blocks.length).toBeGreaterThan(0);
    const fs = extractDecl(blocks[0], 'font-size');
    const fw = extractDecl(blocks[0], 'font-weight');
    expect(fs).not.toBeNull();
    expect(fs).toBeLessThanOrEqual(12);
    expect(fw).not.toBeNull();
    expect(fw).toBeLessThanOrEqual(600);
  });
});

describe('message list layering contract', () => {
  it('keeps the scrollbar thumb above sticky date-group headers', () => {
    const scrollbarBlocks = extractBlock(messageListCss, '.message-list-scrollbar-thumb');
    const dateHeaderBlocks = extractBlock(messageListCss, '.message-date-header');
    expect(scrollbarBlocks.length).toBeGreaterThan(0);
    expect(dateHeaderBlocks.length).toBeGreaterThan(0);

    const scrollbarZIndex = extractDecl(scrollbarBlocks[0], 'z-index');
    const dateHeaderZIndex = extractDecl(dateHeaderBlocks[0], 'z-index');
    expect(scrollbarZIndex).not.toBeNull();
    expect(dateHeaderZIndex).not.toBeNull();
    expect(scrollbarZIndex).toBeGreaterThan(dateHeaderZIndex);
  });
});

describe('message list de-AI contract — CSS/TS row-height chain', () => {
  it('message-list-item CSS height === MESSAGE_ROW_HEIGHT TS constant', () => {
    const cssBlocks = extractBlock(messageListCss, '.message-list-item');
    expect(cssBlocks.length).toBeGreaterThan(0);
    const cssHeight = extractDecl(cssBlocks[0], 'height');
    const tsHeight = extractTsConst(layoutTs, 'MESSAGE_ROW_HEIGHT');
    expect(cssHeight).not.toBeNull();
    expect(tsHeight).not.toBeNull();
    expect(cssHeight).toBe(tsHeight);
    expect(cssHeight).toBe(68);
  });

  it('message-date-header CSS height === GROUP_HEADER_HEIGHT TS constant', () => {
    const cssBlocks = extractBlock(messageListCss, '.message-date-header');
    expect(cssBlocks.length).toBeGreaterThan(0);
    const cssHeight = extractDecl(cssBlocks[0], 'height');
    const tsHeight = extractTsConst(layoutTs, 'GROUP_HEADER_HEIGHT');
    expect(cssHeight).not.toBeNull();
    expect(tsHeight).not.toBeNull();
    expect(cssHeight).toBe(tsHeight);
    expect(cssHeight).toBe(30);
  });

  it('thread-card minimum matches the estimate and permits measured text growth', () => {
    const cssBlocks = extractBlock(messageListCss, '.thread-card');
    expect(cssBlocks.length).toBeGreaterThan(0);
    const cssHeight = extractDecl(cssBlocks[0], 'min-height');
    const tsHeight = extractTsConst(threadTs, 'THREAD_ROW_HEIGHT');
    expect(cssHeight).not.toBeNull();
    expect(tsHeight).not.toBeNull();
    expect(cssHeight).toBe(tsHeight);
    expect(extractDecl(cssBlocks[0], 'height')).toBeNull();
  });

  it('LIST_FOOTER_HEIGHT TS constant matches message-list-footer CSS height', () => {
    const cssBlocks = extractBlock(messageListCss, '.message-list-footer');
    expect(cssBlocks.length).toBeGreaterThan(0);
    const cssHeight = extractDecl(cssBlocks[0], 'height');
    const tsHeight = extractTsConst(layoutTs, 'LIST_FOOTER_HEIGHT');
    expect(cssHeight).not.toBeNull();
    expect(tsHeight).not.toBeNull();
    expect(cssHeight).toBe(tsHeight);
  });
});

describe('message list de-AI contract — thread list speaks the same language', () => {
  it('thread-card has border-radius: 0 (not a rounded card)', () => {
    const blocks = extractBlock(messageListCss, '.thread-card');
    expect(blocks.length).toBeGreaterThan(0);
    expect(blocks[0]).toMatch(/border-radius:\s*0/);
  });

  it('thread-card shares the flat separator aligned to its own text column', () => {
    const blocks = extractBlock(messageListCss, '.thread-card');
    expect(blocks.length).toBeGreaterThan(0);
    expect(blocks[0]).toMatch(/box-shadow:\s*none/);
    expect(blocks[0]).toMatch(/--mail-row-text-start:\s*30px/);
  });

  it('thread-card background is transparent by default', () => {
    const blocks = extractBlock(messageListCss, '.thread-card');
    expect(blocks.length).toBeGreaterThan(0);
    expect(blocks[0]).toMatch(/background:\s*transparent/);
  });

  it('thread-card has no !important', () => {
    const threadSection = messageListCss.slice(
      messageListCss.indexOf('.thread-list'),
    );
    expect(threadSection).not.toContain('!important');
  });
});

describe('message list de-AI contract — avatar tones are muted neutral', () => {
  it('avatar-tone classes use semantic tokens, not hardcoded hex', () => {
    for (let i = 0; i <= 5; i++) {
      const blocks = extractBlock(messageListCss, `.avatar-tone-${i}`);
      expect(blocks.length, `.avatar-tone-${i} must exist`).toBeGreaterThan(0);
      expect(blocks[0], `.avatar-tone-${i} must use var() for color`).toMatch(
        /color:\s*var\(/,
      );
      expect(blocks[0], `.avatar-tone-${i} must use var() for background`).toMatch(
        /background:\s*var\(/,
      );
      expect(blocks[0], `.avatar-tone-${i} must not contain hex`).not.toMatch(
        /#[0-9a-fA-F]{3,8}/,
      );
    }
  });
});

describe('message list de-AI contract — dark mode reconciliation', () => {
  it('dark-mode.css message-list / thread sections have no !important', () => {
    // Check only the specific message-list and thread selectors, not
    // the entire dark-mode.css (composer/reader have their own !important).
    const selectors = [
      '.message-list-footer',
      '.bulk-toolbar',
      '.message-chips span',
      '.message-attachment',
      '.message-avatar',
      '.reader-avatar',
      '.thread-unread-dot',
      '.avatar-tone-0',
      '.avatar-tone-1',
      '.avatar-tone-2',
      '.avatar-tone-3',
      '.avatar-tone-4',
      '.avatar-tone-5',
    ];

    for (const sel of selectors) {
      const blocks = extractBlock(darkModeCss, sel);
      for (const block of blocks) {
        expect(block, `${sel} in dark-mode.css must not use !important`).not.toContain('!important');
      }
    }
  });

  it('dark-mode.css has no backdrop-filter blur on message list surfaces', () => {
    // Remove window-chrome section (platform chrome exception)
    const nonChrome = darkModeCss.replace(/\.window-chrome[\s\S]*?\}/g, '');
    expect(nonChrome).not.toMatch(/backdrop-filter:\s*blur\(/);
  });
});

describe('message list de-AI contract — selection states are distinguishable', () => {
  it('hover state uses --quiet-row-hover (subtle neutral)', () => {
    expect(messageListCss).toMatch(
      /\.message-card:hover[\s\S]*?background:\s*var\(--quiet-row-hover\)/,
    );
  });

  it('current / selected state uses --quiet-row-selected (soft selection)', () => {
    expect(messageListCss).toMatch(
      /\.message-card\.is-current[\s\S]*?background:\s*var\(--quiet-row-selected\)/,
    );
    expect(messageListCss).toMatch(
      /\.message-card\.is-selected:not\(\.is-current\)[\s\S]*?background:\s*var\(--quiet-row-selected\)/,
    );
  });

  it('uses one row-state vocabulary: is-current (open row) and is-selected (checked row)', () => {
    // The legacy `.selected` class is retired; the two states never share a name.
    expect(messageListCss).not.toMatch(/\.message-card\.selected\b/);
    expect(messageListCss).not.toMatch(/\.message-card\.is-unread\.selected\b/);
    expect(messageListCss).not.toMatch(/\.thread-card\.selected\b/);
    expect(readTs('src/components/MessageListCard.tsx')).not.toContain("'selected is-current'");
  });

  it('unread cue is not erased by hover or selection (dot + weight stay)', () => {
    expect(messageListCss).not.toMatch(/message-card:hover[^}]*message-unread-dot/);
    expect(messageListCss).not.toMatch(/message-card:has\(\.message-card-main:focus-visible\)[^}]*message-unread-dot/);
  });

  it('current row keeps the straight 2px accent leading bar (non-colour selection cue)', () => {
    const rail = extractBlock(messageListCss, '.app-shell .message-card.is-current::before');
    expect(rail.length).toBeGreaterThan(0);
    expect(rail[0]).toMatch(/width:\s*2px/);
    expect(rail[0]).toMatch(/background:\s*var\(--ui-accent\)/);
  });

  it('multi-selected rows are tint + checked box only (no outline ring on every row)', () => {
    const selected = extractBlock(
      messageListCss,
      '.app-shell .message-card.is-selected:not(.is-current),\n.app-shell .message-card.is-selected:not(.is-current):hover,\n.app-shell .message-card:has(.message-select input:checked):not(.is-current)',
    );
    expect(selected.length).toBeGreaterThan(0);
    expect(selected[0]).toMatch(/background:\s*var\(--quiet-row-selected\)/);
    expect(selected[0]).toMatch(/box-shadow:\s*var\(--ui-box-shadow-none\)/);
    expect(messageListCss).not.toMatch(/\.message-card\.is-selected[^{]*\{[^}]*inset/);
  });

  it('row unread weights stay on the 400/500/600/700 scale (no synthetic 650)', () => {
    const weights = [...messageListCss.matchAll(/font-weight:\s*(\d+)/g)].map((m) => Number(m[1]));
    expect(weights.length).toBeGreaterThan(0);
    for (const weight of weights) {
      expect([400, 500, 600, 700], `font-weight ${weight} is off the token scale`).toContain(weight);
    }
    expect(weights).not.toContain(650);
  });

  it('unread rows share the same surface as read rows (no separate card bg)', () => {
    const blocks = extractBlock(messageListCss, '.message-card.is-unread');
    expect(blocks.length).toBeGreaterThan(0);
    expect(blocks[0]).toMatch(/background:\s*transparent/);
  });

  it('unread hierarchy keeps the sender stronger than the subject', () => {
    const senderUnread = extractBlock(messageListCss, '.sender.unread');
    expect(senderUnread.length).toBeGreaterThan(0);
    expect(senderUnread[0]).toMatch(/font-weight:\s*600/);

    const subjectUnread = extractBlock(messageListCss, '.subject.unread');
    expect(subjectUnread.length).toBeGreaterThan(0);
    expect(subjectUnread[0]).toMatch(/font-weight:\s*500/);
    expect(extractDecl(senderUnread[0], 'font-weight')).toBeGreaterThan(
      extractDecl(subjectUnread[0], 'font-weight'),
    );
  });
});

describe('message list de-AI contract — toolbar is a tool bar, not a SaaS header', () => {
  it('toolbar uses opaque --ui-list surface, not glass', () => {
    // The opaque surface lives on the authoritative .app-shell .toolbar rule.
    const blocks = extractBlock(messageListCss, '.app-shell .toolbar');
    expect(blocks.length).toBeGreaterThan(0);
    expect(blocks[0]).toMatch(/background:\s*var\(--ui-list\)/);
    const baseBlocks = extractBlock(messageListCss, '.toolbar');
    expect(baseBlocks.length).toBeGreaterThan(0);
    expect(baseBlocks[0]).toMatch(/backdrop-filter:\s*none/);
  });

  it('search-box height is 36-40px with small radius', () => {
    const blocks = extractBlock(messageListCss, '.search-box');
    expect(blocks.length).toBeGreaterThan(0);
    const h = extractDecl(blocks[0], 'height');
    const r = extractRadius(blocks[0]);
    expect(h).not.toBeNull();
    expect(h).toBeGreaterThanOrEqual(36);
    expect(h).toBeLessThanOrEqual(40);
    expect(r).not.toBeNull();
    expect(r).toBeGreaterThanOrEqual(6);
    expect(r).toBeLessThanOrEqual(8);
  });

  it('list controls keep a neutral segmented selection with an animated shared indicator', () => {
    const strip = extractBlock(messageListCss, '.list-control-strip');
    expect(strip.length).toBeGreaterThan(0);
    expect(extractDecl(strip[0], 'min-height')).toBeGreaterThanOrEqual(52);

    const activeStart = messageListCss.indexOf('.list-control-actions > button.active,');
    expect(activeStart).toBeGreaterThanOrEqual(0);
    const activeEnd = messageListCss.indexOf('}', activeStart);
    const activeRule = messageListCss.slice(activeStart, activeEnd);
    expect(activeRule).toMatch(/background:\s*var\(--quiet-row-selected\)/);
    expect(activeRule).toMatch(/box-shadow:\s*var\(--ui-box-shadow-none\)/);

    const segment = extractBlock(messageListCss, '.app-shell .list-control-tabs');
    expect(segment[0]).not.toMatch(/background:|box-shadow:|border-radius:/);
    const tabs = extractBlock(messageListCss, '.app-shell .list-control-tab-indicator');
    expect(tabs.length).toBeGreaterThan(0);
    const indicator = tabs.find((block) => block.includes('width:'));
    expect(indicator).toBeDefined();
    expect(indicator).toMatch(/width:\s*var\(--list-tab-indicator-width\)/);
    expect(indicator).toMatch(/height:\s*2px/);
    expect(indicator).toMatch(/bottom:\s*0/);
    expect(indicator).toMatch(/background:\s*var\(--ui-text-secondary\)/);
    expect(indicator).not.toMatch(/box-shadow:/);
    expect(indicator).toMatch(/pointer-events:\s*none/);
    expect(indicator).toMatch(/transform:\s*translateX\(0\)/);
    expect(indicator).toMatch(/transition:\s*transform var\(--ui-motion-normal\) var\(--ui-ease-emphasized\)/);

    const tabButton = extractBlock(messageListCss, '.app-shell .list-control-tabs > button');
    expect(tabButton[0]).toMatch(/z-index:\s*1/);
    const activeTab = extractBlock(messageListCss, '.app-shell .list-control-tabs > button.active');
    expect(activeTab[0]).toMatch(/color:\s*var\(--ui-text\)/);
    expect(activeTab[0]).not.toMatch(/background:|box-shadow:/);
    expect(activeTab[0]).toMatch(/font-weight:\s*600/);
    expect(messageListCss).toMatch(
      /@media \(prefers-reduced-motion: reduce\)\s*\{[^}]*\.app-shell \.list-control-tab-indicator\s*\{\s*transition:\s*var\(--ui-transition-none\)/,
    );

    const threadsIndicator = extractBlock(
      messageListCss,
      '.app-shell .list-control-tabs[data-active-mode="threads"] .list-control-tab-indicator',
    );
    expect(threadsIndicator.length).toBeGreaterThan(0);
    expect(threadsIndicator[0]).toMatch(
      /transform:\s*translateX\(calc\(100% \+ var\(--list-tab-gap\)\)\)/,
    );
  });

  it('refresh button is icon-first (not a primary gradient CTA)', () => {
    const blocks = extractBlock(messageListCss, '.refresh-text-button');
    expect(blocks.length).toBeGreaterThan(0);
    expect(blocks[0]).not.toMatch(/gradient/);
    expect(blocks[0]).not.toMatch(/999px/);
  });
});
