import * as React from "react"
import { cn } from "@/lib/utils"

interface SectionHeaderProps {
  label: string
  icon?: React.ReactNode
  className?: string
}

export function SectionHeader({ label, icon, className }: SectionHeaderProps) {
  return (
    <div className={cn("flex items-center gap-1.5 border-b border-gray-200 pb-2", className)}>
      {icon && <span className="text-gray-400 shrink-0 [&_svg]:w-3.5 [&_svg]:h-3.5">{icon}</span>}
      <p className="text-xs font-medium text-gray-500">{label}</p>
    </div>
  )
}
