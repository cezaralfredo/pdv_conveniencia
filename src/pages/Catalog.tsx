import React, { useState, useEffect, useMemo, useRef, useDeferredValue } from 'react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { getProducts, Product, getCompanySettings, CompanySettings, getOrders, saveOrders, Order, SaleItem, computeCardFee } from '@/store/data';
import { useDataSync } from '@/hooks/useDataSync';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ShoppingCart, Search, Plus, Minus, Trash2, MapPin, Phone, User, Store, ArrowLeft, Send, X, Package, ChevronDown, Info, Clock, CreditCard, DollarSign, Banknote, Zap } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { formatCurrency, formatStockDisplay, companyLogoUrl, formatPhone } from '@/lib/utils';
import { startUpdateWatcher } from '@/lib/appUpdate';
import { toast } from 'sonner';

export default function Catalog() {
  const [products, setProducts] = useState<Product[]>([]);
  const [settings, setSettings] = useState<CompanySettings | null>(null);
  const [shuffleSeed] = useState(() => Math.random());
  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('Todos');
  const [cart, setCart] = useState<SaleItem[]>([]);
  const [isCartOpen, setIsCartOpen] = useState(false);
  const [isCheckout, setIsCheckout] = useState(false);
  const [isSearchFocused, setIsSearchFocused] = useState(false);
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
  const [deliveryFee, setDeliveryFee] = useState<number | null>(null);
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
        const pre = (window as any).__catalogPreload as Promise<{ products?: Product[]; settings?: CompanySettings } | null> | undefined;
        if (pre) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (window as any).__catalogPreload = undefined;
          const data = await pre;
          if (data) {
            setProducts(data.products || []);
            setSettings(data.settings || null);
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
      if (document.visibilityState === 'visible' && Date.now() - lastFetchAt >= POLL_INTERVAL) load();
    };
    document.addEventListener('visibilitychange', handleVisibility);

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
        if (model === 'product') {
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
      document.removeEventListener('visibilitychange', handleVisibility);
      socket?.disconnect();
    };
  }, []);

  useEffect(() => {
    const handleScroll = () => setScrolled(window.scrollY > 20);
    window.addEventListener('scroll', handleScroll);
    return () => window.removeEventListener('scroll', handleScroll);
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

  const hasPromos = useMemo(() => products.some(p => p.promoActive && p.promoPrice && p.promoPrice > 0), [products]);
  const hasKits = useMemo(() => products.some(p => p.isKit), [products]);
  const categories = useMemo(() => [
    'Todos',
    ...(hasPromos ? ['Ofertas'] : []),
    ...(hasKits ? ['Kit'] : []),
    ...Array.from(new Set(products.map(p => p.category))).sort((a, b) => String(a).localeCompare(String(b)))
  ], [products, hasPromos, hasKits]);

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
    const q = deferredSearch.trim().toLowerCase();
    return products
      .filter(p => {
        if (p.isActive === false) return false;
        const matchesSearch = !q ||
          (p.name || '').toLowerCase().includes(q) ||
          (p.category || '').toLowerCase().includes(q) ||
          String(p.code || '').includes(q) ||
          (p.barcode || '').includes(q);
        const matchesCategory =
          selectedCategory === 'Todos' ||
          (selectedCategory === 'Ofertas' ? !!(p.promoActive && p.promoPrice && p.promoPrice > 0) :
           selectedCategory === 'Kit' ? !!p.isKit :
           p.category === selectedCategory);
        return matchesSearch && matchesCategory;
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
  }, [products, deferredSearch, selectedCategory, productRandMap]);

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
  const cartTotal = cartSubtotal + (deliveryMethod === 'delivery' && deliveryFee != null ? deliveryFee : 0);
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
        let custLat = data?.location?.coordinates?.latitude;
        let custLng = data?.location?.coordinates?.longitude;

        // Fallback: BrasilAPI sem coordenadas → Nominatim
        if (!custLat || !custLng) {
          try {
            const parts = [data.street, data.neighborhood, data.city, data.state, 'Brasil'].filter(Boolean);
            if (parts.length >= 2) {
              const q = encodeURIComponent(parts.join(', '));
              const nomRes = await fetch(`https://nominatim.openstreetmap.org/search?q=${q}&format=json&limit=1`, {
                headers: { 'Accept-Language': 'pt-BR' }
              });
              const nomData = await nomRes.json();
              if (nomData?.[0]?.lat && nomData?.[0]?.lon) {
                custLat = parseFloat(nomData[0].lat);
                custLng = parseFloat(nomData[0].lon);
              }
            }
          } catch { /* segue sem coordenadas */ }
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

    const fee = deliveryMethod === 'delivery' && deliveryFee != null ? deliveryFee : 0;

    const newOrder: Order = {
      id: Date.now().toString(),
      date: new Date().toISOString(),
      items: cart,
      total: cartSubtotal + fee,
      deliveryFee: fee > 0 ? fee : undefined,
      customerName,
      customerPhone,
      customerAddress: finalAddress,
      ...(paymentMethod ? { paymentMethod } : {}),
      status: 'pending',
      source: 'catalog',
    };

    // Save to system
    const currentOrders = getOrders();
    saveOrders([...currentOrders, newOrder]);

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
      if (fee > 0) message += `\n*Frete:* ${formatCurrency(fee)}`;
      if (cardFee > 0) {
        message += `\n*Taxa do cartão:* ${formatCurrency(cardFee)}`;
        message += `\n*Total do Pedido:* ${formatCurrency(cartSubtotal + fee + cardFee)}`;
      } else {
        message += `\n*Total do Pedido:* ${formatCurrency(cartSubtotal + fee)}`;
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

  const productCount = filteredProducts.length;

  return (
    <div className="min-h-screen bg-[#fafafa] font-sans antialiased">
      {/* Inline styles for custom animations */}
      <style>{`
        .catalog-root {
          font-family: 'Inter', system-ui, -apple-system, sans-serif;
        }
        .catalog-root * {
          font-family: inherit;
        }
        .hide-scrollbar::-webkit-scrollbar { display: none; }
        .hide-scrollbar { -ms-overflow-style: none; scrollbar-width: none; }
        
        @keyframes fadeInUp {
          from { opacity: 0; transform: translateY(16px); }
          to { opacity: 1; transform: translateY(0); }
        }
        .animate-fade-in-up {
          animation: fadeInUp 0.4s ease-out forwards;
        }
        .product-card {
          animation: fadeInUp 0.4s ease-out forwards;
          opacity: 0;
        }
        .product-card:nth-child(1) { animation-delay: 0.02s; }
        .product-card:nth-child(2) { animation-delay: 0.04s; }
        .product-card:nth-child(3) { animation-delay: 0.06s; }
        .product-card:nth-child(4) { animation-delay: 0.08s; }
        .product-card:nth-child(5) { animation-delay: 0.10s; }
        .product-card:nth-child(6) { animation-delay: 0.12s; }
        .product-card:nth-child(7) { animation-delay: 0.14s; }
        .product-card:nth-child(8) { animation-delay: 0.16s; }
        .product-card:nth-child(n+9) { animation-delay: 0.18s; }
      `}</style>

      <div className="catalog-root">
        {/* Header sticky — inclui busca e categorias */}
        <header className={`sticky top-0 z-30 transition-all duration-300 ${scrolled ? 'bg-white/95 backdrop-blur-xl shadow-[0_1px_8px_rgba(0,0,0,0.06)]' : 'bg-white'}`}>
          <div className="w-full max-w-7xl mx-auto px-4 sm:px-6">
            {/* Bloco da marca — no mobile, recolhe ao rolar para sobrar tela
                para os produtos (busca e categorias continuam fixas) */}
            <div className={`overflow-hidden transition-all duration-300 sm:max-h-none sm:opacity-100 ${scrolled ? 'max-h-0 opacity-0' : 'max-h-[240px] opacity-100'}`}>
              {/* Linha 1: logo + nome + botão WhatsApp (pill só no desktop) */}
              <div className="flex items-center justify-between gap-3 pt-3 pb-1">
                {/* Logo */}
                <div className="shrink-0">
                  {logoUrl ? (
                    <div className="flex h-24 w-24 sm:h-28 sm:w-28 items-center justify-center rounded-2xl bg-[#fff7dc] shadow-sm ring-1 ring-black/[0.04] overflow-hidden">
                      <img src={logoUrl} alt={settings?.name || 'Logo'} className="h-20 w-20 sm:h-24 sm:w-24 object-contain rounded-xl" />
                    </div>
                  ) : (
                    <div className="w-12 h-12 bg-zinc-900 rounded-2xl flex items-center justify-center shadow-sm">
                      <Store className="w-5 h-5 text-white" />
                    </div>
                  )}
                </div>

                {/* Nome + subtítulo + status */}
                <div className="min-w-0 flex-1">
                  <h1 className="font-bold text-2xl sm:text-3xl text-zinc-900 leading-tight tracking-tight">
                    {settings?.name || 'Catálogo'}
                  </h1>
                  {settings?.subtitle && (
                    <p className="text-[11px] text-zinc-400 font-semibold uppercase tracking-widest mt-0.5">
                      {settings.subtitle}
                    </p>
                  )}
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1.5">
                    {isOffline ? (
                      <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-700">
                        Pedidos desativados
                      </span>
                    ) : storeStatus && (
                      <span className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full ${storeStatus.open ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-600'}`}>
                        {storeStatus.text}
                      </span>
                    )}
                    {(settings?.businessHours || settings?.acceptedPayments || settings?.businessDescription || settings?.address || settings?.phone) && (
                      <button
                        onClick={() => { setIsInfoOpen(true); setInfoTab('sobre'); }}
                        className="text-[11px] font-semibold text-zinc-400 hover:text-zinc-700 flex items-center gap-1 transition-colors"
                      >
                        <Info className="w-3 h-3" />
                        Mais informações
                      </button>
                    )}
                  </div>
                </div>

                {/* Busca + Categorias — só desktop, aproveita o espaço vazio entre o nome e o WhatsApp */}
                <div className="hidden sm:flex flex-1 items-center justify-center gap-2">
                  <div className={`relative w-full max-w-xs transition-all duration-200 ${isSearchFocused ? 'scale-[1.01]' : ''}`}>
                    <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-[16px] h-[16px] text-zinc-300" />
                    <input
                      placeholder="Buscar..."
                      className="w-full h-10 pl-9 pr-8 bg-zinc-50 border-0 rounded-full text-sm text-zinc-900 placeholder:text-zinc-300 focus:outline-none focus:ring-2 focus:ring-zinc-900/10 focus:bg-white transition-all duration-200"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      onFocus={() => setIsSearchFocused(true)}
                      onBlur={() => setIsSearchFocused(false)}
                    />
                    {search && (
                      <button
                        onClick={() => setSearch('')}
                        className="absolute right-3 top-1/2 -translate-y-1/2 p-0.5 rounded-full hover:bg-zinc-200 transition-colors"
                      >
                        <X className="w-3.5 h-3.5 text-zinc-400" />
                      </button>
                    )}
                  </div>
                  <DropdownMenu.Root>
                    <DropdownMenu.Trigger asChild>
                      <button className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full text-[13px] font-medium bg-white border border-zinc-200 text-zinc-600 hover:bg-zinc-50 hover:border-zinc-300 transition-colors shadow-sm">
                        {selectedCategory === 'Todos' ? 'Categorias' : selectedCategory}
                        <ChevronDown className="w-3.5 h-3.5" />
                      </button>
                    </DropdownMenu.Trigger>
                    <DropdownMenu.Portal>
                      <DropdownMenu.Content
                        align="center"
                        sideOffset={8}
                        className="z-50 min-w-[200px] max-h-[60vh] overflow-y-auto rounded-2xl bg-white shadow-xl ring-1 ring-black/5 p-1.5"
                      >
                        {categories.map(category => (
                          <DropdownMenu.Item
                            key={category}
                            onSelect={() => setSelectedCategory(category)}
                            className={`px-3 py-2 rounded-xl text-[13px] font-medium cursor-pointer outline-none transition-colors ${
                              category === 'Ofertas'
                                ? selectedCategory === 'Ofertas' ? 'bg-red-500 text-white' : 'text-red-500 hover:bg-red-50'
                                : selectedCategory === category ? 'bg-zinc-900 text-white' : 'text-zinc-600 hover:bg-zinc-50'
                            }`}
                          >
                            {category}
                          </DropdownMenu.Item>
                        ))}
                      </DropdownMenu.Content>
                    </DropdownMenu.Portal>
                  </DropdownMenu.Root>
                </div>

                {/* Botão WhatsApp compacto — apenas desktop; no mobile vira botão de largura total abaixo */}
                {settings?.phone && (
                  <a
                    href={`https://wa.me/55${settings.phone.replace(/\D/g, '')}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="hidden sm:inline-flex shrink-0 items-center gap-2 rounded-full bg-[#25D366] px-4 py-2.5 text-white shadow-md transition-all duration-200 hover:bg-[#1ebe5d] active:scale-95"
                  >
                    <svg viewBox="0 0 24 24" className="h-4 w-4 fill-white shrink-0">
                      <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/>
                    </svg>
                    <span className="font-semibold text-[14px]">{settings.phone}</span>
                  </a>
                )}
              </div>

            </div>

            {/* Telefone (mobile) + busca na mesma linha — desktop já tem a busca lá em cima, ao lado de Categorias */}
            <div className="sm:hidden pb-3 flex items-center gap-2">
              {settings?.phone && (
                <a
                  href={`https://wa.me/55${settings.phone.replace(/\D/g, '')}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="sm:hidden shrink-0 flex items-center gap-2 h-12 rounded-2xl bg-[#25D366] px-3.5 text-white shadow-[0_4px_14px_rgba(37,211,102,0.35)] transition-all duration-200 active:scale-[0.98]"
                >
                  <svg viewBox="0 0 24 24" className="h-6 w-6 fill-white shrink-0">
                    <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/>
                  </svg>
                  <span className="font-bold text-[17px] tracking-wide">{settings.phone}</span>
                </a>
              )}
              <div className={`relative flex-1 min-w-0 transition-all duration-200 ${isSearchFocused ? 'scale-[1.01]' : ''}`}>
                <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-[18px] h-[18px] text-zinc-300" />
                <input
                  placeholder="Buscar..."
                  className="w-full h-12 sm:h-11 pl-10 pr-4 bg-zinc-50 sm:bg-zinc-50 border border-zinc-100 sm:border-0 rounded-2xl sm:rounded-xl text-sm text-zinc-900 placeholder:text-zinc-300 shadow-[0_8px_24px_rgba(15,23,42,0.06)] sm:shadow-none focus:outline-none focus:ring-2 focus:ring-zinc-900/10 focus:bg-white transition-all duration-200"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  onFocus={() => setIsSearchFocused(true)}
                  onBlur={() => setIsSearchFocused(false)}
                />
                {search && (
                  <button 
                    onClick={() => setSearch('')}
                    className="absolute right-3 top-1/2 -translate-y-1/2 p-0.5 rounded-full hover:bg-zinc-200 transition-colors"
                  >
                    <X className="w-3.5 h-3.5 text-zinc-400" />
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Categories — mobile: dentro do header sticky (desktop já sobe pro dropdown ao lado do logo) */}
          <div className="w-full border-t border-zinc-100 sm:hidden">
            <div className="max-w-7xl mx-auto px-4 sm:px-6 py-2.5">
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setSelectedCategory('Todos')}
                  className={`whitespace-nowrap px-4 py-2 rounded-full text-[13px] font-medium transition-all duration-200 shrink-0 ${
                    selectedCategory === 'Todos'
                      ? 'bg-zinc-900 text-white shadow-sm'
                      : 'bg-white text-zinc-500 border border-zinc-100'
                  }`}
                >
                  Todos
                </button>
                {hasPromos && (
                  <button
                    onClick={() => setSelectedCategory('Ofertas')}
                    className={`whitespace-nowrap px-4 py-2 rounded-full text-[13px] font-medium transition-all duration-200 shrink-0 ${
                      selectedCategory === 'Ofertas'
                        ? 'bg-red-500 text-white shadow-md shadow-red-200'
                        : 'bg-red-50 text-red-500 border border-red-200'
                    }`}
                  >
                    Ofertas
                  </button>
                )}
                <div className="relative flex-1 min-w-0">
                  {(() => {
                    const dropdownCategories = categories.filter(c => c !== 'Todos' && c !== 'Ofertas');
                    const isDropdownActive = dropdownCategories.includes(selectedCategory);
                    return (
                      <>
                        <select
                          value={isDropdownActive ? selectedCategory : ''}
                          onChange={e => setSelectedCategory(e.target.value || 'Todos')}
                          className={`w-full appearance-none whitespace-nowrap pl-4 pr-9 py-2 rounded-full text-[13px] font-medium transition-all duration-200 truncate ${
                            isDropdownActive
                              ? 'bg-zinc-900 text-white shadow-sm'
                              : 'bg-white text-zinc-500 border border-zinc-100'
                          }`}
                        >
                          <option value="">Categorias</option>
                          {dropdownCategories.map(c => (
                            <option key={c} value={c}>{c}</option>
                          ))}
                        </select>
                        <ChevronDown className={`pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 ${isDropdownActive ? 'text-white' : 'text-zinc-400'}`} />
                      </>
                    );
                  })()}
                </div>
              </div>
            </div>
          </div>
        </header>

        {/* Banner offline / loja fechada */}
        {isOrderingBlocked && (
          <div className="w-full max-w-7xl mx-auto px-4 sm:px-6 pt-3">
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
        <div className="w-full max-w-7xl mx-auto px-4 sm:px-6 pt-2 pb-1">
          <p className="text-[12px] text-zinc-400 font-medium">
            {productCount} {productCount === 1 ? 'produto' : 'produtos'}
            {selectedCategory !== 'Todos' && ` em ${selectedCategory}`}
          </p>
        </div>

        {/* Product Grid */}
        <main className="w-full max-w-7xl mx-auto px-4 sm:px-6 py-3 pb-28">
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3 sm:gap-4">
            {filteredProducts.map((product) => {
              const cartItem = cart.find(item => item.productId === product.id);
              const outOfStock = isOutOfStock(product);
              const isPromo = product.promoActive && product.promoPrice && product.promoPrice > 0;
              const isSuperPromo = isPromo && !!product.superPromo;
              return (
                <div
                  key={product.id}
                  className="product-card group h-full"
                >
                  <div className={`bg-white rounded-2xl overflow-hidden flex flex-col h-full transition-all duration-200 ${
                    outOfStock ? 'opacity-70' : 'hover:shadow-lg hover:-translate-y-0.5'
                  }`}>
                    {/* Image */}
                    <div className="aspect-square bg-zinc-50 relative overflow-hidden cursor-pointer rounded-t-2xl" onClick={() => !outOfStock && openModal(product)}>
                      {product.imageUrl ? (
                        <img
                          src={product.imageUrl}
                          alt={product.name}
                          className={`w-full h-full object-cover transition-transform duration-500 group-hover:scale-105 ${outOfStock ? 'grayscale' : ''}`}
                          loading="lazy"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-zinc-50 to-zinc-100">
                          <Package className="w-10 h-10 text-zinc-200" />
                        </div>
                      )}
                      {outOfStock && (
                        <div className="absolute top-2 left-2">
                          <span className="bg-zinc-800 text-white px-2.5 py-0.5 rounded-full text-[10px] font-bold tracking-wider uppercase shadow-sm">
                            Esgotado
                          </span>
                        </div>
                      )}
                      {isPromo && !outOfStock && (
                        <div className="absolute top-2 left-2">
                          {isSuperPromo ? (
                            <span className="flex items-center gap-1 bg-gradient-to-r from-orange-500 to-red-500 text-white px-3 py-1 rounded-xl text-[11px] font-black tracking-wide uppercase shadow-lg animate-pulse" style={{boxShadow:'0 4px 14px rgba(234,88,12,0.5)'}}>
                              <Zap className="w-3.5 h-3.5 fill-white stroke-white shrink-0" />
                              Oferta
                            </span>
                          ) : (
                            <span className="bg-red-500 text-white px-2 py-0.5 rounded-full text-[10px] font-bold tracking-wide uppercase shadow-sm">
                              Oferta
                            </span>
                          )}
                        </div>
                      )}
                      {cartItem && (
                        <div className="absolute top-2 right-2">
                          <span className="bg-zinc-900 text-white text-[10px] font-bold w-5 h-5 rounded-full flex items-center justify-center shadow-lg">
                            {cartItem.quantity}
                          </span>
                        </div>
                      )}
                    </div>

                    {/* Info */}
                    <div className="p-3 sm:p-3.5 flex flex-col flex-1">
                      {product.code && (
                        <span className="text-[10px] text-zinc-300 font-medium mb-0.5">#{product.code}</span>
                      )}
                      <h3 className="font-semibold text-zinc-800 text-[13px] sm:text-sm leading-snug line-clamp-2 mb-2 flex-1">
                        {product.name}
                      </h3>

                      <div className="mt-2">
                        <div className="flex items-end justify-between mb-2">
                          <div>
                            <p className={`font-black text-[19px] sm:text-xl tracking-tight ${isSuperPromo ? 'text-orange-500' : isPromo ? 'text-red-500' : 'text-zinc-900'}`}>
                              {formatCurrency(isPromo ? product.promoPrice! : product.sellPrice)}
                            </p>
                            {isPromo && (
                              <p className="text-[11px] text-zinc-400 line-through leading-none">
                                {formatCurrency(product.sellPrice)}
                              </p>
                            )}
                          </div>
                        </div>

                        {!isOrderingBlocked && cartItem ? (
                          <div className="flex items-center justify-between bg-zinc-50 rounded-xl p-1">
                            <button onClick={() => updateQuantity(product.id, -1)} className="w-9 h-9 flex items-center justify-center bg-white rounded-lg shadow-sm text-zinc-700 hover:bg-zinc-100 active:scale-95 transition-all">
                              <Minus className="w-3.5 h-3.5" />
                            </button>
                            <button onClick={() => openModal(product)} className="font-bold text-sm text-zinc-900 px-2">{cartItem.quantity}</button>
                            <button onClick={() => updateQuantity(product.id, 1)} disabled={cartItem.quantity >= product.stock} className="w-9 h-9 flex items-center justify-center bg-white rounded-lg shadow-sm text-zinc-700 hover:bg-zinc-100 active:scale-95 transition-all disabled:opacity-30">
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ) : (
                          <button
                            onClick={() => {
                              if (isOrderingBlocked) { offlineToast(); return; }
                              if (!outOfStock) openModal(product);
                            }}
                            disabled={outOfStock}
                            className={`w-full h-10 rounded-xl text-[13px] font-semibold transition-all duration-150 ${outOfStock ? 'bg-zinc-100 text-zinc-400 cursor-not-allowed' : isOrderingBlocked ? 'bg-zinc-100 text-zinc-500 cursor-not-allowed' : 'bg-zinc-900 hover:bg-zinc-800 active:scale-[0.98] text-white'}`}
                          >
                            {outOfStock ? 'Esgotado' : 'Adicionar'}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {filteredProducts.length === 0 && (
            !dataLoaded ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3 sm:gap-4">
                {Array.from({ length: 10 }).map((_, i) => (
                  <div key={i} className="rounded-2xl bg-zinc-100 animate-pulse aspect-[3/4]" />
                ))}
              </div>
            ) : (
              <div className="text-center py-20">
                <Package className="w-12 h-12 mx-auto mb-4 text-zinc-200" />
                <p className="text-zinc-400 text-sm font-medium">Nenhum produto encontrado</p>
                <p className="text-zinc-300 text-xs mt-1">Tente buscar por outro termo</p>
              </div>
            )
          )}
        </main>

        {/* Floating Cart Button */}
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
                className="w-full bg-zinc-900 text-white px-5 py-4 rounded-2xl shadow-[0_8px_32px_rgba(0,0,0,0.2)] flex items-center justify-between hover:bg-zinc-800 active:scale-[0.99] transition-all duration-150"
              >
                <div className="flex items-center gap-3">
                  <div className="relative">
                    <ShoppingCart className="w-5 h-5" />
                    <span className="absolute -top-2 -right-2 bg-amber-400 text-zinc-900 text-[10px] font-bold w-4.5 h-4.5 rounded-full flex items-center justify-center">
                      {cartItemsCount}
                    </span>
                  </div>
                  <span className="font-medium text-sm">Ver carrinho</span>
                </div>
                <span className="font-bold text-base">{formatCurrency(cartTotal)}</span>
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Cart/Checkout Modal */}
        <AnimatePresence>
          {isCartOpen && (
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
              className="fixed inset-0 bg-black/40 backdrop-blur-sm z-50 flex flex-col justify-end sm:justify-center sm:p-4"
              onClick={(e) => e.target === e.currentTarget && (setIsCartOpen(false), setIsCheckout(false))}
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
                      <button 
                        onClick={() => setIsCheckout(false)} 
                        className="p-1.5 -ml-1.5 rounded-lg text-zinc-400 hover:text-zinc-900 hover:bg-zinc-50 transition-all"
                      >
                        <ArrowLeft className="w-5 h-5" />
                      </button>
                    )}
                    <h2 className="text-lg font-semibold text-zinc-900">
                      {isCheckout ? 'Finalizar Pedido' : 'Carrinho'}
                    </h2>
                    {!isCheckout && cartItemsCount > 0 && (
                      <span className="text-xs text-zinc-400 font-medium bg-zinc-50 px-2 py-0.5 rounded-full">
                        {cartItemsCount} {cartItemsCount === 1 ? 'item' : 'itens'}
                      </span>
                    )}
                  </div>
                  <button 
                    onClick={() => { setIsCartOpen(false); setIsCheckout(false); }} 
                    className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-900 hover:bg-zinc-50 transition-all"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                {/* Modal Body */}
                <div className="flex-1 overflow-y-auto px-5 py-4">
                  {!isCheckout ? (
                    <div className="space-y-3">
                      {cart.map(item => (
                        <div key={item.productId} className="flex gap-3 items-center p-3 rounded-xl bg-zinc-50/80 group/item">
                          <div className="flex-1 min-w-0">
                            <h4 className="font-medium text-zinc-900 text-sm truncate">{item.name}</h4>
                            <p className="text-zinc-500 text-xs mt-0.5">
                              {formatCurrency(item.price)} × {item.quantity} = <span className="font-semibold text-zinc-800">{formatCurrency(item.price * item.quantity)}</span>
                            </p>
                          </div>
                          <div className="flex items-center gap-1.5 bg-white rounded-lg p-0.5 shadow-sm border border-zinc-100">
                            <button 
                              onClick={() => updateQuantity(item.productId, -1)} 
                              className="w-7 h-7 flex items-center justify-center rounded-md text-zinc-500 hover:bg-zinc-50 active:scale-95 transition-all"
                            >
                              <Minus className="w-3 h-3" />
                            </button>
                            <span className="font-semibold text-xs w-5 text-center text-zinc-900">{item.quantity}</span>
                            <button 
                              onClick={() => updateQuantity(item.productId, 1)} 
                              className="w-7 h-7 flex items-center justify-center rounded-md text-zinc-500 hover:bg-zinc-50 active:scale-95 transition-all"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          </div>
                          <button 
                            onClick={() => removeFromCart(item.productId)} 
                            className="p-1.5 rounded-lg text-zinc-300 hover:text-red-500 hover:bg-red-50 transition-all opacity-0 group-hover/item:opacity-100"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      ))}
                      {cart.length === 0 && (
                        <div className="text-center py-16">
                          <ShoppingCart className="w-10 h-10 mx-auto mb-3 text-zinc-200" />
                          <p className="text-zinc-400 text-sm font-medium">Carrinho vazio</p>
                          <p className="text-zinc-300 text-xs mt-1">Adicione produtos para começar</p>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-5">
                      {/* Personal Info */}
                      <div className="space-y-3">
                        <label className="text-xs font-semibold text-zinc-500 uppercase tracking-wider">Seus dados</label>
                        <div className="space-y-2.5">
                          <div className="relative">
                            <Phone className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-zinc-300" />
                            <input
                              placeholder="WhatsApp (85) 90000-0000"
                              type="tel"
                              inputMode="tel"
                              maxLength={15}
                              className="w-full h-11 pl-10 pr-4 bg-zinc-50 border-0 rounded-xl text-sm text-zinc-900 placeholder:text-zinc-300 focus:outline-none focus:ring-2 focus:ring-zinc-900/10 focus:bg-white transition-all"
                              value={customerPhone}
                              onChange={e => setCustomerPhone(formatPhone(e.target.value))}
                              onBlur={e => lookupCustomerByPhone(e.target.value)}
                            />
                          </div>
                          <div className="relative">
                            <User className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-zinc-300" />
                            <input
                              placeholder="Nome completo"
                              className={`w-full h-11 pl-10 pr-4 border-0 rounded-xl text-sm text-zinc-900 placeholder:text-zinc-300 focus:outline-none focus:ring-2 focus:ring-zinc-900/10 transition-all ${customerAutoFilled ? 'bg-green-50 ring-2 ring-green-200' : 'bg-zinc-50 focus:bg-white'}`}
                              value={customerName}
                              onChange={e => { setCustomerName(e.target.value); setCustomerAutoFilled(false); }}
                            />
                            {customerAutoFilled && (
                              <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] font-bold text-green-600 bg-green-100 px-1.5 py-0.5 rounded-full">
                                ✓ Cadastrado
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Delivery Method */}
                      <div className="space-y-3">
                        <label className="text-xs font-semibold text-zinc-500 uppercase tracking-wider">Recebimento</label>
                        <div className="grid grid-cols-2 gap-2.5">
                          <button 
                            onClick={() => setDeliveryMethod('delivery')}
                            className={`p-3.5 rounded-xl text-sm font-medium flex flex-col items-center gap-2 transition-all duration-200 ${
                              deliveryMethod === 'delivery' 
                                ? 'bg-zinc-900 text-white shadow-sm' 
                                : 'bg-zinc-50 text-zinc-500 hover:bg-zinc-100'
                            }`}
                          >
                            <MapPin className="w-5 h-5" />
                            Entrega
                          </button>
                          <button 
                            onClick={() => setDeliveryMethod('pickup')}
                            className={`p-3.5 rounded-xl text-sm font-medium flex flex-col items-center gap-2 transition-all duration-200 ${
                              deliveryMethod === 'pickup' 
                                ? 'bg-zinc-900 text-white shadow-sm' 
                                : 'bg-zinc-50 text-zinc-500 hover:bg-zinc-100'
                            }`}
                          >
                            <Store className="w-5 h-5" />
                            Retirada
                            <span className={`text-[10px] font-bold uppercase tracking-wide -mt-1 ${
                              deliveryMethod === 'pickup' ? 'text-green-300' : 'text-green-600'
                            }`}>
                              Grátis
                            </span>
                          </button>
                        </div>
                      </div>

                      {/* Delivery Address via CEP */}
                      {deliveryMethod === 'delivery' && (
                        <motion.div
                          initial={{ opacity: 0, height: 0 }}
                          animate={{ opacity: 1, height: 'auto' }}
                          exit={{ opacity: 0, height: 0 }}
                          className="space-y-3"
                        >
                          <label className="text-xs font-semibold text-zinc-500 uppercase tracking-wider">
                            Endereço de Entrega <span className="text-red-400">*</span>
                          </label>
                          {/* CEP input */}
                          <div className="relative">
                            <MapPin className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-zinc-300" />
                            <input
                              type="text"
                              inputMode="numeric"
                              placeholder="CEP (obrigatório) 00000-000"
                              maxLength={9}
                              className="w-full h-11 pl-10 pr-4 bg-zinc-50 border-0 rounded-xl text-sm text-zinc-900 placeholder:text-zinc-300 focus:outline-none focus:ring-2 focus:ring-zinc-900/10 focus:bg-white transition-all"
                              value={cep}
                              onChange={e => {
                                const fmt = e.target.value.replace(/\D/g, '').replace(/^(\d{5})(\d)/, '$1-$2').slice(0, 9);
                                setCep(fmt);
                                if (fmt.replace(/\D/g, '').length === 8) lookupCep(fmt);
                              }}
                            />
                            {cepLoading && (
                              <div className="absolute right-3.5 top-1/2 -translate-y-1/2">
                                <div className="w-4 h-4 border-2 border-zinc-300 border-t-zinc-700 rounded-full animate-spin" />
                              </div>
                            )}
                          </div>

                          {/* Address preview */}
                          {cepData && !cepLoading && (
                            <div className="bg-zinc-50 rounded-xl p-3 space-y-2">
                              <p className="text-xs font-semibold text-zinc-500">
                                {[cepData.street, cepData.neighborhood, cepData.city, cepData.state].filter(Boolean).join(' · ')}
                              </p>
                              <input
                                type="text"
                                placeholder="Número e complemento (obrigatório)"
                                className={`w-full h-9 px-3 bg-white rounded-lg text-sm text-zinc-900 placeholder:text-zinc-300 focus:outline-none focus:ring-2 transition-all ${
                                  houseNumber.trim() ? 'border-0 focus:ring-zinc-900/10' : 'border border-red-200 focus:ring-red-200'
                                }`}
                                value={houseNumber}
                                onChange={e => setHouseNumber(e.target.value)}
                              />
                              {/* Delivery fee badge */}
                              {deliveryEnabled && !deliveryOutOfRange && deliveryFee != null && (
                                <div className="flex items-center gap-2 text-xs font-semibold text-green-700 bg-green-50 rounded-lg px-2 py-1.5">
                                  <span>🛵</span>
                                  <span>Frete: {formatCurrency(deliveryFee)}</span>
                                </div>
                              )}
                              {deliveryEnabled && deliveryOutOfRange && (
                                <div className="flex items-center gap-2 text-xs font-semibold text-red-600 bg-red-50 rounded-lg px-2 py-1.5">
                                  <span>⚠️</span>
                                  <span>Ainda não entregamos na sua região.</span>
                                </div>
                              )}
                            </div>
                          )}
                        </motion.div>
                      )}

                      {/* Payment Method */}
                      <div className="space-y-3">
                        <label className="text-xs font-semibold text-zinc-500 uppercase tracking-wider">
                          Pagamento <span className="text-red-400">*</span>
                        </label>
                        <div className="grid grid-cols-2 gap-2.5">
                          {([
                            { key: 'Pix' as const,      label: 'PIX',               Icon: Zap },
                            { key: 'Dinheiro' as const, label: 'Dinheiro',          Icon: Banknote },
                            { key: 'Débito' as const,   label: 'Cartão de Débito',  Icon: CreditCard },
                            { key: 'Crédito' as const,  label: 'Cartão de Crédito', Icon: CreditCard },
                          ]).map(({ key, label, Icon }) => (
                            <button
                              key={key}
                              onClick={() => setPaymentMethod(key)}
                              className={`p-3 rounded-xl text-xs font-medium flex flex-col items-center gap-1.5 transition-all duration-200 ${
                                paymentMethod === key
                                  ? 'bg-zinc-900 text-white shadow-sm'
                                  : 'bg-zinc-50 text-zinc-500 hover:bg-zinc-100'
                              }`}
                            >
                              <Icon className="w-4 h-4" />
                              {label}
                            </button>
                          ))}
                        </div>
                        {cardFee > 0 && (
                          <div className="flex items-center gap-2 text-xs font-semibold text-blue-700 bg-blue-50 rounded-lg px-2 py-1.5">
                            <CreditCard className="w-3.5 h-3.5 shrink-0" />
                            <span>Taxa do cartão: + {formatCurrency(cardFee)} · Total: {formatCurrency(cartTotalWithFee)}</span>
                          </div>
                        )}
                      </div>

                      {/* Order summary */}
                      <div className="space-y-2 pt-2">
                        <label className="text-xs font-semibold text-zinc-500 uppercase tracking-wider">Resumo</label>
                        <div className="bg-zinc-50 rounded-xl p-3 space-y-1.5">
                          {cart.map(item => (
                            <div key={item.productId} className="flex justify-between text-xs text-zinc-600">
                              <span className="truncate pr-2">{item.quantity}× {item.name}</span>
                              <span className="font-medium text-zinc-800 shrink-0">{formatCurrency(item.price * item.quantity)}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* Modal Footer */}
                <div className="px-5 py-4 bg-white border-t border-zinc-100 shrink-0">
                  {isCheckout && deliveryMethod === 'delivery' && deliveryFee != null && deliveryFee > 0 && (
                    <div className="flex justify-between items-center mb-1">
                      <span className="text-xs text-zinc-400">Subtotal</span>
                      <span className="text-sm text-zinc-500">{formatCurrency(cartSubtotal)}</span>
                    </div>
                  )}
                  {isCheckout && deliveryMethod === 'pickup' && (
                    <div className="flex justify-between items-center mb-2">
                      <span className="text-xs text-zinc-400">Retirada na loja</span>
                      <span className="text-sm text-green-600 font-bold">Grátis</span>
                    </div>
                  )}
                  {isCheckout && deliveryMethod === 'delivery' && deliveryFee != null && deliveryFee > 0 && (
                    <div className="flex justify-between items-center mb-2">
                      <span className="text-xs text-zinc-400">Frete</span>
                      <span className="text-sm text-green-600 font-medium">+ {formatCurrency(deliveryFee)}</span>
                    </div>
                  )}
                  {isCheckout && cardFee > 0 && (
                    <div className="flex justify-between items-center mb-2">
                      <span className="text-xs text-zinc-400">Taxa do cartão ({paymentMethod})</span>
                      <span className="text-sm text-blue-600 font-medium">+ {formatCurrency(cardFee)}</span>
                    </div>
                  )}
                  <div className="flex justify-between items-center mb-3">
                    <span className="text-sm text-zinc-500">Total{isCheckout ? ' do Pedido' : ''}</span>
                    <span className="text-xl font-bold text-zinc-900">{formatCurrency(isCheckout ? cartTotalWithFee : cartTotal)}</span>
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
                      className="w-full h-12 bg-zinc-900 hover:bg-zinc-800 text-white rounded-xl text-sm font-semibold active:scale-[0.99] transition-all duration-150 disabled:bg-zinc-200 disabled:text-zinc-400"
                      disabled={cart.length === 0}
                      onClick={() => setIsCheckout(true)}
                    >
                      Continuar
                    </button>
                  ) : (
                    <button
                      className="w-full h-12 bg-[#25D366] hover:bg-[#1fb855] text-white rounded-xl text-sm font-semibold flex items-center justify-center gap-2 active:scale-[0.99] transition-all duration-150 shadow-lg shadow-green-500/20 disabled:opacity-50 disabled:cursor-not-allowed disabled:shadow-none"
                      disabled={deliveryMethod === 'delivery' && deliveryEnabled && deliveryOutOfRange}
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

        {/* Info Modal */}
        <AnimatePresence>
          {isInfoOpen && (
            <motion.div
              key="info-modal-backdrop"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 bg-black/40 backdrop-blur-sm z-50 flex items-center justify-center p-4"
              onClick={() => setIsInfoOpen(false)}
            >
              <motion.div
                key="info-modal-panel"
                initial={{ scale: 0.95, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={{ scale: 0.95, opacity: 0 }}
                transition={{ type: 'spring', damping: 28, stiffness: 300 }}
                className="bg-white w-full max-w-md rounded-2xl overflow-hidden shadow-2xl"
                onClick={(e: React.MouseEvent) => e.stopPropagation()}
              >
                <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-100">
                  <h2 className="font-semibold text-zinc-900 text-[15px]">{settings?.name}</h2>
                  <button onClick={() => setIsInfoOpen(false)} className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-900 hover:bg-zinc-50 transition-all">
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <div className="flex border-b border-zinc-100">
                  {(['sobre', 'horario', 'pagamento'] as const).map(tab => (
                    <button
                      key={tab}
                      onClick={() => setInfoTab(tab)}
                      className={`flex-1 py-3 text-[11px] font-bold uppercase tracking-wider transition-colors ${infoTab === tab ? 'text-zinc-900 border-b-2 border-zinc-900' : 'text-zinc-400 hover:text-zinc-600'}`}
                    >
                      {tab === 'sobre' ? 'Sobre' : tab === 'horario' ? 'Horário' : 'Pagamento'}
                    </button>
                  ))}
                </div>

                <div className="p-5 max-h-[60vh] overflow-y-auto">
                  {infoTab === 'sobre' && (
                    <div className="space-y-4">
                      {settings?.businessDescription && (
                        <p className="text-sm text-zinc-600 leading-relaxed">{settings.businessDescription}</p>
                      )}
                      {settings?.phone && (
                        <div>
                          <h4 className="text-[10px] font-bold uppercase text-zinc-400 tracking-wider mb-2">Contato</h4>
                          <div className="flex gap-2 flex-wrap">
                            <a
                              href={`https://wa.me/55${settings.phone.replace(/\D/g, '')}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="flex items-center gap-2 px-3 py-2 rounded-xl border border-[#25D366]/20 bg-[#25D366]/5 text-[#25D366] text-sm font-medium"
                            >
                              <svg viewBox="0 0 24 24" className="w-4 h-4 fill-[#25D366]">
                                <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/>
                              </svg>
                              {settings.phone}
                            </a>
                          </div>
                        </div>
                      )}
                      {settings?.address && (
                        <div>
                          <h4 className="text-[10px] font-bold uppercase text-zinc-400 tracking-wider mb-2">Endereço</h4>
                          <p className="text-sm text-zinc-600">{settings.address}</p>
                        </div>
                      )}
                      {!settings?.businessDescription && !settings?.phone && !settings?.address && (
                        <p className="text-sm text-zinc-400 text-center py-6">Nenhuma informação configurada.</p>
                      )}
                    </div>
                  )}

                  {infoTab === 'horario' && (
                    <div>
                      {Object.keys(parsedHours).length === 0 ? (
                        <p className="text-sm text-zinc-400 text-center py-6">Horários não configurados.</p>
                      ) : (
                        <div>
                          {CATALOG_DAYS.map((key, i) => {
                            const day = parsedHours[key];
                            const isToday = new Date().getDay() === i;
                            return (
                              <div key={key} className={`flex items-center justify-between py-3 ${i < CATALOG_DAYS.length - 1 ? 'border-b border-zinc-100' : ''} ${isToday ? 'bg-zinc-50 -mx-5 px-5 rounded-xl' : ''}`}>
                                <span className={`text-sm ${isToday ? 'font-bold text-zinc-900' : 'text-zinc-600'}`}>{CATALOG_DAY_NAMES[i]}</span>
                                <span className={`text-sm font-semibold ${day?.open ? 'text-zinc-900' : 'text-zinc-400'}`}>
                                  {day?.open && day.from && day.to ? `${day.from} às ${day.to}` : 'Fechado'}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}

                  {infoTab === 'pagamento' && (
                    <div>
                      {parsedPayments.length === 0 ? (
                        <p className="text-sm text-zinc-400 text-center py-6">Formas de pagamento não configuradas.</p>
                      ) : (
                        <div className="space-y-2">
                          {parsedPayments.map((p: string) => (
                            <div key={p} className="flex items-center gap-3 py-2.5 px-3 rounded-xl bg-zinc-50">
                              <div className="w-8 h-8 rounded-lg bg-white border border-zinc-200 flex items-center justify-center shrink-0">
                                {p === 'Dinheiro' ? <Banknote className="w-4 h-4 text-green-600" /> :
                                 p === 'Pix' ? <DollarSign className="w-4 h-4 text-teal-600" /> :
                                 <CreditCard className="w-4 h-4 text-zinc-500" />}
                              </div>
                              <span className="text-sm font-medium text-zinc-700">{p}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Product Detail Modal */}
        <AnimatePresence>
          {selectedProduct && (
            <motion.div
              key="product-modal-backdrop"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-50 flex items-end md:items-center justify-center"
              onClick={() => setSelectedProduct(null)}
            >
              <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" />
              <motion.div
                key="product-modal-panel"
                initial={{ y: 60, opacity: 0 }}
                animate={{ y: 0, opacity: 1 }}
                exit={{ y: 60, opacity: 0 }}
                transition={{ type: 'spring', damping: 26, stiffness: 320 }}
                className="relative z-10 bg-white w-full md:w-[680px] md:max-w-2xl rounded-t-2xl md:rounded-2xl overflow-hidden shadow-2xl max-h-[92vh] flex flex-col"
                onClick={(e: React.MouseEvent) => e.stopPropagation()}
              >
                {/* Close button */}
                <button
                  onClick={() => setSelectedProduct(null)}
                  className="absolute top-3 right-3 z-20 w-8 h-8 flex items-center justify-center rounded-full bg-white/90 shadow text-zinc-500 hover:text-zinc-800 transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>

                <div className="flex flex-col md:flex-row overflow-auto">
                  {/* Image */}
                  <div className="w-full md:w-56 md:shrink-0 bg-zinc-50 flex items-center justify-center md:min-h-[280px] h-52 md:h-auto p-2">
                    {selectedProduct.imageUrl ? (
                      <img
                        src={selectedProduct.imageUrl}
                        alt={selectedProduct.name}
                        className={`w-full h-full object-contain ${isOutOfStock(selectedProduct) ? 'grayscale opacity-60' : ''}`}
                      />
                    ) : (
                      <div className="flex flex-col items-center gap-2 text-zinc-400">
                        <Package className="w-16 h-16" />
                      </div>
                    )}
                  </div>

                  {/* Info */}
                  <div className="flex-1 p-5 flex flex-col gap-3">
                    {/* Category + code */}
                    <div className="flex items-center gap-2 flex-wrap">
                      {selectedProduct.category && (
                        <span className="text-xs font-medium bg-zinc-100 text-zinc-500 px-2 py-0.5 rounded-full">
                          {selectedProduct.category}
                        </span>
                      )}
                      {selectedProduct.code && (
                        <span className="text-xs text-zinc-400">#{selectedProduct.code}</span>
                      )}
                      {isOutOfStock(selectedProduct) && (
                        <span className="text-xs font-semibold bg-red-100 text-red-600 px-2 py-0.5 rounded-full">Esgotado</span>
                      )}
                    </div>

                    <h2 className="text-xl font-bold text-zinc-900 leading-tight">{selectedProduct.name}</h2>

                    {selectedProduct.description && (
                      <p className="text-sm text-zinc-500 leading-relaxed">{selectedProduct.description}</p>
                    )}

                    {/* Price */}
                    <div className="mt-auto pt-2">
                      {selectedProduct.promoActive && selectedProduct.promoPrice && selectedProduct.promoPrice > 0 ? (
                        <div className="flex items-baseline gap-2">
                          <span className="text-2xl font-bold text-zinc-900">{formatCurrency(selectedProduct.promoPrice)}</span>
                          <span className="text-sm line-through text-zinc-400">{formatCurrency(selectedProduct.sellPrice)}</span>
                          <span className="text-xs font-semibold bg-green-100 text-green-700 px-1.5 py-0.5 rounded">PROMO</span>
                        </div>
                      ) : (
                        <span className="text-2xl font-bold text-zinc-900">{formatCurrency(selectedProduct.sellPrice)}</span>
                      )}
                    </div>

                    {/* Quantity + Add */}
                    <div className="flex items-center gap-3 mt-2">
                      <div className="flex items-center gap-2 bg-zinc-100 rounded-xl px-1 py-1">
                        <button
                          onClick={() => setModalQty((q: number) => Math.max(1, q - 1))}
                          className="w-8 h-8 flex items-center justify-center rounded-lg bg-white shadow-sm text-zinc-700 hover:bg-zinc-50 transition-colors disabled:opacity-40"
                          disabled={modalQty <= 1}
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <span className="w-8 text-center text-sm font-semibold text-zinc-900">{modalQty}</span>
                        <button
                          onClick={() => setModalQty((q: number) => Math.min(q + 1, selectedProduct.stock > 0 ? selectedProduct.stock : 999))}
                          className="w-8 h-8 flex items-center justify-center rounded-lg bg-white shadow-sm text-zinc-700 hover:bg-zinc-50 transition-colors disabled:opacity-40"
                          disabled={selectedProduct.stock > 0 && modalQty >= selectedProduct.stock}
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <button
                        onClick={() => {
                          if (isOrderingBlocked) { offlineToast(); return; }
                          addToCartFromModal();
                        }}
                        disabled={isOutOfStock(selectedProduct)}
                        className="flex-1 h-10 bg-zinc-900 hover:bg-zinc-800 text-white rounded-xl text-sm font-semibold transition-all active:scale-[0.98] disabled:bg-zinc-200 disabled:text-zinc-400"
                      >
                        {isOutOfStock(selectedProduct) ? 'Esgotado' : 'Adicionar ao Carrinho'}
                      </button>
                    </div>
                  </div>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
