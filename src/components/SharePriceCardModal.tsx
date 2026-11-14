import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { 
  X, Copy, Download, Share2, Plus, Trash2, Check, Sparkles, 
  MessageCircle, RefreshCw, Smartphone, Store, Phone, MapPin,
  Tag, Layers, Settings2, Sliders, Eye, FileText, Calendar, Truck, Flame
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

export const getCleanProductInfo = (item: CardItemConfig, display: ReturnType<typeof getItemDisplayPrice>) => {
  const p = item.product;
  const rawName = (p.name || '').trim();

  // Verifica se é Kit / Combo ou contém múltiplos itens com '+'
  const isKitOrCombo = Boolean(
    p.isKit ||
    /\b(kit|combo)\b/i.test(rawName) ||
    rawName.includes('+')
  );

  if (isKitOrCombo) {
    // Para kits e combos, não devemos recortar volumes parciais do meio do nome (ex: "Baly 2L")
    let kitSubtitle = (p.description || '').trim();
    // Se a descrição for vazia ou apenas uma unidade genérica/volume que não descreve o combo, usa rótulo limpo
    if (!kitSubtitle || /^(\d+\s*(ml|l|litros?|g|kg)|unidade)$/i.test(kitSubtitle)) {
      if (rawName.includes('+')) {
        kitSubtitle = 'Combo Especial';
      } else if (p.isKit || /\bkit\b/i.test(rawName)) {
        kitSubtitle = 'Kit Especial';
      } else {
        kitSubtitle = display.label || p.unit || 'Combo';
      }
    }

    return {
      title: rawName,
      subtitle: kitSubtitle,
    };
  }

  // Regex para detectar volume no nome: ex: 350ml, 350 ml, 330mll, 2L, 2 litros, 965ml, 1L, 600ml, 473ml, 269ml, 355ml, etc.
  const volumeRegex = /\b(\d+(?:[.,]\d+)?\s*(?:mll?|litros?|l|kg|g))\b/i;
  // Palavras ou abreviações de formato/recipiente comuns no nome (Lata, LT, Long Neck, LN, L/N, Garrafa, GF, PET, Pack, etc.)
  const containerTypeRegex = /\b(lata|lt|long\s*neck|l\s*\/?\s*n|ln|garrafa|gf|pet|pack|retorn[aá]vel|ret|descart[aá]vel|desc)\b/i;

  const volMatch = rawName.match(volumeRegex);
  const containerMatch = rawName.match(containerTypeRegex);

  let cleanTitle = rawName;
  if (volMatch) {
    cleanTitle = cleanTitle.replace(volumeRegex, '');
  }
  if (containerMatch) {
    cleanTitle = cleanTitle.replace(containerTypeRegex, '');
  }

  // Normaliza o tipo de recipiente para um rótulo legível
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

  // Remove traços, barras ou pontuações que sobraram no começo ou fim do título
  cleanTitle = cleanTitle
    .replace(/^[-–—•·/\\,]\s*/g, '')
    .replace(/[-–—•·/\\,]\s*$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (!cleanTitle) cleanTitle = rawName;

  // Subtítulo: Volume formatado + Recipiente ou Unidade
  const parts: string[] = [];
  if (volMatch) {
    let vol = volMatch[1].trim();
    vol = vol
      .replace(/(\d+)\s*mll?/i, '$1 ml')
      .replace(/(\d+)\s*(g|kg)/i, '$1 $2')
      .replace(/(\d+)\s*l(itros?)?/i, '$1 L');
    parts.push(vol);
  } else if (p.packageWeightGrams && p.packageWeightGrams > 0) {
    parts.push(p.packageWeightGrams >= 1000 ? `${(p.packageWeightGrams / 1000).toFixed(1)} kg` : `${p.packageWeightGrams} g`);
  }

  if (containerLabel) {
    parts.push(containerLabel);
  }

  // Tier de preço (se for Fardo ou Atacado)
  const isSpecialTier = item.tier === 'box' || item.tier === 'wholesale';
  if (isSpecialTier && display.label) {
    parts.push(display.label);
  } else if (parts.length === 0) {
    // Se não tem nem volume nem recipiente, usa o label da unidade
    const defaultLabel = (display.label || p.unit || 'Unidade').trim();
    if (defaultLabel) parts.push(defaultLabel);
  } else if (!containerLabel) {
    // Se tem volume mas NÃO tem recipiente (ex: 350 ml sem a palavra Lata), adiciona a unidade para ficar "350 ml • Unidade"
    const unitLabel = (p.unit || display.label || 'Unidade').trim();
    if (unitLabel && !parts.includes(unitLabel)) {
      parts.push(unitLabel);
    }
  }

  const cleanParts = parts.map(s => (s || '').trim()).filter(Boolean);
  const subtitle = cleanParts.join(' • ');

  return {
    title: cleanTitle,
    subtitle: subtitle || 'Unidade',
  };
};

export const getProductSubtitle = (item: CardItemConfig, display: ReturnType<typeof getItemDisplayPrice>) => {
  return getCleanProductInfo(item, display).subtitle;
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

export const splitPriceParts = (price: number) => {
  const formatted = (Number(price) || 0).toFixed(2);
  const [intPart, decPart] = formatted.split('.');
  const intFormatted = Number(intPart).toLocaleString('pt-BR');
  return {
    integer: intFormatted,
    decimals: `,${decPart || '00'}`,
  };
};

function WhatsAppIcon({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <path d="M12.031 2c-5.516 0-9.969 4.453-9.969 9.969 0 1.766.461 3.484 1.336 4.992L2 22l5.18-1.359c1.461.797 3.109 1.219 4.851 1.219 5.516 0 9.969-4.453 9.969-9.969S17.547 2 12.031 2zm5.82 14.125c-.242.688-1.414 1.313-1.961 1.398-.516.078-1.172.109-1.898-.117-.445-.141-1.016-.328-1.742-.641-3.055-1.32-5.047-4.398-5.203-4.602-.148-.203-1.242-1.656-1.242-3.156 0-1.5.781-2.234 1.063-2.539.281-.305.609-.383.813-.383.203 0 .406.008.586.016.188.008.438-.07.688.523.25.602.852 2.078.922 2.227.078.148.125.328.023.531-.102.203-.148.328-.297.508-.148.172-.313.383-.445.516-.148.148-.305.313-.133.609.172.297.766 1.266 1.648 2.047 1.133 1.008 2.086 1.32 2.383 1.469.297.148.469.125.641-.078.172-.203.742-.867.938-1.164.195-.297.398-.25.664-.148.273.102 1.719.813 2.016.961.297.148.492.219.563.344.07.125.07.719-.172 1.406z" />
    </svg>
  );
}

interface CardProductPhotoProps {
  product: Product;
  size?: 'hero' | 'column' | 'medium' | 'compact';
  isLight?: boolean;
  borderless?: boolean;
}

function CardProductPhoto({ product, size = 'column', isLight = true, borderless = false }: CardProductPhotoProps) {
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
    hero: 'w-full h-full max-h-48 sm:max-h-56',
    column: 'w-full h-full max-h-36 sm:max-h-44',
    medium: 'w-full h-full max-h-28 sm:max-h-36',
    compact: 'w-16 h-20 sm:w-20 sm:h-24 shrink-0',
  }[size];

  const bgCls = borderless
    ? 'bg-transparent'
    : (isLight
      ? 'bg-white border-2 border-amber-200/80 rounded-2xl'
      : 'bg-white/[0.04] border border-white/10 rounded-2xl');

  if (!currentSrc || imgFailed) {
    return (
      <div className={`${containerCls} ${bgCls} flex flex-col items-center justify-center p-2 text-center select-none`}>
        <span className={size === 'hero' ? 'text-6xl' : (size === 'column' ? 'text-5xl' : 'text-3xl')}>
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
    <div className={`${containerCls} ${bgCls} flex items-center justify-center p-1 relative`}>
      <img
        src={currentSrc}
        alt={product.name}
        crossOrigin={isSameOriginOrData ? 'anonymous' : undefined}
        onError={handleImageError}
        className="max-h-full max-w-full object-contain select-none"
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
  const [cardTitle, setCardTitle] = useState('Vai de quê hoje?');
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
  const searchContainerRef = useRef<HTMLDivElement>(null);

  const company = useMemo(() => initialSettings || getCompanySettings(), [initialSettings]);
  const allAvailableProducts = useMemo(() => {
    const list = (propAllProducts && propAllProducts.length > 0) ? propAllProducts : getProducts();
    return list || [];
  }, [propAllProducts]);
  const [logoUrl, setLogoUrl] = useState<string | null>(company?.logoUrl || null);

  // Fecha o dropdown de busca ao clicar fora
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (searchContainerRef.current && !searchContainerRef.current.contains(e.target as Node)) {
        setShowSearchDropdown(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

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
      toast.info(`"${prod.name}" já está no card.`);
      return;
    }
    setItems(prev => [...prev, { product: prod, tier: globalTier }]);
    toast.success(`"${prod.name}" adicionada ao card!`);
    setSearchToAdd('');
    setShowSearchDropdown(false);
  };

  // Normalizador de texto para ignorar acentos e maiúsculas
  const normalizeText = (text?: string | null) =>
    (text || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim();

  // Lista de produtos filtrados para busca rápida de adição (insensível a acentos e multi-palavras)
  const filteredSearchProducts = useMemo(() => {
    const rawTerm = searchToAdd.trim();
    if (!rawTerm) return [];

    const normTerm = normalizeText(rawTerm);
    const searchWords = normTerm.split(/\s+/).filter(Boolean);

    return allAvailableProducts
      .filter(p => p.isActive !== false)
      .filter(p => {
        const normName = normalizeText(p.name);
        const normCategory = normalizeText(p.category);
        const codeStr = String(p.code || '');
        const barcodeStr = String(p.barcode || '');

        if (codeStr === normTerm || barcodeStr === normTerm || codeStr.includes(normTerm)) {
          return true;
        }

        return searchWords.every(word =>
          normName.includes(word) ||
          normCategory.includes(word) ||
          codeStr.includes(word)
        );
      })
      .slice(0, 15);
  }, [searchToAdd, allAvailableProducts]);

  // Tecla Enter no input de busca adiciona o primeiro item disponível
  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const available = filteredSearchProducts.filter(p => !items.some(it => it.product.id === p.id));
      if (available.length > 0) {
        handleAddProduct(available[0]);
      } else if (filteredSearchProducts.length > 0) {
        toast.info(`"${filteredSearchProducts[0].name}" já foi adicionada ao card.`);
      } else if (searchToAdd.trim()) {
        toast.warning(`Nenhuma bebida encontrada para "${searchToAdd}".`);
      }
    } else if (e.key === 'Escape') {
      setShowSearchDropdown(false);
    }
  };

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
      const info = getCleanProductInfo(item, display);
      text += `🍺 *${info.title}*\n`;
      text += `💰 *${formatCurrency(display.price)}* (${info.subtitle})\n\n`;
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
      cardBg: 'bg-gradient-to-b from-[#fffbeb] via-[#fffdf7] to-[#fef3c7]/60 text-stone-950 border-2 border-amber-300 shadow-2xl',
      headerGlow: 'from-amber-300/35 via-amber-100/10 to-transparent',
      headerBorder: 'border-amber-200',
      titleBadge: 'bg-amber-400 text-stone-950 font-black border border-amber-300 shadow-sm',
      itemCard: 'bg-white border-2 border-amber-300/90 shadow-[0_8px_24px_-6px_rgba(245,158,11,0.12)] rounded-3xl',
      pedestalBg: 'bg-gradient-to-b from-amber-50/90 via-white to-amber-100/40 border border-amber-200/80',
      priceColor: 'text-stone-950',
      pricePlaque: 'bg-gradient-to-r from-amber-400 via-yellow-400 to-amber-500 text-stone-950 font-black border-2 border-stone-950/10 shadow-[0_4px_0_rgba(28,25,23,0.12)]',
      tagColor: 'bg-amber-100 text-amber-900 border border-amber-300/80',
      footerBorder: 'border-amber-200',
      footerBanner: 'bg-stone-950 text-white border border-stone-800 shadow-lg',
      accentText: 'text-amber-600',
      isLight: true,
    },
    gold: {
      cardBg: 'bg-gradient-to-br from-[#0c0d14] via-[#131520] to-[#090a10] text-white border-2 border-amber-500/45 shadow-2xl',
      headerGlow: 'from-amber-500/20 via-transparent to-transparent',
      headerBorder: 'border-white/10',
      titleBadge: 'bg-amber-500/20 text-amber-400 border border-amber-500/40 font-black shadow-sm',
      itemCard: 'bg-gradient-to-b from-white/[0.07] to-white/[0.03] border border-amber-400/25 shadow-xl rounded-3xl',
      pedestalBg: 'bg-gradient-to-b from-white/[0.08] via-white/[0.03] to-amber-500/[0.06] border border-white/10',
      priceColor: 'text-amber-400',
      pricePlaque: 'bg-gradient-to-r from-amber-400 via-yellow-400 to-amber-500 text-stone-950 font-black border-2 border-amber-200/40 shadow-[0_4px_14px_rgba(245,158,11,0.28)]',
      tagColor: 'bg-amber-400/15 text-amber-300 border border-amber-400/30',
      footerBorder: 'border-white/10',
      footerBanner: 'bg-zinc-950 text-white border border-amber-400/40 shadow-lg',
      accentText: 'text-amber-400',
      isLight: false,
    },
    ice: {
      cardBg: 'bg-gradient-to-br from-[#040d1a] via-[#091a33] to-[#030914] text-white border-2 border-cyan-500/45 shadow-2xl',
      headerGlow: 'from-cyan-500/20 via-transparent to-transparent',
      headerBorder: 'border-white/10',
      titleBadge: 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 font-black shadow-sm',
      itemCard: 'bg-gradient-to-b from-white/[0.07] to-white/[0.03] border border-cyan-400/25 shadow-xl rounded-3xl',
      pedestalBg: 'bg-gradient-to-b from-white/[0.08] via-white/[0.03] to-cyan-500/[0.08] border border-white/10',
      priceColor: 'text-cyan-300',
      pricePlaque: 'bg-gradient-to-r from-cyan-400 via-sky-300 to-blue-500 text-stone-950 font-black border-2 border-cyan-200/40 shadow-[0_4px_14px_rgba(34,211,238,0.25)]',
      tagColor: 'bg-cyan-400/15 text-cyan-300 border border-cyan-400/30',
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
                {['Vai de quê hoje?', 'Tabela de Preços', 'Cotação do Dia', 'Ofertas Especiais', 'Super Promoção'].map(t => (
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
                placeholder="Ex: Vai de quê hoje?"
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
            <div ref={searchContainerRef} className="relative">
              <label className="text-[11px] font-black uppercase tracking-wider text-gray-600 mb-1.5 flex items-center justify-between">
                <span>Adicionar mais bebidas</span>
                <span className="text-[10px] text-gray-400 font-normal">busca por nome ou código</span>
              </label>

              <div className="flex gap-2">
                <div className="relative flex-1">
                  <input
                    ref={searchInputRef}
                    type="text"
                    value={searchToAdd}
                    onChange={e => {
                      setSearchToAdd(e.target.value);
                      setShowSearchDropdown(true);
                    }}
                    onFocus={() => setShowSearchDropdown(true)}
                    onKeyDown={handleSearchKeyDown}
                    placeholder="Digitar nome ou código da bebida..."
                    className="w-full bg-white border border-gray-300 rounded-xl px-3 py-2 text-sm text-gray-900 placeholder-gray-400 focus:outline-none focus:border-amber-500 focus:ring-1 focus:ring-amber-500 shadow-xs pr-8"
                  />
                  {searchToAdd && (
                    <button 
                      type="button"
                      onClick={() => { setSearchToAdd(''); setShowSearchDropdown(false); }}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-700 p-0.5"
                      title="Limpar busca"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => {
                    const available = filteredSearchProducts.filter(p => !items.some(it => it.product.id === p.id));
                    if (available.length > 0) {
                      handleAddProduct(available[0]);
                    } else if (filteredSearchProducts.length > 0) {
                      toast.info(`"${filteredSearchProducts[0].name}" já foi adicionada ao card.`);
                    } else if (searchToAdd.trim()) {
                      toast.warning(`Nenhuma bebida encontrada para "${searchToAdd}".`);
                    } else {
                      toast.info('Digite o nome ou código de uma bebida para adicionar.');
                      searchInputRef.current?.focus();
                    }
                  }}
                  className="px-3.5 py-2 bg-amber-500 hover:bg-amber-600 active:bg-amber-700 text-stone-950 font-black rounded-xl text-xs flex items-center gap-1.5 shadow-xs transition-colors shrink-0"
                  title="Adicionar bebida ao card"
                >
                  <Plus className="w-4 h-4 stroke-[2.5]" />
                  <span>Adicionar</span>
                </button>
              </div>

              {/* Dropdown de Resultados da Busca */}
              {showSearchDropdown && searchToAdd.trim().length > 0 && (
                <div className="absolute left-0 right-0 top-full mt-1.5 z-30 bg-white border border-gray-200 rounded-2xl shadow-2xl max-h-60 overflow-y-auto divide-y divide-gray-100 ring-1 ring-black/5">
                  {filteredSearchProducts.length > 0 ? (
                    filteredSearchProducts.map(p => {
                      const searchThumb = resolveProductImageUrl(p);
                      const isAlreadyInCard = items.some(it => it.product.id === p.id);
                      return (
                        <div
                          key={p.id}
                          onClick={() => {
                            if (!isAlreadyInCard) {
                              handleAddProduct(p);
                            } else {
                              toast.info(`"${p.name}" já está no card.`);
                            }
                          }}
                          className={`w-full px-3 py-2.5 text-left flex items-center justify-between gap-2.5 transition-colors text-xs ${
                            isAlreadyInCard 
                              ? 'bg-gray-50/80 opacity-60 cursor-not-allowed' 
                              : 'hover:bg-amber-50/80 cursor-pointer'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0 flex-1">
                            <div className="w-8 h-8 rounded-lg bg-gray-100 border border-gray-200 shrink-0 overflow-hidden flex items-center justify-center text-amber-600 font-bold text-[10px]">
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
                              <div className="flex items-center gap-1.5">
                                {p.code && (
                                  <span className="text-[10px] font-bold text-gray-500 bg-gray-100 px-1 rounded">
                                    #{p.code}
                                  </span>
                                )}
                                <p className="font-bold text-gray-900 truncate">{p.name}</p>
                              </div>
                              <p className="text-[11px] text-gray-500">{p.category || 'Bebida'} {p.unit ? `• ${p.unit}` : ''}</p>
                            </div>
                          </div>
                          <div className="text-right shrink-0">
                            <span className="font-extrabold text-amber-600 block">{formatCurrency(p.sellPrice)}</span>
                            {isAlreadyInCard ? (
                              <span className="text-[10px] text-gray-400 font-semibold flex items-center gap-0.5 justify-end">
                                <Check className="w-3 h-3 text-emerald-600" /> No card
                              </span>
                            ) : (
                              <span className="text-[10px] text-emerald-600 font-bold flex items-center gap-0.5 justify-end hover:underline">
                                <Plus className="w-3 h-3 stroke-[2.5]" /> Adicionar
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })
                  ) : (
                    <div className="p-4 text-center text-xs text-gray-500">
                      Nenhuma bebida encontrada para &quot;<strong>{searchToAdd}</strong>&quot;
                    </div>
                  )}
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
          <div className="lg:col-span-7 p-4 sm:p-6 bg-stone-900/[0.04] flex flex-col items-center justify-center overflow-y-auto min-h-[420px]">
            <div className="w-full max-w-[600px] flex items-center justify-between mb-3 text-xs text-gray-500">
              <span className="flex items-center gap-1.5 font-extrabold uppercase tracking-wider text-[11px] text-stone-700">
                <Eye className="w-4 h-4 text-amber-500" /> Prévia do Print WhatsApp
              </span>
              <span className="text-[10px] px-2.5 py-0.5 rounded-full bg-amber-100/80 text-amber-900 border border-amber-300/60 font-bold">
                Resolução automática 2.5x HD
              </span>
            </div>

            {/* Container onde fica o Card renderizado em HTML/CSS pronto para foto */}
            <div className="w-full max-w-[600px] shadow-[0_24px_48px_-12px_rgba(0,0,0,0.18)] rounded-3xl overflow-hidden border border-stone-200/90">
              <div 
                ref={cardRef}
                className={`w-full p-3.5 sm:p-4 relative transition-colors ${themeStyles.cardBg}`}
              >
                {/* Glow decorativo de fundo sutil */}
                <div className={`absolute top-0 left-0 right-0 h-36 bg-gradient-to-b ${themeStyles.headerGlow} pointer-events-none`} />

                {/* 1. Header do Card: Barra Premium com Logo, Eyebrow + Título em Destaque e Data SVG */}
                <div className="relative z-10 bg-gradient-to-r from-stone-950 via-stone-900 to-stone-950 text-white px-3.5 py-2.5 sm:px-4 sm:py-3 rounded-2xl flex items-center justify-between shadow-lg mb-3 border border-stone-800 border-t-amber-400/50">
                  {/* Lado Esquerdo: Logo da Empresa */}
                  <div className="flex items-center gap-2.5 sm:gap-3 shrink-0">
                    {logoUrl ? (
                      <div className="p-0.5 rounded-xl bg-amber-400/10 border border-amber-400/30 shadow-xs">
                        <img 
                          src={logoUrl}
                          alt={company?.name || 'Geladão Sul'}
                          crossOrigin="anonymous"
                          className="h-10 sm:h-12 max-w-[120px] sm:max-w-[140px] object-contain rounded-lg block" 
                        />
                      </div>
                    ) : (
                      <div className="flex items-center gap-1.5">
                        <span className="text-xl">🍺</span>
                        <span className="text-base sm:text-lg font-black uppercase text-amber-400">
                          {company?.name || 'GELADÃO SUL'}
                        </span>
                      </div>
                    )}

                    {/* Divisória Vertical */}
                    <div className="h-8 w-[1.5px] bg-gradient-to-b from-transparent via-amber-400/40 to-transparent hidden xs:block" />
                  </div>

                  {/* Centro: Subtítulo + Título da Tabela de Preços em Amarelo Itálico */}
                  <div className="flex-1 text-center px-2">
                    <span className="block text-[8px] sm:text-[9px] font-extrabold uppercase tracking-[0.22em] text-stone-400 mb-0.5">
                      ★ {company?.name || 'GELADÃO SUL'} ★
                    </span>
                    <h3 className="text-amber-400 font-black italic tracking-wider text-lg sm:text-2xl uppercase leading-none drop-shadow-xs">
                      {cardTitle}
                    </h3>
                  </div>

                  {/* Lado Direito: Data em Pílula Vetorial */}
                  {showDate && (
                    <div className="flex items-center gap-1.5 bg-white/[0.08] border border-white/15 px-2.5 py-1.5 rounded-xl text-zinc-100 text-[10px] sm:text-xs font-extrabold shrink-0 tabular-nums">
                      <Calendar className="w-3.5 h-3.5 text-amber-400 shrink-0 stroke-[2.5]" />
                      <span>
                        {new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date())}
                      </span>
                    </div>
                  )}
                </div>

                {/* 2. Conteúdo dos Produtos */}
                <div className="relative z-10">
                  {/* Caso de 1 produto sozinho (Modo Hero Flyer) */}
                  {itemCount === 1 && items[0] && (() => {
                    const item = items[0];
                    const display = getItemDisplayPrice(item);
                    const info = getCleanProductInfo(item, display);
                    const priceParts = splitPriceParts(display.price);
                    const isKit = Boolean(item.product.isKit || item.product.name?.includes('+') || /\b(kit|combo)\b/i.test(item.product.name || ''));

                    return (
                      <div className={`p-3.5 sm:p-4 rounded-3xl flex items-stretch gap-4 sm:gap-5 ${themeStyles.itemCard} relative overflow-hidden`}>
                        {/* Pedestal de Estúdio com Foto Grande à Esquerda */}
                        <div className={`w-36 sm:w-48 min-h-[175px] sm:min-h-[210px] shrink-0 rounded-2xl ${themeStyles.pedestalBg} flex flex-col items-center justify-center p-2.5 relative overflow-hidden`}>
                          <div className="flex-1 w-full flex items-center justify-center z-10">
                            <CardProductPhoto product={item.product} size="hero" isLight={themeStyles.isLight} borderless />
                          </div>
                          {/* Sombra de apoio realista na base da garrafa/kit */}
                          <div className="w-3/4 h-2.5 rounded-full bg-black/15 blur-[3px] -mt-1 shrink-0 pointer-events-none" />
                        </div>

                        {/* Detalhes e Placa de Preço Comercial à Direita */}
                        <div className="flex-1 min-w-0 flex flex-col justify-between py-0.5">
                          <div>
                            {/* Badges Superiores de Categoria / Oferta */}
                            <div className="flex flex-wrap items-center gap-1.5 mb-2">
                              {display.isPromo ? (
                                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-red-600 text-white font-black text-[10px] uppercase tracking-wider shadow-xs">
                                  <Flame className="w-3 h-3 fill-amber-300 text-amber-300" />
                                  <span>SUPER OFERTA</span>
                                </span>
                              ) : (
                                <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full font-extrabold text-[10px] uppercase tracking-wider ${themeStyles.tagColor}`}>
                                  <Sparkles className="w-3 h-3 text-amber-500" />
                                  <span>{isKit ? 'COMBO ESPECIAL' : (item.product.category || 'DESTAQUE DO DIA')}</span>
                                </span>
                              )}

                              <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider ${
                                themeStyles.isLight
                                  ? 'bg-stone-900 text-amber-400'
                                  : 'bg-white/10 text-amber-300 border border-white/15'
                              }`}>
                                {display.tierName}
                              </span>
                            </div>

                            {/* Nome Principal do Produto / Kit */}
                            <h3 className={`text-xl sm:text-[25px] font-black tracking-tight leading-[1.14] mb-2 break-words ${themeStyles.isLight ? 'text-stone-950' : 'text-white'}`}>
                              {info.title}
                            </h3>

                            {/* Subtítulo / Descrição com Barra Lateral Dourada */}
                            <div className={`border-l-[3px] border-amber-400 pl-2.5 py-0.5 mb-3.5 ${themeStyles.isLight ? 'text-stone-600' : 'text-zinc-300'}`}>
                              <p className="text-xs sm:text-[13px] font-bold leading-snug break-words">
                                {info.subtitle}
                              </p>
                            </div>
                          </div>

                          {/* Placa de Preço Estilo Varejo / Encarte */}
                          <div className={`w-full rounded-2xl px-3.5 py-2.5 sm:px-4 sm:py-3 ${themeStyles.pricePlaque} flex items-center justify-between gap-2 mt-auto`}>
                            <div className="flex flex-col text-left leading-none pr-2 border-r border-stone-950/15">
                              <span className="text-[9px] sm:text-[10px] font-extrabold uppercase tracking-wider text-stone-900/75">
                                POR APENAS
                              </span>
                              <span className="text-[11px] sm:text-xs font-black uppercase tracking-wide text-stone-950 mt-0.5">
                                {display.label || 'UNIDADE'}
                              </span>
                            </div>

                            <div className="flex items-start justify-end gap-1 leading-none mx-auto pr-1">
                              <span className="text-sm sm:text-base font-black text-stone-950/85 mt-1 sm:mt-1.5">
                                R$
                              </span>
                              <span className="text-4xl sm:text-[44px] font-black tracking-tighter text-stone-950 leading-none tabular-nums">
                                {priceParts.integer}
                              </span>
                              <div className="flex flex-col items-start leading-none mt-0.5">
                                <span className="text-base sm:text-xl font-black text-stone-950 tabular-nums">
                                  {priceParts.decimals}
                                </span>
                              </div>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })()}

                  {/* Caso de 2 ou mais produtos (Grade de 2 Colunas Horizontais) */}
                  {itemCount >= 2 && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-3">
                      {items.map((item, index) => {
                        const display = getItemDisplayPrice(item);
                        const info = getCleanProductInfo(item, display);
                        const priceParts = splitPriceParts(display.price);
                        const isLastOdd = itemCount % 2 !== 0 && index === items.length - 1;

                        if (isLastOdd) {
                          // Último produto com quantidade ímpar: largura inteira
                          return (
                            <div 
                              key={item.product.id}
                              className={`col-span-1 sm:col-span-2 p-3 sm:p-3.5 rounded-3xl flex items-stretch gap-3.5 sm:gap-5 ${themeStyles.itemCard} relative overflow-hidden`}
                            >
                              {/* Pedestal à esquerda */}
                              <div className={`w-28 sm:w-40 min-h-[125px] sm:min-h-[145px] shrink-0 rounded-2xl ${themeStyles.pedestalBg} flex flex-col items-center justify-center p-1.5 relative`}>
                                <CardProductPhoto product={item.product} size="column" isLight={themeStyles.isLight} borderless />
                                <div className="w-2/3 h-2 rounded-full bg-black/15 blur-[2px] -mt-0.5 shrink-0 pointer-events-none" />
                              </div>

                              {/* Nome, Subtítulo e Preço à direita */}
                              <div className="flex-1 min-w-0 flex flex-col justify-between py-0.5">
                                <div>
                                  <div className="flex items-center gap-1.5 mb-1">
                                    {display.isPromo ? (
                                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-600 text-white font-black text-[9px] uppercase tracking-wider">
                                        <Flame className="w-2.5 h-2.5 fill-amber-300 text-amber-300" />
                                        <span>OFERTA</span>
                                      </span>
                                    ) : (
                                      <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[9px] font-extrabold uppercase tracking-wider ${themeStyles.tagColor}`}>
                                        {display.tierName}
                                      </span>
                                    )}
                                  </div>
                                  <h4 className={`text-base sm:text-xl font-black leading-tight line-clamp-2 break-words ${themeStyles.isLight ? 'text-stone-950' : 'text-white'}`}>
                                    {info.title}
                                  </h4>
                                  <p className={`text-xs font-bold mt-1 line-clamp-2 border-l-2 border-amber-400 pl-2 ${themeStyles.isLight ? 'text-stone-600' : 'text-zinc-300'}`}>
                                    {info.subtitle}
                                  </p>
                                </div>

                                {/* Preço em Destaque Alinhado à Base */}
                                <div className={`w-full max-w-[340px] py-2 px-3.5 rounded-2xl ${themeStyles.pricePlaque} flex items-center justify-between gap-2 mt-2`}>
                                  <span className="text-[9px] font-black uppercase tracking-wider text-stone-950/80 border-r border-stone-950/15 pr-2">
                                    {display.label || 'UNIDADE'}
                                  </span>
                                  <div className="flex items-start justify-center gap-0.5 leading-none mx-auto">
                                    <span className="text-xs font-black text-stone-950/85 mt-1">R$</span>
                                    <span className="text-3xl sm:text-4xl font-black tracking-tighter text-stone-950 leading-none tabular-nums">
                                      {priceParts.integer}
                                    </span>
                                    <span className="text-sm sm:text-base font-black text-stone-950 tabular-nums mt-0.5">
                                      {priceParts.decimals}
                                    </span>
                                  </div>
                                </div>
                              </div>
                            </div>
                          );
                        }

                        // Card padrão da grade 2 colunas
                        return (
                          <div 
                            key={item.product.id}
                            className={`p-2.5 sm:p-3 rounded-3xl flex items-stretch gap-2.5 sm:gap-3 ${themeStyles.itemCard} relative overflow-hidden`}
                          >
                            {/* Pedestal da Foto à esquerda */}
                            <div className={`w-20 sm:w-24 min-h-[115px] sm:min-h-[130px] shrink-0 rounded-2xl ${themeStyles.pedestalBg} flex flex-col items-center justify-center p-1 relative`}>
                              <CardProductPhoto product={item.product} size="medium" isLight={themeStyles.isLight} borderless />
                              <div className="w-2/3 h-1.5 rounded-full bg-black/15 blur-[2px] -mt-0.5 shrink-0 pointer-events-none" />
                            </div>

                            {/* Conteúdo à direita: Nome, Subtítulo e Preço */}
                            <div className="flex-1 min-w-0 flex flex-col justify-between py-0.5">
                              <div>
                                {display.isPromo && (
                                  <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-600 text-white font-black text-[8px] sm:text-[9px] uppercase tracking-wider mb-1">
                                    <Flame className="w-2.5 h-2.5 fill-amber-300 text-amber-300" />
                                    <span>OFERTA</span>
                                  </div>
                                )}
                                <h4 className={`text-sm sm:text-[15px] font-black leading-tight line-clamp-2 break-words ${themeStyles.isLight ? 'text-stone-950' : 'text-white'}`}>
                                  {info.title}
                                </h4>
                                <p className={`text-[10px] sm:text-[11px] font-bold mt-1 line-clamp-2 leading-snug break-words ${themeStyles.isLight ? 'text-stone-500' : 'text-zinc-400'}`}>
                                  {info.subtitle}
                                </p>
                              </div>

                              {/* Preço em Destaque Alinhado na Base */}
                              <div className={`w-full py-1.5 px-2.5 rounded-xl ${themeStyles.pricePlaque} flex items-start justify-center gap-0.5 leading-none mt-2`}>
                                <span className="text-[10px] sm:text-xs font-black text-stone-950/85 mt-1">R$</span>
                                <span className="text-2xl sm:text-[28px] font-black tracking-tighter text-stone-950 leading-none tabular-nums">
                                  {priceParts.integer}
                                </span>
                                <span className="text-xs sm:text-sm font-black text-stone-950 tabular-nums mt-0.5">
                                  {priceParts.decimals}
                                </span>
                              </div>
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

                {/* 3. Rodapé do Card: WhatsApp Vetorial + Telefone em Destaque + Selo de Entrega */}
                <div className="relative z-10 mt-3 bg-gradient-to-r from-stone-950 via-stone-900 to-stone-950 text-white px-3.5 py-2.5 sm:px-4 sm:py-3 rounded-2xl flex items-center justify-between shadow-lg text-xs font-black border border-stone-800">
                  {/* WhatsApp com Ícone Oficial Verde */}
                  <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
                    <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-gradient-to-br from-[#25D366] to-[#128C7E] ring-2 ring-emerald-400/30 flex items-center justify-center text-white shadow-sm shrink-0">
                      <WhatsAppIcon className="w-5 h-5" />
                    </div>
                    <div className="flex flex-col text-left leading-tight">
                      <span className="text-[8px] sm:text-[9px] font-extrabold uppercase tracking-wider text-stone-400">
                        PEÇA PELO
                      </span>
                      <span className="text-xs sm:text-sm font-black text-amber-400 tracking-wide">
                        WHATSAPP
                      </span>
                    </div>
                  </div>

                  {showPhone && (
                    <>
                      {/* Divisória Vertical */}
                      <div className="h-7 w-[1.5px] bg-white/15 hidden xs:block" />

                      {/* Número de Telefone em Super Destaque Branco */}
                      <div className="text-lg sm:text-[23px] font-black tracking-wider text-white text-center px-1 tabular-nums">
                        {company?.phone ? formatPhone(company.phone) : '(85) 98865-6900'}
                      </div>
                    </>
                  )}

                  {/* Divisória Vertical */}
                  <div className="h-7 w-[1.5px] bg-white/15 hidden sm:block" />

                  {/* Selo de Entrega Rápida e Gelada com Ícone Vetorial */}
                  <div className="flex items-center gap-1.5 bg-amber-400/10 border border-amber-400/25 px-2.5 py-1.5 rounded-xl text-amber-400 shrink-0 text-right leading-tight">
                    <Truck className="w-4 h-4 sm:w-4.5 sm:h-4.5 text-amber-400 shrink-0 stroke-[2.2]" />
                    <span className="text-[8px] sm:text-[9px] font-black uppercase tracking-wider text-left">
                      ENTREGA RÁPIDA<br />
                      <span className="text-white">E GELADA</span>
                    </span>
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
