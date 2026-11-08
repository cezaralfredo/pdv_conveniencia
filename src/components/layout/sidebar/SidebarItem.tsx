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
    'gs-nav group/item relative flex items-center rounded-[9px] transition-colors duration-150 text-[14px] font-medium',
    'focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/50',
    isCollapsed ? 'justify-center p-2.5' : 'gap-3 px-2.5 py-[7px]',
    item.comingSoon
      ? 'opacity-45 cursor-not-allowed pointer-events-none'
      : isActive
        ? 'is-active'
        : 'cursor-pointer',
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
      <div className="gs-tooltip text-xs font-medium px-2.5 py-1.5 rounded-lg whitespace-nowrap">
        {item.label}
        {item.comingSoon && <span className="ml-1 opacity-60">(em breve)</span>}
      </div>
    </div>
  );

  const hasBadge = !!badgeCount && badgeCount > 0;

  const content = (
    <>
      <span className="relative shrink-0">
        <Icon
          size={18}
          strokeWidth={1.75}
          className="transition-colors"
        />
        {hasBadge && isCollapsed && (
          <span className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-[var(--gs-accent)] ring-2 ring-[var(--gs-bg)]" aria-hidden />
        )}
      </span>
      {!isCollapsed && (
        <span className="flex-1 leading-none truncate">{item.label}</span>
      )}
      {!isCollapsed && hasBadge && (
        <span className="ml-auto shrink-0 min-w-[18px] h-[18px] px-1 flex items-center justify-center text-[10px] font-bold bg-[var(--gs-accent)] text-white rounded-full">
          {badgeCount}
        </span>
      )}
      {!isCollapsed && item.comingSoon && (
        <span className="ml-auto shrink-0 text-[9px] font-semibold bg-[var(--gs-fill)] text-[var(--gs-ink-3)] px-1.5 py-0.5 rounded-full">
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
