import type { KeyboardEvent } from 'react';

export function handleSettingsSearchKeys(event: KeyboardEvent<HTMLElement>, input: HTMLInputElement | null) {
  if (!input || event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229
    || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
  const results = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[data-settings-search-result]:not(:disabled)')];
  if (!results.length) return;
  if (event.target === input) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      results[0].focus();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      results[0].click();
    }
    return;
  }
  const index = results.findIndex((result) => result === event.target);
  if (index < 0) return;
  if (event.key === 'Enter') {
    event.preventDefault();
    results[index].click();
    return;
  }
  const target = event.key === 'ArrowDown' ? results[Math.min(index + 1, results.length - 1)]
    : event.key === 'ArrowUp' ? results[index - 1] ?? input
      : event.key === 'Home' ? results[0]
        : event.key === 'End' ? results[results.length - 1] : null;
  if (target) {
    event.preventDefault();
    target.focus();
  }
}
