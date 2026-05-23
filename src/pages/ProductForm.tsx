import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
  getProducts, saveProduct, Product, getCategories, getCompanySettings, apiFetch, Category
} from '@/store/data';
import { useDataSync } from '@/hooks/useDataSync';
import { formatCurrency, parseCurrency, formatCurrencyInput } from '@/lib/utils';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import {
  ChevronLeft, ChevronDown, ChevronRight, Package, Layers, DollarSign, Info, Upload, Plus, Edit2, Trash2
} from 'lucide-react';

// ─── Price fields config ────────────────────────────────────────────────────
type PriceFieldConfig = { key: string; label: string; visible: boolean; required?: boolean };
const DEFAULT_PRICE_FIELDS: PriceFieldConfig[] = [
  // VAREJO
  { key: 'sellPrice',         label: 'Preço Varejo',      visible: true,  required: true },
  { key: 'promoPrice',        label: 'Promoção',           visible: true,  required: false },
  // ATACADO / CAIXA
  { key: 'boxPrice',          label: 'Preço Caixa/Fardo',  visible: true,  required: false },
  { key: 'wholesalePrice',    label: 'Preço Atacado',      visible: true,  required: false },
  { key: 'wholesaleMinQty',   label: 'Mín. Atacado (UN)',  visible: true,  required: false },
  { key: 'wholesaleBoxPrice', label: 'Atacado Caixa',      visible: true,  required: false },
  { key: 'atacarejoPrice',    label: 'Preço Atacarejo',    visible: true,  required: false },
  // OUTROS
  { key: 'ifoodPrice',        label: 'Preço iFood',        visible: true,  required: false },
  { key: 'repricePrice',      label: 'Reposição',          visible: true,  required: false },
];
type PriceSection = { key: string; label: string; bg: string; text: string; border: string; fields: string[] };
const PRICE_SECTIONS: PriceSection[] = [
  { key: 'varejo',   label: 'VAREJO',          bg: 'bg-blue-50',   text: 'text-blue-700',   border: 'border-blue-200',  fields: ['sellPrice', 'promoPrice'] },
  { key: 'atacado',  label: 'ATACADO / CAIXA', bg: 'bg-amber-50',  text: 'text-amber-700',  border: 'border-amber-200', fields: ['boxPrice', 'wholesalePrice', 'wholesaleMinQty', 'wholesaleBoxPrice', 'atacarejoPrice'] },
  { key: 'outros',   label: 'OUTROS',          bg: 'bg-purple-50', text: 'text-purple-700', border: 'border-purple-200',fields: ['ifoodPrice', 'repricePrice'] },
];
function parsePriceFields(json?: string | null): PriceFieldConfig[] {
  try {
    if (json) {
      const parsed: PriceFieldConfig[] = JSON.parse(json);
      return DEFAULT_PRICE_FIELDS.map(d => {
        const s = parsed.find(p => p.key === d.key);
        return s ? { ...d, label: s.label, visible: s.visible, required: s.required ?? d.required } : d;
      });
    }
  } catch {}
  return DEFAULT_PRICE_FIELDS.map(d => ({ ...d }));
}

// ─── Types ───────────────────────────────────────────────────────────────────
type PackageRow = {
  id: string;
  label: string;
  qty: number;
  editable: boolean;
};

const DEFAULT_PACKAGES: PackageRow[] = [
  { id: 'un', label: 'Unidade', qty: 1, editable: false },
  { id: 'fardo', label: 'Fardo', qty: 6, editable: true },
  { id: 'caixa', label: 'Caixa', qty: 24, editable: true },
];

function parseGlobalPackages(json?: string | null): PackageRow[] {
  try {
    if (json) {
      const parsed = JSON.parse(json);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.map((p: { id: string; label: string; qty: number }) => ({
          id: p.id,
          label: p.label,
          qty: p.qty,
          editable: p.id !== 'un',
        }));
      }
    }
  } catch {}
  return DEFAULT_PACKAGES.map(d => ({ ...d }));
}

const STEPS = [
  { id: 'cadastro',  label: 'Cadastro',              sub: 'Dados do produto',              Icon: Package,    num: 1 },
  { id: 'precos',    label: 'Preços de Venda',       sub: 'Definir preços de venda',       Icon: DollarSign, num: 2 },
  { id: 'info',      label: 'Informações Adicionais',sub: 'Outras configurações',          Icon: Info,       num: 3 },
  { id: 'embalagens',label: 'Embalagens',            sub: 'Unidades, fardos e caixas',     Icon: Layers,     num: 4 },
];

const PKG_ICON: Record<string, React.ReactNode> = {
  Unidade: (
    <svg viewBox="0 0 24 24" className="w-5 h-5 text-blue-500" fill="none" stroke="currentColor" strokeWidth="1.8">
      <rect x="2" y="7" width="20" height="14" rx="2" /><path d="M16 7V5a2 2 0 0 0-4 0v2" /><line x1="12" y1="12" x2="12" y2="16" /><line x1="10" y1="14" x2="14" y2="14" />
    </svg>
  ),
  Fardo: (
    <svg viewBox="0 0 24 24" className="w-5 h-5 text-amber-500" fill="none" stroke="currentColor" strokeWidth="1.8">
      <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
      <polyline points="3.27 6.96 12 12.01 20.73 6.96" /><line x1="12" y1="22.08" x2="12" y2="12" />
    </svg>
  ),
  Caixa: (
    <svg viewBox="0 0 24 24" className="w-5 h-5 text-green-500" fill="none" stroke="currentColor" strokeWidth="1.8">
      <polyline points="21 8 21 21 3 21 3 8" /><rect x="1" y="3" width="22" height="5" /><line x1="10" y1="12" x2="14" y2="12" />
    </svg>
  ),
};

const getPkgIcon = (label: string) =>
  PKG_ICON[label] ?? <Package className="w-5 h-5 text-gray-400" />;

