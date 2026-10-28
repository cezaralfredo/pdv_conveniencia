import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { 
  X, Copy, Download, Share2, Plus, Trash2, Check, Sparkles, 
  MessageCircle, RefreshCw, Smartphone, Store, Phone, MapPin,
  Tag, Layers, Settings2, Sliders, Eye, FileText
} from 'lucide-react';
import { toPng } from 'html-to-image';
import html2canvas from 'html2canvas';
import { Product, CompanySettings, getCompanySettings, getProducts, ensureProductImagesLoaded } from '@/store/data';
import { useDataSync } from '@/hooks/useDataSync';
import { formatCurrency, companyLogoUrl, formatPhone, formatShortDate } from '@/lib/utils';
import { isNativeApp, canShareNatively, shareFileNatively } from '@/lib/nativeShare';
import { toast } from 'sonner';

export type PriceTier = 'retail' | 'wholesale' | 'box';

export interface CardItemConfig {
  product: Product;
  tier: PriceTier;
  customPrice?: number;
  customLabel?: string;
}

export type CardTheme = 'gold' | 'ice' | 'clean';

interface SharePriceCardModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialProducts: Product[];
  companySettings?: CompanySettings | null;
  allProducts?: Product[];
}

// Retorna o preço e rótulo efetivo para exibição no card
export const getItemDisplayPrice = (item: CardItemConfig) => {
  const p = item.product;
  if (item.customPrice != null && item.customPrice > 0) {
    return {
      price: item.customPrice,
      label: item.customLabel || p.unit || 'UND',
      tierName: 'Personalizado',
      isPromo: false,
    };
  }

  if (item.tier === 'wholesale') {
    const price = (p.wholesalePrice && p.wholesalePrice > 0) ? p.wholesalePrice : p.sellPrice;
    const minQty = p.wholesaleMinQty && p.wholesaleMinQty > 1 ? `a partir de ${p.wholesaleMinQty} un` : 'Atacado';
    return {
      price,
      label: minQty,
      tierName: 'Atacado',
      isPromo: false,
    };
  }

  if (item.tier === 'box') {
    const qty = (p.boxQuantity && p.boxQuantity > 1) ? p.boxQuantity : 12;
    const type = (p.boxType || 'Fardo').toUpperCase();
    const price = (p.boxPrice && p.boxPrice > 0) ? p.boxPrice : (p.sellPrice * qty);
    return {
      price,
      label: `${type} c/ ${qty}`,
      tierName: `${type} c/ ${qty}`,
      isPromo: false,
    };
  }

  // Padrão: Varejo (verifica se tem promoção ativa)
  const isPromo = !!(p.promoActive && p.promoPrice && p.promoPrice > 0);
  const price = isPromo ? p.promoPrice! : p.sellPrice;
  return {
    price,
    label: p.unit || 'Unidade',
    tierName: isPromo ? 'Promoção' : 'Varejo',
    isPromo,
  };
};

export const getCategoryEmoji = (category?: string) => {
  const cat = (category || '').toLowerCase();
  if (cat.includes('cerveja') || cat.includes('chopp')) return '🍺';
  if (cat.includes('vinho') || cat.includes('espumante')) return '🍷';
  if (cat.includes('destilad') || cat.includes('cachaça') || cat.includes('whisky') || cat.includes('vodka') || cat.includes('rum')) return '🥃';
  if (cat.includes('gin') || cat.includes('kit') || cat.includes('combo')) return '🍸';
  if (cat.includes('energ') || cat.includes('refrig') || cat.includes('suco') || cat.includes('água')) return '⚡';
  return '🍻';
};

// Resolve a URL de imagem mais confiável para o produto.
// 1. Data URLs (base64), blobs e uploads locais (/uploads/) são retornados diretamente.
// 2. Se já for a rota pública otimizada (/api/public/product-image/), preserva.
// 3. Se o produto possui ID cadastrado no banco, a rota pública (/api/public/product-image/:id)
//    é a fonte prioritária: entrega WebP otimizado pelo servidor, sem bloqueio de CORS e sem corromper o canvas.
// 4. URL original direta serve de fallback.
export const resolveProductImageUrl = (product?: Product | { id?: string; imageUrl?: string | null }): string => {
  if (!product) return '';
  const direct = product.imageUrl?.trim();
  if (direct && (direct.startsWith('data:') || direct.startsWith('blob:') || direct.startsWith('/uploads/'))) {
    return direct;
  }
  if (direct && direct.startsWith('/api/public/product-image/')) {
    return direct;
  }
  if (product.id) {
    return `/api/public/product-image/${encodeURIComponent(product.id)}`;
  }
  return direct || '';
};

interface CardProductPhotoProps {
  product: Product;
  size?: 'hero' | 'column' | 'medium' | 'compact';
  isLight?: boolean;
}

function CardProductPhoto({ product, size = 'column', isLight = true }: CardProductPhotoProps) {
  const primaryUrl = useMemo(() => resolveProductImageUrl(product), [product.id, product.imageUrl]);
  const fallbackUrl = useMemo(() => {
    const raw = product.imageUrl?.trim();
    return (raw && raw !== primaryUrl) ? raw : null;
  }, [product.imageUrl, primaryUrl]);

  const [currentSrc, setCurrentSrc] = useState<string>(primaryUrl);
  const [triedFallback, setTriedFallback] = useState<boolean>(false);
  const [imgFailed, setImgFailed] = useState<boolean>(!primaryUrl);
  const emoji = getCategoryEmoji(product.category);

  // Sincroniza quando o produto mudar
  useEffect(() => {
    const url = resolveProductImageUrl(product);
    setCurrentSrc(url);
    setTriedFallback(false);
    setImgFailed(!url);
  }, [product.id, product.imageUrl]);

  const handleImageError = () => {
    // Se a rota otimizada falhar e tiver uma fallbackUrl externa direta, tenta ela
    if (fallbackUrl && !triedFallback && currentSrc !== fallbackUrl) {
      setTriedFallback(true);
      setCurrentSrc(fallbackUrl);
    } else {
      setImgFailed(true);
    }
  };

  const containerCls = {
    hero: 'w-48 h-56 sm:w-56 sm:h-64 mb-3',
    column: 'w-full h-36 sm:h-44 mb-2',
    medium: 'w-20 h-24 sm:w-24 sm:h-28 shrink-0',
    compact: 'w-16 h-20 sm:w-20 sm:h-24 shrink-0',
  }[size];

  const bgCls = isLight
    ? 'bg-white border-2 border-amber-200/80 shadow-xs'
    : 'bg-white/[0.04] border border-white/10';

  if (!currentSrc || imgFailed) {
    return (
      <div className={`${containerCls} rounded-2xl ${bgCls} flex flex-col items-center justify-center p-2 text-center select-none`}>
        <span className={size === 'hero' ? 'text-6xl' : (size === 'column' ? 'text-4xl' : 'text-3xl')}>
          {emoji}
        </span>
        {size !== 'compact' && size !== 'medium' && (
          <span className="text-[9px] font-black uppercase text-amber-800 tracking-wider mt-1 opacity-80 truncate max-w-full px-1">
            {product.category || 'Bebida'}
          </span>
        )}
      </div>
    );
  }

  // Se for mesma origem ou data:, usa crossOrigin para permitir captura limpa em canvas
  const isSameOriginOrData = currentSrc.startsWith('/') || currentSrc.startsWith('data:') || currentSrc.startsWith('blob:');

  return (
    <div className={`${containerCls} rounded-2xl ${bgCls} flex items-center justify-center p-1 overflow-hidden relative`}>
      <img
        src={currentSrc}
        alt={product.name}
        crossOrigin={isSameOriginOrData ? 'anonymous' : undefined}
        onError={handleImageError}
        className="max-h-full max-w-full object-contain drop-shadow-md"
        loading="eager"
      />
    </div>
  );
}

