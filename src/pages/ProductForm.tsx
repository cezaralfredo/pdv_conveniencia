import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
  getProducts, saveProductFast, adjustProductStock, Product, getCategories, getCompanySettings, apiFetch, Category
} from '@/store/data';
import { useDataSync } from '@/hooks/useDataSync';
import { formatCurrency, parseCurrency, formatCurrencyInput } from '@/lib/utils';
import { calcWeightedAvgCost, calcSimulatorPrice } from '@/lib/pricing';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import {
  ChevronLeft, ChevronDown, ChevronRight, Package, Layers, DollarSign, Info, Upload, Plus, Edit2, Trash2, X, Calculator
} from 'lucide-react';

// #region debug-point product-save-runtime
const reportProductSaveDebug = (hypothesisId: 'A' | 'B' | 'C' | 'D' | 'E', msg: string, data: Record<string, unknown> = {}) => {
  if (typeof window === 'undefined' || typeof fetch === 'undefined') return;
  const hostname = window.location.hostname;
  const isLocalDebugHost = hostname === 'localhost' || hostname === '127.0.0.1';
  if (!isLocalDebugHost) return;
  fetch('http://127.0.0.1:7777/event', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sessionId: 'product-save-slow',
      runId: 'pre-fix-frontend',
      hypothesisId,
      location: 'src/pages/ProductForm.tsx',
      msg: `[DEBUG] ${msg}`,
      data,
      ts: Date.now(),
    }),
  }).catch(() => {});
};
// #endregion

// �"��"��"� Price fields config �"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"�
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

// �"��"��"� Types �"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"�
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
  { value: 'UN',    label: 'Unidade (UN)',    desc: 'Lata, garrafa, unidade, peça⬦' },
  { value: 'CX',    label: 'Caixa (CX)',      desc: 'Produtos controlados por caixa' },
  { value: 'FD',    label: 'Fardo (FD)',      desc: 'Produtos controlados por fardo' },
  { value: 'CTLA',  label: 'Cartela (CTLA)',  desc: 'Cartela, blister, pack⬦' },
  { value: 'MRC',   label: 'Marca (MRC)',     desc: 'Caixinha/mark de cigarro, etc.' },
  { value: 'KG',    label: 'Quilograma (KG)', desc: 'Linguiça, queijo, frios a granel⬦' },
  { value: 'G',     label: 'Grama (G)',       desc: 'Especiarias, produtos leves⬦' },
  { value: 'L',     label: 'Litro (L)',       desc: 'Bebidas a granel, água⬦' },
  { value: 'ML',    label: 'Mililitro (ML)',  desc: 'Xaropes, bebidas medidas⬦' },
] as const;

