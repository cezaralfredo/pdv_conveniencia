import * as React from "react"
import { Slot } from "@radix-ui/react-slot"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

const buttonVariants = cva(
  // Visual "balcão": grafite como ação principal, âmbar como destaque,
  // contorno com borda quente e foco âmbar.
  "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-xl text-sm font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 focus-visible:ring-offset-1 disabled:pointer-events-none disabled:opacity-50",
  {
    variants: {
      variant: {
        default: "bg-zinc-900 text-stone-50 hover:bg-zinc-700",
        destructive:
          "bg-red-600 text-white hover:bg-red-700",
        outline:
          "border border-[#d6d3cc] bg-white text-zinc-800 hover:bg-[#f4f3ef] hover:text-zinc-900",
        secondary:
          "bg-amber-500 text-zinc-900 hover:bg-amber-400",
        ghost: "text-zinc-700 hover:bg-[#f0eee9] hover:text-zinc-900",
        link: "text-zinc-900 underline underline-offset-4 hover:text-amber-700",
      },
      size: {
        default: "h-10 px-4 py-2",
        sm: "h-9 px-3",
        lg: "h-11 px-8",
        icon: "h-10 w-10",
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
        ref={ref}
        {...props}
      />
    )
  }
)
Button.displayName = "Button"

export { Button, buttonVariants }
