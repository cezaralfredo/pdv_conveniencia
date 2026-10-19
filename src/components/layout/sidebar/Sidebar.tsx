import { memo } from 'react';
import { ChevronLeft, ChevronRight, Beer, LogOut } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { CompanySettings } from '@/store/data';
import { SidebarGroup } from './SidebarGroup';
import { SIDEBAR_GROUPS } from './sidebar.config';

declare const __APP_VERSION__: string;
declare const __APP_BUILD_ID__: string;

type Props = {
  companySettings: CompanySettings;
  isSidebarCollapsed: boolean;
  onToggleSidebar: () => void;
  collapsedGroups: string[];
  onToggleGroup: (groupId: string) => void;
  onLogout: () => void;
  buildGeneratedAt: string;
  badges?: Record<string, number>;
};

export const Sidebar = memo(function Sidebar({
  companySettings,
  isSidebarCollapsed,
  onToggleSidebar,
  collapsedGroups,
  onToggleGroup,
  onLogout,
  buildGeneratedAt,
  badges,
}: Props) {
  return (
    <aside
      className={cn(
        'hidden md:flex flex-col text-white shadow-2xl z-20',
        'bg-gradient-to-b from-mr-red to-black',
        'border-r border-white/[0.05]',
        'transition-[width] duration-300 ease-in-out overflow-hidden shrink-0 app-sidebar',
        isSidebarCollapsed ? 'w-16' : 'w-64',
      )}
    >
      {/* Header */}
      <div
        className={cn(
          'flex items-center shrink-0 border-b border-white/[0.06] h-[60px]',
          isSidebarCollapsed ? 'justify-center px-0' : 'gap-3 px-4',
        )}
      >
        {isSidebarCollapsed ? (
          <button
            onClick={onToggleSidebar}
            className="p-2.5 rounded-xl hover:bg-white/10 text-white/45 hover:text-white transition-all"
            title="Expandir menu"
          >
            <ChevronRight size={18} />
          </button>
        ) : (
          <>
            <div className="w-9 h-9 rounded-lg shrink-0 overflow-hidden ring-1 ring-white/10 shadow-md">
              {companySettings?.logoUrl ? (
                <img src={companySettings.logoUrl} alt="Logo" className="w-full h-full object-cover" />
              ) : (
                <div className="w-full h-full bg-mr-yellow flex items-center justify-center">
                  <Beer className="w-5 h-5 text-mr-red" />
                </div>
              )}
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold text-white leading-tight truncate">
                {companySettings?.name || 'MR Bebidas'}
              </p>
              <p className="text-[9px] font-medium text-mr-yellow/70 uppercase tracking-[0.1em] truncate">
                {companySettings?.subtitle || 'Distribuidora'}
              </p>
            </div>
            <button
              onClick={onToggleSidebar}
              className="shrink-0 p-1.5 rounded-lg hover:bg-white/10 text-white/30 hover:text-white transition-all"
              title="Recolher menu"
            >
              <ChevronLeft size={15} />
            </button>
          </>
        )}
      </div>

      {/* Navigation */}
      <nav
        className={cn(
          'flex-1 overflow-y-auto pb-3 custom-scrollbar',
          isSidebarCollapsed ? 'px-1.5' : 'px-2.5',
        )}
      >
        {SIDEBAR_GROUPS.map(group => (
          <SidebarGroup
            key={group.id}
            group={group}
            isCollapsed={isSidebarCollapsed}
            isGroupCollapsed={collapsedGroups.includes(group.id)}
            onToggle={() => onToggleGroup(group.id)}
            badges={badges}
          />
        ))}
      </nav>

      {/* Footer */}
      <div
        className={cn(
          'shrink-0 border-t border-white/[0.06]',
          isSidebarCollapsed ? 'p-1.5' : 'px-2.5 pt-3 pb-2.5',
        )}
      >
        {!isSidebarCollapsed && (
          <div className="px-3 pb-2.5 leading-5 text-white/20">
            <div className="text-[10px]">
              <span className="text-white/35 font-medium">v{__APP_VERSION__}</span>
              {' · '}
              <span>Build {__APP_BUILD_ID__}</span>
            </div>
            <div className="text-[10px] truncate">{buildGeneratedAt}</div>
          </div>
        )}
        <button
          onClick={onLogout}
          title={isSidebarCollapsed ? 'Sair do Sistema' : undefined}
          className={cn(
            'flex items-center w-full rounded-xl py-2.5 transition-all duration-150',
            'text-white/35 hover:text-red-400 hover:bg-red-500/[0.08]',
            isSidebarCollapsed ? 'justify-center px-0' : 'gap-3 px-3',
          )}
        >
          <LogOut size={18} strokeWidth={2} className="shrink-0" />
          {!isSidebarCollapsed && (
            <span className="text-sm font-medium">Sair do Sistema</span>
          )}
        </button>
      </div>
    </aside>
  );
});
