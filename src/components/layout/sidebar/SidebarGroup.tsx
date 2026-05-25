import type React from 'react';
import { ChevronDown } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { cn } from '@/lib/utils';
import { hasPermission } from '@/store/data';
import { SidebarItem } from './SidebarItem';
import type { NavGroup } from './sidebar.config';

type Props = {
  key?: React.Key;
  group: NavGroup;
  isCollapsed: boolean;
  isGroupCollapsed: boolean;
  onToggle: () => void;
};

export function SidebarGroup({ group, isCollapsed, isGroupCollapsed, onToggle }: Props) {
  const visibleItems = group.items.filter(item => hasPermission(item.permission));
  if (visibleItems.length === 0) return null;

  return (
    <div className="mt-5 first:mt-2">
      {!isCollapsed ? (
        <button
          onClick={onToggle}
          className="w-full flex items-center justify-between px-3 mb-1 group/hdr"
        >
          <span className="text-[9px] font-bold uppercase tracking-[0.2em] text-white/45 group-hover/hdr:text-white/65 transition-colors select-none">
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
        <div className="h-px bg-white/[0.12] mx-2 mb-2" />
      )}

      <AnimatePresence initial={false}>
        {(!isGroupCollapsed || isCollapsed) && (
          <motion.div
            key={`${group.id}-items`}
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.18, ease: 'easeInOut' }}
            className="overflow-hidden space-y-0.5"
          >
            {visibleItems.map(item => (
              <SidebarItem key={item.id} item={item} isCollapsed={isCollapsed} />
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
