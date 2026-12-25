"use client"

import { Switch as SwitchPrimitive } from "@base-ui/react/switch"
import { cn } from "@/lib/utils"
import { controlMotion, disabledState, focusRing, radiusPill } from "./contract"

type SwitchTier = "sm" | "default" | "lg"
export type SwitchSize = SwitchTier | "md"

const trackSize: Record<SwitchTier, string> = {
  sm: "h-3.5 w-6",
  default: "h-5 w-9",
  lg: "h-6 w-11",
}

const thumbSize: Record<SwitchTier, string> = {
  sm: "group-data-[size=sm]/switch:size-3",
  default: "group-data-[size=default]/switch:size-4",
  lg: "group-data-[size=lg]/switch:size-5",
}

// Thumb travel is derived from the track, thumb and the shared 2px inset so
// every tier keeps symmetric padding in unchecked / indeterminate / checked.
const thumbTravel =
  "group-data-[size=default]/switch:data-unchecked:translate-x-[2px] group-data-[size=default]/switch:data-[indeterminate=true]:translate-x-[10px] group-data-[size=default]/switch:data-checked:translate-x-[18px] " +
  "group-data-[size=sm]/switch:data-unchecked:translate-x-[2px] group-data-[size=sm]/switch:data-[indeterminate=true]:translate-x-[6px] group-data-[size=sm]/switch:data-checked:translate-x-[10px] " +
  "group-data-[size=lg]/switch:data-unchecked:translate-x-[2px] group-data-[size=lg]/switch:data-[indeterminate=true]:translate-x-[12px] group-data-[size=lg]/switch:data-checked:translate-x-[22px]"

function Switch({
  className,
  size = "default",
  ...props
}: SwitchPrimitive.Root.Props & {
  size?: SwitchSize
}) {
  const tier: SwitchTier = size === "sm" || size === "lg" ? size : "default"
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      data-size={tier}
      className={cn(
        "peer group/switch relative inline-flex shrink-0 cursor-pointer items-center border-0 bg-[var(--ui-border-strong)] p-0 select-none after:absolute after:-inset-x-2 after:-inset-y-3 after:content-['']",
        radiusPill,
        trackSize[tier],
        controlMotion,
        focusRing,
        disabledState,
        "data-checked:bg-primary data-checked:hover:bg-[var(--ui-accent-hover)] data-checked:active:bg-[var(--ui-accent-pressed)]",
        "data-unchecked:hover:bg-[color-mix(in_oklch,var(--ui-border-strong)_86%,var(--ui-text))]",
        "data-[indeterminate=true]:bg-[var(--ui-accent-soft)] data-[indeterminate=true]:hover:bg-[var(--ui-accent-soft)] data-[indeterminate=true]:active:bg-[var(--ui-accent-soft)]",
        "data-readonly:cursor-default",
        className
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className={cn(
          "pointer-events-none block rounded-full bg-[var(--ui-surface)] shadow-[0_1px_2px_oklch(0.2_0.02_var(--primitive-hue-neutral)/0.18)] ring-0",
          "transition-transform duration-[var(--ui-motion-fast)] ease-[var(--ui-ease-standard)] motion-reduce:transition-none",
          "group-active/switch:scale-[0.94]",
          thumbSize[tier],
          thumbTravel
        )}
      />
    </SwitchPrimitive.Root>
  )
}

export { Switch }
