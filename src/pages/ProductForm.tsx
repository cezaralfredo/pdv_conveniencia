import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
  getProducts, saveProduct, Product, getCategories, getUnits, Category, Unit
} from '@/store/data';
import { useDataSync } from '@/hooks/useDataSync';
import { formatCurrency, parseCurrency, formatCurrencyInput } from '@/lib/utils';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import {
  ChevronLeft, Package, Upload, Plus, Minus, Trash2
} from 'lucide-react';

const STEPS = [
  { id: 'cadastro', label: 'Cadastro', num: 1, color: 'blue' },
  { id: 'embalagens', label: 'Embalagens', num: 2, color: 'blue' },
  { id: 'entrada', label: 'Entrada', num: 3, color: 'green' },
  { id: 'precos', label: 'Preços', num: 4, color: 'orange' },
  { id: 'info', label: 'Informações', num: 5, color: 'purple' },
];

export default function ProductForm() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const isEdit = !!id;

  const [products, setProducts] = useState<Product[]>(getProducts());
  const [categories, setCategories] = useState<Category[]>(getCategories());
  const [units, setUnits] = useState<Unit[]>(getUnits());

  useDataSync(['productsUpdated'], useCallback(() => {
    setProducts(getProducts());
    setCategories(getCategories());
    setUnits(getUnits());
  }, []));

  const existingProduct = useMemo(() => (id ? products.find(p => p.id === id) : null), [id, products]);

  // --- Cadastro ---
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [barcode, setBarcode] = useState('');
  const [category, setCategory] = useState('');
  const [unit, setUnit] = useState('');
  const [description, setDescription] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [isUploadingImage, setIsUploadingImage] = useState(false);
  const imageInputRef = useRef<HTMLInputElement>(null);

  // --- Embalagens ---
  const [isWeighted, setIsWeighted] = useState(false);
  const [pricePerKg, setPricePerKg] = useState('');
  const [packageWeightGrams, setPackageWeightGrams] = useState('');
  const [boxType, setBoxType] = useState<'fardo' | 'caixa' | 'maço'>('fardo');
  const [boxQuantity, setBoxQuantity] = useState('12');

  // --- Entrada de Estoque ---
  const [entryType, setEntryType] = useState<'unidade' | 'fardo' | 'caixa'>('fardo');
  const [entryQty, setEntryQty] = useState('1');
  const [entryUnitsPerPkg, setEntryUnitsPerPkg] = useState('');
  const [entryTotalCost, setEntryTotalCost] = useState('');
  const [entrySupplier, setEntrySupplier] = useState('');
  const [entryDate, setEntryDate] = useState(new Date().toISOString().split('T')[0]);
  const [currentStock, setCurrentStock] = useState(0);
  const [purchaseHistory, setPurchaseHistory] = useState<any[]>([]);

  // --- Preços ---
  const [buyPriceInput, setBuyPriceInput] = useState('');
  const [sellPriceInput, setSellPriceInput] = useState('');
  const [wholesalePriceInput, setWholesalePriceInput] = useState('');
  const [wholesaleMinQtyInput, setWholesaleMinQtyInput] = useState('');
  const [atacarejoPriceInput, setAtacarejoPriceInput] = useState('');
  const [atacarejoMinQtyInput, setAtacarejoMinQtyInput] = useState('');
  const [boxPriceInput, setBoxPriceInput] = useState('');
  const [wholesaleBoxPriceInput, setWholesaleBoxPriceInput] = useState('');
  const [repricePriceInput, setRepricePriceInput] = useState('');
  const [ifoodPriceInput, setIfoodPriceInput] = useState('');
  const [promoPriceInput, setPromoPriceInput] = useState('');
  const [promoActive, setPromoActive] = useState(false);

  const [isSaving, setIsSaving] = useState(false);
  const [activeStep, setActiveStep] = useState('cadastro');

  const secRefs = {
    cadastro: useRef<HTMLDivElement>(null),
    embalagens: useRef<HTMLDivElement>(null),
    entrada: useRef<HTMLDivElement>(null),
    precos: useRef<HTMLDivElement>(null),
    info: useRef<HTMLDivElement>(null),
  };

  // Populate form when editing
  useEffect(() => {
    if (!existingProduct) return;
    const p = existingProduct;
    setName(p.name || '');
    setCode(p.code ? String(p.code) : '');
    setBarcode(p.barcode || '');
    setCategory(p.category || '');
    setUnit(p.unit || '');
    setDescription(p.description || '');
    setImageUrl(p.imageUrl || '');
    setIsWeighted(!!p.isWeighted);
    setPricePerKg(p.pricePerKg ? p.pricePerKg.toFixed(2).replace('.', ',') : '');
    setPackageWeightGrams(p.packageWeightGrams ? String(p.packageWeightGrams) : '');
    setBoxType(p.boxType || 'fardo');
    setBoxQuantity(p.boxQuantity ? String(p.boxQuantity) : '12');
    setCurrentStock(p.stock || 0);
    setPurchaseHistory(p.purchaseHistory || []);
    setEntryUnitsPerPkg(p.boxQuantity ? String(p.boxQuantity) : '');
    setBuyPriceInput(p.buyPrice ? p.buyPrice.toFixed(2).replace('.', ',') : '');
    setSellPriceInput(p.sellPrice ? p.sellPrice.toFixed(2).replace('.', ',') : '');
    setWholesalePriceInput(p.wholesalePrice ? p.wholesalePrice.toFixed(2).replace('.', ',') : '');
    setWholesaleMinQtyInput(p.wholesaleMinQty ? String(p.wholesaleMinQty) : '');
    setAtacarejoPriceInput(p.atacarejoPrice ? p.atacarejoPrice.toFixed(2).replace('.', ',') : '');
    setAtacarejoMinQtyInput(p.atacarejoMinQty ? String(p.atacarejoMinQty) : '');
    setBoxPriceInput(p.boxPrice ? p.boxPrice.toFixed(2).replace('.', ',') : '');
    setWholesaleBoxPriceInput(p.wholesaleBoxPrice ? p.wholesaleBoxPrice.toFixed(2).replace('.', ',') : '');
    setRepricePriceInput(p.repricePrice ? p.repricePrice.toFixed(2).replace('.', ',') : '');
    setIfoodPriceInput(p.ifoodPrice ? p.ifoodPrice.toFixed(2).replace('.', ',') : '');
    setPromoPriceInput(p.promoPrice ? p.promoPrice.toFixed(2).replace('.', ',') : '');
    setPromoActive(!!p.promoActive);
  }, [existingProduct]);

  // --- Derived price calculations ---
  const buyPrice = parseCurrency(buyPriceInput) || 0;
  const sellPrice = parseCurrency(sellPriceInput) || 0;
  const wholesalePrice = parseCurrency(wholesalePriceInput) || 0;
  const atacarejoPrice = parseCurrency(atacarejoPriceInput) || 0;
  const boxPrice = parseCurrency(boxPriceInput) || 0;
  const boxQty = parseInt(boxQuantity) || 1;

  const sellProfit = sellPrice - buyPrice;
  const sellMargin = sellPrice > 0 ? (sellProfit / sellPrice) * 100 : 0;
  const wholesaleProfit = wholesalePrice - buyPrice;
  const wholesaleMargin = wholesalePrice > 0 ? (wholesaleProfit / wholesalePrice) * 100 : 0;
  const boxUnitPrice = boxQty > 0 ? boxPrice / boxQty : 0;
  const boxUnitProfit = boxUnitPrice - buyPrice;
  const boxMargin = boxUnitPrice > 0 ? (boxUnitProfit / boxUnitPrice) * 100 : 0;

  // --- Entry calculations ---
  const entryTotalUnits = entryType === 'unidade'
    ? (parseFloat(entryQty) || 0)
    : (parseFloat(entryQty) || 0) * (parseFloat(entryUnitsPerPkg) || 0);
  const entryTotalCostVal = parseCurrency(entryTotalCost) || 0;
  const entryUnitCost = entryTotalUnits > 0 && entryTotalCostVal > 0 ? entryTotalCostVal / entryTotalUnits : 0;

  const handleAddStock = () => {
    if (entryTotalUnits <= 0 || entryTotalCostVal <= 0) {
      toast.warning('Preencha a quantidade e o custo total.');
      return;
    }
    const record = {
      id: Date.now().toString(),
      date: entryDate,
      supplier: entrySupplier || 'Fornecedor não informado',
      quantity: entryTotalUnits,
      totalValue: entryTotalCostVal,
      unitCost: entryUnitCost,
    };
    setCurrentStock(prev => prev + entryTotalUnits);
    setPurchaseHistory(prev => [record, ...prev]);
    setBuyPriceInput(entryUnitCost.toFixed(2).replace('.', ','));
    setEntryQty('1');
    setEntryTotalCost('');
    setEntrySupplier('');
    toast.success(`+${entryTotalUnits} UN adicionadas. Custo unitário: ${formatCurrency(entryUnitCost)}`);
  };

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsUploadingImage(true);
    const reader = new FileReader();
    reader.onload = (ev) => {
      const src = ev.target?.result as string;
      const img = new window.Image();
      img.onload = async () => {
        const MAX = 800;
        const scale = Math.min(1, MAX / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
        try {
          const res = await fetch('/api/upload-image', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ image: dataUrl }),
          });
          if (res.ok) {
            const { url } = await res.json();
            setImageUrl(url);
          } else {
            setImageUrl(dataUrl);
          }
        } catch {
          setImageUrl(dataUrl);
        } finally {
          setIsUploadingImage(false);
        }
      };
      img.src = src;
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleSave = async () => {
    if (!name.trim()) { toast.warning('Informe o nome do produto.'); return; }
    if (!buyPriceInput) { toast.warning('Informe o preço de custo.'); return; }
    if (!sellPriceInput) { toast.warning('Informe o preço de venda.'); return; }
    setIsSaving(true);

    const product: Product = {
      id: existingProduct?.id || Date.now().toString(),
      code: existingProduct?.code,
      name: name.trim(),
      description: description.trim() || undefined,
      category,
      unit,
      buyPrice: parseCurrency(buyPriceInput),
      sellPrice: parseCurrency(sellPriceInput),
      isWeighted,
      pricePerKg: isWeighted ? parseCurrency(pricePerKg) : 0,
      packageWeightGrams: isWeighted ? parseFloat(packageWeightGrams) || 0 : 0,
      wholesalePrice: parseCurrency(wholesalePriceInput),
      wholesaleMinQty: parseInt(wholesaleMinQtyInput) || 0,
      atacarejoPrice: parseCurrency(atacarejoPriceInput),
      atacarejoMinQty: parseInt(atacarejoMinQtyInput) || 0,
      boxPrice: parseCurrency(boxPriceInput) || 0,
      wholesaleBoxPrice: parseCurrency(wholesaleBoxPriceInput) || 0,
      repricePrice: parseCurrency(repricePriceInput) || 0,
      boxType,
      boxQuantity: parseInt(boxQuantity) || 1,
      ifoodPrice: parseCurrency(ifoodPriceInput),
      ifoodCommission: 26.5,
      promoPrice: parseCurrency(promoPriceInput) || 0,
      promoActive,
      stock: currentStock,
      barcode: barcode || undefined,
      imageUrl: imageUrl || undefined,
      purchaseHistory,
      isKit: false,
    };

    if (!existingProduct) {
      const maxCode = products.reduce((max, p) => Math.max(max, p.code || 0), 0);
      product.code = maxCode + 1;
    }

    const ok = await saveProduct(product);
    if (!ok) {
      toast.error('Falha ao salvar. Verifique a conexão.');
      setIsSaving(false);
      return;
    }
    toast.success(isEdit ? 'Produto atualizado!' : 'Produto cadastrado!');
    navigate('/produtos');
  };

  const scrollTo = (sectionId: string) => {
    setActiveStep(sectionId);
    secRefs[sectionId as keyof typeof secRefs]?.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const stepColorClass = (color: string, active: boolean) => {
    if (!active) return 'bg-gray-100 text-gray-400';
    if (color === 'green') return 'bg-green-600 text-white';
    if (color === 'orange') return 'bg-orange-500 text-white';
    if (color === 'purple') return 'bg-purple-600 text-white';
    return 'bg-blue-600 text-white';
  };

  const stepTextClass = (color: string, active: boolean) => {
    if (!active) return 'text-gray-400';
    if (color === 'green') return 'text-green-700';
    if (color === 'orange') return 'text-orange-600';
    if (color === 'purple') return 'text-purple-700';
    return 'text-blue-700';
  };

  return (
    <div className="flex gap-0 -m-3 sm:-m-4 md:-m-6" style={{ minHeight: 'calc(100vh - 60px)' }}>

      {/* ── Left Step Nav ─────────────────────────────── */}
      <aside className="w-[200px] flex-shrink-0 bg-white border-r border-gray-100 flex flex-col sticky top-0 self-start" style={{ maxHeight: 'calc(100vh - 60px)', overflowY: 'auto' }}>
        {/* Back */}
        <div className="px-4 pt-5 pb-3 border-b border-gray-100">
          <button
            onClick={() => navigate('/produtos')}
            className="flex items-center gap-1.5 text-gray-400 hover:text-gray-700 text-xs font-medium mb-3 transition-colors"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
            Voltar
          </button>
          <p className="text-sm font-black text-gray-900 leading-tight">
            {isEdit ? 'Editar Produto' : 'Novo Produto'}
          </p>
          {isEdit && name && (
            <p className="text-xs text-gray-400 mt-0.5 truncate">{name}</p>
          )}
        </div>

        {/* Steps */}
        <nav className="flex-1 py-3 px-3 space-y-0.5">
          {STEPS.map(step => {
            const active = activeStep === step.id;
            return (
              <button
                key={step.id}
                onClick={() => scrollTo(step.id)}
                className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-left transition-all ${active ? 'bg-blue-50' : 'hover:bg-gray-50'}`}
              >
                <div className={`w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-black flex-shrink-0 transition-colors ${stepColorClass(step.color, active)}`}>
                  {step.num}
                </div>
                <span className={`text-xs font-semibold transition-colors ${stepTextClass(step.color, active)}`}>
                  {step.label}
                </span>
              </button>
            );
          })}
        </nav>

        {/* Stock summary */}
        <div className="p-3">
          <div className="bg-green-50 border border-green-200 rounded-xl p-3 text-center">
            <p className="text-[10px] font-bold text-green-600 uppercase tracking-wider">Estoque</p>
            <p className="text-3xl font-black text-green-700 leading-tight">{currentStock}</p>
            <p className="text-[10px] text-green-500">unidades</p>
          </div>
        </div>
      </aside>

      {/* ── Main Content ─────────────────────────────── */}
      <div className="flex-1 flex min-w-0">
        <div className="flex-1 min-w-0 overflow-y-auto p-4 md:p-6 space-y-4 pb-24" style={{ maxHeight: 'calc(100vh - 60px)' }}>

          {/* Card 1 — Cadastro */}
          <div ref={secRefs.cadastro} className="bg-white rounded-2xl border border-gray-100 overflow-hidden shadow-sm">
            <div className="px-5 py-3.5 border-b border-gray-100 bg-gradient-to-r from-blue-50 to-white">
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-full bg-blue-600 text-white flex items-center justify-center text-xs font-black">1</div>
                <h2 className="font-bold text-gray-900 text-sm">Cadastro do Produto</h2>
              </div>
            </div>
            <div className="p-5 space-y-4">
              {/* Name */}
              <div>
                <label className="block text-[10px] font-bold text-gray-500 uppercase tracking-wider mb-1.5">Nome do Produto *</label>
                <Input
                  value={name}
                  onChange={e => setName(e.target.value.toUpperCase())}
                  placeholder="Ex: SKOL 600ML GARRAFA 24UN"
                  className="h-10 rounded-xl border-gray-200 text-sm font-semibold"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] font-bold text-gray-500 uppercase tracking-wider mb-1.5">Código</label>
                  <Input
                    value={code}
                    onChange={e => setCode(e.target.value)}
                    placeholder="Auto"
                    className="h-10 rounded-xl border-gray-200 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-gray-500 uppercase tracking-wider mb-1.5">Cód. Barras</label>
                  <Input
                    value={barcode}
                    onChange={e => setBarcode(e.target.value)}
                    placeholder="EAN-13"
                    className="h-10 rounded-xl border-gray-200 text-sm font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] font-bold text-gray-500 uppercase tracking-wider mb-1.5">Categoria</label>
                  <select
                    value={category}
                    onChange={e => setCategory(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl border border-gray-200 bg-white text-sm text-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-400"
                  >
                    <option value="">— Nenhuma —</option>
                    {categories.map(c => <option key={c.id} value={c.name}>{c.name}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-gray-500 uppercase tracking-wider mb-1.5">Unidade</label>
                  <select
                    value={unit}
                    onChange={e => setUnit(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl border border-gray-200 bg-white text-sm text-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-400"
                  >
                    <option value="">— Nenhuma —</option>
                    {units.map(u => <option key={u.id} value={u.abbreviation}>{u.name} ({u.abbreviation})</option>)}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[10px] font-bold text-gray-500 uppercase tracking-wider mb-1.5">Descrição</label>
                <textarea
                  value={description}
                  onChange={e => setDescription(e.target.value)}
                  rows={2}
                  placeholder="Observação opcional..."
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-blue-400"
                />
              </div>

              {/* Image */}
              <div>
                <label className="block text-[10px] font-bold text-gray-500 uppercase tracking-wider mb-1.5">Imagem</label>
                <div className="flex gap-3 items-start">
                  <div className="w-16 h-16 rounded-xl bg-gray-50 border-2 border-dashed border-gray-200 flex items-center justify-center overflow-hidden flex-shrink-0">
                    {imageUrl ? (
                      <img src={imageUrl} alt={name} className="w-full h-full object-cover rounded-xl" />
                    ) : (
                      <Package className="h-6 w-6 text-gray-300" />
                    )}
                  </div>
                  <div className="flex-1 space-y-2">
                    <Input
                      value={imageUrl}
                      onChange={e => setImageUrl(e.target.value)}
                      placeholder="Cole a URL da imagem"
                      className="h-9 rounded-xl border-gray-200 text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => imageInputRef.current?.click()}
                      disabled={isUploadingImage}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-gray-200 text-xs text-gray-600 hover:bg-gray-50 font-medium transition-colors"
                    >
                      <Upload className="h-3 w-3" />
                      {isUploadingImage ? 'Enviando...' : 'Upload'}
                    </button>
                    <input ref={imageInputRef} type="file" accept="image/*" className="hidden" onChange={handleImageUpload} />
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Card 2 — Embalagens */}
          <div ref={secRefs.embalagens} className="bg-white rounded-2xl border border-gray-100 overflow-hidden shadow-sm">
            <div className="px-5 py-3.5 border-b border-gray-100 bg-gradient-to-r from-blue-50 to-white">
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-full bg-blue-600 text-white flex items-center justify-center text-xs font-black">2</div>
                <h2 className="font-bold text-gray-900 text-sm">Embalagens do Produto</h2>
              </div>
            </div>
            <div className="p-5 space-y-4">
              {/* Weighted toggle */}
              <div className="flex items-center justify-between p-3 bg-gray-50 rounded-xl border border-gray-100">
                <div>
                  <p className="text-sm font-semibold text-gray-800">Vendido por peso (granel / kg)</p>
                  <p className="text-xs text-gray-400">Ativa modo balança</p>
                </div>
                <button
                  type="button"
                  onClick={() => setIsWeighted(v => !v)}
                  className={`w-11 h-6 rounded-full transition-colors relative flex-shrink-0 ${isWeighted ? 'bg-blue-600' : 'bg-gray-200'}`}
                >
                  <div className={`w-4 h-4 bg-white rounded-full absolute top-1 shadow transition-all ${isWeighted ? 'right-1' : 'left-1'}`} />
                </button>
              </div>

              {isWeighted ? (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[10px] font-bold text-gray-500 uppercase tracking-wider mb-1.5">Preço por KG (R$)</label>
                    <Input
                      value={pricePerKg}
                      onChange={e => setPricePerKg(formatCurrencyInput(e.target.value))}
                      placeholder="0,00"
                      className="h-10 rounded-xl border-gray-200 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-gray-500 uppercase tracking-wider mb-1.5">Peso Embalagem (g)</label>
                    <Input
                      value={packageWeightGrams}
                      onChange={e => setPackageWeightGrams(e.target.value)}
                      placeholder="Ex: 500"
                      type="number"
                      className="h-10 rounded-xl border-gray-200"
                    />
                  </div>
                </div>
              ) : (
                <>
                  <div>
                    <label className="block text-[10px] font-bold text-gray-500 uppercase tracking-wider mb-2">Tipo de Embalagem</label>
                    <div className="flex gap-2">
                      {(['fardo', 'caixa', 'maço'] as const).map(t => (
                        <button
                          key={t}
                          type="button"
                          onClick={() => setBoxType(t)}
                          className={`flex-1 py-2.5 rounded-xl text-sm font-bold capitalize border transition-all ${
                            boxType === t
                              ? 'bg-blue-600 text-white border-blue-600'
                              : 'bg-white text-gray-600 border-gray-200 hover:border-blue-300 hover:text-blue-600'
                          }`}
                        >
                          {t}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-gray-500 uppercase tracking-wider mb-1.5">
                      Unidades por {boxType}
                    </label>
                    <Input
                      value={boxQuantity}
                      onChange={e => {
                        setBoxQuantity(e.target.value);
                        if (entryType !== 'unidade') setEntryUnitsPerPkg(e.target.value);
                      }}
                      placeholder="Ex: 24"
                      type="number"
                      min="1"
                      className="h-10 rounded-xl border-gray-200"
                    />
                    <p className="text-xs text-gray-400 mt-1">
                      Usado para calcular preços por {boxType} e entrada de estoque
                    </p>
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Card 3 — Entrada de Estoque */}
          <div ref={secRefs.entrada} className="bg-white rounded-2xl border border-gray-100 overflow-hidden shadow-sm">
            <div className="px-5 py-3.5 border-b border-gray-100 bg-gradient-to-r from-green-50 to-white">
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-full bg-green-600 text-white flex items-center justify-center text-xs font-black">3</div>
                <h2 className="font-bold text-gray-900 text-sm">Entrada de Estoque</h2>
                <span className="text-[10px] bg-green-100 text-green-700 border border-green-200 rounded-full px-2 py-0.5 font-bold">
                  Sempre em unidades
                </span>
              </div>
            </div>
            <div className="p-5 space-y-4">
              {/* Entry type */}
              <div>
                <label className="block text-[10px] font-bold text-gray-500 uppercase tracking-wider mb-2">Tipo de Entrada</label>
                <div className="flex gap-2">
                  {(['unidade', 'fardo', 'caixa'] as const).map(t => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => {
                        setEntryType(t);
                        if (t !== 'unidade') setEntryUnitsPerPkg(boxQuantity || '');
                      }}
                      className={`flex-1 py-2.5 rounded-xl text-sm font-bold capitalize border transition-all ${
                        entryType === t
                          ? 'bg-green-600 text-white border-green-600'
                          : 'bg-white text-gray-600 border-gray-200 hover:border-green-300 hover:text-green-700'
                      }`}
                    >
                      {t}
                    </button>
                  ))}
                </div>
              </div>

              <div className={`grid gap-3 ${entryType !== 'unidade' ? 'grid-cols-2' : 'grid-cols-1'}`}>
                <div>
                  <label className="block text-[10px] font-bold text-gray-500 uppercase tracking-wider mb-1.5">
                    Qtd de {entryType === 'unidade' ? 'unidades' : `${entryType}s`}
                  </label>
                  <Input
                    value={entryQty}
                    onChange={e => setEntryQty(e.target.value)}
                    placeholder="1"
                    type="number"
                    min="1"
                    className="h-10 rounded-xl border-gray-200 font-mono"
                  />
                </div>
                {entryType !== 'unidade' && (
                  <div>
                    <label className="block text-[10px] font-bold text-gray-500 uppercase tracking-wider mb-1.5">
                      Unidades por {entryType}
                    </label>
                    <Input
                      value={entryUnitsPerPkg}
                      onChange={e => setEntryUnitsPerPkg(e.target.value)}
                      placeholder="Ex: 24"
                      type="number"
                      min="1"
                      className="h-10 rounded-xl border-gray-200 font-mono"
                    />
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] font-bold text-gray-500 uppercase tracking-wider mb-1.5">Custo Total (R$)</label>
                  <Input
                    value={entryTotalCost}
                    onChange={e => setEntryTotalCost(formatCurrencyInput(e.target.value))}
                    placeholder="0,00"
                    className="h-10 rounded-xl border-gray-200 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-gray-500 uppercase tracking-wider mb-1.5">Data</label>
                  <Input
                    value={entryDate}
                    onChange={e => setEntryDate(e.target.value)}
                    type="date"
                    className="h-10 rounded-xl border-gray-200 text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[10px] font-bold text-gray-500 uppercase tracking-wider mb-1.5">Fornecedor</label>
                <Input
                  value={entrySupplier}
                  onChange={e => setEntrySupplier(e.target.value)}
                  placeholder="Nome do fornecedor"
                  className="h-10 rounded-xl border-gray-200 text-sm"
                />
              </div>

              {/* Live preview */}
              {entryTotalUnits > 0 && entryTotalCostVal > 0 && (
                <div className="bg-green-50 border border-green-200 rounded-xl p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-[10px] font-bold text-green-600 uppercase tracking-wider">Custo Unitário</p>
                      <p className="text-3xl font-black text-green-700">{formatCurrency(entryUnitCost)}</p>
                      <p className="text-xs text-green-500 mt-0.5">
                        {formatCurrency(entryTotalCostVal)} ÷ {entryTotalUnits} UN
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="text-[10px] font-bold text-green-600 uppercase tracking-wider">Total</p>
                      <p className="text-xl font-black text-green-700">{entryTotalUnits}</p>
                      <p className="text-xs text-green-500">unidades</p>
                    </div>
                  </div>
                </div>
              )}

              <Button
                type="button"
                onClick={handleAddStock}
                disabled={entryTotalUnits <= 0 || entryTotalCostVal <= 0}
                className="w-full h-11 bg-green-600 hover:bg-green-700 text-white rounded-xl font-bold disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <Plus className="h-4 w-4 mr-2" />
                Adicionar ao Estoque
              </Button>

              {/* History */}
              {purchaseHistory.length > 0 && (
                <div className="space-y-2">
                  <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Histórico de Entradas</p>
                  {purchaseHistory.slice(0, 4).map((rec: any) => (
                    <div key={rec.id} className="flex items-center justify-between p-2.5 bg-gray-50 rounded-xl">
                      <div>
                        <p className="text-xs font-semibold text-gray-700">{rec.supplier}</p>
                        <p className="text-[10px] text-gray-400">{new Date(rec.date).toLocaleDateString('pt-BR')}</p>
                      </div>
                      <div className="text-right">
                        <p className="text-xs font-bold text-gray-800">{rec.quantity} UN</p>
                        <p className="text-[10px] text-gray-400">{formatCurrency(rec.unitCost)}/un</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Card 4 — Informações Adicionais */}
          <div ref={secRefs.info} className="bg-white rounded-2xl border border-gray-100 overflow-hidden shadow-sm">
            <div className="px-5 py-3.5 border-b border-gray-100 bg-gradient-to-r from-purple-50 to-white">
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-full bg-purple-600 text-white flex items-center justify-center text-xs font-black">5</div>
                <h2 className="font-bold text-gray-900 text-sm">Informações Adicionais</h2>
              </div>
            </div>
            <div className="p-5 space-y-4">
              {/* Promo toggle */}
              <div className="flex items-center justify-between p-3 rounded-xl border border-orange-100 bg-orange-50">
                <div>
                  <p className="text-sm font-semibold text-gray-800">Promoção ativa</p>
                  <p className="text-xs text-gray-400">Exibe preço de promoção no PDV</p>
                </div>
                <button
                  type="button"
                  onClick={() => setPromoActive(v => !v)}
                  className={`w-11 h-6 rounded-full transition-colors relative flex-shrink-0 ${promoActive ? 'bg-orange-500' : 'bg-gray-200'}`}
                >
                  <div className={`w-4 h-4 bg-white rounded-full absolute top-1 shadow transition-all ${promoActive ? 'right-1' : 'left-1'}`} />
                </button>
              </div>

              {promoActive && (
                <div>
                  <label className="block text-[10px] font-bold text-gray-500 uppercase tracking-wider mb-1.5">Preço Promocional (R$)</label>
                  <Input
                    value={promoPriceInput}
                    onChange={e => setPromoPriceInput(formatCurrencyInput(e.target.value))}
                    placeholder="0,00"
                    className="h-10 rounded-xl border-orange-200 font-mono"
                  />
                </div>
              )}

              <div>
                <label className="block text-[10px] font-bold text-gray-500 uppercase tracking-wider mb-1.5">Preço iFood (R$)</label>
                <Input
                  value={ifoodPriceInput}
                  onChange={e => setIfoodPriceInput(formatCurrencyInput(e.target.value))}
                  placeholder="0,00"
                  className="h-10 rounded-xl border-gray-200 font-mono"
                />
              </div>

              <div className="pt-3 border-t border-gray-100">
                <label className="block text-[10px] font-bold text-gray-500 uppercase tracking-wider mb-1.5">
                  Estoque Atual — Ajuste Manual (UN)
                </label>
                <Input
                  value={String(currentStock)}
                  onChange={e => setCurrentStock(parseFloat(e.target.value) || 0)}
                  type="number"
                  min="0"
                  placeholder="0"
                  className="h-10 rounded-xl border-gray-200"
                />
                <p className="text-xs text-gray-400 mt-1">Use a seção "Entrada de Estoque" para adicionar ao estoque com cálculo de custo.</p>
              </div>
            </div>
          </div>

          {/* Footer spacer */}
          <div className="h-2" />
        </div>

        {/* ── Right Prices Panel ────────────────────────── */}
        <div
          ref={secRefs.precos}
          className="w-[260px] flex-shrink-0 bg-white border-l border-gray-100 sticky top-0 self-start overflow-y-auto"
          style={{ maxHeight: 'calc(100vh - 60px)' }}
        >
          <div className="p-4 border-b border-gray-100 bg-gradient-to-r from-orange-50 to-white">
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-full bg-orange-500 text-white flex items-center justify-center text-xs font-black">4</div>
              <h2 className="font-bold text-gray-900 text-sm">Preços de Venda</h2>
            </div>
          </div>

          <div className="p-4 space-y-3">
            {/* Buy price */}
            <div>
              <label className="block text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-1">Custo Unitário (R$)</label>
              <Input
                value={buyPriceInput}
                onChange={e => setBuyPriceInput(formatCurrencyInput(e.target.value))}
                placeholder="0,00"
                className="h-9 rounded-xl border-gray-200 font-mono text-sm"
              />
              <p className="text-[10px] text-gray-400 mt-0.5">Atualizado na entrada de estoque</p>
            </div>

            {/* Sell price */}
            <div className="rounded-xl border border-orange-200 bg-orange-50 p-3">
              <label className="block text-[10px] font-bold text-orange-700 uppercase tracking-wider mb-1">Varejo (R$) *</label>
              <Input
                value={sellPriceInput}
                onChange={e => setSellPriceInput(formatCurrencyInput(e.target.value))}
                placeholder="0,00"
                className="h-10 rounded-xl border-orange-200 bg-white font-mono font-bold text-gray-900"
              />
              {buyPrice > 0 && sellPrice > 0 && (
                <div className="flex items-center justify-between mt-2">
                  <span className={`text-xs font-bold ${sellProfit >= 0 ? 'text-green-600' : 'text-red-600'}`}>
                    Lucro: {formatCurrency(sellProfit)}
                  </span>
                  <span className={`text-xs font-bold ${sellMargin >= 0 ? 'text-green-600' : 'text-red-600'}`}>
                    {sellMargin.toFixed(1)}%
                  </span>
                </div>
              )}
            </div>

            {/* Wholesale */}
            <div>
              <label className="block text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-1">Atacado (R$)</label>
              <div className="flex gap-1.5">
                <Input
                  value={wholesalePriceInput}
                  onChange={e => setWholesalePriceInput(formatCurrencyInput(e.target.value))}
                  placeholder="0,00"
                  className="h-9 rounded-xl border-gray-200 font-mono text-sm flex-1"
                />
                <Input
                  value={wholesaleMinQtyInput}
                  onChange={e => setWholesaleMinQtyInput(e.target.value)}
                  placeholder="Min"
                  type="number"
                  className="h-9 rounded-xl border-gray-200 text-xs w-14"
                />
              </div>
              {buyPrice > 0 && wholesalePrice > 0 && (
                <p className="text-[10px] text-gray-400 mt-0.5">
                  Lucro {formatCurrency(wholesaleProfit)} · {wholesaleMargin.toFixed(1)}%
                </p>
              )}
            </div>

            {/* Atacarejo */}
            <div>
              <label className="block text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-1">Atacarejo (R$)</label>
              <div className="flex gap-1.5">
                <Input
                  value={atacarejoPriceInput}
                  onChange={e => setAtacarejoPriceInput(formatCurrencyInput(e.target.value))}
                  placeholder="0,00"
                  className="h-9 rounded-xl border-gray-200 font-mono text-sm flex-1"
                />
                <Input
                  value={atacarejoMinQtyInput}
                  onChange={e => setAtacarejoMinQtyInput(e.target.value)}
                  placeholder="Min"
                  type="number"
                  className="h-9 rounded-xl border-gray-200 text-xs w-14"
                />
              </div>
            </div>

            <div className="border-t border-gray-100 pt-3 space-y-3">
              {/* Box price */}
              <div>
                <label className="block text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-1">
                  Preço {boxType} ({boxQty} UN) (R$)
                </label>
                <Input
                  value={boxPriceInput}
                  onChange={e => setBoxPriceInput(formatCurrencyInput(e.target.value))}
                  placeholder="0,00"
                  className="h-9 rounded-xl border-gray-200 font-mono text-sm"
                />
                {buyPrice > 0 && boxPrice > 0 && boxQty > 0 && (
                  <p className="text-[10px] text-gray-400 mt-0.5">
                    {formatCurrency(boxUnitPrice)}/un · {boxMargin.toFixed(1)}%
                  </p>
                )}
              </div>

              {/* Wholesale box */}
              <div>
                <label className="block text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-1">
                  {boxType} Atacado (R$)
                </label>
                <Input
                  value={wholesaleBoxPriceInput}
                  onChange={e => setWholesaleBoxPriceInput(formatCurrencyInput(e.target.value))}
                  placeholder="0,00"
                  className="h-9 rounded-xl border-gray-200 font-mono text-sm"
                />
              </div>

              {/* Reprice */}
              <div>
                <label className="block text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-1">Reposição (R$)</label>
                <Input
                  value={repricePriceInput}
                  onChange={e => setRepricePriceInput(formatCurrencyInput(e.target.value))}
                  placeholder="0,00"
                  className="h-9 rounded-xl border-gray-200 font-mono text-sm"
                />
              </div>
            </div>
          </div>

          {/* Save / Cancel in right panel footer */}
          <div className="p-4 pt-0 space-y-2">
            <Button
              type="button"
              onClick={handleSave}
              disabled={isSaving}
              className="w-full h-11 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-bold text-sm"
            >
              {isSaving ? 'Salvando...' : isEdit ? 'Salvar Alterações' : 'Cadastrar Produto'}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => navigate('/produtos')}
              className="w-full h-9 rounded-xl border-gray-200 text-gray-600 text-sm"
            >
              Cancelar
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
