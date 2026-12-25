import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

it('keeps global toasts from covering settings and confirmation dialog chrome', () => {
  const css = readFileSync('src/components/notifications.css', 'utf8');
  const rule = /body:has\(\.settings-modal \[role="dialog"\]\[aria-modal="true"\]\) \.message-toast-stack,\s*body:has\(\.dialog-backdrop \[role="dialog"\]\[aria-modal="true"\]\) \.message-toast-stack\s*\{([^}]*)\}/.exec(css);
  expect(rule).not.toBeNull();
  expect(rule[1]).toMatch(/visibility:\s*hidden/);
  expect(rule[1]).toMatch(/pointer-events:\s*none/);
});
