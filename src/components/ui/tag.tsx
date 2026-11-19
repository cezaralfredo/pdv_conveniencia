import * as React from "react"
import { cn } from "@/lib/utils"

type Tone = "neutral" | "warning" | "info"

const toneText: Record<Tone, string> = {
  neutral: "bg-[#f4f3ef] text-stone-700",
  warning: "bg-amber-100 text-amber-800",
  info: "bg-blue-100 text-blue-800",
}

interface TagProps {
  children: React.ReactNode
  tone?: Tone
  className?: string
}

export function Tag({ children, tone = "neutral", className }: TagProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-extrabold whitespace-nowrap",
        toneText[tone],
        className
      )}
    >
      {children}
    </span>
  )
}