// �"��"��"� Component �"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"�
export default function ProductForm() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const isEdit = !!id;
  const isInIframe = typeof window !== 'undefined' && window !== window.parent;
  const [formReady, setFormReady] = useState<boolean>(
    () => !isEdit || !!getProducts().find(p => p.id === id)
  );

  const closeOrNavigate = () => {
    if (window !== window.parent) {
      window.parent.postMessage({ type: 'productForm:done' }, '*');
    } else {
      navigate('/produtos');
    }
  };

  const [products, setProducts] = useState<Product[]>(getProducts());
  const [categories, setCategories] = useState<Category[]>(getCategories());

  // categoriesUpdated é essencial no modal iframe: lá as categorias chegam por
  // fetch próprio DEPOIS dos eventos de produto/settings — sem esta inscrição
  // o dropdown de categoria ficava vazio
  useDataSync(['productsUpdated', 'settingsUpdated', 'categoriesUpdated'], useCallback(() => {
    setProducts(getProducts());
    setCategories(getCategories());
    if (!hasPopulated.current) {
      setPackages(parseGlobalPackages(getCompanySettings().packagesGlobalConfig));
    }
  }, []));

  const existingProduct = useMemo(() => (id ? products.find(p => p.id === id) : null), [id, products]);

  // �"��"� Cadastro state �"��"�
  const [name, setName] = useState<string>(
    () => (id ? getProducts().find(p => p.id === id)?.name || '' : '')
  );
  const [code, setCode] = useState('');
  const [barcode, setBarcode] = useState('');
  const [category, setCategory] = useState('');
  const [description, setDescription] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [urlInput, setUrlInput] = useState('');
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

  // �"��"� Embalagens state �"��"�
  const [packages, setPackages] = useState<PackageRow[]>(() =>
    parseGlobalPackages(getCompanySettings().packagesGlobalConfig)
  );
  const [isWeighted, setIsWeighted] = useState(false);
  const [editingPkgId, setEditingPkgId] = useState<string | null>(null);
  const [newPkgLabel, setNewPkgLabel] = useState('');
  const [newPkgQty, setNewPkgQty] = useState('6');

  // �"��"� Entrada state �"��"�
  const [entryType, setEntryType] = useState('Caixa');
  const [entryQty, setEntryQty] = useState('1');
  // Mapa pkg.id � ' quantidade informada (entrada multi-embalagem)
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

  // �"��"� Preços state �"��"�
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
  const [ifoodUseDelivery, setIfoodUseDelivery] = useState(false); // true = entregador do iFood (plano entrega)
  const [promoPriceInput, setPromoPriceInput] = useState('');
  const [promoActive, setPromoActive] = useState(false);
  const [superPromo, setSuperPromo] = useState(false);
  const [isActive,    setIsActive]    = useState(true);
  const [minStockInput, setMinStockInput] = useState('0');
  const [boxQuantityInput, setBoxQuantityInput] = useState('1');

  const [isSaving, setIsSaving] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [activeStep, setActiveStep] = useState('dados');
  const [showPriceModal, setShowPriceModal] = useState(false);
  const [activePriceTab, setActivePriceTab] = useState('varejo');
  const [expandedPriceSections, setExpandedPriceSections] = useState<string[]>([]);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [stockDisplayInput, setStockDisplayInput] = useState('0');

  // �"��"� Base unit �"��"�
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

  useEffect(() => {
    hasPopulated.current = false;
    setFormReady(!isEdit || !!getProducts().find(p => p.id === id));
    setLoadError(null);

    setName('');
    setCode('');
    setBarcode('');
    setCategory('');
    setDescription('');
    setImageUrl('');
    setUrlInput('');
    setIsUploadingImage(false);
    setErrorField(null);
    setIsPriceEditing(false);
    setShowConversaoPreview(false);
    setShowEmbalagens(false);
    setShowAllEntryPkgs(false);
    setEntrySellPrices({});
    setShowEntrySellPrices(false);

    setPackages(parseGlobalPackages(getCompanySettings().packagesGlobalConfig));
    setIsWeighted(false);
    setEditingPkgId(null);
    setNewPkgLabel('');
    setNewPkgQty('6');

    setEntryType('Caixa');
    setEntryQty('1');
    setEntryQtys({});
    setEntryTotalCost('');
    setEntryCostMode('per_pkg');
    setEntryExtraUnits('');
    setEntryWholesaleInput('');
    setShowAdjustStock(false);
    setAdjustStockInput('');
    setAdjustStockMode('add');
    setEntrySupplier('');
    setEntryNotes('');
    setEntryDate(new Date().toISOString().split('T')[0]);
    setCurrentStock(0);
    setPurchaseHistory([]);

    setBuyPriceInput('');
    setSellPriceInput('');
    setSimPriceInput('');
    setWholesalePriceInput('');
    setWholesaleMinQtyInput('');
    setAtacarejoPriceInput('');
    setAtacarejoMinQtyInput('');
    setBoxPriceInput('');
    setWholesaleBoxPriceInput('');
    setRepricePriceInput('');
    setPricePerKgInput('');
    setPackageWeightGramsInput('');
    setIfoodPriceInput('');
    setPromoPriceInput('');
    setPromoActive(false);
    setSuperPromo(false);
    setIsActive(true);
    setMinStockInput('0');
    setBoxQuantityInput('1');

    setIsSaving(false);
    setActiveStep('dados');
    setShowPriceModal(false);
    setActivePriceTab('varejo');
    setExpandedPriceSections([]);
    setAdvancedOpen(false);
    setStockDisplayInput('0');
    setBaseUnit('UN');
  }, [id, isEdit]);

  // �"��"� Populate from existing product (runs once when product first loads) �"��"�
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
    setUrlInput(p.imageUrl?.startsWith('http') ? p.imageUrl : '');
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
    // Restaura o modo de entrega a partir da comissão salva (mais próxima de qual plano)
    if (p.ifoodCommission && p.ifoodCommission > 0) {
      const cs = getCompanySettings();
      const basicTotal    = (cs.ifoodFeePct ?? 12) + (cs.ifoodPaymentFeePct ?? 3.2);
      const deliveryTotal = (cs.ifoodDeliveryFeePct ?? 23) + (cs.ifoodPaymentFeePct ?? 3.2);
      setIfoodUseDelivery(Math.abs(p.ifoodCommission - deliveryTotal) < Math.abs(p.ifoodCommission - basicTotal));
    }
    setPromoPriceInput(p.promoPrice ? p.promoPrice.toFixed(2).replace('.', ',') : '');
    setPromoActive(!!p.promoActive);
    setSuperPromo(!!p.superPromo);
    setIsActive(p.isActive !== false); // default true
    setMinStockInput(p.minStock ? String(p.minStock) : '0');
    setBoxQuantityInput(p.boxQuantity ? String(p.boxQuantity) : '1');
    setPricePerKgInput(p.pricePerKg ? p.pricePerKg.toFixed(2).replace('.', ',') : '');
    setPackageWeightGramsInput(p.packageWeightGrams ? String(Math.round(p.packageWeightGrams)) : '');
    const restoredUnit = (p.unit || (p.isWeighted ? 'KG' : 'UN')) as string;
    setBaseUnit(restoredUnit as 'UN' | 'CX' | 'FD' | 'CTLA' | 'MRC' | 'KG' | 'G' | 'L' | 'ML');
    setStockDisplayInput(
      (['KG','G','L','ML'] as string[]).includes(restoredUnit)
        ? String(p.stock || 0).replace('.', ',')
        : String(Math.round(p.stock || 0))
    );
    const _baseLabelMap: Record<string, string> = { UN: 'Unidade', CX: 'CX', FD: 'FD', CTLA: 'Cartela', MRC: 'Marca', KG: 'KG', G: 'G', L: 'L', ML: 'ML' };
    const _baseLabel = _baseLabelMap[restoredUnit] || 'Unidade';
    setPackages(prev => prev.map(pkg => pkg.qty === 1 ? { ...pkg, label: _baseLabel } : pkg));
    setLoadError(null);
    setFormReady(true);
  }, [existingProduct]);

  // Timeout de segurança: se o produto não carregar em 8s (ex: falha de rede), mostra erro
  useEffect(() => {
    if (!isEdit || formReady) return;
    const timer = setTimeout(() => {
      if (!hasPopulated.current) {
        console.error('[ProductEdit] timeout waiting for product data');
        setLoadError('Não foi possível carregar os dados do produto. Feche e abra novamente.');
      }
    }, 8000);
    return () => clearTimeout(timer);
  }, [isEdit, formReady]);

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

  // �"��"� Derived values �"��"�
  const buyPrice = parseCurrency(buyPriceInput) || 0;
  const sellPrice = parseCurrency(sellPriceInput) || 0;
  const boxPrice = parseCurrency(boxPriceInput) || 0;
  const atacarejoPrice = parseCurrency(atacarejoPriceInput) || 0;
  const ifoodPrice = parseCurrency(ifoodPriceInput) || 0;
  const promoPrice = parseCurrency(promoPriceInput) || 0;

  // ── Taxas iFood (globais em Configurações → Integrações) ──
  const ifoodCfg = getCompanySettings();
  const ifoodPaymentPct   = ifoodCfg.ifoodPaymentFeePct ?? 3.2;
  const ifoodBasicPct     = (ifoodCfg.ifoodFeePct ?? 12) + ifoodPaymentPct;         // entrega própria
  const ifoodDeliveryPct  = (ifoodCfg.ifoodDeliveryFeePct ?? 23) + ifoodPaymentPct; // entregador do iFood
  const ifoodActivePct    = ifoodUseDelivery ? ifoodDeliveryPct : ifoodBasicPct;
  const ifoodCalc = (price: number, pct: number) => {
    const taxas = Math.round(price * pct) / 100; // pct já em %, arredonda a centavos
    const liquido = Math.round((price - taxas) * 100) / 100;
    return { taxas, liquido, lucro: Math.round((liquido - buyPrice) * 100) / 100 };
  };

  // Entry �" multi-embalagem: total em unidades base = Σ(qty[pkg.id] * pkg.qty)
  const multiTotalUnits = packages.reduce((sum, pkg) => {
    return sum + (parseFloat(entryQtys[pkg.id] || '0') || 0) * pkg.qty;
  }, 0);
  // entryPkg fica como a embalagem "Unidade" (qty=1) para que entryQtyNum já seja em base units
  const entryPkg = packages.find(p => p.qty === 1) || packages[0];
  const entryUnitsPerPkg = 1;
  const entryQtyNum = multiTotalUnits;                      // total em unidades base
  const entryTotalUnits = multiTotalUnits;
  const entryCostRaw = parseCurrency(entryTotalCost) || 0;
  // entryCostMode: 'per_pkg' � ' custo por unidade base; 'total' � ' custo total da compra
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

  // �"��"� Weighted entry derived values (kept for compat) �"��"�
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

  // �"��"� Custo médio ponderado (CMP) preview �"��"�
  // Custo médio que o produto terá AP�"S esta entrada ser confirmada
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

  // �"��"� Helpers �"��"�
  // Rounds stock to the appropriate precision for the base unit
  const roundStock = (v: number) =>
    baseUnit === 'UN' ? Math.round(v) : Math.round(v * 1000) / 1000;

  // �"��"� Handlers �"��"�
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
        setUrlInput('');
        try {
          const res = await apiFetch('/api/upload-image', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ image: dataUrl }) });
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
    // Estoque: se estiver editando, aplica a DIFERENÇA (delta) atomicamente no
    // servidor antes de salvar o resto do produto — nunca grava currentStock
    // como valor absoluto. `existingProduct.stock` é o estoque mais recente
    // conhecido pelo cliente (state sincronizado por socket/polling); mesmo
    // não sendo garantidamente fresco no segundo exato do clique, isso reduz
    // muito a janela de corrida em relação a formulários abertos por minutos.
    const prevStock = existingProduct?.stock ?? 0;
    let finalStock = currentStock;
    if (existingProduct && currentStock !== prevStock) {
      const stockDelta = roundStock(currentStock - prevStock);
      if (stockDelta !== 0) {
        const stockResult = await adjustProductStock([{
          productId: existingProduct.id,
          delta: stockDelta,
          type: stockDelta > 0 ? 'purchase_entry' : 'manual_adjustment',
          reason: stockDelta > 0 ? (purchaseHistory[0]?.supplier || 'Entrada de estoque') : 'Ajuste manual via formulário',
        }]);
        if (!stockResult.ok) {
          toast.error(stockResult.error || 'Erro ao ajustar estoque.');
          return;
        }
        finalStock = stockResult.changes![0].newStock;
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
      boxQuantity: parseInt(boxQuantityInput) || primaryPkg?.qty || 1,
      packagesConfig: JSON.stringify(packages),
      ifoodPrice: parseCurrency(ifoodPriceInput),
      ifoodCommission: Math.round(ifoodActivePct * 100) / 100,
      promoPrice: parseCurrency(promoPriceInput) || 0,
      promoActive,
      superPromo,
      isActive,
      stock: finalStock,
      minStock: parseFloat(minStockInput.replace(',', '.')) || 0,
      barcode: barcode || undefined,
      imageUrl: imageUrl || undefined,
      purchaseHistory,
      isKit: existingProduct?.isKit ?? false,
    };

    if (!existingProduct) {
      const maxCode = products.reduce((max, p) => Math.max(max, p.code || 0), 0);
      product.code = maxCode + 1;
      // Produto novo: sem risco de concorrência (registro ainda não existe),
      // grava direto — o ajuste atômico acima só se aplica a produtos existentes.
      if (currentStock > 0) {
        (product as any)._movementType   = 'purchase_entry';
        (product as any)._movementReason = purchaseHistory[0]?.supplier || 'Entrada de estoque';
      }
    }

    setIsSaving(true);
    const saveStartedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    // #region debug-point product-save-start
    void reportProductSaveDebug('A', 'product form save started', {
      isEdit,
      productId: product.id,
      purchaseHistoryCount: Array.isArray(product.purchaseHistory) ? product.purchaseHistory.length : 0,
      packagesCount: Array.isArray(packages) ? packages.length : 0,
      payloadSize: JSON.stringify(product).length,
      stockChanged: currentStock !== prevStock,
      currentStock,
      prevStock,
    });
    // #endregion
    try {
      const ok = await saveProductFast(product);
      // #region debug-point product-save-finish
      void reportProductSaveDebug(ok ? 'B' : 'E', 'product form save finished', {
        ok,
        productId: product.id,
        durationMs: Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - saveStartedAt),
      });
      // #endregion
      if (!ok) toast.error('Erro ao sincronizar com servidor. Dados salvos localmente.');
      toast.success(isEdit ? 'Produto atualizado!' : 'Produto cadastrado!');
      closeOrNavigate();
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

  // Total da embalagem ao lado dos preços unitários: com "Qtd por Caixa/Fardo"
  // preenchida, mostra quanto fica a caixa naquele preço e o lucro total dela
  // (ex.: "12 un: R$ 50,28 · lucro +R$ 12,36")
  const boxQtyNum = parseInt(boxQuantityInput) || 0;
  const boxTotalHint = (unitPrice: number) => {
    if (boxQtyNum > 1 && unitPrice > 0) {
      const lucroTotal = buyPrice > 0 ? (unitPrice - buyPrice) * boxQtyNum : null;
      return (
        <p className="text-[11px] mt-0.5 font-semibold text-blue-500">
          {boxQtyNum} un: {formatCurrency(unitPrice * boxQtyNum)}
          {lucroTotal !== null && (
            <span className={lucroTotal >= 0 ? 'text-emerald-600' : 'text-red-500'}>
              {' '}· lucro {lucroTotal >= 0 ? '+' : ''}{formatCurrency(lucroTotal)}
            </span>
          )}
        </p>
      );
    }
    return null;
  };

  // �"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"��"�
  // return
  return (
    <div className="min-h-screen bg-gray-50 -m-3 sm:-m-4 md:-m-6 pb-24">
      <div className={`px-4 sm:px-6 lg:px-8 py-5 ${isInIframe ? 'pt-6' : ''}`}>

        {/* Breadcrumb — oculto dentro do iframe modal */}
        <div className={`flex items-center gap-2 mb-5 ${isInIframe ? 'hidden' : ''}`}>
          <button
            onClick={() => closeOrNavigate()}
            className="flex items-center gap-1.5 text-sm font-semibold text-gray-500 hover:text-blue-600 transition-colors"
          >
            <ChevronLeft className="h-4 w-4" />
            Produtos
          </button>
          <span className="text-gray-300 text-sm">/</span>
          <h1 className="text-sm font-black text-gray-800">
            {isEdit ? 'Editar Produto' : 'Novo Produto'}
          </h1>
        </div>

        {/* Banner de erro de carregamento */}
        {loadError && (
          <div className="mb-4 flex items-center gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            <X className="w-4 h-4 shrink-0" />
            <span>{loadError}</span>
            <button onClick={closeOrNavigate} className="ml-auto text-xs underline hover:no-underline">Fechar</button>
          </div>
        )}

        {/* ── Toggle Ativar / Desativar produto ── */}
        <div className={`flex items-center justify-between px-4 py-3 rounded-2xl border-2 transition-colors ${
          isActive
            ? 'bg-emerald-50 border-emerald-200'
            : 'bg-red-50 border-red-200'
        }`}>
          <div>
            <p className={`text-sm font-bold ${isActive ? 'text-emerald-700' : 'text-red-700'}`}>
              {isActive ? '✅ Produto Ativo' : '🚫 Produto Desativado'}
            </p>
            <p className="text-xs text-gray-500 mt-0.5">
              {isActive
                ? 'Aparece no catálogo público e no PDV normalmente.'
                : 'Oculto no catálogo. No PDV aparece com aviso de desativado.'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setIsActive(v => !v)}
            className={`h-9 px-4 rounded-xl text-xs font-black border-2 transition-all whitespace-nowrap ${
              isActive
                ? 'bg-white text-red-600 border-red-300 hover:bg-red-50'
                : 'bg-white text-emerald-600 border-emerald-300 hover:bg-emerald-50'
            }`}
          >
            {isActive ? 'DESATIVAR' : 'ATIVAR'}
          </button>
        </div>

        {/* Navegação por seções — só no mobile (no desktop tudo fica visível em 2 colunas) */}
        <div className="lg:hidden sticky top-0 z-20 -mx-1 px-1 py-2 bg-gray-50/95 backdrop-blur-sm">
          <div className="flex gap-2 overflow-x-auto hide-scrollbar">
            {([
              { id: 'dados',   label: 'Dados',   Icon: Info },
              { id: 'precos',  label: 'Preços',  Icon: DollarSign },
              { id: 'estoque', label: 'Estoque', Icon: Package },
            ] as const).map(({ id: sid, label, Icon }) => (
              <button
                key={sid}
                type="button"
                onClick={() => scrollTo(sid)}
                className={`flex items-center gap-1.5 whitespace-nowrap px-3.5 py-1.5 rounded-full text-xs font-bold border transition-all ${
                  activeStep === sid
                    ? 'bg-gray-900 text-white border-gray-900 shadow-sm'
                    : 'bg-white text-gray-500 border-gray-200 hover:border-gray-300 hover:text-gray-700'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Card Principal — duas colunas no desktop: Dados + Estoque | Preços */}
        <div ref={secRefs.dados} className="scroll-mt-16 bg-white rounded-2xl border border-gray-100 shadow-sm p-5 sm:p-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 lg:gap-x-10 gap-y-5">
          <div className="space-y-5">

          {/* ── Cabeçalho da seção Dados ── */}
          <div className="flex items-center gap-2 -mb-1">
            <div className="w-7 h-7 rounded-lg bg-blue-50 flex items-center justify-center shrink-0">
              <Info className="w-4 h-4 text-blue-600" />
            </div>
            <p className="text-sm font-black text-gray-700 uppercase tracking-wider">Dados do Produto</p>
          </div>

          {/* ── Imagem + Nome ── */}
          <div className="flex gap-4 items-start">
            <div className="flex-shrink-0">
              <div
                className="w-16 h-16 rounded-xl bg-gray-50 border-2 border-dashed border-gray-200 flex items-center justify-center overflow-hidden cursor-pointer hover:border-blue-300 transition-colors"
                onClick={() => imageInputRef.current?.click()}
                title="Clique para enviar imagem"
              >
                {imageUrl
                  ? <img src={imageUrl} alt={name} className="w-full h-full object-cover rounded-xl" />
                  : <Upload className="h-5 w-5 text-gray-300" />
                }
              </div>
              <input ref={imageInputRef} type="file" accept="image/*" className="hidden" onChange={handleImageUpload} />
              {isUploadingImage && <p className="text-[10px] text-blue-500 text-center mt-1">Enviando...</p>}
            </div>
            <div className="flex-1">
              <label className="block text-sm font-semibold text-gray-600 mb-1.5">Nome do Produto *</label>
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
                  className="inline-flex items-center gap-1 mt-1.5 px-2 py-0.5 rounded-lg border border-blue-200 bg-blue-50 text-[10px] text-blue-600 hover:bg-blue-100 font-medium transition-colors"
                >
                  Buscar imagem
                </a>
              )}
              <Input
                value={urlInput}
                onChange={e => {
                  const val = e.target.value;
                  setUrlInput(val);
                  if (val.startsWith('http')) setImageUrl(val.trim());
                  else if (!val) setImageUrl('');
                }}
                onPaste={e => {
                  const text = e.clipboardData.getData('text');
                  if (text.startsWith('http')) {
                    e.preventDefault();
                    setUrlInput(text.trim());
                    setImageUrl(text.trim());
                  }
                }}
                placeholder="Cole a URL da imagem..."
                className="mt-1.5 h-8 rounded-lg text-xs border-gray-200 text-gray-500"
              />
            </div>
          </div>

          {/* ── Categoria + Unidade ── */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-semibold text-gray-600 mb-1.5">Categoria</label>
              <select
                value={category}
                onChange={e => setCategory(e.target.value)}
                className="w-full h-11 px-3 rounded-xl border border-gray-200 bg-white text-sm text-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-400"
              >
                <option value="">Selecionar...</option>
                {categories.map(c => <option key={c.id} value={c.name}>{c.name}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-sm font-semibold text-gray-600 mb-1.5">Unidade de Medida</label>
              <div className="flex flex-wrap gap-1.5">
                {(['UN', 'KG', 'G', 'L', 'ML'] as const).map(u => (
                  <button
                    key={u}
                    type="button"
                    onClick={() => handleBaseUnitChange(u)}
                    className={`px-4 py-2 rounded-lg border-2 text-sm font-black transition-all ${
                      baseUnit === u
                        ? 'border-blue-500 bg-blue-600 text-white'
                        : 'border-gray-200 bg-white text-gray-600 hover:border-blue-300 hover:bg-blue-50'
                    }`}
                  >
                    {u}
                  </button>
                ))}
                {!(['UN', 'KG', 'G', 'L', 'ML'] as string[]).includes(baseUnit) && (
                  <button
                    type="button"
                    className="px-4 py-2 rounded-lg border-2 border-blue-500 bg-blue-600 text-white text-sm font-black"
                    title={`Unidade atual: ${baseUnit}`}
                  >
                    {baseUnit}
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* ── Código de Barras + Simulador ── */}
          <div className="flex items-end gap-4 flex-wrap">
            <div>
              <label className="block text-sm font-semibold text-gray-600 mb-1.5">
                Código de Barras <span className="font-normal text-gray-400">(opcional)</span>
              </label>
              <Input
                value={barcode}
                onChange={e => setBarcode(e.target.value)}
                placeholder="7891091001237"
                className="h-11 rounded-xl border-gray-200 font-mono text-sm w-48"
              />
            </div>

            {/* Simulador inline */}
            {(() => {
              const simPrice = parseCurrency(simPriceInput) || 0;
              const simLucro = buyPrice > 0 && simPrice > 0 ? simPrice - buyPrice : null;
              const simMargem = simLucro !== null && simPrice > 0 ? (simLucro / simPrice) * 100 : null;
              return (
                <div className="flex items-center gap-2 flex-1 min-w-0">
                  <div>
                    <label className="block text-sm font-semibold text-gray-600 mb-1.5 flex items-center gap-1.5">
                      <Calculator className="w-3.5 h-3.5 text-gray-400" />
                      Simular Preço de Venda
                    </label>
                    <div className="relative w-40">
                      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-gray-400 font-bold pointer-events-none">R$</span>
                      <input
                        type="text"
                        inputMode="decimal"
                        placeholder="0,00"
                        value={simPriceInput}
                        onChange={e => setSimPriceInput(formatCurrencyInput(e.target.value))}
                        className="w-full h-11 pl-9 pr-3 rounded-xl border border-gray-200 bg-gray-50 text-sm font-bold text-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-300 focus:bg-white transition-all"
                      />
                    </div>
                  </div>
                  {simLucro !== null && simMargem !== null && (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pb-0.5 pt-6 min-w-0">
                      <div className="text-center">
                        <p className="text-[10px] text-gray-400 uppercase font-bold leading-none">Lucro</p>
                        <p className={`text-sm font-black mt-1 ${simLucro >= 0 ? 'text-green-600' : 'text-red-500'}`}>
                          {simLucro >= 0 ? '+' : ''}{formatCurrency(simLucro)}
                        </p>
                      </div>
                      <div className="text-center">
                        <p className="text-[10px] text-gray-400 uppercase font-bold leading-none">Margem</p>
                        <p className={`text-sm font-black mt-1 ${simMargem >= 0 ? 'text-blue-600' : 'text-red-500'}`}>
                          {simMargem.toFixed(1)}%
                        </p>
                      </div>
                      {boxQtyNum > 1 && simPrice > 0 && (
                        <div className="text-center">
                          <p className="text-[10px] text-gray-400 uppercase font-bold leading-none">{boxQtyNum} un</p>
                          <p className="text-sm font-black mt-1 text-blue-600">
                            {formatCurrency(simPrice * boxQtyNum)}
                          </p>
                          {buyPrice > 0 && (() => {
                            const lt = (simPrice - buyPrice) * boxQtyNum;
                            return (
                              <p className={`text-[10px] font-bold ${lt >= 0 ? 'text-emerald-600' : 'text-red-500'}`}>
                                lucro {lt >= 0 ? '+' : ''}{formatCurrency(lt)}
                              </p>
                            );
                          })()}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })()}
          </div>

          {/* ── Estoque (coluna esquerda) ── */}
          <div ref={secRefs.estoque} className="scroll-mt-16 border-t border-gray-100 pt-4">
            <div className="flex items-center gap-2 mb-4">
              <div className="w-7 h-7 rounded-lg bg-amber-50 flex items-center justify-center shrink-0">
                <Package className="w-4 h-4 text-amber-600" />
              </div>
              <p className="text-sm font-black text-gray-700 uppercase tracking-wider">Estoque</p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-semibold text-gray-600 mb-1.5">
                  Estoque Atual <span className="text-gray-400 font-normal">({baseUnit})</span>
                </label>
                <Input
                  value={stockDisplayInput}
                  onFocus={() => setStockDisplayInput(
                    (['KG', 'G', 'L', 'ML'] as string[]).includes(baseUnit)
                      ? String(currentStock).replace('.', ',')
                      : String(currentStock)
                  )}
                  onChange={e => {
                    setStockDisplayInput(e.target.value);
                    const raw = e.target.value.replace(',', '.');
                    const parsed = parseFloat(raw);
                    if (!isNaN(parsed) && parsed >= 0) {
                      setCurrentStock((['KG', 'G', 'L', 'ML'] as string[]).includes(baseUnit)
                        ? Math.round(parsed * 1000) / 1000
                        : Math.round(parsed));
                    } else if (e.target.value === '') {
                      setCurrentStock(0);
                    }
                  }}
                  onBlur={() => setStockDisplayInput(
                    (['KG', 'G', 'L', 'ML'] as string[]).includes(baseUnit)
                      ? currentStock.toLocaleString('pt-BR', { maximumFractionDigits: 3 })
                      : String(currentStock)
                  )}
                  placeholder={(['KG', 'G', 'L', 'ML'] as string[]).includes(baseUnit) ? 'Ex: 37,500' : 'Ex: 480'}
                  className="h-11 rounded-xl font-mono text-base border-gray-200"
                />
                {(['KG', 'G', 'L', 'ML'] as string[]).includes(baseUnit) && (
                  <p className="text-xs text-gray-400 mt-1">Use vírgula para decimais. Ex: 37,500 = 37.5 {baseUnit}</p>
                )}
              </div>
              <div>
                <label className="block text-sm font-semibold text-gray-600 mb-1.5">
                  Estoque Mínimo <span className="text-gray-400 font-normal">({baseUnit})</span>
                </label>
                <Input
                  value={minStockInput}
                  onChange={e => setMinStockInput(e.target.value.replace(/[^0-9,\.]/g, ''))}
                  placeholder="0"
                  className="h-11 rounded-xl font-mono text-base border-gray-200"
                />
                <p className="text-xs text-gray-400 mt-1">Alerta quando estoque ficar abaixo deste valor</p>
              </div>
            </div>
          </div>
          </div>

          {/* ── Coluna direita: Preços ── */}
          <div className="lg:border-l lg:border-gray-100 lg:pl-10">
          <div ref={secRefs.precos} className="scroll-mt-16 border-t lg:border-t-0 border-gray-100 pt-4 lg:pt-0">
            <div className="flex items-center gap-2 mb-4">
              <div className="w-7 h-7 rounded-lg bg-emerald-50 flex items-center justify-center shrink-0">
                <DollarSign className="w-4 h-4 text-emerald-600" />
              </div>
              <p className="text-sm font-black text-gray-700 uppercase tracking-wider">Preços</p>
            </div>

            {/* ── Custo + Venda ── */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-3">
              <div>
                <label className="block text-sm font-semibold text-gray-600 mb-1.5">Preço de Custo *</label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-gray-400 font-bold pointer-events-none">R$</span>
                  <Input
                    ref={buyPriceRef}
                    value={buyPriceInput}
                    onChange={e => setBuyPriceInput(formatCurrencyInput(e.target.value))}
                    placeholder="0,00"
                    className={`h-11 pl-9 rounded-xl font-mono text-base ${errorField === 'buyPrice' ? 'border-red-400 ring-2 ring-red-200' : 'border-gray-200'}`}
                  />
                </div>
              </div>
              <div>
                <label className="block text-sm font-semibold text-gray-600 mb-1.5">
                  Preço de Venda
                  <span className="ml-1.5 px-1.5 py-0.5 text-[9px] font-bold rounded-md bg-green-100 text-green-700 align-middle">por UN</span>
                </label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-gray-400 font-bold pointer-events-none">R$</span>
                  <Input
                    ref={sellPriceRef}
                    value={sellPriceInput}
                    onChange={e => { setSellPriceInput(formatCurrencyInput(e.target.value)); if (errorField === 'sellPrice') setErrorField(null); }}
                    placeholder="0,00"
                    className={`h-11 pl-9 rounded-xl font-mono text-base ${errorField === 'sellPrice' ? 'border-red-400 ring-2 ring-red-200' : 'border-gray-200'}`}
                  />
                </div>
                {buyPrice > 0 && sellPrice > 0 && (() => { const l = sellPrice - buyPrice; const m = (l / sellPrice) * 100; const p = l >= 0; return <p className={`text-xs mt-1 font-semibold ${p ? 'text-emerald-600' : 'text-red-500'}`}>{p?'+':''}{formatCurrency(l)} · {p?'+':''}{m.toFixed(1)}%</p>; })()}
                {boxTotalHint(sellPrice)}
              </div>
            </div>

            {/* ── Atacado ── */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-3">
              <div>
                <label className="block text-sm font-semibold text-gray-600 mb-1.5">
                  <span className="inline-block w-2 h-2 rounded-full bg-amber-400 mr-1.5 align-middle" />
                  Preço Atacado
                  <span className="ml-1.5 px-1.5 py-0.5 text-[9px] font-bold rounded-md bg-green-100 text-green-700 align-middle">por UN</span>
                </label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-gray-400 font-bold pointer-events-none">R$</span>
                  <Input value={wholesalePriceInput} onChange={e => setWholesalePriceInput(formatCurrencyInput(e.target.value))} placeholder="0,00" className="h-11 pl-9 rounded-xl font-mono text-base border-gray-200" />
                </div>
                {buyPrice > 0 && parseCurrency(wholesalePriceInput) > 0 && (() => { const wp = parseCurrency(wholesalePriceInput); const l = wp - buyPrice; const m = (l / wp) * 100; const p = l >= 0; return <p className={`text-xs mt-1 font-semibold ${p ? 'text-amber-600' : 'text-red-500'}`}>{p?'+':''}{formatCurrency(l)} · {p?'+':''}{m.toFixed(1)}%</p>; })()}
                {boxTotalHint(parseCurrency(wholesalePriceInput))}
              </div>
              <div>
                <label className="block text-sm font-semibold text-gray-600 mb-1.5">Qtd Mínima Atacado</label>
                <Input value={wholesaleMinQtyInput} onChange={e => setWholesaleMinQtyInput(e.target.value)} type="number" placeholder="0" className="h-11 rounded-xl font-mono text-base border-gray-200" />
              </div>
            </div>

            {/* ── Atacarejo ── */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-3">
              <div>
                <label className="block text-sm font-semibold text-gray-600 mb-1.5">
                  <span className="inline-block w-2 h-2 rounded-full bg-orange-400 mr-1.5 align-middle" />
                  Preço Atacarejo
                  <span className="ml-1.5 px-1.5 py-0.5 text-[9px] font-bold rounded-md bg-green-100 text-green-700 align-middle">por UN</span>
                </label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-gray-400 font-bold pointer-events-none">R$</span>
                  <Input value={atacarejoPriceInput} onChange={e => setAtacarejoPriceInput(formatCurrencyInput(e.target.value))} placeholder="0,00" className="h-11 pl-9 rounded-xl font-mono text-base border-gray-200" />
                </div>
                {buyPrice > 0 && parseCurrency(atacarejoPriceInput) > 0 && (() => { const ap = parseCurrency(atacarejoPriceInput); const l = ap - buyPrice; const m = (l / ap) * 100; const p = l >= 0; return <p className={`text-xs mt-1 font-semibold ${p ? 'text-orange-600' : 'text-red-500'}`}>{p?'+':''}{formatCurrency(l)} · {p?'+':''}{m.toFixed(1)}%</p>; })()}
                {boxTotalHint(parseCurrency(atacarejoPriceInput))}
              </div>
              <div>
                <label className="block text-sm font-semibold text-gray-600 mb-1.5">Qtd Mínima Atacarejo</label>
                <Input value={atacarejoMinQtyInput} onChange={e => setAtacarejoMinQtyInput(e.target.value)} type="number" placeholder="0" className="h-11 rounded-xl font-mono text-base border-gray-200" />
              </div>
            </div>

            {/* ── Qtd por Caixa/Fardo ── */}
            <div className="mb-4">
              <label className="block text-sm font-semibold text-gray-600 mb-1.5">
                <span className="inline-block w-2 h-2 rounded-full bg-blue-400 mr-1.5 align-middle" />
                Qtd por Caixa / Fardo <span className="font-normal text-gray-400">(unidades por embalagem)</span>
              </label>
              <Input
                value={boxQuantityInput}
                onChange={e => setBoxQuantityInput(e.target.value.replace(/\D/g, ''))}
                placeholder="Ex: 12, 24, 6..."
                type="number"
                min="1"
                className="h-11 rounded-xl font-mono text-base border-gray-200 max-w-xs"
              />
              {parseInt(boxQuantityInput) > 1 && buyPrice > 0 && (
                <p className="text-xs text-blue-500 mt-1">
                  Custo da caixa: {formatCurrency(buyPrice * (parseInt(boxQuantityInput) || 1))}
                </p>
              )}
            </div>

            {/* ── Caixa/Fardo + Atacado Caixa ── */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-3">
              <div>
                <label className="block text-sm font-semibold text-gray-600 mb-1.5">
                  <span className="inline-block w-2 h-2 rounded-full bg-blue-400 mr-1.5 align-middle" />
                  Preço Caixa / Fardo
                  <span className="ml-1.5 px-1.5 py-0.5 text-[9px] font-bold rounded-md bg-blue-100 text-blue-700 align-middle whitespace-nowrap">total</span>
                </label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-gray-400 font-bold pointer-events-none">R$</span>
                  <Input value={boxPriceInput} onChange={e => setBoxPriceInput(formatCurrencyInput(e.target.value))} placeholder="0,00" className="h-11 pl-9 rounded-xl font-mono text-base border-gray-200" />
                </div>
                {(() => {
                  const bp = parseCurrency(boxPriceInput);
                  const bqty = parseInt(boxQuantityInput) || 1;
                  if (bp > 0 && buyPrice > 0 && bqty > 0) {
                    const custo = buyPrice * bqty;
                    const lucro = bp - custo;
                    const margem = (lucro / bp) * 100;
                    const pos = lucro >= 0;
                    return <p className={`text-xs mt-1 font-semibold ${pos ? 'text-blue-600' : 'text-red-500'}`}>{pos ? '+' : ''}{formatCurrency(lucro)} · {pos ? '+' : ''}{margem.toFixed(1)}%</p>;
                  }
                  return null;
                })()}
              </div>
              <div>
                <label className="block text-sm font-semibold text-gray-600 mb-1.5">
                  <span className="inline-block w-2 h-2 rounded-full bg-blue-400 mr-1.5 align-middle" />
                  Atacado Caixa
                  <span className="ml-1.5 px-1.5 py-0.5 text-[9px] font-bold rounded-md bg-blue-100 text-blue-700 align-middle whitespace-nowrap">total</span>
                </label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-gray-400 font-bold pointer-events-none">R$</span>
                  <Input value={wholesaleBoxPriceInput} onChange={e => setWholesaleBoxPriceInput(formatCurrencyInput(e.target.value))} placeholder="0,00" className="h-11 pl-9 rounded-xl font-mono text-base border-gray-200" />
                </div>
                {(() => {
                  const wp = parseCurrency(wholesaleBoxPriceInput);
                  const bqty = parseInt(boxQuantityInput) || 1;
                  if (wp > 0 && buyPrice > 0 && bqty > 0) {
                    const custo = buyPrice * bqty;
                    const lucro = wp - custo;
                    const margem = (lucro / wp) * 100;
                    const pos = lucro >= 0;
                    return <p className={`text-xs mt-1 font-semibold ${pos ? 'text-blue-600' : 'text-red-500'}`}>{pos ? '+' : ''}{formatCurrency(lucro)} · {pos ? '+' : ''}{margem.toFixed(1)}%</p>;
                  }
                  return null;
                })()}
              </div>
            </div>

            {/* ── Repreço + Promoção ── */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-semibold text-gray-600 mb-1.5">
                  <span className="inline-block w-2 h-2 rounded-full bg-gray-400 mr-1.5 align-middle" />
                  Repreço
                  <span className="ml-1.5 px-1.5 py-0.5 text-[9px] font-bold rounded-md bg-green-100 text-green-700 align-middle">por UN</span>
                </label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-gray-400 font-bold pointer-events-none">R$</span>
                  <Input value={repricePriceInput} onChange={e => setRepricePriceInput(formatCurrencyInput(e.target.value))} placeholder="0,00" className="h-11 pl-9 rounded-xl font-mono text-base border-gray-200" />
                </div>
                {(() => {
                  const rp = parseCurrency(repricePriceInput);
                  if (rp > 0 && buyPrice > 0) {
                    const lucro = rp - buyPrice;
                    const margem = (lucro / rp) * 100;
                    const pos = lucro >= 0;
                    return <p className={`text-xs mt-1 font-semibold ${pos ? 'text-gray-600' : 'text-red-500'}`}>{pos ? '+' : ''}{formatCurrency(lucro)} · {pos ? '+' : ''}{margem.toFixed(1)}%</p>;
                  }
                  return null;
                })()}
                {boxTotalHint(parseCurrency(repricePriceInput))}
              </div>
              <div>
                <label className="block text-sm font-semibold text-gray-600 mb-1.5">
                  <span className="inline-block w-2 h-2 rounded-full bg-emerald-400 mr-1.5 align-middle" />
                  Promoção
                  <span className="ml-1.5 px-1.5 py-0.5 text-[9px] font-bold rounded-md bg-green-100 text-green-700 align-middle">por UN</span>
                </label>
                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-gray-400 font-bold pointer-events-none">R$</span>
                    <Input value={promoPriceInput} onChange={e => setPromoPriceInput(formatCurrencyInput(e.target.value))} placeholder="0,00" className="h-11 pl-9 rounded-xl font-mono text-base border-gray-200" />
                  </div>
                  <button
                    type="button"
                    onClick={() => setPromoActive(v => !v)}
                    className={`h-11 px-3 rounded-xl text-xs font-black border-2 transition-all whitespace-nowrap ${
                      promoActive
                        ? 'bg-emerald-500 text-white border-emerald-500'
                        : 'bg-white text-gray-400 border-gray-200 hover:border-emerald-300 hover:text-emerald-600'
                    }`}
                  >
                    {promoActive ? 'ATIVA' : 'ATIVAR'}
                  </button>
                </div>
                {(() => {
                  const pp = parseCurrency(promoPriceInput);
                  if (pp > 0 && buyPrice > 0) {
                    const lucro = pp - buyPrice;
                    const margem = (lucro / pp) * 100;
                    const pos = lucro >= 0;
                    return <p className={`text-xs mt-1 font-semibold ${pos ? 'text-emerald-600' : 'text-red-500'}`}>{pos ? '+' : ''}{formatCurrency(lucro)} · {pos ? '+' : ''}{margem.toFixed(1)}%</p>;
                  }
                  return null;
                })()}
                {boxTotalHint(parseCurrency(promoPriceInput))}
                {promoActive && (
                  <button
                    type="button"
                    onClick={() => setSuperPromo(v => !v)}
                    className={`mt-2 flex items-center gap-2 h-8 px-3 rounded-xl text-xs font-black border-2 transition-all ${
                      superPromo
                        ? 'bg-orange-500 text-white border-orange-500'
                        : 'bg-white text-gray-400 border-gray-200 hover:border-orange-300 hover:text-orange-500'
                    }`}
                  >
                    ⚡ {superPromo ? 'OFERTA ATIVA' : 'Marcar como Oferta'}
                  </button>
                )}
              </div>
            </div>

            {/* ── iFood ── */}
            <div className="mt-4 rounded-xl border border-red-100 bg-red-50/40 p-4">
              <div className="flex items-center justify-between gap-3 mb-3 flex-wrap">
                <label className="text-sm font-semibold text-gray-700 flex items-center">
                  <span className="w-5 h-5 rounded-md bg-red-600 text-white text-[8px] font-black flex items-center justify-center mr-2">iF</span>
                  Preço iFood
                  <span className="ml-1.5 px-1.5 py-0.5 text-[9px] font-bold rounded-md bg-green-100 text-green-700 align-middle">por UN</span>
                </label>
                <div className="flex rounded-lg border border-red-200 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setIfoodUseDelivery(false)}
                    className={`px-2.5 py-1.5 text-[10px] font-black transition-all ${!ifoodUseDelivery ? 'bg-red-600 text-white' : 'bg-white text-gray-500 hover:bg-red-50'}`}
                  >
                    ENTREGA PRÓPRIA · {ifoodBasicPct.toFixed(1).replace('.', ',')}%
                  </button>
                  <button
                    type="button"
                    onClick={() => setIfoodUseDelivery(true)}
                    className={`px-2.5 py-1.5 text-[10px] font-black transition-all ${ifoodUseDelivery ? 'bg-red-600 text-white' : 'bg-white text-gray-500 hover:bg-red-50'}`}
                  >
                    ENTREGADOR IFOOD · {ifoodDeliveryPct.toFixed(1).replace('.', ',')}%
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <div className="relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-gray-400 font-bold pointer-events-none">R$</span>
                    <Input value={ifoodPriceInput} onChange={e => setIfoodPriceInput(formatCurrencyInput(e.target.value))} placeholder="0,00" className="h-11 pl-9 rounded-xl font-mono text-base border-red-200 bg-white" />
                  </div>
                  {sellPrice > 0 && (() => {
                    // Sugestão: preço no iFood que devolve líquido igual ao preço de varejo
                    const sugerido = Math.ceil((sellPrice / (1 - ifoodActivePct / 100)) * 100) / 100;
                    if (!(sugerido > 0) || !Number.isFinite(sugerido)) return null;
                    return (
                      <button
                        type="button"
                        onClick={() => setIfoodPriceInput(sugerido.toFixed(2).replace('.', ','))}
                        className="mt-2 text-xs font-bold text-red-600 hover:text-red-800 text-left"
                      >
                        Sugerir {formatCurrency(sugerido)} → recebe o valor do varejo ({formatCurrency(sellPrice)})
                      </button>
                    );
                  })()}
                </div>
                {ifoodPrice > 0 && (() => {
                  const atual = ifoodCalc(ifoodPrice, ifoodActivePct);
                  const outro = ifoodCalc(ifoodPrice, ifoodUseDelivery ? ifoodBasicPct : ifoodDeliveryPct);
                  const margem = atual.lucro !== 0 && ifoodPrice > 0 ? (atual.lucro / ifoodPrice) * 100 : 0;
                  const pos = atual.lucro >= 0;
                  return (
                    <div className="text-xs space-y-1">
                      <p className="text-gray-500 font-semibold">
                        Taxas iFood ({ifoodActivePct.toFixed(1).replace('.', ',')}%): <span className="text-red-500 font-bold">−{formatCurrency(atual.taxas)}</span>
                      </p>
                      <p className="text-gray-600 font-semibold">
                        Você recebe: <span className="font-black text-gray-800">{formatCurrency(atual.liquido)}</span>
                      </p>
                      {buyPrice > 0 && (
                        <p className={`font-bold ${pos ? 'text-emerald-600' : 'text-red-500'}`}>
                          Lucro: {pos ? '+' : ''}{formatCurrency(atual.lucro)} · {pos ? '+' : ''}{margem.toFixed(1)}%
                        </p>
                      )}
                      <p className="text-[11px] text-gray-400">
                        {ifoodUseDelivery ? 'Com entrega própria' : 'Com entregador iFood'}: recebe {formatCurrency(outro.liquido)}
                        {buyPrice > 0 && <> · lucro {outro.lucro >= 0 ? '+' : ''}{formatCurrency(outro.lucro)}</>}
                      </p>
                    </div>
                  );
                })()}
              </div>
            </div>
          </div>

          </div>
          </div>

          {/* ── Painel de Lucro por Canal ── */}
          {buyPrice > 0 && (sellPrice > 0 || parseCurrency(wholesalePriceInput) > 0 || parseCurrency(atacarejoPriceInput) > 0) && (() => {
            const mkCell = (label: string, price: number, custo: number, cor: string) => {
              if (price <= 0) return null;
              const l = price - custo;
              const m = (l / price) * 100;
              const pos = l >= 0;
              return (
                <div className="flex flex-col gap-0.5 min-w-[100px]">
                  <p className={`text-[10px] font-black uppercase tracking-wider ${cor}`}>{label}</p>
                  <p className={`text-base font-black font-mono ${pos ? 'text-gray-800' : 'text-red-600'}`}>
                    {pos ? '+' : ''}{formatCurrency(l)}
                  </p>
                  <p className={`text-xs font-bold ${pos ? 'text-gray-500' : 'text-red-500'}`}>
                    Margem {pos ? '+' : ''}{m.toFixed(1)}%
                  </p>
                </div>
              );
            };
            const hasAny = sellPrice > 0 || parseCurrency(wholesalePriceInput) > 0 || parseCurrency(atacarejoPriceInput) > 0;
            if (!hasAny) return null;
            return (
              <div className="mt-5 rounded-xl bg-gray-50 border border-gray-200 px-4 py-3 flex flex-wrap gap-x-6 gap-y-3">
                {mkCell('Varejo', sellPrice, buyPrice, 'text-emerald-600')}
                {mkCell('Atacado', parseCurrency(wholesalePriceInput), buyPrice, 'text-amber-600')}
                {mkCell('Atacarejo', parseCurrency(atacarejoPriceInput), buyPrice, 'text-orange-600')}
                {parseCurrency(boxPriceInput) > 0 && mkCell(`Caixa (${parseInt(boxQuantityInput)||1}un)`, parseCurrency(boxPriceInput), buyPrice * (parseInt(boxQuantityInput)||1), 'text-blue-600')}
                {parseCurrency(wholesaleBoxPriceInput) > 0 && mkCell(`Atac. Caixa`, parseCurrency(wholesaleBoxPriceInput), buyPrice * (parseInt(boxQuantityInput)||1), 'text-blue-600')}
                {parseCurrency(repricePriceInput) > 0 && mkCell('Repreço', parseCurrency(repricePriceInput), buyPrice, 'text-gray-500')}
                {ifoodPrice > 0 && mkCell(
                  `iFood (${ifoodUseDelivery ? 'entregador' : 'própria'})`,
                  ifoodPrice,
                  buyPrice + ifoodCalc(ifoodPrice, ifoodActivePct).taxas,
                  'text-red-500'
                )}
              </div>
            );
          })()}

        </div>
      </div>

      {/* Barra de ações fixa */}
      <div className="fixed bottom-0 left-0 right-0 z-20 bg-white border-t border-gray-100 px-4 py-3 flex items-center justify-end gap-3 shadow-[0_-2px_8px_rgba(0,0,0,0.06)]">
        <Button
          type="button"
          variant="outline"
          onClick={() => closeOrNavigate()}
          className="h-10 px-5 rounded-xl border-gray-200 text-gray-600 text-sm font-medium"
        >
          Cancelar
        </Button>
        <Button
          type="button"
          onClick={handleSave}
          disabled={isSaving || (isEdit && !formReady)}
          className="h-10 px-6 bg-gray-900 hover:bg-gray-800 text-white rounded-xl font-bold text-sm"
        >
          {isSaving ? 'Salvando...' : (isEdit && !formReady) ? 'Carregando...' : 'Salvar Produto'}
        </Button>
      </div>
    </div>
  );
}