// ─── Component ────────────────────────────────────────────────────────────────
export default function ProductForm() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const isEdit = !!id;

  const [products, setProducts] = useState<Product[]>(getProducts());
  const [categories, setCategories] = useState<Category[]>(getCategories());

  useDataSync(['productsUpdated', 'settingsUpdated'], useCallback(() => {
    setProducts(getProducts());
    setCategories(getCategories());
    // Atualiza embalagens globais se o produto ainda não foi populado (novo produto ou dados ainda carregando)
    if (!hasPopulated.current) {
      setPackages(parseGlobalPackages(getCompanySettings().packagesGlobalConfig));
    }
  }, []));

  const existingProduct = useMemo(() => (id ? products.find(p => p.id === id) : null), [id, products]);

  // ── Cadastro state ──
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [barcode, setBarcode] = useState('');
  const [category, setCategory] = useState('');
  const [description, setDescription] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [isUploadingImage, setIsUploadingImage] = useState(false);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const hasPopulated = useRef(false);
  const [errorField, setErrorField] = useState<string | null>(null);
  const [priceFields, setPriceFields] = useState<PriceFieldConfig[]>(() =>
    parsePriceFields(getCompanySettings().priceFieldsConfig)
  );
  const [isPriceEditing, setIsPriceEditing] = useState(false);
  const [showConversaoPreview, setShowConversaoPreview] = useState(false);
  const [showEmbalagens, setShowEmbalagens] = useState(false);
  const [entrySellPrices, setEntrySellPrices] = useState<Record<string, string>>({});
  const [showEntrySellPrices, setShowEntrySellPrices] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const buyPriceRef = useRef<HTMLInputElement>(null);
  const sellPriceRef = useRef<HTMLInputElement>(null);

  // ── Embalagens state ──
  const [packages, setPackages] = useState<PackageRow[]>(() =>
    parseGlobalPackages(getCompanySettings().packagesGlobalConfig)
  );
  const [isWeighted, setIsWeighted] = useState(false);
  const [editingPkgId, setEditingPkgId] = useState<string | null>(null);
  const [newPkgLabel, setNewPkgLabel] = useState('');
  const [newPkgQty, setNewPkgQty] = useState('6');

  // ── Entrada state ──
  const [entryType, setEntryType] = useState('Caixa');
  const [entryQty, setEntryQty] = useState('1');
  const [entryTotalCost, setEntryTotalCost] = useState('');
  const [entryExtraUnits, setEntryExtraUnits] = useState('');
  const [entryWholesaleInput, setEntryWholesaleInput] = useState('');
  const [entrySupplier, setEntrySupplier] = useState('');
  const [entryNotes, setEntryNotes] = useState('');
  const [entryDate, setEntryDate] = useState(new Date().toISOString().split('T')[0]);
  const [currentStock, setCurrentStock] = useState(0);
  const [purchaseHistory, setPurchaseHistory] = useState<any[]>([]);

  // ── Preços state ──
  const [buyPriceInput, setBuyPriceInput] = useState('');
  const [sellPriceInput, setSellPriceInput] = useState('');
  const [simPriceInput, setSimPriceInput] = useState('');
  const [wholesalePriceInput, setWholesalePriceInput] = useState('');
  const [wholesaleMinQtyInput, setWholesaleMinQtyInput] = useState('');
  const [atacarejoPriceInput, setAtacarejoPriceInput] = useState('');
  const [atacarejoMinQtyInput, setAtacarejoMinQtyInput] = useState('');
  const [boxPriceInput, setBoxPriceInput] = useState('');
  const [wholesaleBoxPriceInput, setWholesaleBoxPriceInput] = useState('');
  const [repricePriceInput, setRepricePriceInput] = useState('');
  const [pricePerKgInput, setPricePerKgInput] = useState('');
  const [packageWeightGramsInput, setPackageWeightGramsInput] = useState('');
  const [ifoodPriceInput, setIfoodPriceInput] = useState('');
  const [promoPriceInput, setPromoPriceInput] = useState('');
  const [promoActive, setPromoActive] = useState(false);

  const [isSaving] = useState(false);
  const [activeStep, setActiveStep] = useState('cadastro');

  const secRefs = {
    cadastro:   useRef<HTMLDivElement>(null),
    embalagens: useRef<HTMLDivElement>(null),
    precos:     useRef<HTMLDivElement>(null),
    info:       useRef<HTMLDivElement>(null),
  };

  // ── Populate from existing product (runs once when product first loads) ──
  useEffect(() => {
    if (!existingProduct || hasPopulated.current) return;
    hasPopulated.current = true;
    const p = existingProduct;
    setName(p.name || '');
    setCode(p.code ? String(p.code) : '');
    setBarcode(p.barcode || '');
    setCategory(p.category || '');
    setDescription(p.description || '');
    setImageUrl(p.imageUrl || '');
    setIsWeighted(!!p.isWeighted);
    setCurrentStock(p.stock || 0);
    setPurchaseHistory(p.purchaseHistory || []);

    // Restore packages: merge saved config with global config so new global packages appear
    const globalPkgFallback = parseGlobalPackages(getCompanySettings().packagesGlobalConfig);
    if (p.packagesConfig) {
      try {
        const saved: PackageRow[] = JSON.parse(p.packagesConfig);
        if (Array.isArray(saved) && saved.length > 0) {
          // Merge: keep saved packages, append any global packages not yet present
          const merged = [...saved];
          globalPkgFallback.forEach(gp => {
            if (!merged.some(sp => sp.id === gp.id)) merged.push(gp);
          });
          setPackages(merged);
        } else {
          setPackages(globalPkgFallback);
        }
      } catch {
        setPackages(globalPkgFallback);
      }
    } else {
      const pkgs: PackageRow[] = globalPkgFallback;
      if (p.boxType && p.boxQuantity && p.boxQuantity > 1) {
        const idx = pkgs.findIndex(d => d.label.toLowerCase() === p.boxType!.toLowerCase());
        if (idx >= 0) {
          pkgs[idx].qty = p.boxQuantity;
        } else {
          pkgs.push({ id: p.boxType, label: p.boxType.charAt(0).toUpperCase() + p.boxType.slice(1), qty: p.boxQuantity, editable: true });
        }
      }
      setPackages(pkgs);
    }
    // Restore entryType: only search for non-unit packages if boxQuantity > 1
    const savedPkgs: PackageRow[] = (() => {
      try { return p.packagesConfig ? JSON.parse(p.packagesConfig) : []; } catch { return []; }
    })();
    let restoredEntryType = 'Unidade';
    if (p.boxQuantity && p.boxQuantity > 1) {
      const matchedPkg = savedPkgs.find((pk: PackageRow) => pk.qty === p.boxQuantity)
        || savedPkgs.find((pk: PackageRow) => p.boxType && pk.label.toLowerCase().includes(p.boxType.toLowerCase()) && pk.qty > 1)
        || savedPkgs.find((pk: PackageRow) => pk.qty > 1);
      if (matchedPkg) restoredEntryType = matchedPkg.label;
    }
    setEntryType(restoredEntryType);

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
    setPricePerKgInput(p.pricePerKg ? p.pricePerKg.toFixed(2).replace('.', ',') : '');
    setPackageWeightGramsInput(p.packageWeightGrams ? String(Math.round(p.packageWeightGrams)) : '');
  }, [existingProduct]);

  const savePriceFields = useCallback((fields: PriceFieldConfig[]) => {
    apiFetch('/api/companySettings/priceFieldsConfig', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ priceFieldsConfig: JSON.stringify(fields) }),
    }).catch(() => {});
  }, []);

  // ── Derived values ──
  const buyPrice = parseCurrency(buyPriceInput) || 0;
  const sellPrice = parseCurrency(sellPriceInput) || 0;
  const boxPrice = parseCurrency(boxPriceInput) || 0;
  const atacarejoPrice = parseCurrency(atacarejoPriceInput) || 0;
  const ifoodPrice = parseCurrency(ifoodPriceInput) || 0;
  const promoPrice = parseCurrency(promoPriceInput) || 0;

  // Entry
  const entryPkg = packages.find(p => p.label === entryType) || packages[0];
  const entryUnitsPerPkg = entryPkg.qty;
  const entryQtyNum = parseFloat(entryQty) || 0;
  const entryTotalUnits = entryType === 'Unidade'
    ? entryQtyNum
    : entryQtyNum * entryUnitsPerPkg;
  // entryTotalCost = cost of ONE package (one caixa / one fardo / one unit)
  const entryCostPerPkg = parseCurrency(entryTotalCost) || 0;
  const entryTotalCostVal = entryType === 'Unidade' ? entryCostPerPkg : entryQtyNum * entryCostPerPkg;
  const entryUnitCost = entryTotalUnits > 0 && entryTotalCostVal > 0 ? entryTotalCostVal / entryTotalUnits : 0;
  const entryExtraUnitsNum = parseInt(entryExtraUnits) || 0;
  const entryGrandTotalUnits = entryTotalUnits + entryExtraUnitsNum;
  const entryGrandTotalCost = entryTotalCostVal + entryExtraUnitsNum * entryUnitCost;
  // Wholesale price per package (fardo/caixa) and its margin
  const entryWholesaleVal = parseCurrency(entryWholesaleInput) || 0;
  const entryWholesaleMargem = entryWholesaleVal > 0 && entryCostPerPkg > 0
    ? ((entryWholesaleVal - entryCostPerPkg) / entryWholesaleVal) * 100
    : 0;
  const entryWholesaleLucro = entryWholesaleVal - entryCostPerPkg;

  // ── Weighted entry derived values ──
  const weightedEntryPkgCount = parseFloat(entryQty) || 0;
  const weightedEntryGramsPerPkg = parseFloat(packageWeightGramsInput) || 0;
  const weightedEntryTotalGrams = weightedEntryPkgCount * weightedEntryGramsPerPkg;
  const weightedEntryTotalKg = weightedEntryTotalGrams / 1000;
  const weightedEntryCostPerPkg = parseCurrency(entryTotalCost) || 0;
  const weightedEntryTotalCost = weightedEntryPkgCount * weightedEntryCostPerPkg;
  const weightedEntryCostPerKg = weightedEntryTotalKg > 0 ? weightedEntryTotalCost / weightedEntryTotalKg : 0;


  // Lucro/margem na caixa — usa o pacote do produto (boxType) ou entryType, nunca força 'Caixa'
  const boxPkgForCalc = (existingProduct?.boxType
      ? packages.find(p => p.label.toLowerCase() === existingProduct.boxType!.toLowerCase() && p.qty > 1)
      : null)
    || packages.find(p => p.label === entryType && p.qty > 1)
    || packages.find(p => p.qty > 1);
  const boxQtyCalc = boxPkgForCalc?.qty || existingProduct?.boxQuantity || 1;
  const boxLabelCalc = boxPkgForCalc?.label
    || (existingProduct?.boxType
        ? existingProduct.boxType.charAt(0).toUpperCase() + existingProduct.boxType.slice(1)
        : 'Embalagem');
  const boxCostTotal = Math.round(buyPrice * boxQtyCalc * 100) / 100;
  const boxLucro = Math.round((boxPrice - boxCostTotal) * 100) / 100;
  const boxMargem = boxPrice > 0 ? (boxLucro / boxPrice) * 100 : 0;

  // ── Handlers ──
  const handleAddStock = () => {
    if (entryTotalUnits <= 0 || entryTotalCostVal <= 0) {
      toast.warning('Preencha a quantidade e o custo total.');
      return;
    }
    const finalUnits = entryGrandTotalUnits;
    const finalCost = entryGrandTotalCost;
    const finalUnitCost = finalUnits > 0 ? finalCost / finalUnits : entryUnitCost;
    const record = {
      id: Date.now().toString(),
      date: entryDate,
      supplier: entrySupplier || 'Fornecedor não informado',
      quantity: finalUnits,
      totalValue: finalCost,
      unitCost: finalUnitCost,
    };
    setCurrentStock(prev => prev + finalUnits);
    setPurchaseHistory(prev => [record, ...prev]);
    setBuyPriceInput(finalUnitCost.toFixed(2).replace('.', ','));

    // Apply any sell prices filled during entry
    const priceSetterMap: Record<string, (v: string) => void> = {
      sellPrice:        setSellPriceInput,
      ifoodPrice:       setIfoodPriceInput,
      boxPrice:         setBoxPriceInput,
      promoPrice:       setPromoPriceInput,
      wholesalePrice:   setWholesalePriceInput,
      wholesaleMinQty:  setWholesaleMinQtyInput,
      atacarejoPrice:   setAtacarejoPriceInput,
      wholesaleBoxPrice: setWholesaleBoxPriceInput,
      repricePrice:     setRepricePriceInput,
    };
    Object.entries(entrySellPrices).forEach(([key, val]) => {
      if (val && priceSetterMap[key]) priceSetterMap[key](val as string);
    });

    if (entryWholesaleVal > 0) setWholesaleBoxPriceInput(entryWholesaleVal.toFixed(2).replace('.', ','));

    setEntryQty('1');
    setEntryTotalCost('');
    setEntryExtraUnits('');
    setEntryWholesaleInput('');
    setEntrySupplier('');
    setEntryNotes('');
    setEntrySellPrices({});
    toast.success(`+${finalUnits} UN adicionadas. Custo unitário: ${formatCurrency(finalUnitCost)}`);
  };

  const handleAddStockWeighted = () => {
    if (weightedEntryPkgCount <= 0 || weightedEntryGramsPerPkg <= 0 || weightedEntryCostPerPkg <= 0) {
      toast.warning('Preencha nº de pacotes, peso por pacote e o custo.');
      return;
    }
    const record = {
      id: Date.now().toString(),
      date: entryDate,
      supplier: entrySupplier || 'Fornecedor não informado',
      quantity: weightedEntryTotalKg,
      totalValue: weightedEntryTotalCost,
      unitCost: weightedEntryCostPerKg,
    };
    setCurrentStock(prev => Math.round((prev + weightedEntryTotalKg) * 1000) / 1000);
    setBuyPriceInput(weightedEntryCostPerKg.toFixed(2).replace('.', ','));
    setPurchaseHistory(prev => [record, ...prev]);
    setEntryQty('1');
    setEntryTotalCost('');
    setEntrySupplier('');
    setEntryNotes('');
    toast.success(`+${weightedEntryTotalKg.toLocaleString('pt-BR', { maximumFractionDigits: 3 })} kg adicionados. Custo: ${formatCurrency(weightedEntryCostPerKg)}/kg`);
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
          const res = await fetch('/api/upload-image', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ image: dataUrl }) });
          setImageUrl(res.ok ? (await res.json()).url : dataUrl);
        } catch { setImageUrl(dataUrl); }
        finally { setIsUploadingImage(false); }
      };
      img.src = src;
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const confirmAddPackage = () => {
    const lbl = newPkgLabel.trim();
    if (!lbl) return;
    if (packages.some(p => p.label.toLowerCase() === lbl.toLowerCase())) {
      toast.warning('Já existe uma embalagem com esse nome.');
      return;
    }
    const qty = parseInt(newPkgQty) || 1;
    setPackages(prev => [...prev, { id: `pkg-${Date.now()}`, label: lbl, qty, editable: true }]);
    setNewPkgLabel('');
    setNewPkgQty('6');
  };

  const focusField = (ref: React.RefObject<HTMLInputElement | null>, field: string) => {
    setErrorField(field);
    ref.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setTimeout(() => ref.current?.focus(), 300);
    setTimeout(() => setErrorField(null), 3000);
  };

  const handleSave = async () => {
    if (!name.trim()) { toast.warning('Informe o nome do produto.'); focusField(nameRef, 'name'); return; }
    if (!buyPriceInput) { toast.warning('Informe o preço de custo.'); focusField(buyPriceRef, 'buyPrice'); return; }

    // Validate required price fields dynamically
    const priceInputMap: Record<string, string> = {
      sellPrice: sellPriceInput, promoPrice: promoPriceInput,
      boxPrice: boxPriceInput, wholesalePrice: wholesalePriceInput,
      wholesaleMinQty: wholesaleMinQtyInput, wholesaleBoxPrice: wholesaleBoxPriceInput,
      atacarejoPrice: atacarejoPriceInput, ifoodPrice: ifoodPriceInput, repricePrice: repricePriceInput,
    };
    for (const field of priceFields.filter(f => f.required && f.visible)) {
      const val = priceInputMap[field.key];
      if (!val || val === '0' || val === '0,00') {
        toast.warning(`Informe o campo obrigatório: ${field.label}`);
        setErrorField(field.key);
        if (field.key === 'sellPrice') sellPriceRef.current?.focus();
        return;
      }
    }
    // The selected entry type IS the primary package — save exactly what the user chose
    const primaryPkg = packages.find((p: PackageRow) => p.label === entryType)
      || packages.find((p: PackageRow) => p.qty > 1)
      || packages[0];
    const product: Product = {
      id: existingProduct?.id || Date.now().toString(),
      code: existingProduct?.code,
      name: name.trim(),
      description: description.trim() || undefined,
      category,
      unit: primaryPkg && primaryPkg.qty > 1
        ? primaryPkg.label.toUpperCase().replace(/\s*\d+\s*$/g, '').trim().slice(0, 2)
        : 'UN',
      buyPrice: parseCurrency(buyPriceInput),
      sellPrice: parseCurrency(sellPriceInput),
      isWeighted,
      pricePerKg: isWeighted ? (parseCurrency(pricePerKgInput) || 0) : 0,
      packageWeightGrams: parseFloat(packageWeightGramsInput) || 0,
      wholesalePrice: parseCurrency(wholesalePriceInput),
      wholesaleMinQty: parseInt(wholesaleMinQtyInput) || 0,
      atacarejoPrice: parseCurrency(atacarejoPriceInput),
      atacarejoMinQty: parseInt(atacarejoMinQtyInput) || 0,
      boxPrice: parseCurrency(boxPriceInput) || 0,
      wholesaleBoxPrice: parseCurrency(wholesaleBoxPriceInput) || 0,
      repricePrice: parseCurrency(repricePriceInput) || 0,
      boxType: primaryPkg ? (primaryPkg.label.toLowerCase().replace(/\s*\d+\s*$/g, '').trim() as any) : 'fardo',
      boxQuantity: primaryPkg ? primaryPkg.qty : 1,
      packagesConfig: JSON.stringify(packages),
      ifoodPrice: parseCurrency(ifoodPriceInput),
      ifoodCommission: existingProduct?.ifoodCommission ?? 26.5,
      promoPrice: parseCurrency(promoPriceInput) || 0,
      promoActive,
      stock: currentStock,
      barcode: barcode || undefined,
      imageUrl: imageUrl || undefined,
      purchaseHistory,
      isKit: existingProduct?.isKit ?? false,
    };

    if (!existingProduct) {
      const maxCode = products.reduce((max, p) => Math.max(max, p.code || 0), 0);
      product.code = maxCode + 1;
    }

    // Optimistic: navigate immediately — state is already updated, server sync runs in background
    saveProduct(product).then(ok => {
      if (!ok) toast.error('Erro ao sincronizar com servidor. Dados salvos localmente.');
    });
    toast.success(isEdit ? 'Produto atualizado!' : 'Produto cadastrado!');
    navigate('/produtos');
  };

  const scrollTo = (sectionId: string) => {
    setActiveStep(sectionId);
    secRefs[sectionId as keyof typeof secRefs]?.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  // ────────────────────────────────────────────────────────────────────────────
  return (
    <div className="flex flex-col lg:flex-row -m-3 sm:-m-4 md:-m-6" style={{ minHeight: 'calc(100vh - 60px)' }}>

      {/* ════════════════════════════════════════
          LEFT SIDEBAR (desktop only)
      ════════════════════════════════════════ */}
      <aside
        className="hidden lg:flex lg:w-52 flex-shrink-0 bg-white border-r border-gray-100 flex-col lg:sticky lg:top-0 lg:self-start lg:max-h-[calc(100vh-60px)] lg:overflow-y-auto"
      >
        {/* Back */}
        <div className="px-4 pt-4 pb-3">
          <button
            onClick={() => navigate('/produtos')}
            className="flex items-center gap-1 text-gray-400 hover:text-blue-600 text-xs font-medium mb-4 transition-colors"
          >
            <ChevronLeft className="h-3.5 w-3.5" /> Voltar aos produtos
          </button>
        </div>

        {/* Steps */}
        <nav className="flex-1 px-2 space-y-0.5">
          {STEPS.map(step => {
            const active = activeStep === step.id;
            return (
              <button
                key={step.id}
                onClick={() => scrollTo(step.id)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left transition-all group relative ${
                  active ? 'bg-blue-50' : 'hover:bg-gray-50'
                }`}
              >
                {active && (
                  <div className="absolute left-0 top-1/2 -translate-y-1/2 w-0.5 h-7 bg-blue-600 rounded-r-full" />
                )}
                {/* Step number circle */}
                <div className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-black flex-shrink-0 transition-colors ${
                  active ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-400 group-hover:bg-blue-50 group-hover:text-blue-500'
                }`}>
                  {step.num}
                </div>
                <div className="min-w-0">
                  <p className={`text-xs font-bold leading-tight ${active ? 'text-blue-700' : 'text-gray-600'}`}>
                    {step.label}
                  </p>
                  <p className="text-[10px] text-gray-400 leading-tight mt-0.5">{step.sub}</p>
                </div>
              </button>
            );
          })}
        </nav>

        {/* Green info card */}
        <div className="m-3">
          <div className="bg-green-600 rounded-2xl p-4 text-white">
            <div className="flex items-center gap-1.5 mb-2">
              <div className="w-5 h-5 bg-white/20 rounded-full flex items-center justify-center">
                <span className="text-[10px]">✓</span>
              </div>
              <p className="text-[10px] font-black uppercase tracking-wider leading-tight">Estoque sempre em unidades</p>
            </div>
            <p className="text-[10px] text-green-100 leading-relaxed">
              Todo estoque é controlado em UNIDADES (UN). Todas as embalagens serão convertidas automaticamente.
            </p>
            {/* Mini beer bottle illustration */}
            <div className="mt-3 flex items-end justify-center gap-1 opacity-70">
              <div className="w-4 h-8 bg-white/30 rounded-t-full rounded-b-sm" />
              <div className="w-5 h-10 bg-white/40 rounded-t-full rounded-b-sm" />
              <div className="w-4 h-7 bg-white/30 rounded-t-full rounded-b-sm" />
              <div className="text-lg">🍺</div>
            </div>
            {/* Stock count */}
            <div className="mt-2 bg-white/20 rounded-xl px-3 py-2 text-center">
              <p className="text-[10px] font-semibold text-green-100">Estoque atual</p>
              <p className="text-2xl font-black">{currentStock}</p>
              <p className="text-[10px] text-green-200">unidades</p>
            </div>
          </div>
        </div>
      </aside>

      {/* ════════════════════════════════════════
          CONTENT AREA (mobile step bar + main + right)
      ════════════════════════════════════════ */}
      <div className="flex-1 flex flex-col min-w-0">

        {/* Mobile step indicator */}
        <div className="lg:hidden flex overflow-x-auto border-b border-gray-100 bg-white px-3 py-2 gap-1.5 flex-shrink-0 no-scrollbar">
          {STEPS.map(step => {
            const active = activeStep === step.id;
            return (
              <button
                key={step.id}
                onClick={() => scrollTo(step.id)}
                className={`flex-shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all whitespace-nowrap ${
                  active ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-500 hover:bg-blue-50 hover:text-blue-600'
                }`}
              >
                <span className={`w-4 h-4 rounded-full flex items-center justify-center text-[10px] font-black flex-shrink-0 ${active ? 'bg-white/20' : 'bg-gray-300 text-gray-500'}`}>{step.num}</span>
                {step.label}
              </button>
            );
          })}
        </div>

        {/* Main + Right panel */}
        <div className="flex-1 flex flex-col xl:flex-row min-w-0">

        {/* ── Main Content ─────────────────── */}
        <div
          className="flex-1 min-w-0 flex flex-col lg:max-h-[calc(100vh-60px)] lg:overflow-y-auto"
        >
          {/* Page header */}
          <div className="bg-white border-b border-gray-100 px-6 py-5 flex-shrink-0">
            <h1 className="text-2xl font-black text-gray-900">Cadastro de Produto</h1>
            <p className="text-sm text-gray-400 mt-0.5">Controle de estoque inteligente por unidade, fardo e caixa</p>
          </div>

          <div className="flex-1 p-5 space-y-5">

            {/* ─── Section 1: Cadastro ─────── */}
            <div ref={secRefs.cadastro}>
              <h2 className="text-sm font-black text-blue-600 mb-3">1. Cadastro do Produto</h2>
              <div className="bg-white rounded-2xl border border-gray-100 p-5 space-y-4 shadow-sm">

                {/* Row 1: Nome, Categoria, Código de Barras */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-gray-500 mb-1">Nome do Produto *</label>
                    <Input
                      ref={nameRef}
                      value={name}
                      onChange={e => { setName(e.target.value.toUpperCase()); if (errorField === 'name') setErrorField(null); }}
                      placeholder="Ex: Cerveja Skol Lata 350ml"
                      className={`h-10 rounded-xl text-sm font-semibold transition-colors ${errorField === 'name' ? 'border-red-400 ring-2 ring-red-200' : 'border-gray-200'}`}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-500 mb-1">Categoria *</label>
                    <select
                      value={category}
                      onChange={e => setCategory(e.target.value)}
                      className="w-full h-10 px-3 rounded-xl border border-gray-200 bg-white text-sm text-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-400"
                    >
                      <option value="">Selecionar...</option>
                      {categories.map(c => <option key={c.id} value={c.name}>{c.name}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-500 mb-1">Código de Barras (EAN)</label>
                    <Input
                      value={barcode}
                      onChange={e => setBarcode(e.target.value)}
                      placeholder="7891091001237"
                      className="h-10 rounded-xl border-gray-200 text-sm font-mono"
                    />
                  </div>
                </div>

                {/* Row 2: Unidade Base (fixed), Estoque Atual */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-gray-500 mb-1">
                      Unidade Base do Estoque
                    </label>
                    <div className="h-10 px-3 flex items-center rounded-xl border border-gray-200 bg-gray-50 text-sm text-gray-400 font-mono">
                      UNIDADE (UN)
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-500 mb-1">Estoque Atual (em UN)</label>
                    <Input
                      value={String(currentStock)}
                      onChange={e => setCurrentStock(parseFloat(e.target.value) || 0)}
                      type="number"
                      min="0"
                      className="h-10 rounded-xl border-blue-300 bg-blue-50 text-blue-700 font-bold text-sm"
                    />
                  </div>
                </div>

                {/* Row 3: Imagem + Descrição */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-gray-500 mb-1">Descrição / Observação</label>
                    <textarea
                      value={description}
                      onChange={e => setDescription(e.target.value)}
                      rows={2}
                      placeholder="Observação opcional..."
                      className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-blue-400"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-500 mb-1">Imagem</label>
                    <div className="flex gap-2">
                      <div className="w-[72px] h-[72px] rounded-xl bg-gray-50 border-2 border-dashed border-gray-200 flex items-center justify-center overflow-hidden flex-shrink-0">
                        {imageUrl
                          ? <img src={imageUrl} alt={name} className="w-full h-full object-cover rounded-xl" />
                          : <Package className="h-6 w-6 text-gray-300" />
                        }
                      </div>
                      <div className="flex-1 space-y-1.5">
                        <Input
                          value={imageUrl}
                          onChange={e => setImageUrl(e.target.value)}
                          placeholder="URL..."
                          className="h-8 rounded-lg border-gray-200 text-xs"
                        />
                        <button
                          type="button"
                          onClick={() => imageInputRef.current?.click()}
                          disabled={isUploadingImage}
                          className="w-full flex items-center justify-center gap-1 px-2 py-1 rounded-lg border border-gray-200 text-[10px] text-gray-500 hover:bg-gray-50 font-medium"
                        >
                          <Upload className="h-3 w-3" />
                          {isUploadingImage ? 'Enviando...' : 'Upload'}
                        </button>
                        <input ref={imageInputRef} type="file" accept="image/*" className="hidden" onChange={handleImageUpload} />
                        {name && (
                          <a
                            href={`https://www.google.com/search?q=${encodeURIComponent(name)}&tbm=isch`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="w-full flex items-center justify-center gap-1 px-2 py-1 rounded-lg border border-blue-200 bg-blue-50 text-[10px] text-blue-600 hover:bg-blue-100 font-medium transition-colors"
                          >
                            <svg viewBox="0 0 24 24" className="h-3 w-3 shrink-0" fill="currentColor"><path d="M21.35 11.1h-9.17v2.73h6.51c-.33 3.81-3.5 5.44-6.5 5.44C8.36 19.27 5 16.25 5 12c0-4.1 3.2-7.27 7.2-7.27 3.09 0 4.9 1.97 4.9 1.97L19 4.72S16.56 2 12.1 2C6.42 2 2.03 6.8 2.03 12c0 5.05 4.13 10 10.22 10 5.33 0 9.25-3.65 9.25-9.09 0-1.15-.15-1.81-.15-1.81z"/></svg>
                            Buscar imagem
                          </a>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                {/* ── Entrada de Estoque (integrada ao cadastro) ── */}
                <div className="border-t border-gray-100 pt-4 space-y-3">
                  <p className="text-xs font-black text-green-600 uppercase tracking-wider">Entrada de Estoque</p>

                  {isWeighted ? (
                    <>
                      {/* Pesável: Nº Pacotes + Peso por Pacote + Custo por Pacote */}
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                        <div>
                          <label className="block text-xs font-semibold text-gray-500 mb-1">Nº de Pacotes *</label>
                          <Input
                            value={entryQty}
                            onChange={e => setEntryQty(e.target.value)}
                            placeholder="1"
                            type="number"
                            min="1"
                            className="h-10 rounded-xl border-gray-200 font-mono text-sm"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-gray-500 mb-1">Peso por Pacote (g) *</label>
                          <Input
                            value={packageWeightGramsInput}
                            onChange={e => setPackageWeightGramsInput(e.target.value.replace(/\D/g, ''))}
                            placeholder="ex: 5000"
                            type="number"
                            min="1"
                            className="h-10 rounded-xl border-blue-200 font-mono text-sm"
                          />
                          {packageWeightGramsInput && Number(packageWeightGramsInput) > 0 && (
                            <p className="text-[10px] text-blue-400 mt-0.5">
                              = {(Number(packageWeightGramsInput) / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 3 })} kg
                            </p>
                          )}
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-gray-500 mb-1">Custo por Pacote (R$) *</label>
                          <Input
                            value={entryTotalCost}
                            onChange={e => setEntryTotalCost(formatCurrencyInput(e.target.value))}
                            placeholder="0,00"
                            className="h-10 rounded-xl border-gray-200 font-mono text-sm"
                          />
                        </div>
                      </div>

                      {/* Preview pesável */}
                      {weightedEntryPkgCount > 0 && weightedEntryGramsPerPkg > 0 && weightedEntryCostPerPkg > 0 && (
                        <div className="grid grid-cols-2 gap-3">
                          <div className="bg-green-50 border border-green-200 rounded-xl p-3">
                            <p className="text-xs font-semibold text-green-600 mb-1">Total que entrará</p>
                            <p className="text-2xl font-black text-green-700">
                              {weightedEntryTotalKg.toLocaleString('pt-BR', { maximumFractionDigits: 3 })} <span className="text-sm font-black text-green-600">kg</span>
                            </p>
                            <p className="text-[10px] text-green-500 mt-0.5">
                              {weightedEntryPkgCount} pacote{weightedEntryPkgCount !== 1 ? 's' : ''} × {(weightedEntryGramsPerPkg / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 3 })} kg
                            </p>
                          </div>
                          <div className="bg-amber-50 border border-amber-200 rounded-xl p-3">
                            <p className="text-xs font-semibold text-amber-700 mb-1">Custo por kg</p>
                            <p className="text-xl font-black text-amber-700">{formatCurrency(weightedEntryCostPerKg)}</p>
                            <p className="text-[10px] text-amber-500 mt-0.5">
                              {formatCurrency(weightedEntryTotalCost)} ÷ {weightedEntryTotalKg.toLocaleString('pt-BR', { maximumFractionDigits: 3 })} kg
                            </p>
                          </div>
                        </div>
                      )}
                    </>
                  ) : (
                    <>
                      {/* Embalagem + Quantidade + Custo */}
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                        <div>
                          <label className="block text-xs font-semibold text-gray-500 mb-1">Embalagem *</label>
                          <select
                            value={entryType}
                            onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setEntryType(e.target.value)}
                            className="w-full h-10 px-3 rounded-xl border border-gray-200 bg-white text-sm font-bold text-gray-800 focus:border-blue-400 focus:ring-1 focus:ring-blue-300 outline-none transition-all"
                          >
                            {packages.map((pkg: PackageRow) => (
                              <option key={pkg.id} value={pkg.label}>
                                {pkg.label}{pkg.qty > 1 ? ` (${pkg.qty} UN)` : ''}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-gray-500 mb-1">Quantidade *</label>
                          <Input
                            value={entryQty}
                            onChange={e => setEntryQty(e.target.value)}
                            placeholder="1"
                            type="number"
                            min="1"
                            className="h-10 rounded-xl border-gray-200 font-mono text-sm"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-gray-500 mb-1">
                            Custo por {entryType} (R$) *
                          </label>
                          <Input
                            value={entryTotalCost}
                            onChange={e => setEntryTotalCost(formatCurrencyInput(e.target.value))}
                            placeholder="0,00"
                            className="h-10 rounded-xl border-gray-200 font-mono text-sm"
                          />
                        </div>
                      </div>

                      {/* Preço de Venda Atacado — visível direto quando tipo é fardo/caixa */}
                      {entryType !== 'Unidade' && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                          <div>
                            <label className="block text-xs font-semibold text-amber-600 mb-1">
                              Preço de Venda Atacado por {entryType} (R$)
                            </label>
                            <Input
                              value={entryWholesaleInput}
                              onChange={(e: React.ChangeEvent<HTMLInputElement>) => setEntryWholesaleInput(formatCurrencyInput(e.target.value))}
                              placeholder="0,00"
                              className="h-10 rounded-xl border-amber-300 bg-amber-50 font-mono text-sm focus:ring-amber-300"
                            />
                          </div>
                          {entryWholesaleVal > 0 && entryCostPerPkg > 0 && (
                            <div className={`h-10 flex items-center px-3 rounded-xl text-sm font-bold ${entryWholesaleMargem >= 0 ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-600'}`}>
                              {entryWholesaleMargem >= 0 ? '+' : ''}{entryWholesaleMargem.toFixed(1)}% margem
                              <span className="ml-2 font-normal text-xs opacity-70">
                                ({entryWholesaleLucro >= 0 ? '+' : ''}{formatCurrency(entryWholesaleLucro)})
                              </span>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Unidades avulsas */}
                      {entryType !== 'Unidade' && entryTotalCostVal > 0 && (
                        <div className="flex items-center gap-3">
                          <div className="w-48">
                            <label className="block text-xs font-semibold text-gray-500 mb-1">+ Unidades avulsas (opcional)</label>
                            <Input
                              type="number"
                              min="0"
                              value={entryExtraUnits}
                              onChange={(e: React.ChangeEvent<HTMLInputElement>) => setEntryExtraUnits(e.target.value)}
                              placeholder="0"
                              className="h-10 rounded-xl border-gray-200 font-mono text-sm"
                            />
                          </div>
                          {entryExtraUnitsNum > 0 && (
                            <p className="text-xs text-gray-400 mt-5">
                              +{entryExtraUnitsNum} unidade{entryExtraUnitsNum !== 1 ? 's' : ''} soltas ao total
                            </p>
                          )}
                        </div>
                      )}

                      {/* Preview unidade */}
                      {entryTotalUnits > 0 && entryTotalCostVal > 0 && (
                        <div className={`grid gap-3 ${entryType !== 'Unidade' && entryWholesaleVal > 0 ? 'grid-cols-3' : 'grid-cols-2'}`}>
                          <div className="bg-green-50 border border-green-200 rounded-xl p-3">
                            <p className="text-xs font-semibold text-green-600 mb-1">Total que entrará</p>
                            <p className="text-2xl font-black text-green-700">
                              {entryGrandTotalUnits} <span className="text-sm font-black text-green-600">UN</span>
                            </p>
                            {entryType !== 'Unidade' && (
                              <p className="text-[10px] text-green-500 mt-0.5">
                                {entryQtyNum} {entryType.toLowerCase()}s × {entryUnitsPerPkg} UN
                                {entryExtraUnitsNum > 0 ? ` + ${entryExtraUnitsNum} avulsa${entryExtraUnitsNum !== 1 ? 's' : ''}` : ''}
                              </p>
                            )}
                          </div>
                          <div className="bg-amber-50 border border-amber-200 rounded-xl p-3">
                            <p className="text-xs font-semibold text-amber-700 mb-1">Custo unitário</p>
                            <p className="text-xl font-black text-amber-700">{formatCurrency(entryUnitCost)}</p>
                            <p className="text-[10px] text-amber-500 mt-0.5">
                              {formatCurrency(entryGrandTotalCost)} ÷ {entryGrandTotalUnits} UN
                            </p>
                          </div>
                          {entryType !== 'Unidade' && entryWholesaleVal > 0 && (
                            <div className={`border rounded-xl p-3 ${entryWholesaleMargem >= 0 ? 'bg-blue-50 border-blue-200' : 'bg-red-50 border-red-200'}`}>
                              <p className={`text-xs font-semibold mb-1 ${entryWholesaleMargem >= 0 ? 'text-blue-600' : 'text-red-500'}`}>
                                Margem atacado
                              </p>
                              <p className={`text-xl font-black ${entryWholesaleMargem >= 0 ? 'text-blue-700' : 'text-red-600'}`}>
                                {entryWholesaleMargem.toFixed(1)}%
                              </p>
                              <p className="text-[10px] text-blue-500 mt-0.5">
                                lucro {formatCurrency(entryWholesaleLucro)} / {entryType.toLowerCase()}
                              </p>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Definir Preços de Venda */}
                      <div className="border border-dashed border-gray-200 rounded-xl overflow-hidden">
                        <button
                          type="button"
                          onClick={() => setShowEntrySellPrices(v => !v)}
                          className="w-full flex items-center justify-between px-4 py-2.5 text-xs font-semibold text-gray-500 hover:bg-gray-50 transition-colors"
                        >
                          <span>Definir Preços de Venda (opcional)</span>
                          <svg viewBox="0 0 24 24" className={`w-4 h-4 transition-transform ${showEntrySellPrices ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" strokeWidth="2"><path d="M6 9l6 6 6-6"/></svg>
                        </button>
                        {showEntrySellPrices && (
                          <div className="px-4 pb-4 pt-1 grid grid-cols-2 sm:grid-cols-3 gap-2">
                            {priceFields.filter(f => f.visible && f.key !== 'wholesaleMinQty').map(field => (
                              <div key={field.key}>
                                <label className="block text-[10px] font-semibold text-gray-400 mb-1">{field.label}</label>
                                <Input
                                  value={entrySellPrices[field.key] || ''}
                                  onChange={e => setEntrySellPrices(prev => ({ ...prev, [field.key]: formatCurrencyInput(e.target.value) }))}
                                  placeholder="0,00"
                                  className="h-8 rounded-lg border-gray-200 font-mono text-xs"
                                />
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </>
                  )}

                  {/* Data, Fornecedor, Observação */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-gray-500 mb-1">Data da Entrada</label>
                      <Input
                        value={entryDate}
                        onChange={e => setEntryDate(e.target.value)}
                        type="date"
                        className="h-10 rounded-xl border-gray-200 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-500 mb-1">Fornecedor</label>
                      <Input
                        value={entrySupplier}
                        onChange={e => setEntrySupplier(e.target.value)}
                        placeholder="Distribuidora Exemplo"
                        className="h-10 rounded-xl border-gray-200 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-500 mb-1">Observação (opcional)</label>
                      <Input
                        value={entryNotes}
                        onChange={e => setEntryNotes(e.target.value)}
                        placeholder="Ex: Compra de cerveja Skol"
                        className="h-10 rounded-xl border-gray-200 text-sm"
                      />
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={isWeighted ? handleAddStockWeighted : handleAddStock}
                    disabled={isWeighted
                      ? (weightedEntryPkgCount <= 0 || weightedEntryGramsPerPkg <= 0 || weightedEntryCostPerPkg <= 0)
                      : (entryTotalUnits <= 0 || entryTotalCostVal <= 0)
                    }
                    className="w-full h-12 bg-green-600 hover:bg-green-700 disabled:opacity-40 disabled:cursor-not-allowed text-white rounded-xl font-bold text-sm flex items-center justify-center gap-2 transition-colors"
                  >
                    <Plus className="h-5 w-5" />
                    Adicionar ao Estoque
                  </button>

                  {purchaseHistory.length > 0 && (
                    <div className="space-y-2 pt-1">
                      <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Histórico de entradas</p>
                      {purchaseHistory.map((rec: any) => (
                        <div key={rec.id} className="flex items-center justify-between px-3 py-2 bg-gray-50 rounded-xl gap-2">
                          <div className="flex-1 min-w-0">
                            <p className="text-xs font-semibold text-gray-700 truncate">{rec.supplier}</p>
                            <p className="text-[10px] text-gray-400">{new Date(rec.date).toLocaleDateString('pt-BR')}</p>
                          </div>
                          <div className="text-right shrink-0">
                            <p className="text-xs font-bold text-gray-800">{rec.quantity} UN</p>
                            <p className="text-[10px] text-gray-400">{formatCurrency(rec.unitCost)}/un</p>
                          </div>
                          <button
                            type="button"
                            onClick={() => setPurchaseHistory((prev: any[]) => prev.filter((r: any) => r.id !== rec.id))}
                            className="shrink-0 p-1 rounded-lg text-gray-300 hover:text-red-500 hover:bg-red-50 transition-colors"
                            title="Excluir entrada"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* ─── Section 4: Informações ─── */}
            <div ref={secRefs.info}>
              <h2 className="text-sm font-black text-purple-600 mb-3">3. Informações Adicionais</h2>
              <div className="bg-white rounded-2xl border border-gray-100 p-5 space-y-4 shadow-sm">

                {/* Produto pesável */}
                <div className="flex items-center justify-between p-3 rounded-xl bg-blue-50 border border-blue-100">
                  <div>
                    <p className="text-sm font-semibold text-gray-800">Produto pesável (kg)</p>
                    <p className="text-xs text-gray-400">Vendido por peso no PDV</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsWeighted(v => !v)}
                    className={`w-11 h-6 rounded-full transition-colors relative flex-shrink-0 ${isWeighted ? 'bg-blue-500' : 'bg-gray-200'}`}
                  >
                    <div className={`w-4 h-4 bg-white rounded-full absolute top-1 shadow transition-all ${isWeighted ? 'right-1' : 'left-1'}`} />
                  </button>
                </div>
                {isWeighted && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-gray-500 mb-1">Preço por Kg (R$)</label>
                      <Input value={pricePerKgInput} onChange={e => setPricePerKgInput(formatCurrencyInput(e.target.value))} placeholder="0,00" className="h-10 rounded-xl border-blue-200 font-mono" />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-500 mb-1">Peso do Pacote (g)</label>
                      <Input
                        value={packageWeightGramsInput}
                        onChange={e => setPackageWeightGramsInput(e.target.value.replace(/\D/g, ''))}
                        placeholder="ex: 5000 (= 5 kg)"
                        type="number"
                        min="1"
                        className="h-10 rounded-xl border-blue-200 font-mono"
                      />
                      {packageWeightGramsInput && Number(packageWeightGramsInput) > 0 && (
                        <p className="text-xs text-blue-500 mt-1">
                          = {(Number(packageWeightGramsInput) / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 3 })} kg por pacote
                        </p>
                      )}
                    </div>
                  </div>
                )}

                {/* Promoção */}
                <div className="flex items-center justify-between p-3 rounded-xl bg-orange-50 border border-orange-100">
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
                    <label className="block text-xs font-semibold text-gray-500 mb-1">Preço Promocional (R$)</label>
                    <Input value={promoPriceInput} onChange={e => setPromoPriceInput(formatCurrencyInput(e.target.value))} placeholder="0,00" className="h-10 rounded-xl border-orange-200 font-mono" />
                  </div>
                )}
              </div>
            </div>

            {/* ─── Section 5: Embalagens ─── */}
            <div ref={secRefs.embalagens}>
              <button
                type="button"
                onClick={() => setShowEmbalagens((v: boolean) => !v)}
                className="w-full flex items-center justify-between mb-3"
              >
                <h2 className="text-sm font-black text-blue-600">4. Embalagens do Produto</h2>
                {showEmbalagens ? <ChevronDown className="w-4 h-4 text-blue-400" /> : <ChevronRight className="w-4 h-4 text-blue-400" />}
              </button>
              {!showEmbalagens && (
                <p className="text-xs text-gray-400 mb-3 -mt-2">
                  {packages.length} embalagem{packages.length !== 1 ? 's' : ''} configurada{packages.length !== 1 ? 's' : ''} · clique para expandir
                </p>
              )}
              {showEmbalagens && <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
                <table className="w-full">
                  <thead>
                    <tr className="border-b border-gray-100 bg-gray-50">
                      <th className="text-left text-[11px] font-bold text-gray-500 px-4 py-3 uppercase tracking-wider">Tipo de Embalagem</th>
                      <th className="text-left text-[11px] font-bold text-gray-500 px-4 py-3 uppercase tracking-wider">Quantidade em UN</th>
                      <th className="text-left text-[11px] font-bold text-gray-500 px-4 py-3 uppercase tracking-wider">Descrição</th>
                      <th className="text-right text-[11px] font-bold text-gray-500 px-4 py-3 uppercase tracking-wider">Ações</th>
                    </tr>
                  </thead>
                  <tbody>
                    {packages.map((pkg) => (
                      <tr key={pkg.id} className="border-b border-gray-50 hover:bg-gray-50/50 transition-colors">
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2.5">
                            <div className="w-9 h-9 rounded-xl bg-gray-50 border border-gray-100 flex items-center justify-center flex-shrink-0">
                              {getPkgIcon(pkg.label)}
                            </div>
                            {editingPkgId === pkg.id && pkg.editable ? (
                              <Input
                                value={pkg.label}
                                onChange={e => setPackages(prev => prev.map(p => p.id === pkg.id ? { ...p, label: e.target.value } : p))}
                                onBlur={() => setEditingPkgId(null)}
                                className="h-7 w-24 rounded-lg text-xs border-blue-300"
                                autoFocus
                              />
                            ) : (
                              <span className="text-sm font-semibold text-gray-800">{pkg.label}</span>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          {pkg.editable ? (
                            <Input
                              value={String(pkg.qty)}
                              onChange={e => {
                                const v = parseInt(e.target.value) || 1;
                                setPackages(prev => prev.map(p => p.id === pkg.id ? { ...p, qty: v } : p));
                              }}
                              type="number"
                              min="1"
                              className="h-8 w-24 rounded-xl border-gray-200 text-sm font-mono text-center"
                            />
                          ) : (
                            <div className="h-8 w-24 flex items-center px-3 bg-gray-50 rounded-xl border border-gray-100 text-sm font-mono text-gray-400">
                              1
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <span className="text-sm text-gray-500">
                            {pkg.qty === 1
                              ? `1 ${pkg.label.toLowerCase()}`
                              : `1 ${pkg.label.toLowerCase()} = ${pkg.qty} unidades`
                            }
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            {pkg.editable && (
                              <button
                                type="button"
                                onClick={() => setEditingPkgId(pkg.id)}
                                className="w-7 h-7 rounded-lg flex items-center justify-center text-gray-400 hover:text-blue-600 hover:bg-blue-50 transition-colors"
                              >
                                <Edit2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                            {pkg.editable && packages.length > 1 && (
                              <button
                                type="button"
                                onClick={() => setPackages(prev => prev.filter(p => p.id !== pkg.id))}
                                className="w-7 h-7 rounded-lg flex items-center justify-center text-gray-400 hover:text-red-600 hover:bg-red-50 transition-colors"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {/* ── Inline new-package form ── */}
                <div className="border-t border-gray-100 px-4 py-3 bg-gray-50/60">
                  <p className="text-[11px] font-bold text-gray-400 uppercase tracking-wider mb-2">Nova Embalagem</p>
                  <div className="flex items-center gap-2">
                    <div className="flex-1">
                      <Input
                        placeholder="Nome (ex: Fardo, Caixa, Pack…)"
                        value={newPkgLabel}
                        onChange={e => setNewPkgLabel(e.target.value)}
                        onKeyDown={e => e.key === 'Enter' && confirmAddPackage()}
                        className="h-8 text-sm rounded-xl border-gray-200"
                      />
                    </div>
                    <div className="w-20">
                      <Input
                        type="number"
                        min="1"
                        placeholder="UN"
                        value={newPkgQty}
                        onChange={e => setNewPkgQty(e.target.value)}
                        onKeyDown={e => e.key === 'Enter' && confirmAddPackage()}
                        className="h-8 text-sm rounded-xl border-gray-200 text-center font-mono"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={confirmAddPackage}
                      disabled={!newPkgLabel.trim()}
                      className="h-8 px-3 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:bg-gray-200 disabled:text-gray-400 text-white text-sm font-bold transition-colors flex items-center gap-1"
                    >
                      <Plus className="h-3.5 w-3.5" /> Salvar
                    </button>
                  </div>
                </div>
              </div>}
            </div>

            <div className="h-2" />
          </div>

          {/* Tip footer */}
          <div className="flex-shrink-0 bg-blue-50 border-t border-blue-100 px-5 py-3 flex items-center gap-2">
            <span className="text-sm">💡</span>
            <p className="text-xs text-blue-700 font-medium">
              <strong>Dica:</strong> Você pode vender por unidade, fardo ou caixa. O sistema sempre baixará do estoque em <strong>UNIDADES</strong> automaticamente.
            </p>
          </div>
        </div>

        {/* ════════════════════════════════════════
            RIGHT PANEL
        ════════════════════════════════════════ */}
        <div
          ref={secRefs.precos}
          className="w-full xl:w-72 flex-shrink-0 bg-white border-t xl:border-t-0 xl:border-l border-gray-100 flex flex-col xl:sticky xl:top-0 xl:self-start xl:max-h-[calc(100vh-60px)] xl:overflow-y-auto"
        >
          {/* ── Preview de Conversão ── */}
          <div className="border-b border-gray-100">
            <button
              type="button"
              onClick={() => setShowConversaoPreview((v: boolean) => !v)}
              className="w-full flex items-center justify-between px-4 py-3 hover:bg-gray-50 transition-colors"
            >
              <p className="text-xs font-bold text-blue-700 uppercase tracking-wider">Preview de Conversão</p>
              {showConversaoPreview ? <ChevronDown className="w-4 h-4 text-blue-400" /> : <ChevronRight className="w-4 h-4 text-blue-400" />}
            </button>
            {showConversaoPreview && (
              <div className="px-4 pb-4 space-y-2">
                {packages.map((pkg: PackageRow) => (
                  <div key={pkg.id} className="flex items-center justify-between text-sm">
                    <span className="text-gray-600">1 {pkg.label.toLowerCase()}</span>
                    <div className="flex items-center gap-2 text-gray-400">=</div>
                    <span className="bg-blue-100 text-blue-700 font-bold px-2 py-0.5 rounded-full text-xs">
                      {pkg.qty} UN
                    </span>
                  </div>
                ))}
                <div className="mt-2 bg-blue-50 rounded-xl p-3 flex gap-2">
                  <div className="text-blue-500 mt-0.5 flex-shrink-0">ℹ</div>
                  <p className="text-xs text-blue-600 leading-relaxed">
                    Estoque sempre em <strong>UNIDADES (UN)</strong>. Fardo e caixa são apenas conversões.
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* ── Preços de Venda ── */}
          <div className="p-4 flex-1 space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-xs font-bold text-orange-600 uppercase tracking-wider">2. Preços de Venda</p>
              <button
                type="button"
                onClick={() => setIsPriceEditing(v => !v)}
                className={`flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-bold transition-colors ${
                  isPriceEditing
                    ? 'bg-orange-100 text-orange-600 border border-orange-300'
                    : 'bg-gray-100 text-gray-500 hover:bg-orange-50 hover:text-orange-600 border border-gray-200'
                }`}
              >
                <svg viewBox="0 0 24 24" className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth="2">
                  <circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>
                </svg>
                {isPriceEditing ? 'Fechar' : 'Configurar'}
              </button>
            </div>

            {/* Edit mode: configure labels, visibility and required */}
            {isPriceEditing && (
              <div className="bg-orange-50 border border-orange-200 rounded-xl p-3 space-y-3">
                <p className="text-[10px] font-bold text-orange-600 uppercase tracking-wider">Ativar / Renomear / Obrigatório</p>
                <div className="flex items-center gap-3 text-[9px] text-gray-400 font-bold uppercase tracking-wider px-0.5">
                  <span className="w-8 shrink-0 text-center">Ativo</span>
                  <span className="flex-1">Nome do campo</span>
                  <span className="w-8 shrink-0 text-center text-red-400">Obrig.</span>
                </div>
                {PRICE_SECTIONS.map(section => (
                  <div key={section.key}>
                    <p className={`text-[9px] font-black uppercase tracking-wider mb-1.5 ${section.text}`}>{section.label}</p>
                    <div className="space-y-1.5">
                      {section.fields.map(key => {
                        const field = priceFields.find(f => f.key === key);
                        if (!field) return null;
                        return (
                          <div key={key} className="flex items-center gap-2">
                            {/* Toggle visível */}
                            <button
                              type="button"
                              onClick={() => {
                                const updated = priceFields.map(f => f.key === key ? { ...f, visible: !f.visible } : f);
                                setPriceFields(updated);
                                savePriceFields(updated);
                              }}
                              className={`w-8 h-5 rounded-full relative flex-shrink-0 transition-colors ${field.visible ? 'bg-orange-500' : 'bg-gray-300'}`}
                            >
                              <div className={`w-3.5 h-3.5 bg-white rounded-full absolute top-0.5 shadow transition-all ${field.visible ? 'right-0.5' : 'left-0.5'}`} />
                            </button>
                            {/* Nome do campo */}
                            <input
                              value={field.label}
                              onChange={e => setPriceFields(prev => prev.map(f => f.key === key ? { ...f, label: e.target.value } : f))}
                              onBlur={() => savePriceFields(priceFields)}
                              className="flex-1 h-7 px-2 text-xs rounded-lg border border-orange-200 bg-white focus:outline-none focus:ring-1 focus:ring-orange-400 text-gray-700"
                            />
                            {/* Toggle obrigatório */}
                            <button
                              type="button"
                              title={field.required ? 'Campo obrigatório (clique para tornar opcional)' : 'Campo opcional (clique para tornar obrigatório)'}
                              onClick={() => {
                                const updated = priceFields.map(f => f.key === key ? { ...f, required: !f.required } : f);
                                setPriceFields(updated);
                                savePriceFields(updated);
                              }}
                              className={`w-8 h-7 rounded-lg border-2 flex-shrink-0 flex items-center justify-center font-black text-sm transition-all ${field.required ? 'border-red-400 bg-red-50 text-red-500' : 'border-gray-200 bg-white text-gray-300 hover:border-red-300 hover:text-red-300'}`}
                            >
                              *
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() => {
                    const reset = DEFAULT_PRICE_FIELDS.map(d => ({ ...d }));
                    setPriceFields(reset);
                    savePriceFields(reset);
                  }}
                  className="w-full text-[10px] text-orange-500 hover:text-orange-700 font-semibold mt-1 transition-colors"
                >
                  Restaurar nomes padrão
                </button>
              </div>
            )}

            {/* ── AJUSTE DIRETO ── */}
            <div className="rounded-xl border border-blue-200 bg-blue-50 p-3 space-y-2">
              <div className="flex items-center justify-between">
                <p className="text-[10px] font-black text-blue-700 uppercase tracking-wider">✏️ Ajuste Direto</p>
                <span className="text-[9px] text-blue-400 font-medium">sem registro no histórico</span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-semibold text-gray-600 mb-1">Estoque (UN)</label>
                  <Input
                    value={String(currentStock)}
                    onChange={e => setCurrentStock(parseFloat(e.target.value) || 0)}
                    type="number"
                    min="0"
                    placeholder="0"
                    className="h-9 rounded-xl font-mono text-sm border-blue-200 bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-gray-600 mb-1">Custo unit. (R$)</label>
                  <Input
                    ref={buyPriceRef}
                    value={buyPriceInput}
                    onChange={e => { setBuyPriceInput(formatCurrencyInput(e.target.value)); if (errorField === 'buyPrice') setErrorField(null); }}
                    placeholder="0,00"
                    className={`h-9 rounded-xl font-mono text-sm transition-colors ${errorField === 'buyPrice' ? 'border-red-400 ring-2 ring-red-200 bg-red-50' : 'border-blue-200 bg-white'}`}
                  />
                </div>
              </div>

              {/* ── Simulador de Preço ── */}
              {buyPrice > 0 && (
                <div className="bg-white rounded-xl border border-blue-100 p-2.5 space-y-1.5">
                  <p className="text-[10px] font-bold text-blue-500 uppercase tracking-wider">Simulador de Preço</p>
                  <div className="flex items-center gap-2">
                    <Input
                      value={simPriceInput}
                      onChange={e => setSimPriceInput(formatCurrencyInput(e.target.value))}
                      placeholder="Digite um preço…"
                      className="h-8 rounded-lg font-mono text-sm border-blue-200 flex-1"
                    />
                    {(() => {
                      const simVal = parseCurrency(simPriceInput);
                      if (!simVal || simVal <= 0) return (
                        <span className="text-[11px] text-gray-300 shrink-0 whitespace-nowrap">→ lucro?</span>
                      );
                      const lucro = Math.round((simVal - buyPrice) * 100) / 100;
                      const margem = (lucro / simVal) * 100;
                      const pos = lucro >= 0;
                      return (
                        <div className="text-right shrink-0">
                          <span className={`text-sm font-black ${pos ? 'text-green-600' : 'text-red-500'}`}>
                            {pos ? '+' : ''}{margem.toFixed(1)}%
                          </span>
                          <span className="text-[10px] text-gray-400 ml-1 whitespace-nowrap">
                            ({pos ? '+' : ''}{formatCurrency(lucro)})
                          </span>
                        </div>
                      );
                    })()}
                  </div>
                </div>
              )}
            </div>

            {/* ── Price sections ── */}
            {(() => {
              const stateMap: Record<string, { value: string; onChange: (v: string) => void; isNum?: boolean }> = {
                sellPrice:         { value: sellPriceInput,         onChange: v => { setSellPriceInput(v); if (errorField === 'sellPrice') setErrorField(null); } },
                promoPrice:        { value: promoPriceInput,        onChange: v => setPromoPriceInput(v) },
                boxPrice:          { value: boxPriceInput,          onChange: v => { setBoxPriceInput(v); if (errorField === 'boxPrice') setErrorField(null); } },
                wholesalePrice:    { value: wholesalePriceInput,    onChange: v => { setWholesalePriceInput(v); if (errorField === 'wholesalePrice') setErrorField(null); } },
                wholesaleMinQty:   { value: wholesaleMinQtyInput,   onChange: v => { setWholesaleMinQtyInput(v); if (errorField === 'wholesaleMinQty') setErrorField(null); }, isNum: true },
                wholesaleBoxPrice: { value: wholesaleBoxPriceInput, onChange: v => { setWholesaleBoxPriceInput(v); if (errorField === 'wholesaleBoxPrice') setErrorField(null); } },
                atacarejoPrice:    { value: atacarejoPriceInput,    onChange: v => { setAtacarejoPriceInput(v); if (errorField === 'atacarejoPrice') setErrorField(null); } },
                ifoodPrice:        { value: ifoodPriceInput,        onChange: v => { setIfoodPriceInput(v); if (errorField === 'ifoodPrice') setErrorField(null); } },
                repricePrice:      { value: repricePriceInput,      onChange: v => { setRepricePriceInput(v); if (errorField === 'repricePrice') setErrorField(null); } },
              };
              return PRICE_SECTIONS.map(section => {
                const sectionFields = section.fields
                  .map(key => priceFields.find(f => f.key === key))
                  .filter(Boolean) as PriceFieldConfig[];
                const visibleFields = isPriceEditing ? sectionFields : sectionFields.filter(f => f.visible);
                if (visibleFields.length === 0) return null;
                return (
                  <div key={section.key} className={`rounded-xl border ${section.border} ${section.bg} p-3 space-y-2`}>
                    <p className={`text-[10px] font-black uppercase tracking-wider ${section.text}`}>{section.label}</p>
                    <div className="grid grid-cols-2 gap-2">
                      {visibleFields.map(field => {
                        const s = stateMap[field.key];
                        if (!s) return null;
                        const isRequired = !!field.required;
                        const isErr = errorField === field.key;
                        const isFullWidth = field.key === 'boxPrice' || field.key === 'atacarejoPrice' || field.key === 'wholesaleBoxPrice';
                        return (
                          <div key={field.key} className={`${isFullWidth ? 'col-span-2' : ''} ${!field.visible && isPriceEditing ? 'opacity-40' : ''}`}>
                            <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                              {field.label}{!s.isNum ? ' (R$)' : ''}{isRequired ? <span className="text-red-500 ml-0.5">*</span> : ''}
                            </label>
                            <Input
                              ref={field.key === 'sellPrice' ? sellPriceRef : undefined}
                              value={s.value}
                              onChange={e => s.onChange(s.isNum ? e.target.value : formatCurrencyInput(e.target.value))}
                              placeholder={s.isNum ? '0' : '0,00'}
                              type={s.isNum ? 'number' : undefined}
                              className={`h-9 rounded-xl font-mono text-sm bg-white transition-colors ${isErr ? 'border-red-400 ring-2 ring-red-200 bg-red-50' : 'border-gray-200'}`}
                            />
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              });
            })()}

            {/* Lucro / Margem — todas as modalidades com preço definido */}
            {buyPrice > 0 && (sellPrice > 0 || boxPrice > 0 || parseCurrency(wholesalePriceInput) > 0 || parseCurrency(wholesaleBoxPriceInput) > 0 || atacarejoPrice > 0) && (() => {
              const wPrice = parseCurrency(wholesalePriceInput) || 0;
              const wBoxPrice = parseCurrency(wholesaleBoxPriceInput) || 0;
              const rows: { label: string; sell: number; cost: number }[] = [];
              if (sellPrice > 0)    rows.push({ label: 'Varejo / unidade',                         sell: sellPrice,      cost: buyPrice });
              if (wPrice > 0)       rows.push({ label: 'Atacado / unidade',                        sell: wPrice,         cost: buyPrice });
              if (atacarejoPrice > 0) rows.push({ label: 'Atacarejo / unidade',                    sell: atacarejoPrice, cost: buyPrice });
              if (boxPrice > 0)     rows.push({ label: `Varejo — ${boxLabelCalc} c/ ${boxQtyCalc} UN`,   sell: boxPrice,   cost: boxCostTotal });
              if (wBoxPrice > 0)    rows.push({ label: `Atacado — ${boxLabelCalc} c/ ${boxQtyCalc} UN`,  sell: wBoxPrice,  cost: boxCostTotal });
              return (
                <div className="rounded-xl border border-orange-200 bg-orange-50 p-3 space-y-2">
                  <p className="text-[10px] font-black text-orange-600 uppercase tracking-wider">Lucro / Margem</p>
                  {rows.map(r => {
                    const lucro = Math.round((r.sell - r.cost) * 100) / 100;
                    const margem = r.sell > 0 ? (lucro / r.sell) * 100 : 0;
                    const pos = lucro >= 0;
                    return (
                      <div key={r.label} className="flex items-center justify-between">
                        <span className="text-[11px] text-orange-700 font-semibold">{r.label}</span>
                        <div className="flex items-center gap-2">
                          <span className={`text-[12px] font-black ${pos ? 'text-orange-600' : 'text-red-600'}`}>
                            {pos ? '+' : ''}{formatCurrency(lucro)}
                          </span>
                          <span className={`text-[11px] font-bold px-1.5 py-0.5 rounded-lg ${pos ? 'bg-orange-100 text-orange-700' : 'bg-red-100 text-red-600'}`}>
                            {pos ? '+' : ''}{margem.toFixed(1)}%
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            })()}
          </div>

          {/* ── Buttons ── */}
          <div className="p-4 border-t border-gray-100 space-y-2 flex-shrink-0">
            <Button
              type="button"
              onClick={handleSave}
              disabled={isSaving}
              className="w-full h-11 bg-gray-900 hover:bg-gray-800 text-white rounded-xl font-bold text-sm"
            >
              {isSaving ? 'Salvando...' : isEdit ? '💾 Salvar Produto' : '💾 Salvar Produto'}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => navigate('/produtos')}
              className="w-full h-9 rounded-xl border-gray-200 text-gray-600 text-sm font-medium"
            >
              Cancelar
            </Button>
          </div>
        </div>
        </div>
      </div>
    </div>
  );
}
