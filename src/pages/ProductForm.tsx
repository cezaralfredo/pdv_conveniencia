import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
  getProducts, saveProduct, Product, getCategories, getCompanySettings, apiFetch, Category
} from '@/store/data';
import { useDataSync } from '@/hooks/useDataSync';
import { formatCurrency, parseCurrency, formatCurrencyInput } from '@/lib/utils';
import { calcWeightedAvgCost, calcSimulatorPrice } from '@/lib/pricing';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import {
  ChevronLeft, ChevronDown, ChevronRight, Package, Layers, DollarSign, Info, Upload, Plus, Edit2, Trash2, X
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
  { id: 'dados',      label: 'Dados',      sub: 'Nome, categoria, unidade base', Icon: Package,    num: 1 },
  { id: 'embalagens', label: 'Embalagens', sub: 'Conversões por embalagem',      Icon: Layers,     num: 2 },
  { id: 'estoque',    label: 'Estoque',    sub: 'Entrada de mercadoria',         Icon: Info,       num: 3 },
  { id: 'precos',     label: 'Preços',     sub: 'Configurar preços de venda',    Icon: DollarSign, num: 4, modal: true },
  { id: 'resumo',     label: 'Resumo',     sub: 'Custo, margem e estoque',       Icon: Info,       num: 5 },
];

