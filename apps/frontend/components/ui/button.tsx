import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { Slot } from "radix-ui"

import { Loader2 } from "lucide-react"

import { cn } from "@/lib/utils"

// Thin typed wrapper over the `.btn` family in globals.css, so a <Button> and a
// hand-written `className="btn btn-primary"` are guaranteed to look identical.
const buttonVariants = cva("btn", {
  variants: {
    variant: {
      default: "btn-primary",
      primary: "btn-primary",
      outline: "btn-secondary",
      secondary: "btn-secondary",
      ghost: "btn-ghost",
      destructive: "btn-danger",
      link: "h-auto px-0 text-brand underline-offset-4 shadow-none hover:underline active:scale-100",
    },
    size: {
      default: "",
      xs: "btn-sm h-7 px-2 text-2xs",
      sm: "btn-sm",
      lg: "btn-lg",
      icon: "btn-icon",
      "icon-xs": "btn-icon h-7 w-7",
      "icon-sm": "btn-icon btn-sm",
      "icon-lg": "btn-icon h-10 w-10",
    },
  },
  defaultVariants: {
    variant: "default",
    size: "default",
  },
})

function Button({
  className,
  variant = "default",
  size = "default",
  asChild = false,
  loading = false,
  disabled,
  children,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean
    /** Shows a spinner, keeps the width, and ignores presses until it settles. */
    loading?: boolean
  }) {
  const Comp = asChild ? Slot.Root : "button"

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      data-loading={loading || undefined}
      aria-busy={loading || undefined}
      disabled={disabled || loading}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    >
      {asChild ? children : (
        <>
          {loading && <Loader2 className="btn-spinner animate-spin" aria-hidden="true" />}
          {children}
        </>
      )}
    </Comp>
  )
}

export { Button, buttonVariants }