export function SharePriceCardModal({
  isOpen,
  onClose,
  initialProducts,
  companySettings: initialSettings,
  allProducts: propAllProducts,
}: SharePriceCardModalProps) {
  const [items, setItems] = useState<CardItemConfig[]>([]);
  const [globalTier, setGlobalTier] = useState<PriceTier>('retail');
  const [theme, setTheme] = useState<CardTheme>('clean');
  const [cardTitle, setCardTitle] = useState('Tabela de Preços');
  const [showPhone, setShowPhone] = useState(true);
  const [showAddress, setShowAddress] = useState(false);
  const [showDate, setShowDate] = useState(true);
  const [isCapturing, setIsCapturing] = useState(false);
  const [copiedSuccess, setCopiedSuccess] = useState(false);
  const [searchToAdd, setSearchToAdd] = useState('');
  const [showSearchDropdown, setShowSearchDropdown] = useState(false);
  const [customPriceEditingId, setCustomPriceEditingId] = useState<string | null>(null);

  const cardRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const company = useMemo(() => initialSettings || getCompanySettings(), [initialSettings]);
  const allAvailableProducts = useMemo(() => propAllProducts || getProducts(), [propAllProducts]);
  const [logoUrl, setLogoUrl] = useState<string | null>(company?.logoUrl || null);

  useEffect(() => {
    if (company?.logoUrl) {
      setLogoUrl(company.logoUrl);
      return;
    }
    fetch(companyLogoUrl())
      .then(r => r.json())
      .then(data => {
        if (data?.logoUrl) setLogoUrl(data.logoUrl);
      })
      .catch(() => {});
  }, [company?.logoUrl]);

  // Carrega produtos iniciais quando o modal abre
  useEffect(() => {
    if (isOpen) {
      const initialConfigs: CardItemConfig[] = initialProducts.map(p => ({
        product: p,
        tier: globalTier,
      }));
      setItems(initialConfigs);
      setCopiedSuccess(false);
      // Garante carregamento das fotos de produtos em background se ainda não carregadas
      void ensureProductImagesLoaded();
    }
  }, [isOpen, initialProducts]);

  // Se o store atualizar produtos (ex: fotos carregadas pelo /api/product-media), sincroniza nos itens do card
  useDataSync(['productsUpdated'], () => {
    const freshProducts = getProducts();
    if (!freshProducts || freshProducts.length === 0) return;
    const freshMap = new Map(freshProducts.map(p => [p.id, p]));
    setItems(prevItems =>
      prevItems.map(item => {
        const fresh = freshMap.get(item.product.id);
        if (fresh && fresh.imageUrl && fresh.imageUrl !== item.product.imageUrl) {
          return {
            ...item,
            product: { ...item.product, imageUrl: fresh.imageUrl },
          };
        }
        return item;
      })
    );
  });

  // Atualiza tier de todos os itens quando o global muda
  const handleGlobalTierChange = (newTier: PriceTier) => {
    setGlobalTier(newTier);
    setItems(prev => prev.map(item => ({ ...item, tier: newTier, customPrice: undefined })));
  };

  // Alterna o tier de um item específico
  const handleItemTierChange = (productId: string, newTier: PriceTier) => {
    setItems(prev => prev.map(item => {
      if (item.product.id === productId) {
        return { ...item, tier: newTier, customPrice: undefined };
      }
      return item;
    }));
  };

  // Remove um item do card
  const handleRemoveItem = (productId: string) => {
    setItems(prev => prev.filter(item => item.product.id !== productId));
  };

  // Adiciona um produto selecionado da busca
  const handleAddProduct = (prod: Product) => {
    if (items.some(it => it.product.id === prod.id)) {
      toast.info('Este produto já está no card.');
      return;
    }
    setItems(prev => [...prev, { product: prod, tier: globalTier }]);
    setSearchToAdd('');
    setShowSearchDropdown(false);
  };

  // Lista de produtos filtrados para busca rápida de adição
  const filteredSearchProducts = useMemo(() => {
    if (!searchToAdd.trim()) return [];
    const term = searchToAdd.toLowerCase();
    return allAvailableProducts
      .filter(p => p.isActive !== false)
      .filter(p => !items.some(it => it.product.id === p.id))
      .filter(p => 
        p.name.toLowerCase().includes(term) ||
        (p.code && String(p.code).includes(term)) ||
        (p.category && p.category.toLowerCase().includes(term))
      )
      .slice(0, 8);
  }, [searchToAdd, allAvailableProducts, items]);

  // Gera o texto formatado para WhatsApp
  const generateWhatsAppText = useCallback(() => {
    const storeName = company?.name || 'Geladão Sul';
    const phone = company?.phone || '';
    const dateStr = formatShortDate(new Date().toISOString().slice(0, 10));

    let text = `🍻 *${storeName.toUpperCase()}* - ${cardTitle}\n`;
    if (dateStr) text += `📅 _${dateStr}_\n`;
    text += `━━━━━━━━━━━━━━━━━━━━━\n\n`;

    items.forEach(item => {
      const display = getItemDisplayPrice(item);
      text += `🍺 *${item.product.name}*\n`;
      text += `💰 *${formatCurrency(display.price)}* (${display.label})\n\n`;
    });

    text += `━━━━━━━━━━━━━━━━━━━━━\n`;
    if (phone) text += `📲 Peça pelo WhatsApp: ${formatPhone(phone)}\n`;
    text += `❄️ _Bebidas estupidamente geladas!_`;

    return text;
  }, [items, cardTitle, company]);

  // Captura do card em imagem (PNG Blob)
  const renderCardToBlob = async (): Promise<Blob | null> => {
    if (!cardRef.current) return null;
    const el = cardRef.current;

    // Aguarda carregar todas as imagens internas
    const imgElements = Array.from(el.querySelectorAll('img'));
    await Promise.all(
      imgElements.map(img => {
        if (img.complete) return Promise.resolve();
        return new Promise(res => {
          img.onload = () => res(null);
          img.onerror = () => res(null);
        });
      })
    );

    let blob: Blob | null = null;
    try {
      const dataUrl = await toPng(el, {
        pixelRatio: 2.5,
        cacheBust: true,
        backgroundColor: theme === 'clean' ? '#ffffff' : (theme === 'ice' ? '#040d1a' : '#090a0f'),
      });
      blob = await (await fetch(dataUrl)).blob();
    } catch (err) {
      console.warn('[SharePriceCard] html-to-image falhou, tentando html2canvas:', err);
    }

    if (!blob) {
      try {
        const canvas = await html2canvas(el, {
          scale: 2.5,
          useCORS: true,
          backgroundColor: theme === 'clean' ? '#ffffff' : (theme === 'ice' ? '#040d1a' : '#090a0f'),
          logging: false,
        });
        blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      } catch (err) {
        console.error('[SharePriceCard] html2canvas falhou:', err);
      }
    }

    return blob;
  };

  // Copia a imagem para a área de transferência (Ctrl+V no WhatsApp Web)
  const handleCopyImage = async () => {
    if (isCapturing || items.length === 0) return;
    setIsCapturing(true);
    setCopiedSuccess(false);

    try {
      // Inicia a promessa do blob para o ClipboardItem não perder o contexto do clique
      const blobPromise = renderCardToBlob();

      if (navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
        const png = Promise.resolve(blobPromise).then(b => {
          if (!b) throw new Error('Falha ao renderizar imagem.');
          return b.type === 'image/png' ? b : new Blob([b], { type: 'image/png' });
        });
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
        setCopiedSuccess(true);
        toast.success('Imagem copiada com sucesso!', {
          description: 'Basta abrir a conversa do cliente no WhatsApp e colar com Ctrl+V.',
          duration: 4500,
        });
      } else {
        // Fallback: faz o download
        const blob = await blobPromise;
        if (!blob) throw new Error('Não foi possível gerar a imagem.');
        triggerDownload(blob);
        toast.info('Seu navegador não suporta cópia direta de imagem. A imagem foi baixada para você enviar.');
      }
    } catch (err: any) {
      console.error('Erro ao copiar imagem:', err);
      toast.error('Erro ao copiar imagem. Tentando baixar o arquivo...');
      try {
        const fallbackBlob = await renderCardToBlob();
        if (fallbackBlob) triggerDownload(fallbackBlob);
      } catch {}
    } finally {
      setIsCapturing(false);
    }
  };

  // Download direto do arquivo PNG
  const triggerDownload = (blob: Blob) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tabela-precos-${Date.now().toString().slice(-6)}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  };

  const handleDownload = async () => {
    if (isCapturing || items.length === 0) return;
    setIsCapturing(true);
    try {
      const blob = await renderCardToBlob();
      if (!blob) throw new Error('Erro ao gerar imagem.');
      triggerDownload(blob);
      toast.success('Imagem baixada com sucesso!');
    } catch (err) {
      console.error(err);
      toast.error('Não foi possível baixar a imagem.');
    } finally {
      setIsCapturing(false);
    }
  };

  // Compartilhamento nativo (Android APK / Celular / Web Share)
  const handleShare = async () => {
    if (isCapturing || items.length === 0) return;
    setIsCapturing(true);
    const fileName = `precos-${Date.now().toString().slice(-6)}.png`;
    const shareTitle = `${company?.name || 'Geladão Sul'} - ${cardTitle}`;

    try {
      const blob = await renderCardToBlob();
      if (!blob) throw new Error('Erro ao gerar imagem.');

      // 1. App Nativo Android (Capacitor)
      if (isNativeApp()) {
        if (canShareNatively()) {
          await shareFileNatively(blob, fileName, shareTitle);
          return;
        }
      }

      // 2. Navegador mobile com suporte a Web Share com arquivos
      const isTouch = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;
      if (isTouch && navigator.share) {
        const file = new File([blob], fileName, { type: 'image/png' });
        if (navigator.canShare?.({ files: [file] })) {
          try {
            await navigator.share({
              files: [file],
              title: shareTitle,
              text: generateWhatsAppText(),
            });
            return;
          } catch (err: any) {
            if (err?.name !== 'AbortError') {
              console.warn('Erro ao compartilhar via navigator.share:', err);
            } else {
              return; // Usuário apenas cancelou o menu
            }
          }
        }
      }

      // 3. Desktop / Computador: copia imagem e oferece abrir WhatsApp Web
      await handleCopyImage();
      const text = encodeURIComponent(generateWhatsAppText());
      window.open(`https://web.whatsapp.com/send?text=${text}`, '_blank');
    } catch (err: any) {
      console.error('Erro ao compartilhar:', err);
      toast.error('Não foi possível compartilhar a imagem.');
    } finally {
      setIsCapturing(false);
    }
  };

  // Copia o texto da mensagem formatada para WhatsApp
  const handleCopyText = async () => {
    try {
      const text = generateWhatsAppText();
      await navigator.clipboard.writeText(text);
      toast.success('Texto copiado!', {
        description: 'Você pode colar na conversa junto com a imagem.',
      });
    } catch {
      toast.error('Erro ao copiar texto.');
    }
  };

  if (!isOpen) return null;

  // Temas visuais
  const themeStyles = {
    clean: {
      cardBg: 'bg-white text-stone-900 border-2 border-amber-300 shadow-2xl',
      headerGlow: 'from-amber-200/50 via-amber-50/20 to-transparent',
      headerBorder: 'border-amber-200',
      titleBadge: 'bg-gradient-to-r from-amber-400 to-amber-500 text-stone-950 font-black border border-amber-300 shadow-sm',
      itemCard: 'bg-white border-2 border-amber-200/80 rounded-2xl shadow-md shadow-amber-950/5',
      priceColor: 'text-stone-950',
      pricePlaque: 'bg-gradient-to-r from-amber-400 via-amber-500 to-amber-400 text-stone-950 font-black shadow-sm',
      tagColor: 'bg-amber-100/80 text-amber-900 border border-amber-200/60',
      footerBorder: 'border-amber-200',
      footerBanner: 'bg-zinc-950 text-white border border-amber-400/40 shadow-lg',
      accentText: 'text-amber-600',
      isLight: true,
    },
    gold: {
      cardBg: 'bg-gradient-to-br from-[#0c0d14] via-[#141622] to-[#0a0b12] text-white border-2 border-amber-500/40 shadow-2xl',
      headerGlow: 'from-amber-500/20 via-transparent to-transparent',
      headerBorder: 'border-white/10',
      titleBadge: 'bg-amber-500/20 text-amber-400 border border-amber-500/40 font-black shadow-sm',
      itemCard: 'bg-white/[0.05] hover:bg-white/[0.08] border border-white/10 shadow-lg backdrop-blur-sm rounded-2xl',
      priceColor: 'text-amber-400',
      pricePlaque: 'bg-gradient-to-r from-amber-500 via-amber-400 to-amber-500 text-zinc-950 font-black shadow-md',
      tagColor: 'bg-white/10 text-zinc-300 border border-white/10',
      footerBorder: 'border-white/10',
      footerBanner: 'bg-zinc-950 text-white border border-amber-400/40 shadow-lg',
      accentText: 'text-amber-400',
      isLight: false,
    },
    ice: {
      cardBg: 'bg-gradient-to-br from-[#040d1a] via-[#091a33] to-[#030914] text-white border-2 border-cyan-500/40 shadow-2xl',
      headerGlow: 'from-cyan-500/20 via-transparent to-transparent',
      headerBorder: 'border-white/10',
      titleBadge: 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 font-black shadow-sm',
      itemCard: 'bg-white/[0.05] hover:bg-white/[0.08] border border-white/10 shadow-lg backdrop-blur-sm rounded-2xl',
      priceColor: 'text-cyan-300',
      pricePlaque: 'bg-gradient-to-r from-cyan-400 to-blue-500 text-zinc-950 font-black shadow-md',
      tagColor: 'bg-white/10 text-zinc-300 border border-white/10',
      footerBorder: 'border-white/10',
      footerBanner: 'bg-zinc-950 text-white border border-cyan-400/40 shadow-lg',
      accentText: 'text-cyan-400',
      isLight: false,
    },
  }[theme];

  const itemCount = items.length;
  const isSingle = itemCount === 1;
  const isFew = itemCount >= 2 && itemCount <= 4;

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/40 backdrop-blur-sm animate-in fade-in duration-200 overflow-y-auto">
      <div 
        className="bg-white border border-gray-200/90 rounded-3xl w-full max-w-5xl shadow-2xl flex flex-col my-auto max-h-[94vh] overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        {/* Header do Modal */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100 bg-gray-50/70 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-emerald-500 to-green-600 flex items-center justify-center text-white shadow-md shadow-emerald-500/20">
              <MessageCircle className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-black text-gray-900 tracking-wide">
                  Card de Preços para WhatsApp
                </h2>
                <span className="text-xs px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-extrabold">
                  {itemCount} {itemCount === 1 ? 'bebida' : 'bebidas'}
                </span>
              </div>
              <p className="text-xs text-gray-500 font-medium">
                Gere um print visual de alta qualidade com foto e preço para enviar aos clientes.
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-2 rounded-xl text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition-colors"
            title="Fechar"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Corpo: Painel Dividido (Controles na esquerda / Prévia na direita) */}
        <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 min-h-0 overflow-y-auto">
          {/* Coluna 1: Controles & Edição de Itens (5 colunas no desktop) */}
          <div className="lg:col-span-5 p-4 sm:p-5 border-b lg:border-b-0 lg:border-r border-gray-200 flex flex-col gap-4 overflow-y-auto bg-gray-50/50">
            {/* Tabela de Preços Global */}
            <div>
              <label className="text-[11px] font-black uppercase tracking-wider text-gray-600 mb-1.5 flex items-center justify-between">
                <span>Tabela de Preço</span>
                <span className="text-[10px] text-gray-400 font-normal lowercase">aplica a todos os itens</span>
              </label>
              <div className="grid grid-cols-3 gap-1.5 p-1 bg-gray-200/70 rounded-xl">
                <button
                  type="button"
                  onClick={() => handleGlobalTierChange('retail')}
                  className={`py-2 px-2 text-xs rounded-lg transition-all ${
                    globalTier === 'retail'
                      ? 'bg-amber-500 text-stone-950 shadow-sm font-black'
                      : 'text-gray-600 hover:text-gray-900 font-extrabold'
                  }`}
                >
                  Varejo
                </button>
                <button
                  type="button"
                  onClick={() => handleGlobalTierChange('wholesale')}
                  className={`py-2 px-2 text-xs rounded-lg transition-all ${
                    globalTier === 'wholesale'
                      ? 'bg-amber-500 text-stone-950 shadow-sm font-black'
                      : 'text-gray-600 hover:text-gray-900 font-extrabold'
                  }`}
                >
                  Atacado
                </button>
                <button
                  type="button"
                  onClick={() => handleGlobalTierChange('box')}
                  className={`py-2 px-2 text-xs rounded-lg transition-all ${
                    globalTier === 'box'
                      ? 'bg-amber-500 text-stone-950 shadow-sm font-black'
                      : 'text-gray-600 hover:text-gray-900 font-extrabold'
                  }`}
                >
                  Fardo / CX
                </button>
              </div>
            </div>

            {/* Tema Visual do Print */}
            <div>
              <label className="text-[11px] font-black uppercase tracking-wider text-gray-600 mb-1.5 flex items-center justify-between">
                <span>Tema Visual do Card</span>
              </label>
              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => setTheme('clean')}
                  className={`py-2 px-2 text-xs font-bold rounded-xl border flex items-center justify-center gap-1.5 transition-all ${
                    theme === 'clean'
                      ? 'border-amber-500 bg-amber-50 text-amber-950 font-black shadow-xs ring-2 ring-amber-400/40'
                      : 'border-gray-200 bg-white text-gray-600 hover:border-gray-300 shadow-xs'
                  }`}
                >
                  <span className="w-2.5 h-2.5 rounded-full bg-amber-500 shrink-0" />
                  Claro (Padrão)
                </button>
                <button
                  type="button"
                  onClick={() => setTheme('gold')}
                  className={`py-2 px-2 text-xs font-bold rounded-xl border flex items-center justify-center gap-1.5 transition-all ${
                    theme === 'gold'
                      ? 'border-amber-500 bg-amber-50 text-amber-950 font-black shadow-xs ring-2 ring-amber-400/40'
                      : 'border-gray-200 bg-white text-gray-600 hover:border-gray-300 shadow-xs'
                  }`}
                >
                  <span className="w-2.5 h-2.5 rounded-full bg-amber-500 shrink-0" />
                  Dourado
                </button>
                <button
                  type="button"
                  onClick={() => setTheme('ice')}
                  className={`py-2 px-2 text-xs font-bold rounded-xl border flex items-center justify-center gap-1.5 transition-all ${
                    theme === 'ice'
                      ? 'border-cyan-500 bg-cyan-50 text-cyan-950 font-black shadow-xs ring-2 ring-cyan-400/40'
                      : 'border-gray-200 bg-white text-gray-600 hover:border-gray-300 shadow-xs'
                  }`}
                >
                  <span className="w-2.5 h-2.5 rounded-full bg-cyan-500 shrink-0" />
                  Gelo Azul
                </button>
              </div>
            </div>

            {/* Título do Card */}
            <div>
              <label className="text-[11px] font-black uppercase tracking-wider text-gray-600 mb-1.5 block">
                Título do Card
              </label>
              <div className="flex gap-1.5 mb-2 overflow-x-auto pb-1">
                {['Tabela de Preços', 'Cotação do Dia', 'Ofertas Especiais', 'Super Promoção'].map(t => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setCardTitle(t)}
                    className={`text-[11px] px-2.5 py-1 rounded-lg border whitespace-nowrap transition-all ${
                      cardTitle === t
                        ? 'bg-amber-100 text-amber-900 border-amber-300 font-extrabold shadow-xs'
                        : 'bg-white text-gray-600 border-gray-200 hover:text-gray-900 hover:bg-gray-50 shadow-xs'
                    }`}
                  >
                    {t}
                  </button>
                ))}
              </div>
              <input
                type="text"
                value={cardTitle}
                onChange={e => setCardTitle(e.target.value)}
                placeholder="Ex: Cotação Heineken & Brahma"
                className="w-full bg-white border border-gray-300 rounded-xl px-3 py-2 text-sm text-gray-900 placeholder-gray-400 focus:outline-none focus:border-amber-500 focus:ring-1 focus:ring-amber-500 shadow-xs"
              />
            </div>

            {/* Opções de Rodapé */}
            <div className="flex items-center gap-4 py-1 text-xs text-gray-700 font-medium">
              <label className="flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={showPhone}
                  onChange={e => setShowPhone(e.target.checked)}
                  className="rounded border-gray-300 text-amber-500 focus:ring-amber-500"
                />
                <span>Mostrar Telefone</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={showDate}
                  onChange={e => setShowDate(e.target.checked)}
                  className="rounded border-gray-300 text-amber-500 focus:ring-amber-500"
                />
                <span>Data de hoje</span>
              </label>
            </div>

            {/* Busca Rápida para Adicionar mais Bebidas */}
            <div className="relative">
              <label className="text-[11px] font-black uppercase tracking-wider text-gray-600 mb-1.5 flex items-center justify-between">
                <span>Adicionar mais bebidas</span>
                <span className="text-[10px] text-gray-400 font-normal">busca por nome ou código</span>
              </label>
              <div className="relative">
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchToAdd}
                  onChange={e => {
                    setSearchToAdd(e.target.value);
                    setShowSearchDropdown(true);
                  }}
                  onFocus={() => setShowSearchDropdown(true)}
                  placeholder="Digitar nome da bebida..."
                  className="w-full bg-white border border-gray-300 rounded-xl px-3 py-2 text-sm text-gray-900 placeholder-gray-400 focus:outline-none focus:border-amber-500 focus:ring-1 focus:ring-amber-500 shadow-xs pr-8"
                />
                {searchToAdd && (
                  <button 
                    onClick={() => { setSearchToAdd(''); setShowSearchDropdown(false); }}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-700"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>

              {/* Dropdown de Resultados da Busca */}
              {showSearchDropdown && filteredSearchProducts.length > 0 && (
                <div className="absolute left-0 right-0 top-full mt-1.5 z-20 bg-white border border-gray-200 rounded-xl shadow-2xl max-h-56 overflow-y-auto divide-y divide-gray-100">
                  {filteredSearchProducts.map(p => {
                    const searchThumb = resolveProductImageUrl(p);
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => handleAddProduct(p)}
                        className="w-full px-3 py-2 text-left hover:bg-amber-50/60 flex items-center justify-between gap-2.5 transition-colors text-xs"
                      >
                        <div className="flex items-center gap-2.5 min-w-0 flex-1">
                          <div className="w-7 h-7 rounded-lg bg-gray-100 border border-gray-200 shrink-0 overflow-hidden flex items-center justify-center text-amber-600 font-bold text-[10px]">
                            {searchThumb ? (
                              <img
                                src={searchThumb}
                                alt=""
                                className="w-full h-full object-cover"
                                onError={e => { e.currentTarget.style.display = 'none'; }}
                              />
                            ) : (
                              getCategoryEmoji(p.category)
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="font-bold text-gray-900 truncate">{p.name}</p>
                            <p className="text-[11px] text-gray-500">{p.category} {p.unit ? `• ${p.unit}` : ''}</p>
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <span className="font-extrabold text-amber-600">{formatCurrency(p.sellPrice)}</span>
                          <div className="text-[10px] text-emerald-600 font-bold flex items-center gap-0.5 justify-end">
                            <Plus className="w-3 h-3" /> Adicionar
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Lista dos Itens Selecionados no Card */}
            <div className="flex-1 min-h-[160px] flex flex-col">
              <label className="text-[11px] font-black uppercase tracking-wider text-gray-600 mb-1.5 flex items-center justify-between">
                <span>Itens no Card ({items.length})</span>
                <span className="text-[10px] text-gray-400 font-normal">personalize por item</span>
              </label>

              <div className="space-y-2 overflow-y-auto max-h-64 pr-1">
                {items.map((item, idx) => {
                  const display = getItemDisplayPrice(item);
                  const isEditingCustom = customPriceEditingId === item.product.id;
                  const itemThumb = resolveProductImageUrl(item.product);

                  return (
                    <div 
                      key={item.product.id}
                      className="p-2.5 rounded-xl bg-white border border-gray-200 shadow-xs flex flex-col gap-2 hover:border-amber-300 transition-colors"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0 flex-1">
                          <div className="w-8 h-8 rounded-lg bg-amber-50 border border-amber-200/80 flex items-center justify-center text-xs font-black text-amber-700 shrink-0 overflow-hidden">
                            {itemThumb ? (
                              <img
                                src={itemThumb}
                                alt=""
                                className="w-full h-full object-cover"
                                onError={e => { e.currentTarget.style.display = 'none'; }}
                              />
                            ) : (
                              idx + 1
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-bold text-gray-900 truncate">{item.product.name}</p>
                            <p className="text-[10px] text-gray-500 truncate">
                              {item.product.category} {item.product.unit ? `• ${item.product.unit}` : ''}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <div className="text-right">
                            <p className="text-xs font-black text-amber-600">{formatCurrency(display.price)}</p>
                            <p className="text-[9px] text-gray-500 font-medium">{display.label}</p>
                          </div>
                          <button
                            onClick={() => handleRemoveItem(item.product.id)}
                            className="p-1 rounded-lg text-gray-400 hover:text-red-500 hover:bg-red-50 transition-colors"
                            title="Remover do card"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* Seletor rápido de tabela para este item */}
                      <div className="flex items-center gap-1.5 pt-1 border-t border-gray-100 text-[10px]">
                        <span className="text-gray-400 font-medium">Preço:</span>
                        <button
                          type="button"
                          onClick={() => handleItemTierChange(item.product.id, 'retail')}
                          className={`px-2 py-0.5 rounded transition-colors ${
                            item.tier === 'retail' && !item.customPrice
                              ? 'bg-amber-100 text-amber-900 font-bold border border-amber-300'
                              : 'text-gray-600 hover:bg-gray-100'
                          }`}
                        >
                          Varejo
                        </button>
                        <button
                          type="button"
                          onClick={() => handleItemTierChange(item.product.id, 'wholesale')}
                          className={`px-2 py-0.5 rounded transition-colors ${
                            item.tier === 'wholesale' && !item.customPrice
                              ? 'bg-amber-100 text-amber-900 font-bold border border-amber-300'
                              : 'text-gray-600 hover:bg-gray-100'
                          }`}
                        >
                          Atacado
                        </button>
                        <button
                          type="button"
                          onClick={() => handleItemTierChange(item.product.id, 'box')}
                          className={`px-2 py-0.5 rounded transition-colors ${
                            item.tier === 'box' && !item.customPrice
                              ? 'bg-amber-100 text-amber-900 font-bold border border-amber-300'
                              : 'text-gray-600 hover:bg-gray-100'
                          }`}
                        >
                          Fardo
                        </button>

                        {/* Botão de preço customizado */}
                        {!isEditingCustom ? (
                          <button
                            type="button"
                            onClick={() => setCustomPriceEditingId(item.product.id)}
                            className="ml-auto text-[10px] text-gray-500 hover:text-gray-900 underline decoration-dotted"
                          >
                            {item.customPrice ? `Manual: ${formatCurrency(item.customPrice)}` : 'Editar R$'}
                          </button>
                        ) : (
                          <div className="ml-auto flex items-center gap-1">
                            <input
                              type="number"
                              step="0.01"
                              placeholder="R$"
                              defaultValue={display.price}
                              className="w-16 bg-white border border-gray-300 rounded px-1.5 py-0.5 text-[11px] text-gray-900 focus:outline-none focus:border-amber-500"
                              onKeyDown={e => {
                                if (e.key === 'Enter') {
                                  const val = parseFloat((e.target as HTMLInputElement).value);
                                  if (!isNaN(val) && val > 0) {
                                    setItems(prev => prev.map(it => it.product.id === item.product.id ? { ...it, customPrice: val } : it));
                                  }
                                  setCustomPriceEditingId(null);
                                }
                              }}
                              onBlur={e => {
                                const val = parseFloat(e.target.value);
                                if (!isNaN(val) && val > 0) {
                                  setItems(prev => prev.map(it => it.product.id === item.product.id ? { ...it, customPrice: val } : it));
                                }
                                setCustomPriceEditingId(null);
                              }}
                              autoFocus
                            />
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}

                {items.length === 0 && (
                  <div className="p-6 text-center border-2 border-dashed border-gray-200 rounded-xl text-gray-400 text-xs font-medium">
                    Nenhum produto adicionado ao card.
                    <br />
                    Use a busca acima para adicionar bebidas.
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Coluna 2: Prévia Visual ao Vivo do Card (7 colunas no desktop) */}
          <div className="lg:col-span-7 p-4 sm:p-6 bg-slate-100/70 flex flex-col items-center justify-center overflow-y-auto min-h-[380px]">
            <div className="w-full flex items-center justify-between mb-3 text-xs text-gray-500">
              <span className="flex items-center gap-1.5 font-bold uppercase tracking-wider text-[11px] text-gray-700">
                <Eye className="w-4 h-4 text-amber-500" /> Prévia do Print WhatsApp
              </span>
              <span className="text-[11px] text-gray-400 font-medium">
                Resolução automática 2.5x HD
              </span>
            </div>

            {/* Container onde fica o Card renderizado em HTML/CSS pronto para foto */}
            <div className="w-full max-w-[580px] shadow-2xl rounded-3xl overflow-hidden border border-gray-200/90">
              <div 
                ref={cardRef}
                className={`w-full p-4 sm:p-5 relative transition-colors ${themeStyles.cardBg}`}
                style={{ minHeight: '380px' }}
              >
                {/* Glow decorativo de fundo */}
                <div className={`absolute top-0 left-0 right-0 h-32 bg-gradient-to-b ${themeStyles.headerGlow} pointer-events-none`} />

                {/* Header do Card (APENAS A LOGO DA EMPRESA NO TOPO COM CANTOS REDONDOS E MOLDURA) */}
                <div className={`relative z-10 flex flex-col items-center justify-center pb-3 mb-3 border-b-2 ${themeStyles.headerBorder}`}>
                  {logoUrl ? (
                    <div className="rounded-2xl sm:rounded-3xl overflow-hidden shadow-md border-2 border-amber-400/80 bg-white p-1 inline-flex items-center justify-center">
                      <img 
                        src={logoUrl}
                        alt={company?.name || 'Geladão Sul'}
                        crossOrigin="anonymous"
                        className="max-h-20 sm:max-h-24 max-w-[260px] object-contain rounded-xl sm:rounded-2xl block" 
                      />
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 py-1.5 px-4 rounded-2xl bg-amber-500/10 border border-amber-400/40">
                      <div className="w-10 h-10 rounded-xl bg-amber-500 flex items-center justify-center text-zinc-950 font-black shadow-sm text-xl">
                        🍺
                      </div>
                      <span className={`text-xl sm:text-2xl font-black uppercase tracking-tight ${themeStyles.isLight ? 'text-stone-950' : 'text-white'}`}>
                        {company?.name || 'GELADÃO SUL'}
                      </span>
                    </div>
                  )}

                  <div className="mt-2 flex items-center gap-2 text-[10px] font-bold uppercase tracking-wider">
                    <span className={`px-3 py-0.5 rounded-full ${themeStyles.titleBadge}`}>
                      {cardTitle}
                    </span>
                    {showDate && (
                      <span className={themeStyles.isLight ? 'text-stone-400 font-bold' : 'text-zinc-400 font-bold'}>
                        {new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date())}
                      </span>
                    )}
                  </div>
                </div>

                {/* Conteúdo Dinâmico dos Produtos */}
                <div className="relative z-10 space-y-3">
                  {/* CASO 1: Um único produto (Destaque Hero Gigante) */}
                  {itemCount === 1 && items[0] && (() => {
                    const item = items[0];
                    const display = getItemDisplayPrice(item);
                    return (
                      <div className={`p-5 rounded-2xl flex flex-col items-center text-center ${themeStyles.itemCard}`}>
                        <CardProductPhoto product={item.product} size="hero" isLight={themeStyles.isLight} />

                        <span className={`text-[10px] font-black uppercase tracking-wider px-3 py-1 rounded-full mb-1.5 ${themeStyles.tagColor}`}>
                          {item.product.category || 'Bebida'} {item.product.unit ? `• ${item.product.unit}` : ''}
                        </span>

                        <h3 className={`text-lg sm:text-2xl font-black leading-tight max-w-md mb-1 break-words ${themeStyles.isLight ? 'text-stone-950' : 'text-white'}`}>
                          {item.product.name}
                        </h3>

                        <p className={`text-xs font-bold mb-3 ${themeStyles.isLight ? 'text-stone-500' : 'text-zinc-400'}`}>
                          {display.label} {item.product.description ? `• ${item.product.description}` : ''}
                        </p>

                        <div className={`px-6 py-2.5 rounded-2xl ${themeStyles.pricePlaque} flex items-baseline justify-center gap-1.5 shadow-md`}>
                          <span className="text-sm font-black opacity-80">R$</span>
                          <span className="text-3xl sm:text-4xl font-black tracking-tight">
                            {display.price.toFixed(2).replace('.', ',')}
                          </span>
                        </div>

                        {display.isPromo && (
                          <div className="mt-2.5 text-[10px] font-black uppercase tracking-wider px-3 py-1 rounded-full bg-red-600 text-white shadow-sm flex items-center gap-1">
                            <span>🔥</span> <span>Super Oferta</span>
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {/* CASO 2: 2 ou 3 produtos (Colunas Verticais Balanceadas) */}
                  {(itemCount === 2 || itemCount === 3) && (
                    <div className={`grid ${itemCount === 2 ? 'grid-cols-2 gap-3' : 'grid-cols-3 gap-2 sm:gap-2.5'}`}>
                      {items.map(item => {
                        const display = getItemDisplayPrice(item);
                        return (
                          <div 
                            key={item.product.id}
                            className={`p-2.5 sm:p-3 rounded-2xl flex flex-col justify-between items-center text-center ${themeStyles.itemCard}`}
                          >
                            <div className="w-full flex flex-col items-center">
                              <CardProductPhoto product={item.product} size="column" isLight={themeStyles.isLight} />

                              <div className="flex items-center gap-1 mb-1 flex-wrap justify-center">
                                <span className={`text-[8px] sm:text-[9px] font-black uppercase tracking-wide px-2 py-0.5 rounded-full ${themeStyles.tagColor}`}>
                                  {item.product.category || 'Bebida'}
                                </span>
                                {item.product.unit && (
                                  <span className={`text-[8px] sm:text-[9px] font-bold px-1.5 py-0.5 rounded-full ${themeStyles.isLight ? 'bg-stone-100 text-stone-700 border border-stone-200' : 'bg-white/10 text-zinc-300'}`}>
                                    {item.product.unit}
                                  </span>
                                )}
                              </div>

                              <h4 className={`text-xs sm:text-[13px] font-black leading-tight line-clamp-2 min-h-[28px] sm:min-h-[32px] mb-0.5 break-words ${themeStyles.isLight ? 'text-stone-950' : 'text-white'}`}>
                                {item.product.name}
                              </h4>

                              <p className={`text-[10px] font-bold line-clamp-1 ${themeStyles.isLight ? 'text-stone-500' : 'text-zinc-400'}`}>
                                {display.label}
                              </p>
                            </div>

                            <div className="w-full mt-2">
                              <div className={`w-full py-1.5 px-2 rounded-xl ${themeStyles.pricePlaque} flex items-center justify-center gap-1 shadow-sm`}>
                                <span className="text-[10px] font-extrabold opacity-80">R$</span>
                                <span className="text-lg sm:text-xl font-black tracking-tight leading-none">
                                  {display.price.toFixed(2).replace('.', ',')}
                                </span>
                              </div>
                              {display.isPromo && (
                                <span className="inline-block mt-1 text-[8px] sm:text-[9px] font-black text-red-600 uppercase tracking-wide">
                                  🔥 Oferta
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* CASO 3: 4 ou mais produtos (Linhas Full-Width Espaçosas com Foto Grande e Descrição Completa Sem Corte) */}
                  {itemCount >= 4 && (
                    <div className="space-y-2.5">
                      {items.map(item => {
                        const display = getItemDisplayPrice(item);
                        return (
                          <div 
                            key={item.product.id}
                            className={`p-3 sm:p-3.5 rounded-2xl flex items-center justify-between gap-3 sm:gap-4 ${themeStyles.itemCard}`}
                          >
                            {/* Foto Grande e Nítida da Bebida */}
                            <CardProductPhoto 
                              product={item.product} 
                              size={itemCount <= 6 ? 'medium' : 'compact'} 
                              isLight={themeStyles.isLight} 
                            />

                            {/* Informações Completas: Categoria, Nome Sem Corte e Descrição/Embalagem */}
                            <div className="min-w-0 flex-1 pr-1">
                              <div className="flex items-center gap-1.5 mb-1 flex-wrap">
                                <span className={`text-[9px] sm:text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-md ${themeStyles.tagColor}`}>
                                  {item.product.category || 'Bebida'}
                                </span>
                                {item.product.unit && (
                                  <span className={`text-[9px] sm:text-[10px] font-bold px-2 py-0.5 rounded-md ${themeStyles.isLight ? 'bg-stone-100 text-stone-700 border border-stone-200' : 'bg-white/10 text-zinc-300'}`}>
                                    {item.product.unit}
                                  </span>
                                )}
                              </div>

                              <h4 className={`text-sm sm:text-[15px] font-black leading-snug break-words line-clamp-2 ${themeStyles.isLight ? 'text-stone-950' : 'text-white'}`}>
                                {item.product.name}
                              </h4>

                              <div className={`text-xs font-semibold mt-1 flex items-center gap-2 flex-wrap ${themeStyles.isLight ? 'text-stone-600' : 'text-zinc-400'}`}>
                                <span className="font-bold text-amber-600">{display.label}</span>
                                {item.product.description && (
                                  <span className={`line-clamp-1 ${themeStyles.isLight ? 'text-stone-500' : 'text-zinc-500'}`}>
                                    • {item.product.description}
                                  </span>
                                )}
                              </div>
                            </div>

                            {/* Placa de Preço Dourada em Destaque */}
                            <div className={`px-3 py-2 sm:px-4 sm:py-2.5 rounded-2xl ${themeStyles.pricePlaque} shrink-0 text-right min-w-[95px] sm:min-w-[115px] flex flex-col items-end justify-center shadow-md`}>
                              <div className="flex items-baseline gap-1">
                                <span className="text-[10px] sm:text-xs font-black opacity-80">R$</span>
                                <span className="text-xl sm:text-2xl font-black tracking-tight leading-none">
                                  {display.price.toFixed(2).replace('.', ',')}
                                </span>
                              </div>
                              {display.isPromo && (
                                <span className="mt-1 text-[8px] sm:text-[9px] font-black uppercase tracking-wider text-red-700 bg-white/90 px-1.5 py-0.5 rounded-full shadow-xs">
                                  🔥 Oferta
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {itemCount === 0 && (
                    <div className="py-12 text-center text-zinc-500 text-xs">
                      Selecione produtos para visualizar o card.
                    </div>
                  )}
                </div>

                {/* Rodapé do Card (WhatsApp e Contato) */}
                <div className={`relative z-10 mt-4 px-3.5 py-2.5 rounded-xl ${themeStyles.footerBanner} flex items-center justify-between text-xs font-black shadow-md`}>
                  <div className="flex items-center gap-2">
                    <MessageCircle className="w-4 h-4 text-amber-400 shrink-0" />
                    <span>
                      {showPhone && company?.phone ? `Peça no WhatsApp: ${formatPhone(company.phone)}` : 'Peça no WhatsApp'}
                    </span>
                  </div>

                  <div className="flex items-center gap-1 text-[11px] font-extrabold tracking-wide uppercase text-amber-400/90">
                    <span>🛵 Entrega Rápida & Gelada</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Rodapé com Ações de Envio */}
        <div className="px-6 py-4 border-t border-gray-100 bg-white flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCopyText}
              disabled={isCapturing || itemCount === 0}
              className="px-3 py-2 rounded-xl bg-gray-100 text-gray-700 hover:text-gray-900 hover:bg-gray-200 transition-colors text-xs font-bold flex items-center gap-1.5 border border-gray-200 shadow-xs"
              title="Copiar texto formatado com os preços"
            >
              <FileText className="w-4 h-4 text-amber-500" />
              Copiar Texto
            </button>
            <button
              type="button"
              onClick={handleDownload}
              disabled={isCapturing || itemCount === 0}
              className="px-3 py-2 rounded-xl bg-gray-100 text-gray-700 hover:text-gray-900 hover:bg-gray-200 transition-colors text-xs font-bold flex items-center gap-1.5 border border-gray-200 shadow-xs"
              title="Baixar imagem PNG"
            >
              <Download className="w-4 h-4 text-cyan-600" />
              Baixar PNG
            </button>
          </div>

          <div className="flex items-center gap-2.5">
            {/* Botão Principal 1: Copiar Imagem (Ctrl+V no WhatsApp Web) */}
            <button
              type="button"
              onClick={handleCopyImage}
              disabled={isCapturing || itemCount === 0}
              className={`px-4 py-2.5 rounded-xl font-extrabold text-xs flex items-center gap-2 transition-all shadow-md active:scale-95 ${
                copiedSuccess
                  ? 'bg-emerald-600 text-white shadow-emerald-500/20'
                  : 'bg-amber-500 hover:bg-amber-400 text-stone-950 shadow-amber-500/20'
              }`}
            >
              {copiedSuccess ? (
                <>
                  <Check className="w-4 h-4 text-white" />
                  Imagem Copiada! (Ctrl+V)
                </>
              ) : (
                <>
                  <Copy className="w-4 h-4 text-stone-950" />
                  {isCapturing ? 'Gerando...' : 'Copiar Imagem (Ctrl+V)'}
                </>
              )}
            </button>

            {/* Botão Principal 2: Enviar / Compartilhar no WhatsApp */}
            <button
              type="button"
              onClick={handleShare}
              disabled={isCapturing || itemCount === 0}
              className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-emerald-500 to-green-600 hover:from-emerald-400 hover:to-green-500 text-white font-black text-xs flex items-center gap-2 shadow-lg shadow-emerald-600/25 transition-all active:scale-95"
            >
              <MessageCircle className="w-4 h-4 fill-white text-emerald-600" />
              <span>Enviar no WhatsApp</span>
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
