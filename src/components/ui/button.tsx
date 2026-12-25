import * as React from "react"
import { Button as ButtonPrimitive } from "@base-ui/react/button"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/lib/utils"
import { Loader2 } from "../icons"
import {
  controlHeight,
  controlMotion,
  controlPadding,
  disabledState,
  focusRing,
  hoverSurface,
  iconSize,
  iconSlot,
  invalidState,
  pressedSurface,
  radiusControl,
  selectedSurface,
} from "./contract"

const baseButton = [
  "group/button inline-flex shrink-0 items-center justify-center border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap select-none",
  radiusControl,
  controlMotion,
  focusRing,
  disabledState,
  invalidState,
  iconSlot,
  "data-loading:cursor-progress",
].join(" ")

const buttonVariants = cva(baseButton, {
  variants: {
    variant: {
      default:
        "bg-primary text-primary-foreground hover:bg-[var(--ui-accent-hover)] active:bg-[var(--ui-accent-pressed)]",
      outline:
        `border-border bg-background ${hoverSurface} hover:text-foreground ${pressedSurface} aria-expanded:bg-[var(--ui-control-hover)] aria-expanded:text-foreground aria-pressed:border-[var(--ui-accent)] ${selectedSurface}`,
      secondary:
        `bg-secondary text-secondary-foreground ${hoverSurface} ${pressedSurface} aria-expanded:bg-[var(--ui-control-hover)] aria-expanded:text-secondary-foreground ${selectedSurface}`,
      ghost:
        `${hoverSurface} hover:text-foreground ${pressedSurface} aria-expanded:bg-[var(--ui-control-hover)] aria-expanded:text-foreground ${selectedSurface}`,
      destructive:
        "bg-destructive/10 text-destructive hover:bg-destructive/20 active:bg-destructive/25 focus-visible:border-destructive/40 focus-visible:ring-destructive/20",
      link:
        "text-primary underline-offset-4 hover:underline active:text-[var(--ui-accent-pressed)]",
      // Bridge for existing product-specific buttons: keep their established
      // typography, tone and legacy class hooks while adopting Base UI behavior.
      // No colour, height, padding or press-transform is applied here.
      inherit: "",
    },
    size: {
      default:
        `${controlHeight.md} gap-1.5 ${controlPadding.md} has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2`,
      sm: `${controlHeight.sm} gap-1.5 px-2.5 text-[length:var(--ui-font-size-secondary)] has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2`,
      lg: `${controlHeight.lg} gap-2 px-3 has-data-[icon=inline-end]:pr-2.5 has-data-[icon=inline-start]:pl-2.5`,
      icon: `size-[var(--ui-control-height)] ${iconSize.md}`,
      "icon-sm": `size-[var(--ui-control-height-dense)] ${iconSize.sm}`,
      "icon-lg": `size-[var(--ui-control-height-comfortable)] ${iconSize.lg}`,
      // Pair with variant="inherit" until that surface owns Tailwind geometry.
      auto: "",
    },
  },
  defaultVariants: {
    variant: "default",
    size: "default",
  },
})

export type ButtonSize =
  | "sm"
  | "md"
  | "default"
  | "lg"
  | "icon"
  | "icon-sm"
  | "icon-lg"
  | "auto"

const Button = React.forwardRef<
  HTMLButtonElement,
  ButtonPrimitive.Props &
    Omit<VariantProps<typeof buttonVariants>, "size"> & {
      size?: ButtonSize
      /** Shows a spinner, sets aria-busy and blocks activation while pending. */
      loading?: boolean
    }
>(function Button(
  {
    className,
    variant = "default",
    size = "default",
    loading = false,
    disabled,
    children,
    ...props
  },
  ref,
) {
  const resolvedSize = size === "md" ? "default" : size
  return (
    <ButtonPrimitive
      ref={ref}
      data-slot="button"
      data-variant={variant}
      data-size={resolvedSize}
      data-loading={loading ? "true" : undefined}
      aria-busy={loading || undefined}
      disabled={disabled || loading}
      className={cn(buttonVariants({ variant, size: resolvedSize }), className)}
      {...props}
    >
      {loading && (
        <Loader2
          data-slot="button-spinner"
          aria-hidden="true"
          className="size-[16px] shrink-0 animate-spin"
        />
      )}
      {children}
    </ButtonPrimitive>
  )
})

export { Button, buttonVariants }
