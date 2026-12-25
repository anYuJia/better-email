import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (relative) => readFileSync(join(repoRoot, relative), 'utf8');
const rules = (relative) => read(relative).replace(/\/\*[\s\S]*?\*\//g, '');

const tokens = rules('src/design-tokens.css');
const shared = rules('src/components/empty-state.css');
const messageList = rules('src/styles/message-list.css');
const reader = rules('src/styles/reader.css');
const skeleton = rules('src/styles/skeleton.css');
const mailboxLoading = rules('src/components/mailbox-loading.css');

describe('empty / loading state unification contract', () => {
  it('defines one padding and skeleton line spec in the token layer', () => {
    expect(tokens).toMatch(/--ui-empty-state-padding-block:\s*var\(--ui-space-7\)/);
    expect(tokens).toMatch(/--ui-empty-state-padding-inline:\s*var\(--ui-space-5\)/);
    expect(tokens).toMatch(/--ui-skeleton-line-height:\s*12px/);
    expect(tokens).toMatch(/--ui-skeleton-radius:\s*var\(--ui-radius-xs\)/);
  });

  it('keeps the shared EmptyState sheet on tokens only', () => {
    expect(shared).toContain('padding: var(--ui-empty-state-padding-block) var(--ui-empty-state-padding-inline)');
    expect(shared).not.toMatch(/padding:\s*(?:28|32|48)px/);
    expect(shared).toMatch(/\.ui-empty-state\.mailbox-empty-state/);
    expect(shared).toMatch(/\.ui-empty-state\.reader-empty-body/);
    expect(shared).toMatch(/\.ui-empty-state\.empty-reader-quiet/);
  });

  it('drops the per-pane empty-state copies from message-list.css and reader.css', () => {
    expect(messageList).not.toMatch(/^\.empty-state\s*\{/m);
    expect(messageList).not.toMatch(/^\.empty-state-mark\s*\{/m);
    expect(messageList).not.toMatch(/^\.mailbox-empty-state\s*\{/m);
    expect(reader).not.toMatch(/^\.reader-empty-body\s*\{/m);
    expect(reader).not.toMatch(/^\.reader-empty-body\s+(?:strong|span)\s*\{/m);
  });

  it('uses the skeleton line token in both list and reader placeholders', () => {
    expect(skeleton).toMatch(/\.skeleton-line\s*\{[^}]*height:\s*var\(--ui-skeleton-line-height\)/);
    expect(skeleton).toMatch(/\.skeleton-body-line\s*\{[^}]*height:\s*var\(--ui-skeleton-line-height\)/);
    expect(skeleton).not.toMatch(/\.skeleton-body-line\s*\{\s*height:\s*13px/);
    expect(mailboxLoading).toMatch(/\.mailbox-load-lines i\s*\{[^}]*height:\s*var\(--ui-skeleton-line-height\)/);
    expect(mailboxLoading).toMatch(/\.mailbox-load-lines i\s*\{[^}]*border-radius:\s*var\(--ui-skeleton-radius\)/);
  });

  it('routes every pane through the shared EmptyState component', () => {
    for (const file of [
      'src/components/MessageListView.tsx',
      'src/components/ThreadListView.tsx',
      'src/components/ReaderPane.tsx',
      'src/components/reader/PlainMessageBody.tsx',
    ]) {
      expect(read(file), file).toContain("EmptyState from");
    }
  });
});
