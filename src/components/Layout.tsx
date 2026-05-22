import { Outlet, Link, useLocation } from "react-router-dom";
import { LayoutDashboard, Package, ShoppingCart, ShoppingBag, Users, Wallet, FileText, LogOut, X, Beer, Coffee, Settings as SettingsIcon, Receipt, ExternalLink, MoreHorizontal, ChevronDown, ChevronLeft, ChevronRight, Lock, CreditCard, Truck } from "lucide-react";
import { cn } from "@/lib/utils";
import { useState, useEffect, useRef } from "react";
import { getCompanySettings, CompanySettings, hasPermission, getRoles, getCurrentUser, clearSession, apiFetch } from "@/store/data";
import type { Permission, User } from "@/store/data";
import { motion, AnimatePresence } from "motion/react";
import { ChangePasswordModal } from "./ChangePasswordModal";

export default function Layout() {
  const location = useLocation();
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [companySettings, setCompanySettings] = useState<CompanySettings>({ name: 'MR Bebidas', cnpj: '', phone: '', address: '' });
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [userRoleName, setUserRoleName] = useState('');
  const [isUserMenuOpen, setIsUserMenuOpen] = useState(false);
  const [isChangePasswordOpen, setIsChangePasswordOpen] = useState(false);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [expandedMenus, setExpandedMenus] = useState<string[]>([]);
  const sidebarPrefsLoaded = useRef(false);
  
  // Safe access to build time
  const buildGeneratedAt = (() => {
    try {
      // @ts-ignore
      return new Date(__APP_BUILD_TIME__).toLocaleString('pt-BR');
    } catch (e) {
      return new Date().toLocaleString('pt-BR');
    }
  })();

  // Salvar preferências no banco via API
  const saveUserSettings = async (collapsed: boolean, menus: string[]) => {
    const user = getCurrentUser();
    if (!user) return;
    try {
      await apiFetch(`/api/user-settings/${user.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sidebarCollapsed: collapsed, sidebarExpandedMenus: menus })
      });
    } catch (e) {
      console.error('Erro ao salvar preferências:', e);
    }
  };

  const toggleExpandedMenu = (path: string) => {
    setExpandedMenus(prev => {
      const next = prev.includes(path) ? prev.filter(p => p !== path) : [...prev, path];
      saveUserSettings(isSidebarCollapsed, next);
      return next;
    });
  };

  const toggleSidebar = () => {
    setIsSidebarCollapsed(prev => {
      const next = !prev;
      saveUserSettings(next, expandedMenus);
      return next;
    });
  };

  useEffect(() => {
    const loadSettings = () => setCompanySettings(getCompanySettings());
    const loadUser = () => {
      const user = getCurrentUser();
      if (user) {
        setCurrentUser(user);
        const roles = getRoles();
        const role = roles.find(r => r.id === user.roleId);
        setUserRoleName(role?.name || 'Sem Perfil');
        // Carrega preferências do sidebar apenas na primeira vez
        // Sidebar sempre inicia expandido — usuário recolhe manualmente se quiser
        if (!sidebarPrefsLoaded.current && user.settings) {
          setIsSidebarCollapsed(false);
          setExpandedMenus(user.settings.sidebarExpandedMenus || []);
        }
        sidebarPrefsLoaded.current = true;
      }
    };

    loadSettings();
    loadUser();

    // Ouve tanto o evento manual (ao salvar) quanto o polling automático
    window.addEventListener('companySettingsUpdated', loadSettings);
    window.addEventListener('settingsUpdated', loadSettings);
    window.addEventListener('rolesUpdated', loadUser);
    return () => {
      window.removeEventListener('companySettingsUpdated', loadSettings);
      window.removeEventListener('settingsUpdated', loadSettings);
      window.removeEventListener('rolesUpdated', loadUser);
    };
  }, []);

  const navItems: { name: string; path: string; icon: any; permission: Permission; external?: boolean; subItems?: { name: string; path: string }[] }[] = [
    { name: "Início", path: "/", icon: LayoutDashboard, permission: 'dashboard' },
    { name: "PDV", path: "/pdv", icon: ShoppingCart, permission: 'pdv' },
    { name: "Pedidos", path: "/pedidos", icon: ShoppingBag, permission: 'pedidos' },
    { name: "Vendas", path: "/vendas", icon: Receipt, permission: 'vendas' },
    { name: "Produtos", path: "/produtos", icon: Package, permission: 'produtos' },
    { name: "Recebimento", path: "/recebimento", icon: Truck, permission: 'produtos' },
    { name: "Clientes", path: "/clientes", icon: Users, permission: 'clientes' },
    { name: "Caixa", path: "/caixa", icon: Wallet, permission: 'caixa' },
    { name: "Taxas de Cartão", path: "/taxas-cartao", icon: CreditCard, permission: 'taxas_cartao' },
    { name: "Consumo", path: "/consumo", icon: Coffee, permission: 'consumo' },
    { name: "Relatórios", path: "/relatorios", icon: FileText, permission: 'relatorios' },
    { name: "Configurações", path: "/configuracoes", icon: SettingsIcon, permission: 'configuracoes' },
    { name: "Autorizações", path: "/autorizacoes", icon: Lock, permission: 'configuracoes' },
    { name: "Catálogo", path: "/catalogo", icon: ExternalLink, permission: 'dashboard', external: true },
    { name: "Atacado", path: "/atacado", icon: ExternalLink, permission: 'dashboard', external: true },
  ];

  const filteredNavItems = navItems.filter(item => hasPermission(item.permission));

  const handleLogout = async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch (e) {
      console.error('Erro ao fazer logout:', e);
    }
    clearSession();
    window.location.href = '/login';
  };

  const bottomNavItems = [
    { name: "Início", path: "/", icon: LayoutDashboard, permission: 'dashboard' },
    { name: "Pedidos", path: "/pedidos", icon: ShoppingBag, permission: 'pedidos' },
    { name: "PDV", path: "/pdv", icon: ShoppingCart, isFab: true, permission: 'pdv' },
    { name: "Caixa", path: "/caixa", icon: Wallet, permission: 'caixa' },
    { name: "Menu", path: "menu", icon: MoreHorizontal, isMenu: true, permission: 'dashboard' }, // Menu is always visible if dashboard is
  ];

  const filteredBottomNavItems = bottomNavItems.filter(item => hasPermission(item.permission as Permission));

  return (
    <div className="flex h-screen bg-mr-bg overflow-hidden">
      {/* Desktop Sidebar */}
      <aside className={cn(
        "hidden md:flex bg-gradient-to-b from-mr-red to-black text-white flex-col shadow-2xl z-20 border-r border-white/5 transition-all duration-200",
        isSidebarCollapsed ? "w-16" : "w-64"
      )}>
        {isSidebarCollapsed ? (
          <div className="flex items-center justify-center border-b border-white/5 min-h-[56px]">
            <button
              onClick={toggleSidebar}
              className="p-2 rounded-lg hover:bg-white/10 text-white/70 hover:text-white transition-colors"
              title="Expandir menu"
            >
              <ChevronRight size={18} />
            </button>
          </div>
        ) : (
          <div className="px-3 py-3 flex items-center gap-3 border-b border-white/5 min-h-[56px]">
            <div className="w-10 h-10 rounded-full flex items-center justify-center shrink-0 overflow-hidden shadow-md border-0">
              {companySettings?.logoUrl ? (
                <img src={companySettings.logoUrl} alt="Logo" className="w-full h-full object-cover scale-110" />
              ) : (
                <div className="w-full h-full bg-mr-yellow flex items-center justify-center">
                  <Beer className="w-6 h-6 text-mr-red" />
                </div>
              )}
            </div>
            <div className="flex-1 min-w-0">
              <h1 className="text-sm font-black text-white leading-tight tracking-tight truncate">{companySettings?.name || 'MR Bebidas'}</h1>
              <p className="text-[9px] font-bold text-mr-yellow uppercase tracking-[0.15em] opacity-80">{companySettings?.subtitle || 'Distribuidora'}</p>
            </div>
            <button
              onClick={toggleSidebar}
              className="shrink-0 p-1.5 rounded-lg hover:bg-white/10 text-white/50 hover:text-white transition-colors"
              title="Recolher menu"
            >
              <ChevronLeft size={15} />
            </button>
          </div>
        )}

        <nav className={cn("flex-1 py-6 space-y-1.5 overflow-y-auto custom-scrollbar", isSidebarCollapsed ? "px-2" : "px-4")}>
          {filteredNavItems.map((item) => {
            const Icon = item.icon;
            const isExpanded = expandedMenus.includes(item.path);
            const isActive = item.subItems
              ? location.pathname === item.path || item.subItems.some(sub => (location.pathname + location.search) === sub.path)
              : location.pathname === item.path;
            const baseClass = cn(
              "flex items-center rounded-2xl transition-all duration-300 group relative overflow-hidden",
              isSidebarCollapsed ? "justify-center px-0 py-3.5" : "gap-3 px-4 py-3.5",
              isActive
                ? "bg-mr-yellow text-mr-red shadow-lg shadow-mr-yellow/20 font-bold"
                : "hover:bg-white/5 text-gray-400 hover:text-white"
            );
            const content = (
              <>
                {isActive && <div className="absolute inset-0 bg-gradient-to-r from-white/20 to-transparent opacity-50"></div>}
                <Icon size={20} className={cn("relative z-10 shrink-0", isActive ? "text-mr-red" : "opacity-60 group-hover:opacity-100 transition-opacity")} strokeWidth={isActive ? 2.5 : 2} />
                {!isSidebarCollapsed && <span className="relative z-10 tracking-wide">{item.name}</span>}
              </>
            );
            if (item.subItems && !isSidebarCollapsed) {
              return (
                <div key={item.path}>
                  <button
                    onClick={() => toggleExpandedMenu(item.path)}
                    className={cn(baseClass, "w-full justify-between")}
                  >
                    <div className="flex items-center gap-3 relative flex-1 overflow-hidden">
                      {isActive && <div className="absolute inset-0 bg-gradient-to-r from-white/20 to-transparent opacity-50 pointer-events-none"></div>}
                      <Icon size={20} className={cn("relative z-10 shrink-0", isActive ? "text-mr-red" : "opacity-60 group-hover:opacity-100 transition-opacity")} strokeWidth={isActive ? 2.5 : 2} />
                      <span className="relative z-10 tracking-wide">{item.name}</span>
                    </div>
                    <ChevronDown size={14} className={cn("relative z-10 shrink-0 transition-transform duration-200", isExpanded && "rotate-180")} />
                  </button>
                  <AnimatePresence>
                    {isExpanded && (
                      <motion.div
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: 'auto', opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{ duration: 0.2 }}
                        className="overflow-hidden"
                      >
                        <div className="pl-3 mt-1 mb-1 space-y-0.5">
                          {item.subItems.map(sub => {
                            // Fix active check: if sub.path contains '?', compare with search. If not, make sure we don't have a search param for this item
                            const isExactRoot = !sub.path.includes("?") && location.pathname === sub.path && (!location.search || location.search === "");
                            const hasSearch = sub.path.includes("?");
                            const isSearchMatch = hasSearch && (location.pathname + location.search) === sub.path;
                            const subActive = isExactRoot || isSearchMatch;
                            
                            return (
                              <Link
                                key={sub.path}
                                to={sub.path}
                                onClick={(e) => {
                                  // Força recarregamento da mesma rota se clicado na mesma
                                  if (subActive) {
                                    e.preventDefault();
                                    window.location.href = sub.path;
                                  }
                                }}
                                className={cn(
                                  "flex items-center gap-2 px-3 py-2 rounded-xl text-sm font-medium transition-colors",
                                  subActive ? "bg-white/10 text-white" : "text-gray-400 hover:text-white hover:bg-white/5"
                                )}
                              >
                                <span className="w-1.5 h-1.5 rounded-full bg-current shrink-0 opacity-60" />
                                {sub.name}
                              </Link>
                            );
                          })}
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              );
            }
            if (item.external) {
              return (
                <a key={item.path} href={item.path} target="_blank" rel="noopener noreferrer" className={baseClass} title={isSidebarCollapsed ? item.name : undefined}>
                  {content}
                </a>
              );
            }
            return (
              <Link
                key={item.path}
                to={item.path}
                title={isSidebarCollapsed ? item.name : undefined}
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
          })}
        </nav>

        <div className={cn("border-t border-gray-800", isSidebarCollapsed ? "p-2" : "p-4")}>
          {!isSidebarCollapsed && (
            <div className="px-4 pb-3 text-[10px] leading-4 text-gray-400">
              <div className="font-bold text-white/80">Versão {__APP_VERSION__}</div>
              <div>Build {__APP_BUILD_ID__}</div>
              <div>{buildGeneratedAt}</div>
            </div>
          )}
          <button
            onClick={handleLogout}
            title={isSidebarCollapsed ? 'Sair do Sistema' : undefined}
            className={cn(
              "flex items-center gap-3 py-3 w-full rounded-xl hover:bg-mr-red-dark transition-colors text-gray-300",
              isSidebarCollapsed ? "justify-center px-0" : "px-4 text-left"
            )}
          >
            <LogOut size={20} className="opacity-80 shrink-0" />
            {!isSidebarCollapsed && <span className="font-medium">Sair do Sistema</span>}
          </button>
        </div>
      </aside>

      {/* Mobile Header */}
      <div className="md:hidden fixed top-0 left-0 right-0 h-16 bg-mr-red text-white flex items-center justify-between px-4 shadow-md z-30">
        <div className="flex items-center gap-2 overflow-hidden min-w-0">
          <div className="w-8 h-8 bg-mr-yellow rounded-full flex items-center justify-center shrink-0 overflow-hidden">
            {companySettings?.logoUrl ? (
              <img src={companySettings.logoUrl} alt="Logo" className="w-full h-full object-cover" />
            ) : (
              <Beer className="w-5 h-5 text-mr-red" />
            )}
          </div>
          <div className="min-w-0">
            <h1 className="text-lg font-bold text-mr-yellow truncate">{companySettings?.name || 'MR Bebidas'}</h1>
            <div className="text-[9px] text-white/80 font-bold tracking-wide truncate">
              Build {__APP_BUILD_ID__}
            </div>
          </div>
        </div>
      </div>

      {/* Mobile Menu Overlay (Bottom Sheet Style) */}
      <AnimatePresence>
        {isMobileMenuOpen && (
          <div className="md:hidden fixed inset-0 z-50 flex flex-col justify-end">
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="absolute inset-0 bg-black/60 backdrop-blur-sm" 
              onClick={() => setIsMobileMenuOpen(false)}
            />
            <motion.div 
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', damping: 25, stiffness: 200 }}
              className="relative bg-white rounded-t-[2.5rem] shadow-2xl overflow-hidden max-h-[85vh] flex flex-col"
              onClick={e => e.stopPropagation()}
            >
              <div className="w-12 h-1.5 bg-gray-200 rounded-full mx-auto mt-4 mb-2 shrink-0" />
              <div className="p-6 border-b border-gray-100 flex items-center justify-between shrink-0">
                <h2 className="text-xl font-black text-gray-900">Menu Principal</h2>
                <button onClick={() => setIsMobileMenuOpen(false)} className="p-2 bg-gray-100 rounded-full text-gray-500">
                  <X size={20} />
                </button>
              </div>
              
              <nav className="flex-1 overflow-y-auto p-3 grid grid-cols-3 gap-2 pb-12">
                {filteredNavItems.map((item) => {
                  const Icon = item.icon;
                  const isActive = location.pathname === item.path;
                  const itemClass = cn(
                    "flex flex-col items-center justify-center gap-1.5 p-3 rounded-2xl transition-all active:scale-95",
                    isActive ? "bg-mr-red/5 text-mr-red ring-1 ring-mr-red/20" : "bg-gray-50 text-gray-600"
                  );
                  const itemContent = (
                    <>
                      <div className={cn("w-11 h-11 rounded-xl flex items-center justify-center", isActive ? "bg-mr-red text-white" : "bg-white text-gray-400 shadow-sm")}>
                        <Icon size={22} />
                      </div>
                      <span className="text-[10px] font-bold uppercase tracking-wide text-center leading-tight">{item.name}</span>
                    </>
                  );
                  if (item.external) {
                    return (
                      <a key={item.path} href={item.path} target="_blank" rel="noopener noreferrer" onClick={() => setIsMobileMenuOpen(false)} className={itemClass}>
                        {itemContent}
                      </a>
                    );
                  }
                  return (
                    <Link
                      key={item.path}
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

              <div className="p-6 bg-gray-50 border-t border-gray-100">
                <button 
                  onClick={handleLogout}
                  className="flex items-center justify-center gap-3 px-4 py-4 w-full rounded-2xl bg-white border border-gray-200 text-red-600 font-bold shadow-sm active:scale-95 transition-transform"
                >
                  <LogOut size={20} />
                  <span>Sair do Sistema</span>
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Main Content Area */}
      <main className="flex-1 flex flex-col h-full overflow-hidden relative pt-16 md:pt-0">
        {/* Desktop Topbar */}
        <header className="hidden md:flex h-16 bg-white border-b border-gray-200 items-center justify-between px-8 shrink-0 z-10">
          <h2 className="text-xl font-semibold text-gray-800">
            {navItems.find(item => location.pathname === item.path || location.pathname.startsWith(item.path + '/'))?.name || 'MR Bebidas'}
          </h2>
          <div className="flex items-center gap-4">
            <div className="relative">
              <button 
                onClick={() => setIsUserMenuOpen(!isUserMenuOpen)}
                className="flex items-center gap-3 p-1.5 rounded-2xl hover:bg-gray-50 transition-all border border-transparent hover:border-gray-100"
              >
                <div className="text-right hidden sm:block">
                  <p className="text-sm font-semibold text-gray-900 leading-tight">{currentUser?.name || 'Admin'}</p>
                  <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">{userRoleName || 'Administrador'}</p>
                </div>
                <div className="relative">
                  <div className="w-10 h-10 rounded-full bg-mr-yellow flex items-center justify-center text-mr-red font-black shadow-sm border border-mr-yellow-dark/20 transition-transform group-hover:scale-105">
                    {currentUser?.name?.charAt(0).toUpperCase() || 'AD'}
                  </div>
                  <div className="absolute -bottom-1 -right-1 w-5 h-5 bg-white rounded-full shadow-sm border border-gray-100 flex items-center justify-center">
                    <ChevronDown size={12} className={cn("text-gray-400 transition-transform duration-200", isUserMenuOpen && "rotate-180")} />
                  </div>
                </div>
              </button>

              <AnimatePresence>
                {isUserMenuOpen && (
                  <>
                    <div className="fixed inset-0 z-10" onClick={() => setIsUserMenuOpen(false)} />
                    <motion.div 
                      initial={{ opacity: 0, y: 10, scale: 0.95 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: 10, scale: 0.95 }}
                      className="absolute right-0 mt-2 w-56 bg-white rounded-2xl shadow-2xl border border-gray-100 py-2 z-20 overflow-hidden"
                    >
                      <div className="px-4 py-3 border-b border-gray-50 mb-1 sm:hidden">
                        <p className="text-sm font-bold text-gray-900">{currentUser?.name || 'Admin'}</p>
                        <p className="text-[10px] font-bold text-gray-400 uppercase">{userRoleName || 'Administrador'}</p>
                      </div>

                      <button 
                        onClick={() => {
                          setIsUserMenuOpen(false);
                          setIsChangePasswordOpen(true);
                        }}
                        className="w-full flex items-center gap-3 px-4 py-3 text-sm text-gray-700 hover:bg-mr-red/5 hover:text-mr-red transition-colors font-medium group"
                      >
                        <div className="w-8 h-8 rounded-lg bg-gray-50 flex items-center justify-center group-hover:bg-mr-red/10 transition-colors">
                          <Lock size={16} />
                        </div>
                        Alterar Minha Senha
                      </button>

                      <button 
                        onClick={handleLogout}
                        className="w-full flex items-center gap-3 px-4 py-3 text-sm text-red-600 hover:bg-red-50 transition-colors font-medium group"
                      >
                        <div className="w-8 h-8 rounded-lg bg-red-50 flex items-center justify-center">
                          <LogOut size={16} />
                        </div>
                        Sair do Sistema
                      </button>
                    </motion.div>
                  </>
                )}
              </AnimatePresence>
            </div>
          </div>
        </header>

        {/* Page Content */}
        <div id="main-scroll-container" className="flex-1 overflow-auto p-3 sm:p-4 md:p-6 pb-28 md:pb-6">
          <div className="w-full h-full">
            <Outlet />
          </div>
        </div>

        {/* Mobile Bottom Navigation (Optimized) */}
        <nav className="md:hidden fixed bottom-0 left-0 right-0 bg-white border-t border-gray-100 flex justify-around items-center h-20 pb-safe z-40 shadow-[0_-10px_15px_-3px_rgba(0,0,0,0.05)] px-2">
          {filteredBottomNavItems.map((item) => {
            const Icon = item.icon;
            const isActive = location.pathname === item.path;
            
            if (item.isMenu) {
              return (
                <button
                  key={item.name}
                  onClick={() => setIsMobileMenuOpen(true)}
                  className={cn(
                    "flex flex-col items-center justify-center flex-1 h-full space-y-1 transition-colors",
                    isMobileMenuOpen ? "text-mr-red" : "text-gray-400"
                  )}
                >
                  <div className={cn(
                    "p-2 rounded-xl transition-all duration-200",
                    isMobileMenuOpen ? "bg-mr-red/5" : "bg-transparent"
                  )}>
                    <Icon size={24} />
                  </div>
                  <span className="text-[10px] font-bold uppercase tracking-tighter">{item.name}</span>
                </button>
              );
            }

            if (item.isFab) {
              return (
                <Link
                  key={item.path}
                  to={item.path}
                  className="flex flex-col items-center justify-center -mt-10 relative"
                >
                  <div className={cn(
                    "w-16 h-16 rounded-full flex items-center justify-center shadow-xl transition-all active:scale-90",
                    isActive 
                      ? "bg-mr-yellow text-mr-red ring-4 ring-white" 
                      : "bg-mr-red text-white ring-4 ring-white"
                  )}>
                    <Icon size={32} strokeWidth={2.5} />
                  </div>
                  <span className={cn(
                    "text-[10px] font-black uppercase tracking-widest mt-2",
                    isActive ? "text-mr-red" : "text-gray-500"
                  )}>{item.name}</span>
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
                className={cn(
                  "flex flex-col items-center justify-center flex-1 h-full space-y-1 transition-colors",
                  isActive ? "text-mr-red" : "text-gray-400"
                )}
              >
                <div className={cn(
                  "p-2 rounded-xl transition-all duration-200",
                  isActive ? "bg-mr-red/5" : "bg-transparent"
                )}>
                  <Icon size={24} strokeWidth={isActive ? 2.5 : 2} />
                </div>
                <span className="text-[10px] font-bold uppercase tracking-tighter">{item.name}</span>
              </Link>
            );
          })}
        </nav>
      </main>

      <ChangePasswordModal 
        isOpen={isChangePasswordOpen} 
        onClose={() => setIsChangePasswordOpen(false)} 
      />
    </div>
  );
}
