import * as React from "react"
import { cn } from "@/lib/utils"

interface SectionHeaderProps {
  label: string
  icon?: React.ReactNode
  className?: string
}

export function SectionHeader({ label, icon, className }: SectionHeaderProps) {
  return (
    <div className={cn("flex items-center gap-1.5 border-b border-[#e7e5df] pb-2", className)}>
      {icon && <span className="text-gray-400 shrink-0 [&_svg]:w-3.5 [&_svg]:h-3.5">{icon}</span>}
      <p className="text-[11px] font-extrabold uppercase tracking-[0.05em] text-stone-600">{label}</p>
    </div>
  )
}
