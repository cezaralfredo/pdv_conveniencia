import React, { useState, useEffect, useMemo, useDeferredValue } from 'react';
import { getProducts, Product, getCompanySettings, CompanySettings } from '@/store/data';
import { useDataSync } from '@/hooks/useDataSync';
import { Search, X, Package, Store, MapPin, ShoppingCart, Plus, Minus, Trash2, Send, ArrowLeft } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { formatCurrency, companyLogoUrl, formatPhone, matchesSearch } from '@/lib/utils';
import { startUpdateWatcher } from '@/lib/appUpdate';
import { toast } from 'sonner';

interface CartItem {
  productId: string;
  code?: number;
  name: string;
  price: number;
  quantity: number;
  imageUrl?: string;
  minQty: number;
}

export default function CatalogAtacado() {
  const [products, setProducts] = useState<Product[]>([]);
  const [settings, setSettings] = useState<CompanySettings | null>(null);
  const [shuffleSeed] = useState(() => Math.random());
  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('Todos');
  const [cart, setCart] = useState<CartItem[]>([]);
  const [isCartOpen, setIsCartOpen] = useState(false);
  const [isCheckout, setIsCheckout] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [isSearchFocused, setIsSearchFocused] = useState(false);

  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerCompany, setCustomerCompany] = useState('');

  const [clockTick, setClockTick] = useState(0);
  const [logoUrl, setLogoUrl] = useState<string | null>(null);

  // Após deploy: recarrega sozinho quando detectar versão nova, exceto com
  // carrinho em uso (ref lida pelo watcher sem re-registrar o intervalo)
  const cartBusyRef = React.useRef(false);
  cartBusyRef.current = cart.length > 0 || isCheckout;
  useEffect(() => startUpdateWatcher({ canReload: () => !cartBusyRef.current }), []);

  useEffect(() => {
    let lastFetchAt = 0;

    const load = async () => {
      const now = Date.now();
      if (now - lastFetchAt < 1000) return; // debounce para evitar duplos disparos
      lastFetchAt = now;
      try {
        // Primeira carga: usa os dados pré-buscados pelo script inline do index.html
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const pre = (window as any).__catalogPreload as Promise<{ products?: Product[]; settings?: CompanySettings } | null> | undefined;
        if (pre) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (window as any).__catalogPreload = undefined;
          const data = await pre;
          if (data) {
            setProducts(data.products || []);
            setSettings(data.settings || null);
            return;
          }
        }
        // no-store: sem isso, o próprio navegador podia servir a resposta em
        // cache (Cache-Control max-age=60) mesmo quando o socket manda
        // recarregar na hora — derrotando a atualização em tempo real
        const res = await fetch('/api/public/catalog', { cache: 'no-store' });
        if (res.ok) {
          const data = await res.json();
          setProducts(data.products || []);
          setSettings(data.settings || null);
        }
      } catch {}
    };
    // Logo fora do payload do catálogo (~2 MB a menos); cache HTTP de 1h no browser
    const loadLogo = async (fresh = false) => {
      try {
        const res = await fetch(companyLogoUrl(fresh));
        if (res.ok) {
          const data = await res.json().catch(() => null);
          setLogoUrl(data?.logoUrl || null);
        }
      } catch {}
    };
    load();
    loadLogo();
    // 60s: fallback caso o socket caia — o endpoint tem Cache-Control de 60s
    const dataInterval = setInterval(load, 60_000);
    const clockInterval = setInterval(() => setClockTick(t => t + 1), 60_000);
    window.addEventListener('focus', load);

    // Atualização em tempo real: preço alterado no admin reflete na hora,
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') load();
    };
    const handleSettingsUpdated = () => {
      lastFetchAt = 0;
      load();
      loadLogo(true);
    };
    window.addEventListener('focus', load);
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('settingsUpdated', handleSettingsUpdated);
    window.addEventListener('companySettingsUpdated', handleSettingsUpdated);

    // Socket.io: atualiza produtos e configurações em tempo real
    // sem esperar o polling de 60s (servidor já invalida seu cache em memória
    // antes de emitir esse evento — ver purgeCatalog() em products.routes.js)
    let socket: { on: (ev: string, cb: (p: any) => void) => void; disconnect: () => void } | null = null;
    import('socket.io-client').then(({ io }) => {
      socket = io(window.location.origin, { transports: ['websocket', 'polling'] });
      socket.on('data:changed', ({ model }: { model?: string }) => {
        if (model === 'companySettings' || model === 'product' || model === 'products') {
          lastFetchAt = 0;
          load();
          if (model === 'companySettings') loadLogo(true);
        }
      });
      socket.on('data:push', ({ model, action, record }: { model?: string; action?: string; record?: any }) => {
        if (model === 'companySettings') {
          lastFetchAt = 0;
          if (record) {
            setSettings(prev => ({ ...(prev || {}), ...record }));
          }
          load();
          loadLogo(true);
        } else if (model === 'product') {
          if (action === 'update' && record?.id) {
            setProducts(prev => prev.map(p => p.id === record.id ? { ...p, ...record } : p));
          } else if (action === 'delete' && record?.id) {
            setProducts(prev => prev.filter(p => p.id !== record.id));
          } else {
            lastFetchAt = 0;
            load();
          }
        }
      });
    });

    return () => {
      clearInterval(dataInterval);
      clearInterval(clockInterval);
      window.removeEventListener('focus', load);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('settingsUpdated', handleSettingsUpdated);
      window.removeEventListener('companySettingsUpdated', handleSettingsUpdated);
      socket?.disconnect();
    };
  }, []);

  useEffect(() => {
    const handleScroll = () => setScrolled(window.scrollY > 20);
    window.addEventListener('scroll', handleScroll);
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  const deferredSearch = useDeferredValue(search);

  const isOffline = settings?.catalogOnline === false;

  const ATAC_DAYS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab'];
  const ATAC_DAY_NAMES = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
  const parsedHours = useMemo((): Record<string, { open: boolean; from: string; to: string }> => {
    try { return JSON.parse(settings?.businessHours || '{}'); } catch { return {}; }
  }, [settings?.businessHours]);
  const storeStatus = useMemo(() => {
    if (!settings?.businessHours) return null;
    const now = new Date();
    const nowMins = now.getHours() * 60 + now.getMinutes();

    const checkOpen = (dayKey: string): boolean => {
      const day = parsedHours[dayKey];
      if (!day?.open || !day.from || !day.to) return false;
      const [fh, fm] = day.from.split(':').map(Number);
      const [th, tm] = day.to.split(':').map(Number);
      const open = fh * 60 + fm;
      const close = th * 60 + tm;
      return close < open ? (nowMins >= open || nowMins <= close) : (nowMins >= open && nowMins <= close);
    };

    const todayKey = ATAC_DAYS[now.getDay()];
    if (checkOpen(todayKey)) return { open: true, text: `Aberto · Fecha às ${parsedHours[todayKey].to}` };

    // After-midnight do dia anterior
    const yestKey = ATAC_DAYS[(now.getDay() + 6) % 7];
    const yest = parsedHours[yestKey];
    if (yest?.open && yest.from && yest.to) {
      const [th, tm] = yest.to.split(':').map(Number);
      const [fh, fm] = yest.from.split(':').map(Number);
      if ((th * 60 + tm) < (fh * 60 + fm) && nowMins <= th * 60 + tm) {
        return { open: true, text: `Aberto · Fecha às ${yest.to}` };
      }
    }

    for (let i = 1; i <= 7; i++) {
      const nextIdx = (now.getDay() + i) % 7;
      const nextDay = parsedHours[ATAC_DAYS[nextIdx]];
      if (nextDay?.open && nextDay.from) {
        const label = i === 1 ? 'amanhã' : ATAC_DAY_NAMES[nextIdx];
        return { open: false, text: `Fechado · Abre ${label} às ${nextDay.from}` };
      }
    }
    return { open: false, text: 'Fechado' };
  }, [parsedHours, settings?.businessHours, clockTick]);

  const isClosedByHours = storeStatus !== null && !storeStatus.open;
  const isOrderingBlocked = isOffline || isClosedByHours;

  const offlineToast = () => {
    if (isOffline) toast('🔒 Pedidos temporariamente indisponíveis. Em breve voltamos!', { duration: 3000 });
    else toast('🕐 Loja fechada no momento. Volte no horário de funcionamento!', { duration: 3500 });
  };

  // Only show products with wholesale price
  const wholesaleProducts = useMemo(() =>
    products.filter(p => p.isActive !== false && p.wholesalePrice && p.wholesalePrice > 0 && p.stock > 0),
    [products]
  );

  const categories = useMemo(() => [
    'Todos',
    ...Array.from(new Set(wholesaleProducts.map(p => p.category))).sort((a, b) =>
      String(a).localeCompare(String(b))
    ),
  ], [wholesaleProducts]);

  const filtered = useMemo(() => {
    const raw = deferredSearch.trim();
    return wholesaleProducts
      .filter(p => {
        const matchSearch = !raw ||
          matchesSearch([p.name, p.category], raw) ||
          String(p.code || '').includes(raw);
        const matchCat = selectedCategory === 'Todos' || p.category === selectedCategory;
        return matchSearch && matchCat;
      })
      .sort((a, b) => {
        if (deferredSearch.trim()) return a.name.localeCompare(b.name);
        const aPromo = !!(a.promoActive && a.promoPrice && a.promoPrice > 0);
        const bPromo = !!(b.promoActive && b.promoPrice && b.promoPrice > 0);
        if (aPromo !== bPromo) return aPromo ? -1 : 1;
        const rand = (id: string) => {
          let h = shuffleSeed * 2654435761;
          for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 2246822519);
          return (h >>> 0) / 0xffffffff;
        };
        return rand(a.id) - rand(b.id);
      });
  }, [wholesaleProducts, deferredSearch, selectedCategory, shuffleSeed]);

  const addToCart = (product: Product) => {
    const price = product.wholesalePrice!;
    const minQty = product.wholesaleMinQty || 1;
    const existing = cart.find(i => i.productId === product.id);
    if (existing) {
      setCart(cart.map(i =>
        i.productId === product.id ? { ...i, quantity: i.quantity + minQty } : i
      ));
    } else {
      setCart([...cart, {
        productId: product.id,
        code: product.code,
        name: product.name,
        price,
        quantity: minQty,
        imageUrl: product.imageUrl,
        minQty,
      }]);
    }
    toast.success(`${product.name} adicionado`, { duration: 1500 });
  };

  const updateQty = (productId: string, delta: number) => {
    setCart(prev =>
      prev.map(i => {
        if (i.productId !== productId) return i;
        const newQty = i.quantity + delta;
        if (newQty < i.minQty) return i;
        return { ...i, quantity: newQty };
      })
    );
  };

  const removeFromCart = (productId: string) => {
    setCart(prev => prev.filter(i => i.productId !== productId));
  };

  const cartTotal = cart.reduce((s, i) => s + i.price * i.quantity, 0);
  const cartItemsCount = cart.reduce((s, i) => s + i.quantity, 0);

  const handleSendOrder = async () => {
    if (!customerName || !customerPhone) {
      toast.warning('Preencha seu nome e telefone.');
      return;
    }

    // Registra pedido no sistema (tempo real para todos os operadores)
    try {
      const res = await fetch('/api/public/order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerName,
          customerPhone,
          customerCompany,
          items: cart.map(i => ({
            productId: i.productId,
            name: i.name,
            quantity: i.quantity,
            price: i.price,
            unit: 'UN',
            code: i.code,
          })),
          total: cartTotal,
        }),
      });
      // O pedido segue pelo WhatsApp mesmo assim — só avisa que não entrou no sistema.
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        toast.warning(body.error || 'Não foi possível registrar o pedido no sistema; ele segue pelo WhatsApp.');
      }
    } catch {}

    // Abre WhatsApp com resumo do pedido
    if (settings?.phone) {
      const phoneStr = settings.phone.replace(/\D/g, '');
      let msg = `*PEDIDO ATACADO - ${settings.name}*\n\n`;
      if (customerCompany) msg += `*Empresa:* ${customerCompany}\n`;
      msg += `*Comprador:* ${customerName}\n`;
      msg += `*Telefone:* ${customerPhone}\n\n`;
      msg += `*Itens:*\n`;
      cart.forEach(i => {
        msg += `• ${i.quantity}x ${i.name} — ${formatCurrency(i.price * i.quantity)}\n`;
      });
      msg += `\n*Total: ${formatCurrency(cartTotal)}*`;
      window.open(`https://wa.me/55${phoneStr}?text=${encodeURIComponent(msg)}`, '_blank');
    }

    toast.success('Pedido enviado! Entraremos em contato em breve.');
    setCart([]);
    setIsCartOpen(false);
    setIsCheckout(false);
  };

  return (
    <div className="min-h-screen bg-amber-50/40 font-sans antialiased">
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700;800&display=swap');
        .atc-root { font-family: 'Inter', system-ui, sans-serif; }
        .atc-root * { font-family: inherit; }
        .hide-scrollbar::-webkit-scrollbar { display: none; }
        .hide-scrollbar { -ms-overflow-style: none; scrollbar-width: none; }
        @keyframes fadeUp {
          from { opacity: 0; transform: translateY(12px); }
          to   { opacity: 1; transform: translateY(0); }
        }
        .atc-card { animation: fadeUp 0.35s ease-out forwards; opacity: 0; }
        .atc-card:nth-child(1) { animation-delay: 0.03s; }
        .atc-card:nth-child(2) { animation-delay: 0.06s; }
        .atc-card:nth-child(3) { animation-delay: 0.09s; }
        .atc-card:nth-child(4) { animation-delay: 0.12s; }
        .atc-card:nth-child(n+5) { animation-delay: 0.15s; }
      `}</style>

      <div className="atc-root">
        {/* ── Header ── */}
        <header className={`sticky top-0 z-30 transition-all duration-300 ${scrolled ? 'bg-white/95 backdrop-blur-xl shadow-[0_1px_8px_rgba(0,0,0,0.08)]' : 'bg-white'}`}>
          <div className="max-w-7xl mx-auto px-4 sm:px-6">
            {/* Row 1: logo + nome + badge atacado + WhatsApp */}
            <div className="flex items-center gap-3.5 pt-3 pb-1">
              {logoUrl ? (
                <div className="shrink-0 h-[64px] w-[64px] sm:h-[80px] sm:w-[80px] rounded-2xl overflow-hidden bg-white ring-1 ring-stone-200/90 shadow-sm flex items-center justify-center p-1">
                  <img src={logoUrl} alt={settings?.name || 'Logo'} className="h-full w-full object-contain" />
                </div>
              ) : (
                <div className="shrink-0 h-[64px] w-[64px] sm:h-[80px] sm:w-[80px] bg-amber-500 rounded-2xl flex items-center justify-center shadow-sm">
                  <Store className="w-8 h-8 text-white" />
                </div>
              )}

              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h1 className="font-bold text-[16px] sm:text-[20px] text-zinc-900 leading-tight tracking-tight">
                    {settings?.name || 'Atacado'}
                  </h1>
                  <span className="bg-amber-500 text-white text-[10px] font-black px-2 py-0.5 rounded-full uppercase tracking-wider shrink-0">
                    ATACADO
                  </span>
                </div>
                <p className="text-[11px] text-zinc-400 font-semibold uppercase tracking-widest mt-0.5">
                  Tabela de Preços Atacado
                </p>
              </div>

              {settings?.phone && (
                <a
                  href={`https://wa.me/55${settings.phone.replace(/\D/g, '')}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="shrink-0 inline-flex items-center gap-2 rounded-full bg-[#25D366] px-3 py-2 sm:px-4 sm:py-2.5 text-white shadow-md hover:bg-[#1ebe5d] active:scale-95 transition-all"
                >
                  <svg viewBox="0 0 24 24" className="h-4 w-4 fill-white shrink-0">
                    <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/>
                  </svg>
                  <span className="font-semibold text-[13px] sm:text-[14px]">{settings.phone}</span>
                </a>
              )}
            </div>

            {/* Row 2: address */}
            {settings?.address && (
              <div className="pb-1.5 pt-0.5">
                <span className="flex items-center gap-1 text-[11px] text-zinc-400">
                  <MapPin className="w-3 h-3 shrink-0" />
                  {settings.address}
                </span>
              </div>
            )}

            {/* Search */}
            <div className="pb-3 pt-1">
              <div className={`relative transition-all duration-200 ${isSearchFocused ? 'scale-[1.01]' : ''}`}>
                <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-zinc-300" />
                <input
                  placeholder="Buscar produto..."
                  className="w-full h-11 pl-10 pr-4 bg-zinc-50 border border-zinc-100 rounded-2xl text-sm text-zinc-900 placeholder:text-zinc-300 focus:outline-none focus:ring-2 focus:ring-amber-400/30 focus:bg-white transition-all"
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                  onFocus={() => setIsSearchFocused(true)}
                  onBlur={() => setIsSearchFocused(false)}
                />
                {search && (
                  <button onClick={() => setSearch('')} className="absolute right-3 top-1/2 -translate-y-1/2 p-0.5 rounded-full hover:bg-zinc-200 transition-colors">
                    <X className="w-3.5 h-3.5 text-zinc-400" />
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Categories */}
          <div className="w-full border-t border-zinc-100">
            <div className="max-w-7xl mx-auto px-4 sm:px-6 py-2.5">
              <div className="flex overflow-x-auto hide-scrollbar gap-2">
                {categories.map(cat => (
                  <button
                    key={cat}
                    onClick={() => setSelectedCategory(cat)}
                    className={`whitespace-nowrap px-4 py-2 rounded-full text-[13px] font-medium transition-all shrink-0 ${
                      selectedCategory === cat
                        ? 'bg-amber-500 text-white shadow-sm shadow-amber-200'
                        : 'bg-white text-zinc-500 hover:text-zinc-700 hover:bg-zinc-50 border border-zinc-100'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </header>

        {/* Banner offline / loja fechada */}
        {isOrderingBlocked && (
          <div className="max-w-7xl mx-auto px-4 sm:px-6 pt-3">
            <div className="flex items-center gap-3 bg-amber-50 border border-amber-200 rounded-2xl px-4 py-3">
              <span className="text-xl shrink-0">{isOffline ? '🔒' : '🕐'}</span>
              <div>
                <p className="text-sm font-bold text-amber-800">
                  {isOffline ? 'Pedidos temporariamente desativados' : 'Loja fechada no momento'}
                </p>
                <p className="text-xs text-amber-600 mt-0.5">
                  {isOffline ? 'O catálogo está em modo de visualização. Em breve voltamos a aceitar pedidos!' : `${storeStatus?.text || 'Fora do horário de funcionamento'} — pedidos liberados quando abrirmos!`}
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Results count */}
        <div className="max-w-7xl mx-auto px-4 sm:px-6 pt-2 pb-1">
          <p className="text-[12px] text-zinc-400 font-medium">
            {filtered.length} {filtered.length === 1 ? 'produto' : 'produtos'} disponíveis para atacado
          </p>
        </div>

        {/* ── Product Grid ── */}
        <main className="max-w-7xl mx-auto px-4 sm:px-6 py-3 pb-32">
          <div className="grid grid-cols-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2 sm:gap-4">
            {filtered.map(product => {
              const cartItem = cart.find(i => i.productId === product.id);
              const minQty = product.wholesaleMinQty || 1;
              // Usa preço de caixa atacado; se não tiver, usa preço de caixa varejo como referência
              const boxDisplayPrice = (product.wholesaleBoxPrice && product.wholesaleBoxPrice > 0)
                ? product.wholesaleBoxPrice
                : (product.boxPrice && product.boxPrice > 0 ? product.boxPrice : 0);
              const boxIsWholesale = !!(product.wholesaleBoxPrice && product.wholesaleBoxPrice > 0);
              // boxQuantity pode ser 1 (default do banco) — tenta recuperar do packagesConfig
              let boxQty = (product.boxQuantity && product.boxQuantity > 1) ? product.boxQuantity : 0;
              let boxLabel = product.boxType
                ? product.boxType.charAt(0).toUpperCase() + product.boxType.slice(1)
                : 'Caixa';
              if (!boxQty && product.packagesConfig) {
                try {
                  const pkgs: Array<{ label: string; qty: number }> = JSON.parse(product.packagesConfig);
                  const pkg = pkgs.find(p => p.qty > 1);
                  if (pkg) {
                    boxQty = pkg.qty;
                    const lbl = pkg.label.replace(/\s*\d+\s*$/, '').trim();
                    boxLabel = lbl.charAt(0).toUpperCase() + lbl.slice(1);
                  }
                } catch { /* ignore */ }
              }
              const hasBox = boxDisplayPrice > 0;
              const discount = product.sellPrice > 0
                ? Math.round((1 - product.wholesalePrice! / product.sellPrice) * 100)
                : 0;

              return (
                <div key={product.id} className="atc-card">
                  <div className="bg-white rounded-2xl overflow-hidden flex flex-col h-full hover:shadow-lg hover:-translate-y-0.5 transition-all duration-200 border border-amber-100/60">
                    {/* Image */}
                    <div className="aspect-square bg-white relative overflow-hidden border-b border-zinc-100">
                      {product.imageUrl ? (
                        <img src={product.imageUrl} alt={product.name} className="w-full h-full object-contain p-2 sm:p-3" loading="lazy" />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-zinc-50 to-zinc-100">
                          <Package className="w-10 h-10 text-zinc-200" />
                        </div>
                      )}
                      {/* Discount badge */}
                      {discount >= 5 && (
                        <div className="absolute top-2 left-2">
                          <span className="bg-amber-500 text-white text-[10px] font-black px-2 py-0.5 rounded-full uppercase shadow-sm">
                            -{discount}% atacado
                          </span>
                        </div>
                      )}
                      {cartItem && (
                        <div className="absolute top-2 right-2">
                          <span className="bg-zinc-900 text-white text-[10px] font-bold w-5 h-5 rounded-full flex items-center justify-center shadow">
                            {cartItem.quantity}
                          </span>
                        </div>
                      )}
                    </div>

                    {/* Info */}
                    <div className="p-2 sm:p-4 flex flex-col flex-1 gap-1.5 sm:gap-2">
                      {product.code && (
                        <span className="text-[10px] text-zinc-300 font-medium">#{product.code}</span>
                      )}
                      <div>
                        <p className="text-[10px] font-semibold text-zinc-400 uppercase tracking-wider">{product.category}</p>
                        <h3 className="font-bold text-zinc-900 text-sm sm:text-[15px] leading-snug mt-0.5">{product.name}</h3>
                      </div>

                      {/* Prices */}
                      <div className="space-y-1.5 mt-1">
                        {/* Varejo (reference) */}
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] text-zinc-400">Varejo</span>
                          <span className="text-[11px] text-zinc-400 line-through">{formatCurrency(product.sellPrice)}</span>
                        </div>

                        {/* Box price — destaque */}
                        {hasBox && (
                          <div className="flex items-center justify-between bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
                            <div>
                              <p className="text-[10px] font-bold text-amber-700 uppercase tracking-wider">
                                {boxLabel}{boxQty > 1 ? ` c/ ${boxQty} UN` : ''}
                                {!boxIsWholesale && <span className="ml-1 text-amber-500 normal-case font-normal">(ref.)</span>}
                              </p>
                              <p className="text-xl font-black text-amber-600">{formatCurrency(boxDisplayPrice)}</p>
                            </div>
                            {boxQty > 1 && (
                              <p className="text-[10px] text-amber-500">
                                {formatCurrency(boxDisplayPrice / boxQty)}/un
                              </p>
                            )}
                          </div>
                        )}

                        {/* Atacado / un — só ganha destaque quando não há preço de fardo pra puxar a atenção */}
                        <div className={`flex items-center justify-between rounded-xl px-3 py-2 ${hasBox ? 'bg-zinc-50' : 'bg-amber-50 border border-amber-200'}`}>
                          <div>
                            <p className={`text-[10px] font-bold uppercase tracking-wider ${hasBox ? 'text-zinc-500' : 'text-amber-700'}`}>Atacado / un</p>
                            <p className={`font-black ${hasBox ? 'text-base text-zinc-700' : 'text-xl text-amber-600'}`}>{formatCurrency(product.wholesalePrice!)}</p>
                          </div>
                          {minQty > 1 && (
                            <div className="text-right">
                              <p className={`text-[10px] ${hasBox ? 'text-zinc-400' : 'text-amber-500'}`}>Mín.</p>
                              <p className={`text-sm font-black ${hasBox ? 'text-zinc-600' : 'text-amber-600'}`}>{minQty} UN</p>
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Add button */}
                      <div className="mt-auto pt-1">
                        {!isOrderingBlocked && cartItem ? (
                          <div className="flex items-center justify-between bg-zinc-50 rounded-xl p-1">
                            <button
                              onClick={() => updateQty(product.id, -minQty)}
                              className="w-9 h-9 flex items-center justify-center bg-white rounded-lg shadow-sm text-zinc-700 hover:bg-zinc-100 active:scale-95 transition-all"
                            >
                              <Minus className="w-3.5 h-3.5" />
                            </button>
                            <span className="font-black text-sm text-zinc-900">{cartItem.quantity} UN</span>
                            <button
                              onClick={() => updateQty(product.id, minQty)}
                              className="w-9 h-9 flex items-center justify-center bg-white rounded-lg shadow-sm text-zinc-700 hover:bg-zinc-100 active:scale-95 transition-all"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ) : (
                          <button
                            onClick={() => { if (isOrderingBlocked) { offlineToast(); return; } addToCart(product); }}
                            className={`w-full h-10 rounded-xl text-[13px] font-bold transition-all ${isOrderingBlocked ? 'bg-zinc-100 text-zinc-500 cursor-not-allowed' : 'bg-amber-500 hover:bg-amber-600 active:scale-[0.98] text-white'}`}
                          >
                            {minQty > 1 ? `Pedir ${minQty} UN` : 'Adicionar'}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {filtered.length === 0 && (
            <div className="text-center py-20">
              <Package className="w-12 h-12 mx-auto mb-4 text-zinc-200" />
              <p className="text-zinc-400 text-sm font-medium">Nenhum produto encontrado</p>
              <p className="text-zinc-300 text-xs mt-1">Tente buscar por outro termo</p>
            </div>
          )}
        </main>

        {/* ── Floating Cart ── */}
        <AnimatePresence>
          {cartItemsCount > 0 && !isCartOpen && (
            <motion.div
              initial={{ y: 80, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 80, opacity: 0 }}
              transition={{ type: 'spring', damping: 20, stiffness: 300 }}
              className="fixed bottom-5 left-4 right-4 z-40 max-w-lg mx-auto"
            >
              <button
                onClick={() => setIsCartOpen(true)}
                className="w-full bg-amber-500 text-white px-5 py-4 rounded-2xl shadow-[0_8px_32px_rgba(245,158,11,0.35)] flex items-center justify-between hover:bg-amber-600 active:scale-[0.99] transition-all"
              >
                <div className="flex items-center gap-3">
                  <div className="relative">
                    <ShoppingCart className="w-5 h-5" />
                    <span className="absolute -top-2 -right-2 bg-white text-amber-600 text-[10px] font-black w-4 h-4 rounded-full flex items-center justify-center">
                      {cartItemsCount}
                    </span>
                  </div>
                  <span className="font-semibold text-sm">Ver pedido</span>
                </div>
                <span className="font-bold text-base">{formatCurrency(cartTotal)}</span>
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        {/* ── Cart / Checkout Sheet ── */}
        <AnimatePresence>
          {isCartOpen && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 bg-black/40 backdrop-blur-sm z-50 flex flex-col justify-end sm:justify-center sm:p-4"
              onClick={e => e.target === e.currentTarget && (setIsCartOpen(false), setIsCheckout(false))}
            >
              <motion.div
                initial={{ y: '100%' }}
                animate={{ y: 0 }}
                exit={{ y: '100%' }}
                transition={{ type: 'spring', damping: 28, stiffness: 280 }}
                className="bg-white w-full sm:max-w-md sm:mx-auto sm:rounded-2xl rounded-t-2xl h-[85vh] sm:h-auto sm:max-h-[85vh] flex flex-col overflow-hidden"
              >
                {/* Modal Header */}
                <div className="px-5 py-4 flex items-center justify-between shrink-0 border-b border-zinc-100">
                  <div className="flex items-center gap-3">
                    {isCheckout && (
                      <button onClick={() => setIsCheckout(false)} className="p-1.5 -ml-1.5 rounded-lg text-zinc-400 hover:text-zinc-900 hover:bg-zinc-50 transition-all">
                        <ArrowLeft className="w-5 h-5" />
                      </button>
                    )}
                    <h2 className="text-lg font-bold text-zinc-900">
                      {isCheckout ? 'Seus Dados' : 'Pedido Atacado'}
                    </h2>
                    {!isCheckout && cartItemsCount > 0 && (
                      <span className="text-xs text-amber-600 font-bold bg-amber-50 px-2 py-0.5 rounded-full">
                        {cartItemsCount} UN
                      </span>
                    )}
                  </div>
                  <button onClick={() => { setIsCartOpen(false); setIsCheckout(false); }} className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-900 hover:bg-zinc-50 transition-all">
                    <X className="w-5 h-5" />
                  </button>
                </div>

                {/* Modal Body */}
                <div className="flex-1 overflow-y-auto px-5 py-4">
                  {!isCheckout ? (
                    <div className="space-y-2">
                      {cart.map(item => (
                        <div key={item.productId} className="flex gap-3 items-center p-3 rounded-xl bg-zinc-50/80 group/item">
                          <div className="flex-1 min-w-0">
                            <h4 className="font-semibold text-zinc-900 text-sm truncate">{item.name}</h4>
                            <p className="text-zinc-500 text-xs mt-0.5">
                              {formatCurrency(item.price)} × {item.quantity} UN = <span className="font-bold text-zinc-800">{formatCurrency(item.price * item.quantity)}</span>
                            </p>
                            <p className="text-[10px] text-amber-500 mt-0.5">Mín. {item.minQty} UN por pedido</p>
                          </div>
                          <div className="flex items-center gap-1.5 bg-white rounded-lg p-0.5 shadow-sm border border-zinc-100">
                            <button onClick={() => updateQty(item.productId, -item.minQty)} className="w-7 h-7 flex items-center justify-center rounded-md text-zinc-500 hover:bg-zinc-50 transition-all">
                              <Minus className="w-3 h-3" />
                            </button>
                            <span className="font-bold text-xs w-8 text-center text-zinc-900">{item.quantity}</span>
                            <button onClick={() => updateQty(item.productId, item.minQty)} className="w-7 h-7 flex items-center justify-center rounded-md text-zinc-500 hover:bg-zinc-50 transition-all">
                              <Plus className="w-3 h-3" />
                            </button>
                          </div>
                          <button onClick={() => removeFromCart(item.productId)} className="p-1.5 rounded-lg text-zinc-300 hover:text-red-500 hover:bg-red-50 transition-all opacity-0 group-hover/item:opacity-100">
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="space-y-4">
                      <p className="text-xs text-zinc-400">Preencha seus dados para enviar o pedido via WhatsApp.</p>
                      <div className="space-y-2.5">
                        <input
                          placeholder="Empresa / Razão Social (opcional)"
                          className="w-full h-11 px-4 bg-zinc-50 border-0 rounded-xl text-sm text-zinc-900 placeholder:text-zinc-300 focus:outline-none focus:ring-2 focus:ring-amber-400/30 focus:bg-white transition-all"
                          value={customerCompany}
                          onChange={e => setCustomerCompany(e.target.value)}
                        />
                        <input
                          placeholder="Seu nome *"
                          className="w-full h-11 px-4 bg-zinc-50 border-0 rounded-xl text-sm text-zinc-900 placeholder:text-zinc-300 focus:outline-none focus:ring-2 focus:ring-amber-400/30 focus:bg-white transition-all"
                          value={customerName}
                          onChange={e => setCustomerName(e.target.value)}
                        />
                        <input
                          placeholder="WhatsApp * (85) 90000-0000"
                          type="tel"
                          inputMode="tel"
                          maxLength={15}
                          className="w-full h-11 px-4 bg-zinc-50 border-0 rounded-xl text-sm text-zinc-900 placeholder:text-zinc-300 focus:outline-none focus:ring-2 focus:ring-amber-400/30 focus:bg-white transition-all"
                          value={customerPhone}
                          onChange={e => setCustomerPhone(formatPhone(e.target.value))}
                        />
                      </div>
                      {/* Summary */}
                      <div className="bg-zinc-50 rounded-xl p-3 space-y-1.5">
                        {cart.map(i => (
                          <div key={i.productId} className="flex justify-between text-xs text-zinc-600">
                            <span className="truncate pr-2">{i.quantity}× {i.name}</span>
                            <span className="font-semibold text-zinc-800 shrink-0">{formatCurrency(i.price * i.quantity)}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {/* Modal Footer */}
                <div className="px-5 py-4 bg-white border-t border-zinc-100 shrink-0">
                  <div className="flex justify-between items-center mb-3">
                    <span className="text-sm text-zinc-500">Total</span>
                    <span className="text-xl font-black text-amber-600">{formatCurrency(cartTotal)}</span>
                  </div>
                  {isOrderingBlocked ? (
                    <div className="w-full rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 text-center">
                      <p className="text-sm font-bold text-amber-800">
                        {isOffline ? '🔒 Pedidos temporariamente indisponíveis' : '🕐 Loja fechada no momento'}
                      </p>
                      <p className="text-xs text-amber-600 mt-0.5">
                        {isOffline ? 'Em breve voltamos a aceitar pedidos!' : storeStatus?.text || 'Volte no horário de funcionamento!'}
                      </p>
                    </div>
                  ) : !isCheckout ? (
                    <button
                      className="w-full h-12 bg-amber-500 hover:bg-amber-600 text-white rounded-xl text-sm font-bold active:scale-[0.99] transition-all disabled:opacity-40"
                      disabled={cart.length === 0}
                      onClick={() => setIsCheckout(true)}
                    >
                      Continuar
                    </button>
                  ) : (
                    <button
                      className="w-full h-12 bg-[#25D366] hover:bg-[#1fb855] text-white rounded-xl text-sm font-bold flex items-center justify-center gap-2 active:scale-[0.99] transition-all shadow-lg shadow-green-500/20"
                      onClick={handleSendOrder}
                    >
                      <Send className="w-4 h-4" />
                      Enviar Pedido via WhatsApp
                    </button>
                  )}
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
