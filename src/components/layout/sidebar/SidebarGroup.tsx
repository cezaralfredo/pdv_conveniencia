import type React from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { hasPermission, getCompanySettings } from '@/store/data';
import { SidebarItem } from './SidebarItem';
import type { NavGroup } from './sidebar.config';

type Props = {
  key?: React.Key;
  group: NavGroup;
  isCollapsed: boolean;
  isGroupCollapsed: boolean;
  onToggle: () => void;
  badges?: Record<string, number>;
};

export function SidebarGroup({ group, isCollapsed, isGroupCollapsed, onToggle, badges }: Props) {
  // PDV 2 pode ser desligado em Configurações → Sistema.
  const pdv2Enabled = getCompanySettings().pdv2Enabled !== false;
  const visibleItems = group.items.filter(item =>
    hasPermission(item.permission) && (item.id !== 'pdv2' || pdv2Enabled)
  );
  if (visibleItems.length === 0) return null;

  const isCollapsible = group.collapsible !== false;
  const effectivelyCollapsed = isCollapsible && isGroupCollapsed;

  return (
    <div className="mt-5 first:mt-2">
      {!isCollapsed ? (
        isCollapsible ? (
          <button
            onClick={onToggle}
            className="w-full flex items-center justify-between px-3 mb-1 group/hdr"
          >
            <span className="text-[9px] font-medium uppercase tracking-[0.12em] text-white/45 group-hover/hdr:text-white/65 transition-colors select-none">
              {group.label}
            </span>
            <ChevronDown
              size={11}
              className={cn(
                'text-white/35 group-hover/hdr:text-white/60 transition-transform duration-200',
                isGroupCollapsed && '-rotate-90',
              )}
            />
          </button>
        ) : (
          <div className="w-full flex items-center px-3 mb-1">
            <span className="text-[9px] font-bold uppercase tracking-[0.2em] text-white/45 select-none">
              {group.label}
            </span>
          </div>
        )
      ) : (
        <div className="h-px bg-white/[0.12] mx-2 mb-2" />
      )}

      {(!effectivelyCollapsed || isCollapsed) && (
        <div className="overflow-hidden space-y-0.5">
          {visibleItems.map(item => (
            <SidebarItem key={item.id} item={item} isCollapsed={isCollapsed} badgeCount={badges?.[item.id]} />
          ))}
        </div>
      )}
    </div>
  );
}
