/**
 * Shared control contract for src/components/ui primitives.
 *
 * Button, Badge, Input, Textarea, Switch and Select all consume this single
 * vocabulary so the same size, radius, icon and state feedback appears on every
 * control. Every value references a Better Email design token; this module
 * never introduces a raw colour, radius or timing value of its own.
 *
 * Size tiers follow UI_UX_SPEC §46 and design-tokens.css:
 *   sm = dense 32px · md (default) = standard 36px · lg = comfortable 40px
 * Icons stay inside the 16 / 18 / 20px contract (--ui-icon-size-*).
 */

export type ControlSize = 'sm' | 'md' | 'lg';

/** Control height per tier (--ui-control-height-*). */
export const controlHeight: Record<ControlSize, string> = {
  sm: 'h-[var(--ui-control-height-dense)]',
  md: 'h-[var(--ui-control-height)]',
  lg: 'h-[var(--ui-control-height-comfortable)]',
};

/** Inline padding per tier; md uses the shared --ui-control-padding-inline token. */
export const controlPadding: Record<ControlSize, string> = {
  sm: 'px-2',
  md: 'px-[var(--ui-control-padding-inline)]',
  lg: 'px-3',
};

/** Start-side padding only, for controls with a trailing affordance (Select). */
export const controlPaddingStart: Record<ControlSize, string> = {
  sm: 'pl-2',
  md: 'pl-[var(--ui-control-padding-inline)]',
  lg: 'pl-3',
};

/** Corner radii from the shared radius scale. */
export const radiusControl = 'rounded-[var(--ui-radius-control)]';
export const radiusPanel = 'rounded-[var(--ui-radius-panel)]';
export const radiusPill = 'rounded-[var(--ui-radius-pill)]';

/** Visible icon sizes from the icon contract (16 / 18 / 20px). */
export const iconSize = {
  sm: "[&_svg:not([class*='size-'])]:size-[16px]",
  md: "[&_svg:not([class*='size-'])]:size-[18px]",
  lg: "[&_svg:not([class*='size-'])]:size-[20px]",
} as const;

/**
 * Keyboard focus feedback shared by every control: the focus border plus the
 * 3px soft halo (mirrors --ui-focus-outline + --ui-focus-ring). Legacy
 * unlayered rules on product surfaces still compose on top.
 */
export const focusRing =
  'outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50';

/** Disabled feedback for both native `disabled` and Base UI `data-disabled`. */
export const disabledState =
  'disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 data-disabled:pointer-events-none data-disabled:cursor-not-allowed data-disabled:opacity-50';

/** Invalid form feedback. */
export const invalidState =
  'aria-invalid:border-destructive aria-invalid:ring-[3px] aria-invalid:ring-destructive/20';

/** Icons inside controls never capture pointer events and never shrink. */
export const iconSlot = '[&_svg]:pointer-events-none [&_svg]:shrink-0';

/** Motion rhythm: 120ms standard ease, disabled under reduced motion. */
export const controlMotion =
  'transition-[color,background-color,border-color,box-shadow,opacity] duration-[var(--ui-motion-fast)] ease-[var(--ui-ease-standard)] motion-reduce:transition-none';

/** Neutral hover / pressed surfaces from the shared control tokens. */
export const hoverSurface = 'hover:bg-[var(--ui-control-hover)]';
export const pressedSurface = 'active:bg-[var(--ui-control-pressed)]';

/** Selected (aria-pressed) emphasis: subtle green surface with accent text. */
export const selectedSurface =
  'aria-pressed:bg-[var(--ui-accent-soft)] aria-pressed:text-[var(--ui-text-accent)]';
