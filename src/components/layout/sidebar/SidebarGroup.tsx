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
    <div className="mt-4 first:mt-1">
      {!isCollapsed ? (
        isCollapsible ? (
          <button
            onClick={onToggle}
            className="gs-side-group w-full flex items-center justify-between px-2.5 mb-1 group/hdr transition-colors"
          >
            <span className="text-[11px] font-semibold select-none">
              {group.label}
            </span>
            <ChevronDown
              size={11}
              className={cn(
                'opacity-70 transition-transform duration-200',
                isGroupCollapsed && '-rotate-90',
              )}
            />
          </button>
        ) : (
          <div className="gs-side-group w-full flex items-center px-2.5 mb-1">
            <span className="text-[11px] font-semibold select-none">
              {group.label}
            </span>
          </div>
        )
      ) : (
        <div className="gs-side-sep h-px mx-2 mb-2" />
      )}

      {(!effectivelyCollapsed || isCollapsed) && (
        <div className="overflow-hidden space-y-px">
          {visibleItems.map(item => (
            <SidebarItem key={item.id} item={item} isCollapsed={isCollapsed} badgeCount={badges?.[item.id]} />
          ))}
        </div>
      )}
    </div>
  );
}
