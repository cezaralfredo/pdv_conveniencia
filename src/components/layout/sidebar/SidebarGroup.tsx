import type React from 'react';
import { hasPermission } from '@/store/data';
import { SidebarItem } from './SidebarItem';
import type { NavGroup } from './sidebar.config';

type Props = {
  key?: React.Key;
  group: NavGroup;
  isCollapsed: boolean;
  badges?: Record<string, number>;
};

export function SidebarGroup({ group, isCollapsed, badges }: Props) {
  const visibleItems = group.items.filter(item => hasPermission(item.permission));
  if (visibleItems.length === 0) return null;

  return (
    <div className="mt-4 first:mt-1">
      {!isCollapsed ? (
        <div className="gs-side-group w-full flex items-center px-2.5 mb-1">
          <span className="text-[11px] font-semibold select-none">
            {group.label}
          </span>
        </div>
      ) : (
        <div className="gs-side-sep h-px mx-2 mb-2" />
      )}

      <div className="overflow-hidden space-y-px">
        {visibleItems.map(item => (
          <SidebarItem key={item.id} item={item} isCollapsed={isCollapsed} badgeCount={badges?.[item.id]} />
        ))}
      </div>
    </div>
  );
}
