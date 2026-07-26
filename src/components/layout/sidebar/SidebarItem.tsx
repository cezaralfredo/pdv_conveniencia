import type React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { cn } from '@/lib/utils';
import type { NavItem } from './sidebar.config';

type Props = {
  key?: React.Key;
  item: NavItem;
  isCollapsed: boolean;
  badgeCount?: number;
};

export function SidebarItem({ item, isCollapsed, badgeCount }: Props) {
  const location = useLocation();
  const isActive = location.pathname === item.path;
  const Icon = item.icon;

  const baseClass = cn(
    'group/item relative flex items-center rounded-xl transition-all duration-150 text-sm',
    'focus:outline-none focus-visible:ring-2 focus-visible:ring-mr-yellow/50',
    isCollapsed ? 'justify-center p-3' : 'gap-3 px-3 py-2.5',
    item.comingSoon
      ? 'opacity-45 cursor-not-allowed pointer-events-none'
      : isActive
        ? 'bg-gradient-to-r from-mr-yellow to-amber-300 text-gray-900 font-semibold shadow-md shadow-amber-400/20'
        : 'text-white/80 hover:text-white hover:bg-white/[0.11] hover:translate-x-0.5 cursor-pointer',
  );

  const tooltipEl = isCollapsed && (
    <div
      className={cn(
        'pointer-events-none absolute left-[calc(100%+10px)] top-1/2 -translate-y-1/2 z-50',
        'opacity-0 group-hover/item:opacity-100 transition-opacity duration-150',
        'flex items-center',
      )}
      aria-hidden
    >
      <div className="w-0 h-0 border-y-4 border-y-transparent border-r-4 border-r-gray-800" />
      <div className="bg-gray-800 text-white text-xs font-medium px-2.5 py-1.5 rounded-lg shadow-xl border border-white/10 whitespace-nowrap">
        {item.label}
        {item.comingSoon && <span className="ml-1 text-white/40">(em breve)</span>}
      </div>
    </div>
  );

  const hasBadge = !!badgeCount && badgeCount > 0;

  const content = (
    <>
      <span className="relative shrink-0">
        <Icon
          size={18}
          strokeWidth={isActive ? 2.5 : 2}
          className={cn('transition-colors', isActive ? 'text-gray-900' : 'opacity-80 group-hover/item:opacity-100')}
        />
        {hasBadge && isCollapsed && (
          <span className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-amber-400 ring-2 ring-mr-red" aria-hidden />
        )}
      </span>
      {!isCollapsed && (
        <span className="flex-1 leading-none truncate">{item.label}</span>
      )}
      {!isCollapsed && hasBadge && (
        <span className="ml-auto shrink-0 min-w-[18px] h-[18px] px-1 flex items-center justify-center text-[10px] font-bold bg-amber-400 text-gray-900 rounded-full">
          {badgeCount}
        </span>
      )}
      {!isCollapsed && item.comingSoon && (
        <span className="ml-auto shrink-0 text-[8px] font-bold bg-white/10 text-white/40 px-1.5 py-0.5 rounded-full uppercase tracking-wide">
          Breve
        </span>
      )}
      {tooltipEl}
    </>
  );

  if (item.comingSoon) {
    return <div className={baseClass} aria-disabled="true">{content}</div>;
  }

  if (item.external) {
    return (
      <a href={item.path} target="_blank" rel="noopener noreferrer" className={baseClass}>
        {content}
      </a>
    );
  }

  return (
    <Link
      to={item.path}
      onClick={(e) => {
        if (location.pathname === item.path) {
          e.preventDefault();
          window.location.href = item.path;
        }
      }}
      className={baseClass}
    >
      {content}
    </Link>
  );
}
