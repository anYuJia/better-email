import { visualViewportBounds } from '../../app/visualViewportBounds';

export function composerPopoverPosition(anchor: HTMLElement, popover: HTMLElement, align: 'start' | 'end') {
  const anchorRect = anchor.getBoundingClientRect();
  const popoverRect = popover.getBoundingClientRect();
  const viewport = visualViewportBounds();
  const margin = 12;
  const gap = 8;
  const preferredLeft = align === 'start' ? anchorRect.left : anchorRect.right - popoverRect.width;
  const left = Math.min(Math.max(margin, preferredLeft), Math.max(margin, window.innerWidth - popoverRect.width - margin));
  const firstTop = viewport.top + margin;
  const lastTop = Math.max(firstTop, viewport.bottom - popoverRect.height - margin);
  const below = anchorRect.bottom + gap;
  const above = anchorRect.top - popoverRect.height - gap;
  const preferredTop = below <= lastTop || above < firstTop ? below : above;
  const top = Math.min(Math.max(preferredTop, firstTop), lastTop);
  return { top, left };
}
