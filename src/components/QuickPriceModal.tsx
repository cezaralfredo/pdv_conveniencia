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
  AlertCircle,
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

  // Price inputs state (strings formatted in BRL: "10,50")
  const [buyPriceInput, setBuyPriceInput] = useState('');
  const [sellPriceInput, setSellPriceInput] = useState('');
  const [promoPriceInput, setPromoPriceInput] = useState('');
  const [promoActive, setPromoActive] = useState(false);

  // Advanced / extra prices
  const [wholesalePriceInput, setWholesalePriceInput] = useState('');
  const [wholesaleMinQtyInput, setWholesaleMinQtyInput] = useState('');
  const [atacarejoPriceInput, setAtacarejoPriceInput] = useState('');
  const [atacarejoMinQtyInput, setAtacarejoMinQtyInput] = useState('');
  const [boxPriceInput, setBoxPriceInput] = useState('');
  const [ifoodPriceInput, setIfoodPriceInput] = useState('');

  const [showAdvanced, setShowAdvanced] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  // Initialize state when product changes or modal opens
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
        : ''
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

    setIfoodPriceInput(
      product.ifoodPrice && product.ifoodPrice > 0
        ? product.ifoodPrice.toFixed(2).replace('.', ',')
        : ''
    );

    // Auto-expand advanced section if product already has wholesale, box, or ifood
    const hasExistingAdvanced =
      (product.wholesalePrice && product.wholesalePrice > 0) ||
      (product.boxPrice && product.boxPrice > 0) ||
      (product.ifoodPrice && product.ifoodPrice > 0) ||
      (product.atacarejoPrice && product.atacarejoPrice > 0);
    setShowAdvanced(!!hasExistingAdvanced);
  }, [product, isOpen]);

  // Close on Escape key
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOpen) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  // Calculations for real-time margin & profit
  const metrics = useMemo(() => {
    const cost = parseCurrency(buyPriceInput);
    const sell = parseCurrency(sellPriceInput);
    const promo = promoActive ? parseCurrency(promoPriceInput) : 0;

    const profit = sell - cost;
    const marginPct = sell > 0 ? (profit / sell) * 100 : 0;
    const markupPct = cost > 0 ? (profit / cost) * 100 : 0;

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
    };
  }, [buyPriceInput, sellPriceInput, promoPriceInput, promoActive]);

  // Quick margin preset handler (e.g. +30% on cost)
  const applyMarginPreset = (percentage: number) => {
    const cost = parseCurrency(buyPriceInput);
    if (!cost || cost <= 0) {
      toast.warning('Informe o preço de custo para aplicar a margem.');
      return;
    }
    const newSell = cost * (1 + percentage / 100);
    setSellPriceInput(newSell.toFixed(2).replace('.', ','));
  };

  // iFood 26.5% commission markup helper
  const applyIFoodSuggestion = () => {
    const base = parseCurrency(sellPriceInput) || parseCurrency(buyPriceInput);
    if (!base || base <= 0) {
      toast.warning('Informe o preço de venda ou custo primeiro.');
      return;
    }
    const suggested = base / (1 - 0.265);
    setIfoodPriceInput(suggested.toFixed(2).replace('.', ','));
  };

  // Save handler
  const handleSave = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!product) return;

    // Permissions check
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

  const boxLabel =
    product.boxType === 'caixa'
      ? 'Caixa'
      : product.boxType === 'maço'
      ? 'Maço'
      : 'Fardo';
  const boxQty = product.boxQuantity && product.boxQuantity > 1 ? product.boxQuantity : 0;

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-[120] flex items-center justify-center p-3 sm:p-5 overflow-y-auto">
        {/* Backdrop */}
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          className="fixed inset-0 bg-black/60 backdrop-blur-sm"
        />

        {/* Modal Window */}
        <motion.div
          initial={{ opacity: 0, scale: 0.95, y: 15 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 15 }}
          transition={{ type: 'spring', damping: 25, stiffness: 350 }}
          className="relative w-full max-w-lg bg-white rounded-3xl shadow-2xl overflow-hidden border border-zinc-200 z-10 my-auto flex flex-col max-h-[92vh]"
        >
          {/* Header */}
          <div className="px-5 py-4 bg-zinc-50 border-b border-zinc-200/80 flex items-center justify-between shrink-0">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-amber-600 flex items-center justify-center shrink-0">
                <DollarSign className="w-5 h-5 stroke-[2.5]" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h2 className="text-base font-extrabold text-zinc-900 leading-tight">
                    Editar Preços
                  </h2>
                  {product.code && (
                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-zinc-200 text-zinc-700">
                      Cód. {product.code}
                    </span>
                  )}
                </div>
                <p className="text-xs text-zinc-500 font-medium truncate mt-0.5">
                  {product.name}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="w-8 h-8 rounded-full bg-zinc-200/70 hover:bg-zinc-200 text-zinc-600 flex items-center justify-center transition-colors shrink-0"
              title="Fechar (Esc)"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Form Scrollable Content */}
          <form onSubmit={handleSave} className="overflow-y-auto p-5 space-y-4 no-scrollbar">
            {/* Primary Pricing Grid: Custo & Venda */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {/* Preço de Custo */}
              <div className="space-y-1.5">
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
                    className="h-11 pl-9 rounded-xl bg-zinc-50 border-zinc-200 focus:bg-white focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500 text-sm font-bold text-zinc-900"
                  />
                </div>

                {/* Quick Markup Presets */}
                <div className="flex items-center gap-1 pt-0.5">
                  <span className="text-[10px] text-zinc-400 font-semibold mr-0.5">Sugerir:</span>
                  {[20, 30, 40, 50].map((pct) => (
                    <button
                      key={pct}
                      type="button"
                      onClick={() => applyMarginPreset(pct)}
                      className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-zinc-100 hover:bg-amber-100 text-zinc-600 hover:text-amber-800 transition-colors"
                      title={`Definir venda com +${pct}% sobre o custo`}
                    >
                      +{pct}%
                    </button>
                  ))}
                </div>
              </div>

              {/* Preço de Venda */}
              <div className="space-y-1.5">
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
                    className="h-11 pl-9 rounded-xl bg-amber-50/40 border-amber-200 focus:bg-white focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500 text-sm font-extrabold text-zinc-900"
                  />
                </div>
                <p className="text-[10px] text-zinc-400">Preço padrão cobrado no PDV.</p>
              </div>
            </div>

            {/* Real-Time Profit & Margin Feedback Banner */}
            <div
              className={`p-3 rounded-2xl border transition-colors ${
                metrics.profit > 0
                  ? 'bg-emerald-50/70 border-emerald-200/70 text-emerald-950'
                  : metrics.profit < 0
                  ? 'bg-red-50/70 border-red-200/70 text-red-950'
                  : 'bg-zinc-50 border-zinc-200 text-zinc-700'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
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
                  <div>
                    <span className="text-xs font-bold block">
                      {metrics.profit > 0 ? (
                        <>Lucro: <strong className="font-extrabold text-emerald-700">+{formatCurrency(metrics.profit)}</strong> por {product.unit || 'un'}</>
                      ) : metrics.profit < 0 ? (
                        <>Prejuízo: <strong className="font-extrabold text-red-700">{formatCurrency(metrics.profit)}</strong> por {product.unit || 'un'}</>
                      ) : (
                        'Margem zero (Preço igual ao custo)'
                      )}
                    </span>
                  </div>
                </div>

                <div className="text-right shrink-0">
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
                </div>
              </div>
            </div>

            {/* Promo Section */}
            <div className="p-3.5 rounded-2xl bg-zinc-50/90 border border-zinc-200/90 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Tag className="w-4 h-4 text-amber-600" />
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
                  <div className="w-9 h-5 bg-zinc-300 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-zinc-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-amber-500"></div>
                  <span className="ml-2 text-xs font-bold text-zinc-700">
                    {promoActive ? 'Ativa' : 'Desativada'}
                  </span>
                </label>
              </div>

              {promoActive && (
                <div className="pt-2 border-t border-zinc-200 space-y-2 animate-in fade-in duration-200">
                  <div className="flex items-center gap-3">
                    <span className="text-xs text-zinc-600 font-semibold w-28 shrink-0">
                      Valor Promo (R$):
                    </span>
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
                        className="h-9 pl-9 rounded-xl bg-white border-amber-300 focus:ring-2 focus:ring-amber-500/20 text-sm font-extrabold text-amber-900"
                      />
                    </div>
                  </div>

                  {metrics.promo > 0 && (
                    <div className="flex items-center justify-between text-[11px] font-semibold text-zinc-600 px-1">
                      <span>
                        Lucro promo:{' '}
                        <strong className={metrics.promoProfit >= 0 ? 'text-emerald-700' : 'text-red-700'}>
                          {formatCurrency(metrics.promoProfit)}
                        </strong>{' '}
                        ({metrics.promoMarginPct.toFixed(1)}%)
                      </span>
                      {metrics.discountPct > 0 && (
                        <span className="text-amber-700 font-bold bg-amber-100/80 px-1.5 py-0.5 rounded">
                          -{metrics.discountPct.toFixed(0)}% desc.
                        </span>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Accordion: Mais Preços (Atacado, Fardo, Caixa, iFood) */}
            <div className="rounded-2xl border border-zinc-200 overflow-hidden">
              <button
                type="button"
                onClick={() => setShowAdvanced(!showAdvanced)}
                className="w-full px-4 py-3 bg-zinc-50/80 hover:bg-zinc-100/80 flex items-center justify-between text-left transition-colors"
              >
                <div className="flex items-center gap-2">
                  <Package className="w-4 h-4 text-zinc-500" />
                  <span className="text-xs font-extrabold text-zinc-800">
                    Mais Preços (Atacado, Fardo/Caixa, iFood)
                  </span>
                  {(parseCurrency(wholesalePriceInput) > 0 ||
                    parseCurrency(boxPriceInput) > 0 ||
                    parseCurrency(ifoodPriceInput) > 0) && (
                    <span className="w-2 h-2 rounded-full bg-amber-500" title="Possui preços extras configurados" />
                  )}
                </div>
                {showAdvanced ? (
                  <ChevronUp className="w-4 h-4 text-zinc-500" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-zinc-500" />
                )}
              </button>

              {showAdvanced && (
                <div className="p-4 space-y-3.5 bg-white border-t border-zinc-100 animate-in fade-in duration-200">
                  {/* Atacado */}
                  <div className="space-y-1">
                    <label className="text-[11px] font-bold text-zinc-600 uppercase flex items-center justify-between">
                      <span>Preço Atacado</span>
                      <span className="text-[10px] text-zinc-400 font-normal">por unidade</span>
                    </label>
                    <div className="flex items-center gap-2">
                      <div className="relative flex-1">
                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-zinc-400">
                          R$
                        </span>
                        <Input
                          type="text"
                          inputMode="decimal"
                          placeholder="0,00"
                          value={wholesalePriceInput}
                          onChange={(e) => setWholesalePriceInput(formatCurrencyInput(e.target.value))}
                          className="h-9 pl-9 rounded-xl bg-zinc-50 border-zinc-200 text-xs font-bold"
                        />
                      </div>
                      <span className="text-xs text-zinc-400 whitespace-nowrap">a partir de</span>
                      <Input
                        type="number"
                        min="1"
                        placeholder="Qtd"
                        value={wholesaleMinQtyInput}
                        onChange={(e) => setWholesaleMinQtyInput(e.target.value)}
                        className="h-9 w-16 text-center rounded-xl bg-zinc-50 border-zinc-200 text-xs font-bold"
                      />
                      <span className="text-xs text-zinc-400">un</span>
                    </div>
                  </div>

                  {/* Atacarejo */}
                  <div className="space-y-1">
                    <label className="text-[11px] font-bold text-zinc-600 uppercase flex items-center justify-between">
                      <span>Preço Atacarejo</span>
                      <span className="text-[10px] text-zinc-400 font-normal">faixa intermediária</span>
                    </label>
                    <div className="flex items-center gap-2">
                      <div className="relative flex-1">
                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-zinc-400">
                          R$
                        </span>
                        <Input
                          type="text"
                          inputMode="decimal"
                          placeholder="0,00"
                          value={atacarejoPriceInput}
                          onChange={(e) => setAtacarejoPriceInput(formatCurrencyInput(e.target.value))}
                          className="h-9 pl-9 rounded-xl bg-zinc-50 border-zinc-200 text-xs font-bold"
                        />
                      </div>
                      <span className="text-xs text-zinc-400 whitespace-nowrap">a partir de</span>
                      <Input
                        type="number"
                        min="1"
                        placeholder="Qtd"
                        value={atacarejoMinQtyInput}
                        onChange={(e) => setAtacarejoMinQtyInput(e.target.value)}
                        className="h-9 w-16 text-center rounded-xl bg-zinc-50 border-zinc-200 text-xs font-bold"
                      />
                      <span className="text-xs text-zinc-400">un</span>
                    </div>
                  </div>

                  {/* Caixa / Fardo */}
                  <div className="space-y-1">
                    <label className="text-[11px] font-bold text-zinc-600 uppercase flex items-center justify-between">
                      <span>Preço {boxLabel} Fechado</span>
                      {boxQty > 1 && (
                        <span className="text-[10px] font-bold text-blue-700 bg-blue-50 px-1.5 py-0.5 rounded">
                          {boxQty} unidades por {boxLabel.toLowerCase()}
                        </span>
                      )}
                    </label>
                    <div className="relative">
                      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-zinc-400">
                        R$
                      </span>
                      <Input
                        type="text"
                        inputMode="decimal"
                        placeholder="0,00"
                        value={boxPriceInput}
                        onChange={(e) => setBoxPriceInput(formatCurrencyInput(e.target.value))}
                        className="h-9 pl-9 rounded-xl bg-zinc-50 border-zinc-200 text-xs font-bold"
                      />
                    </div>
                    {boxQty > 1 && parseCurrency(boxPriceInput) > 0 && (
                      <p className="text-[10px] text-zinc-500 font-medium">
                        Equivale a{' '}
                        <strong className="text-zinc-800 font-bold">
                          {formatCurrency(parseCurrency(boxPriceInput) / boxQty)}
                        </strong>{' '}
                        por unidade.
                      </p>
                    )}
                  </div>

                  {/* iFood */}
                  <div className="space-y-1">
                    <label className="text-[11px] font-bold text-zinc-600 uppercase flex items-center justify-between">
                      <span>Preço iFood</span>
                      <button
                        type="button"
                        onClick={applyIFoodSuggestion}
                        className="text-[10px] text-red-600 font-bold hover:underline flex items-center gap-1"
                      >
                        <Calculator className="w-3 h-3" /> Sugerir (+26,5%)
                      </button>
                    </label>
                    <div className="relative">
                      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-zinc-400">
                        R$
                      </span>
                      <Input
                        type="text"
                        inputMode="decimal"
                        placeholder="0,00"
                        value={ifoodPriceInput}
                        onChange={(e) => setIfoodPriceInput(formatCurrencyInput(e.target.value))}
                        className="h-9 pl-9 rounded-xl bg-red-50/40 border-red-200 text-xs font-bold text-red-950 focus:border-red-400"
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Link to Full Product Editor */}
            <div className="pt-1 flex items-center justify-between text-xs text-zinc-500">
              <span>Precisa alterar estoque, foto ou dados?</span>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  navigate(`/painel/produtos/editar/${product.id}`);
                }}
                className="text-zinc-800 hover:text-amber-600 font-bold inline-flex items-center gap-1 underline underline-offset-2 transition-colors"
              >
                Editar página inteira <ExternalLink className="w-3 h-3" />
              </button>
            </div>

            {/* Footer Buttons */}
            <div className="pt-3 border-t border-zinc-100 flex items-center justify-end gap-2.5">
              <Button
                type="button"
                variant="outline"
                onClick={onClose}
                disabled={isSaving}
                className="h-11 px-5 rounded-xl border-zinc-200 text-zinc-700 hover:bg-zinc-100 font-bold"
              >
                Cancelar
              </Button>
              <Button
                type="submit"
                disabled={isSaving}
                className="h-11 px-6 rounded-xl bg-zinc-900 hover:bg-black text-white font-extrabold shadow-sm transition-all flex items-center gap-2"
              >
                {isSaving ? (
                  <>
                    <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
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
          </form>
        </motion.div>
      </div>
    </AnimatePresence>
  );
}
