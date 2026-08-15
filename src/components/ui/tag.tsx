import * as React from "react"
import { cn } from "@/lib/utils"

type Tone = "neutral" | "success" | "warning" | "danger" | "info"

const toneText: Record<Tone, string> = {
  neutral: "text-gray-500",
  success: "text-emerald-600",
  warning: "text-amber-600",
  danger: "text-red-600",
  info: "text-blue-600",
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
        "inline-flex items-center border border-gray-300 rounded-sm px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap",
        toneText[tone],
        className
      )}
    >
      {children}
    </span>
  )
}
