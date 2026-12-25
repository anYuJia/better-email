import * as React from "react"
import { cn } from "@/lib/utils"
import {
  controlMotion,
  disabledState,
  focusRing,
  invalidState,
  radiusControl,
  type ControlSize,
} from "./contract"

const textareaSize: Record<ControlSize, string> = {
  sm: "min-h-12 px-2 py-1.5 text-[length:var(--ui-font-size-secondary)]",
  md: "min-h-16 px-[var(--ui-control-padding-inline)] py-2 text-base md:text-sm",
  lg: "min-h-20 px-3 py-2.5 text-base md:text-sm",
}

type TextareaProps = React.ComponentProps<"textarea"> & {
  size?: ControlSize
}

const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  function Textarea({ className, size = "md", ...props }, ref) {
    return (
      <textarea
        ref={ref}
        data-slot="textarea"
        data-size={size}
        className={cn(
          "flex field-sizing-content w-full border border-border bg-transparent placeholder:text-muted-foreground hover:border-input",
          radiusControl,
          textareaSize[size],
          controlMotion,
          focusRing,
          disabledState,
          invalidState,
          "disabled:bg-muted aria-invalid:border-destructive",
          className
        )}
        {...props}
      />
    )
  }
)

export { Textarea }
