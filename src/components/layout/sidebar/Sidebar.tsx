import { memo } from 'react';
import { ChevronLeft, ChevronRight, Beer, LogOut } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { CompanySettings } from '@/store/data';
import { SidebarGroup } from './SidebarGroup';
import { SIDEBAR_GROUPS } from './sidebar.config';
import { getDesktopAppVersion } from '@/lib/desktopOffline';

declare const __APP_VERSION__: string;
declare const __APP_BUILD_ID__: string;

// Versão do app instalado no computador (null no navegador)
const DESKTOP_APP_VERSION = getDesktopAppVersion();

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
        'gs-side hidden md:flex flex-col z-20',
        'transition-[width] duration-300 ease-in-out overflow-hidden shrink-0',
        isSidebarCollapsed ? 'w-16' : 'w-60',
      )}
    >
      {/* Header */}
      <div
        className={cn(
          'flex items-center shrink-0 h-[64px]',
          isSidebarCollapsed ? 'justify-center px-0' : 'gap-3 px-4',
        )}
      >
        {isSidebarCollapsed ? (
          <button
            onClick={onToggleSidebar}
            className="gs-side-icon-btn p-2.5 rounded-xl transition-all"
            title="Expandir menu"
          >
            <ChevronRight size={18} />
          </button>
        ) : (
          <>
            <div className="w-9 h-9 rounded-[10px] shrink-0 overflow-hidden shadow-[0_1px_3px_rgba(0,0,0,0.18)]">
              {companySettings?.logoUrl ? (
                <img src={companySettings.logoUrl} alt="Logo" className="w-full h-full object-cover" />
              ) : (
                <div className="w-full h-full bg-mr-yellow flex items-center justify-center">
                  <Beer className="w-5 h-5 text-mr-red" />
                </div>
              )}
            </div>
            <div className="gs-side-brand flex-1 min-w-0">
              <b className="block text-[15px] font-semibold leading-tight tracking-[-0.02em] truncate">
                {companySettings?.name || 'MR Bebidas'}
              </b>
              <small className="block text-[11.5px] font-medium truncate">
                Painel da loja
              </small>
            </div>
            <button
              onClick={onToggleSidebar}
              className="gs-side-icon-btn shrink-0 p-1.5 rounded-lg transition-all"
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
          isSidebarCollapsed ? 'px-2' : 'px-3',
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
          'gs-side-foot shrink-0',
          isSidebarCollapsed ? 'p-1.5' : 'px-2.5 pt-3 pb-2.5',
        )}
      >
        {!isSidebarCollapsed && (
          <div className="gs-side-version px-3 pb-2.5 leading-5">
            <div className="text-[10px]">
              <span className="font-medium">Site v{__APP_VERSION__}</span>
              {DESKTOP_APP_VERSION && <>{' · '}<span className="font-medium">App v{DESKTOP_APP_VERSION}</span></>}
            </div>
            <div className="text-[10px] truncate">Build {__APP_BUILD_ID__}</div>
            <div className="text-[10px] truncate">{buildGeneratedAt}</div>
          </div>
        )}
        <button
          onClick={onLogout}
          title={isSidebarCollapsed ? 'Sair do Sistema' : undefined}
          className={cn(
            'gs-side-logout flex items-center w-full rounded-[9px] py-2 transition-all duration-150',
            isSidebarCollapsed ? 'justify-center px-0' : 'gap-3 px-3',
          )}
        >
          <LogOut size={18} strokeWidth={1.75} className="shrink-0" />
          {!isSidebarCollapsed && (
            <span className="text-sm font-medium">Sair do Sistema</span>
          )}
        </button>
      </div>
    </aside>
  );
});
