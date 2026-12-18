export function visualViewportBounds() {
  const viewport = window.visualViewport;
  if (!viewport || Math.abs(viewport.scale - 1) >= 0.05) return { top: 0, bottom: window.innerHeight };
  const top = Math.max(0, viewport.offsetTop ?? 0);
  return { top, bottom: top + viewport.height };
}
