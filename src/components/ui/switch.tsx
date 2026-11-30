"use client"

import * as React from "react"
import * as SwitchPrimitive from "@radix-ui/react-switch"

import { cn } from "@/lib/utils"

/**
 * 极简 iOS 风格开关
 * 选中态使用莫奈主强调色
 */
function Switch({
  className,
  ...props
}: React.ComponentProps<typeof SwitchPrimitive.Root>) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      className={cn(
        "peer inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full p-0.5 outline-none transition-colors [transition-duration:var(--motion-base)] [transition-timing-function:var(--motion-ease-enter)]",
        "focus-visible:ring-[3px] focus-visible:ring-accent/30",
        "data-[state=checked]:bg-accent data-[state=unchecked]:bg-black/[0.14] disabled:cursor-not-allowed disabled:opacity-50",
        className
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className={cn(
          "pointer-events-none block size-5 rounded-full bg-white shadow-[0_1px_3px_rgba(20,18,35,0.3)]",
          "transition-transform [transition-duration:var(--motion-base)] [transition-timing-function:var(--motion-ease-enter)]",
          "data-[state=checked]:translate-x-5 data-[state=unchecked]:translate-x-0"
        )}
      />
    </SwitchPrimitive.Root>
  )
}

export { Switch }
