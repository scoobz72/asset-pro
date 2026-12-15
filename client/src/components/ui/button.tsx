import * as React from "react"
import { Slot } from "@radix-ui/react-slot"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

/**
 * CMMSHub buttons (style C): crisp rounded corners, with a soft shadow on solid buttons, a clear hover,
 * a slight press, and an orange focus ring for keyboard users.
 */
const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg text-sm font-semibold select-none " +
  "transition-[background-color,border-color,color,box-shadow,transform] duration-150 active:translate-y-px " +
  "focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40 " +
  "disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        /** Main action: navy (orange in dark mode). */
        default:
          "bg-primary text-primary-foreground border border-primary shadow-[0_2px_6px_-1px_hsl(var(--primary)/0.35)] hover:bg-primary/90 hover:shadow-[0_4px_12px_-2px_hsl(var(--primary)/0.4)]",
        /** Stand-out action in the CMMSHub orange, e.g. "Raise request". */
        brand:
          "bg-brand text-brand-foreground border border-brand shadow-[0_2px_6px_-1px_hsl(var(--brand)/0.45)] hover:brightness-[1.04] hover:shadow-[0_4px_12px_-2px_hsl(var(--brand)/0.5)]",
        destructive:
          "bg-destructive text-destructive-foreground border border-destructive shadow-[0_2px_6px_-1px_hsl(var(--destructive)/0.35)] hover:bg-destructive/90",
        outline:
          "border border-input bg-card text-foreground shadow-[0_1px_2px_rgba(16,24,40,0.05)] hover:bg-accent hover:text-accent-foreground hover:border-primary/25",
        secondary:
          "border border-transparent bg-secondary text-secondary-foreground hover:bg-secondary/70",
        ghost: "border border-transparent hover:bg-accent hover:text-accent-foreground",
        link: "text-primary underline-offset-4 hover:underline dark:text-brand",
      },
      size: {
        default: "min-h-9 px-4 py-2",
        sm: "min-h-8 rounded-md px-3 text-xs",
        lg: "min-h-11 px-6 text-base",
        icon: "h-9 w-9",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button"
    return (
      <Comp
        className={cn(buttonVariants({ variant, size, className }))}
        data-variant={variant ?? "default"}
        ref={ref}
        {...props}
      />
    )
  }
)
Button.displayName = "Button"

export { Button, buttonVariants }
