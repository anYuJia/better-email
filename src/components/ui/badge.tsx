import { mergeProps } from "@base-ui/react/merge-props"
import { useRender } from "@base-ui/react/use-render"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/lib/utils"
import { controlMotion, focusRing, iconSlot, radiusPill } from "./contract"

const badgeVariants = cva(
  [
    "group/badge inline-flex w-fit shrink-0 items-center justify-center gap-1 overflow-hidden border border-transparent px-2 py-0.5 text-xs font-medium whitespace-nowrap select-none",
    radiusPill,
    controlMotion,
    focusRing,
    iconSlot,
    "aria-invalid:border-destructive aria-invalid:ring-destructive/20",
    "[&>svg]:size-[16px]",
  ].join(" "),
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground [a]:hover:bg-[var(--ui-accent-hover)]",
        secondary:
          "bg-secondary text-secondary-foreground [a]:hover:bg-[var(--ui-control-hover)]",
        destructive:
          "bg-destructive/10 text-destructive [a]:hover:bg-destructive/20",
        outline:
          "border-border text-foreground [a]:hover:bg-[var(--ui-control-hover)] [a]:hover:text-muted-foreground",
        ghost:
          "hover:bg-[var(--ui-control-hover)] hover:text-muted-foreground",
        link: "text-primary underline-offset-4 hover:underline",
      },
      size: {
        sm: "h-4 px-1.5 text-[length:var(--ui-font-size-aux)]",
        md: "h-5 px-2 text-xs",
        lg: "h-6 px-2.5 text-[length:var(--ui-font-size-secondary)]",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "md",
    },
  }
)

function Badge({
  className,
  variant = "default",
  size = "md",
  render,
  ...props
}: useRender.ComponentProps<"span"> &
  Omit<VariantProps<typeof badgeVariants>, "size"> & {
    size?: "sm" | "md" | "lg"
  }) {
  return useRender({
    defaultTagName: "span",
    props: mergeProps<"span">(
      {
        className: cn(badgeVariants({ variant, size }), className),
      },
      props
    ),
    render,
    state: {
      slot: "badge",
      variant,
      size,
    },
  })
}

export { Badge, badgeVariants }
