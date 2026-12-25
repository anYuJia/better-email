/**
 * Error strings cross the IPC bridge as `Error: ...` (sometimes wrapped more
 * than once by a rethrown `new Error(message)`). Interface copy should show
 * the message itself, never a stack of technical prefixes.
 */
export function stripErrorPrefixes(value: string): string {
  let text = (value ?? '').trim();
  for (;;) {
    const next = text.replace(/^Error(?:\([^)]*\))?:\s*/i, '').trim();
    if (next === text) return text;
    text = next;
  }
}

/** Human-facing text for a caught error, with repeated `Error:` prefixes removed. */
export function errorText(error: unknown, fallback = ''): string {
  const raw = error instanceof Error ? error.message : String(error ?? '');
  return stripErrorPrefixes(raw) || fallback;
}
