import * as React from "react"
import { Input as InputPrimitive } from "@base-ui/react/input"
import { cn } from "@/lib/utils"
import {
  controlHeight,
  controlMotion,
  controlPadding,
  disabledState,
  focusRing,
  invalidState,
  radiusControl,
  type ControlSize,
} from "./contract"

type InputProps = Omit<React.ComponentProps<"input">, "size"> & {
  size?: ControlSize
}

const Input = React.forwardRef<HTMLInputElement, InputProps>(
  function Input({ className, type, size = "md", ...props }, ref) {
    return (
      <InputPrimitive
        ref={ref}
        type={type}
        data-slot="input"
        data-size={size}
        className={cn(
          "flex w-full min-w-0 border border-border bg-transparent py-1 text-base file:inline-flex file:h-6 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground md:text-sm",
          radiusControl,
          controlHeight[size],
          controlPadding[size],
          "hover:border-input",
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

export { Input }
