import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { 
  X, Copy, Download, Share2, Plus, Trash2, Check, Sparkles, 
  MessageCircle, RefreshCw, Smartphone, Store, Phone, MapPin,
  Tag, Layers, Settings2, Sliders, Eye, FileText
} from 'lucide-react';
import { toPng } from 'html-to-image';
import html2canvas from 'html2canvas';
import { Product, CompanySettings, getCompanySettings, getProducts } from '@/store/data';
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

export function SharePriceCardModal({
  isOpen,
  onClose,
  initialProducts,
  companySettings: initialSettings,
  allProducts: propAllProducts,
}: SharePriceCardModalProps) {
  const [items, setItems] = useState<CardItemConfig[]>([]);
  const [globalTier, setGlobalTier] = useState<PriceTier>('retail');
  const [theme, setTheme] = useState<CardTheme>('gold');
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

  // Carrega produtos iniciais quando o modal abre
  useEffect(() => {
    if (isOpen) {
      const initialConfigs: CardItemConfig[] = initialProducts.map(p => ({
        product: p,
        tier: globalTier,
      }));
      setItems(initialConfigs);
      setCopiedSuccess(false);
    }
  }, [isOpen, initialProducts]);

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
    gold: {
      cardBg: 'bg-gradient-to-br from-[#0c0d14] via-[#141622] to-[#0a0b12] text-white border-amber-500/30',
      headerGlow: 'from-amber-500/20 via-transparent to-transparent',
      titleBadge: 'bg-amber-500/10 text-amber-400 border border-amber-500/30',
      itemCard: 'bg-white/[0.04] hover:bg-white/[0.07] border border-white/10 shadow-lg backdrop-blur-sm',
      priceColor: 'text-amber-400',
      priceBadge: 'bg-gradient-to-r from-amber-500 to-amber-600 text-zinc-950 font-black',
      tagColor: 'bg-white/10 text-zinc-300 border-white/10',
      footerBorder: 'border-white/10',
      accentText: 'text-amber-400',
    },
    ice: {
      cardBg: 'bg-gradient-to-br from-[#040d1a] via-[#091a33] to-[#030914] text-white border-cyan-500/30',
      headerGlow: 'from-cyan-500/20 via-transparent to-transparent',
      titleBadge: 'bg-cyan-500/10 text-cyan-300 border border-cyan-500/30',
      itemCard: 'bg-white/[0.04] hover:bg-white/[0.07] border border-white/10 shadow-lg backdrop-blur-sm',
      priceColor: 'text-cyan-300',
      priceBadge: 'bg-gradient-to-r from-cyan-400 to-blue-500 text-zinc-950 font-black',
      tagColor: 'bg-white/10 text-zinc-300 border-white/10',
      footerBorder: 'border-white/10',
      accentText: 'text-cyan-400',
    },
    clean: {
      cardBg: 'bg-white text-zinc-900 border-zinc-200 shadow-xl',
      headerGlow: 'from-amber-100/40 via-transparent to-transparent',
      titleBadge: 'bg-amber-100 text-amber-900 border border-amber-300',
      itemCard: 'bg-zinc-50 border border-zinc-200 shadow-sm',
      priceColor: 'text-amber-600',
      priceBadge: 'bg-amber-500 text-zinc-950 font-black',
      tagColor: 'bg-zinc-200 text-zinc-700 border-zinc-300',
      footerBorder: 'border-zinc-200',
      accentText: 'text-amber-600',
    },
  }[theme];

  const itemCount = items.length;
  const isSingle = itemCount === 1;
  const isFew = itemCount >= 2 && itemCount <= 4;

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-200 overflow-y-auto">
      <div 
        className="bg-zinc-900 border border-zinc-800 rounded-2xl w-full max-w-5xl shadow-2xl flex flex-col my-auto max-h-[94vh] overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        {/* Header do Modal */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-800 bg-zinc-950/60 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-emerald-500 to-green-600 flex items-center justify-center text-white shadow-lg shadow-emerald-500/20">
              <MessageCircle className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-black text-white tracking-wide">
                  Card de Preços para WhatsApp
                </h2>
                <span className="text-xs px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 font-bold">
                  {itemCount} {itemCount === 1 ? 'bebida' : 'bebidas'}
                </span>
              </div>
              <p className="text-xs text-zinc-400">
                Gere um print visual de alta qualidade com foto e preço para enviar aos clientes.
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-2 rounded-xl text-zinc-400 hover:text-white hover:bg-zinc-800 transition-colors"
            title="Fechar"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Corpo: Painel Dividido (Controles na esquerda / Prévia na direita) */}
        <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 min-h-0 overflow-y-auto">
          {/* Coluna 1: Controles & Edição de Itens (5 colunas no desktop) */}
          <div className="lg:col-span-5 p-4 sm:p-5 border-b lg:border-b-0 lg:border-r border-zinc-800 flex flex-col gap-4 overflow-y-auto bg-zinc-950/30">
            {/* Tabela de Preços Global */}
            <div>
              <label className="text-xs font-bold uppercase tracking-wider text-zinc-400 mb-2 flex items-center justify-between">
                <span>Tabela de Preço</span>
                <span className="text-[10px] text-zinc-500 lowercase">aplica a todos os itens</span>
              </label>
              <div className="grid grid-cols-3 gap-1.5 p-1 bg-zinc-900 border border-zinc-800 rounded-xl">
                <button
                  type="button"
                  onClick={() => handleGlobalTierChange('retail')}
                  className={`py-2 px-2 text-xs font-extrabold rounded-lg transition-all ${
                    globalTier === 'retail'
                      ? 'bg-amber-500 text-zinc-950 shadow-md font-black'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  Varejo
                </button>
                <button
                  type="button"
                  onClick={() => handleGlobalTierChange('wholesale')}
                  className={`py-2 px-2 text-xs font-extrabold rounded-lg transition-all ${
                    globalTier === 'wholesale'
                      ? 'bg-amber-500 text-zinc-950 shadow-md font-black'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  Atacado
                </button>
                <button
                  type="button"
                  onClick={() => handleGlobalTierChange('box')}
                  className={`py-2 px-2 text-xs font-extrabold rounded-lg transition-all ${
                    globalTier === 'box'
                      ? 'bg-amber-500 text-zinc-950 shadow-md font-black'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  Fardo / CX
                </button>
              </div>
            </div>

            {/* Tema Visual do Print */}
            <div>
              <label className="text-xs font-bold uppercase tracking-wider text-zinc-400 mb-2 flex items-center justify-between">
                <span>Tema Visual do Card</span>
              </label>
              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => setTheme('gold')}
                  className={`py-2 px-2 text-xs font-bold rounded-xl border flex items-center justify-center gap-1.5 transition-all ${
                    theme === 'gold'
                      ? 'border-amber-500 bg-amber-500/15 text-amber-300 font-extrabold'
                      : 'border-zinc-800 bg-zinc-900/60 text-zinc-400 hover:border-zinc-700'
                  }`}
                >
                  <span className="w-2.5 h-2.5 rounded-full bg-amber-400 shrink-0" />
                  Dourado
                </button>
                <button
                  type="button"
                  onClick={() => setTheme('ice')}
                  className={`py-2 px-2 text-xs font-bold rounded-xl border flex items-center justify-center gap-1.5 transition-all ${
                    theme === 'ice'
                      ? 'border-cyan-400 bg-cyan-500/15 text-cyan-300 font-extrabold'
                      : 'border-zinc-800 bg-zinc-900/60 text-zinc-400 hover:border-zinc-700'
                  }`}
                >
                  <span className="w-2.5 h-2.5 rounded-full bg-cyan-400 shrink-0" />
                  Gelo Azul
                </button>
                <button
                  type="button"
                  onClick={() => setTheme('clean')}
                  className={`py-2 px-2 text-xs font-bold rounded-xl border flex items-center justify-center gap-1.5 transition-all ${
                    theme === 'clean'
                      ? 'border-white bg-white/15 text-white font-extrabold'
                      : 'border-zinc-800 bg-zinc-900/60 text-zinc-400 hover:border-zinc-700'
                  }`}
                >
                  <span className="w-2.5 h-2.5 rounded-full bg-white shrink-0" />
                  Clean
                </button>
              </div>
            </div>

            {/* Título do Card */}
            <div>
              <label className="text-xs font-bold uppercase tracking-wider text-zinc-400 mb-2 block">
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
                        ? 'bg-zinc-800 text-white border-zinc-600 font-bold'
                        : 'bg-zinc-900 text-zinc-400 border-zinc-800 hover:text-zinc-300'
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
                className="w-full bg-zinc-900 border border-zinc-800 rounded-xl px-3 py-2 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-amber-500"
              />
            </div>

            {/* Opções de Rodapé */}
            <div className="flex items-center gap-4 py-1 text-xs text-zinc-300">
              <label className="flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={showPhone}
                  onChange={e => setShowPhone(e.target.checked)}
                  className="rounded border-zinc-700 bg-zinc-800 text-amber-500 focus:ring-amber-500"
                />
                <span>Mostrar Telefone</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={showDate}
                  onChange={e => setShowDate(e.target.checked)}
                  className="rounded border-zinc-700 bg-zinc-800 text-amber-500 focus:ring-amber-500"
                />
                <span>Data de hoje</span>
              </label>
            </div>

            {/* Busca Rápida para Adicionar mais Bebidas */}
            <div className="relative">
              <label className="text-xs font-bold uppercase tracking-wider text-zinc-400 mb-2 flex items-center justify-between">
                <span>Adicionar mais bebidas</span>
                <span className="text-[10px] text-zinc-500">busca por nome ou código</span>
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
                  className="w-full bg-zinc-900 border border-zinc-800 rounded-xl px-3 py-2 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-amber-500 pr-8"
                />
                {searchToAdd && (
                  <button 
                    onClick={() => { setSearchToAdd(''); setShowSearchDropdown(false); }}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-white"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>

              {/* Dropdown de Resultados da Busca */}
              {showSearchDropdown && filteredSearchProducts.length > 0 && (
                <div className="absolute left-0 right-0 top-full mt-1.5 z-20 bg-zinc-900 border border-zinc-800 rounded-xl shadow-2xl max-h-56 overflow-y-auto divide-y divide-zinc-800/60">
                  {filteredSearchProducts.map(p => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => handleAddProduct(p)}
                      className="w-full px-3 py-2 text-left hover:bg-zinc-800/80 flex items-center justify-between gap-2 transition-colors text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="font-bold text-white truncate">{p.name}</p>
                        <p className="text-[11px] text-zinc-400">{p.category} {p.unit ? `• ${p.unit}` : ''}</p>
                      </div>
                      <div className="text-right shrink-0">
                        <span className="font-extrabold text-amber-400">{formatCurrency(p.sellPrice)}</span>
                        <div className="text-[10px] text-emerald-400 font-bold flex items-center gap-0.5 justify-end">
                          <Plus className="w-3 h-3" /> Adicionar
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Lista dos Itens Selecionados no Card */}
            <div className="flex-1 min-h-[160px] flex flex-col">
              <label className="text-xs font-bold uppercase tracking-wider text-zinc-400 mb-2 flex items-center justify-between">
                <span>Itens no Card ({items.length})</span>
                <span className="text-[10px] text-zinc-500">personalize por item</span>
              </label>

              <div className="space-y-2 overflow-y-auto max-h-64 pr-1">
                {items.map((item, idx) => {
                  const display = getItemDisplayPrice(item);
                  const isEditingCustom = customPriceEditingId === item.product.id;

                  return (
                    <div 
                      key={item.product.id}
                      className="p-2.5 rounded-xl bg-zinc-900/90 border border-zinc-800 flex flex-col gap-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0 flex-1">
                          <div className="w-8 h-8 rounded-lg bg-zinc-800 flex items-center justify-center text-xs font-black text-amber-400 shrink-0 overflow-hidden">
                            {item.product.imageUrl ? (
                              <img src={item.product.imageUrl} alt="" className="w-full h-full object-cover" />
                            ) : (
                              idx + 1
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-bold text-white truncate">{item.product.name}</p>
                            <p className="text-[10px] text-zinc-400 truncate">
                              {item.product.category} {item.product.unit ? `• ${item.product.unit}` : ''}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <div className="text-right">
                            <p className="text-xs font-black text-amber-400">{formatCurrency(display.price)}</p>
                            <p className="text-[9px] text-zinc-400">{display.label}</p>
                          </div>
                          <button
                            onClick={() => handleRemoveItem(item.product.id)}
                            className="p-1 rounded-lg text-zinc-500 hover:text-red-400 hover:bg-red-500/10 transition-colors"
                            title="Remover do card"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* Seletor rápido de tabela para este item */}
                      <div className="flex items-center gap-1.5 pt-1 border-t border-zinc-800/60 text-[10px]">
                        <span className="text-zinc-500">Preço:</span>
                        <button
                          type="button"
                          onClick={() => handleItemTierChange(item.product.id, 'retail')}
                          className={`px-2 py-0.5 rounded ${
                            item.tier === 'retail' && !item.customPrice
                              ? 'bg-amber-500/20 text-amber-300 font-bold border border-amber-500/40'
                              : 'text-zinc-400 hover:bg-zinc-800'
                          }`}
                        >
                          Varejo
                        </button>
                        <button
                          type="button"
                          onClick={() => handleItemTierChange(item.product.id, 'wholesale')}
                          className={`px-2 py-0.5 rounded ${
                            item.tier === 'wholesale' && !item.customPrice
                              ? 'bg-amber-500/20 text-amber-300 font-bold border border-amber-500/40'
                              : 'text-zinc-400 hover:bg-zinc-800'
                          }`}
                        >
                          Atacado
                        </button>
                        <button
                          type="button"
                          onClick={() => handleItemTierChange(item.product.id, 'box')}
                          className={`px-2 py-0.5 rounded ${
                            item.tier === 'box' && !item.customPrice
                              ? 'bg-amber-500/20 text-amber-300 font-bold border border-amber-500/40'
                              : 'text-zinc-400 hover:bg-zinc-800'
                          }`}
                        >
                          Fardo
                        </button>

                        {/* Botão de preço customizado */}
                        {!isEditingCustom ? (
                          <button
                            type="button"
                            onClick={() => setCustomPriceEditingId(item.product.id)}
                            className="ml-auto text-[10px] text-zinc-400 hover:text-white underline decoration-dotted"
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
                              className="w-16 bg-zinc-800 border border-zinc-700 rounded px-1.5 py-0.5 text-[11px] text-white"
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
                  <div className="p-6 text-center border-2 border-dashed border-zinc-800 rounded-xl text-zinc-500 text-xs">
                    Nenhum produto adicionado ao card.
                    <br />
                    Use a busca acima para adicionar bebidas.
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Coluna 2: Prévia Visual ao Vivo do Card (7 colunas no desktop) */}
          <div className="lg:col-span-7 p-4 sm:p-6 bg-zinc-950 flex flex-col items-center justify-center overflow-y-auto min-h-[380px]">
            <div className="w-full flex items-center justify-between mb-3 text-xs text-zinc-400">
              <span className="flex items-center gap-1.5 font-bold uppercase tracking-wider text-[11px]">
                <Eye className="w-4 h-4 text-amber-400" /> Prévia do Print WhatsApp
              </span>
              <span className="text-[11px] text-zinc-500">
                Resolução automática 2.5x HD
              </span>
            </div>

            {/* Container onde fica o Card renderizado em HTML/CSS pronto para foto */}
            <div className="w-full max-w-[500px] shadow-2xl rounded-2xl overflow-hidden border border-zinc-800/80">
              <div 
                ref={cardRef}
                className={`w-full p-5 sm:p-6 relative transition-colors ${themeStyles.cardBg}`}
                style={{ minHeight: '380px' }}
              >
                {/* Glow decorativo de fundo */}
                <div className={`absolute top-0 left-0 right-0 h-32 bg-gradient-to-b ${themeStyles.headerGlow} pointer-events-none`} />

                {/* Header do Card (Logo da Geladão Sul + Nome da Loja + Título do Card) */}
                <div className="relative z-10 flex items-start justify-between gap-3 pb-4 mb-4 border-b border-white/10">
                  <div className="flex items-center gap-3">
                    <img 
                      src={companyLogoUrl()}
                      alt="Logo"
                      crossOrigin="anonymous"
                      onError={(e) => {
                        // Fallback se a logo falhar
                        e.currentTarget.style.display = 'none';
                      }}
                      className="w-12 h-12 object-contain rounded-xl bg-black/20 p-1 border border-white/10 shadow-md shrink-0" 
                    />
                    <div>
                      <h1 className="text-base sm:text-lg font-black tracking-tight uppercase leading-tight">
                        {company?.name || 'Geladão Sul'}
                      </h1>
                      <p className="text-[10px] text-zinc-400 font-medium leading-none mt-0.5">
                        {company?.subtitle || 'Bebidas estupidamente geladas! ❄️'}
                      </p>
                    </div>
                  </div>

                  <div className="text-right shrink-0">
                    <span className={`inline-block px-2.5 py-1 rounded-lg text-[10px] font-black uppercase tracking-wider ${themeStyles.titleBadge}`}>
                      {cardTitle}
                    </span>
                    {showDate && (
                      <p className="text-[10px] text-zinc-400 mt-1 font-semibold">
                        {new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date())}
                      </p>
                    )}
                  </div>
                </div>

                {/* Conteúdo Dinâmico dos Produtos */}
                <div className="relative z-10 space-y-3">
                  {/* CASO 1: Um único produto (Destaque Hero Gigante) */}
                  {isSingle && items[0] && (() => {
                    const item = items[0];
                    const display = getItemDisplayPrice(item);
                    return (
                      <div className={`p-4 rounded-2xl flex flex-col items-center text-center ${themeStyles.itemCard}`}>
                        <div className="w-36 h-36 sm:w-44 sm:h-44 rounded-2xl bg-black/20 p-2 mb-3 flex items-center justify-center overflow-hidden border border-white/5">
                          {item.product.imageUrl ? (
                            <img 
                              src={item.product.imageUrl} 
                              alt={item.product.name}
                              crossOrigin="anonymous"
                              className="w-full h-full object-contain drop-shadow-2xl" 
                            />
                          ) : (
                            <div className="text-4xl">🍺</div>
                          )}
                        </div>

                        <span className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full mb-1 ${themeStyles.tagColor}`}>
                          {item.product.category}
                        </span>

                        <h3 className="text-base sm:text-lg font-black leading-tight max-w-sm mb-1">
                          {item.product.name}
                        </h3>

                        <p className="text-xs text-zinc-400 font-semibold mb-3">
                          {display.label}
                        </p>

                        <div className="flex items-baseline justify-center gap-1.5">
                          <span className="text-xs sm:text-sm font-bold opacity-80">R$</span>
                          <span className={`text-3xl sm:text-4xl font-black tracking-tight ${themeStyles.priceColor}`}>
                            {display.price.toFixed(2).replace('.', ',')}
                          </span>
                        </div>

                        {display.isPromo && (
                          <div className="mt-2 text-[10px] font-black uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-amber-500 text-zinc-950 shadow-md">
                            🔥 Oferta Especial
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {/* CASO 2: 2 a 4 produtos (Cards Médios) */}
                  {isFew && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {items.map(item => {
                        const display = getItemDisplayPrice(item);
                        return (
                          <div 
                            key={item.product.id}
                            className={`p-3 rounded-xl flex items-center gap-3 ${themeStyles.itemCard}`}
                          >
                            <div className="w-16 h-16 rounded-xl bg-black/20 p-1 flex items-center justify-center shrink-0 overflow-hidden border border-white/5">
                              {item.product.imageUrl ? (
                                <img 
                                  src={item.product.imageUrl} 
                                  alt=""
                                  crossOrigin="anonymous"
                                  className="w-full h-full object-contain" 
                                />
                              ) : (
                                <span className="text-xl">🍺</span>
                              )}
                            </div>

                            <div className="min-w-0 flex-1">
                              <span className="text-[9px] font-extrabold uppercase tracking-wide opacity-60 block truncate">
                                {item.product.category}
                              </span>
                              <h4 className="text-xs font-black leading-tight truncate">
                                {item.product.name}
                              </h4>
                              <p className="text-[10px] text-zinc-400 font-medium truncate mt-0.5">
                                {display.label}
                              </p>

                              <div className="flex items-baseline gap-1 mt-1">
                                <span className="text-[10px] font-bold opacity-75">R$</span>
                                <span className={`text-base font-black ${themeStyles.priceColor}`}>
                                  {display.price.toFixed(2).replace('.', ',')}
                                </span>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* CASO 3: 5 ou mais produtos (Grade Compacta Elegante) */}
                  {itemCount >= 5 && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {items.map(item => {
                        const display = getItemDisplayPrice(item);
                        return (
                          <div 
                            key={item.product.id}
                            className={`px-2.5 py-2 rounded-xl flex items-center justify-between gap-2 ${themeStyles.itemCard}`}
                          >
                            <div className="flex items-center gap-2 min-w-0 flex-1">
                              <div className="w-10 h-10 rounded-lg bg-black/20 p-0.5 shrink-0 overflow-hidden border border-white/5 flex items-center justify-center">
                                {item.product.imageUrl ? (
                                  <img 
                                    src={item.product.imageUrl} 
                                    alt=""
                                    crossOrigin="anonymous"
                                    className="w-full h-full object-contain" 
                                  />
                                ) : (
                                  <span className="text-xs">🍺</span>
                                )}
                              </div>
                              <div className="min-w-0 flex-1">
                                <h4 className="text-[11px] font-black leading-snug truncate">
                                  {item.product.name}
                                </h4>
                                <p className="text-[9px] text-zinc-400 truncate">
                                  {display.label}
                                </p>
                              </div>
                            </div>

                            <div className="text-right shrink-0">
                              <span className={`text-xs font-black block ${themeStyles.priceColor}`}>
                                {formatCurrency(display.price)}
                              </span>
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
                <div className={`relative z-10 mt-5 pt-3 border-t ${themeStyles.footerBorder} flex items-center justify-between text-[10px] text-zinc-400`}>
                  <div className="flex items-center gap-1.5 font-bold">
                    <span className="text-emerald-400">📲</span>
                    <span>
                      {showPhone && company?.phone ? `Peça no WhatsApp: ${formatPhone(company.phone)}` : 'Peça agora e receba gelada!'}
                    </span>
                  </div>

                  <div className="flex items-center gap-1 opacity-70">
                    <span>❄️ Geladão Sul</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Rodapé com Ações de Envio */}
        <div className="px-5 py-4 border-t border-zinc-800 bg-zinc-950 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCopyText}
              disabled={isCapturing || itemCount === 0}
              className="px-3 py-2 rounded-xl bg-zinc-800 text-zinc-300 hover:text-white hover:bg-zinc-700 transition-colors text-xs font-bold flex items-center gap-1.5"
              title="Copiar texto formatado com os preços"
            >
              <FileText className="w-4 h-4 text-amber-400" />
              Copiar Texto
            </button>
            <button
              type="button"
              onClick={handleDownload}
              disabled={isCapturing || itemCount === 0}
              className="px-3 py-2 rounded-xl bg-zinc-800 text-zinc-300 hover:text-white hover:bg-zinc-700 transition-colors text-xs font-bold flex items-center gap-1.5"
              title="Baixar imagem PNG"
            >
              <Download className="w-4 h-4 text-cyan-400" />
              Baixar PNG
            </button>
          </div>

          <div className="flex items-center gap-2.5">
            {/* Botão Principal 1: Copiar Imagem (Ctrl+V no WhatsApp Web) */}
            <button
              type="button"
              onClick={handleCopyImage}
              disabled={isCapturing || itemCount === 0}
              className={`px-4 py-2.5 rounded-xl font-extrabold text-xs flex items-center gap-2 transition-all shadow-lg active:scale-95 ${
                copiedSuccess
                  ? 'bg-emerald-600 text-white shadow-emerald-500/20'
                  : 'bg-zinc-100 hover:bg-white text-zinc-950 shadow-white/10'
              }`}
            >
              {copiedSuccess ? (
                <>
                  <Check className="w-4 h-4 text-white" />
                  Imagem Copiada! (Ctrl+V)
                </>
              ) : (
                <>
                  <Copy className="w-4 h-4 text-zinc-900" />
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