const BASE_UNITS = [
  { value: 'UN',    label: 'Unidade (UN)',    desc: 'Lata, garrafa, unidade, peça…' },
  { value: 'CX',    label: 'Caixa (CX)',      desc: 'Produtos controlados por caixa' },
  { value: 'FD',    label: 'Fardo (FD)',      desc: 'Produtos controlados por fardo' },
  { value: 'CTLA',  label: 'Cartela (CTLA)',  desc: 'Cartela, blister, pack…' },
  { value: 'MRC',   label: 'Marca (MRC)',     desc: 'Caixinha/mark de cigarro, etc.' },
  { value: 'KG',    label: 'Quilograma (KG)', desc: 'Linguiça, queijo, frios a granel…' },
  { value: 'G',     label: 'Grama (G)',       desc: 'Especiarias, produtos leves…' },
  { value: 'L',     label: 'Litro (L)',       desc: 'Bebidas a granel, água…' },
  { value: 'ML',    label: 'Mililitro (ML)',  desc: 'Xaropes, bebidas medidas…' },
] as const;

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
  const [showAllEntryPkgs, setShowAllEntryPkgs] = useState(false);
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
  // Mapa pkg.id → quantidade informada (entrada multi-embalagem)
  const [entryQtys, setEntryQtys] = useState<Record<string, string>>({});
  const [entryTotalCost, setEntryTotalCost] = useState('');
  const [entryCostMode, setEntryCostMode] = useState<'per_pkg' | 'total'>('per_pkg');
  const [entryExtraUnits, setEntryExtraUnits] = useState('');
  const [entryWholesaleInput, setEntryWholesaleInput] = useState('');
  const [showAdjustStock, setShowAdjustStock] = useState(false);
  const [adjustStockInput, setAdjustStockInput] = useState('');
  const [adjustStockMode, setAdjustStockMode] = useState<'add' | 'sub' | 'set'>('add');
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

  const [isSaving, setIsSaving] = useState(false);
  const [activeStep, setActiveStep] = useState('dados');
  const [showPriceModal, setShowPriceModal] = useState(false);
  const [activePriceTab, setActivePriceTab] = useState('varejo');
  const [expandedPriceSections, setExpandedPriceSections] = useState<string[]>([]);
  const [simMarginInput, setSimMarginInput] = useState('');
  const [simMode, setSimMode] = useState<'markup' | 'margem' | 'preco'>('preco');

  // ── Base unit ──
  const [baseUnit, setBaseUnit] = useState<'UN' | 'CX' | 'FD' | 'CTLA' | 'MRC' | 'KG' | 'G' | 'L' | 'ML'>('UN');

  const secRefs = {
    dados:      useRef<HTMLDivElement>(null),
    embalagens: useRef<HTMLDivElement>(null),
    precos:     useRef<HTMLDivElement>(null),
    estoque:    useRef<HTMLDivElement>(null),
    resumo:     useRef<HTMLDivElement>(null),
    info:       useRef<HTMLDivElement>(null),
    cadastro:   useRef<HTMLDivElement>(null),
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
    // Restore entryType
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
    const restoredUnit = (p.unit || (p.isWeighted ? 'KG' : 'UN')) as string;
    setBaseUnit(restoredUnit as 'UN' | 'CX' | 'FD' | 'CTLA' | 'MRC' | 'KG' | 'G' | 'L' | 'ML');
    const _baseLabelMap: Record<string, string> = { UN: 'Unidade', CX: 'CX', FD: 'FD', CTLA: 'Cartela', MRC: 'Marca', KG: 'KG', G: 'G', L: 'L', ML: 'ML' };
    const _baseLabel = _baseLabelMap[restoredUnit] || 'Unidade';
    setPackages(prev => prev.map(pkg => pkg.qty === 1 ? { ...pkg, label: _baseLabel } : pkg));
  }, [existingProduct]);

  const savePriceFields = useCallback((fields: PriceFieldConfig[]) => {
    apiFetch('/api/companySettings/priceFieldsConfig', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ priceFieldsConfig: JSON.stringify(fields) }),
    }).catch(() => {});
  }, []);

  // Open relevant price sections when the modal is first shown
  useEffect(() => {
    if (!showPriceModal) return;
    const open: string[] = [];
    if (wholesalePriceInput || atacarejoPriceInput) open.push('atacado');
    if (boxPriceInput || wholesaleBoxPriceInput) open.push('caixa');
    if (ifoodPriceInput || repricePriceInput) open.push('extras');
    setExpandedPriceSections(open);
  }, [showPriceModal]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Derived values ──
  const buyPrice = parseCurrency(buyPriceInput) || 0;
  const sellPrice = parseCurrency(sellPriceInput) || 0;
  const boxPrice = parseCurrency(boxPriceInput) || 0;
  const atacarejoPrice = parseCurrency(atacarejoPriceInput) || 0;
  const ifoodPrice = parseCurrency(ifoodPriceInput) || 0;
  const promoPrice = parseCurrency(promoPriceInput) || 0;

  // Entry — multi-embalagem: total em unidades base = Σ(qty[pkg.id] * pkg.qty)
  const multiTotalUnits = packages.reduce((sum, pkg) => {
    return sum + (parseFloat(entryQtys[pkg.id] || '0') || 0) * pkg.qty;
  }, 0);
  // entryPkg fica como a embalagem "Unidade" (qty=1) para que entryQtyNum já seja em base units
  const entryPkg = packages.find(p => p.qty === 1) || packages[0];
  const entryUnitsPerPkg = 1;
  const entryQtyNum = multiTotalUnits;                      // total em unidades base
  const entryTotalUnits = multiTotalUnits;
  const entryCostRaw = parseCurrency(entryTotalCost) || 0;
  // entryCostMode: 'per_pkg' → custo por unidade base; 'total' → custo total da compra
  const entryTotalCostVal = entryCostMode === 'total' ? entryCostRaw : entryQtyNum * entryCostRaw;
  const entryCostPerPkg = entryCostMode === 'total'
    ? (entryQtyNum > 0 ? entryCostRaw / entryQtyNum : 0)
    : entryCostRaw;
  const entryUnitCost = entryTotalUnits > 0 && entryTotalCostVal > 0 ? entryTotalCostVal / entryTotalUnits : 0;
  const entryExtraUnitsNum = parseFloat(entryExtraUnits) || 0;
  const entryGrandTotalUnits = entryTotalUnits + entryExtraUnitsNum;
  const entryGrandTotalCost = entryTotalCostVal + entryExtraUnitsNum * entryUnitCost;
  const entryWholesaleVal = parseCurrency(entryWholesaleInput) || 0;
  const entryWholesaleMargem = entryWholesaleVal > 0 && entryCostPerPkg > 0
    ? ((entryWholesaleVal - entryCostPerPkg) / entryWholesaleVal) * 100
    : 0;
  const entryWholesaleLucro = entryWholesaleVal - entryCostPerPkg;

  // ── Weighted entry derived values (kept for compat) ──
  const weightedEntryPkgCount = parseFloat(entryQty) || 0;
  const weightedEntryGramsPerPkg = parseFloat(packageWeightGramsInput) || 0;
  const weightedEntryTotalGrams = weightedEntryPkgCount * weightedEntryGramsPerPkg;
  const weightedEntryTotalKg = weightedEntryTotalGrams / 1000;
  const weightedEntryCostPerPkg = parseCurrency(entryTotalCost) || 0;
  const weightedEntryTotalCost = weightedEntryPkgCount * weightedEntryCostPerPkg;
  const weightedEntryCostPerKg = weightedEntryTotalKg > 0 ? weightedEntryTotalCost / weightedEntryTotalKg : 0;

  // Entry unified: total in base unit and cost per base unit (respects costMode)
  const unifiedTotalBase = entryQtyNum * entryPkg.qty;
  const unifiedCostPerBase = unifiedTotalBase > 0 && entryTotalCostVal > 0
    ? entryTotalCostVal / unifiedTotalBase
    : 0;

  // ── Custo médio ponderado (CMP) preview ──
  // Custo médio que o produto terá APÓS esta entrada ser confirmada
  const entryNewAvgCost = unifiedTotalBase > 0 && unifiedCostPerBase > 0
    ? calcWeightedAvgCost(currentStock, buyPrice, unifiedTotalBase, unifiedCostPerBase)
    : 0;
  // Estoque e valor total em estoque após a entrada
  const entryNewStockTotal = currentStock + unifiedTotalBase;
  const entryNewStockValue = entryNewAvgCost > 0
    ? Math.round(entryNewAvgCost * entryNewStockTotal * 100) / 100
    : 0;

  // Lucro/margem na caixa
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

  // ── Helpers ──
  // Rounds stock to the appropriate precision for the base unit
  const roundStock = (v: number) =>
    baseUnit === 'UN' ? Math.round(v) : Math.round(v * 1000) / 1000;

  // ── Handlers ──
  const handleAddStock = () => {
    if (entryQtyNum <= 0) {
      toast.warning('Informe a quantidade a adicionar.');
      return;
    }

    // Rule 1: UN products cannot have decimal stock
    const rawTotal = entryGrandTotalUnits;
    if (baseUnit === 'UN' && !Number.isInteger(rawTotal)) {
      toast.error(`Produto ${baseUnit} não aceita quantidade decimal. Use valores inteiros (ex: 10, 24, 48).`);
      return;
    }

    const finalUnits = roundStock(rawTotal);
    const finalCost = entryGrandTotalCost;
    const finalUnitCost = finalUnits > 0 && finalCost > 0 ? finalCost / finalUnits : entryUnitCost;

    // Custo médio ponderado: só atualiza se custo foi informado
    const newAvgCost = finalCost > 0
      ? calcWeightedAvgCost(currentStock, buyPrice, finalUnits, finalUnitCost)
      : buyPrice;

    const record = {
      id: Date.now().toString(),
      date: entryDate,
      supplier: entrySupplier || 'Fornecedor não informado',
      quantity: finalUnits,
      totalValue: finalCost,
      unitCost: finalUnitCost, // custo desta entrada (não o médio)
    };
    setCurrentStock(prev => roundStock(prev + finalUnits));
    setPurchaseHistory(prev => [record, ...prev]);
    if (finalCost > 0) setBuyPriceInput(newAvgCost.toFixed(2).replace('.', ','));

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
    setEntryQtys({});
    setEntryTotalCost('');
    setEntryExtraUnits('');
    setEntryWholesaleInput('');
    setEntrySupplier('');
    setEntryNotes('');
    setEntrySellPrices({});
    const costMsg = finalCost > 0 ? `. Custo médio: ${formatCurrency(newAvgCost)}/${baseUnit}` : '';
    toast.success(`+${finalUnits} ${baseUnit} adicionados${costMsg}`);
  };

  const handleAddStockWeighted = () => {
    if (weightedEntryPkgCount <= 0 || weightedEntryGramsPerPkg <= 0) {
      toast.warning('Preencha nº de pacotes e o peso por pacote.');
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
    const weightedNewAvgCost = weightedEntryTotalCost > 0
      ? calcWeightedAvgCost(currentStock, buyPrice, weightedEntryTotalKg, weightedEntryCostPerKg)
      : buyPrice;
    setCurrentStock(prev => Math.round((prev + weightedEntryTotalKg) * 1000) / 1000);
    if (weightedEntryTotalCost > 0) setBuyPriceInput(weightedNewAvgCost.toFixed(2).replace('.', ','));
    setPurchaseHistory(prev => [record, ...prev]);
    setEntryQty('1');
    setEntryTotalCost('');
    setEntrySupplier('');
    setEntryNotes('');
    const costMsg = weightedEntryTotalCost > 0 ? `. Custo médio: ${formatCurrency(weightedNewAvgCost)}/${baseUnit}` : '';
    toast.success(`+${weightedEntryTotalKg.toLocaleString('pt-BR', { maximumFractionDigits: 3 })} ${baseUnit} adicionados${costMsg}`);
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
    const qty = (baseUnit === 'UN' ? parseInt(newPkgQty) : parseFloat(newPkgQty)) || 0;
    // Rule 4: no zero or negative conversion factors
    if (qty <= 0) {
      toast.error('O fator de conversão deve ser maior que zero.');
      return;
    }
    if (baseUnit === 'UN' && !Number.isInteger(qty)) {
      toast.error('Para produtos em UN, o fator de conversão deve ser um número inteiro.');
      return;
    }
    setPackages(prev => [...prev, { id: `pkg-${Date.now()}`, label: lbl, qty, editable: true }]);
    setNewPkgLabel('');
    setNewPkgQty(baseUnit === 'UN' ? '6' : '5');
  };

  const focusField = (ref: React.RefObject<HTMLInputElement | null>, field: string) => {
    setErrorField(field);
    ref.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setTimeout(() => ref.current?.focus(), 300);
    setTimeout(() => setErrorField(null), 3000);
  };

  const handleSave = async () => {
    if (isSaving) return;
    if (!name.trim()) { toast.warning('Informe o nome do produto.'); focusField(nameRef, 'name'); return; }
    if (!buyPriceInput) { toast.warning('Informe o preço de custo.'); focusField(buyPriceRef, 'buyPrice'); return; }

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
    const primaryPkg = packages.find((p: PackageRow) => p.label === entryType)
      || packages.find((p: PackageRow) => p.qty > 1)
      || packages[0];
    const product: Product = {
      id: existingProduct?.id || Date.now().toString(),
      code: existingProduct?.code,
      name: name.trim(),
      description: description.trim() || undefined,
      category,
      unit: baseUnit,
      buyPrice: parseCurrency(buyPriceInput),
      sellPrice: parseCurrency(sellPriceInput),
      isWeighted: (['KG','G','L','ML'] as string[]).includes(baseUnit),
      pricePerKg: (['KG','G','L','ML'] as string[]).includes(baseUnit) ? (parseCurrency(pricePerKgInput) || 0) : 0,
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

    // Se o estoque aumentou em relação ao produto existente, classifica como entrada de compra
    const prevStock = existingProduct?.stock ?? 0;
    if (currentStock !== prevStock) {
      (product as any)._movementType   = currentStock > prevStock ? 'purchase_entry' : 'manual_adjustment';
      (product as any)._movementReason = currentStock > prevStock
        ? (purchaseHistory[0]?.supplier || 'Entrada de estoque')
        : 'Ajuste manual via formulário';
    }

    setIsSaving(true);
    try {
      const ok = await saveProduct(product);
      if (!ok) toast.error('Erro ao sincronizar com servidor. Dados salvos localmente.');
      toast.success(isEdit ? 'Produto atualizado!' : 'Produto cadastrado!');
      navigate('/produtos');
    } finally {
      setIsSaving(false);
    }
  };

  const scrollTo = (sectionId: string) => {
    setActiveStep(sectionId);
    secRefs[sectionId as keyof typeof secRefs]?.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  // Base unit change: rename the qty=1 base package to match the new unit
  const handleBaseUnitChange = (newUnit: 'UN' | 'CX' | 'FD' | 'CTLA' | 'MRC' | 'KG' | 'G' | 'L' | 'ML') => {
    if (newUnit === baseUnit) return;

    // Rule 3: warn when changing base unit on an existing product with history
    if (isEdit && (currentStock > 0 || purchaseHistory.length > 0)) {
      const confirmed = window.confirm(
        `⚠️ Alterar a unidade base de "${baseUnit}" para "${newUnit}" pode afetar o estoque, as embalagens e o histórico de compras.\n\nConfirme apenas se ainda não houve movimentação real deste produto no sistema.`
      );
      if (!confirmed) return;
    }

    setBaseUnit(newUnit);
    const baseLabel: Record<string, string> = { UN: 'Unidade', CX: 'CX', FD: 'FD', CTLA: 'Cartela', MRC: 'Marca', KG: 'KG', G: 'G', L: 'L', ML: 'ML' };
    const label = baseLabel[newUnit];

    // Round stock to new unit precision
    setCurrentStock(prev =>
      newUnit === 'UN' ? Math.round(prev) : Math.round(prev * 1000) / 1000
    );

    setPackages(prev => {
      const basePkgIdx = prev.findIndex(p => p.qty === 1);
      if (basePkgIdx >= 0) {
        const updated = [...prev];
        updated[basePkgIdx] = { ...updated[basePkgIdx], label };
        return updated;
      }
      return [{ id: 'base', label, qty: 1, editable: false }, ...prev];
    });
    setEntryType(label);
  };

  // ────────────────────────────────────────────────────────────────────────────
  return (
    <div className="min-h-screen bg-gray-50 -m-3 sm:-m-4 md:-m-6">
      <div className="flex flex-col lg:flex-row" style={{ minHeight: 'calc(100vh - 60px)' }}>

        {/* ════════════════════════════════════════
            LEFT SIDEBAR (desktop only)
        ════════════════════════════════════════ */}
        <aside className="hidden lg:flex lg:w-52 flex-shrink-0 bg-white border-r border-gray-100 flex-col lg:sticky lg:top-0 lg:self-start lg:max-h-[calc(100vh-60px)] lg:overflow-y-auto">
          {/* Back */}
          <div className="px-3 pt-4 pb-3">
            <button
              onClick={() => navigate('/produtos')}
              className="w-full flex items-center gap-2 px-3 py-2.5 rounded-xl border border-gray-200 bg-white hover:bg-blue-50 hover:border-blue-300 text-sm font-semibold text-gray-600 hover:text-blue-700 transition-all mb-2"
            >
              <ChevronLeft className="h-4 w-4 shrink-0" /> Voltar aos produtos
            </button>
          </div>

          {/* Steps */}
          <nav className="flex-1 px-2 space-y-0.5">
            {STEPS.map(step => {
              const isModal = (step as any).modal;
              const active = activeStep === step.id && !isModal;
              return (
                <button
                  key={step.id}
                  onClick={() => isModal ? setShowPriceModal(true) : scrollTo(step.id)}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left transition-all group relative ${
                    isModal ? 'hover:bg-orange-50' : active ? 'bg-blue-50' : 'hover:bg-gray-50'
                  }`}
                >
                  {active && (
                    <div className="absolute left-0 top-1/2 -translate-y-1/2 w-0.5 h-7 bg-blue-600 rounded-r-full" />
                  )}
                  <div className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-black flex-shrink-0 transition-colors ${
                    isModal ? 'bg-orange-100 text-orange-500 group-hover:bg-orange-200' :
                    active ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-400 group-hover:bg-blue-50 group-hover:text-blue-500'
                  }`}>
                    {step.num}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className={`text-sm font-bold leading-tight ${isModal ? 'text-orange-600' : active ? 'text-blue-700' : 'text-gray-600'}`}>
                      {step.label}
                    </p>
                    {isModal && sellPrice > 0 ? (
                      <p className="text-xs text-orange-400 leading-tight mt-0.5 font-mono">{formatCurrency(sellPrice)}</p>
                    ) : (
                      <p className="text-xs text-gray-400 leading-tight mt-0.5">{step.sub}</p>
                    )}
                  </div>
                  {isModal && <ChevronRight className="w-3.5 h-3.5 text-orange-400 flex-shrink-0" />}
                </button>
              );
            })}
          </nav>

          {/* Green info card */}
          <div className="m-3">
            <div className="bg-green-600 rounded-2xl p-4 text-white">
              <div className="flex items-center gap-1.5 mb-2">
                <div className="w-5 h-5 bg-white/20 rounded-full flex items-center justify-center">
                  <span className="text-xs">✓</span>
                </div>
                <p className="text-xs font-black uppercase tracking-wider leading-tight">Estoque em {baseUnit}</p>
              </div>
              <p className="text-xs text-green-100 leading-relaxed">
                Todo estoque é controlado em <strong>{baseUnit}</strong>. Todas as embalagens são conversões automáticas.
              </p>
              <div className="mt-3 flex items-end justify-center gap-1 opacity-70">
                <div className="w-4 h-8 bg-white/30 rounded-t-full rounded-b-sm" />
                <div className="w-5 h-10 bg-white/40 rounded-t-full rounded-b-sm" />
                <div className="w-4 h-7 bg-white/30 rounded-t-full rounded-b-sm" />
                <div className="text-lg">🍺</div>
              </div>
              <div className="mt-2 bg-white/20 rounded-xl px-3 py-2 text-center">
                <p className="text-xs font-semibold text-green-100">Estoque atual</p>
                <p className="text-3xl font-black">{currentStock}</p>
                <p className="text-xs text-green-200">{baseUnit}</p>
              </div>
            </div>
          </div>
        </aside>

        {/* ════════════════════════════════════════
            CONTENT AREA
        ════════════════════════════════════════ */}
        <div className="flex-1 flex flex-col min-w-0">

          {/* Mobile step indicator */}
          <div className="lg:hidden flex overflow-x-auto border-b border-gray-100 bg-white px-3 py-2 gap-1.5 flex-shrink-0 no-scrollbar">
            {STEPS.map(step => {
              const isModal = (step as any).modal;
              const active = activeStep === step.id && !isModal;
              return (
                <button
                  key={step.id}
                  onClick={() => isModal ? setShowPriceModal(true) : scrollTo(step.id)}
                  className={`flex-shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all whitespace-nowrap ${
                    isModal ? 'bg-orange-100 text-orange-600' :
                    active ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-500 hover:bg-blue-50 hover:text-blue-600'
                  }`}
                >
                  <span className={`w-4 h-4 rounded-full flex items-center justify-center text-[10px] font-black flex-shrink-0 ${active ? 'bg-white/20' : isModal ? 'bg-orange-200 text-orange-600' : 'bg-gray-300 text-gray-500'}`}>{step.num}</span>
                  {step.label}
                </button>
              );
            })}
          </div>

          {/* ── Main Content ─────────────────── */}
          <div className="flex-1 min-w-0 flex flex-col lg:max-h-[calc(100vh-112px)] lg:overflow-y-auto">

            <div className="flex-1 p-5 space-y-6">

              {/* ─── Section 1: DADOS ─────────── */}
              <div ref={secRefs.dados}>
                <h2 className="text-base font-black text-blue-600 mb-3">1. Dados do Produto</h2>
                <div className="bg-white rounded-2xl border border-gray-100 p-5 space-y-5 shadow-sm">

                  {/* Page title inside card */}
                  <div>
                    <h1 className="text-xl font-black text-gray-900">Cadastro de Produto</h1>
                    <p className="text-xs text-gray-400 mt-0.5">Preencha os dados básicos, escolha a unidade base e configure as embalagens</p>
                  </div>

                  {/* Image + Name row */}
                  <div className="flex gap-4 items-start">
                    {/* Image upload */}
                    <div className="flex-shrink-0">
                      <div
                        className="w-20 h-20 rounded-2xl bg-gray-50 border-2 border-dashed border-gray-200 flex items-center justify-center overflow-hidden cursor-pointer hover:border-blue-300 transition-colors"
                        onClick={() => imageInputRef.current?.click()}
                        title="Clique para enviar imagem"
                      >
                        {imageUrl
                          ? <img src={imageUrl} alt={name} className="w-full h-full object-cover rounded-2xl" />
                          : <Upload className="h-6 w-6 text-gray-300" />
                        }
                      </div>
                      <input ref={imageInputRef} type="file" accept="image/*" className="hidden" onChange={handleImageUpload} />
                      {isUploadingImage && <p className="text-[10px] text-blue-500 text-center mt-1">Enviando...</p>}
                      <input
                        type="text"
                        value={imageUrl}
                        onChange={e => setImageUrl(e.target.value)}
                        placeholder="Cole a URL da imagem..."
                        title="URL da imagem"
                        className="mt-1.5 w-20 text-[9px] px-1.5 py-1 rounded-lg border border-gray-200 text-gray-600 placeholder-gray-300 focus:outline-none focus:border-blue-300 truncate"
                      />
                    </div>
                    {/* Name */}
                    <div className="flex-1">
                      <label className="block text-sm font-semibold text-gray-500 mb-1">Nome do Produto *</label>
                      <Input
                        ref={nameRef}
                        value={name}
                        onChange={e => { setName(e.target.value.toUpperCase()); if (errorField === 'name') setErrorField(null); }}
                        placeholder="Ex: CERVEJA SKOL LATA 350ML"
                        className={`h-12 rounded-xl text-base font-bold transition-colors ${errorField === 'name' ? 'border-red-400 ring-2 ring-red-200' : 'border-gray-200'}`}
                      />
                      {name && (
                        <a
                          href={`https://www.google.com/search?q=${encodeURIComponent(name)}&tbm=isch`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 mt-1.5 px-2 py-1 rounded-lg border border-blue-200 bg-blue-50 text-[10px] text-blue-600 hover:bg-blue-100 font-medium transition-colors"
                        >
                          <svg viewBox="0 0 24 24" className="h-3 w-3 shrink-0" fill="currentColor"><path d="M21.35 11.1h-9.17v2.73h6.51c-.33 3.81-3.5 5.44-6.5 5.44C8.36 19.27 5 16.25 5 12c0-4.1 3.2-7.27 7.2-7.27 3.09 0 4.9 1.97 4.9 1.97L19 4.72S16.56 2 12.1 2C6.42 2 2.03 6.8 2.03 12c0 5.05 4.13 10 10.22 10 5.33 0 9.25-3.65 9.25-9.09 0-1.15-.15-1.81-.15-1.81z"/></svg>
                          Buscar imagem
                        </a>
                      )}
                    </div>
                  </div>

                  {/* Category | Barcode | Code */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-sm font-semibold text-gray-500 mb-1">Categoria</label>
                      <select
                        value={category}
                        onChange={e => setCategory(e.target.value)}
                        className="w-full h-11 px-3 rounded-xl border border-gray-200 bg-white text-base text-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-400"
                      >
                        <option value="">Selecionar...</option>
                        {categories.map(c => <option key={c.id} value={c.name}>{c.name}</option>)}
                      </select>
                    </div>
                    <div>
                      <label className="block text-sm font-semibold text-gray-500 mb-1">Código de Barras (EAN)</label>
                      <Input
                        value={barcode}
                        onChange={e => setBarcode(e.target.value)}
                        placeholder="7891091001237"
                        className="h-11 rounded-xl border-gray-200 text-base font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-semibold text-gray-500 mb-1">Código Interno</label>
                      <Input
                        value={code}
                        onChange={e => setCode(e.target.value)}
                        placeholder="Auto"
                        className="h-11 rounded-xl border-gray-200 text-base font-mono"
                        readOnly={isEdit}
                      />
                    </div>
                  </div>

                  {/* Base Unit selector */}
                  <div>
                    <label className="block text-xs font-semibold text-gray-500 mb-2">Unidade Base do Estoque</label>
                    <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
                      {BASE_UNITS.map(u => (
                        <button
                          key={u.value}
                          type="button"
                          onClick={() => handleBaseUnitChange(u.value as typeof baseUnit)}
                          className={`flex flex-col items-start px-3 py-2.5 rounded-xl border-2 transition-all text-left ${
                            baseUnit === u.value
                              ? 'border-blue-500 bg-blue-50'
                              : 'border-gray-200 bg-white hover:border-blue-300 hover:bg-blue-50/40'
                          }`}
                        >
                          <span className={`text-sm font-black ${baseUnit === u.value ? 'text-blue-700' : 'text-gray-700'}`}>
                            {u.value}
                          </span>
                          <span className={`text-[10px] leading-tight mt-0.5 ${baseUnit === u.value ? 'text-blue-500' : 'text-gray-400'}`}>
                            {u.desc}
                          </span>
                        </button>
                      ))}
                    </div>
                    <p className="text-[11px] text-gray-400 mt-1.5">
                      Todo o estoque será armazenado e controlado em <strong>{baseUnit}</strong>. As embalagens são conversões desta unidade.
                    </p>
                  </div>

                  {/* Description */}
                  <div>
                    <label className="block text-sm font-semibold text-gray-500 mb-1">Descrição / Observação</label>
                    <textarea
                      value={description}
                      onChange={e => setDescription(e.target.value)}
                      rows={2}
                      placeholder="Observação opcional..."
                      className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-blue-400"
                    />
                  </div>
                </div>
              </div>

              {/* ─── Section 2: EMBALAGENS ─────── */}
              <div ref={secRefs.embalagens}>
                <button
                  type="button"
                  onClick={() => setShowEmbalagens((v: boolean) => !v)}
                  className="w-full flex items-center justify-between mb-3"
                >
                  <h2 className="text-sm font-black text-blue-600">2. Embalagens e Conversões</h2>
                  {showEmbalagens ? <ChevronDown className="w-4 h-4 text-blue-400" /> : <ChevronRight className="w-4 h-4 text-blue-400" />}
                </button>
                {!showEmbalagens && (
                  <p className="text-xs text-gray-400 mb-3 -mt-2">
                    {packages.length} embalagem{packages.length !== 1 ? 'ns' : ''} configurada{packages.length !== 1 ? 's' : ''} · clique para expandir
                  </p>
                )}
                {showEmbalagens && (
                  <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
                    {/* Info note */}
                    <div className="px-4 py-3 bg-blue-50 border-b border-blue-100 flex items-start gap-2">
                      <Info className="w-3.5 h-3.5 text-blue-500 mt-0.5 flex-shrink-0" />
                      <p className="text-[11px] text-blue-700 leading-snug">
                        As embalagens são conversões da unidade base <strong>{baseUnit}</strong>. O estoque sempre é controlado em <strong>{baseUnit}</strong>.
                      </p>
                    </div>
                    <table className="w-full">
                      <thead>
                        <tr className="border-b border-gray-100 bg-gray-50">
                          <th className="text-left text-[11px] font-bold text-gray-500 px-4 py-3 uppercase tracking-wider">Nome</th>
                          <th className="text-left text-[11px] font-bold text-gray-500 px-4 py-3 uppercase tracking-wider">Equivalência</th>
                          <th className="text-right text-[11px] font-bold text-gray-500 px-4 py-3 uppercase tracking-wider">Ações</th>
                        </tr>
                      </thead>
                      <tbody>
                        {packages.map((pkg) => (
                          <tr key={pkg.id} className="border-b border-gray-50 hover:bg-gray-50/50 transition-colors">
                            <td className="px-4 py-3">
                              <div className="flex items-center gap-2.5">
                                {editingPkgId === pkg.id && pkg.editable ? (
                                  <Input
                                    value={pkg.label}
                                    onChange={e => setPackages(prev => prev.map(p => p.id === pkg.id ? { ...p, label: e.target.value } : p))}
                                    onBlur={() => setEditingPkgId(null)}
                                    className="h-7 w-28 rounded-lg text-xs border-blue-300"
                                    autoFocus
                                  />
                                ) : (
                                  <span className="text-sm font-semibold text-gray-800">{pkg.label}</span>
                                )}
                              </div>
                            </td>
                            <td className="px-4 py-3">
                              {pkg.editable ? (
                                <div className="flex items-center gap-2">
                                  <Input
                                    value={String(pkg.qty)}
                                    onChange={e => {
                                      const raw = baseUnit === 'UN' ? parseInt(e.target.value) : parseFloat(e.target.value);
                                      const v = isNaN(raw) || raw <= 0 ? 1 : raw;
                                      setPackages(prev => prev.map(p => p.id === pkg.id ? { ...p, qty: v } : p));
                                    }}
                                    type="number"
                                    min="0.001"
                                    step={baseUnit === 'UN' ? '1' : '0.001'}
                                    className={`h-8 w-24 rounded-xl text-sm font-mono text-center ${pkg.qty <= 0 ? 'border-red-400 bg-red-50' : 'border-gray-200'}`}
                                  />
                                  <span className="text-xs text-gray-400">{baseUnit}</span>
                                </div>
                              ) : (
                                <span className="text-sm text-gray-500 font-mono">1 {baseUnit}</span>
                              )}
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
                    {/* New package form */}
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
                        <div className="w-28 flex items-center gap-1">
                          <Input
                            type="number"
                            min="0.001"
                            step={baseUnit === 'UN' ? '1' : '0.001'}
                            placeholder="qtd"
                            value={newPkgQty}
                            onChange={e => setNewPkgQty(e.target.value)}
                            onKeyDown={e => e.key === 'Enter' && confirmAddPackage()}
                            className="h-8 text-sm rounded-xl border-gray-200 text-center font-mono"
                          />
                          <span className="text-xs text-gray-400 shrink-0">{baseUnit}</span>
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
                  </div>
                )}
              </div>

              {/* ─── Section 3: ESTOQUE ────────── */}
              <div ref={secRefs.estoque}>
                <h2 className="text-base font-black text-green-600 mb-3">3. Entrada de Estoque</h2>
                <div className="bg-white rounded-2xl border border-gray-100 p-5 space-y-4 shadow-sm">

                  {/* ── PESÁVEL: entrada por pacote (KG/G/L/ML) ── */}
                  {(['KG','G','L','ML'] as const).includes(baseUnit as 'KG'|'G'|'L'|'ML') ? (
                    <>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                        <div>
                          <label className="block text-sm font-semibold text-gray-500 mb-1">Nº de Pacotes *</label>
                          <Input
                            value={entryQty}
                            onChange={e => setEntryQty(e.target.value)}
                            placeholder="1"
                            type="number"
                            min="1"
                            step="1"
                            className="h-11 rounded-xl border-gray-200 font-mono text-base"
                          />
                        </div>
                        <div>
                          <label className="block text-sm font-semibold text-gray-500 mb-1">Peso por Pacote (g) *</label>
                          <Input
                            value={packageWeightGramsInput}
                            onChange={e => setPackageWeightGramsInput(e.target.value.replace(/\D/g, ''))}
                            placeholder="ex: 5000 (= 5 kg)"
                            type="number"
                            min="1"
                            className="h-11 rounded-xl border-gray-200 font-mono text-base"
                          />
                          {weightedEntryGramsPerPkg > 0 && (
                            <p className="text-[11px] text-blue-500 mt-0.5">
                              = {(weightedEntryGramsPerPkg / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 3 })} kg/pacote
                            </p>
                          )}
                        </div>
                        <div>
                          <label className="block text-sm font-semibold text-gray-500 mb-1">Custo por Pacote (opcional)</label>
                          <Input
                            value={entryTotalCost}
                            onChange={e => setEntryTotalCost(formatCurrencyInput(e.target.value))}
                            placeholder="0,00"
                            className="h-11 rounded-xl border-gray-200 font-mono text-base"
                          />
                        </div>
                      </div>

                      {weightedEntryPkgCount > 0 && weightedEntryGramsPerPkg > 0 && (
                        <div className="rounded-xl border border-green-200 bg-green-50 overflow-hidden">
                          <div className="px-4 py-2 bg-green-100 border-b border-green-200">
                            <p className="text-[10px] font-black text-green-700 uppercase tracking-wider">Resumo desta entrada</p>
                          </div>
                          <div className="divide-y divide-green-100">
                            <div className="flex items-center justify-between px-4 py-2.5">
                              <span className="text-xs text-green-700 font-semibold">Total no estoque</span>
                              <span className="text-sm font-black text-green-900 font-mono">
                                {weightedEntryTotalKg.toLocaleString('pt-BR', { maximumFractionDigits: 3 })} kg
                              </span>
                            </div>
                            <div className="flex items-center justify-between px-4 py-1.5 bg-green-50/60">
                              <span className="text-[11px] text-green-400">Cálculo</span>
                              <span className="text-[11px] text-green-500 font-mono">
                                {weightedEntryPkgCount} pacote{weightedEntryPkgCount !== 1 ? 's' : ''} × {weightedEntryGramsPerPkg.toLocaleString('pt-BR')} g
                              </span>
                            </div>
                            {weightedEntryTotalCost > 0 && (
                              <>
                                <div className="flex items-center justify-between px-4 py-3 bg-amber-50 border-t border-amber-200">
                                  <span className="text-xs text-amber-700 font-bold">Custo por kg</span>
                                  <div className="text-right">
                                    <span className="text-base font-black text-amber-800 font-mono">{formatCurrency(weightedEntryCostPerKg)}</span>
                                    <span className="text-xs text-amber-500 ml-1">/kg</span>
                                  </div>
                                </div>
                                <div className="flex items-center justify-between px-4 py-1.5 bg-amber-50/60">
                                  <span className="text-[11px] text-amber-400">Cálculo</span>
                                  <span className="text-[11px] text-amber-500 font-mono">
                                    {formatCurrency(weightedEntryTotalCost)} ÷ {weightedEntryTotalKg.toLocaleString('pt-BR', { maximumFractionDigits: 3 })} kg
                                  </span>
                                </div>
                                {currentStock > 0 && buyPrice > 0 && (
                                  <div className="flex items-center justify-between px-4 py-1.5 bg-gray-50">
                                    <span className="text-[11px] text-gray-500">Custo médio atual</span>
                                    <span className="text-[11px] text-gray-600 font-mono">
                                      {formatCurrency(buyPrice)}/kg × {currentStock.toLocaleString('pt-BR', { maximumFractionDigits: 3 })} kg
                                    </span>
                                  </div>
                                )}
                                {weightedEntryCostPerKg > 0 && (() => {
                                  const wAvg = calcWeightedAvgCost(currentStock, buyPrice, weightedEntryTotalKg, weightedEntryCostPerKg);
                                  return wAvg > 0 ? (
                                    <div className="flex items-center justify-between px-4 py-3 bg-teal-50 border-t border-teal-200">
                                      <div>
                                        <span className="text-xs text-teal-700 font-bold">Novo custo médio</span>
                                        {currentStock > 0 && buyPrice > 0 && (
                                          <p className="text-[10px] text-teal-500">Ponderado com estoque existente</p>
                                        )}
                                      </div>
                                      <div className="text-right">
                                        <span className="text-base font-black text-teal-800 font-mono">{formatCurrency(wAvg)}</span>
                                        <span className="text-xs text-teal-500 ml-1">/kg</span>
                                      </div>
                                    </div>
                                  ) : null;
                                })()}
                              </>
                            )}
                          </div>
                        </div>
                      )}
                    </>
                  ) : (
                    <>
                      {/* Row 1: Multi-package qty table */}
                      <div>
                        <label className="block text-sm font-semibold text-gray-500 mb-2">Quantidades recebidas *</label>
                        <div className="rounded-xl border border-gray-200 overflow-hidden">
                          <div className="grid grid-cols-3 bg-gray-50 border-b border-gray-200 px-3 py-1.5">
                            <span className="text-[11px] font-bold text-gray-500 uppercase tracking-wide">Embalagem</span>
                            <span className="text-[11px] font-bold text-gray-500 uppercase tracking-wide text-center">Conversão</span>
                            <span className="text-[11px] font-bold text-gray-500 uppercase tracking-wide text-right">Qtd</span>
                          </div>
                          {(showAllEntryPkgs ? packages : packages.slice(0, 3)).map((pkg: PackageRow) => {
                            const pkgQty = parseFloat(entryQtys[pkg.id] || '0') || 0;
                            const pkgUnits = pkgQty * pkg.qty;
                            return (
                              <div key={pkg.id} className="grid grid-cols-3 items-center px-3 py-2 border-b border-gray-100 last:border-b-0 hover:bg-blue-50/30 transition-colors">
                                <div>
                                  <span className="text-sm font-bold text-gray-800">{pkg.label}</span>
                                  {pkg.qty > 1 && (
                                    <span className="ml-1.5 text-[11px] text-gray-400">= {pkg.qty} {baseUnit}</span>
                                  )}
                                </div>
                                <div className="text-center">
                                  {pkgQty > 0 ? (
                                    <span className="text-xs font-mono text-blue-600 font-semibold">
                                      {pkgUnits.toLocaleString('pt-BR', { maximumFractionDigits: 3 })} {baseUnit}
                                    </span>
                                  ) : (
                                    <span className="text-xs text-gray-300">—</span>
                                  )}
                                </div>
                                <div className="flex justify-end">
                                  <Input
                                    value={entryQtys[pkg.id] || ''}
                                    onChange={e => setEntryQtys(prev => ({ ...prev, [pkg.id]: e.target.value }))}
                                    placeholder="0"
                                    type="number"
                                    min="0"
                                    step="1"
                                    className="h-9 w-24 rounded-lg border-gray-200 font-mono text-sm text-right"
                                  />
                                </div>
                              </div>
                            );
                          })}
                          {packages.length > 3 && (
                            <button
                              type="button"
                              onClick={() => setShowAllEntryPkgs(v => !v)}
                              className="w-full py-2 text-xs font-semibold text-blue-500 hover:text-blue-700 hover:bg-blue-50/50 transition-colors"
                            >
                              {showAllEntryPkgs
                                ? '▲ Ver menos'
                                : `▼ Ver mais ${packages.length - 3} embalagem${packages.length - 3 > 1 ? 'ns' : ''}`}
                            </button>
                          )}
                          {multiTotalUnits > 0 && (
                            <div className="grid grid-cols-3 items-center px-3 py-2 bg-blue-50 border-t border-blue-200">
                              <span className="text-xs font-bold text-blue-700">Total</span>
                              <span className="text-xs font-mono text-blue-700 font-bold text-center">
                                {multiTotalUnits.toLocaleString('pt-BR', { maximumFractionDigits: 3 })} {baseUnit}
                              </span>
                              <span />
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Row 2: Cost input with mode toggle */}
                      <div className="space-y-2">
                        <div className="flex items-center justify-between">
                          <label className="text-xs font-semibold text-gray-500">Custo da compra (opcional)</label>
                        </div>
                        <div className="flex rounded-xl overflow-hidden border border-gray-200 w-full sm:w-auto">
                          <button
                            type="button"
                            onClick={() => setEntryCostMode('per_pkg')}
                            className={`flex-1 sm:flex-none px-4 py-2 text-xs font-bold transition-colors border-r border-gray-200 ${
                              entryCostMode === 'per_pkg'
                                ? 'bg-blue-600 text-white'
                                : 'bg-white text-gray-500 hover:bg-blue-50 hover:text-blue-600'
                            }`}
                          >
                            Custo por {baseUnit.toLowerCase()}
                          </button>
                          <button
                            type="button"
                            onClick={() => setEntryCostMode('total')}
                            className={`flex-1 sm:flex-none px-4 py-2 text-xs font-bold transition-colors ${
                              entryCostMode === 'total'
                                ? 'bg-blue-600 text-white'
                                : 'bg-white text-gray-500 hover:bg-blue-50 hover:text-blue-600'
                            }`}
                          >
                            Custo total da compra
                          </button>
                        </div>
                        <p className={`text-xs px-1 ${entryCostMode === 'per_pkg' ? 'text-blue-600' : 'text-green-600'}`}>
                          {entryCostMode === 'per_pkg'
                            ? `Custo por 1 ${baseUnit.toLowerCase()} (unidade base).`
                            : 'Valor total pago nesta entrada (todas as embalagens).'}
                        </p>
                        <div className="flex items-center gap-3">
                          <Input
                            value={entryTotalCost}
                            onChange={e => setEntryTotalCost(formatCurrencyInput(e.target.value))}
                            placeholder="0,00"
                            className="h-11 rounded-xl border-gray-200 font-mono text-base font-bold max-w-48"
                          />
                          <span className="text-sm text-gray-400 font-medium">
                            {entryCostMode === 'per_pkg' ? `por ${baseUnit.toLowerCase()}` : 'total'}
                          </span>
                        </div>
                      </div>

                      {/* Full preview */}
                      {entryQtyNum > 0 && entryCostRaw > 0 && (
                        <div className="rounded-xl border border-blue-200 bg-blue-50 overflow-hidden">
                          <div className="px-4 py-2 bg-blue-100 border-b border-blue-200">
                            <p className="text-[10px] font-black text-blue-700 uppercase tracking-wider">Resumo desta entrada</p>
                          </div>
                          <div className="divide-y divide-blue-100">
                            <div className="flex items-center justify-between px-4 py-2.5">
                              <span className="text-xs text-blue-700 font-semibold">Total no estoque ({baseUnit})</span>
                              <span className="text-sm font-black text-blue-900 font-mono">
                                {unifiedTotalBase.toLocaleString('pt-BR', { maximumFractionDigits: 3 })} {baseUnit}
                              </span>
                            </div>
                            <div className="flex items-center justify-between px-4 py-2.5">
                              <span className="text-xs text-blue-700 font-semibold">Custo por {baseUnit.toLowerCase()}</span>
                              <span className="text-sm font-black text-blue-900 font-mono">{formatCurrency(entryCostPerPkg)}</span>
                            </div>
                            <div className="flex items-center justify-between px-4 py-2.5">
                              <span className="text-xs text-blue-700 font-semibold">Custo total da compra</span>
                              <span className="text-sm font-black text-blue-900 font-mono">{formatCurrency(entryTotalCostVal)}</span>
                            </div>
                            <div className="flex items-center justify-between px-4 py-3 bg-amber-50 border-t border-amber-200">
                              <span className="text-xs text-amber-700 font-bold">Custo desta entrada</span>
                              <div className="text-right">
                                <span className="text-base font-black text-amber-800 font-mono">{formatCurrency(unifiedCostPerBase)}</span>
                                <span className="text-xs text-amber-500 ml-1">/{baseUnit}</span>
                              </div>
                            </div>
                            {entryCostMode === 'per_pkg' && entryPkg.qty > 1 && (
                              <div className="flex items-center justify-between px-4 py-1.5 bg-amber-50/60">
                                <span className="text-[11px] text-amber-400">Cálculo</span>
                                <span className="text-[11px] text-amber-500 font-mono">
                                  {formatCurrency(entryTotalCostVal)} ÷ {unifiedTotalBase.toLocaleString('pt-BR', { maximumFractionDigits: 3 })} {baseUnit}
                                </span>
                              </div>
                            )}
                            {entryCostMode === 'total' && (
                              <div className="flex items-center justify-between px-4 py-1.5 bg-amber-50/60">
                                <span className="text-[11px] text-amber-400">Cálculo</span>
                                <span className="text-[11px] text-amber-500 font-mono">
                                  {formatCurrency(entryCostRaw)} ÷ {unifiedTotalBase.toLocaleString('pt-BR', { maximumFractionDigits: 3 })} {baseUnit}
                                </span>
                              </div>
                            )}
                            {currentStock > 0 && buyPrice > 0 && (
                              <div className="flex items-center justify-between px-4 py-1.5 bg-gray-50">
                                <span className="text-[11px] text-gray-500">Custo médio atual</span>
                                <span className="text-[11px] text-gray-600 font-mono">
                                  {formatCurrency(buyPrice)}/{baseUnit} × {currentStock.toLocaleString('pt-BR', { maximumFractionDigits: 3 })} {baseUnit}
                                </span>
                              </div>
                            )}
                            {entryNewAvgCost > 0 && (
                              <div className="flex items-center justify-between px-4 py-3 bg-teal-50 border-t border-teal-200">
                                <div>
                                  <span className="text-xs text-teal-700 font-bold">Novo custo médio</span>
                                  {currentStock > 0 && buyPrice > 0 && (
                                    <p className="text-[10px] text-teal-500">Ponderado com estoque existente</p>
                                  )}
                                </div>
                                <div className="text-right">
                                  <span className="text-base font-black text-teal-800 font-mono">{formatCurrency(entryNewAvgCost)}</span>
                                  <span className="text-xs text-teal-500 ml-1">/{baseUnit}</span>
                                </div>
                              </div>
                            )}
                            {entryNewStockValue > 0 && (
                              <div className="flex items-center justify-between px-4 py-2.5">
                                <span className="text-xs text-blue-700 font-semibold">Valor em estoque após entrada</span>
                                <span className="text-sm font-bold text-blue-900 font-mono">{formatCurrency(entryNewStockValue)}</span>
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                    </>
                  )}

                  {/* Fornecedor + Data */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-sm font-semibold text-gray-500 mb-1">Fornecedor</label>
                      <Input
                        value={entrySupplier}
                        onChange={e => setEntrySupplier(e.target.value)}
                        placeholder="Distribuidora Exemplo"
                        className="h-11 rounded-xl border-gray-200 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-semibold text-gray-500 mb-1">Data da Entrada</label>
                      <Input
                        value={entryDate}
                        onChange={e => setEntryDate(e.target.value)}
                        type="date"
                        className="h-11 rounded-xl border-gray-200 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-semibold text-gray-500 mb-1">Observação (opcional)</label>
                      <Input
                        value={entryNotes}
                        onChange={e => setEntryNotes(e.target.value)}
                        placeholder="Ex: Nota fiscal 123"
                        className="h-11 rounded-xl border-gray-200 text-sm"
                      />
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={(['KG','G','L','ML'] as const).includes(baseUnit as 'KG'|'G'|'L'|'ML') ? handleAddStockWeighted : handleAddStock}
                    disabled={(['KG','G','L','ML'] as const).includes(baseUnit as 'KG'|'G'|'L'|'ML')
                      ? weightedEntryPkgCount <= 0 || weightedEntryGramsPerPkg <= 0
                      : entryQtyNum <= 0}
                    className="w-full h-12 bg-green-600 hover:bg-green-700 disabled:opacity-40 disabled:cursor-not-allowed text-white rounded-xl font-bold text-sm flex items-center justify-center gap-2 transition-colors"
                  >
                    <Plus className="h-5 w-5" />
                    Registrar Entrada
                  </button>

                  {/* Adjust / zero stock */}
                  {!showAdjustStock ? (
                    <button
                      type="button"
                      onClick={() => { setAdjustStockInput(''); setAdjustStockMode('add'); setShowAdjustStock(true); }}
                      className="w-full h-10 rounded-xl border border-dashed border-orange-300 bg-orange-50 hover:bg-orange-100 text-orange-500 hover:text-orange-700 text-sm font-semibold transition-colors flex items-center justify-center gap-2"
                    >
                      <Edit2 className="h-4 w-4" />
                      Ajustar Estoque Manualmente
                    </button>
                  ) : (() => {
                    const adjVal = parseFloat(adjustStockInput) || 0;
                    const preview = adjustStockMode === 'add'
                      ? currentStock + adjVal
                      : adjustStockMode === 'sub'
                        ? currentStock - adjVal
                        : adjVal;
                    const previewRounded = baseUnit === 'UN' ? Math.round(preview) : Math.round(preview * 1000) / 1000;
                    return (
                      <div className="rounded-xl border border-orange-200 bg-orange-50 p-4 space-y-3">
                        <p className="text-xs font-bold text-orange-700">Ajuste manual de estoque</p>

                        {/* Mode tabs */}
                        <div className="flex rounded-xl overflow-hidden border border-orange-200">
                          {([
                            { key: 'add', label: '+ Acrescentar' },
                            { key: 'sub', label: '− Remover' },
                            { key: 'set', label: '= Definir total' },
                          ] as const).map(({ key, label }) => (
                            <button
                              key={key}
                              type="button"
                              onClick={() => { setAdjustStockMode(key); setAdjustStockInput(''); }}
                              className={`flex-1 py-2 text-[11px] font-bold transition-colors border-r last:border-r-0 border-orange-200 ${
                                adjustStockMode === key
                                  ? 'bg-orange-500 text-white'
                                  : 'bg-white text-orange-400 hover:bg-orange-100'
                              }`}
                            >
                              {label}
                            </button>
                          ))}
                        </div>

                        <p className="text-[11px] text-orange-500">
                          {adjustStockMode === 'add' && 'Quanto você quer acrescentar ao estoque atual?'}
                          {adjustStockMode === 'sub' && 'Quanto você quer retirar do estoque atual?'}
                          {adjustStockMode === 'set' && 'Qual deve ser o valor total do estoque? Use 0 para zerar.'}
                        </p>

                        <div className="flex items-center gap-2">
                          <span className="text-lg font-black text-orange-400">
                            {adjustStockMode === 'add' ? '+' : adjustStockMode === 'sub' ? '−' : '='}
                          </span>
                          <Input
                            value={adjustStockInput}
                            onChange={e => setAdjustStockInput(e.target.value)}
                            type="number"
                            min="0"
                            step={baseUnit === 'UN' ? '1' : '0.001'}
                            placeholder="0"
                            className="h-10 rounded-xl border-orange-200 font-mono text-sm w-32"
                            autoFocus
                          />
                          <span className="text-sm text-orange-500 font-semibold">{baseUnit}</span>
                        </div>

                        {/* Preview */}
                        {adjustStockInput !== '' && adjVal >= 0 && (
                          <div className="flex items-center justify-between px-3 py-2 bg-white rounded-xl border border-orange-200">
                            <span className="text-xs text-gray-500">Estoque após ajuste</span>
                            <span className={`text-sm font-black font-mono ${previewRounded < 0 ? 'text-red-500' : 'text-orange-700'}`}>
                              {previewRounded} {baseUnit}
                            </span>
                          </div>
                        )}

                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              if (adjustStockInput === '') { toast.warning('Digite a quantidade.'); return; }
                              if (previewRounded < 0) { toast.warning('O estoque não pode ficar negativo.'); return; }
                              setCurrentStock(previewRounded);
                              setShowAdjustStock(false);
                              setAdjustStockInput('');
                              const sign = adjustStockMode === 'add' ? `+${adjVal}` : adjustStockMode === 'sub' ? `-${adjVal}` : '=';
                              toast.success(`Estoque ajustado (${sign} ${baseUnit}) → ${previewRounded} ${baseUnit}`);
                            }}
                            className="flex-1 h-9 bg-orange-500 hover:bg-orange-600 text-white rounded-xl font-bold text-xs transition-colors"
                          >
                            Confirmar
                          </button>
                          <button
                            type="button"
                            onClick={() => { setShowAdjustStock(false); setAdjustStockInput(''); }}
                            className="h-9 px-4 rounded-xl border border-orange-200 text-orange-500 hover:bg-orange-100 font-bold text-xs transition-colors"
                          >
                            Cancelar
                          </button>
                        </div>
                      </div>
                    );
                  })()}

                  {/* Purchase history */}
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
                            <p className="text-xs font-bold text-gray-800">{rec.quantity} {baseUnit}</p>
                            <p className="text-[10px] text-gray-400">{formatCurrency(rec.unitCost)}/{baseUnit}</p>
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

              {/* ─── Section 4: RESUMO ────────── */}
              <div ref={secRefs.resumo}>
                <h2 className="text-base font-black text-purple-600 mb-3">4. Resumo</h2>
                <div className="bg-white rounded-2xl border border-gray-100 p-5 shadow-sm space-y-4">

                  {/* Row 1: Stock (base unit) */}
                  <div className="rounded-xl border-2 border-green-200 bg-green-50 p-4">
                    <p className="text-[10px] font-black text-green-600 uppercase tracking-wider mb-1">Estoque Base</p>
                    <div className="flex items-end gap-2">
                      <p className="text-3xl font-black text-green-700">
                        {baseUnit === 'UN'
                          ? currentStock.toLocaleString('pt-BR')
                          : currentStock.toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 3 })}
                      </p>
                      <p className="text-lg font-black text-green-500 mb-0.5">{baseUnit}</p>
                    </div>
                    {/* Conversions breakdown */}
                    {currentStock > 0 && packages.filter(p => p.qty > 1).length > 0 && (
                      <div className="mt-3 pt-3 border-t border-green-200 space-y-1">
                        <p className="text-[10px] font-bold text-green-600 uppercase tracking-wider mb-1.5">Equivalente em embalagens</p>
                        {packages.filter(p => p.qty > 1).map(pkg => {
                          const count = baseUnit === 'UN'
                            ? Math.floor(currentStock / pkg.qty)
                            : Math.floor((currentStock / pkg.qty) * 1000) / 1000;
                          const remainder = baseUnit === 'UN'
                            ? currentStock % pkg.qty
                            : Math.round((currentStock % pkg.qty) * 1000) / 1000;
                          return (
                            <div key={pkg.id} className="flex items-center gap-2 text-sm">
                              <span className="text-green-600 font-mono font-bold w-16 text-right">{count}</span>
                              <span className="text-green-700 font-semibold">{pkg.label}</span>
                              <span className="text-green-400 text-xs">({pkg.qty} {baseUnit} cada)</span>
                              {remainder > 0 && (
                                <span className="text-green-400 text-xs">+ {remainder} {baseUnit} solto{baseUnit !== 'UN' ? '' : (remainder !== 1 ? 's' : '')}</span>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Row 2: Cost + Price + Margin */}
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    <div className="bg-amber-50 border border-amber-100 rounded-xl p-3">
                      <p className="text-[10px] font-bold text-amber-600 uppercase tracking-wider mb-1">Custo por {baseUnit}</p>
                      <p className="text-xl font-black text-amber-700">{buyPrice > 0 ? formatCurrency(buyPrice) : '—'}</p>
                    </div>
                    <div className="bg-blue-50 border border-blue-100 rounded-xl p-3">
                      <p className="text-[10px] font-bold text-blue-600 uppercase tracking-wider mb-1">Preço varejo</p>
                      <p className="text-xl font-black text-blue-700">{sellPrice > 0 ? formatCurrency(sellPrice) : '—'}</p>
                      <p className="text-[10px] text-blue-400">por {baseUnit}</p>
                    </div>
                    {buyPrice > 0 && sellPrice > 0 && (() => {
                      const lucro = sellPrice - buyPrice;
                      const margem = (lucro / sellPrice) * 100;
                      const pos = lucro >= 0;
                      return (
                        <div className={`border rounded-xl p-3 ${pos ? 'bg-green-50 border-green-100' : 'bg-red-50 border-red-100'}`}>
                          <p className={`text-[10px] font-bold uppercase tracking-wider mb-1 ${pos ? 'text-green-600' : 'text-red-500'}`}>Margem</p>
                          <p className={`text-xl font-black ${pos ? 'text-green-700' : 'text-red-600'}`}>
                            {pos ? '+' : ''}{margem.toFixed(1)}%
                          </p>
                          <p className={`text-[10px] mt-0.5 font-mono ${pos ? 'text-green-500' : 'text-red-400'}`}>
                            {pos ? '+' : ''}{formatCurrency(lucro)}/{baseUnit}
                          </p>
                        </div>
                      );
                    })()}
                    {parseCurrency(wholesalePriceInput) > 0 && (
                      <div className="bg-amber-50 border border-amber-100 rounded-xl p-3">
                        <p className="text-[10px] font-bold text-amber-600 uppercase tracking-wider mb-1">Atacado</p>
                        <p className="text-xl font-black text-amber-700">{formatCurrency(parseCurrency(wholesalePriceInput))}</p>
                        {wholesaleMinQtyInput && <p className="text-[10px] text-amber-500">Mín. {wholesaleMinQtyInput} {baseUnit}</p>}
                      </div>
                    )}
                  </div>

                  {/* Validation notice for UN decimal stock */}
                  {baseUnit === 'UN' && !Number.isInteger(currentStock) && (
                    <div className="flex items-center gap-2 bg-red-50 border border-red-200 rounded-xl px-4 py-3">
                      <span className="text-red-500 font-black text-lg">⚠</span>
                      <p className="text-xs text-red-700 font-semibold">
                        Estoque decimal detectado ({currentStock} UN). Produtos em UN só aceitam inteiros. Corrija no Ajuste Direto (aba Preços).
                      </p>
                    </div>
                  )}
                </div>
              </div>

              <div className="h-2" />
            </div>

            {/* Tip footer */}
            <div className="flex-shrink-0 bg-blue-50 border-t border-blue-100 px-5 py-3 flex items-center gap-2">
              <span className="text-sm">💡</span>
              <p className="text-xs text-blue-700 font-medium">
                <strong>Dica:</strong> A unidade base <strong>{baseUnit}</strong> é a referência de todo o estoque. As embalagens são apenas conversões para facilitar a compra e a venda.
              </p>
            </div>
          </div>

          {/* ════════════════════════════════════════
              STICKY BOTTOM ACTION BAR
          ════════════════════════════════════════ */}
          <div className="sticky bottom-0 z-20 bg-white border-t border-gray-100 px-4 py-3 flex items-center gap-3 flex-shrink-0 shadow-[0_-2px_8px_rgba(0,0,0,0.06)]">
            {/* Price config button */}
            <button
              type="button"
              onClick={() => setShowPriceModal(true)}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-orange-50 border border-orange-200 text-orange-700 font-bold text-sm hover:bg-orange-100 transition-colors"
            >
              <DollarSign className="w-4 h-4" />
              <span>Configurar Preços</span>
              {sellPrice > 0 && (
                <span className="text-[11px] font-mono text-orange-500 bg-orange-100 px-1.5 py-0.5 rounded-lg">
                  {formatCurrency(sellPrice)}
                </span>
              )}
            </button>

            <div className="flex-1" />

            <Button
              type="button"
              variant="outline"
              onClick={() => navigate('/produtos')}
              className="h-10 px-4 rounded-xl border-gray-200 text-gray-600 text-sm font-medium"
            >
              Cancelar
            </Button>
            <Button
              type="button"
              onClick={handleSave}
              disabled={isSaving}
              className="h-10 px-6 bg-gray-900 hover:bg-gray-800 text-white rounded-xl font-bold text-sm"
            >
              {isSaving ? 'Salvando...' : '💾 Salvar Produto'}
            </Button>
          </div>

        </div>{/* close flex-1 flex flex-col min-w-0 */}
      </div>{/* close flex flex-col lg:flex-row */}

      {/* ════════════════════════════════════════
          PRICE CONFIG MODAL
      ════════════════════════════════════════ */}
      {showPriceModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-black/40 backdrop-blur-sm">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-5xl max-h-[94vh] flex flex-col">

            {/* ── Header ── */}
            <div className="px-6 py-5 border-b border-gray-100 flex items-center justify-between shrink-0">
              <div>
                <h2 className="text-xl font-black text-gray-900">Configurar Preços</h2>
                <p className="text-sm text-gray-400 mt-0.5">
                  {name || 'Produto'}
                  {buyPrice > 0 && (
                    <> · Custo médio: <span className="font-mono font-bold text-gray-600">{formatCurrency(buyPrice)}/{baseUnit}</span></>
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowPriceModal(false)}
                className="w-9 h-9 rounded-xl flex items-center justify-center text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition-colors"
              >
                <X size={18} />
              </button>
            </div>

            {/* ── Body: 2 cols on md+ ── */}
            <div className="flex-1 flex flex-col md:flex-row min-h-0 overflow-hidden">

              {/* Left: scrollable form */}
              <div className="flex-1 overflow-y-auto p-6 space-y-4 min-h-0">

                {/* ────────────── 1. PREÇO PRINCIPAL ────────────── */}
                <div className="rounded-xl border border-emerald-200 overflow-hidden">
                  <div className="flex items-center gap-2.5 px-4 py-2.5 bg-emerald-50">
                    <div className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                    <span className="text-xs font-black uppercase tracking-widest text-emerald-700">Preço Principal</span>
                  </div>
                  <div className="p-4 space-y-3">
                    {/* sellPrice sempre visível */}
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-sm font-semibold text-gray-600 mb-2">
                          Preço de Venda (R$){priceFields.find(f=>f.key==='sellPrice')?.required && <span className="text-red-500 ml-0.5">*</span>}
                        </label>
                        <Input
                          ref={sellPriceRef}
                          value={sellPriceInput}
                          onChange={e => { setSellPriceInput(formatCurrencyInput(e.target.value)); if (errorField === 'sellPrice') setErrorField(null); }}
                          placeholder="0,00"
                          className={`h-11 rounded-xl font-mono text-base ${errorField === 'sellPrice' ? 'border-red-400 ring-2 ring-red-200 bg-red-50' : 'border-emerald-200'}`}
                        />
                        {buyPrice > 0 && sellPrice > 0 && (() => {
                          const lucro = sellPrice - buyPrice;
                          const margem = (lucro / sellPrice) * 100;
                          const pos = lucro >= 0;
                          return <p className={`text-xs mt-1 font-semibold ${pos ? 'text-emerald-600' : 'text-red-500'}`}>{pos?'+':''}{formatCurrency(lucro)} · {pos?'+':''}{margem.toFixed(1)}%</p>;
                        })()}
                      </div>
                      <div>
                        <label className="block text-sm font-semibold text-gray-600 mb-2">Preço Promocional (R$)</label>
                        <div className="flex gap-1.5">
                          <Input
                            value={promoPriceInput}
                            onChange={e => setPromoPriceInput(formatCurrencyInput(e.target.value))}
                            placeholder="0,00"
                            className="h-11 rounded-xl font-mono text-base border-emerald-200 flex-1"
                          />
                          <button
                            type="button"
                            onClick={() => setPromoActive(v => !v)}
                            title={promoActive ? 'Promoção ativa — clique para desativar' : 'Ativar promoção'}
                            className={`h-10 w-10 rounded-xl flex items-center justify-center text-xs font-black shrink-0 transition-colors ${promoActive ? 'bg-emerald-500 text-white' : 'bg-gray-100 text-gray-400 hover:bg-emerald-100 hover:text-emerald-600'}`}
                          >
                            %
                          </button>
                        </div>
                        {promoActive && promoPrice > 0 && (
                          <p className="text-xs mt-1 text-emerald-600 font-semibold">✓ Promoção ativa</p>
                        )}
                      </div>
                    </div>

                    {/* pricePerKg + packageWeightGrams: somente para unidades de peso */}
                    {(['KG','G','L','ML'] as const).includes(baseUnit as 'KG'|'G'|'L'|'ML') && (
                      <div className="grid grid-cols-2 gap-3 pt-1 border-t border-emerald-100">
                        <div>
                          <label className="block text-sm font-semibold text-gray-600 mb-2">Preço por {baseUnit} (R$)</label>
                          <Input
                            value={pricePerKgInput}
                            onChange={e => setPricePerKgInput(formatCurrencyInput(e.target.value))}
                            placeholder="0,00"
                            className="h-11 rounded-xl font-mono text-base border-emerald-200"
                          />
                          {buyPrice > 0 && parseCurrency(pricePerKgInput) > 0 && (() => {
                            const pk = parseCurrency(pricePerKgInput);
                            const lucro = pk - buyPrice;
                            const margem = (lucro / pk) * 100;
                            const pos = lucro >= 0;
                            return <p className={`text-xs mt-1 font-semibold ${pos ? 'text-emerald-600' : 'text-red-500'}`}>{pos?'+':''}{formatCurrency(lucro)}/{baseUnit} · {pos?'+':''}{margem.toFixed(1)}% margem</p>;
                          })()}
                        </div>
                        <div>
                          <label className="block text-sm font-semibold text-gray-600 mb-2">Peso do Pacote (g)</label>
                          <Input
                            value={packageWeightGramsInput}
                            onChange={e => setPackageWeightGramsInput(e.target.value.replace(/\D/g, ''))}
                            placeholder="ex: 5000 (= 5 kg)"
                            type="number"
                            min="1"
                            className="h-10 rounded-xl border-emerald-200 font-mono"
                          />
                          {packageWeightGramsInput && Number(packageWeightGramsInput) > 0 && (
                            <p className="text-xs text-emerald-600 mt-1">= {(Number(packageWeightGramsInput)/1000).toLocaleString('pt-BR', {maximumFractionDigits:3})} kg por pacote</p>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* ────────────── 2. ATACADO ────────────── */}
                {(() => {
                  const isOpen = expandedPriceSections.includes('atacado');
                  const hasData = parseCurrency(wholesalePriceInput) > 0 || atacarejoPrice > 0;
                  const toggle = () => setExpandedPriceSections(prev => isOpen ? prev.filter(s => s !== 'atacado') : [...prev, 'atacado']);
                  return (
                    <div className="rounded-xl border border-amber-200 overflow-hidden">
                      <button type="button" onClick={toggle} className="w-full flex items-center justify-between px-4 py-3 bg-amber-50 hover:bg-amber-100 transition-colors">
                        <div className="flex items-center gap-2.5">
                          <div className={`w-1.5 h-1.5 rounded-full ${hasData ? 'bg-amber-500' : 'bg-gray-300'}`} />
                          <span className="text-xs font-black uppercase tracking-widest text-amber-700">Atacado</span>
                          {hasData && !isOpen && (
                            <span className="text-xs font-bold bg-amber-100 text-amber-600 px-2 py-0.5 rounded-full">
                              {parseCurrency(wholesalePriceInput) > 0 ? formatCurrency(parseCurrency(wholesalePriceInput)) : formatCurrency(atacarejoPrice)}
                            </span>
                          )}
                        </div>
                        <ChevronDown size={14} className={`text-amber-500 transition-transform duration-200 ${isOpen ? '' : '-rotate-90'}`} />
                      </button>
                      {isOpen && (
                        <div className="p-4 grid grid-cols-2 gap-3 border-t border-amber-100">
                          <div>
                            <label className="block text-sm font-semibold text-gray-600 mb-2">Preço Atacado (R$)</label>
                            <Input
                              value={wholesalePriceInput}
                              onChange={e => { setWholesalePriceInput(formatCurrencyInput(e.target.value)); if (errorField === 'wholesalePrice') setErrorField(null); }}
                              placeholder="0,00"
                              className={`h-11 rounded-xl font-mono text-base ${errorField === 'wholesalePrice' ? 'border-red-400 ring-2 ring-red-200 bg-red-50' : 'border-amber-200'}`}
                            />
                          </div>
                          <div>
                            <label className="block text-sm font-semibold text-gray-600 mb-2">Qtd. mínima (UN)</label>
                            <Input
                              value={wholesaleMinQtyInput}
                              onChange={e => { setWholesaleMinQtyInput(e.target.value); if (errorField === 'wholesaleMinQty') setErrorField(null); }}
                              type="number"
                              placeholder="0"
                              className={`h-11 rounded-xl font-mono text-base ${errorField === 'wholesaleMinQty' ? 'border-red-400 ring-2 ring-red-200 bg-red-50' : 'border-amber-200'}`}
                            />
                          </div>
                          <div>
                            <label className="block text-sm font-semibold text-gray-600 mb-2">Atacarejo (R$)</label>
                            <Input
                              value={atacarejoPriceInput}
                              onChange={e => { setAtacarejoPriceInput(formatCurrencyInput(e.target.value)); if (errorField === 'atacarejoPrice') setErrorField(null); }}
                              placeholder="0,00"
                              className={`h-11 rounded-xl font-mono text-base ${errorField === 'atacarejoPrice' ? 'border-red-400 ring-2 ring-red-200 bg-red-50' : 'border-amber-200'}`}
                            />
                          </div>
                          <div>
                            <label className="block text-sm font-semibold text-gray-600 mb-2">Qtd. mínima atacarejo</label>
                            <Input
                              value={atacarejoMinQtyInput}
                              onChange={e => setAtacarejoMinQtyInput(e.target.value)}
                              type="number"
                              placeholder="0"
                              className="h-11 rounded-xl font-mono text-base border-amber-200"
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* ────────────── 3. CAIXA / FARDO ────────────── */}
                {(() => {
                  const isOpen = expandedPriceSections.includes('caixa');
                  const hasData = boxPrice > 0 || parseCurrency(wholesaleBoxPriceInput) > 0;
                  const toggle = () => setExpandedPriceSections(prev => isOpen ? prev.filter(s => s !== 'caixa') : [...prev, 'caixa']);
                  return (
                    <div className="rounded-xl border border-orange-200 overflow-hidden">
                      <button type="button" onClick={toggle} className="w-full flex items-center justify-between px-4 py-3 bg-orange-50 hover:bg-orange-100 transition-colors">
                        <div className="flex items-center gap-2.5">
                          <div className={`w-1.5 h-1.5 rounded-full ${hasData ? 'bg-orange-500' : 'bg-gray-300'}`} />
                          <span className="text-xs font-black uppercase tracking-widest text-orange-700">Caixa / Fardo</span>
                          {hasData && !isOpen && (
                            <span className="text-xs font-bold bg-orange-100 text-orange-600 px-2 py-0.5 rounded-full">
                              {boxLabelCalc} · {formatCurrency(boxPrice)}
                            </span>
                          )}
                        </div>
                        <ChevronDown size={14} className={`text-orange-500 transition-transform duration-200 ${isOpen ? '' : '-rotate-90'}`} />
                      </button>
                      {isOpen && (
                        <div className="p-4 space-y-3 border-t border-orange-100">
                          <div>
                            <label className="block text-sm font-semibold text-gray-600 mb-2">
                              Preço Caixa/Fardo (R$)
                              {boxQtyCalc > 1 && <span className="text-gray-400 font-normal ml-1">— {boxLabelCalc} c/ {boxQtyCalc} UN</span>}
                            </label>
                            <Input
                              value={boxPriceInput}
                              onChange={e => { setBoxPriceInput(formatCurrencyInput(e.target.value)); if (errorField === 'boxPrice') setErrorField(null); }}
                              placeholder="0,00"
                              className={`h-11 rounded-xl font-mono text-base ${errorField === 'boxPrice' ? 'border-red-400 ring-2 ring-red-200 bg-red-50' : 'border-orange-200'}`}
                            />
                            {buyPrice > 0 && boxPrice > 0 && (
                              <p className={`text-xs mt-1 font-semibold ${boxLucro >= 0 ? 'text-orange-600' : 'text-red-500'}`}>
                                {boxLucro >= 0 ? '+' : ''}{formatCurrency(boxLucro)} · {boxMargem.toFixed(1)}% margem
                              </p>
                            )}
                          </div>
                          <div>
                            <label className="block text-sm font-semibold text-gray-600 mb-2">Atacado Caixa (R$)</label>
                            <Input
                              value={wholesaleBoxPriceInput}
                              onChange={e => { setWholesaleBoxPriceInput(formatCurrencyInput(e.target.value)); if (errorField === 'wholesaleBoxPrice') setErrorField(null); }}
                              placeholder="0,00"
                              className={`h-11 rounded-xl font-mono text-base ${errorField === 'wholesaleBoxPrice' ? 'border-red-400 ring-2 ring-red-200 bg-red-50' : 'border-orange-200'}`}
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* ────────────── 4. CANAIS EXTRAS ────────────── */}
                {(() => {
                  const isOpen = expandedPriceSections.includes('extras');
                  const hasData = ifoodPrice > 0 || parseCurrency(repricePriceInput) > 0;
                  const toggle = () => setExpandedPriceSections(prev => isOpen ? prev.filter(s => s !== 'extras') : [...prev, 'extras']);
                  return (
                    <div className="rounded-xl border border-violet-200 overflow-hidden">
                      <button type="button" onClick={toggle} className="w-full flex items-center justify-between px-4 py-3 bg-violet-50 hover:bg-violet-100 transition-colors">
                        <div className="flex items-center gap-2.5">
                          <div className={`w-1.5 h-1.5 rounded-full ${hasData ? 'bg-violet-500' : 'bg-gray-300'}`} />
                          <span className="text-xs font-black uppercase tracking-widest text-violet-700">Canais Extras</span>
                          {hasData && !isOpen && (
                            <span className="text-xs font-bold bg-violet-100 text-violet-600 px-2 py-0.5 rounded-full">
                              iFood: {formatCurrency(ifoodPrice)}
                            </span>
                          )}
                        </div>
                        <ChevronDown size={14} className={`text-violet-500 transition-transform duration-200 ${isOpen ? '' : '-rotate-90'}`} />
                      </button>
                      {isOpen && (
                        <div className="p-4 border-t border-violet-100 space-y-3">
                          <div className="grid grid-cols-2 gap-3">
                            <div>
                              <label className="block text-sm font-semibold text-gray-600 mb-2">Preço iFood (R$)</label>
                              <Input
                                value={ifoodPriceInput}
                                onChange={e => { setIfoodPriceInput(formatCurrencyInput(e.target.value)); if (errorField === 'ifoodPrice') setErrorField(null); }}
                                placeholder="0,00"
                                className={`h-11 rounded-xl font-mono text-base ${errorField === 'ifoodPrice' ? 'border-red-400 ring-2 ring-red-200 bg-red-50' : 'border-violet-200'}`}
                              />
                              {buyPrice > 0 && ifoodPrice > 0 && (() => {
                                const lucro = ifoodPrice - buyPrice;
                                const margem = (lucro / ifoodPrice) * 100;
                                const pos = lucro >= 0;
                                return <p className={`text-xs mt-1 font-semibold ${pos ? 'text-violet-600' : 'text-red-500'}`}>{pos?'+':''}{formatCurrency(lucro)} · {pos?'+':''}{margem.toFixed(1)}%</p>;
                              })()}
                            </div>
                            <div>
                              <label className="block text-sm font-semibold text-gray-600 mb-2">Reposição (R$)</label>
                              <Input
                                value={repricePriceInput}
                                onChange={e => { setRepricePriceInput(formatCurrencyInput(e.target.value)); if (errorField === 'repricePrice') setErrorField(null); }}
                                placeholder="0,00"
                                className={`h-11 rounded-xl font-mono text-base ${errorField === 'repricePrice' ? 'border-red-400 ring-2 ring-red-200 bg-red-50' : 'border-violet-200'}`}
                              />
                            </div>
                          </div>
                          {/* Campo config */}
                          <div className="border border-gray-200 rounded-xl overflow-hidden mt-1">
                            <button
                              type="button"
                              onClick={() => setIsPriceEditing(v => !v)}
                              className="w-full flex items-center justify-between px-4 py-2.5 hover:bg-gray-50 transition-colors text-[10px] font-bold text-gray-400 uppercase tracking-wider"
                            >
                              Configurar campos visíveis
                              <ChevronDown size={12} className={`transition-transform duration-200 ${isPriceEditing ? '' : '-rotate-90'}`} />
                            </button>
                            {isPriceEditing && (
                              <div className="px-4 pb-4 space-y-3 border-t border-gray-100">
                                <div className="flex items-center gap-3 text-[9px] text-gray-400 font-bold uppercase tracking-wider pt-3">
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
                                            <button
                                              type="button"
                                              onClick={() => { const u = priceFields.map(f => f.key===key?{...f,visible:!f.visible}:f); setPriceFields(u); savePriceFields(u); }}
                                              className={`w-8 h-5 rounded-full relative shrink-0 transition-colors ${field.visible ? 'bg-orange-500' : 'bg-gray-300'}`}
                                            >
                                              <div className={`w-3.5 h-3.5 bg-white rounded-full absolute top-0.5 shadow transition-all ${field.visible ? 'right-0.5' : 'left-0.5'}`} />
                                            </button>
                                            <input
                                              value={field.label}
                                              onChange={e => setPriceFields(prev => prev.map(f => f.key===key?{...f,label:e.target.value}:f))}
                                              onBlur={() => savePriceFields(priceFields)}
                                              className="flex-1 h-7 px-2 text-xs rounded-lg border border-gray-200 bg-white focus:outline-none focus:ring-1 focus:ring-orange-400 text-gray-700"
                                            />
                                            <button
                                              type="button"
                                              onClick={() => { const u = priceFields.map(f => f.key===key?{...f,required:!f.required}:f); setPriceFields(u); savePriceFields(u); }}
                                              className={`w-8 h-7 rounded-lg border-2 shrink-0 flex items-center justify-center font-black text-sm transition-all ${field.required ? 'border-red-400 bg-red-50 text-red-500' : 'border-gray-200 bg-white text-gray-300 hover:border-red-300'}`}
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
                                  onClick={() => { const r = DEFAULT_PRICE_FIELDS.map(d=>({...d})); setPriceFields(r); savePriceFields(r); }}
                                  className="text-[10px] text-orange-500 hover:text-orange-700 font-semibold transition-colors"
                                >
                                  Restaurar nomes padrão
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })()}

              </div>{/* /left */}

              {/* ── Right: summary panel ── */}
              <div className="w-full md:w-80 shrink-0 border-t md:border-t-0 md:border-l border-gray-100 bg-gray-50/60 p-6 space-y-5 overflow-y-auto">
                <p className="text-sm font-black uppercase tracking-widest text-gray-400">Resumo</p>

                {/* Preço de Custo — editável */}
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-gray-400 uppercase tracking-wide">
                    Preço de Custo<span className="text-red-400 ml-0.5">*</span>
                  </label>
                  <div className="relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-gray-400 font-bold pointer-events-none">R$</span>
                    <Input
                      ref={buyPriceRef}
                      value={buyPriceInput}
                      onChange={e => setBuyPriceInput(formatCurrencyInput(e.target.value))}
                      placeholder="0,00"
                      className="h-11 pl-9 rounded-xl border-gray-200 font-mono text-base text-gray-800 focus:border-blue-400"
                    />
                  </div>
                  {buyPrice > 0 && (
                    <p className="text-xs text-gray-400">{formatCurrency(buyPrice)}/{baseUnit} · custo por unidade</p>
                  )}
                </div>

                {/* Lucro varejo */}
                {buyPrice > 0 && sellPrice > 0 && (() => {
                  const lucro = sellPrice - buyPrice;
                  const margem = (lucro / sellPrice) * 100;
                  const pos = lucro >= 0;
                  return (
                    <div className="space-y-1">
                      <p className="text-xs font-bold text-gray-400 uppercase tracking-wide">Lucro no varejo</p>
                      <div className="flex items-center gap-2">
                        <span className={`text-lg font-black font-mono ${pos ? 'text-emerald-600' : 'text-red-500'}`}>{pos?'+':''}{formatCurrency(lucro)}</span>
                        <span className={`text-sm font-bold px-2 py-0.5 rounded-lg ${pos ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-600'}`}>{pos?'+':''}{margem.toFixed(1)}%</span>
                      </div>
                    </div>
                  );
                })()}

                {/* Simulador */}
                {buyPrice > 0 && (
                  <div className="space-y-2">
                    {/* Header + mode toggle */}
                    <div className="flex items-center justify-between">
                      <p className="text-xs font-bold text-gray-400 uppercase tracking-wide">Simulador</p>
                      <div className="flex rounded-lg overflow-hidden border border-gray-200 text-xs font-black">
                        <button type="button" onClick={() => setSimMode('preco')}
                          className={`px-2 py-1 transition-colors border-r border-gray-200 ${simMode === 'preco' ? 'bg-blue-600 text-white' : 'bg-white text-gray-400 hover:bg-gray-50'}`}>
                          Por Preço
                        </button>
                        <button type="button" onClick={() => setSimMode('margem')}
                          className={`px-2 py-1 transition-colors border-r border-gray-200 ${simMode === 'margem' ? 'bg-emerald-500 text-white' : 'bg-white text-gray-400 hover:bg-gray-50'}`}>
                          Margem
                        </button>
                        <button type="button" onClick={() => setSimMode('markup')}
                          className={`px-2 py-1 transition-colors ${simMode === 'markup' ? 'bg-orange-500 text-white' : 'bg-white text-gray-400 hover:bg-gray-50'}`}>
                          Markup
                        </button>
                      </div>
                    </div>

                    {/* ── Modo: Por Preço ── */}
                    {simMode === 'preco' && (() => {
                      const simPrice = parseCurrency(simPriceInput);
                      const lucro = simPrice > 0 ? Math.round((simPrice - buyPrice) * 100) / 100 : null;
                      const margemR = (lucro !== null && simPrice > 0) ? Math.round((lucro / simPrice) * 1000) / 10 : null;
                      const markupR = (lucro !== null && buyPrice > 0) ? Math.round((lucro / buyPrice) * 1000) / 10 : null;
                      const pos = lucro !== null && lucro >= 0;
                      return (
                        <div className="space-y-2">
                          <div className="flex items-center gap-2">
                            <div className="relative flex-1">
                              <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-gray-400 font-bold pointer-events-none">R$</span>
                              <input
                                type="text"
                                inputMode="decimal"
                                value={simPriceInput}
                                onChange={e => setSimPriceInput(formatCurrencyInput(e.target.value))}
                                placeholder="0,00"
                                className="w-full h-11 pl-9 pr-3 rounded-xl border border-gray-200 text-base font-mono font-bold focus:outline-none focus:ring-1 focus:ring-blue-400 focus:border-blue-400"
                              />
                            </div>
                            {simPriceInput && simPrice > 0 && (
                              <button
                                type="button"
                                onClick={() => { setSellPriceInput(simPriceInput); setSimPriceInput(''); }}
                                className="h-9 px-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-bold transition-colors shrink-0"
                              >
                                Usar
                              </button>
                            )}
                          </div>
                          {lucro !== null && (
                            <div className={`rounded-xl px-3 py-2.5 space-y-1.5 ${pos ? 'bg-emerald-50 border border-emerald-200' : 'bg-red-50 border border-red-200'}`}>
                              <div className="flex items-center justify-between">
                                <span className="text-sm text-gray-500 font-semibold">Lucro</span>
                                <span className={`text-base font-black font-mono ${pos ? 'text-emerald-700' : 'text-red-600'}`}>{pos?'+':''}{formatCurrency(lucro)}</span>
                              </div>
                              <div className="flex items-center justify-between">
                                <span className="text-sm text-gray-500 font-semibold">Margem real</span>
                                <span className={`text-sm font-black px-2 py-0.5 rounded-lg ${pos ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-600'}`}>{pos?'+':''}{margemR}%</span>
                              </div>
                              <div className="flex items-center justify-between">
                                <span className="text-sm text-gray-500 font-semibold">Markup</span>
                                <span className={`text-sm font-black px-2 py-0.5 rounded-lg ${pos ? 'bg-orange-100 text-orange-700' : 'bg-red-100 text-red-600'}`}>{pos?'+':''}{markupR}%</span>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })()}

                    {/* ── Modos: Margem / Markup ── */}
                    {simMode !== 'preco' && (
                      <div className="space-y-1.5">
                        <p className="text-[9px] text-gray-400 leading-tight bg-gray-100 rounded-lg px-2 py-1">
                          {simMode === 'markup'
                            ? 'Preço = Custo × (1 + %markup) — % sobre o custo'
                            : 'Preço = Custo ÷ (1 − %margem) — % sobre o preço final'}
                        </p>
                        {[20, 30, 40].map(pct => {
                          const sim = calcSimulatorPrice(buyPrice, pct, simMode as 'markup'|'margem');
                          if (!sim) return null;
                          const isCurrent = sellPrice > 0 && Math.abs(sellPrice - sim.price) < 0.015;
                          return (
                            <button key={pct} type="button" onClick={() => setSellPriceInput(sim.priceForInput)}
                              className={`w-full px-3 py-2 rounded-lg text-xs transition-all text-left ${isCurrent ? 'bg-emerald-100 ring-1 ring-emerald-300' : 'bg-white border border-gray-200 hover:border-blue-300 active:scale-95'}`}>
                              <div className="flex items-center justify-between mb-0.5">
                                <span className={`font-black text-[11px] ${simMode === 'markup' ? 'text-orange-500' : 'text-emerald-600'}`}>{pct}% {simMode}</span>
                                <span className="font-mono font-black text-gray-800">{formatCurrency(sim.price)}</span>
                              </div>
                              <div className="flex gap-2 text-[9px] text-gray-400">
                                <span>Lucro {formatCurrency(sim.lucro)}</span>
                                <span>·</span>
                                <span>Margem {sim.margemReal}%</span>
                                <span>·</span>
                                <span>Markup {sim.markupReal}%</span>
                              </div>
                            </button>
                          );
                        })}
                        <div className="pt-1 space-y-1.5">
                          <div className="flex items-center gap-2">
                            <input type="number" min="1" max="999"
                              value={simMarginInput}
                              onChange={e => setSimMarginInput(e.target.value)}
                              placeholder="ex: 35"
                              className="w-16 h-8 px-2 rounded-lg border border-gray-200 text-xs font-mono text-center focus:outline-none focus:ring-1 focus:ring-blue-400 focus:border-blue-400"
                            />
                            <span className="text-xs text-gray-400 font-bold">% {simMode}</span>
                          </div>
                          {(() => {
                            const pct = parseFloat(simMarginInput);
                            const sim = calcSimulatorPrice(buyPrice, pct, simMode as 'markup'|'margem');
                            if (!sim) {
                              if (pct > 0 && simMode === 'margem' && pct >= 100)
                                return <p className="text-[10px] text-red-400">Margem não pode ser ≥ 100%</p>;
                              return null;
                            }
                            return (
                              <button type="button" onClick={() => setSellPriceInput(sim.priceForInput)}
                                className="w-full px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-left transition-colors active:scale-95">
                                <div className="flex items-center justify-between mb-0.5">
                                  <span className="text-[10px] font-bold text-blue-200">{pct}% {simMode}</span>
                                  <span className="font-mono font-black text-sm">{formatCurrency(sim.price)}</span>
                                </div>
                                <div className="flex gap-2 text-[9px] text-blue-200">
                                  <span>Lucro {formatCurrency(sim.lucro)}</span>
                                  <span>·</span>
                                  <span>Margem {sim.margemReal}%</span>
                                  <span>·</span>
                                  <span>Markup {sim.markupReal}%</span>
                                </div>
                              </button>
                            );
                          })()}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Todos os canais */}
                {buyPrice > 0 && (sellPrice > 0 || boxPrice > 0 || parseCurrency(wholesalePriceInput) > 0 || parseCurrency(wholesaleBoxPriceInput) > 0 || atacarejoPrice > 0) && (
                  <div className="space-y-2 pt-3 border-t border-gray-200">
                    <p className="text-xs font-bold text-gray-400 uppercase tracking-wide">Todos os canais</p>
                    {[
                      sellPrice > 0 && { label: 'Varejo/unid.', sell: sellPrice, cost: buyPrice },
                      parseCurrency(wholesalePriceInput) > 0 && { label: 'Atacado/unid.', sell: parseCurrency(wholesalePriceInput), cost: buyPrice },
                      atacarejoPrice > 0 && { label: 'Atacarejo', sell: atacarejoPrice, cost: buyPrice },
                      boxPrice > 0 && { label: `${boxLabelCalc}/${boxQtyCalc}UN`, sell: boxPrice, cost: boxCostTotal },
                      parseCurrency(wholesaleBoxPriceInput) > 0 && { label: `Atac. ${boxLabelCalc}`, sell: parseCurrency(wholesaleBoxPriceInput), cost: boxCostTotal },
                    ].filter(Boolean).map((r: any) => {
                      const lucro = Math.round((r.sell - r.cost) * 100) / 100;
                      const margem = r.sell > 0 ? (lucro / r.sell) * 100 : 0;
                      const pos = lucro >= 0;
                      return (
                        <div key={r.label} className="flex items-center justify-between">
                          <span className="text-sm text-gray-500 font-medium truncate">{r.label}</span>
                          <span className={`text-sm font-bold shrink-0 ml-2 ${pos ? 'text-emerald-600' : 'text-red-500'}`}>{pos?'+':''}{margem.toFixed(1)}%</span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>{/* /right */}

            </div>{/* /body */}

            {/* ── Footer ── */}
            <div className="px-6 py-4 border-t border-gray-100 flex items-center justify-between shrink-0">
              <p className="text-sm text-gray-400 hidden sm:block">
                {[sellPrice > 0 || (baseUnit !== 'UN' && parseCurrency(pricePerKgInput) > 0), parseCurrency(wholesalePriceInput) > 0, boxPrice > 0, ifoodPrice > 0].filter(Boolean).length} canal(is) configurado(s)
              </p>
              <Button
                type="button"
                onClick={() => setShowPriceModal(false)}
                className="h-11 px-8 bg-gray-900 hover:bg-gray-800 text-white rounded-xl font-bold text-base"
              >
                Salvar preços
              </Button>
            </div>

          </div>
        </div>
      )}
    </div>
  );
}
