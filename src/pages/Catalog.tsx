import React, { useState, useEffect, useMemo, useRef, useDeferredValue } from 'react';
import { Product, CompanySettings, SaleItem, computeCardFee } from '@/store/data';
import { ShoppingBag, Search, Plus, Minus, Trash2, MapPin, Phone, User, Store, ArrowLeft, ArrowRight, X, Package, Info, CreditCard, DollarSign, Banknote, Zap, Bike, MessageCircle, ChevronLeft, ChevronRight, Beer, Wine, Flame, Sparkles, Snowflake, CupSoda, LayoutGrid, Tag, Truck } from 'lucide-react';
import { formatCurrency, companyLogoUrl, formatPhone, saleUnitOf, matchesSearch } from '@/lib/utils';
import { startUpdateWatcher } from '@/lib/appUpdate';
import { BeerType, BEER_TYPE_OPTIONS, detectBeerType, getBeerTypeBadge } from '@/lib/beer';
import { toast } from 'sonner';

// Fontes do catálogo (só nesta página — o painel continua com as dele).
const CATALOG_FONTS_HREF = 'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800;900&display=swap';

// Foto otimizada pelo servidor (/api/public/product-image) no tamanho pedido;
// outras URLs (legado) passam como estão.
const withWidth = (url: string | undefined | null, w: number) =>
  url && url.startsWith('/api/public/product-image/') ? `${url}&w=${w}` : (url || '');
const imgSrcSet = (url: string | undefined | null) =>
  url && url.startsWith('/api/public/product-image/') ? `${url}&w=320 320w, ${url}&w=480 480w` : undefined;
// Mesmo "sizes" do card em todo lugar que mostra a foto pequena: o navegador
// escolhe o MESMO arquivo e reaproveita o que já baixou (abre na hora)
const CARD_IMG_SIZES = '(min-width: 1024px) 180px, 45vw';
// Foto grande (800px) do detalhe: começa a baixar quando o dedo/mouse
// encosta no produto, antes mesmo do clique terminar
const prefetchedBig = new Set<string>();
const prefetchBigImage = (url: string | undefined | null) => {
  const big = withWidth(url, 800);
  if (!big || prefetchedBig.has(big)) return;
  prefetchedBig.add(big);
  const img = new Image();
  img.decoding = 'async';
  img.src = big;
};
// Link de foto quebrado no cadastro: esconde o ícone de imagem quebrada do navegador
const hideBrokenImg = (e: React.SyntheticEvent<HTMLImageElement>) => { e.currentTarget.style.visibility = 'hidden'; };

// "CERVEJA LATA" → "Cerveja lata" (só na exibição; o filtro usa o valor original)
const prettyCategory = (c: string) => {
  const lower = String(c || '').toLocaleLowerCase('pt-BR');
  return lower.charAt(0).toLocaleUpperCase('pt-BR') + lower.slice(1);
};

const promoOf = (p: Product) => !!(p.promoActive && p.promoPrice && p.promoPrice > 0);
const priceOf = (p: Product) => (promoOf(p) ? p.promoPrice! : p.sellPrice);

