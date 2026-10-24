import React, { useState, useEffect, useMemo } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { 
  X, 
  DollarSign, 
  TrendingUp, 
  ChevronDown, 
  ChevronUp, 
  Package, 
  Check, 
  ExternalLink, 
  Tag,
  Calculator
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Product, saveProductFast, getCurrentUser, getRoles } from '@/store/data';
import { formatCurrency, parseCurrency, formatCurrencyInput } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { toast } from 'sonner';

interface QuickPriceModalProps {
  product: Product | null;
  isOpen: boolean;
  onClose: () => void;
  onSaved?: (updatedProduct: Product) => void;
}

export function QuickPriceModal({
  product,
  isOpen,
  onClose,
  onSaved,
}: QuickPriceModalProps) {
  const navigate = useNavigate();

  // Preços básicos
  const [buyPriceInput, setBuyPriceInput] = useState('');
  const [sellPriceInput, setSellPriceInput] = useState('');
  const [promoPriceInput, setPromoPriceInput] = useState('');
  const [promoActive, setPromoActive] = useState(false);

  // Preços adicionais
  const [wholesalePriceInput, setWholesalePriceInput] = useState('');
  const [wholesaleMinQtyInput, setWholesaleMinQtyInput] = useState('');
  const [atacarejoPriceInput, setAtacarejoPriceInput] = useState('');
  const [atacarejoMinQtyInput, setAtacarejoMinQtyInput] = useState('');
  const [boxPriceInput, setBoxPriceInput] = useState('');
  const [boxQtyInput, setBoxQtyInput] = useState('12');
  const [ifoodPriceInput, setIfoodPriceInput] = useState('');

  const [showAdvanced, setShowAdvanced] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  // Extração inteligente de embalagem (fardo/caixa)
  const { initialBoxQty, boxLabel } = useMemo(() => {
    if (!product) return { initialBoxQty: 12, boxLabel: 'Fardo' };

    let qty = (product.boxQuantity && product.boxQuantity > 1) ? product.boxQuantity : 0;
    let label = product.boxType
      ? product.boxType.charAt(0).toUpperCase() + product.boxType.slice(1)
      : 'Fardo';

    if (!qty && product.packagesConfig) {
      try {
        const pkgs: Array<{ label: string; qty: number }> = JSON.parse(product.packagesConfig);
        const pkg = pkgs.find(p => p.qty > 1);
        if (pkg) {
          qty = pkg.qty;
          const lbl = pkg.label.replace(/\s*\d+\s*$/, '').trim();
          label = lbl.charAt(0).toUpperCase() + lbl.slice(1);
        }
      } catch { /* ignore */ }
    }

    return {
      initialBoxQty: qty > 1 ? qty : 12,
      boxLabel: label,
    };
  }, [product]);

  // Inicialização ao abrir modal ou trocar produto
  useEffect(() => {
    if (!product || !isOpen) return;

    setBuyPriceInput(
      product.buyPrice > 0 ? product.buyPrice.toFixed(2).replace('.', ',') : ''
    );
    const regularSell = product.isWeighted
      ? (product.pricePerKg || product.sellPrice)
      : product.sellPrice;
    setSellPriceInput(
      regularSell > 0 ? regularSell.toFixed(2).replace('.', ',') : ''
    );
    setPromoPriceInput(
      product.promoPrice && product.promoPrice > 0
        ? product.promoPrice.toFixed(2).replace('.', ',')
        : ''
    );
    setPromoActive(!!product.promoActive);

    setWholesalePriceInput(
      product.wholesalePrice && product.wholesalePrice > 0
        ? product.wholesalePrice.toFixed(2).replace('.', ',')
        : ''
    );
    setWholesaleMinQtyInput(
      product.wholesaleMinQty && product.wholesaleMinQty > 0
        ? String(product.wholesaleMinQty)
        : (initialBoxQty > 1 ? String(initialBoxQty) : '')
    );

    setAtacarejoPriceInput(
      product.atacarejoPrice && product.atacarejoPrice > 0
        ? product.atacarejoPrice.toFixed(2).replace('.', ',')
        : ''
    );
    setAtacarejoMinQtyInput(
      product.atacarejoMinQty && product.atacarejoMinQty > 0
        ? String(product.atacarejoMinQty)
        : ''
    );

    const consolidatedBox =
      product.boxPrice && product.boxPrice > 0
        ? product.boxPrice
        : (product.wholesaleBoxPrice || 0);
    setBoxPriceInput(
      consolidatedBox > 0 ? consolidatedBox.toFixed(2).replace('.', ',') : ''
    );
    setBoxQtyInput(String(initialBoxQty));

    setIfoodPriceInput(
      product.ifoodPrice && product.ifoodPrice > 0
        ? product.ifoodPrice.toFixed(2).replace('.', ',')
        : ''
    );

    // Abre opções avançadas automaticamente se já possuir algum desses preços
    const hasExistingAdvanced =
      (product.wholesalePrice && product.wholesalePrice > 0) ||
      (product.boxPrice && product.boxPrice > 0) ||
      (product.ifoodPrice && product.ifoodPrice > 0) ||
      (product.atacarejoPrice && product.atacarejoPrice > 0);
    setShowAdvanced(!!hasExistingAdvanced);
  }, [product, isOpen, initialBoxQty]);

  // Tecla Esc fecha o modal
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOpen) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  // Cálculos reativos de lucro e margem
  const metrics = useMemo(() => {
    const cost = parseCurrency(buyPriceInput);
    const sell = parseCurrency(sellPriceInput);
    const promo = promoActive ? parseCurrency(promoPriceInput) : 0;
    const wholesale = parseCurrency(wholesalePriceInput);
    const wholesaleMin = parseInt(wholesaleMinQtyInput, 10) || 0;
    const atacarejo = parseCurrency(atacarejoPriceInput);
    const atacarejoMin = parseInt(atacarejoMinQtyInput, 10) || 0;
    const box = parseCurrency(boxPriceInput);
    const ifood = parseCurrency(ifoodPriceInput);
    const currentBoxQty = parseInt(boxQtyInput, 10) || initialBoxQty || 12;

    // Venda unitária
    const profit = sell - cost;
    const marginPct = sell > 0 ? (profit / sell) * 100 : 0;
    const markupPct = cost > 0 ? (profit / cost) * 100 : 0;

    // Promoção
    let promoProfit = 0;
    let promoMarginPct = 0;
    let discountPct = 0;
    if (promo > 0) {
      promoProfit = promo - cost;
      promoMarginPct = promo > 0 ? (promoProfit / promo) * 100 : 0;
      if (sell > 0) {
        discountPct = ((sell - promo) / sell) * 100;
      }
    }

    // Fardo / Caixa
    const hasBox = box > 0 && currentBoxQty > 1;
    const boxCost = cost * currentBoxQty;
    const boxProfit = box > 0 ? box - boxCost : 0;
    const boxMarginPct = box > 0 ? (boxProfit / box) * 100 : 0;
    const boxUnitSell = currentBoxQty > 0 ? box / currentBoxQty : 0;
    const boxUnitProfit = currentBoxQty > 0 ? boxProfit / currentBoxQty : 0;

    // Atacado
    const hasWholesale = wholesale > 0;
    const wholesaleProfit = wholesale > 0 ? wholesale - cost : 0;
    const wholesaleMarginPct = wholesale > 0 ? (wholesaleProfit / wholesale) * 100 : 0;
    const wholesaleBatchProfit = wholesaleMin > 0 ? wholesaleProfit * wholesaleMin : 0;

    // Atacarejo
    const hasAtacarejo = atacarejo > 0;
    const atacarejoProfit = atacarejo > 0 ? atacarejo - cost : 0;
    const atacarejoMarginPct = atacarejo > 0 ? (atacarejoProfit / atacarejo) * 100 : 0;

    // iFood (comissão padrão 26,5%)
    const hasIfood = ifood > 0;
    const ifoodNet = ifood > 0 ? ifood * (1 - 0.265) : 0;
    const ifoodProfit = ifood > 0 ? ifoodNet - cost : 0;
    const ifoodMarginPct = ifood > 0 ? (ifoodProfit / ifood) * 100 : 0;

    return {
      cost,
      sell,
      profit,
      marginPct,
      markupPct,
      promo,
      promoProfit,
      promoMarginPct,
      discountPct,
      hasBox,
      currentBoxQty,
      boxCost,
      boxProfit,
      boxMarginPct,
      boxUnitSell,
      boxUnitProfit,
      hasWholesale,
      wholesale,
      wholesaleMin,
      wholesaleProfit,
      wholesaleMarginPct,
      wholesaleBatchProfit,
      hasAtacarejo,
      atacarejo,
      atacarejoMin,
      atacarejoProfit,
      atacarejoMarginPct,
      hasIfood,
      ifood,
      ifoodNet,
      ifoodProfit,
      ifoodMarginPct,
    };
  }, [
    buyPriceInput,
    sellPriceInput,
    promoPriceInput,
    promoActive,
    wholesalePriceInput,
    wholesaleMinQtyInput,
    atacarejoPriceInput,
    atacarejoMinQtyInput,
    boxPriceInput,
    boxQtyInput,
    ifoodPriceInput,
    initialBoxQty,
  ]);

  // Aplicar sugestão de margem percentual
  const applyMarginPreset = (percentage: number) => {
    const cost = parseCurrency(buyPriceInput);
    if (!cost || cost <= 0) {
      toast.warning('Informe o preço de custo para aplicar a margem.');
      return;
    }
    const newSell = cost * (1 + percentage / 100);
    setSellPriceInput(newSell.toFixed(2).replace('.', ','));
  };

  // Sugestão de preço iFood (+26,5%)
  const applyIFoodSuggestion = () => {
    const base = parseCurrency(sellPriceInput) || parseCurrency(buyPriceInput);
    if (!base || base <= 0) {
      toast.warning('Informe o preço de venda ou custo primeiro.');
      return;
    }
    const suggested = base / (1 - 0.265);
    setIfoodPriceInput(suggested.toFixed(2).replace('.', ','));
  };

  // Salvar alterações
  const handleSave = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!product) return;

    // Verificação de permissões
    const user = getCurrentUser();
    const roles = getRoles();
    if (user) {
      const role = roles.find(r => r.id === user.roleId);
      if (role && !role.permissions.includes('editar_produto') && role.id !== 'admin' && role.id !== 'gerente') {
        toast.error('Você não tem permissão para alterar preços. Peça a um gerente.');
        return;
      }
    }

    const buyPrice = parseCurrency(buyPriceInput);
    const sellPrice = parseCurrency(sellPriceInput);
    const promoPrice = promoActive ? parseCurrency(promoPriceInput) : 0;
    const wholesalePrice = parseCurrency(wholesalePriceInput);
    const wholesaleMinQty = parseInt(wholesaleMinQtyInput, 10) || 0;
    const atacarejoPrice = parseCurrency(atacarejoPriceInput);
    const atacarejoMinQty = parseInt(atacarejoMinQtyInput, 10) || 0;
    const boxPrice = parseCurrency(boxPriceInput);
    const boxQuantity = parseInt(boxQtyInput, 10) || initialBoxQty || 12;
    const ifoodPrice = parseCurrency(ifoodPriceInput);

    const updatedProduct: Product = {
      ...product,
      buyPrice,
      sellPrice,
      pricePerKg: product.isWeighted ? sellPrice : (product.pricePerKg || 0),
      promoPrice: promoPrice || 0,
      promoActive: promoActive && promoPrice > 0,
      wholesalePrice,
      wholesaleMinQty,
      atacarejoPrice,
      atacarejoMinQty,
      boxPrice,
      boxQuantity: boxQuantity > 1 ? boxQuantity : product.boxQuantity,
      ifoodPrice,
    };

    setIsSaving(true);
    try {
      const ok = await saveProductFast(updatedProduct);
      if (ok) {
        toast.success(`Preços de "${product.name}" atualizados com sucesso!`);
        if (onSaved) onSaved(updatedProduct);
        onClose();
      } else {
        toast.error('Não foi possível sincronizar com o servidor.');
      }
    } catch {
      toast.error('Ocorreu um erro ao salvar os preços.');
    } finally {
      setIsSaving(false);
    }
  };

  if (!isOpen || !product) return null;

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-[120] flex items-center justify-center p-2 sm:p-4 overflow-hidden">
        {/* Backdrop escuro com blur */}
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          className="fixed inset-0 bg-black/60 backdrop-blur-sm"
        />

        {/* Janela Modal Compacta e Responsiva para todas as resoluções */}
        <motion.div
          initial={{ opacity: 0, scale: 0.96, y: 12 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.96, y: 12 }}
          transition={{ type: 'spring', damping: 25, stiffness: 350 }}
          className="relative w-full max-w-2xl bg-white rounded-3xl shadow-2xl overflow-hidden border border-zinc-200 z-10 flex flex-col max-h-[94vh] sm:max-h-[90vh]"
        >
          {/* Header Compacto (Fixo no topo) */}
          <div className="px-4 py-3 bg-zinc-50 border-b border-zinc-200/80 flex items-center justify-between shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-600 flex items-center justify-center shrink-0">
                <DollarSign className="w-4 h-4 stroke-[2.5]" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <h2 className="text-sm font-extrabold text-zinc-900 leading-none">
                    Editar Preços
                  </h2>
                  {product.code && (
                    <span className="text-[10px] font-bold px-1.5 py-0.2 rounded bg-zinc-200/80 text-zinc-700">
                      Cód. {product.code}
                    </span>
                  )}
                  {product.category && (
                    <span className="text-[10px] font-medium text-zinc-400 hidden sm:inline">
                      · {product.category}
                    </span>
                  )}
                </div>
                <p className="text-xs text-zinc-500 font-semibold truncate mt-0.5">
                  {product.name}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="w-7 h-7 rounded-full bg-zinc-200/70 hover:bg-zinc-200 text-zinc-600 flex items-center justify-center transition-colors shrink-0"
              title="Fechar (Esc)"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Formulário com Área Rolável Central */}
          <form onSubmit={handleSave} className="flex flex-col flex-1 min-h-0 overflow-hidden">
            <div className="flex-1 overflow-y-auto px-4 py-3 sm:px-5 sm:py-3.5 space-y-3 no-scrollbar">
              
              {/* Grid Principal: Preço de Custo & Preço de Venda */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-3">
                {/* Preço de Custo */}
                <div className="space-y-1">
                  <label className="text-[11px] font-extrabold text-zinc-600 uppercase tracking-wide flex items-center justify-between">
                    <span>Preço de Custo</span>
                    <span className="text-[10px] text-zinc-400 font-normal">por {product.unit || 'UN'}</span>
                  </label>
                  <div className="relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-zinc-400">
                      R$
                    </span>
                    <Input
                      type="text"
                      inputMode="decimal"
                      autoFocus
                      placeholder="0,00"
                      value={buyPriceInput}
                      onChange={(e) => setBuyPriceInput(formatCurrencyInput(e.target.value))}
                      className="h-9 sm:h-10 pl-9 rounded-xl bg-zinc-50 border-zinc-200 focus:bg-white focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500 text-sm font-bold text-zinc-900"
                    />
                  </div>

                  {/* Atalhos Rápidos de Margem */}
                  <div className="flex items-center gap-1 pt-0.5">
                    <span className="text-[9px] text-zinc-400 font-bold uppercase mr-0.5">Sugerir:</span>
                    {[20, 30, 40, 50].map((pct) => (
                      <button
                        key={pct}
                        type="button"
                        onClick={() => applyMarginPreset(pct)}
                        className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-zinc-100 hover:bg-amber-100 text-zinc-600 hover:text-amber-800 transition-colors"
                        title={`Preço de venda com +${pct}% sobre o custo`}
                      >
                        +{pct}%
                      </button>
                    ))}
                  </div>
                </div>

                {/* Preço de Venda */}
                <div className="space-y-1">
                  <label className="text-[11px] font-extrabold text-zinc-800 uppercase tracking-wide flex items-center justify-between">
                    <span>Preço de Venda *</span>
                    <span className="text-[10px] text-amber-700 font-bold bg-amber-50 px-1.5 py-0.2 rounded border border-amber-200/50">
                      {product.isWeighted ? 'Venda por KG' : `por ${product.unit || 'UN'}`}
                    </span>
                  </label>
                  <div className="relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-zinc-400">
                      R$
                    </span>
                    <Input
                      type="text"
                      inputMode="decimal"
                      required
                      placeholder="0,00"
                      value={sellPriceInput}
                      onChange={(e) => setSellPriceInput(formatCurrencyInput(e.target.value))}
                      className="h-9 sm:h-10 pl-9 rounded-xl bg-amber-50/40 border-amber-300 focus:bg-white focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500 text-sm font-extrabold text-zinc-900"
                    />
                  </div>
                  <p className="text-[10px] text-zinc-400">Preço padrão cobrado no balcão e no PDV.</p>
                </div>
              </div>

              {/* Banner de Lucro & Margem (Destaca Lucro Unitário E Lucro no Fardo com 12 un) */}
              <div
                className={`p-2.5 sm:p-3 rounded-2xl border transition-colors ${
                  metrics.profit > 0
                    ? 'bg-emerald-50/80 border-emerald-200/80 text-emerald-950'
                    : metrics.profit < 0
                    ? 'bg-red-50/80 border-red-200/80 text-red-950'
                    : 'bg-zinc-50 border-zinc-200 text-zinc-700'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <TrendingUp
                      className={`w-4 h-4 shrink-0 ${
                        metrics.profit > 0
                          ? 'text-emerald-600'
                          : metrics.profit < 0
                          ? 'text-red-600'
                          : 'text-zinc-400'
                      }`}
                    />
                    <div className="text-xs font-bold">
                      {metrics.profit > 0 ? (
                        <>
                          Lucro un: <strong className="font-extrabold text-emerald-700">+{formatCurrency(metrics.profit)}</strong>
                        </>
                      ) : metrics.profit < 0 ? (
                        <>
                          Prejuízo: <strong className="font-extrabold text-red-700">{formatCurrency(metrics.profit)}</strong>
                        </>
                      ) : (
                        'Margem zero'
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span
                      className={`text-xs font-black px-2 py-0.5 rounded-lg ${
                        metrics.profit > 0
                          ? 'bg-emerald-600 text-white shadow-xs'
                          : metrics.profit < 0
                          ? 'bg-red-600 text-white shadow-xs'
                          : 'bg-zinc-200 text-zinc-700'
                      }`}
                    >
                      {metrics.marginPct.toFixed(1)}% margem
                    </span>

                    {/* Destaque do Lucro com Fardo (ex: 12 un) já no banner principal */}
                    {metrics.hasBox && metrics.boxProfit !== 0 && (
                      <span className="text-[11px] font-extrabold px-2 py-0.5 rounded-lg bg-blue-100/90 text-blue-900 border border-blue-200">
                        {boxLabel} ({metrics.currentBoxQty} un):{' '}
                        <strong className={metrics.boxProfit > 0 ? 'text-emerald-800 font-black' : 'text-red-800 font-black'}>
                          +{formatCurrency(metrics.boxProfit)}
                        </strong>{' '}
                        ({metrics.boxMarginPct.toFixed(1)}%)
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* Seção de Promoção Compacta */}
              <div className="p-2.5 sm:p-3 rounded-2xl bg-zinc-50 border border-zinc-200/80 space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <Tag className="w-3.5 h-3.5 text-amber-600" />
                    <span className="text-xs font-extrabold text-zinc-800">
                      Preço Promocional
                    </span>
                  </div>
                  <label className="relative inline-flex items-center cursor-pointer">
                    <input
                      type="checkbox"
                      checked={promoActive}
                      onChange={(e) => setPromoActive(e.target.checked)}
                      className="sr-only peer"
                    />
                    <div className="w-8 h-4.5 bg-zinc-300 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-zinc-300 after:border after:rounded-full after:h-3.5 after:w-3.5 after:transition-all peer-checked:bg-amber-500"></div>
                    <span className="ml-1.5 text-xs font-bold text-zinc-700">
                      {promoActive ? 'Ativa' : 'Desativada'}
                    </span>
                  </label>
                </div>

                {promoActive && (
                  <div className="pt-2 border-t border-zinc-200/70 flex flex-col sm:flex-row items-stretch sm:items-center gap-2 animate-in fade-in duration-200">
                    <div className="relative flex-1">
                      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-zinc-400">
                        R$
                      </span>
                      <Input
                        type="text"
                        inputMode="decimal"
                        placeholder="0,00"
                        value={promoPriceInput}
                        onChange={(e) => setPromoPriceInput(formatCurrencyInput(e.target.value))}
                        className="h-9 pl-9 rounded-xl bg-white border-amber-300 text-xs font-extrabold text-amber-900"
                      />
                    </div>
                    {metrics.promo > 0 && (
                      <div className="flex items-center justify-between sm:justify-end gap-2 text-[11px] font-bold text-zinc-600 bg-amber-50 px-2.5 py-1.5 rounded-xl border border-amber-200/50">
                        <span>
                          Lucro:{' '}
                          <strong className={metrics.promoProfit >= 0 ? 'text-emerald-700' : 'text-red-700'}>
                            +{formatCurrency(metrics.promoProfit)}
                          </strong>{' '}
                          ({metrics.promoMarginPct.toFixed(1)}%)
                        </span>
                        {metrics.discountPct > 0 && (
                          <span className="text-amber-800 bg-amber-200/70 px-1.5 py-0.2 rounded font-extrabold">
                            -{metrics.discountPct.toFixed(0)}% desc.
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Seção Recolhível: Mais Preços em Grid de 2 Colunas */}
              <div className="rounded-2xl border border-zinc-200 overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowAdvanced(!showAdvanced)}
                  className="w-full px-3.5 py-2.5 bg-zinc-50/90 hover:bg-zinc-100 flex items-center justify-between text-left transition-colors"
                >
                  <div className="flex items-center gap-2">
                    <Package className="w-3.5 h-3.5 text-zinc-500" />
                    <span className="text-xs font-extrabold text-zinc-800">
                      Mais Preços (Atacado, Fardo/Caixa, iFood)
                    </span>
                    {(parseCurrency(wholesalePriceInput) > 0 ||
                      parseCurrency(boxPriceInput) > 0 ||
                      parseCurrency(ifoodPriceInput) > 0) && (
                      <span className="w-2 h-2 rounded-full bg-amber-500" title="Possui opções ativas" />
                    )}
                  </div>
                  {showAdvanced ? (
                    <ChevronUp className="w-4 h-4 text-zinc-500" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-zinc-500" />
                  )}
                </button>

                {showAdvanced && (
                  <div className="p-3 sm:p-4 bg-white border-t border-zinc-100 animate-in fade-in duration-200">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      
                      {/* Coluna 1: Atacado Unitário */}
                      <div className="p-2.5 rounded-2xl bg-zinc-50/70 border border-zinc-200/80 space-y-1.5">
                        <label className="text-[11px] font-bold text-zinc-700 uppercase flex items-center justify-between">
                          <span>Preço Atacado</span>
                          <span className="text-[10px] text-zinc-400 font-normal">unitário</span>
                        </label>
                        <div className="flex items-center gap-1.5">
                          <div className="relative flex-1">
                            <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs font-bold text-zinc-400">
                              R$
                            </span>
                            <Input
                              type="text"
                              inputMode="decimal"
                              placeholder="0,00"
                              value={wholesalePriceInput}
                              onChange={(e) => setWholesalePriceInput(formatCurrencyInput(e.target.value))}
                              className="h-8 pl-8 rounded-lg bg-white border-zinc-200 text-xs font-bold"
                            />
                          </div>
                          <span className="text-[10px] text-zinc-400 whitespace-nowrap">a partir de</span>
                          <Input
                            type="number"
                            min="1"
                            placeholder="Qtd"
                            value={wholesaleMinQtyInput}
                            onChange={(e) => setWholesaleMinQtyInput(e.target.value)}
                            className="h-8 w-12 text-center rounded-lg bg-white border-zinc-200 text-xs font-bold"
                          />
                          <span className="text-[10px] text-zinc-400">un</span>
                        </div>

                        {metrics.hasWholesale && (
                          <div className="flex items-center justify-between text-[10px] font-semibold text-zinc-600 bg-white p-1.5 rounded-lg border border-zinc-200/60">
                            <span>
                              Lucro:{' '}
                              <strong className={metrics.wholesaleProfit >= 0 ? 'text-emerald-700' : 'text-red-700'}>
                                +{formatCurrency(metrics.wholesaleProfit)}
                              </strong>/un
                              {metrics.wholesaleMin > 1 && (
                                <span className="text-zinc-500 font-normal"> · Total {metrics.wholesaleMin} un: <strong className="font-bold text-zinc-800">+{formatCurrency(metrics.wholesaleBatchProfit)}</strong></span>
                              )}
                            </span>
                            <span className="font-bold text-zinc-700">{metrics.wholesaleMarginPct.toFixed(1)}%</span>
                          </div>
                        )}
                      </div>

                      {/* Coluna 2: Fardo / Caixa Fechado (com cálculo explícito do lucro no fardo) */}
                      <div className="p-2.5 rounded-2xl bg-zinc-50/70 border border-zinc-200/80 space-y-1.5">
                        <div className="flex items-center justify-between">
                          <label className="text-[11px] font-bold text-zinc-700 uppercase flex items-center gap-1">
                            <span>Preço {boxLabel} Fechado</span>
                          </label>
                          <div className="flex items-center gap-1">
                            <span className="text-[10px] text-zinc-500 font-semibold">Qtd:</span>
                            <input
                              type="number"
                              min="2"
                              value={boxQtyInput}
                              onChange={(e) => setBoxQtyInput(e.target.value)}
                              className="w-11 h-6 text-center text-xs font-black text-blue-700 bg-blue-50 border border-blue-200 rounded-md outline-none"
                              title="Quantidade de unidades por fardo"
                            />
                            <span className="text-[10px] text-zinc-500 font-semibold">un</span>
                          </div>
                        </div>

                        <div className="relative">
                          <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs font-bold text-zinc-400">
                            R$
                          </span>
                          <Input
                            type="text"
                            inputMode="decimal"
                            placeholder="0,00"
                            value={boxPriceInput}
                            onChange={(e) => setBoxPriceInput(formatCurrencyInput(e.target.value))}
                            className="h-8 pl-8 rounded-lg bg-white border-zinc-200 text-xs font-black text-zinc-900"
                          />
                        </div>

                        {/* Card destacado com o Lucro no Fardo com 12 unidades */}
                        {metrics.hasBox && (
                          <div className={`p-2 rounded-xl text-[10px] border ${
                            metrics.boxProfit > 0
                              ? 'bg-emerald-50 border-emerald-200/90 text-emerald-950'
                              : metrics.boxProfit < 0
                              ? 'bg-red-50 border-red-200/90 text-red-950'
                              : 'bg-zinc-100 border-zinc-200 text-zinc-700'
                          }`}>
                            <div className="flex items-center justify-between font-bold">
                              <span>Lucro no {boxLabel.toLowerCase()} ({metrics.currentBoxQty} un):</span>
                              <span className={`font-black text-[11px] ${metrics.boxProfit >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>
                                {metrics.boxProfit >= 0 ? `+${formatCurrency(metrics.boxProfit)}` : formatCurrency(metrics.boxProfit)}
                              </span>
                            </div>
                            <div className="flex items-center justify-between text-[9px] text-zinc-600 mt-0.5">
                              <span>Custo {formatCurrency(metrics.boxCost)} ({formatCurrency(metrics.boxUnitSell)}/un)</span>
                              <span className="font-extrabold bg-white px-1 rounded border border-zinc-200/50">
                                {metrics.boxMarginPct.toFixed(1)}% margem
                              </span>
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Coluna 3: Atacarejo */}
                      <div className="p-2.5 rounded-2xl bg-zinc-50/70 border border-zinc-200/80 space-y-1.5">
                        <label className="text-[11px] font-bold text-zinc-700 uppercase flex items-center justify-between">
                          <span>Preço Atacarejo</span>
                          <span className="text-[10px] text-zinc-400 font-normal">intermediário</span>
                        </label>
                        <div className="flex items-center gap-1.5">
                          <div className="relative flex-1">
                            <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs font-bold text-zinc-400">
                              R$
                            </span>
                            <Input
                              type="text"
                              inputMode="decimal"
                              placeholder="0,00"
                              value={atacarejoPriceInput}
                              onChange={(e) => setAtacarejoPriceInput(formatCurrencyInput(e.target.value))}
                              className="h-8 pl-8 rounded-lg bg-white border-zinc-200 text-xs font-bold"
                            />
                          </div>
                          <span className="text-[10px] text-zinc-400 whitespace-nowrap">a partir de</span>
                          <Input
                            type="number"
                            min="1"
                            placeholder="Qtd"
                            value={atacarejoMinQtyInput}
                            onChange={(e) => setAtacarejoMinQtyInput(e.target.value)}
                            className="h-8 w-12 text-center rounded-lg bg-white border-zinc-200 text-xs font-bold"
                          />
                          <span className="text-[10px] text-zinc-400">un</span>
                        </div>
                        {metrics.hasAtacarejo && (
                          <div className="text-[10px] text-zinc-500 bg-white p-1 rounded border border-zinc-200/50">
                            Lucro: <strong className="text-emerald-700">+{formatCurrency(metrics.atacarejoProfit)}/un</strong> ({metrics.atacarejoMarginPct.toFixed(1)}%)
                          </div>
                        )}
                      </div>

                      {/* Coluna 4: iFood */}
                      <div className="p-2.5 rounded-2xl bg-zinc-50/70 border border-zinc-200/80 space-y-1.5">
                        <div className="flex items-center justify-between">
                          <label className="text-[11px] font-bold text-zinc-700 uppercase">
                            <span>Preço iFood</span>
                          </label>
                          <button
                            type="button"
                            onClick={applyIFoodSuggestion}
                            className="text-[10px] text-red-600 font-bold hover:underline flex items-center gap-1"
                          >
                            <Calculator className="w-3 h-3" /> Sugerir (+26,5%)
                          </button>
                        </div>
                        <div className="relative">
                          <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs font-bold text-zinc-400">
                            R$
                          </span>
                          <Input
                            type="text"
                            inputMode="decimal"
                            placeholder="0,00"
                            value={ifoodPriceInput}
                            onChange={(e) => setIfoodPriceInput(formatCurrencyInput(e.target.value))}
                            className="h-8 pl-8 rounded-lg bg-red-50/30 border-red-200 text-xs font-bold text-red-950 focus:border-red-400"
                          />
                        </div>
                        {metrics.hasIfood && (
                          <div className="text-[10px] text-zinc-500 bg-white p-1 rounded border border-zinc-200/50">
                            Líquido: {formatCurrency(metrics.ifoodNet)} · Lucro: <strong className={metrics.ifoodProfit >= 0 ? 'text-emerald-700' : 'text-red-700'}>+{formatCurrency(metrics.ifoodProfit)}</strong> ({metrics.ifoodMarginPct.toFixed(1)}%)
                          </div>
                        )}
                      </div>

                    </div>
                  </div>
                )}
              </div>

            </div>

            {/* Footer Fixo: Sempre Visível em Qualquer Resolução */}
            <div className="px-4 py-3 bg-zinc-50/95 border-t border-zinc-200/90 flex items-center justify-between shrink-0 gap-2">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  navigate(`/painel/produtos/editar/${product.id}`);
                }}
                className="text-xs text-zinc-500 hover:text-amber-700 font-bold inline-flex items-center gap-1 transition-colors"
                title="Abrir página completa com estoque, foto e cadastro"
              >
                <span>Edição completa</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </button>

              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={onClose}
                  disabled={isSaving}
                  className="h-9 sm:h-10 px-4 rounded-xl border-zinc-200 text-zinc-700 hover:bg-zinc-100 font-bold text-xs"
                >
                  Cancelar
                </Button>
                <Button
                  type="submit"
                  disabled={isSaving}
                  className="h-9 sm:h-10 px-5 rounded-xl bg-zinc-900 hover:bg-black text-white font-extrabold text-xs shadow-sm flex items-center gap-1.5 transition-all"
                >
                  {isSaving ? (
                    <>
                      <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                      Salvando...
                    </>
                  ) : (
                    <>
                      <Check className="w-4 h-4 text-amber-400 stroke-[3]" />
                      Salvar Preços
                    </>
                  )}
                </Button>
              </div>
            </div>
          </form>
        </motion.div>
      </div>
    </AnimatePresence>
  );
}
