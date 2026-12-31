"use client"

import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { Toggle as TogglePrimitive } from "radix-ui"

import { cn } from "@/lib/utils"

const toggleVariants = cva(
  "inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 rounded-md border border-transparent font-sans whitespace-nowrap outline-none transition-[color,background-color,border-color,box-shadow] focus-visible:border-ring focus-visible:shadow-[0_0_0_2px_var(--p-pri-soft)] disabled:cursor-not-allowed disabled:opacity-40 hover:not-disabled:border-line hover:not-disabled:bg-soft data-[state=on]:border-pri data-[state=on]:bg-pri-soft data-[state=on]:text-pri-deep [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "bg-transparent",
        outline: "border-line bg-bg",
      },
      size: {
        default: "h-8 min-w-8 px-2 text-[12.5px]",
        sm: "h-[26px] min-w-[26px] rounded-[6px] px-[7px] text-[12px] leading-none",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

function Toggle({
  className,
  variant,
  size,
  ...props
}: React.ComponentProps<typeof TogglePrimitive.Root> &
  VariantProps<typeof toggleVariants>) {
  return (
    <TogglePrimitive.Root
      data-slot="toggle"
      className={cn(toggleVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Toggle, toggleVariants }