// Helper para exibição limpa de títulos e especificações (Lata, Long Neck, 350 ml, etc.)
const getCatalogProductDisplay = (p: Product) => {
  const rawName = (p.name || '').trim();

  // Kits / Combos
  if (p.isKit || /\b(kit|combo)\b/i.test(rawName) || rawName.includes('+')) {
    return {
      title: rawName,
      subtitle: (p.description || '').trim() || (rawName.includes('+') ? 'Combo Especial' : 'Kit Especial'),
      containerLabel: 'Combo',
      vol: '',
    };
  }

  const volumeRegex = /\b(\d+(?:[.,]\d+)?\s*(?:mll?|litros?|l|kg|g))\b/i;
  const containerTypeRegex = /\b(lata|lt|long\s*neck|l\s*\/?\s*n|ln|garrafa|gf|pet|pack|retorn[aá]vel|ret|descart[aá]vel|desc)\b/i;

  const volMatch = rawName.match(volumeRegex);
  const containerMatch = rawName.match(containerTypeRegex);

  let cleanTitle = rawName;
  if (volMatch) cleanTitle = cleanTitle.replace(volumeRegex, '');
  if (containerMatch) cleanTitle = cleanTitle.replace(containerTypeRegex, '');

  let containerLabel = '';
  if (containerMatch) {
    const raw = containerMatch[1].toLowerCase().replace(/[\s/]/g, '');
    if (raw === 'lata' || raw === 'lt') containerLabel = 'Lata';
    else if (raw === 'longneck' || raw === 'ln') containerLabel = 'Long Neck';
    else if (raw === 'garrafa' || raw === 'gf') containerLabel = 'Garrafa';
    else if (raw === 'pet') containerLabel = 'PET';
    else if (raw === 'pack') containerLabel = 'Pack';
    else if (raw.startsWith('ret')) containerLabel = 'Retornável';
    else if (raw.startsWith('desc')) containerLabel = 'Descartável';
  }

  cleanTitle = cleanTitle
    .replace(/^[-–—•·/\\,]\s*/g, '')
    .replace(/[-–—•·/\\,]\s*$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (!cleanTitle) cleanTitle = rawName;

  let vol = '';
  if (volMatch) {
    vol = volMatch[1].trim()
      .replace(/(\d+)\s*mll?/i, '$1 ml')
      .replace(/(\d+)\s*(g|kg)/i, '$1 $2')
      .replace(/(\d+)\s*l(itros?)?/i, '$1 L');
  } else if (p.packageWeightGrams && p.packageWeightGrams > 0) {
    vol = p.packageWeightGrams >= 1000 ? `${(p.packageWeightGrams / 1000).toFixed(1)} kg` : `${p.packageWeightGrams} g`;
  }

  const parts = [containerLabel, vol].filter(Boolean);
  const subtitle = parts.length > 0 ? parts.join(' • ') : (p.unit || 'Unidade');

  return {
    title: cleanTitle,
    subtitle,
    containerLabel,
    vol,
  };
};

// Faixa dos destaques de Ofertas
const DEALS_AUTOPLAY_MS = 4000;
function DealsCarousel({ count, children }: { count: number; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const pausedRef = useRef(false);
  const [canPrev, setCanPrev] = useState(false);
  const [canNext, setCanNext] = useState(false);

  const updateArrows = () => {
    const el = ref.current;
    if (!el) return;
    setCanPrev(el.scrollLeft > 4);
    setCanNext(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  };

  const step = (dir: 1 | -1) => {
    const el = ref.current;
    const card = el?.querySelector('article') as HTMLElement | null;
    if (!el || !card) return;
    const gap = parseFloat(getComputedStyle(el).columnGap) || 12;
    const atEnd = el.scrollLeft + el.clientWidth >= el.scrollWidth - 4;
    if (dir === 1 && atEnd) el.scrollTo({ left: 0, behavior: 'smooth' });
    else el.scrollBy({ left: dir * (card.offsetWidth + gap), behavior: 'smooth' });
  };

  useEffect(() => {
    updateArrows();
    const onResize = () => updateArrows();
    window.addEventListener('resize', onResize);
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const timer = reduce ? undefined : window.setInterval(() => {
      const el = ref.current;
      if (!el || pausedRef.current || document.visibilityState !== 'visible') return;
      if (el.scrollWidth <= el.clientWidth + 4) return;
      step(1);
    }, DEALS_AUTOPLAY_MS);
    return () => { window.removeEventListener('resize', onResize); if (timer) clearInterval(timer); };
  }, [count]);

  const pause = () => { pausedRef.current = true; };
  const resume = () => { pausedRef.current = false; };
  const arrow = 'absolute top-1/2 z-10 hidden h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-white text-zinc-900 shadow-[0_4px_14px_rgba(24,24,27,0.25)] transition-opacity hover:bg-amber-400 lg:flex';

  return (
    <div className="relative" onMouseEnter={pause} onMouseLeave={resume} onFocusCapture={pause} onBlurCapture={resume}>
      <div
        ref={ref}
        onScroll={updateArrows}
        onTouchStart={pause}
        onTouchEnd={() => setTimeout(resume, 6000)}
        className="cat-scroll flex snap-x snap-mandatory scroll-px-4 gap-3 overflow-x-auto px-4 lg:scroll-px-0 lg:gap-4 lg:px-0"
      >
        {children}
      </div>
      <button type="button" aria-label="Ofertas anteriores" onClick={() => step(-1)} className={`${arrow} -left-4 ${canPrev ? '' : 'pointer-events-none opacity-0'}`}>
        <ChevronLeft className="h-5 w-5" strokeWidth={2.6} />
      </button>
      <button type="button" aria-label="Próximas ofertas" onClick={() => step(1)} className={`${arrow} -right-4 ${canNext ? '' : 'pointer-events-none opacity-0'}`}>
        <ChevronRight className="h-5 w-5" strokeWidth={2.6} />
      </button>
    </div>
  );
}

const UnitTag = ({ product, dark = false }: { product: Product; dark?: boolean }) => (
  <span className={`inline-block shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-extrabold leading-none tracking-wide ${dark ? 'bg-white/10 text-stone-300 border border-white/10' : 'bg-white/95 text-zinc-800 shadow-sm border border-stone-200/60'}`}>
    {saleUnitOf(product)}
  </span>
);

const getCategoryIcon = (category: string) => {
  const norm = (category || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  if (norm.includes('oferta') || norm.includes('promo')) return Tag;
  if (norm.includes('cervej') || norm.includes('chopp')) return Beer;
  if (norm.includes('destilad') || norm.includes('whisky') || norm.includes('vodka') || norm.includes('gin') || norm.includes('vinho') || norm.includes('espumante') || norm.includes('licor') || norm.includes('cacha')) return Wine;
  if (norm.includes('gelo') || norm.includes('carva') || norm.includes('congel')) return Snowflake;
  if (norm.includes('energet') || norm.includes('energy')) return Zap;
  if (norm.includes('refriger') || norm.includes('suco') || norm.includes('sem alcool') || norm.includes('agua') || norm.includes('bebida')) return CupSoda;
  if (norm.includes('kit') || norm.includes('combo')) return Sparkles;
  if (norm === 'todos') return LayoutGrid;
  return Package;
};

export default function Catalog() {
  const headerRef = useRef<HTMLElement | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [settings, setSettings] = useState<CompanySettings | null>(null);
  const [shuffleSeed] = useState(() => Math.random());
  // Bloco Ofertas: além dos destaques, abre as demais promoções
  const [showAllOffers, setShowAllOffers] = useState(false);
  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('Todos');
  const [selectedBeerType, setSelectedBeerType] = useState<BeerType | 'all'>('all');
  // Foto grande do detalhe já carregou (id do produto) — até lá fica a do card
  const [bigImageReady, setBigImageReady] = useState<string | null>(null);
  // Ordem dos blocos definida em Produtos → Categorias (nomes, na ordem)
  const [categoryOrder, setCategoryOrder] = useState<string[]>([]);
  const [cart, setCart] = useState<SaleItem[]>([]);
  const [isCartOpen, setIsCartOpen] = useState(false);
  const [isCheckout, setIsCheckout] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [modalQty, setModalQty] = useState(1);
  const [isInfoOpen, setIsInfoOpen] = useState(false);
  const [infoTab, setInfoTab] = useState<'sobre' | 'horario' | 'pagamento'>('sobre');


  // Customer Info
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerAddress, setCustomerAddress] = useState('');
  const [deliveryMethod, setDeliveryMethod] = useState<'delivery' | 'pickup'>('delivery');
  const [paymentMethod, setPaymentMethod] = useState<'Pix' | 'Dinheiro' | 'Débito' | 'Crédito' | null>(null);
  const [customerAutoFilled, setCustomerAutoFilled] = useState(false);

  const lookupCustomerByPhone = async (phone: string) => {
    const digits = phone.replace(/\D/g, '');
    // O servidor só responde com o telefone completo (DDD + número).
    if (digits.length < 10) return;
    try {
      const res = await fetch(`/api/public/customer-lookup?phone=${digits}`);
      if (!res.ok) return;
      const data = await res.json();
      if (data?.name) {
        if (!customerName) setCustomerName(data.name);
        setCustomerAutoFilled(true);
        setTimeout(() => setCustomerAutoFilled(false), 3000);
      }
    } catch { /* silencioso */ }
  };

  // Delivery CEP state
  const [cep, setCep] = useState('');
  const [cepLoading, setCepLoading] = useState(false);
  const [cepData, setCepData] = useState<{ street: string; neighborhood: string; city: string; state: string } | null>(null);
  const [houseNumber, setHouseNumber] = useState('');
  // Taxa da faixa de distância do cliente (bruta). A taxa cobrada é
  // `deliveryFee` lá embaixo: a faixa grátis só vale a partir do mínimo.
  const [tierDeliveryFee, setDeliveryFee] = useState<number | null>(null);
  const [deliveryOutOfRange, setDeliveryOutOfRange] = useState(false);

  const [clockTick, setClockTick] = useState(0);
  const [dataLoaded, setDataLoaded] = useState(false);
  const [logoUrl, setLogoUrl] = useState<string | null>(null);

  // Ref atualizada a cada render — o watcher de versão (efeito de mount) lê o
  // estado atual do carrinho sem re-registrar o intervalo
  const cartBusyRef = useRef(false);
  cartBusyRef.current = cart.length > 0 || isCheckout;

  // Após deploy: recarrega sozinho quando detectar versão nova, mas nunca com
  // carrinho em uso — nesse caso re-tenta a cada ciclo até estar seguro
  useEffect(() => startUpdateWatcher({ canReload: () => !cartBusyRef.current }), []);

  useEffect(() => {
    let lastFetchAt = 0;
    const POLL_INTERVAL = 90_000; // servidor cacheia 300s; 90s equilibra frescor e economia de rede

    const load = async () => {
      const now = Date.now();
      if (now - lastFetchAt < 1000) return; // debounce para evitar duplos disparos
      lastFetchAt = now;
      try {
        // Primeira carga: usa os dados pré-buscados pelo script inline do index.html
        // (fetch disparado em paralelo com o download do JS) — consumidos uma única vez
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const pre = (window as any).__catalogPreload as Promise<{ products?: Product[]; settings?: CompanySettings; categoryOrder?: string[] } | null> | undefined;
        if (pre) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (window as any).__catalogPreload = undefined;
          const data = await pre;
          if (data) {
            setProducts(data.products || []);
            setSettings(data.settings || null);
            setCategoryOrder(Array.isArray(data.categoryOrder) ? data.categoryOrder : []);
            setDataLoaded(true);
            return;
          }
        }
        // no-store: sem isso, o próprio navegador podia servir a resposta em
        // cache (Cache-Control max-age) mesmo quando o socket manda recarregar
        // na hora — derrotando a atualização em tempo real
        const res = await fetch('/api/public/catalog', { cache: 'no-store' });
        if (res.ok) {
          const data = await res.json();
          setProducts(data.products || []);
          setSettings(data.settings || null);
          setCategoryOrder(Array.isArray(data.categoryOrder) ? data.categoryOrder : []);
          setDataLoaded(true);
        }
      } catch {}
    };

    // Logo separada do payload (~2 MB a menos por carga); fresh=true fura o cache
    // HTTP quando a logo acabou de ser alterada nas configurações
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
    const dataInterval = setInterval(() => {
      if (document.visibilityState === 'visible') load();
    }, POLL_INTERVAL);
    const clockInterval = setInterval(() => setClockTick(t => t + 1), 60_000);
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') load();
    };
    const handleFocus = () => load();
    const handleSettingsUpdated = () => {
      lastFetchAt = 0;
      load();
      loadLogo(true);
    };
    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('settingsUpdated', handleSettingsUpdated);
    window.addEventListener('companySettingsUpdated', handleSettingsUpdated);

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
      // Recebe push direto (terminais logados na sala auth)
      socket.on('data:push', ({ model, record }: { model?: string; record?: any }) => {
        if (model === 'companySettings') {
          lastFetchAt = 0;
          if (record) {
            setSettings(prev => ({ ...(prev || {}), ...record }));
          }
          load();
          loadLogo(true);
        } else if (model === 'product' || model === 'products') {
          lastFetchAt = 0;
          load();
        }
      });
    });

    return () => {
      clearInterval(dataInterval);
      clearInterval(clockInterval);
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('settingsUpdated', handleSettingsUpdated);
      window.removeEventListener('companySettingsUpdated', handleSettingsUpdated);
      socket?.disconnect();
    };
  }, []);

  useEffect(() => {
    const handleScroll = () => setScrolled(window.scrollY > 20);
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  useEffect(() => {
    if (document.querySelector(`link[href="${CATALOG_FONTS_HREF}"]`)) return;
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = CATALOG_FONTS_HREF;
    document.head.appendChild(link);
  }, []);

  const CATALOG_DAYS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab'];
  const CATALOG_DAY_NAMES = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];

  const parsedHours = useMemo((): Record<string, { open: boolean; from: string; to: string }> => {
    try { return JSON.parse(settings?.businessHours || '{}'); } catch { return {}; }
  }, [settings?.businessHours]);

  const parsedPayments = useMemo(() => {
    const raw = settings?.acceptedPayments || '';
    return raw ? raw.split(',').map((p: string) => p.trim()).filter(Boolean) : [];
  }, [settings?.acceptedPayments]);

  const storeStatus = useMemo(() => {
    if (!settings?.businessHours) return null;
    const now = new Date();
    const nowMins = now.getHours() * 60 + now.getMinutes();

    // Verifica se hoje está aberto (suporta fechamento após meia-noite, ex: 09:00–02:00)
    const checkOpen = (dayKey: string): boolean => {
      const day = parsedHours[dayKey];
      if (!day?.open || !day.from || !day.to) return false;
      const openMins = parseInt(day.from) * 60 + parseInt(day.from.split(':')[1]);
      const closeMins = parseInt(day.to) * 60 + parseInt(day.to.split(':')[1]);
      const [fh, fm] = day.from.split(':').map(Number);
      const [th, tm] = day.to.split(':').map(Number);
      const open = fh * 60 + fm;
      const close = th * 60 + tm;
      // Se fecha após meia-noite (close < open): aberto se nowMins >= open OU nowMins <= close
      return close < open ? (nowMins >= open || nowMins <= close) : (nowMins >= open && nowMins <= close);
    };

    const todayKey = CATALOG_DAYS[now.getDay()];
    if (checkOpen(todayKey)) {
      return { open: true, text: `Aberto · Fecha às ${parsedHours[todayKey].to}` };
    }

    // Verifica se está no horário after-midnight do dia anterior
    const yestIdx = (now.getDay() + 6) % 7;
    const yestKey = CATALOG_DAYS[yestIdx];
    const yest = parsedHours[yestKey];
    if (yest?.open && yest.from && yest.to) {
      const [th, tm] = yest.to.split(':').map(Number);
      const [fh, fm] = yest.from.split(':').map(Number);
      const close = th * 60 + tm;
      const open = fh * 60 + fm;
      if (close < open && nowMins <= close) {
        return { open: true, text: `Aberto · Fecha às ${yest.to}` };
      }
    }

    // Próxima abertura
    for (let i = 1; i <= 7; i++) {
      const nextIdx = (now.getDay() + i) % 7;
      const nextKey = CATALOG_DAYS[nextIdx];
      const nextDay = parsedHours[nextKey];
      if (nextDay?.open && nextDay.from) {
        const label = i === 1 ? 'amanhã' : CATALOG_DAY_NAMES[nextIdx];
        return { open: false, text: `Fechado · Abre ${label} às ${nextDay.from}` };
      }
    }
    return { open: false, text: 'Fechado' };
  }, [parsedHours, settings?.businessHours, clockTick]);

  const deferredSearch = useDeferredValue(search);

  const productMap = useMemo(() => new Map(products.map(p => [p.id, p])), [products]);

  // For kits, stock is the minimum of floor(componentStock / qty) across all components
  const getEffectiveStock = (product: Product): number => {
    if (!product.isKit || !product.kitItems?.length) return product.stock;
    const quantities = product.kitItems.map(ki => {
      const comp = productMap.get(ki.productId);
      return comp ? Math.floor(comp.stock / ki.quantity) : 0;
    });
    if (quantities.length === 0) return 0;
    return Math.floor(Math.min(...quantities));
  };

  const isOffline = settings?.catalogOnline === false;
  const isClosedByHours = storeStatus !== null && !storeStatus.open;
  const isOrderingBlocked = isOffline || isClosedByHours;

  // Entrega só até deliveryUntil (ex.: 22:00). Depois disso o pedido ainda
  // sai, mas a entrega é combinada com o atendente (sem taxa automática).
  // A madrugada (até 06:00) conta como "depois do horário".
  const deliveryUntil = /^\d{1,2}:\d{2}$/.test((settings?.deliveryUntil || '').trim()) ? settings!.deliveryUntil!.trim() : null;
  const isAfterDeliveryHours = useMemo(() => {
    if (!deliveryUntil) return false;
    const [h, m] = deliveryUntil.split(':').map(Number);
    const limit = h * 60 + m;
    const now = new Date();
    const nowMins = now.getHours() * 60 + now.getMinutes();
    const EARLY = 6 * 60;
    return limit < EARLY ? (nowMins >= limit && nowMins < EARLY) : (nowMins >= limit || nowMins < EARLY);
  }, [deliveryUntil, clockTick]);

  const offlineToast = () => {
    if (isOffline) {
      toast('🔒 Pedidos temporariamente indisponíveis. Em breve voltamos!', { duration: 3000 });
    } else {
      toast('🕐 Loja fechada no momento. Volte no horário de funcionamento!', { duration: 3500 });
    }
  };

  const isOutOfStock = (product: Product): boolean => {
    const effectivePrice = product.promoActive && product.promoPrice && product.promoPrice > 0
      ? product.promoPrice
      : product.sellPrice;
    return getEffectiveStock(product) <= 0 || effectivePrice <= 0;
  };

  // Só o que dá pra comprar aparece: esgotado (ou sem preço) e inativo saem
  // da grade, das categorias e das contagens. productMap continua com tudo —
  // o estoque de um kit vem dos componentes.
  const visibleProducts = useMemo(
    () => products.filter(p => p.isActive !== false && !isOutOfStock(p)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [products, productMap]
  );

  const isKitCategoryName = (c: string) => {
    const norm = (c || '').trim().toLowerCase();
    return norm === 'kit' || norm === 'combos' || norm === 'combo';
  };
  const isKitProduct = (p: Product) => !!(p.isKit || isKitCategoryName(p.category || ''));

  const hasPromos = useMemo(() => visibleProducts.some(p => p.promoActive && p.promoPrice && p.promoPrice > 0), [visibleProducts]);
  const hasKits = useMemo(() => visibleProducts.some(isKitProduct), [visibleProducts]);
  const categories = useMemo(() => {
    const rawCategories = Array.from(
      new Set(visibleProducts.map(p => p.category?.trim()).filter(Boolean) as string[])
    ).filter(c => !isKitCategoryName(c));

    const sortedCats = rawCategories.sort((a, b) => {
      const getOrderIndex = (cat: string) => {
        const exact = categoryOrder.indexOf(cat);
        if (exact >= 0) return exact;
        const upper = categoryOrder.findIndex(c => c.toUpperCase() === cat.toUpperCase());
        return upper >= 0 ? upper : Number.MAX_SAFE_INTEGER;
      };
      const ra = getOrderIndex(a);
      const rb = getOrderIndex(b);
      if (ra !== rb) return ra - rb;
      return a.localeCompare(b, 'pt-BR');
    });

    return [
      'Todos',
      ...(hasPromos ? ['Ofertas'] : []),
      ...(hasKits ? ['Kit'] : []),
      ...sortedCats,
    ];
  }, [visibleProducts, hasPromos, hasKits, categoryOrder]);

  // Categoria escolhida ficou sem nada disponível (último item esgotou): volta pra Todos
  useEffect(() => {
    if (dataLoaded && !categories.includes(selectedCategory)) setSelectedCategory('Todos');
  }, [categories, selectedCategory, dataLoaded]);

  // Hash estável por sessão pré-computado uma vez por lista de produtos
  const productRandMap = useMemo(() => {
    const seed = shuffleSeed * 2654435761;
    const m = new Map<string, number>();
    for (const p of products) {
      let h = seed;
      for (let i = 0; i < p.id.length; i++) h = Math.imul(h ^ p.id.charCodeAt(i), 2246822519);
      m.set(p.id, (h >>> 0) / 0xffffffff);
    }
    return m;
  }, [products, shuffleSeed]);

  const filteredProducts = useMemo(() => {
    const raw = deferredSearch.trim();
    return visibleProducts
      .filter(p => {
        if (selectedBeerType !== 'all') {
          const type = detectBeerType(p);
          if (type !== selectedBeerType) return false;
        }
        if (!raw) return true;
        return (
          matchesSearch([p.name, p.category], raw) ||
          String(p.code || '').includes(raw) ||
          (p.barcode || '').includes(raw)
        );
      })
      .sort((a, b) => {
        // Quando pesquisando: ordem alfabética para facilitar encontrar
        if (deferredSearch.trim()) return a.name.localeCompare(b.name);
        const aSuper = !!(a.promoActive && a.promoPrice && a.promoPrice > 0 && a.superPromo);
        const bSuper = !!(b.promoActive && b.promoPrice && b.promoPrice > 0 && b.superPromo);
        const aPromo = !!(a.promoActive && a.promoPrice && a.promoPrice > 0);
        const bPromo = !!(b.promoActive && b.promoPrice && b.promoPrice > 0);
        // Super promoções primeiro, depois promoções normais, depois o resto
        const aRank = aSuper ? 0 : aPromo ? 1 : 2;
        const bRank = bSuper ? 0 : bPromo ? 1 : 2;
        if (aRank !== bRank) return aRank - bRank;
        // Ordem aleatória estável por sessão — valor pré-computado, sem recalcular por comparação
        return (productRandMap.get(a.id) ?? 0) - (productRandMap.get(b.id) ?? 0);
      });
  }, [visibleProducts, deferredSearch, productRandMap]);

  const openModal = (product: Product) => {
    setSelectedProduct(product);
    setModalQty(1);
  };

  const addToCartFromModal = () => {
    if (!selectedProduct) return;
    const product = selectedProduct;
    const qty = modalQty;
    const effectivePrice = product.promoActive && product.promoPrice && product.promoPrice > 0
      ? product.promoPrice : product.sellPrice;
    const effStock = getEffectiveStock(product);
    const existing = cart.find(item => item.productId === product.id);
    if (existing) {
      setCart(cart.map(item =>
        item.productId === product.id
          ? { ...item, quantity: Math.min(item.quantity + qty, effStock) }
          : item
      ));
    } else {
      setCart([...cart, { productId: product.id, code: product.code, name: product.name, price: effectivePrice, quantity: qty, imageUrl: product.imageUrl }]);
    }
    setSelectedProduct(null);
  };

  const addToCart = (product: Product) => {
    const effStock = getEffectiveStock(product);
    if (effStock <= 0) return;

    const existing = cart.find(item => item.productId === product.id);
    if (existing) {
      if (existing.quantity >= effStock) return;
      setCart(cart.map(item => 
        item.productId === product.id 
          ? { ...item, quantity: item.quantity + 1 } 
          : item
      ));
    } else {
      const effectivePrice = product.promoActive && product.promoPrice && product.promoPrice > 0
        ? product.promoPrice
        : product.sellPrice;
      setCart([...cart, {
        productId: product.id,
        code: product.code,
        name: product.name,
        price: effectivePrice,
        quantity: 1,
        imageUrl: product.imageUrl
      }]);
    }
  };

  const updateQuantity = (productId: string, delta: number) => {
    const product = products.find(p => p.id === productId);
    if (!product) return;
    const effStock = getEffectiveStock(product);

    setCart(cart.map(item => {
      if (item.productId === productId) {
        const newQuantity = item.quantity + delta;
        if (newQuantity > effStock) return item;
        return newQuantity > 0 ? { ...item, quantity: newQuantity } : item;
      }
      return item;
    }).filter(item => item.quantity > 0));
  };

  const removeFromCart = (productId: string) => {
    setCart(cart.filter(item => item.productId !== productId));
  };

  const cartSubtotal = cart.reduce((sum, item) => sum + (item.price * item.quantity), 0);
  // Entrega grátis (faixa de taxa 0) só a partir do mínimo em produtos —
  // abaixo dele cobra a taxa da próxima faixa (o servidor aplica a mesma regra)
  const freeDeliveryMin = Math.max(0, Number(settings?.freeDeliveryMinOrder) || 0);
  const sortedTiers = useMemo((): Array<{ maxKm: number; fee: number }> => {
    try { return (JSON.parse(settings?.deliveryTiers || '[]') || []).map((t: { maxKm: unknown; fee: unknown }) => ({ maxKm: Number(t.maxKm) || 0, fee: Number(t.fee) || 0 })).sort((a: { maxKm: number }, b: { maxKm: number }) => a.maxKm - b.maxKm); } catch { return []; }
  }, [settings?.deliveryTiers]);
  const freeTier = sortedTiers.find(t => t.fee === 0);
  const feeBelowFreeMin = freeTier ? (sortedTiers.find(t => t.fee > 0 && t.maxKm > freeTier.maxKm)?.fee ?? 0) : 0;
  const missingForFreeDelivery = freeTier && freeDeliveryMin > 0 ? Math.max(0, Math.round((freeDeliveryMin - cartSubtotal) * 100) / 100) : 0;
  const deliveryFee = tierDeliveryFee === 0 && missingForFreeDelivery > 0.004 && feeBelowFreeMin > 0 ? feeBelowFreeMin : tierDeliveryFee;
  // Aviso "faltam R$ X para entrega grátis": só quando o cliente está (ou pode estar) na faixa grátis
  const freeDeliveryHint = freeTier && freeDeliveryMin > 0 && cart.length > 0 && missingForFreeDelivery > 0.004
    && (tierDeliveryFee === null || tierDeliveryFee === 0) && !(deliveryMethod === 'pickup') ? (
    <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3">
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-sm font-extrabold text-emerald-900">Entrega grátis a partir de {formatCurrency(freeDeliveryMin)}</p>
        <p className="whitespace-nowrap text-sm font-extrabold text-emerald-900">Faltam {formatCurrency(missingForFreeDelivery)}</p>
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-emerald-100">
        <div className="h-full rounded-full bg-emerald-500" style={{ width: `${Math.min(100, (cartSubtotal / freeDeliveryMin) * 100)}%` }} />
      </div>
      <p className="mt-1.5 text-xs font-semibold text-emerald-800">
        Até {freeTier.maxKm} km{feeBelowFreeMin > 0 ? `. Abaixo disso a entrega sai ${formatCurrency(feeBelowFreeMin)}` : ''}.
      </p>
    </div>
  ) : null;
  // Depois do horário de entrega a taxa é combinada com o atendente → não entra no total
  const deliveryToCombine = deliveryMethod === 'delivery' && isAfterDeliveryHours;
  const chargedDeliveryFee = deliveryMethod === 'delivery' && deliveryFee != null && !deliveryToCombine ? deliveryFee : 0;
  const cartTotal = cartSubtotal + chargedDeliveryFee;
  // Taxa de cartão (débito/crédito) — informativa: o pedido é salvo sem a taxa,
  // que é aplicada de novo no PDV ao finalizar a venda no cartão
  const cardFee = (paymentMethod === 'Débito' || paymentMethod === 'Crédito') && settings
    ? computeCardFee(cartTotal, paymentMethod, settings as CompanySettings)
    : 0;
  const cartTotalWithFee = Math.round((cartTotal + cardFee) * 100) / 100;
  const cartItemsCount = cart.reduce((sum, item) => sum + item.quantity, 0);

  const deliveryTiers = useMemo((): Array<{ maxKm: number; fee: number }> => {
    try { return JSON.parse(settings?.deliveryTiers || '[]'); } catch { return []; }
  }, [settings?.deliveryTiers]);

  const deliveryEnabled = !!(settings?.deliveryEnabled && settings.storeLatitude && settings.storeLongitude && deliveryTiers.length > 0);

  const haversineKm = (lat1: number, lng1: number, lat2: number, lng2: number) => {
    const R = 6371;
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLng = (lng2 - lng1) * Math.PI / 180;
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLng / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  };

  const lookupCep = async (rawCep: string) => {
    const clean = rawCep.replace(/\D/g, '');
    if (clean.length !== 8) return;
    setCepLoading(true);
    setCepData(null);
    setDeliveryFee(null);
    setDeliveryOutOfRange(false);
    setCustomerAddress('');
    try {
      const res = await fetch(`https://brasilapi.com.br/api/cep/v2/${clean}`);
      if (!res.ok) throw new Error();
      const data = await res.json();
      if (data.errors || data.type === 'validation_error') throw new Error();
      const cd = { street: data.street || '', neighborhood: data.neighborhood || '', city: data.city || '', state: data.state || '' };
      setCepData(cd);

      if (deliveryEnabled) {
        // Primeiro a RUA no OpenStreetMap: a coordenada da BrasilAPI às vezes
        // é um ponto genérico do município (ex.: CEP 60833-096, Sapiranga,
        // vinha no centro de Fortaleza, ~11 km — e o cliente a ~1 km da loja
        // recebia "Ainda não entregamos na sua região"). A da BrasilAPI só
        // entra se a rua não for achada.
        //
        // A rua costuma vir em vários trechos (sem número de casa no OSM) e a
        // ordem deles varia — a mesma rua dava 0,75 km numa consulta e 1,18 km
        // na outra. Usa o trecho mais próximo da loja, só entre os trechos
        // perto do primeiro resultado (rua homônima em outro bairro não conta).
        let custLat: number | undefined;
        let custLng: number | undefined;
        try {
          const queries = [
            [data.street, data.neighborhood, data.city, data.state, 'Brasil'],
            [data.street, data.city, data.state, 'Brasil'],
          ].map(p => p.filter(Boolean)).filter(p => p.length >= 3 && data.street);
          for (const parts of queries) {
            const q = encodeURIComponent(parts.join(', '));
            const nomRes = await fetch(`https://nominatim.openstreetmap.org/search?q=${q}&format=json&limit=10&countrycodes=br`, {
              headers: { 'Accept-Language': 'pt-BR' }
            });
            const nomData = await nomRes.json();
            const points = (Array.isArray(nomData) ? nomData : [])
              .map((r: any) => ({ lat: parseFloat(r.lat), lng: parseFloat(r.lon) }))
              .filter(p => Number.isFinite(p.lat) && Number.isFinite(p.lng));
            if (points.length > 0) {
              const first = points[0];
              const nearest = points
                .filter(p => haversineKm(first.lat, first.lng, p.lat, p.lng) <= 2)
                .reduce((best, p) =>
                  haversineKm(settings!.storeLatitude!, settings!.storeLongitude!, p.lat, p.lng)
                    < haversineKm(settings!.storeLatitude!, settings!.storeLongitude!, best.lat, best.lng) ? p : best, first);
              custLat = nearest.lat;
              custLng = nearest.lng;
              break;
            }
          }
        } catch { /* segue pra coordenada da BrasilAPI */ }

        if (!custLat || !custLng) {
          custLat = data?.location?.coordinates?.latitude ? Number(data.location.coordinates.latitude) : undefined;
          custLng = data?.location?.coordinates?.longitude ? Number(data.location.coordinates.longitude) : undefined;
        }

        if (custLat && custLng) {
          const dist = haversineKm(settings!.storeLatitude!, settings!.storeLongitude!, custLat, custLng);
          const sorted = [...deliveryTiers].sort((a, b) => a.maxKm - b.maxKm);
          const tier = sorted.find(t => dist <= t.maxKm);
          if (tier) {
            setDeliveryFee(tier.fee);
            setDeliveryOutOfRange(false);
          } else {
            setDeliveryFee(null);
            setDeliveryOutOfRange(true);
          }
        }
      }
    } catch {
      toast.error('CEP não encontrado. Verifique e tente novamente.');
      setCepData(null);
    } finally {
      setCepLoading(false);
    }
  };

  const handleSendOrder = () => {
    if (!customerName || !customerPhone) {
      toast.warning('Por favor, preencha seu nome e telefone.');
      return;
    }
    if (!paymentMethod) {
      toast.warning('Escolha a forma de pagamento.');
      return;
    }
    if (deliveryMethod === 'delivery') {
      // Entrega exige CEP validado E número do endereço — sem exceção
      if (!cepData) {
        toast.warning('Informe o CEP para calcularmos a entrega.');
        return;
      }
      if (!houseNumber.trim()) {
        toast.warning('Informe o número do endereço (ex: 123, Apto 2).');
        return;
      }
      if (deliveryEnabled && deliveryOutOfRange) {
        toast.error('Ainda não entregamos na sua região.');
        return;
      }
    }

    const finalAddress = deliveryMethod === 'delivery'
      ? cepData
        ? [cepData.street, houseNumber, cepData.neighborhood, `${cepData.city}/${cepData.state}`].filter(Boolean).join(', ')
        : customerAddress
      : 'Retirada no local';

    const fee = chargedDeliveryFee;

    // Grava no sistema pela rota PÚBLICA (o cliente não tem login — antes
    // usava o sync do painel e o pedido nunca chegava). keepalive + sem await:
    // o WhatsApp abre logo abaixo no mesmo clique (popup bloqueado se esperar).
    fetch('/api/public/catalog-order', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      keepalive: true,
      body: JSON.stringify({
        customerName,
        customerPhone,
        customerAddress: deliveryToCombine ? `${finalAddress} (entrega após ${deliveryUntil} — frete a combinar)` : finalAddress,
        deliveryMethod,
        deliveryFee: fee,
        paymentMethod,
        items: cart.map(item => ({ productId: item.productId, quantity: item.quantity })),
      }),
    }).then(async res => {
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        toast.error(body.error || 'Não conseguimos registrar o pedido no sistema — envie a mensagem do WhatsApp mesmo assim.');
      }
    }).catch(() => {
      toast.error('Sem conexão para registrar o pedido — envie a mensagem do WhatsApp mesmo assim.');
    });

    // Send to WhatsApp
    if (settings?.phone) {
      const phoneStr = settings.phone.replace(/\D/g, '');
      let message = `*NOVO PEDIDO - ${settings.name}*\n\n`;
      message += `*Cliente:* ${customerName}\n`;
      message += `*Telefone:* ${customerPhone}\n`;
      message += `*Tipo:* ${deliveryMethod === 'delivery' ? 'Entrega' : 'Retirada'}\n`;
      if (deliveryMethod === 'delivery') {
        message += `*Endereço:* ${finalAddress}\n`;
      }
      message += `*Pagamento:* ${paymentMethod === 'Débito' ? 'Cartão de Débito' : paymentMethod === 'Crédito' ? 'Cartão de Crédito' : paymentMethod}\n`;
      message += `\n*Itens do Pedido:*\n`;
      cart.forEach(item => {
        message += `${item.quantity}x ${item.name} - ${formatCurrency(item.price * item.quantity)}\n`;
      });
      message += `\n*Subtotal:* ${formatCurrency(cartSubtotal)}`;
      if (deliveryToCombine) message += `\n*Frete:* a combinar (entrega após ${deliveryUntil})`;
      else if (fee > 0) message += `\n*Frete:* ${formatCurrency(fee)}`;
      else if (deliveryMethod === 'delivery' && deliveryFee === 0) message += `\n*Frete:* Grátis`;
      if (cardFee > 0) {
        message += `\n*Taxa do cartão:* ${formatCurrency(cardFee)}`;
        message += `\n*Total do Pedido:* ${formatCurrency(cartSubtotal + fee + cardFee)}${deliveryToCombine ? ' + frete' : ''}`;
      } else {
        message += `\n*Total do Pedido:* ${formatCurrency(cartSubtotal + fee)}${deliveryToCombine ? ' + frete' : ''}`;
      }

      const encodedMessage = encodeURIComponent(message);
      window.open(`https://wa.me/55${phoneStr}?text=${encodedMessage}`, '_blank');
    } else {
      toast.success('Pedido enviado com sucesso! Aguarde nosso contato.');
    }

    // Reset
    setCart([]);
    setCep('');
    setCepData(null);
    setHouseNumber('');
    setDeliveryFee(null);
    setDeliveryOutOfRange(false);
    setCustomerAddress('');
    setPaymentMethod(null);
    setIsCartOpen(false);
    setIsCheckout(false);
  };

  // Vitrine em BLOCOS (como no iFood): Ofertas, Kits e um bloco por
  // categoria, um embaixo do outro. As categorias da lateral/topo são
  // atalhos que rolam até o bloco. Com busca, vira uma lista única.
  const isSearching = !!deferredSearch.trim();
  const blocks = useMemo(() => {
    type Block = { key: string; title: string; subtitle?: string; products: Product[]; deals: Product[]; more?: number };
    if (isSearching) return [] as Block[];
    const list: Block[] = [];
    const promos = filteredProducts.filter(p => promoOf(p));
    const featured = promos.filter(p => p.superPromo);
    let deals = featured.length > 0 ? featured : promos.slice(0, 4);
    if (deals.length === 0 && filteredProducts.length > 0) {
      deals = filteredProducts.slice(0, 2);
    }
    const dealIds = new Set(deals.map(p => p.id));
    const others = promos.filter(p => !dealIds.has(p.id));
    list.push({
      key: 'Ofertas',
      title: 'Vai de quê hoje?',
      subtitle: 'Escolha suas favoritas. A gente entrega gelada.',
      deals,
      products: showAllOffers ? others : [],
      more: others.length
    });

    const kits = filteredProducts.filter(isKitProduct);
    if (kits.length > 0) list.push({ key: 'Kit', title: 'Combos para hoje', deals: [], products: kits });
    for (const category of categories) {
      if (category === 'Todos' || category === 'Ofertas' || isKitCategoryName(category)) continue;
      const items = filteredProducts.filter(p => p.category === category && !p.isKit);
      if (items.length > 0) list.push({ key: category, title: prettyCategory(category), deals: [], products: items });
    }
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filteredProducts, categories, isSearching, showAllOffers]);
  const productCount = filteredProducts.length;

  const blockId = (key: string) =>
    `bloco-${key.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/gi, '-').toLowerCase().replace(/^-|-$/g, '')}`;
  const spyLockUntil = useRef(0);
  const chipRefs = useRef(new Map<string, HTMLButtonElement>());

  // Clique na categoria: rola suavemente até o bloco dela com o recuo exato do cabeçalho fixo
  const goToCategory = (category: string) => {
    setSelectedCategory(category);
    spyLockUntil.current = Date.now() + 900;
    if (isSearching) setSearch('');
    requestAnimationFrame(() => {
      if (category === 'Todos') {
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      const el = document.getElementById(blockId(category));
      if (el) {
        const headerHeight = headerRef.current?.offsetHeight || 180;
        const targetY = Math.max(0, el.getBoundingClientRect().top + window.scrollY - headerHeight - 12);
        window.scrollTo({ top: targetY, behavior: 'smooth' });
      }
    });
  };

  // Scroll-spy: seleciona automaticamente a categoria cujo bloco está visível na tela
  useEffect(() => {
    if (isSearching || blocks.length === 0) return;

    let ticking = false;

    const onScroll = () => {
      if (ticking) return;
      ticking = true;

      requestAnimationFrame(() => {
        ticking = false;
        if (Date.now() < spyLockUntil.current) return;

        // Bem no topo da página
        if (window.scrollY < 80) {
          setSelectedCategory('Todos');
          return;
        }

        // Fim da página: seleciona a última categoria disponível
        const isBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 60;
        if (isBottom && blocks.length > 0) {
          setSelectedCategory(blocks[blocks.length - 1].key);
          return;
        }

        // Linha de leitura: logo abaixo do cabeçalho fixo
        const headerHeight = headerRef.current?.offsetHeight || 180;
        const readingLine = headerHeight + 50;

        let current = blocks[0]?.key || 'Todos';

        for (const b of blocks) {
          const el = document.getElementById(blockId(b.key));
          if (!el) continue;
          const rect = el.getBoundingClientRect();
          if (rect.top <= readingLine) {
            current = b.key;
          }
        }

        setSelectedCategory(prev => (prev === current ? prev : current));
      });
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blocks, isSearching]);

  // Celular e desktop: a pílula da categoria ativa fica sempre visível e centralizada na faixa do topo
  useEffect(() => {
    chipRefs.current.get(selectedCategory)?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
  }, [selectedCategory]);

  const firstDeliveryTier = useMemo(
    () => (deliveryEnabled ? [...deliveryTiers].sort((a, b) => a.maxKm - b.maxKm)[0] : null),
    [deliveryEnabled, deliveryTiers]
  );
  const whatsappHref = settings?.phone ? `https://wa.me/55${settings.phone.replace(/\D/g, '')}` : null;
  const hasStoreInfo = !!(settings?.businessHours || settings?.acceptedPayments || settings?.businessDescription || settings?.address || settings?.phone);
  const gridTitle = `Resultados para "${deferredSearch.trim()}"`;

  const handleAddClick = (product: Product) => {
    if (isOrderingBlocked) { offlineToast(); return; }
    addToCart(product);
  };

  const closeCart = () => { setIsCartOpen(false); setIsCheckout(false); };

  const renderStatusPills = () => (
    <div className="flex flex-wrap items-center gap-2">
      {isOffline ? (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/15 border border-amber-500/30 px-3 py-1 text-xs font-extrabold text-amber-300 backdrop-blur-sm">
          Pedidos pausados
        </span>
      ) : storeStatus && (
        <span className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-extrabold backdrop-blur-sm ${storeStatus.open ? 'bg-emerald-950/70 text-emerald-300 border border-emerald-500/30' : 'bg-red-950/70 text-red-300 border border-red-500/30'}`}>
          <span className="relative flex h-2 w-2">
            {storeStatus.open && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />}
            <span className={`relative inline-flex h-2 w-2 rounded-full ${storeStatus.open ? 'bg-emerald-400' : 'bg-red-400'}`} />
          </span>
          {storeStatus.text}
        </span>
      )}
      {firstDeliveryTier && (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 text-xs font-extrabold text-stone-200 border border-white/10 backdrop-blur-sm">
          <Bike className="h-3.5 w-3.5 text-amber-400" />
          {isAfterDeliveryHours
            ? `Entrega após ${deliveryUntil}: combinar no WhatsApp`
            : `Entrega ${firstDeliveryTier.fee > 0 ? formatCurrency(firstDeliveryTier.fee) : 'grátis'} até ${firstDeliveryTier.maxKm} km${firstDeliveryTier.fee === 0 && freeDeliveryMin > 0 ? ` acima de ${formatCurrency(freeDeliveryMin)}` : ''}${deliveryUntil ? ` · até as ${deliveryUntil}` : ''}`}
        </span>
      )}
      <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 text-xs font-extrabold text-stone-200 border border-white/10 backdrop-blur-sm">
        <Store className="h-3.5 w-3.5 text-amber-400" />
        Retirada grátis
      </span>
    </div>
  );

  const renderSearch = (className = '') => (
    <label className={`flex items-center px-4 text-stone-500 transition-all focus-within:ring-2 focus-within:ring-amber-400/40 focus-within:border-amber-400 bg-white ${className}`}>
      <Search className="h-4 w-4 text-stone-400 mr-2.5 shrink-0" strokeWidth={2.5} />
      <input
        type="search"
        aria-label="Buscar produtos"
        placeholder="Buscar cerveja, energético, gelo..."
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        className="h-full min-w-0 flex-1 bg-transparent text-[13px] sm:text-[14px] font-semibold text-stone-900 placeholder:text-stone-400 focus:outline-none"
      />
      {search && (
        <button type="button" onClick={() => setSearch('')} aria-label="Limpar busca" className="flex h-6 w-6 items-center justify-center rounded-full text-stone-400 hover:bg-stone-200 shrink-0 ml-1">
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </label>
  );

  const renderPrice = (product: Product, size: 'sm' | 'lg' = 'sm') => (
    <div className="flex items-baseline gap-1.5 whitespace-nowrap">
      <span className={`cat-display whitespace-nowrap font-black leading-none text-stone-950 ${size === 'lg' ? 'text-[28px]' : 'text-[17px]'}`}>
        {formatCurrency(priceOf(product))}
      </span>
      {promoOf(product) && (
        <span className="whitespace-nowrap text-xs font-semibold text-stone-400 line-through">{formatCurrency(product.sellPrice)}</span>
      )}
    </div>
  );

  const renderStepper = (productId: string, quantity: number, maxReached: boolean, variant: 'dark' | 'light' = 'light') => (
    <div className="flex h-8 sm:h-9 items-center justify-between rounded-full bg-stone-100 border border-stone-200/90 text-stone-950 px-1 shadow-2xs">
      <button
        type="button"
        onClick={() => updateQuantity(productId, -1)}
        aria-label="Remover um"
        className="flex h-7 w-7 items-center justify-center rounded-full hover:bg-stone-200 text-stone-700 active:scale-95 transition-all"
      >
        <Minus className="h-3.5 w-3.5" strokeWidth={2.8} />
      </button>
      <span className="min-w-[22px] text-center text-xs font-black tabular-nums">{quantity}</span>
      <button
        type="button"
        onClick={() => updateQuantity(productId, 1)}
        disabled={maxReached}
        aria-label="Adicionar mais um"
        className="flex h-7 w-7 items-center justify-center rounded-full bg-amber-400 text-stone-950 hover:bg-amber-500 active:scale-95 disabled:opacity-30 transition-all font-black"
      >
        <Plus className="h-3.5 w-3.5" strokeWidth={2.8} />
      </button>
    </div>
  );

  {/* Card Horizontal Grande para a Seção "Vai de quê hoje?" */}
  const renderFeaturedDealCard = (product: Product) => {
    const info = getCatalogProductDisplay(product);
    const cartItem = cart.find(item => item.productId === product.id);
    const outOfStock = isOutOfStock(product);
    const onPromo = promoOf(product);
    const effStock = getEffectiveStock(product);

    return (
      <article
        key={product.id}
        className="group relative flex items-center gap-3.5 sm:gap-5 rounded-3xl bg-white p-4 sm:p-5 border border-stone-200/90 transition-all hover:border-amber-300 hover:shadow-md"
      >

        {/* Foto Grande à Esquerda */}
        <div 
          onClick={() => openModal(product)}
          className="w-28 sm:w-36 h-36 sm:h-44 shrink-0 flex items-center justify-center p-1 cursor-pointer select-none"
        >
          {product.imageUrl ? (
            <img
              src={withWidth(product.imageUrl, 320)}
              srcSet={imgSrcSet(product.imageUrl)}
              sizes={CARD_IMG_SIZES}
              alt={product.name}
              loading="lazy"
              decoding="async"
              onError={hideBrokenImg}
              className="max-h-full max-w-full object-contain mix-blend-multiply transition-transform duration-200 group-hover:scale-105"
            />
          ) : (
            <div className="flex flex-col items-center justify-center text-stone-300">
              <Beer className="h-14 w-14 text-stone-300 stroke-[1.4]" />
            </div>
          )}
        </div>

        {/* Detalhes à Direita */}
        <div className="flex-1 min-w-0 flex flex-col justify-between self-stretch py-0.5">
          <div>
            <h3 
              onClick={() => openModal(product)}
              className="text-base sm:text-lg font-black text-stone-950 leading-tight line-clamp-2 cursor-pointer hover:text-amber-600 transition-colors"
            >
              {info.title}
            </h3>
            <div className="mt-1 text-xs font-semibold text-stone-500 flex flex-col gap-0.5">
              {info.containerLabel && <span>{info.containerLabel}</span>}
              {info.vol ? <span>{info.vol}</span> : (!info.containerLabel && <span>{info.subtitle}</span>)}
            </div>

            {(() => {
              const bBadge = getBeerTypeBadge(detectBeerType(product));
              return bBadge ? (
                <div className="mt-1.5">
                  <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-black border ${bBadge.bgClass} ${bBadge.textClass} ${bBadge.borderClass}`}>
                    <span>{bBadge.emoji}</span>
                    <span>{bBadge.badge}</span>
                  </span>
                </div>
              ) : null;
            })()}

            {onPromo && (
              <div className="mt-2.5">
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-400 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider text-stone-950 shadow-2xs">
                  OFERTA
                </span>
              </div>
            )}
          </div>

          {/* Bloco de Preço */}
          <div className="mt-3">
            {onPromo && (
              <span className="text-xs sm:text-sm font-semibold text-stone-400 line-through block mb-0.5">
                {formatCurrency(product.sellPrice)}
              </span>
            )}
            <span className="cat-display text-xl sm:text-2xl font-black text-stone-950 leading-none">
              {formatCurrency(priceOf(product))}
            </span>
          </div>
        </div>

        {/* Botão Adicionar (+) Circular Amarelo ou Stepper */}
        <div className="absolute bottom-4 right-4 sm:bottom-5 sm:right-5">
          {outOfStock ? (
            <span className="text-[11px] font-bold text-stone-400">Esgotado</span>
          ) : !isOrderingBlocked && cartItem ? (
            renderStepper(product.id, cartItem.quantity, cartItem.quantity >= effStock, 'light')
          ) : (
            <button
              type="button"
              onClick={() => handleAddClick(product)}
              aria-label={`Adicionar ${product.name}`}
              className="flex h-10 w-10 sm:h-11 sm:w-11 items-center justify-center rounded-full bg-amber-400 text-stone-950 font-black shadow-xs hover:bg-amber-500 hover:shadow-md transition-all active:scale-90"
            >
              <Plus className="h-5 w-5" strokeWidth={3} />
            </button>
          )}
        </div>
      </article>
    );
  };

  {/* Card Vertical em Grade de 4 Colunas para Categorias */}
  const renderVerticalProductCard = (product: Product) => {
    const info = getCatalogProductDisplay(product);
    const cartItem = cart.find(item => item.productId === product.id);
    const outOfStock = isOutOfStock(product);
    const onPromo = promoOf(product);
    const effStock = getEffectiveStock(product);

    return (
      <article
        key={product.id}
        className="group relative flex flex-col justify-between rounded-2xl sm:rounded-3xl bg-white p-3.5 sm:p-4 border border-stone-200/90 transition-all hover:border-amber-300 hover:shadow-md"
      >

        {/* Foto Centralizada Alta */}
        <div 
          onClick={() => openModal(product)}
          className="w-full h-36 sm:h-44 flex items-center justify-center p-2 mb-2 cursor-pointer select-none"
        >
          {product.imageUrl ? (
            <img
              src={withWidth(product.imageUrl, 320)}
              srcSet={imgSrcSet(product.imageUrl)}
              sizes={CARD_IMG_SIZES}
              alt={product.name}
              loading="lazy"
              decoding="async"
              onError={hideBrokenImg}
              className="max-h-full max-w-full object-contain mix-blend-multiply transition-transform duration-200 group-hover:scale-105"
            />
          ) : (
            <div className="flex flex-col items-center justify-center text-stone-300">
              <Beer className="h-12 w-12 text-stone-300 stroke-[1.4]" />
            </div>
          )}
        </div>

        {/* Detalhes do Produto */}
        <div className="flex-1 flex flex-col justify-between min-w-0">
          <div>
            <h3 
              onClick={() => openModal(product)}
              className="text-[13px] sm:text-[15px] font-black text-stone-950 leading-tight line-clamp-2 cursor-pointer hover:text-amber-600 transition-colors"
            >
              {info.title}
            </h3>
            <p className="text-[11px] sm:text-xs font-semibold text-stone-500 mt-1 line-clamp-1">
              {info.vol || info.containerLabel || info.subtitle}
            </p>
            {(() => {
              const bBadge = getBeerTypeBadge(detectBeerType(product));
              return bBadge ? (
                <div className="mt-1">
                  <span className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[9px] font-black border ${bBadge.bgClass} ${bBadge.textClass} ${bBadge.borderClass}`}>
                    <span>{bBadge.emoji}</span>
                    <span>{bBadge.badge}</span>
                  </span>
                </div>
              ) : null;
            })()}
          </div>

          {/* Preço e Botão Adicionar */}
          <div className="mt-3 pt-2.5 border-t border-stone-100 flex items-center justify-between gap-1.5">
            <div className="flex flex-col min-w-0">
              {onPromo && (
                <span className="text-[10px] sm:text-[11px] font-semibold text-stone-400 line-through leading-none mb-0.5">
                  {formatCurrency(product.sellPrice)}
                </span>
              )}
              <span className="cat-display text-sm sm:text-base font-black text-stone-950 leading-none">
                {formatCurrency(priceOf(product))}
              </span>
            </div>

            <div>
              {outOfStock ? (
                <span className="text-[10px] font-bold text-stone-400">Esgotado</span>
              ) : !isOrderingBlocked && cartItem ? (
                renderStepper(product.id, cartItem.quantity, cartItem.quantity >= effStock, 'light')
              ) : (
                <button
                  type="button"
                  onClick={() => handleAddClick(product)}
                  aria-label={`Adicionar ${product.name}`}
                  className="flex h-8 w-8 sm:h-9 sm:w-9 items-center justify-center rounded-full bg-amber-400 text-stone-950 font-black shadow-xs hover:bg-amber-500 transition-all active:scale-90"
                >
                  <Plus className="h-4.5 w-4.5 sm:h-5 sm:w-5" strokeWidth={3} />
                </button>
              )}
            </div>
          </div>
        </div>
      </article>
    );
  };

  const renderCartLines = (compact = false) => (
    <div className={compact ? 'flex flex-col gap-3' : 'rounded-[20px] bg-white px-3 py-1.5'}>
      {cart.map((item, idx) => {
        const product = productMap.get(item.productId);
        const maxReached = product ? item.quantity >= getEffectiveStock(product) : false;
        return (
          <div key={item.productId} className={`flex items-center gap-3 ${compact ? '' : 'py-2'} ${!compact && idx < cart.length - 1 ? 'border-b border-stone-100' : ''}`}>
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[#f4f3ef]">
              {item.imageUrl ? (
                <img src={withWidth(item.imageUrl, 160)} alt="" loading="lazy" onError={hideBrokenImg} className="h-[42px] w-[38px] object-contain mix-blend-multiply" />
              ) : <Package className="h-5 w-5 text-stone-300" />}
            </div>
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-[13px] font-bold leading-tight text-zinc-900">{item.name}</span>
              <span className="whitespace-nowrap text-[13px] font-extrabold text-zinc-900">{formatCurrency(item.price * item.quantity)}</span>
              {compact && (
                // Carrinho lateral (computador): quantidade e remover sem abrir a gaveta
                <div className="mt-1 flex items-center gap-1.5">
                  <div className="flex h-8 items-center rounded-[10px] border border-stone-200 bg-stone-50 text-zinc-900">
                    <button type="button" onClick={() => updateQuantity(item.productId, -1)} aria-label={`Remover um ${item.name}`} className="flex h-8 w-8 items-center justify-center rounded-[10px] hover:bg-stone-100">
                      <Minus className="h-3.5 w-3.5" strokeWidth={2.6} />
                    </button>
                    <span className="min-w-[22px] text-center text-[13px] font-extrabold tabular-nums">{item.quantity}</span>
                    <button type="button" onClick={() => updateQuantity(item.productId, 1)} disabled={maxReached} aria-label={`Adicionar mais um ${item.name}`} className="flex h-8 w-8 items-center justify-center rounded-[10px] hover:bg-stone-100 disabled:opacity-30">
                      <Plus className="h-3.5 w-3.5" strokeWidth={2.6} />
                    </button>
                  </div>
                  <button type="button" onClick={() => removeFromCart(item.productId)} aria-label={`Excluir ${item.name} do carrinho`} title="Excluir do carrinho" className="flex h-8 w-8 items-center justify-center rounded-[10px] text-stone-400 hover:bg-red-50 hover:text-red-600">
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              )}
            </div>
            {!compact && (
              <>
                <div className="w-[120px] shrink-0">{renderStepper(item.productId, item.quantity, maxReached, 'light')}</div>
                <button type="button" onClick={() => removeFromCart(item.productId)} aria-label={`Remover ${item.name} do carrinho`} className="-mr-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-stone-400 hover:bg-red-50 hover:text-red-600">
                  <Trash2 className="h-4 w-4" />
                </button>
              </>
            )}
          </div>
        );
      })}
    </div>
  );

  const categoryChipClass = (category: string) => {
    const active = selectedCategory === category;
    if (category === 'Ofertas') {
      return active ? 'border-amber-500 bg-amber-500 text-zinc-900' : 'border-amber-400 bg-amber-50 text-zinc-900';
    }
    return active ? 'border-zinc-900 bg-zinc-900 text-stone-50' : 'border-stone-200 bg-white text-zinc-900';
  };

  return (
    <div className="cat-root min-h-screen bg-[#f8f9fa] text-zinc-900 antialiased">
      <style>{`
        .cat-root { font-family: 'Inter', system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; }
        .cat-display { font-family: 'Inter', system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; letter-spacing: -0.025em; }
        .cat-scroll::-webkit-scrollbar { display: none; }
        .cat-scroll { -ms-overflow-style: none; scrollbar-width: none; }
        @keyframes catUp { from { opacity: 0; transform: translateY(12px); } to { opacity: 1; transform: none; } }
        @keyframes catSheet { from { transform: translateY(100%); } to { transform: none; } }
        @keyframes catFade { from { opacity: 0; } to { opacity: 1; } }
        .cat-card { animation: catUp .35s ease-out both; }
        .cat-sheet { animation: catSheet .28s cubic-bezier(.2,.8,.2,1) both; }
        .cat-fade { animation: catFade .2s ease-out both; }
        @media (min-width: 640px) { .cat-sheet { animation: catUp .25s ease-out both; } }
        @media (prefers-reduced-motion: reduce) { .cat-card, .cat-sheet, .cat-fade { animation: none; } }
      `}</style>

      {/* ── Cabeçalho Principal (idêntico à proposta visual) ── */}
      <header ref={headerRef} className="bg-white border-b border-stone-200/80 sticky top-0 z-30 shadow-[0_1px_3px_rgba(0,0,0,0.02)]">
        <div className="mx-auto max-w-[1440px] px-4 py-3 sm:py-3.5 lg:px-8">
          <div className="flex items-center justify-between gap-3 sm:gap-6">
            
            {/* Logo + Nome da Loja */}
            <div className="flex items-center gap-3 shrink-0">
              {logoUrl ? (
                <img
                  src={logoUrl}
                  alt={settings?.name || 'Logo'}
                  className="h-11 w-11 sm:h-13 sm:w-13 rounded-2xl bg-white object-contain p-0.5 shadow-2xs ring-1 ring-stone-200"
                />
              ) : (
                <div className="flex h-11 w-11 sm:h-13 sm:w-13 items-center justify-center rounded-2xl bg-amber-400 text-stone-950 font-black shadow-2xs ring-2 ring-amber-400/30">
                  <Store className="h-6 w-6" />
                </div>
              )}
              <div className="flex flex-col">
                <span className="cat-display text-lg sm:text-2xl font-black text-stone-950 tracking-tight leading-tight">
                  {settings?.name || 'Geladão Sul'}
                </span>
                <p className="text-[11px] sm:text-xs font-semibold text-stone-500 leading-tight">
                  {settings?.subtitle || 'Pediu, chegou gelada!'}
                </p>
              </div>
            </div>

            {/* Barra de Busca Centralizada (Pill) */}
            <div className="hidden md:flex flex-1 max-w-lg mx-2">
              <div className="w-full">
                {renderSearch('h-11 w-full rounded-full border border-stone-200/90 bg-stone-50/70 hover:bg-stone-50 shadow-2xs text-xs sm:text-sm')}
              </div>
            </div>

            {/* Lado Direito: Status Aberto + Entrega + WhatsApp */}
            <div className="flex items-center gap-2.5 sm:gap-4 shrink-0">
              {/* Status e Info de Entrega */}
              <div className="hidden sm:flex flex-col items-end text-right">
                <div>
                  {isOffline ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 border border-amber-200 px-3 py-0.5 text-xs font-bold text-amber-800">
                      Pausado
                    </span>
                  ) : (
                    <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-0.5 text-xs font-extrabold ${
                      storeStatus && !storeStatus.open ? 'bg-red-50 text-red-700 border border-red-200' : 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                    }`}>
                      <span className={`h-2 w-2 rounded-full ${storeStatus && !storeStatus.open ? 'bg-red-500' : 'bg-emerald-500'}`} />
                      <span>{storeStatus ? (storeStatus.open ? 'Aberto' : 'Fechado') : 'Aberto'}</span>
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1 text-[11px] font-semibold text-stone-500 mt-0.5">
                  <span>
                    {firstDeliveryTier 
                      ? `Entrega ${firstDeliveryTier.fee > 0 ? formatCurrency(firstDeliveryTier.fee) : 'grátis'} até ${firstDeliveryTier.maxKm} km${firstDeliveryTier.fee === 0 && freeDeliveryMin > 0 ? ` acima de ${formatCurrency(freeDeliveryMin)}` : ''}`
                      : 'Entrega grátis até 1 km'}
                  </span>
                  <button
                    type="button"
                    onClick={() => { setIsInfoOpen(true); setInfoTab('sobre'); }}
                    aria-label="Ver informações de entrega"
                    className="hover:text-stone-800 transition-colors"
                  >
                    <Info className="h-3.5 w-3.5 text-stone-400" />
                  </button>
                </div>
              </div>

              {/* Botão Verde WhatsApp */}
              {whatsappHref && (
                <a
                  href={whatsappHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="Falar no WhatsApp"
                  className="flex h-10 sm:h-11 items-center gap-2 rounded-full bg-[#25D366] hover:bg-[#20bd5a] px-4 sm:px-5 text-xs sm:text-sm font-black text-white shadow-xs transition-colors"
                >
                  <MessageCircle className="h-4 w-4 fill-white" />
                  <span>WhatsApp</span>
                </a>
              )}
            </div>
          </div>

          {/* Busca visível no Mobile */}
          <div className="mt-2.5 md:hidden">
            {renderSearch('h-10 w-full rounded-full border border-stone-200/90 bg-stone-50/70 shadow-2xs text-xs')}
          </div>
        </div>

        {/* ── Barra de Categorias Horizontal no Topo (com Ícones da Referência) ── */}
        <div className="border-t border-stone-100 bg-white">
          <div className="mx-auto max-w-[1440px] px-4 py-2.5 lg:px-8">
            <div className="flex items-center gap-2 sm:gap-2.5 overflow-x-auto cat-scroll">
              {categories.map(cat => {
                const isOfertas = cat === 'Ofertas';
                const isSelected = selectedCategory === cat;
                const IconComponent = getCategoryIcon(cat);
                return (
                  <button
                    key={cat}
                    ref={el => { if (el) chipRefs.current.set(cat, el); }}
                    type="button"
                    onClick={() => goToCategory(cat)}
                    className={`flex items-center gap-2 shrink-0 rounded-full px-3.5 sm:px-4 py-1.5 sm:py-2 text-xs sm:text-sm font-black transition-all ${
                      isSelected
                        ? 'bg-stone-950 text-white shadow-xs'
                        : 'bg-stone-100 hover:bg-stone-200/80 text-stone-700'
                    }`}
                  >
                    <IconComponent className={`h-4 w-4 ${isOfertas && isSelected ? 'text-amber-400 fill-amber-400' : ''}`} />
                    <span>{cat === 'Kit' ? 'Combos' : prettyCategory(cat)}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* ── Sub-abas de Cerveja (Puro Malte, Ultra, Sem Glúten) ── */}
        <div className="border-t border-stone-200/80 bg-stone-50/95 py-2 px-4 lg:px-8">
          <div className="mx-auto max-w-[1440px] flex items-center gap-1.5 sm:gap-2 overflow-x-auto cat-scroll">
            <span className="text-[11px] font-black uppercase tracking-wider text-stone-500 shrink-0 mr-1 flex items-center gap-1">
              <Beer className="h-3.5 w-3.5 text-stone-600" />
              <span>Cervejas:</span>
            </span>
            {BEER_TYPE_OPTIONS.map(opt => {
              const isSelected = selectedBeerType === opt.key;
              return (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => {
                    setSelectedBeerType(opt.key);
                    if (isSearching) setSearch('');
                  }}
                  className={`shrink-0 flex items-center gap-1.5 rounded-full px-3 py-1 sm:py-1.5 text-xs font-bold transition-all ${
                    isSelected
                      ? 'bg-amber-400 text-stone-950 font-black shadow-xs ring-2 ring-amber-400/40'
                      : 'bg-white border border-stone-200 text-stone-700 hover:bg-stone-100 hover:text-stone-900 shadow-2xs'
                  }`}
                >
                  <span className="text-xs">{opt.emoji}</span>
                  <span>{opt.badge}</span>
                </button>
              );
            })}
          </div>
        </div>
      </header>

      {/* ── Conteúdo Central em 2 Colunas (Produtos na Esquerda, Carrinho na Direita) ── */}
      <div className="mx-auto max-w-[1440px] px-4 py-6 sm:py-8 lg:px-8">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          
          {/* ── Coluna Esquerda: Produtos (8 colunas) ── */}
          <main className="lg:col-span-8 space-y-8 pb-28 lg:pb-12 min-w-0">
            {/* Aviso de pedidos pausados / fechado */}
            {isOrderingBlocked && (
              <div className="flex items-center gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3">
                <span className="text-xl" aria-hidden="true">{isOffline ? '🔒' : '🕐'}</span>
                <div>
                  <p className="text-sm font-extrabold text-amber-900">{isOffline ? 'Pedidos temporariamente pausados' : 'Loja fechada no momento'}</p>
                  <p className="mt-0.5 text-xs font-semibold text-amber-800">
                    {isOffline ? 'Você pode olhar o catálogo; em breve voltamos a aceitar pedidos.' : `${storeStatus?.text || 'Fora do horário de funcionamento'} — pedidos liberados quando abrirmos.`}
                  </p>
                </div>
              </div>
            )}

            {isSearching ? (
              /* Busca */
              <section>
                <div className="flex items-baseline justify-between gap-3 pb-3">
                  <h2 className="cat-display text-xl sm:text-2xl font-black text-stone-950 tracking-tight">{gridTitle}</h2>
                  <span className="shrink-0 text-xs sm:text-sm font-semibold text-stone-500">{productCount} {productCount === 1 ? 'produto' : 'produtos'}</span>
                </div>
                {filteredProducts.length > 0 ? (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4">
                    {filteredProducts.map(renderVerticalProductCard)}
                  </div>
                ) : (
                  <div className="py-20 text-center">
                    <Package className="mx-auto mb-4 h-12 w-12 text-stone-300" />
                    <p className="text-sm font-bold text-stone-600">Nenhum produto encontrado</p>
                    <p className="mt-1 text-xs font-semibold text-stone-500">Tente buscar por outro termo</p>
                  </div>
                )}
              </section>
            ) : !dataLoaded ? (
              <section className="space-y-4">
                <div className="h-7 w-48 animate-pulse rounded-lg bg-stone-200/70" />
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4">
                  {Array.from({ length: 8 }).map((_, i) => (
                    <div key={i} className="h-72 animate-pulse rounded-2xl bg-stone-200/70" />
                  ))}
                </div>
              </section>
            ) : blocks.length === 0 ? (
              <div className="py-20 text-center">
                <Package className="mx-auto mb-4 h-12 w-12 text-stone-300" />
                <p className="text-sm font-bold text-stone-600">Nenhum produto disponível no momento</p>
              </div>
            ) : (
              /* Blocos de Produtos */
              blocks.map((block) => (
                <section
                  key={block.key}
                  id={blockId(block.key)}
                  aria-label={block.title}
                  className="scroll-mt-48 sm:scroll-mt-44"
                >
                  {/* Seção de Ofertas ("Vai de quê hoje?") */}
                  {block.key === 'Ofertas' ? (
                    <div>
                      <div className="mb-4">
                        <h2 className="cat-display text-2xl sm:text-3xl font-black text-stone-950 tracking-tight leading-tight">
                          {block.title}
                        </h2>
                        {block.subtitle && (
                          <p className="text-sm sm:text-base font-normal text-stone-500 mt-1">
                            {block.subtitle}
                          </p>
                        )}
                      </div>

                      {/* Cards Grandes Horizontais em 2 colunas */}
                      {block.deals.length > 0 && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          {block.deals.map(renderFeaturedDealCard)}
                        </div>
                      )}

                      {/* Outras ofertas em grade vertical */}
                      {block.products.length > 0 && (
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4 mt-4">
                          {block.products.map(renderVerticalProductCard)}
                        </div>
                      )}

                      {!!block.more && (
                        <div className="mt-4">
                          <button
                            type="button"
                            onClick={() => setShowAllOffers(v => !v)}
                            aria-expanded={showAllOffers}
                            className="flex h-11 w-full items-center justify-center gap-2 rounded-full border border-stone-300 bg-white text-xs sm:text-sm font-black text-stone-900 transition-colors hover:bg-stone-50 shadow-2xs"
                          >
                            {showAllOffers
                              ? 'Mostrar só os destaques'
                              : `Ver todas as ofertas (${block.deals.length + block.more})`}
                          </button>
                        </div>
                      )}
                    </div>
                  ) : (
                    /* Categorias com Grade de 4 Colunas */
                    <div>
                      <div className="flex items-center justify-between gap-3 mb-3.5">
                        <h2 className="cat-display text-xl sm:text-2xl font-black text-stone-950 tracking-tight">
                          {block.title}
                        </h2>
                        <button
                          type="button"
                          onClick={() => goToCategory(block.key)}
                          className="text-xs sm:text-sm font-bold text-stone-600 hover:text-stone-950 flex items-center gap-1 transition-colors"
                        >
                          <span>Ver todas</span>
                          <ChevronRight className="h-4 w-4" />
                        </button>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4">
                        {block.products.map(renderVerticalProductCard)}
                      </div>
                    </div>
                  )}
                </section>
              ))
            )}
          </main>

          {/* ── Coluna Direita: Carrinho Fixo "Seu pedido" (4 colunas) ── */}
          <aside aria-label="Seu pedido" className="hidden lg:block lg:col-span-4 sticky top-24">
            <div className="rounded-3xl bg-white p-6 border border-stone-200/80 shadow-[0_4px_24px_rgba(0,0,0,0.04)] flex flex-col">
              
              {/* Topo do Carrinho */}
              <div className="flex items-center gap-3 pb-5 border-b border-stone-100">
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-amber-400 text-stone-950 shadow-2xs">
                  <ShoppingBag className="h-5 w-5" strokeWidth={2.4} />
                </div>
                <h2 className="cat-display text-xl font-black text-stone-950 tracking-tight">
                  Seu pedido
                </h2>
              </div>

              {/* Conteúdo do Carrinho */}
              {cart.length === 0 ? (
                <div className="py-12 flex flex-col items-center justify-center text-center">
                  <div className="relative mb-4 flex items-center justify-center">
                    {/* Linhas de brilho radiantes */}
                    <div className="absolute -top-3 left-1/2 -translate-x-1/2 w-14 flex justify-between pointer-events-none text-stone-400">
                      <span className="block w-0.5 h-2 bg-stone-300 rotate-[-25deg] rounded-full" />
                      <span className="block w-0.5 h-2.5 bg-stone-300 -translate-y-1 rounded-full" />
                      <span className="block w-0.5 h-2 bg-stone-300 rotate-[25deg] rounded-full" />
                    </div>
                    <div className="flex h-20 w-20 items-center justify-center text-stone-400">
                      <ShoppingBag className="h-16 w-16 stroke-[1.25]" />
                    </div>
                  </div>
                  <p className="text-base font-black text-stone-900">Seu carrinho está vazio</p>
                  <p className="mt-1 text-xs text-stone-500">Escolha seus produtos para começar.</p>
                </div>
              ) : (
                <div className="pt-4 flex flex-col gap-4">
                  <div className="max-h-[42vh] overflow-y-auto pr-1">
                    {renderCartLines(true)}
                  </div>
                  
                  <div className="h-px bg-stone-100" />

                  <div className="flex items-baseline justify-between">
                    <span className="text-sm font-bold text-stone-600">Total</span>
                    <span className="cat-display text-2xl font-black text-stone-950 leading-none">
                      {formatCurrency(cartSubtotal)}
                    </span>
                  </div>

                  <p className="-mt-2 text-[11px] font-semibold text-stone-500">
                    {cartItemsCount} {cartItemsCount === 1 ? 'item' : 'itens'} · taxa de entrega calculada no próximo passo
                  </p>

                  {!isOrderingBlocked && freeDeliveryHint}

                  {isOrderingBlocked ? (
                    <button
                      type="button"
                      onClick={offlineToast}
                      className="h-12 w-full rounded-2xl bg-stone-100 text-sm font-black text-stone-500 cursor-not-allowed"
                    >
                      {isOffline ? 'Pedidos pausados' : 'Loja fechada'}
                    </button>
                  ) : (
                    <div className="space-y-2">
                      <button
                        type="button"
                        onClick={() => { setIsCartOpen(true); setIsCheckout(true); }}
                        className="h-12 w-full rounded-2xl bg-amber-400 hover:bg-amber-500 text-stone-950 font-black text-sm shadow-xs transition-all active:scale-[0.99] flex items-center justify-center gap-2"
                      >
                        <span>Finalizar pedido</span>
                        <ArrowRight className="h-4 w-4" />
                      </button>

                      <button
                        type="button"
                        onClick={() => { if (window.confirm('Tirar todos os itens do carrinho?')) setCart([]); }}
                        className="w-full text-center text-xs font-bold text-stone-400 hover:text-red-600 transition-colors py-1"
                      >
                        Esvaziar carrinho
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Banner Inferior: Entrega ou Retirada */}
              <div 
                onClick={() => { setIsCartOpen(true); setIsCheckout(true); }}
                className="mt-6 pt-4 border-t border-stone-100 flex items-center justify-between gap-3 text-stone-700 hover:text-stone-950 cursor-pointer transition-colors group"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <Truck className="h-5 w-5 shrink-0 text-stone-600 group-hover:text-amber-600 transition-colors" />
                  <div className="flex flex-col min-w-0">
                    <span className="text-xs font-black text-stone-900 leading-tight">Entrega ou retirada</span>
                    <span className="text-[11px] font-medium text-stone-500 truncate">Consulte o prazo para seu endereço</span>
                  </div>
                </div>
                <ChevronRight className="h-4 w-4 shrink-0 text-stone-400 group-hover:text-stone-700 transition-colors" />
              </div>

            </div>
          </aside>

        </div>
      </div>

      {/* ── Barra do carrinho (celular estilo cápsula moderna) ── */}
      {cartItemsCount > 0 && !isCartOpen && (
        <div className="cat-fade fixed inset-x-4 bottom-4 z-40 mx-auto max-w-sm lg:hidden">
          <div className="flex h-14 w-full items-center justify-between rounded-full bg-zinc-950 text-white px-4 py-2 shadow-[0_10px_35px_rgba(0,0,0,0.3)] border border-white/10 backdrop-blur-md">
            <div className="flex items-center gap-2.5">
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-amber-500 text-zinc-950 font-black text-xs shadow-sm">
                {cartItemsCount}
              </span>
              <div className="flex flex-col">
                <span className="text-[10px] font-bold text-stone-400 uppercase tracking-wider leading-none">Total</span>
                <span className="cat-display font-black text-[15px] text-white leading-tight">{formatCurrency(cartSubtotal)}</span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setIsCartOpen(true)}
              className="flex h-10 items-center gap-1.5 rounded-full bg-amber-500 hover:bg-amber-400 px-4 text-xs font-black text-zinc-950 shadow-sm active:scale-95 transition-all"
            >
              <span>Ver Pedido</span>
              <ShoppingBag className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* ── Carrinho / finalizar pedido ── */}
      {isCartOpen && (
        <div
          className="cat-fade fixed inset-0 z-50 flex flex-col justify-end bg-zinc-900/50 backdrop-blur-sm sm:items-center sm:justify-center sm:p-4"
          onClick={(e) => e.target === e.currentTarget && closeCart()}
        >
          <div role="dialog" aria-modal="true" aria-label={isCheckout ? 'Finalizar pedido' : 'Carrinho'} className="cat-sheet flex h-[92vh] w-full flex-col overflow-hidden rounded-t-[28px] bg-[#f6f5f2] sm:h-auto sm:max-h-[90vh] sm:max-w-md sm:rounded-[28px]">
            <div className="flex justify-center pt-2.5 sm:hidden"><span className="h-[5px] w-11 rounded-full bg-stone-300" /></div>
            <div className="flex shrink-0 items-center justify-between px-4 pb-2 pt-2.5">
              <div className="flex items-center gap-2">
                {isCheckout && (
                  <button type="button" onClick={() => setIsCheckout(false)} aria-label="Voltar ao carrinho" className="-ml-1 flex h-11 w-11 items-center justify-center rounded-[14px] text-zinc-900 hover:bg-white">
                    <ArrowLeft className="h-5 w-5" />
                  </button>
                )}
                <h2 className="cat-display text-2xl font-extrabold">{isCheckout ? 'Finalizar pedido' : 'Seu pedido'}</h2>
              </div>
              <button type="button" onClick={closeCart} aria-label="Fechar" className="flex h-11 w-11 items-center justify-center rounded-[14px] bg-white text-zinc-900">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-4 pb-4 pt-1.5">
              {!isCheckout ? (
                cart.length > 0 ? renderCartLines() : (
                  <div className="py-16 text-center">
                    <ShoppingBag className="mx-auto mb-3 h-10 w-10 text-stone-300" />
                    <p className="text-sm font-bold text-stone-600">Carrinho vazio</p>
                    <p className="mt-1 text-xs font-semibold text-stone-500">Adicione produtos para começar</p>
                  </div>
                )
              ) : (
                <div className="flex flex-col gap-5">
                  {/* Seus dados */}
                  <div className="flex flex-col gap-2">
                    <span className="text-xs font-bold text-stone-700">Seus dados</span>
                    <label className="flex h-[46px] items-center gap-2.5 rounded-[14px] border border-stone-200 bg-white px-3.5">
                      <Phone className="h-4 w-4 text-stone-400" />
                      <input
                        type="tel"
                        inputMode="tel"
                        maxLength={15}
                        aria-label="WhatsApp"
                        placeholder="WhatsApp (85) 90000-0000"
                        value={customerPhone}
                        onChange={e => setCustomerPhone(formatPhone(e.target.value))}
                        onBlur={e => lookupCustomerByPhone(e.target.value)}
                        className="min-w-0 flex-1 bg-transparent text-[15px] font-semibold placeholder:text-stone-400 focus:outline-none"
                      />
                    </label>
                    <label className={`flex h-[46px] items-center gap-2.5 rounded-[14px] border px-3.5 ${customerAutoFilled ? 'border-green-300 bg-green-50' : 'border-stone-200 bg-white'}`}>
                      <User className="h-4 w-4 text-stone-400" />
                      <input
                        aria-label="Nome completo"
                        placeholder="Nome completo"
                        value={customerName}
                        onChange={e => { setCustomerName(e.target.value); setCustomerAutoFilled(false); }}
                        className="min-w-0 flex-1 bg-transparent text-[15px] font-semibold placeholder:text-stone-400 focus:outline-none"
                      />
                      {customerAutoFilled && <span className="shrink-0 rounded-full bg-green-100 px-2 py-0.5 text-[10px] font-extrabold text-green-800">✓ Cadastrado</span>}
                    </label>
                  </div>

                  {/* Como receber */}
                  <div role="radiogroup" aria-label="Como receber" className="grid grid-cols-2 gap-1.5 rounded-2xl bg-stone-200 p-[5px]">
                    <button type="button" role="radio" aria-checked={deliveryMethod === 'delivery'} onClick={() => setDeliveryMethod('delivery')} className={`flex h-[44px] items-center justify-center gap-2 rounded-xl text-sm font-extrabold transition ${deliveryMethod === 'delivery' ? 'bg-zinc-900 text-stone-50' : 'text-zinc-900'}`}>
                      <MapPin className="h-4 w-4" /> Entrega
                    </button>
                    <button type="button" role="radio" aria-checked={deliveryMethod === 'pickup'} onClick={() => setDeliveryMethod('pickup')} className={`flex h-[44px] items-center justify-center gap-2 rounded-xl text-sm font-extrabold transition ${deliveryMethod === 'pickup' ? 'bg-zinc-900 text-stone-50' : 'text-zinc-900'}`}>
                      <Store className="h-4 w-4" /> Retirar grátis
                    </button>
                  </div>

                  {/* Endereço */}
                  {deliveryMethod === 'delivery' && (
                    <div className="flex flex-col gap-2">
                      <span className="text-xs font-bold text-stone-700">Endereço de entrega <span className="text-red-700">*</span></span>
                      <label className="relative flex h-[46px] items-center gap-2.5 rounded-[14px] border border-stone-200 bg-white px-3.5">
                        <MapPin className="h-4 w-4 text-stone-400" />
                        <input
                          type="text"
                          inputMode="numeric"
                          aria-label="CEP"
                          placeholder="CEP 00000-000"
                          maxLength={9}
                          value={cep}
                          onChange={e => {
                            const fmt = e.target.value.replace(/\D/g, '').replace(/^(\d{5})(\d)/, '$1-$2').slice(0, 9);
                            setCep(fmt);
                            if (fmt.replace(/\D/g, '').length === 8) lookupCep(fmt);
                          }}
                          className="min-w-0 flex-1 bg-transparent text-[15px] font-semibold placeholder:text-stone-400 focus:outline-none"
                        />
                        {cepLoading && <span className="h-4 w-4 animate-spin rounded-full border-2 border-stone-300 border-t-zinc-800" aria-label="Buscando CEP" />}
                      </label>
                      {cepData && !cepLoading && (
                        <div className="flex flex-col gap-2 rounded-2xl bg-white p-3">
                          <p className="text-xs font-bold text-stone-600">{[cepData.street, cepData.neighborhood, cepData.city, cepData.state].filter(Boolean).join(' · ')}</p>
                          <input
                            type="text"
                            aria-label="Número e complemento"
                            placeholder="Número e complemento (obrigatório)"
                            value={houseNumber}
                            onChange={e => setHouseNumber(e.target.value)}
                            className={`h-11 rounded-xl bg-stone-50 px-3 text-sm font-semibold placeholder:text-stone-400 focus:outline-none focus:ring-2 ${houseNumber.trim() ? 'focus:ring-zinc-900/15' : 'ring-1 ring-red-300 focus:ring-red-300'}`}
                          />
                          {deliveryEnabled && !deliveryOutOfRange && deliveryFee != null && !deliveryToCombine && (
                            <div className="flex items-center gap-2 rounded-xl bg-green-50 px-2.5 py-2 text-xs font-bold text-green-800">
                              <Bike className="h-4 w-4" /> Entrega: {deliveryFee > 0 ? formatCurrency(deliveryFee) : 'Grátis'}
                            </div>
                          )}
                          {deliveryEnabled && deliveryOutOfRange && (
                            <div className="rounded-xl bg-red-50 px-2.5 py-2 text-xs font-bold text-red-800">Ainda não entregamos na sua região.</div>
                          )}
                          {deliveryToCombine && !deliveryOutOfRange && (
                            <div className="rounded-xl bg-amber-50 px-2.5 py-2 text-xs font-bold text-amber-900">
                              Entregamos até as {deliveryUntil}. Depois desse horário a entrega e a taxa são combinadas com o atendente pelo WhatsApp.
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Pagamento */}
                  <div className="flex flex-col gap-2">
                    <span className="text-xs font-bold text-stone-700">Pagamento na entrega <span className="text-red-700">*</span></span>
                    <div className="grid grid-cols-2 gap-2">
                      {([
                        { key: 'Pix' as const, label: 'Pix', Icon: Zap },
                        { key: 'Dinheiro' as const, label: 'Dinheiro', Icon: Banknote },
                        { key: 'Débito' as const, label: 'Débito', Icon: CreditCard },
                        { key: 'Crédito' as const, label: 'Crédito', Icon: CreditCard },
                      ]).map(({ key, label, Icon }) => (
                        <button
                          key={key}
                          type="button"
                          aria-pressed={paymentMethod === key}
                          onClick={() => setPaymentMethod(key)}
                          className={`flex h-12 items-center justify-center gap-2 rounded-[13px] bg-white text-[13px] font-extrabold transition ${paymentMethod === key ? 'border-2 border-zinc-900' : 'border border-stone-200'}`}
                        >
                          <Icon className="h-4 w-4" /> {label}
                        </button>
                      ))}
                    </div>
                    {cardFee > 0 && (
                      <p className="rounded-xl bg-blue-50 px-2.5 py-2 text-xs font-bold text-blue-800">Taxa do cartão: + {formatCurrency(cardFee)}</p>
                    )}
                  </div>

                  {/* Resumo */}
                  <div className="flex flex-col gap-1.5 rounded-2xl bg-white p-3">
                    {cart.map(item => (
                      <div key={item.productId} className="flex justify-between gap-3 text-xs font-semibold text-stone-600">
                        <span className="truncate">{item.quantity}× {item.name}</span>
                        <span className="shrink-0 whitespace-nowrap font-bold text-zinc-900">{formatCurrency(item.price * item.quantity)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Rodapé: totais + ação */}
            <div className="flex shrink-0 flex-col gap-2.5 rounded-t-3xl bg-white px-4 pb-5 pt-3.5 shadow-[0_-6px_20px_rgba(24,24,27,0.06)] sm:rounded-none">
              {isCheckout && (
                <>
                  <div className="flex justify-between text-[13px] font-semibold text-stone-600"><span>Produtos</span><span className="whitespace-nowrap">{formatCurrency(cartSubtotal)}</span></div>
                  {deliveryMethod === 'pickup' ? (
                    <div className="flex justify-between text-[13px] font-semibold text-stone-600"><span>Retirada na loja</span><span className="font-bold text-green-700">Grátis</span></div>
                  ) : deliveryToCombine ? (
                    <div className="flex justify-between text-[13px] font-semibold text-stone-600"><span>Entrega</span><span className="font-bold text-amber-800">A combinar</span></div>
                  ) : deliveryFee != null && deliveryFee > 0 ? (
                    <div className="flex justify-between text-[13px] font-semibold text-stone-600"><span>Entrega</span><span className="whitespace-nowrap">{formatCurrency(deliveryFee)}</span></div>
                  ) : deliveryFee === 0 ? (
                    <div className="flex justify-between text-[13px] font-semibold text-stone-600"><span>Entrega</span><span className="font-bold text-green-700">Grátis</span></div>
                  ) : null}
                  {cardFee > 0 && (
                    <div className="flex justify-between text-[13px] font-semibold text-stone-600"><span>Taxa do cartão ({paymentMethod})</span><span className="whitespace-nowrap">{formatCurrency(cardFee)}</span></div>
                  )}
                </>
              )}
              <div className="flex items-baseline justify-between">
                <span className="text-[15px] font-extrabold">Total</span>
                <span className="cat-display whitespace-nowrap text-[26px] font-extrabold">{formatCurrency(isCheckout ? cartTotalWithFee : cartTotal)}</span>
              </div>
              {!isOrderingBlocked && freeDeliveryHint}
              {isOrderingBlocked ? (
                <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-center">
                  <p className="text-sm font-extrabold text-amber-900">{isOffline ? 'Pedidos temporariamente pausados' : 'Loja fechada no momento'}</p>
                  <p className="mt-0.5 text-xs font-semibold text-amber-800">{isOffline ? 'Em breve voltamos a aceitar pedidos!' : storeStatus?.text || 'Volte no horário de funcionamento!'}</p>
                </div>
              ) : !isCheckout ? (
                <button type="button" disabled={cart.length === 0} onClick={() => setIsCheckout(true)} className="h-14 rounded-[18px] bg-zinc-900 text-base font-extrabold text-stone-50 active:scale-[0.99] disabled:bg-stone-200 disabled:text-stone-500">
                  Continuar
                </button>
              ) : (
                <button
                  type="button"
                  disabled={deliveryMethod === 'delivery' && deliveryEnabled && deliveryOutOfRange}
                  onClick={handleSendOrder}
                  className="flex h-14 items-center justify-center gap-2.5 rounded-[18px] bg-amber-500 text-base font-extrabold text-zinc-900 active:scale-[0.99] disabled:opacity-50"
                >
                  <MessageCircle className="h-[22px] w-[22px]" />
                  Enviar pedido pelo WhatsApp
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── Informações da loja ── */}
      {isInfoOpen && (
        <div className="cat-fade fixed inset-0 z-50 flex items-end justify-center bg-zinc-900/50 backdrop-blur-sm sm:items-center sm:p-4" onClick={() => setIsInfoOpen(false)}>
          <div role="dialog" aria-modal="true" aria-label="Informações da loja" className="cat-sheet w-full overflow-hidden rounded-t-[28px] bg-white shadow-2xl sm:max-w-md sm:rounded-[28px]" onClick={(e: React.MouseEvent) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-5 py-4">
              <h2 className="cat-display text-xl font-extrabold">{settings?.name}</h2>
              <button type="button" onClick={() => setIsInfoOpen(false)} aria-label="Fechar" className="flex h-11 w-11 items-center justify-center rounded-[14px] bg-stone-100"><X className="h-5 w-5" /></button>
            </div>
            <div className="mx-5 grid grid-cols-3 gap-1 rounded-2xl bg-stone-100 p-1" role="tablist">
              {(['sobre', 'horario', 'pagamento'] as const).map(tab => (
                <button key={tab} type="button" role="tab" aria-selected={infoTab === tab} onClick={() => setInfoTab(tab)} className={`h-10 rounded-xl text-[13px] font-extrabold transition ${infoTab === tab ? 'bg-white shadow-sm' : 'text-stone-600'}`}>
                  {tab === 'sobre' ? 'Sobre' : tab === 'horario' ? 'Horário' : 'Pagamento'}
                </button>
              ))}
            </div>
            <div className="max-h-[60vh] overflow-y-auto p-5">
              {infoTab === 'sobre' && (
                <div className="flex flex-col gap-4">
                  {settings?.businessDescription && <p className="text-sm font-medium leading-relaxed text-stone-700">{settings.businessDescription}</p>}
                  {whatsappHref && (
                    <a href={whatsappHref} target="_blank" rel="noopener noreferrer" className="flex h-12 items-center gap-2.5 rounded-2xl bg-zinc-900 px-4 text-sm font-bold text-stone-50">
                      <MessageCircle className="h-5 w-5 text-amber-400" /> {settings?.phone}
                    </a>
                  )}
                  {settings?.address && (
                    <div className="flex items-start gap-2.5 text-sm font-semibold text-stone-700"><MapPin className="mt-0.5 h-4 w-4 shrink-0" />{settings.address}</div>
                  )}
                  {!settings?.businessDescription && !settings?.phone && !settings?.address && (
                    <p className="py-6 text-center text-sm font-semibold text-stone-500">Nenhuma informação configurada.</p>
                  )}
                </div>
              )}
              {infoTab === 'horario' && (
                Object.keys(parsedHours).length === 0 ? (
                  <p className="py-6 text-center text-sm font-semibold text-stone-500">Horários não configurados.</p>
                ) : (
                  <div className="flex flex-col">
                    {CATALOG_DAYS.map((key, i) => {
                      const day = parsedHours[key];
                      const isToday = new Date().getDay() === i;
                      return (
                        <div key={key} className={`flex items-center justify-between rounded-xl px-3 py-3 ${isToday ? 'bg-amber-50' : ''}`}>
                          <span className={`text-sm ${isToday ? 'font-extrabold' : 'font-semibold text-stone-700'}`}>{CATALOG_DAY_NAMES[i]}{isToday ? ' (hoje)' : ''}</span>
                          <span className={`whitespace-nowrap text-sm font-bold ${day?.open ? 'text-zinc-900' : 'text-stone-500'}`}>
                            {day?.open && day.from && day.to ? `${day.from} às ${day.to}` : 'Fechado'}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )
              )}
              {infoTab === 'pagamento' && (
                parsedPayments.length === 0 ? (
                  <p className="py-6 text-center text-sm font-semibold text-stone-500">Formas de pagamento não configuradas.</p>
                ) : (
                  <div className="flex flex-col gap-2">
                    {parsedPayments.map((p: string) => (
                      <div key={p} className="flex items-center gap-3 rounded-2xl bg-stone-50 px-3 py-2.5">
                        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-white">
                          {p === 'Dinheiro' ? <Banknote className="h-4 w-4" /> : p === 'Pix' ? <DollarSign className="h-4 w-4" /> : <CreditCard className="h-4 w-4" />}
                        </span>
                        <span className="text-sm font-bold">{p}</span>
                      </div>
                    ))}
                  </div>
                )
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── Detalhes do produto ── */}
      {selectedProduct && (
        <div className="cat-fade fixed inset-0 z-50 flex items-end justify-center bg-zinc-950/60 backdrop-blur-sm md:items-center md:p-4" onClick={() => setSelectedProduct(null)}>
          <div role="dialog" aria-modal="true" aria-label={selectedProduct.name} className="cat-sheet relative flex max-h-[92vh] w-full flex-col overflow-hidden rounded-t-[28px] bg-white shadow-2xl md:w-[680px] md:max-w-2xl md:rounded-[28px]" onClick={(e: React.MouseEvent) => e.stopPropagation()}>
            <button type="button" onClick={() => setSelectedProduct(null)} aria-label="Fechar" className="absolute right-3.5 top-3.5 z-10 flex h-10 w-10 items-center justify-center rounded-full bg-white/90 shadow text-zinc-800 hover:bg-white"><X className="h-5 w-5" /></button>
            <div className="flex flex-col overflow-auto md:flex-row">
              <div className="flex h-64 w-full items-center justify-center bg-white p-4 md:h-auto md:min-h-[320px] md:w-72 md:shrink-0">
                {selectedProduct.imageUrl ? (
                  // Foto do card (já baixada) aparece na hora; a versão grande
                  // entra por cima assim que chega — sem tela carregando
                  <div className={`relative h-[210px] w-full md:h-[260px] ${isOutOfStock(selectedProduct) ? 'opacity-60 grayscale' : ''}`}>
                    <img
                      src={withWidth(selectedProduct.imageUrl, 320)}
                      srcSet={imgSrcSet(selectedProduct.imageUrl)}
                      sizes={CARD_IMG_SIZES}
                      alt=""
                      aria-hidden="true"
                      onError={hideBrokenImg}
                      className={`absolute inset-0 h-full w-full object-contain transition-opacity duration-200 ${bigImageReady === selectedProduct.id ? 'opacity-0' : 'opacity-100'}`}
                    />
                    <img
                      key={selectedProduct.id}
                      src={withWidth(selectedProduct.imageUrl, 800)}
                      alt={selectedProduct.name}
                      decoding="async"
                      onLoad={() => setBigImageReady(selectedProduct.id)}
                      onError={hideBrokenImg}
                      className={`absolute inset-0 h-full w-full object-contain transition-opacity duration-200 ${bigImageReady === selectedProduct.id ? 'opacity-100' : 'opacity-0'}`}
                    />
                  </div>
                ) : <Package className="h-16 w-16 text-stone-300" />}
              </div>
              <div className="flex flex-1 flex-col justify-between p-6">
                <div className="flex flex-col gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    {selectedProduct.category && <span className="rounded-full bg-stone-100 px-3 py-1 text-xs font-bold text-stone-700">{prettyCategory(selectedProduct.category)}</span>}
                    <span className="rounded-full bg-amber-500/15 border border-amber-500/30 px-3 py-1 text-xs font-extrabold text-amber-900">{saleUnitOf(selectedProduct)}</span>
                    {(() => {
                      const bBadge = getBeerTypeBadge(detectBeerType(selectedProduct));
                      return bBadge ? (
                        <span className={`rounded-full px-3 py-1 text-xs font-black border flex items-center gap-1 ${bBadge.bgClass} ${bBadge.textClass} ${bBadge.borderClass}`}>
                          <span>{bBadge.emoji}</span>
                          <span>{bBadge.badge}</span>
                        </span>
                      ) : null;
                    })()}
                    {promoOf(selectedProduct) && <span className="rounded-full bg-gradient-to-r from-amber-500 to-amber-400 px-3 py-1 text-xs font-black uppercase text-zinc-950 shadow-sm">Oferta</span>}
                    {isOutOfStock(selectedProduct) && <span className="rounded-full bg-zinc-800 px-3 py-1 text-xs font-extrabold text-white">Esgotado</span>}
                  </div>
                  <h2 className="cat-display text-2xl font-black text-zinc-900 leading-tight">{selectedProduct.name}</h2>
                  {selectedProduct.description && <p className="text-sm font-medium leading-relaxed text-stone-600">{selectedProduct.description}</p>}
                </div>
                <div className="pt-4 mt-4 border-t border-stone-100">
                  <div className="mb-4">{renderPrice(selectedProduct, 'lg')}</div>
                  <div className="flex items-center gap-3">
                    <div className="flex h-12 items-center rounded-2xl border border-stone-200 bg-stone-50">
                      <button type="button" onClick={() => setModalQty((q: number) => Math.max(1, q - 1))} disabled={modalQty <= 1} aria-label="Menos um" className="flex h-12 w-12 items-center justify-center text-zinc-800 disabled:opacity-30"><Minus className="h-4 w-4" strokeWidth={2.6} /></button>
                      <span className="w-8 text-center text-base font-black tabular-nums">{modalQty}</span>
                      <button
                        type="button"
                        onClick={() => setModalQty((q: number) => Math.min(q + 1, getEffectiveStock(selectedProduct) > 0 ? getEffectiveStock(selectedProduct) : 999))}
                        disabled={getEffectiveStock(selectedProduct) > 0 && modalQty >= getEffectiveStock(selectedProduct)}
                        aria-label="Mais um"
                        className="flex h-12 w-12 items-center justify-center text-zinc-800 disabled:opacity-30"
                      ><Plus className="h-4 w-4" strokeWidth={2.6} /></button>
                    </div>
                    <button
                      type="button"
                      onClick={() => { if (isOrderingBlocked) { offlineToast(); return; } addToCartFromModal(); }}
                      disabled={isOutOfStock(selectedProduct)}
                      className="h-12 flex-1 rounded-2xl bg-gradient-to-r from-amber-500 to-amber-400 text-sm font-black text-zinc-950 shadow-md transition-all active:scale-[0.98] hover:from-amber-400 hover:to-amber-300 disabled:bg-stone-200 disabled:text-stone-500"
                    >
                      {isOutOfStock(selectedProduct) ? 'Esgotado' : 'Adicionar ao carrinho'}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}



    </div>
  );
}
