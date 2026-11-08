import { Outlet, Link, useLocation } from 'react-router-dom';
import {
  LayoutDashboard, ShoppingCart, ShoppingBag, Wallet,
  MoreHorizontal, ChevronDown, X, Beer, Lock, LogOut, Sun, Moon, Monitor,
} from 'lucide-react';
import { getThemePref, setThemePref, type ThemePref } from '@/lib/theme';
import { cn } from '@/lib/utils';
import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  getCompanySettings, saveCompanySettings, CompanySettings, hasPermission, getRoles,
  getCurrentUser, clearSession, apiFetch, isInitialSyncComplete, getOrders,
} from '@/store/data';
import { toast } from 'sonner';
import type { Permission, User } from '@/store/data';
import { ChangePasswordModal } from './ChangePasswordModal';
import { Sidebar } from './layout/sidebar/Sidebar';
import { SIDEBAR_GROUPS } from './layout/sidebar/sidebar.config';
import { useDataSync } from '@/hooks/useDataSync';

export default function Layout() {
  const location = useLocation();
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [companySettings, setCompanySettings] = useState<CompanySettings>({ name: 'MR Bebidas', cnpj: '', phone: '', address: '' });
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [userRoleName, setUserRoleName] = useState('');
  const [isUserMenuOpen, setIsUserMenuOpen] = useState(false);
  const [isChangePasswordOpen, setIsChangePasswordOpen] = useState(false);
  const [syncDone, setSyncDone] = useState(isInitialSyncComplete());
  const [awaitingConfirmationCount, setAwaitingConfirmationCount] = useState(
    () => getOrders().filter(o => o.status === 'awaiting_confirmation').length,
  );
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(
    () => typeof window !== 'undefined' && window.innerWidth < 1280,
  );
  const [isTogglingCatalog, setIsTogglingCatalog] = useState(false);
  // Stores group IDs that are currently collapsed (groups default to open)
  const [collapsedGroups, setCollapsedGroups] = useState<string[]>([]);
  const sidebarPrefsLoaded = useRef(false);
  const isSidebarCollapsedRef = useRef(isSidebarCollapsed);
  isSidebarCollapsedRef.current = isSidebarCollapsed;
  const collapsedGroupsRef = useRef(collapsedGroups);
  collapsedGroupsRef.current = collapsedGroups;

  const buildGeneratedAt = (() => {
    try {
      // @ts-ignore
      return new Date(__APP_BUILD_TIME__).toLocaleString('pt-BR');
    } catch {
      return new Date().toLocaleString('pt-BR');
    }
  })();

  const saveUserSettings = useCallback(async (collapsed: boolean, groups: string[]) => {
    const user = getCurrentUser();
    if (!user) return;
    try {
      await apiFetch(`/api/user-settings/${user.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sidebarCollapsed: collapsed, sidebarExpandedMenus: groups }),
      });
    } catch (e) {
      console.error('Erro ao salvar preferências:', e);
    }
  }, []);

  const toggleGroupCollapse = useCallback((groupId: string) => {
    setCollapsedGroups(prev => {
      const next = prev.includes(groupId)
        ? prev.filter(id => id !== groupId)
        : [...prev, groupId];
      saveUserSettings(isSidebarCollapsedRef.current, next);
      return next;
    });
  }, [saveUserSettings]);

  const toggleSidebar = useCallback(() => {
    setIsSidebarCollapsed(prev => {
      const next = !prev;
      saveUserSettings(next, collapsedGroupsRef.current);
      return next;
    });
  }, [saveUserSettings]);

  useEffect(() => {
    const loadSettings = () => setCompanySettings(getCompanySettings());
    const loadUser = () => {
      const user = getCurrentUser();
      if (user) {
        setCurrentUser(user);
        const roles = getRoles();
        const role = roles.find(r => r.id === user.roleId);
        setUserRoleName(role?.name || 'Sem Perfil');
        if (!sidebarPrefsLoaded.current && user.settings) {
          const isCompact = typeof window !== 'undefined' && window.innerWidth < 1280;
          setIsSidebarCollapsed(user.settings.sidebarCollapsed !== undefined ? user.settings.sidebarCollapsed : isCompact);
          setCollapsedGroups(user.settings.sidebarExpandedMenus || []);
        } else if (!sidebarPrefsLoaded.current) {
          if (typeof window !== 'undefined' && window.innerWidth < 1280) {
            setIsSidebarCollapsed(true);
          }
        }
        sidebarPrefsLoaded.current = true;
      }
    };

    loadSettings();
    loadUser();

    // Auto-recolhe a barra ao redimensionar abaixo de 1280px se não houver preferência explícita
    const handleWindowResize = () => {
      if (window.innerWidth < 1280 && !sidebarPrefsLoaded.current) {
        setIsSidebarCollapsed(true);
      }
    };
    window.addEventListener('resize', handleWindowResize);

    const onSyncDone = () => setSyncDone(true);

    window.addEventListener('companySettingsUpdated', loadSettings);
    window.addEventListener('settingsUpdated', loadSettings);
    window.addEventListener('rolesUpdated', loadUser);
    window.addEventListener('initialSyncComplete', onSyncDone);
    return () => {
      window.removeEventListener('companySettingsUpdated', loadSettings);
      window.removeEventListener('settingsUpdated', loadSettings);
      window.removeEventListener('rolesUpdated', loadUser);
      window.removeEventListener('initialSyncComplete', onSyncDone);
      window.removeEventListener('resize', handleWindowResize);
    };
  }, []);

  const toggleCatalog = async () => {
    if (isTogglingCatalog) return;
    setIsTogglingCatalog(true);
    const current = getCompanySettings();
    const nextOnline = current.catalogOnline === false ? true : false;
    try {
      await saveCompanySettings({ ...current, catalogOnline: nextOnline });
      setCompanySettings({ ...current, catalogOnline: nextOnline });
      toast.success(nextOnline ? 'Catálogo ativado — pedidos liberados!' : 'Catálogo desativado — somente visualização.');
    } catch {
      toast.error('Erro ao alterar status do catálogo.');
    } finally {
      setIsTogglingCatalog(false);
    }
  };

  // Pedidos pré-finalizados aguardando o operador voltar com o troco/confirmar
  // a maquininha — badge amarelo no menu pra não ficarem esquecidos.
  useDataSync(['ordersUpdated'], () => {
    setAwaitingConfirmationCount(getOrders().filter(o => o.status === 'awaiting_confirmation').length);
  });

  const handleLogout = useCallback(async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch (e) {
      console.error('Erro ao fazer logout:', e);
    }
    clearSession();
    window.location.href = '/login';
  }, []);

  // Flat list for mobile menu and topbar title — excludes coming-soon items
  const allNavItems = useMemo(() =>
    SIDEBAR_GROUPS.flatMap(g =>
      g.items.filter(item =>
        !item.comingSoon && hasPermission(item.permission) &&
        // PDV 2 pode ser desligado em Configurações → Sistema
        (item.id !== 'pdv2' || companySettings?.pdv2Enabled !== false),
      ),
    ),
  [currentUser, companySettings?.pdv2Enabled]);

  // Título do topo: o item do menu com o endereço MAIS específico que bate
  // com a página. Antes pegava o primeiro que batia — e "/painel" (Início)
  // bate com qualquer página, então o topo dizia "Início" em todas.
  const pageInfo = useMemo(() => {
    const path = location.pathname;
    let best: { group: string; label: string; path: string } | null = null;
    for (const g of SIDEBAR_GROUPS) {
      for (const item of g.items) {
        if (item.comingSoon || item.external) continue;
        if (path === item.path || path.startsWith(item.path + '/')) {
          if (!best || item.path.length > best.path.length) best = { group: g.label, label: item.label, path: item.path };
        }
      }
    }
    if (!best) return { group: '', label: companySettings?.name || 'Geladão Sul', detail: '' };
    // Subpáginas conhecidas (ex.: cadastro de produto)
    const rest = path.slice(best.path.length);
    const detail = best.path === '/painel/produtos' && rest
      ? (rest.startsWith('/novo') ? 'Novo produto' : rest.startsWith('/etiquetas') ? 'Etiquetas' : 'Editar produto')
      : '';
    return { group: best.group, label: best.label, detail };
  }, [location.pathname, companySettings?.name]);
  const pageTitle = pageInfo.detail || pageInfo.label;

  // PDV em tela cheia no desktop: some com a sidebar e o topbar (que só
  // repetiam navegação que o operador não usa durante a venda) pra
  // aproveitar toda a largura/altura. A própria página do PDV mostra um
  // botão "Sair do PDV" no lugar do que a sidebar/topbar faziam. Só afeta
  // md+ (a sidebar já é `hidden md:flex`; no mobile o PDV usa o carrinho
  // flutuante por cima do menu inferior normal, sem mudança aqui).
  const isPdvRoute = location.pathname.startsWith('/painel/pdv');

  // Cadastro/edição de produto (mobile): a página tem sua própria barra
  // fixa de ações (Cancelar/Salvar Produto) grudada embaixo. Empilhar
  // z-index por cima do menu inferior escondia os botões atrás do FAB
  // do carrinho (que flutua acima da barra do menu com -mt-10) — sempre
  // sobrava um pedaço do círculo preto por cima da barra branca. Mais
  // simples e limpo: o menu inferior nem renderiza nessa rota.
  const isProductFormRoute = location.pathname === '/painel/produtos/novo'
    || location.pathname.startsWith('/painel/produtos/editar/');

  // Tema Apple (src/styles/apple-theme.css): marca o <body> como painel, e o
  // PDV como exceção (tem visual próprio). Sai ao deixar o painel (login).
  useEffect(() => {
    document.body.classList.add('gs-panel');
    return () => document.body.classList.remove('gs-panel', 'gs-pdv');
  }, []);
  useEffect(() => {
    document.body.classList.toggle('gs-pdv', isPdvRoute);
  }, [isPdvRoute]);

  const [themePref, setThemePrefState] = useState<ThemePref>(() => getThemePref());
  const chooseTheme = (pref: ThemePref) => { setThemePref(pref); setThemePrefState(pref); };
  const themeOptions: { id: ThemePref; label: string; Icon: typeof Sun }[] = [
    { id: 'light', label: 'Claro', Icon: Sun },
    { id: 'dark', label: 'Escuro', Icon: Moon },
    { id: 'system', label: 'Automático', Icon: Monitor },
  ];

  const filteredBottomNavItems = useMemo(() => [
    { name: 'Início',   path: '/painel',        icon: LayoutDashboard, permission: 'dashboard' as Permission },
    { name: 'Pedidos',  path: '/painel/pedidos', icon: ShoppingBag,     permission: 'pedidos'  as Permission },
    { name: 'PDV',      path: '/painel/pdv',     icon: ShoppingCart,    permission: 'pdv'      as Permission, isFab: true },
    { name: 'Caixa',    path: '/painel/caixa',   icon: Wallet,          permission: 'caixa'    as Permission },
    { name: 'Menu',     path: 'menu',     icon: MoreHorizontal,  permission: 'dashboard' as Permission, isMenu: true },
  ].filter(item => hasPermission(item.permission)), [currentUser]);

  return (
    <div className="gs-shell flex h-screen overflow-hidden">
      {/* Desktop Sidebar — some no PDV (tela cheia) */}
      {!isPdvRoute && (
        <Sidebar
          companySettings={companySettings}
          isSidebarCollapsed={isSidebarCollapsed}
          onToggleSidebar={toggleSidebar}
          collapsedGroups={collapsedGroups}
          onToggleGroup={toggleGroupCollapse}
          onLogout={handleLogout}
          buildGeneratedAt={buildGeneratedAt}
          badges={{ pedidos: awaitingConfirmationCount }}
        />
      )}

      {/* Mobile Header */}
      <div className="gs-top md:hidden fixed top-0 left-0 right-0 z-30 pt-safe">
        <div className="h-14 flex items-center justify-between px-4">
          <div className="flex items-center gap-2 overflow-hidden min-w-0">
            <div className="w-8 h-8 bg-mr-yellow rounded-full flex items-center justify-center shrink-0 overflow-hidden">
              {companySettings?.logoUrl ? (
                <img src={companySettings.logoUrl} alt="Logo" className="w-full h-full object-cover" />
              ) : (
                <Beer className="w-5 h-5 text-mr-red" />
              )}
            </div>
            <div className="min-w-0">
              <h1 className="text-base font-semibold tracking-[-0.02em] truncate">{companySettings?.name || 'MR Bebidas'}</h1>
            </div>
          </div>
          {hasPermission('configuracoes') && (
            <button
              onClick={toggleCatalog}
              disabled={isTogglingCatalog}
              className={`gs-pill ${companySettings?.catalogOnline !== false ? 'is-on' : 'is-off'} flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold transition-all shrink-0 disabled:opacity-60`}
            >
              <span className={`w-1.5 h-1.5 rounded-full ${companySettings?.catalogOnline !== false ? 'bg-green-400' : 'bg-red-400'}`} />
              {companySettings?.catalogOnline !== false ? 'Online' : 'Offline'}
            </button>
          )}
        </div>
      </div>

      {/* Mobile Menu Overlay */}
      {isMobileMenuOpen && (
        <div className="md:hidden fixed inset-0 z-50 flex flex-col justify-end">
          <div
            className="absolute inset-0 bg-black/60 backdrop-blur-sm"
            onClick={() => setIsMobileMenuOpen(false)}
          />
          <div
            className="relative bg-white rounded-t-lg shadow-2xl overflow-hidden max-h-[85vh] flex flex-col"
            onClick={e => e.stopPropagation()}
          >
              <div className="w-12 h-1.5 bg-gray-200 rounded-full mx-auto mt-4 mb-2 shrink-0" />
              <div className="p-6 border-b border-gray-100 flex items-center justify-between shrink-0">
                <h2 className="text-lg font-semibold text-gray-900">Menu Principal</h2>
                <button onClick={() => setIsMobileMenuOpen(false)} className="p-2 bg-gray-100 rounded-full text-gray-500">
                  <X size={20} />
                </button>
              </div>

              <nav className="flex-1 overflow-y-auto p-3 grid grid-cols-3 gap-2 pb-12">
                {allNavItems.map((item) => {
                  const Icon = item.icon;
                  const isActive = location.pathname === item.path;
                  const itemClass = cn(
                    'flex flex-col items-center justify-center gap-1.5 p-3 rounded-2xl transition-all active:scale-95',
                    isActive ? 'bg-mr-red/5 text-mr-red ring-1 ring-mr-red/20' : 'bg-gray-50 text-gray-600',
                  );
                  const itemContent = (
                    <>
                      <div className={cn('w-11 h-11 rounded-xl flex items-center justify-center border', isActive ? 'bg-mr-red text-white border-mr-red' : 'bg-white text-gray-400 border-gray-200')}>
                        <Icon size={22} />
                      </div>
                      <span className="text-[10px] font-medium uppercase tracking-wide text-center leading-tight">{item.label}</span>
                    </>
                  );
                  if (item.external) {
                    return (
                      <a key={item.id} href={item.path} target="_blank" rel="noopener noreferrer" onClick={() => setIsMobileMenuOpen(false)} className={itemClass}>
                        {itemContent}
                      </a>
                    );
                  }
                  return (
                    <Link
                      key={item.id}
                      to={item.path}
                      onClick={(e) => {
                        setIsMobileMenuOpen(false);
                        if (location.pathname === item.path) {
                          e.preventDefault();
                          window.location.href = item.path;
                        }
                      }}
                      className={itemClass}
                    >
                      {itemContent}
                    </Link>
                  );
                })}
              </nav>

              <div className="p-6 bg-gray-50 border-t border-gray-100 pb-[max(1.5rem,calc(env(safe-area-inset-bottom,0px)+1rem))]">
                <button
                  onClick={handleLogout}
                  className="flex items-center justify-center gap-3 px-4 py-4 w-full rounded-sm bg-white border border-gray-300 text-red-600 font-medium active:scale-95 transition-transform"
                >
                  <LogOut size={20} />
                  <span>Sair do Sistema</span>
                </button>
              </div>
            </div>
          </div>
      )}

      {/* Main Content Area */}
      <main className={cn(
        "flex-1 flex flex-col h-full overflow-hidden relative mobile-header-spacing",
        !isProductFormRoute && !isPdvRoute && "main-mobile-pb"
      )}>
        {/* Barra de progresso sutil enquanto sync inicial não terminou */}
        {!syncDone && (
          <div className="absolute top-0 left-0 right-0 z-50 h-0.5 bg-gray-200 overflow-hidden">
            <div
              className="h-full bg-mr-red"
              style={{ width: '35%', animation: 'loading-bar 1.4s ease-in-out infinite' }}
            />
          </div>
        )}
        {/* Desktop Topbar — some no PDV (tela cheia) */}
        {!isPdvRoute && (
        <header className="gs-top hidden md:flex h-13 lg:h-14 items-center justify-between gap-3 px-4 lg:px-6 xl:px-8 shrink-0 z-10">
          <nav aria-label="Você está em" className="gs-crumb flex min-w-0 items-center gap-1.5 lg:gap-2 text-[13px] lg:text-sm font-medium">
            {pageInfo.group && pageInfo.group !== pageInfo.label && pageInfo.group !== 'Principal' && (
              <><span className="truncate">{pageInfo.group}</span><span className="opacity-50">›</span></>
            )}
            {pageInfo.detail ? (
              <>
                <Link to="/painel/produtos" className="truncate">{pageInfo.label}</Link>
                <span className="opacity-50">›</span>
                <b className="truncate font-semibold">{pageInfo.detail}</b>
              </>
            ) : (
              <b className="truncate font-semibold">{pageTitle}</b>
            )}
          </nav>
          <div className="flex items-center gap-2 lg:gap-3">
            <div className="gs-seg" role="group" aria-label="Tema">
              {themeOptions.map(({ id, label, Icon }) => (
                <button key={id} type="button" aria-pressed={themePref === id} onClick={() => chooseTheme(id)} title={`Tema ${label.toLowerCase()}`} style={{ padding: '5px 9px' }}>
                  <Icon size={15} strokeWidth={1.9} />
                  <span className="hidden 2xl:inline">{label}</span>
                </button>
              ))}
            </div>
            {hasPermission('configuracoes') && (
              <button
                onClick={toggleCatalog}
                disabled={isTogglingCatalog}
                className={`gs-pill ${companySettings?.catalogOnline !== false ? 'is-on' : 'is-off'} flex h-8 items-center gap-2 rounded-full px-3 text-[13px] font-semibold transition-[filter] hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-60`}
                title="Ligar/desligar pedidos pelo catálogo"
              >
                <span className="w-[7px] h-[7px] rounded-full bg-current" />
                {companySettings?.catalogOnline !== false ? 'Loja online' : 'Loja offline'}
              </button>
            )}
            <div className="relative">
              <button
                onClick={() => setIsUserMenuOpen(!isUserMenuOpen)}
                className="gs-user flex items-center gap-2.5 rounded-xl py-1 pl-2 pr-1 transition-colors"
              >
                <div className="text-right hidden sm:block leading-tight">
                  <p className="text-[13px] font-semibold">{currentUser?.name || 'Admin'}</p>
                  <small className="text-[11.5px] font-medium">{userRoleName || 'Administrador'}</small>
                </div>
                <div className="w-8 h-8 rounded-full bg-gradient-to-br from-amber-400 to-orange-500 flex items-center justify-center text-white text-[13px] font-semibold">
                  {currentUser?.name?.charAt(0).toUpperCase() || 'AD'}
                </div>
                <ChevronDown size={14} className={cn('opacity-50 transition-transform duration-200', isUserMenuOpen && 'rotate-180')} />
              </button>

              {isUserMenuOpen && (
                <>
                  <div className="fixed inset-0 z-10" onClick={() => setIsUserMenuOpen(false)} />
                  <div className="gs-menu absolute right-0 mt-2 w-60 rounded-[14px] p-1.5 z-20 overflow-hidden">
                      <div className="px-3 py-2 sm:hidden">
                        <p className="text-sm font-semibold">{currentUser?.name || 'Admin'}</p>
                        <p className="gs-menu-label text-[11px] font-medium">{userRoleName || 'Administrador'}</p>
                      </div>
                      <button
                        onClick={() => { setIsUserMenuOpen(false); setIsChangePasswordOpen(true); }}
                        className="w-full flex items-center gap-3 px-3 py-2 rounded-[9px] text-sm font-medium transition-colors"
                      >
                        <Lock size={16} strokeWidth={1.8} className="opacity-70" />
                        Alterar minha senha
                      </button>
                      <button
                        onClick={handleLogout}
                        className="w-full flex items-center gap-3 px-3 py-2 rounded-[9px] text-sm font-medium transition-colors text-[var(--gs-red)]"
                      >
                        <LogOut size={16} strokeWidth={1.8} />
                        Sair do sistema
                      </button>
                    </div>
                  </>
              )}
            </div>
          </div>
        </header>
        )}

        {/* Page Content */}
        <div id="main-scroll-container" className={isPdvRoute ? 'flex-1 overflow-auto p-0' : 'flex-1 overflow-auto p-2.5 sm:p-3 md:p-4 xl:p-6 pb-6 md:pb-6'}>
          <div className="w-full h-full">
            <Outlet />
          </div>
        </div>

        {/* Mobile Bottom Navigation — some no cadastro/edição de produto
            e no PDV (que possui controles e finalização próprios) */}
        {!isProductFormRoute && !isPdvRoute && (
        <nav className="gs-top md:hidden fixed bottom-0 left-0 right-0 flex justify-around items-end pt-1 pb-[max(0.75rem,calc(env(safe-area-inset-bottom,0px)+0.35rem))] z-40 shadow-[0_-10px_15px_-3px_rgba(0,0,0,0.05)] px-2">
          {filteredBottomNavItems.map((item) => {
            const Icon = item.icon;
            const isActive = location.pathname === item.path;

            if (item.isMenu) {
              return (
                <button
                  key={item.name}
                  onClick={() => setIsMobileMenuOpen(true)}
                  className={cn('flex flex-col items-center justify-center flex-1 py-1 transition-colors', isMobileMenuOpen ? 'text-mr-red' : 'text-gray-400')}
                >
                  <div className={cn('p-1 rounded-xl transition-all duration-200', isMobileMenuOpen ? 'bg-mr-red/5' : 'bg-transparent')}>
                    <Icon size={22} />
                  </div>
                  <span className="text-[10px] font-semibold uppercase tracking-tight leading-none mt-1">{item.name}</span>
                </button>
              );
            }

            if (item.isFab) {
              return (
                <Link key={item.path} to={item.path} className="flex flex-col items-center justify-center -mt-7 relative px-2 shrink-0">
                  <div className={cn('w-14 h-14 rounded-full flex items-center justify-center shadow-xl transition-all active:scale-90', isActive ? 'bg-mr-yellow text-mr-red ring-4 ring-white' : 'bg-mr-red text-white ring-4 ring-white')}>
                    <Icon size={28} strokeWidth={2.5} />
                  </div>
                  <span className={cn('text-[10px] font-bold uppercase tracking-widest leading-none mt-1.5', isActive ? 'text-mr-red' : 'text-gray-500')}>{item.name}</span>
                </Link>
              );
            }

            return (
              <Link
                key={item.path}
                to={item.path}
                onClick={(e) => {
                  if (location.pathname === item.path) {
                    e.preventDefault();
                    window.location.href = item.path;
                  }
                }}
                className={cn('flex flex-col items-center justify-center flex-1 py-1 transition-colors', isActive ? 'text-mr-red' : 'text-gray-400')}
              >
                <div className={cn('relative p-1 rounded-xl transition-all duration-200', isActive ? 'bg-mr-red/5' : 'bg-transparent')}>
                  <Icon size={22} strokeWidth={isActive ? 2.5 : 2} />
                  {item.path === '/painel/pedidos' && awaitingConfirmationCount > 0 && (
                    <span className="absolute top-0.5 right-0.5 w-2.5 h-2.5 rounded-full bg-amber-400 ring-2 ring-white" aria-hidden />
                  )}
                </div>
                <span className="text-[10px] font-semibold uppercase tracking-tight leading-none mt-1">{item.name}</span>
              </Link>
            );
          })}
        </nav>
        )}
      </main>

      <ChangePasswordModal
        isOpen={isChangePasswordOpen}
        onClose={() => setIsChangePasswordOpen(false)}
      />
    </div>
  );
}
