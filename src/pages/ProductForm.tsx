import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
  getProducts, saveProductFast, uploadProductImage, adjustProductStock, Product, getCategories, getCompanySettings, apiFetch, Category
} from '@/store/data';
import { useDataSync } from '@/hooks/useDataSync';
import { formatCurrency, parseCurrency, formatCurrencyInput, localToday, formatShortDate, formatTitleCase, matchesSearch } from '@/lib/utils';
import { calcWeightedAvgCost, calcSimulatorPrice } from '@/lib/pricing';
import { isBeerProduct, detectBeerType, getBeerTypeBadge } from '@/lib/beer';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Tag } from '@/components/ui/tag';
import { toast } from 'sonner';
import {
  ChevronLeft, ChevronDown, ChevronRight, Package, Layers, DollarSign, Info, Upload, Plus, Edit2, Trash2, X, Calculator, Gift, Sparkles, Search, Check, AlertCircle, RefreshCw
} from 'lucide-react';
import { QuickPriceModal } from '@/components/QuickPriceModal';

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
      navigate('/painel/produtos');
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
  const [repricePriceInput, setRepricePriceInput] = useState('');
  const [pricePerKgInput, setPricePerKgInput] = useState('');
  const [packageWeightGramsInput, setPackageWeightGramsInput] = useState('');
  const [ifoodPriceInput, setIfoodPriceInput] = useState('');
  const [ifoodUseDelivery, setIfoodUseDelivery] = useState(false); // true = entregador do iFood (plano entrega)
  const [promoPriceInput, setPromoPriceInput] = useState('');
  const [promoActive, setPromoActive] = useState(false);
  const [promoStart, setPromoStart] = useState(''); // "AAAA-MM-DD"
  const [promoEnd, setPromoEnd] = useState('');
  const [superPromo, setSuperPromo] = useState(false);
  const [isActive,    setIsActive]    = useState(true);
  const [hideFromCatalog, setHideFromCatalog] = useState(false);
  const [beerType, setBeerType] = useState<string>('');
  const [minStockInput, setMinStockInput] = useState('0');
  const [boxQuantityInput, setBoxQuantityInput] = useState('1');
  const [boxTypeInput, setBoxTypeInput] = useState<'fardo' | 'caixa' | 'maço'>('fardo');

  // ── Kit / Combo State ──
  const [isKit, setIsKit] = useState<boolean>(() => id ? !!getProducts().find(p => p.id === id)?.isKit : false);
  const [kitItems, setKitItems] = useState<{ productId: string; quantity: number }[]>([]);
  const [kitSearch, setKitSearch] = useState('');
  const [autoSyncCost, setAutoSyncCost] = useState(true);

  const [isSaving, setIsSaving] = useState(false);
  const [showQuickPriceModal, setShowQuickPriceModal] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [activeStep, setActiveStep] = useState('dados');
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
    setBeerType('');
    setDescription('');
    setImageUrl('');
    setUrlInput('');
    setIsUploadingImage(false);
    setErrorField(null);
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
    setBoxTypeInput('fardo');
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
    setIsKit(false);
    setKitItems([]);
    setKitSearch('');
    setAutoSyncCost(true);

    setIsSaving(false);
    setActiveStep('dados');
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
    const consolidatedBoxPrice = (p.boxPrice && p.boxPrice > 0) ? p.boxPrice : (p.wholesaleBoxPrice || 0);
    setBoxPriceInput(consolidatedBoxPrice > 0 ? consolidatedBoxPrice.toFixed(2).replace('.', ',') : '');
    setBoxTypeInput(p.boxType === 'caixa' || p.boxType === 'maço' ? p.boxType : 'fardo');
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
    // Agendada (desligada no cadastro, início no futuro) aparece como ligada
    setPromoActive(!!p.promoActive || (!!p.promoStart && p.promoStart > localToday()));
    setPromoStart(p.promoStart || '');
    setPromoEnd(p.promoEnd || '');
    setSuperPromo(!!p.superPromo);
    setIsActive(p.isActive !== false); // default true
    setHideFromCatalog(!!p.hideFromCatalog);
    setBeerType(p.beerType || '');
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
    // Abre a seção de Preços Avançados sozinha se o produto já usa algum desses preços
    setAdvancedOpen(!!(
      (p.wholesalePrice && p.wholesalePrice > 0) ||
      (getCompanySettings().atacarejoEnabled !== false && p.atacarejoPrice && p.atacarejoPrice > 0) ||
      (p.boxPrice && p.boxPrice > 0) ||
      (p.wholesaleBoxPrice && p.wholesaleBoxPrice > 0) ||
      (p.repricePrice && p.repricePrice > 0) ||
      (p.ifoodPrice && p.ifoodPrice > 0) ||
      (p.promoPrice && p.promoPrice > 0) ||
      (p.boxQuantity && p.boxQuantity > 1)
    ));
    setIsKit(!!p.isKit);
    if (p.isKit && Array.isArray(p.kitItems) && p.kitItems.length > 0) {
      setKitItems(p.kitItems);
    } else {
      setKitItems([]);
    }
    setLoadError(null);
    setFormReady(true);
  }, [existingProduct]);

  // Se o kit vier sem kitItems na lista rápida, busca os itens no endpoint individual
  useEffect(() => {
    if (existingProduct?.isKit && (!existingProduct.kitItems || existingProduct.kitItems.length === 0)) {
      apiFetch(`/api/products/${existingProduct.id}`)
        .then(r => r.ok ? r.json() : null)
        .then(data => {
          if (data?.kitItems && Array.isArray(data.kitItems) && data.kitItems.length > 0) {
            setKitItems(data.kitItems);
          }
        })
        .catch(() => {});
    }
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

  // �"��"� Derived values �"��"�
  const buyPrice = parseCurrency(buyPriceInput) || 0;
  const sellPrice = parseCurrency(sellPriceInput) || 0;
  const boxPrice = parseCurrency(boxPriceInput) || 0;
  const atacarejoPrice = parseCurrency(atacarejoPriceInput) || 0;
  const ifoodPrice = parseCurrency(ifoodPriceInput) || 0;
  const promoPrice = parseCurrency(promoPriceInput) || 0;

  // ── Cálculos e Helpers do Kit ──
  const totalKitCost = useMemo(() => {
    if (!isKit || kitItems.length === 0) return 0;
    return kitItems.reduce((acc, item) => {
      const comp = products.find(p => p.id === item.productId);
      const unitCost = Number(comp?.buyPrice) || 0;
      return acc + unitCost * item.quantity;
    }, 0);
  }, [isKit, kitItems, products]);

  const kitVirtualStock = useMemo(() => {
    if (!isKit || kitItems.length === 0) return 0;
    const batches = kitItems.map(item => {
      const comp = products.find(p => p.id === item.productId);
      if (!comp) return 0;
      const stock = Number(comp.stock) || 0;
      if (item.quantity <= 0) return 0;
      return Math.floor(stock / item.quantity);
    });
    if (batches.length === 0) return 0;
    return Math.max(0, Math.min(...batches));
  }, [isKit, kitItems, products]);

  const kitLimitingComponent = useMemo(() => {
    if (!isKit || kitItems.length === 0) return null;
    let minBatch = Infinity;
    let limiting: { product: Product; maxKits: number; neededPerKit: number } | null = null;
    for (const item of kitItems) {
      const comp = products.find(p => p.id === item.productId);
      if (!comp) continue;
      const stock = Number(comp.stock) || 0;
      const maxKits = item.quantity > 0 ? Math.floor(stock / item.quantity) : 0;
      if (maxKits < minBatch) {
        minBatch = maxKits;
        limiting = { product: comp, maxKits, neededPerKit: item.quantity };
      }
    }
    return limiting;
  }, [isKit, kitItems, products]);

  // Sincroniza o custo do kit no campo buyPriceInput quando autoSyncCost estiver ativo
  useEffect(() => {
    if (isKit && autoSyncCost && totalKitCost > 0) {
      setBuyPriceInput(totalKitCost.toFixed(2).replace('.', ','));
    }
  }, [isKit, autoSyncCost, totalKitCost]);

  // Lista de produtos elegíveis para adicionar ao kit (não-kits e diferentes do produto atual)
  const filteredKitComponents = useMemo(() => {
    const raw = kitSearch.trim();
    if (!raw) return [];
    return products.filter(p => {
      if (p.isKit) return false;
      if (existingProduct && p.id === existingProduct.id) return false;
      return (
        matchesSearch([p.name, p.category], raw) ||
        (p.barcode || '').includes(raw) ||
        (p.code != null && String(p.code).includes(raw))
      );
    }).slice(0, 10);
  }, [products, kitSearch, existingProduct]);

  const handleAddKitItem = (comp: Product) => {
    setKitItems(prev => {
      const idx = prev.findIndex(item => item.productId === comp.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], quantity: next[idx].quantity + 1 };
        return next;
      }
      return [...prev, { productId: comp.id, quantity: 1 }];
    });
    setKitSearch('');
    toast.success(`${comp.name} adicionado ao kit!`);
  };

  const handleUpdateKitItemQty = (productId: string, val: number, isAbsolute = false) => {
    setKitItems(prev => {
      return prev.map(item => {
        if (item.productId !== productId) return item;
        const newQty = isAbsolute ? val : item.quantity + val;
        return { ...item, quantity: Math.max(0.1, Number(newQty.toFixed(2))) };
      });
    });
  };

  const handleRemoveKitItem = (productId: string) => {
    setKitItems(prev => prev.filter(item => item.productId !== productId));
  };

  const handleToggleKit = (enabled: boolean) => {
    setIsKit(enabled);
    if (enabled) {
      setBaseUnit('UN');
      if (!category) {
        const existingKitCat = categories.find(c => /kit|combo/i.test(c.name));
        if (existingKitCat) setCategory(existingKitCat.name);
        else setCategory('Kits e Combos');
      }
    }
  };

  const handleSuggestKitName = () => {
    if (!isKit || kitItems.length === 0) {
      toast.warning('Adicione produtos na composição do kit primeiro.');
      return;
    }
    // Ordena do item de maior valor para o menor (Bebida principal -> Acompanhamento/Mixer -> Gelo)
    const sorted = [...kitItems].sort((a, b) => {
      const compA = products.find(p => p.id === a.productId);
      const compB = products.find(p => p.id === b.productId);
      const priceA = Number(compA?.sellPrice || compA?.buyPrice || 0);
      const priceB = Number(compB?.sellPrice || compB?.buyPrice || 0);
      return priceB - priceA;
    });

    const parts = sorted
      .map(item => {
        const comp = products.find(p => p.id === item.productId);
        if (!comp?.name) return '';
        const qtyPrefix = item.quantity > 1 ? `${item.quantity}X ` : '';
        return `${qtyPrefix}${comp.name.trim()}`;
      })
      .filter(Boolean);

    if (parts.length === 0) return;

    const suggested = formatTitleCase(`Combo ${parts.join(' + ')}`);
    setName(suggested);
    if (errorField === 'name') setErrorField(null);
    toast.success('Nome do combo sugerido aplicado!');
  };

  // ── Taxas iFood (globais em Configurações → Integrações) ──
  const ifoodCfg = getCompanySettings();
  const atacarejoEnabled = getCompanySettings().atacarejoEnabled !== false;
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
      repricePrice:     setRepricePriceInput,
    };
    Object.entries(entrySellPrices).forEach(([key, val]) => {
      if (val && priceSetterMap[key]) priceSetterMap[key](val as string);
    });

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

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || isUploadingImage) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) { toast.error('Escolha uma foto JPG, PNG ou WebP.'); return; }
    if (file.size > 10 * 1024 * 1024) { toast.error('A foto deve ter no máximo 10 MB.'); return; }
    setIsUploadingImage(true);
    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error('Não foi possível abrir essa imagem. Escolha outra foto.'));
        image.src = objectUrl;
      });
      const scale = Math.min(1, 800 / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Não foi possível preparar a foto.');
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(img, 0, 0, canvas.width, canvas.height);
      const url = await uploadProductImage(canvas.toDataURL('image/jpeg', 0.85));
      setImageUrl(url);
      setUrlInput('');
      toast.success('Foto enviada! Clique em Salvar Produto para concluir.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Não foi possível enviar a foto.');
    } finally {
      URL.revokeObjectURL(objectUrl);
      setIsUploadingImage(false);
    }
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
    if (isUploadingImage) { toast.error('Aguarde o envio da foto antes de salvar.'); return; }
    if (isSaving) return;
    if (!name.trim()) { toast.warning('Informe o nome do produto.'); focusField(nameRef, 'name'); return; }
    if (isKit && kitItems.length === 0) {
      toast.error('Adicione pelo menos um produto na composição do kit!');
      setErrorField('kitItems');
      return;
    }
    if (!buyPriceInput) { toast.warning('Informe o preço de custo.'); focusField(buyPriceRef, 'buyPrice'); return; }
    if (!sellPriceInput || sellPriceInput === '0' || sellPriceInput === '0,00') {
      toast.warning('Informe o campo obrigatório: Preço Varejo');
      setErrorField('sellPrice');
      sellPriceRef.current?.focus();
      return;
    }
    // Estoque: se estiver editando, aplica a DIFERENÇA (delta) atomicamente no
    // servidor antes de salvar o resto do produto — nunca grava currentStock
    // como valor absoluto. `existingProduct.stock` é o estoque mais recente
    // conhecido pelo cliente (state sincronizado por socket/polling); mesmo
    // não sendo garantidamente fresco no segundo exato do clique, isso reduz
    // muito a janela de corrida em relação a formulários abertos por minutos.
    const prevStock = existingProduct?.stock ?? 0;
    let finalStock = currentStock;
    if (existingProduct && currentStock !== prevStock && !isKit) {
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
      name: formatTitleCase(name),
      description: description.trim() || undefined,
      category: category || (isKit ? 'Kits e Combos' : ''),
      unit: isKit ? 'UN' : baseUnit,
      buyPrice: parseCurrency(buyPriceInput),
      sellPrice: parseCurrency(sellPriceInput),
      isWeighted: !isKit && (['KG','G','L','ML'] as string[]).includes(baseUnit),
      pricePerKg: !isKit && (['KG','G','L','ML'] as string[]).includes(baseUnit) ? (parseCurrency(pricePerKgInput) || 0) : 0,
      packageWeightGrams: parseFloat(packageWeightGramsInput) || 0,
      wholesalePrice: parseCurrency(wholesalePriceInput),
      wholesaleMinQty: parseInt(wholesaleMinQtyInput) || 0,
      atacarejoPrice: parseCurrency(atacarejoPriceInput),
      atacarejoMinQty: parseInt(atacarejoMinQtyInput) || 0,
      boxPrice: parseCurrency(boxPriceInput) || 0,
      wholesaleBoxPrice: 0,
      repricePrice: parseCurrency(repricePriceInput) || 0,
      boxType: boxTypeInput,
      boxQuantity: parseInt(boxQuantityInput) || primaryPkg?.qty || 1,
      packagesConfig: JSON.stringify(packages),
      ifoodPrice: parseCurrency(ifoodPriceInput),
      ifoodCommission: Math.round(ifoodActivePct * 100) / 100,
      promoPrice: parseCurrency(promoPriceInput) || 0,
      promoActive,
      // Promoção desligada não guarda datas (o servidor religaria pelas datas)
      promoStart: promoActive && promoStart ? promoStart : null,
      promoEnd: promoActive && promoEnd ? promoEnd : null,
      superPromo,
      isActive,
      hideFromCatalog,
      beerType: (beerType as any) || undefined,
      stock: isKit ? kitVirtualStock : finalStock,
      minStock: parseFloat(minStockInput.replace(',', '.')) || 0,
      barcode: barcode || undefined,
      imageUrl: imageUrl || undefined,
      purchaseHistory: isKit ? [] : purchaseHistory,
      isKit: isKit,
      kitItems: isKit ? kitItems.map(ki => ({ productId: ki.productId, quantity: Number(ki.quantity) || 1 })) : [],
    };

    if (!existingProduct) {
      const maxCode = products.reduce((max, p) => Math.max(max, p.code || 0), 0);
      product.code = maxCode + 1;
      // Produto novo: sem risco de concorrência (registro ainda não existe),
      // grava direto — o ajuste atômico acima só se aplica a produtos existentes.
      if (!isKit && currentStock > 0) {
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
    <div className="min-h-screen -m-3 sm:-m-4 md:-m-6 pb-24">
      <div className={`px-4 sm:px-6 lg:px-7 py-5 ${isInIframe ? 'pt-6' : ''}`}>

        {/* Voltar — só no celular e fora do iframe; no desktop o topo do
            sistema já mostra "Produtos / Editar produto" com link. */}
        <button
          type="button"
          onClick={() => closeOrNavigate()}
          className={`md:hidden mb-3 flex items-center gap-1 text-sm font-bold text-stone-600 hover:text-zinc-900 ${isInIframe ? 'hidden' : ''}`}
        >
          <ChevronLeft className="h-4 w-4" />
          Produtos
        </button>

        {/* Banner de erro de carregamento */}
        {loadError && (
          <div className="mb-4 flex items-center gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">
            <X className="w-4 h-4 shrink-0" />
            <span>{loadError}</span>
            <button onClick={closeOrNavigate} className="ml-auto text-xs underline hover:no-underline">Fechar</button>
          </div>
        )}

        {/* ── Cabeçalho do produto: foto, nome, situação e Ativar/Desativar ── */}
        <div className="flex items-center gap-4">
          <div className="hidden sm:flex w-16 h-16 shrink-0 rounded-2xl bg-white border border-[#e7e5df] items-center justify-center overflow-hidden">
            {imageUrl
              ? <img src={imageUrl} alt="" className="w-full h-full object-contain" />
              : <Package className="h-6 w-6 text-stone-400" />}
          </div>
          <div className="min-w-0 flex-1 space-y-1">
            <h1 className="text-[22px] sm:text-[28px] leading-tight font-extrabold text-zinc-900 truncate">
              {name || (isEdit ? 'Editar produto' : 'Novo produto')}
            </h1>
            <div className="flex items-center gap-2 flex-wrap text-[13px] font-bold text-stone-600">
              <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 font-extrabold ${isActive ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'}`}>
                <span className={`h-[7px] w-[7px] rounded-full ${isActive ? 'bg-green-600' : 'bg-red-600'}`} />
                {isActive ? 'Ativo' : 'Desativado'}
              </span>
              <span>
                {!isActive
                  ? 'Oculto no catálogo; no PDV aparece com aviso'
                  : hideFromCatalog ? 'Só no PDV — fora do catálogo online' : 'Aparece no catálogo e no PDV'}
                {code ? ` · Cód. ${code}` : ''}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setIsActive(v => !v)}
            className={`shrink-0 h-10 px-4 rounded-xl text-[13px] font-extrabold border bg-white transition-colors whitespace-nowrap ${
              isActive
                ? 'text-red-700 border-red-200 hover:bg-red-50'
                : 'text-green-700 border-green-300 hover:bg-green-50'
            }`}
          >
            {isActive ? 'Desativar' : 'Ativar'}
          </button>
        </div>

        {/* Mostrar/ocultar só no catálogo online (varejo e atacado) — o PDV não muda */}
        <div className="mt-3 flex items-center justify-between gap-3 rounded-2xl border border-[#e7e5df] bg-white px-4 py-3">
          <div className="min-w-0">
            <p className="text-sm font-extrabold text-zinc-900">Mostrar no catálogo online</p>
            <p className="text-xs font-semibold text-stone-500">
              {!isActive
                ? 'Produto desativado já fica fora do catálogo.'
                : hideFromCatalog
                  ? 'Oculto no catálogo e no atacado. No PDV continua normal.'
                  : 'Aparece para os clientes no catálogo e no atacado.'}
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={!hideFromCatalog}
            aria-label="Mostrar no catálogo online"
            disabled={!isActive}
            onClick={() => setHideFromCatalog(v => !v)}
            className={`relative h-7 w-12 shrink-0 rounded-full transition-colors disabled:opacity-40 ${!hideFromCatalog && isActive ? 'bg-green-600' : 'bg-stone-300'}`}
          >
            <span className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-all ${!hideFromCatalog && isActive ? 'left-[22px]' : 'left-0.5'}`} />
          </button>
        </div>

        {/* Seletor Tipo: Produto Individual vs Kit / Combo */}
        <div className="mt-3 flex items-center justify-between flex-wrap gap-3 p-3.5 bg-white rounded-2xl border border-[#e7e5df]">
          <div className="min-w-0">
            <span className="text-[11px] font-extrabold text-stone-500 uppercase tracking-wider block">Tipo de Produto</span>
            <p className="text-sm font-extrabold text-zinc-900">
              {isKit ? '🎁 Kit / Combo de Bebidas' : '📦 Produto Individual'}
            </p>
            <p className="text-xs font-semibold text-stone-500 mt-0.5">
              {isKit
                ? 'Composto por outros itens (ex: Gin + Energético + Gelo). Baixa automática no estoque real dos componentes.'
                : 'Produto vendido individualmente ou em fardo/caixa com estoque próprio.'}
            </p>
          </div>
          <div className="flex p-1 rounded-xl bg-[#f4f3ef] border border-[#e7e5df]">
            <button
              type="button"
              onClick={() => handleToggleKit(false)}
              className={`flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-extrabold transition-all ${
                !isKit ? 'bg-white text-zinc-900 shadow-sm' : 'text-stone-600 hover:text-zinc-900'
              }`}
            >
              <Package className="w-4 h-4" />
              Produto Individual
            </button>
            <button
              type="button"
              onClick={() => handleToggleKit(true)}
              className={`flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-extrabold transition-all ${
                isKit ? 'bg-amber-500 text-zinc-900 shadow-sm' : 'text-stone-600 hover:text-zinc-900'
              }`}
            >
              <Gift className="w-4 h-4" />
              Kit / Combo
            </button>
          </div>
        </div>

        {/* Navegação por seções — só no mobile (no desktop tudo fica visível em 2 colunas) */}
        <div className="lg:hidden sticky top-0 z-20 -mx-1 px-1 py-2 bg-[#f4f3ef]/95 backdrop-blur-sm">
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
                className={`flex items-center gap-1.5 whitespace-nowrap px-3.5 py-1.5 rounded-full text-xs font-extrabold border transition-all ${
                  activeStep === sid
                    ? 'bg-zinc-900 text-stone-50 border-zinc-900'
                    : 'bg-white text-zinc-700 border-[#e7e5df] hover:bg-[#f4f3ef]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Card Principal — duas colunas no desktop: Dados + Estoque | Preços */}
        <div ref={secRefs.dados} className="scroll-mt-16 mt-4">
          <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] gap-4 items-start">
          <div className="space-y-5 bg-white rounded-[22px] border border-[#e7e5df] p-5">

          {/* ── Cabeçalho da seção Dados ── */}
          <h2 className="font-display text-[19px] font-extrabold text-zinc-900">Dados do produto</h2>

          {/* ── Imagem + Nome ── */}
          <div className="flex gap-4 items-start">
            <div className="flex-shrink-0">
              <div
                className={`w-32 h-32 rounded-2xl bg-[#f4f3ef] flex items-center justify-center overflow-hidden cursor-pointer transition-colors ${imageUrl ? 'hover:bg-[#ecebe6]' : 'border-2 border-dashed border-[#d6d3cc] hover:border-zinc-400'}`}
                onClick={() => imageInputRef.current?.click()}
                title="Clique para enviar imagem"
              >
                {imageUrl
                  ? <img src={imageUrl} alt={name} className="w-full h-full object-contain rounded-xl" />
                  : <Upload className="h-5 w-5 text-stone-400" />
                }
              </div>
              <input ref={imageInputRef} type="file" accept="image/jpeg,image/png,image/webp" disabled={isUploadingImage || isSaving} className="hidden" onChange={handleImageUpload} />
              <Button type="button" variant="outline" className="mt-2 h-9 w-32 rounded-[10px] text-[13px] font-extrabold" disabled={isUploadingImage || isSaving} onClick={() => imageInputRef.current?.click()}><Upload className="h-4 w-4"/>{isUploadingImage ? 'Enviando...' : imageUrl ? 'Trocar foto' : 'Enviar foto'}</Button><p className="text-[11px] font-semibold text-stone-500 mt-2 max-w-32">JPG, PNG ou WebP · até 10 MB. Conclua em Salvar produto.</p>
            </div>
            <div className="flex-1">
              <div className="flex items-center justify-between gap-2 mb-1.5 flex-wrap">
                <label className="block text-xs font-extrabold text-zinc-700">Nome do Produto *</label>
                {isKit && kitItems.length > 0 && (
                  <button
                    type="button"
                    onClick={handleSuggestKitName}
                    className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-lg bg-amber-500/15 text-amber-900 hover:bg-amber-500/25 border border-amber-300 text-[11px] font-extrabold transition-colors cursor-pointer shadow-xs active:scale-95"
                    title="Gerar nome automático com base nos itens do combo"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-amber-700" />
                    Sugerir Nome do Combo
                  </button>
                )}
              </div>
              <Input
                ref={nameRef}
                value={name}
                onChange={e => { setName(e.target.value); if (errorField === 'name') setErrorField(null); }}
                onBlur={() => { if (name) setName(formatTitleCase(name)); }}
                placeholder="Ex: Cerveja Skol Lata 350ml"
                className={`h-12 text-[15px] font-bold transition-colors ${errorField === 'name' ? 'border-red-400 ring-2 ring-red-200' : ''}`}
              />
              {name && (
                <a
                  href={`https://www.google.com/search?q=${encodeURIComponent(name)}&tbm=isch`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 mt-1.5 px-2 py-0.5 rounded-md bg-[#f4f3ef] text-[11px] text-zinc-700 hover:bg-[#e7e5df] font-extrabold transition-colors"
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
                className="mt-1.5 h-9 rounded-[10px] text-xs font-medium text-stone-600"
              />
            </div>
          </div>

          {/* ── Descrição ── */}
          <div>
            <label className="block text-xs font-extrabold text-zinc-700 mb-1.5">
              Descrição <span className="font-normal text-gray-400">(opcional, aparece no catálogo)</span>
            </label>
            <textarea
              value={description}
              onChange={e => setDescription(e.target.value)}
              placeholder="Ex: Cachaça envelhecida, ideal para caipirinha..."
              rows={2}
              className="w-full px-3.5 py-2.5 rounded-xl border border-[#d6d3cc] bg-white text-sm font-semibold text-zinc-900 placeholder:text-stone-400 resize-none focus:outline-none focus:border-zinc-900 focus:ring-2 focus:ring-zinc-900/10"
            />
          </div>

          {/* ── Categoria + Unidade ── */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-extrabold text-zinc-700 mb-1.5">Categoria</label>
              <select
                value={category}
                onChange={e => setCategory(e.target.value)}
                className="w-full h-11 px-3.5 rounded-xl border border-[#d6d3cc] bg-white text-sm font-bold text-zinc-900 focus:outline-none focus:border-zinc-900 focus:ring-2 focus:ring-zinc-900/10"
              >
                <option value="">Selecionar...</option>
                {categories.map(c => <option key={c.id} value={c.name}>{c.name}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-extrabold text-zinc-700 mb-1.5">Unidade de Medida</label>
              {isKit ? (
                <div className="h-11 px-3.5 rounded-xl bg-[#f4f3ef] border border-[#d6d3cc] flex items-center justify-between text-xs font-extrabold text-zinc-800">
                  <span>UN (Unidade)</span>
                  <span className="text-[10px] text-amber-900 bg-amber-100 font-bold px-2 py-0.5 rounded border border-amber-300">Kit / Combo</span>
                </div>
              ) : (
                <div role="group" aria-label="Unidade de medida" className="flex gap-1 rounded-xl bg-[#f4f3ef] p-1">
                  {(['UN', 'KG', 'G', 'L', 'ML'] as const).map(u => (
                    <button
                      key={u}
                      type="button"
                      aria-pressed={baseUnit === u}
                      onClick={() => handleBaseUnitChange(u)}
                      className={`flex-1 h-[34px] rounded-[9px] text-[13px] font-extrabold transition-colors ${
                        baseUnit === u
                          ? 'bg-zinc-900 text-stone-50'
                          : 'text-zinc-700 hover:bg-white'
                      }`}
                    >
                      {u}
                    </button>
                  ))}
                  {!(['UN', 'KG', 'G', 'L', 'ML'] as string[]).includes(baseUnit) && (
                    <button
                      type="button"
                      className="flex-1 h-[34px] rounded-[9px] bg-zinc-900 text-stone-50 text-[13px] font-extrabold"
                      title={`Unidade atual: ${baseUnit}`}
                    >
                      {baseUnit}
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* ── Classificação de Cerveja (Puro Malte, Ultra, Sem Glúten) ── */}
          {(isBeerProduct({ name, category, beerType }) || category.toLowerCase().includes('cerveja') || beerType) && (
            <div className="rounded-xl border border-stone-200 bg-[#f9f8f5] p-3.5 space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-extrabold text-zinc-800 flex items-center gap-1.5">
                  <span>🍺 Classificação / Estilo de Cerveja</span>
                </label>
                {!beerType && (
                  <span className="text-[11px] font-semibold text-zinc-500">
                    Auto-detectado: <strong className="text-zinc-800">{getBeerTypeBadge(detectBeerType({ name, description, category }))?.badge || 'Tradicional'}</strong>
                  </span>
                )}
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
                {[
                  { value: '', label: '⚙️ Automático' },
                  { value: 'puro_malte', label: '🌾 Puro Malte' },
                  { value: 'ultra', label: '⚡ Ultra' },
                  { value: 'sem_gluten', label: '🌿 Sem Glúten' },
                  { value: 'comum', label: '🍺 Tradicional' },
                ].map(opt => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setBeerType(opt.value)}
                    className={`h-9 px-2 rounded-lg text-xs font-extrabold transition-all border ${
                      beerType === opt.value
                        ? 'bg-zinc-900 text-white border-zinc-900 shadow-xs'
                        : 'bg-white text-zinc-700 border-stone-200 hover:bg-stone-50'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <p className="text-[11px] text-zinc-500">
                Define como esta cerveja aparece nos filtros e abas do catálogo e PDV. Se deixar em Automático, o sistema identifica pelo nome.
              </p>
            </div>
          )}

          {/* ── Código de Barras + Código ── */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-extrabold text-zinc-700 mb-1.5">
                Código de Barras <span className="font-normal text-gray-400">(opcional)</span>
              </label>
              <Input
                value={barcode}
                onChange={e => setBarcode(e.target.value)}
                placeholder="7891091001237"
                className="h-11 text-sm font-semibold tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-extrabold text-zinc-700 mb-1.5">
                Código <span className="font-normal text-gray-400">(automático)</span>
              </label>
              <Input
                value={code || 'Automático'}
                disabled
                className="h-11 text-sm font-semibold tabular-nums text-stone-500"
              />
            </div>
          </div>

          {/* ── Montagem e Composição do Kit ── */}
          {isKit && (
            <div className="rounded-2xl border-2 border-amber-300/80 bg-gradient-to-b from-amber-50/50 to-white p-4 sm:p-5 space-y-4">
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-amber-500/20 text-amber-900 flex items-center justify-center font-extrabold">
                    <Gift className="w-5 h-5 text-amber-800" />
                  </div>
                  <div>
                    <h3 className="font-extrabold text-[16px] text-zinc-900">Composição do Kit</h3>
                    <p className="text-xs font-semibold text-stone-600">
                      Adicione os itens do combo (ex: gelo, gin, energético)
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {kitItems.length > 0 && (
                    <button
                      type="button"
                      onClick={handleSuggestKitName}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-extrabold bg-amber-500 text-zinc-950 hover:bg-amber-400 transition-colors shadow-xs active:scale-95 cursor-pointer"
                      title="Gerar nome do produto a partir dos itens do combo"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      Sugerir Nome
                    </button>
                  )}
                  <span className="px-2.5 py-1 rounded-lg text-xs font-extrabold bg-amber-100 text-amber-900 border border-amber-300/60">
                    {kitItems.length} {kitItems.length === 1 ? 'item' : 'itens'}
                  </span>
                </div>
              </div>

              {/* Campo de Busca de Produtos para o Kit */}
              <div className="relative">
                <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-stone-400 pointer-events-none" />
                <Input
                  type="text"
                  value={kitSearch}
                  onChange={e => setKitSearch(e.target.value)}
                  placeholder="Buscar produto para adicionar (ex: Gelo, Gin, Energético)..."
                  className="h-11 pl-10 pr-8 text-sm font-semibold rounded-xl border border-amber-200 bg-white shadow-xs focus:border-amber-500 focus:ring-amber-500/20"
                />
                {kitSearch && (
                  <button
                    type="button"
                    onClick={() => setKitSearch('')}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-stone-400 hover:text-zinc-700"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}

                {/* Dropdown com resultados da busca */}
                {kitSearch.trim().length > 0 && (
                  <div className="absolute left-0 right-0 top-full mt-1.5 z-30 bg-white rounded-xl shadow-xl border border-stone-200 max-h-64 overflow-y-auto divide-y divide-stone-100">
                    {filteredKitComponents.length > 0 ? (
                      filteredKitComponents.map(comp => (
                        <div
                          key={comp.id}
                          className="p-2.5 hover:bg-amber-50/60 flex items-center justify-between gap-3 transition-colors cursor-pointer"
                          onClick={() => handleAddKitItem(comp)}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="w-9 h-9 rounded-lg bg-stone-100 shrink-0 overflow-hidden flex items-center justify-center">
                              {comp.imageUrl ? (
                                <img src={comp.imageUrl} alt="" className="w-full h-full object-cover" />
                              ) : (
                                <Package className="w-4 h-4 text-stone-400" />
                              )}
                            </div>
                            <div className="min-w-0">
                              <p className="text-xs font-extrabold text-zinc-900 truncate">{comp.name}</p>
                              <p className="text-[11px] text-stone-500 font-semibold">
                                Estoque: {comp.stock} {comp.unit || 'UN'} · Custo: {formatCurrency(comp.buyPrice)}
                              </p>
                            </div>
                          </div>
                          <Button
                            type="button"
                            size="sm"
                            className="h-8 px-3 rounded-lg text-xs font-extrabold bg-amber-500 text-zinc-900 hover:bg-amber-600 shrink-0"
                          >
                            <Plus className="w-3.5 h-3.5 mr-1" /> Adicionar
                          </Button>
                        </div>
                      ))
                    ) : (
                      <div className="p-4 text-center text-xs font-semibold text-stone-500">
                        Nenhum produto encontrado com "{kitSearch}"
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Lista de itens selecionados */}
              {kitItems.length > 0 ? (
                <div className="space-y-2">
                  {kitItems.map((item, index) => {
                    const comp = products.find(p => p.id === item.productId);
                    const compBuyPrice = Number(comp?.buyPrice) || 0;
                    const lineTotal = compBuyPrice * item.quantity;
                    const compStock = Number(comp?.stock) || 0;
                    const maxKitsWithComp = item.quantity > 0 ? Math.floor(compStock / item.quantity) : 0;

                    return (
                      <div
                        key={item.productId || index}
                        className="flex items-center justify-between gap-3 p-3 rounded-xl bg-white border border-stone-200 shadow-xs"
                      >
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          <div className="w-10 h-10 rounded-xl bg-stone-100 shrink-0 overflow-hidden flex items-center justify-center">
                            {comp?.imageUrl ? (
                              <img src={comp.imageUrl} alt="" className="w-full h-full object-cover" />
                            ) : (
                              <Package className="w-5 h-5 text-stone-400" />
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-extrabold text-zinc-900 truncate">
                              {comp ? comp.name : 'Produto removido'}
                            </p>
                            <p className="text-[11px] font-semibold text-stone-500 flex items-center gap-1.5 flex-wrap">
                              <span>Custo unit.: {formatCurrency(compBuyPrice)}</span>
                              <span>·</span>
                              <span className={maxKitsWithComp <= 0 ? 'text-red-600 font-bold' : 'text-stone-600'}>
                                Estoque: {compStock} un (rende {maxKitsWithComp} kits)
                              </span>
                            </p>
                          </div>
                        </div>

                        {/* Quantidade no Kit */}
                        <div className="flex items-center gap-2 shrink-0">
                          <div className="flex items-center rounded-lg border border-stone-200 bg-stone-50">
                            <button
                              type="button"
                              onClick={() => handleUpdateKitItemQty(item.productId, -1)}
                              className="w-8 h-8 flex items-center justify-center text-stone-600 hover:bg-stone-200 rounded-l-lg transition-colors font-bold text-sm"
                              title="Diminuir quantidade"
                            >
                              -
                            </button>
                            <input
                              type="number"
                              min="0.1"
                              step="1"
                              value={item.quantity}
                              onChange={e => handleUpdateKitItemQty(item.productId, Math.max(0.1, parseFloat(e.target.value) || 0), true)}
                              className="w-12 h-8 text-center text-xs font-black text-zinc-900 bg-white border-x border-stone-200 focus:outline-none"
                            />
                            <button
                              type="button"
                              onClick={() => handleUpdateKitItemQty(item.productId, 1)}
                              className="w-8 h-8 flex items-center justify-center text-stone-600 hover:bg-stone-200 rounded-r-lg transition-colors font-bold text-sm"
                              title="Aumentar quantidade"
                            >
                              +
                            </button>
                          </div>

                          {/* Subtotal do item */}
                          <div className="w-20 text-right">
                            <span className="text-[10px] uppercase font-bold text-stone-400 block leading-tight">Subtotal</span>
                            <span className="text-xs font-extrabold text-zinc-900 tabular-nums">
                              {formatCurrency(lineTotal)}
                            </span>
                          </div>

                          {/* Botão de Excluir */}
                          <button
                            type="button"
                            onClick={() => handleRemoveKitItem(item.productId)}
                            className="p-1.5 text-stone-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors ml-1"
                            title="Remover do kit"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="py-6 px-4 text-center rounded-xl border border-dashed border-amber-300 bg-amber-50/30">
                  <Gift className="w-8 h-8 text-amber-500/70 mx-auto mb-2" />
                  <p className="text-xs font-extrabold text-zinc-800">Seu kit ainda não tem produtos</p>
                  <p className="text-[11px] font-semibold text-stone-500 mt-0.5">
                    Busque acima para adicionar Gin, Gelo, Energético ou qualquer outro item ao combo.
                  </p>
                </div>
              )}

              {/* Resumo do Custo e Estoque Virtual do Kit */}
              {kitItems.length > 0 && (
                <div className="pt-3 border-t border-amber-200/80 grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {/* Custo Total */}
                  <div className="p-3 rounded-xl bg-amber-100/60 border border-amber-200">
                    <span className="text-[11px] font-extrabold text-amber-900 uppercase tracking-wide block">
                      Custo Total dos Componentes
                    </span>
                    <div className="flex items-baseline gap-2 mt-1">
                      <span className="text-xl font-black text-amber-950 tabular-nums">
                        {formatCurrency(totalKitCost)}
                      </span>
                      <span className="text-[11px] font-semibold text-amber-800">
                        soma de {kitItems.length} {kitItems.length === 1 ? 'item' : 'itens'}
                      </span>
                    </div>
                    <p className="text-[10px] text-amber-800 font-semibold mt-1">
                      ✓ Sincronizado automaticamente no Preço de Custo
                    </p>
                  </div>

                  {/* Estoque Disponível */}
                  <div className="p-3 rounded-xl bg-stone-100 border border-stone-200">
                    <span className="text-[11px] font-extrabold text-zinc-700 uppercase tracking-wide block">
                      Estoque Virtual Disponível
                    </span>
                    <div className="flex items-baseline gap-2 mt-1">
                      <span className={`text-xl font-black tabular-nums ${kitVirtualStock > 0 ? 'text-emerald-700' : 'text-red-600'}`}>
                        {kitVirtualStock} {kitVirtualStock === 1 ? 'kit pronto' : 'kits prontos'}
                      </span>
                    </div>
                    {kitLimitingComponent ? (
                      <p className="text-[10px] text-stone-600 font-semibold mt-1 truncate" title={kitLimitingComponent.product.name}>
                        Item limitante: <strong className="text-zinc-800">{kitLimitingComponent.product.name}</strong> ({kitLimitingComponent.maxKits} kits máx)
                      </p>
                    ) : null}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ── Estoque (coluna esquerda) ── */}
          <div ref={secRefs.estoque} className="scroll-mt-16 border-t border-[#f0eee9] pt-5">
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-display text-[19px] font-extrabold text-zinc-900">
                {isKit ? 'Estoque do Kit (Virtual)' : 'Estoque'}
              </h2>
              {isKit && (
                <span className={`px-2.5 py-1 rounded-full text-xs font-extrabold border ${
                  kitVirtualStock > 0
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : 'bg-red-50 text-red-700 border-red-200'
                }`}>
                  {kitVirtualStock > 0 ? `${kitVirtualStock} kits disponíveis hoje` : 'Sem estoque no momento'}
                </span>
              )}
            </div>
            {isKit ? (
              <div className="p-4 rounded-xl bg-amber-50/70 border border-amber-200/80 space-y-2.5">
                <div className="flex items-start gap-2.5">
                  <Package className="w-4 h-4 text-amber-700 mt-0.5 shrink-0" />
                  <div>
                    <p className="text-xs font-extrabold text-amber-950">
                      O estoque de combos é gerido automaticamente pelo sistema
                    </p>
                    <p className="text-xs text-amber-900/90 leading-relaxed mt-1">
                      Você não precisa dar entrada manual de estoque neste kit. O estoque disponível ({kitVirtualStock} kits) é calculado em tempo real com base nos ingredientes do combo. Ao registrar uma venda no PDV ou receber um pedido pelo Catálogo, o sistema dá baixa imediata de cada componente no estoque individual da distribuidora.
                    </p>
                  </div>
                </div>
                {kitLimitingComponent && (
                  <div className="pt-2.5 mt-2 border-t border-amber-200 text-xs font-semibold text-amber-950">
                    ⚠️ Ingrediente limitante atual: <strong className="font-extrabold text-amber-900">{kitLimitingComponent.product.name}</strong> (permite montar no máximo {kitLimitingComponent.maxKits} kits).
                  </div>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-extrabold text-zinc-700 mb-1.5">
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
                    className="h-11 text-base font-bold tabular-nums"
                  />
                  {(['KG', 'G', 'L', 'ML'] as string[]).includes(baseUnit) && (
                    <p className="text-xs text-gray-400 mt-1">Use vírgula para decimais. Ex: 37,500 = 37.5 {baseUnit}</p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-extrabold text-zinc-700 mb-1.5">
                    Estoque Mínimo <span className="text-gray-400 font-normal">({baseUnit})</span>
                  </label>
                  <Input
                    value={minStockInput}
                    onChange={e => setMinStockInput(e.target.value.replace(/[^0-9,\.]/g, ''))}
                    placeholder="0"
                    className="h-11 text-base font-bold tabular-nums"
                  />
                  <p className="text-xs text-gray-400 mt-1">Alerta quando estoque ficar abaixo deste valor</p>
                </div>
              </div>
            )}
          </div>
          </div>

          {/* ── Coluna direita: Preços ── */}
          <div className="bg-white rounded-[22px] border border-[#e7e5df] p-5">
          <div ref={secRefs.precos} className="scroll-mt-16">
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-display text-[19px] font-extrabold text-zinc-900">Preços</h2>
              {existingProduct && (
                <button
                  type="button"
                  onClick={() => setShowQuickPriceModal(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-extrabold bg-amber-50 text-amber-700 hover:bg-amber-100 border border-amber-200/80 transition-colors"
                  title="Abrir editor rápido de preços em pop-up"
                >
                  <DollarSign className="w-3.5 h-3.5" />
                  Editar em pop-up
                </button>
              )}
            </div>

            {/* ── Custo + Venda ── */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-3">
              <div>
                <label className="block text-xs font-extrabold text-zinc-700 mb-1.5 flex items-center justify-between">
                  <span>Preço de Custo *</span>
                  {isKit && totalKitCost > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setBuyPriceInput(totalKitCost.toFixed(2).replace('.', ','));
                        setAutoSyncCost(true);
                        toast.success(`Custo do kit recalculado para ${formatCurrency(totalKitCost)}`);
                      }}
                      className="text-[11px] font-bold text-amber-800 hover:text-amber-950 flex items-center gap-1 transition-colors"
                      title="Recalcular custo baseado na soma dos itens"
                    >
                      <RefreshCw className="w-3 h-3" />
                      Recalcular
                    </button>
                  )}
                </label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-gray-400 font-bold pointer-events-none">R$</span>
                  <Input
                    ref={buyPriceRef}
                    value={buyPriceInput}
                    onChange={e => {
                      setBuyPriceInput(formatCurrencyInput(e.target.value));
                      if (isKit) setAutoSyncCost(false);
                    }}
                    placeholder="0,00"
                    className={`h-12 pl-10 text-[17px] font-extrabold tabular-nums ${errorField === 'buyPrice' ? 'border-red-400 ring-2 ring-red-200' : ''}`}
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-extrabold text-zinc-700 mb-1.5">
                  Preço de Venda *
                  <Tag className="ml-1.5 align-middle">{isKit ? 'por Kit' : 'por UN'}</Tag>
                </label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-gray-400 font-bold pointer-events-none">R$</span>
                  <Input
                    ref={sellPriceRef}
                    value={sellPriceInput}
                    onChange={e => { setSellPriceInput(formatCurrencyInput(e.target.value)); if (errorField === 'sellPrice') setErrorField(null); }}
                    placeholder="0,00"
                    className={`h-12 pl-10 text-[17px] font-extrabold tabular-nums ${errorField === 'sellPrice' ? 'border-red-400 ring-2 ring-red-200' : 'border-2 border-zinc-900'}`}
                  />
                </div>
                {!isKit && boxTotalHint(sellPrice)}
              </div>
            </div>

            {/* Atalhos rápidos de margem para o Kit */}
            {isKit && (
              <div className="mb-3 p-3 rounded-xl bg-amber-50/70 border border-amber-200">
                <span className="text-[11px] font-extrabold text-amber-950 block mb-1.5 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-amber-600" />
                  Sugestão rápida de Preço de Venda por Margem:
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {[25, 30, 40, 50, 70, 100].map(pct => {
                    const cost = buyPrice > 0 ? buyPrice : totalKitCost;
                    const suggested = cost * (1 + pct / 100);
                    return (
                      <button
                        key={pct}
                        type="button"
                        disabled={cost <= 0}
                        onClick={() => {
                          setSellPriceInput(suggested.toFixed(2).replace('.', ','));
                          toast.success(`Preço ajustado para +${pct}% sobre custo (${formatCurrency(suggested)})`);
                        }}
                        className="px-2.5 py-1 rounded-lg text-xs font-extrabold bg-white hover:bg-amber-100/80 border border-amber-300 text-amber-950 disabled:opacity-40 transition-colors shadow-2xs"
                      >
                        +{pct}% ({formatCurrency(suggested)})
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Lucro do preço de venda em destaque */}
            {buyPrice > 0 && sellPrice > 0 && (() => {
              const l = sellPrice - buyPrice;
              const m = (l / sellPrice) * 100;
              const markup = (l / buyPrice) * 100;
              const p = l >= 0;
              return (
                <div className={`flex items-center justify-between gap-3 mb-3 px-3.5 py-3 rounded-[14px] border ${p ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-red-50 border-red-200 text-red-800'}`}>
                  <div>
                    <span className="text-[13px] font-extrabold block">
                      {isKit ? (p ? 'Lucro Líquido no Kit' : 'Prejuízo no Kit') : (p ? 'Lucro por unidade' : 'Prejuízo por unidade')}
                    </span>
                    {isKit && (
                      <span className="text-[11px] font-semibold opacity-85 block">
                        Markup sobre custo: {markup.toFixed(1).replace('.', ',')}%
                      </span>
                    )}
                  </div>
                  <div className="text-right">
                    <span className="text-[16px] font-black tabular-nums block">
                      {p ? '+ ' : ''}{formatCurrency(l)}
                    </span>
                    <span className="text-xs font-bold tabular-nums opacity-90">
                      Margem: {m.toFixed(1).replace('.', ',')}%
                    </span>
                  </div>
                </div>
              );
            })()}

            {/* ── Simulador de Preço de Venda ── */}
            {(() => {
              const simPrice = parseCurrency(simPriceInput) || 0;
              const simLucro = buyPrice > 0 && simPrice > 0 ? simPrice - buyPrice : null;
              const simMargem = simLucro !== null && simPrice > 0 ? (simLucro / simPrice) * 100 : null;
              return (
                <div className="flex items-center gap-3 flex-wrap mb-3 px-3.5 py-3 rounded-[14px] bg-[#f4f3ef]">
                  <div>
                    <label className="block text-xs font-extrabold text-zinc-700 mb-1.5 flex items-center gap-1.5">
                      <Calculator className="w-3.5 h-3.5 text-stone-500" />
                      Simular Preço de Venda
                    </label>
                    <div className="relative w-36">
                      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-gray-400 font-bold pointer-events-none">R$</span>
                      <input
                        type="text"
                        inputMode="decimal"
                        placeholder="0,00"
                        value={simPriceInput}
                        onChange={e => setSimPriceInput(formatCurrencyInput(e.target.value))}
                        className="w-full h-10 pl-9 pr-3 rounded-xl border border-[#d6d3cc] bg-white text-sm font-bold tabular-nums text-zinc-900 focus:outline-none focus:border-zinc-900 focus:ring-2 focus:ring-zinc-900/10 transition-all"
                      />
                    </div>
                  </div>
                  {simLucro !== null && simMargem !== null && (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-5 min-w-0">
                      <div className="text-center">
                        <p className="text-[10px] text-gray-400 uppercase font-bold leading-none">Lucro</p>
                        <p className={`text-sm font-semibold mt-1 ${simLucro >= 0 ? 'text-green-600' : 'text-red-500'}`}>
                          {simLucro >= 0 ? '+' : ''}{formatCurrency(simLucro)}
                        </p>
                      </div>
                      <div className="text-center">
                        <p className="text-[10px] text-gray-400 uppercase font-bold leading-none">Margem</p>
                        <p className={`text-sm font-semibold mt-1 ${simMargem >= 0 ? 'text-blue-600' : 'text-red-500'}`}>
                          {simMargem.toFixed(1)}%
                        </p>
                      </div>
                      {boxQtyNum > 1 && simPrice > 0 && (
                        <div className="text-center">
                          <p className="text-[10px] text-gray-400 uppercase font-bold leading-none">{boxQtyNum} un</p>
                          <p className="text-sm font-semibold mt-1 text-blue-600">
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

            {/* ── Toggle Preços Avançados ── */}
            {(() => {
              const advancedTags: string[] = [];
              if (parseCurrency(wholesalePriceInput) > 0) advancedTags.push('Atacado');
              if (atacarejoEnabled && parseCurrency(atacarejoPriceInput) > 0) advancedTags.push('Atacarejo');
              if (parseCurrency(boxPriceInput) > 0) advancedTags.push('Caixa/Fardo');
              if (promoActive || parseCurrency(promoPriceInput) > 0) advancedTags.push('Promoção');
              if (parseCurrency(ifoodPriceInput) > 0) advancedTags.push('iFood');
              return (
                <button
                  type="button"
                  onClick={() => setAdvancedOpen(v => !v)}
                  aria-expanded={advancedOpen}
                  className="w-full flex items-center justify-between gap-2 px-3.5 h-12 rounded-xl border border-[#e7e5df] bg-white hover:bg-[#faf9f6] transition-colors text-left mb-3"
                >
                  <span className="flex items-center gap-1.5 text-sm font-extrabold text-zinc-900">
                    {advancedOpen ? <ChevronDown className="w-4 h-4 text-stone-500 shrink-0" /> : <ChevronRight className="w-4 h-4 text-stone-500 shrink-0" />}
                    Mais preços
                    <span className="text-xs font-semibold text-stone-500 hidden sm:inline">(atacado, atacarejo, caixa/fardo, promoção, iFood)</span>
                  </span>
                  {!advancedOpen && advancedTags.length > 0 && (
                    <Tag tone="info">{advancedTags.join(' · ')}</Tag>
                  )}
                </button>
              );
            })()}

            {advancedOpen && (
            <>
            {/* ── Atacado (agrupado: preço da caixa/fardo alimenta o preço por unidade) ── */}
            <div className="rounded-2xl bg-[#f4f3ef] p-4 mb-3">
              {/* ── Tipo de embalagem: marca Fardo/Caixa/Maço, usado no rótulo abaixo e salvo no produto ── */}
              <div className="mb-3">
                <label className="block text-sm font-extrabold text-zinc-900 mb-2">Embalagem</label>
                <div role="group" aria-label="Tipo de embalagem" className="inline-flex gap-1 rounded-xl bg-[#e7e5df] p-1">
                  {(['fardo', 'caixa', 'maço'] as const).map(t => (
                    <button
                      key={t}
                      type="button"
                      aria-pressed={boxTypeInput === t}
                      onClick={() => setBoxTypeInput(t)}
                      className={`h-9 px-4 rounded-[9px] text-[13px] transition-colors ${
                        boxTypeInput === t
                          ? 'bg-white text-zinc-900 font-extrabold shadow-sm'
                          : 'text-zinc-700 font-bold hover:text-zinc-900'
                      }`}
                    >
                      {t === 'fardo' ? 'Fardo' : t === 'caixa' ? 'Caixa' : 'Maço'}
                    </button>
                  ))}
                </div>
              </div>

              {/* ── Preço Caixa/Fardo + Qtd por Caixa/Fardo ── */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-3">
                <div>
                  <label className="block text-xs font-extrabold text-zinc-700 mb-1.5">
                    <span className="inline-block w-2 h-2 rounded-full bg-blue-400 mr-1.5 align-middle" />
                    Preço {boxTypeInput === 'caixa' ? 'Caixa' : boxTypeInput === 'maço' ? 'Maço' : 'Fardo'}
                    <Tag tone="info" className="ml-1.5 align-middle">total</Tag>
                  </label>
                  <div className="relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-gray-400 font-bold pointer-events-none">R$</span>
                    <Input
                      value={boxPriceInput}
                      onChange={e => {
                        const newVal = formatCurrencyInput(e.target.value);
                        setBoxPriceInput(newVal);
                        const bp = parseCurrency(newVal);
                        const bqty = parseInt(boxQuantityInput) || 0;
                        if (bp > 0 && bqty > 0) setWholesalePriceInput((bp / bqty).toFixed(2).replace('.', ','));
                      }}
                      placeholder="0,00"
                      className="h-11 pl-9 text-base font-bold tabular-nums"
                    />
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
                  {parseInt(boxQuantityInput) > 1 && (
                    <p className="text-[11px] text-gray-400 mt-1">O Preço Atacado abaixo é calculado automaticamente a partir deste valor — pode ajustar na mão se precisar.</p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-extrabold text-zinc-700 mb-1.5">
                    <span className="inline-block w-2 h-2 rounded-full bg-blue-400 mr-1.5 align-middle" />
                    Qtd por {boxTypeInput === 'caixa' ? 'Caixa' : boxTypeInput === 'maço' ? 'Maço' : 'Fardo'} <span className="font-normal text-gray-400">(unidades)</span>
                  </label>
                  <Input
                    value={boxQuantityInput}
                    onChange={e => {
                      const newQty = e.target.value.replace(/\D/g, '');
                      setBoxQuantityInput(newQty);
                      const bp = parseCurrency(boxPriceInput);
                      const bqty = parseInt(newQty) || 0;
                      if (bp > 0 && bqty > 0) setWholesalePriceInput((bp / bqty).toFixed(2).replace('.', ','));
                    }}
                    placeholder="Ex: 12, 24, 6..."
                    type="number"
                    min="1"
                    className="h-11 text-base font-bold tabular-nums"
                  />
                  {parseInt(boxQuantityInput) > 1 && buyPrice > 0 && (
                    <p className="text-xs text-blue-500 mt-1">
                      Custo da caixa: {formatCurrency(buyPrice * (parseInt(boxQuantityInput) || 1))}
                    </p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-extrabold text-zinc-700 mb-1.5">
                    <span className="inline-block w-2 h-2 rounded-full bg-amber-400 mr-1.5 align-middle" />
                    Preço Atacado
                    <Tag className="ml-1.5 align-middle">por UN</Tag>
                  </label>
                  <div className="relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-gray-400 font-bold pointer-events-none">R$</span>
                    <Input value={wholesalePriceInput} onChange={e => setWholesalePriceInput(formatCurrencyInput(e.target.value))} placeholder="0,00" className="h-11 pl-9 text-base font-bold tabular-nums" />
                  </div>
                  {buyPrice > 0 && parseCurrency(wholesalePriceInput) > 0 && (() => { const wp = parseCurrency(wholesalePriceInput); const l = wp - buyPrice; const m = (l / wp) * 100; const p = l >= 0; return <p className={`text-xs mt-1 font-semibold ${p ? 'text-amber-600' : 'text-red-500'}`}>{p?'+':''}{formatCurrency(l)} · {p?'+':''}{m.toFixed(1)}%</p>; })()}
                  {boxTotalHint(parseCurrency(wholesalePriceInput))}
                </div>
                <div>
                  <label className="block text-xs font-extrabold text-zinc-700 mb-1.5">Qtd Mínima Atacado</label>
                  <Input value={wholesaleMinQtyInput} onChange={e => setWholesaleMinQtyInput(e.target.value)} type="number" placeholder="0" className="h-11 text-base font-bold tabular-nums" />
                </div>
              </div>
            </div>

            {/* ── Atacarejo (desativável em Configurações → Nomes dos Campos de Preço) ── */}
            {atacarejoEnabled && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-3">
              <div>
                <label className="block text-xs font-extrabold text-zinc-700 mb-1.5">
                  <span className="inline-block w-2 h-2 rounded-full bg-orange-400 mr-1.5 align-middle" />
                  Preço Atacarejo
                  <Tag className="ml-1.5 align-middle">por UN</Tag>
                </label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-gray-400 font-bold pointer-events-none">R$</span>
                  <Input value={atacarejoPriceInput} onChange={e => setAtacarejoPriceInput(formatCurrencyInput(e.target.value))} placeholder="0,00" className="h-11 pl-9 text-base font-bold tabular-nums" />
                </div>
                {buyPrice > 0 && parseCurrency(atacarejoPriceInput) > 0 && (() => { const ap = parseCurrency(atacarejoPriceInput); const l = ap - buyPrice; const m = (l / ap) * 100; const p = l >= 0; return <p className={`text-xs mt-1 font-semibold ${p ? 'text-orange-600' : 'text-red-500'}`}>{p?'+':''}{formatCurrency(l)} · {p?'+':''}{m.toFixed(1)}%</p>; })()}
                {boxTotalHint(parseCurrency(atacarejoPriceInput))}
              </div>
              <div>
                <label className="block text-xs font-extrabold text-zinc-700 mb-1.5">Qtd Mínima Atacarejo</label>
                <Input value={atacarejoMinQtyInput} onChange={e => setAtacarejoMinQtyInput(e.target.value)} type="number" placeholder="0" className="h-11 text-base font-bold tabular-nums" />
              </div>
            </div>
            )}

            {/* ── Promoção ── */}
            <div className="grid grid-cols-1 gap-4">
              <div>
                <label className="block text-xs font-extrabold text-zinc-700 mb-1.5">
                  <span className="inline-block w-2 h-2 rounded-full bg-emerald-400 mr-1.5 align-middle" />
                  Promoção
                  <Tag className="ml-1.5 align-middle">por UN</Tag>
                </label>
                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-gray-400 font-bold pointer-events-none">R$</span>
                    <Input value={promoPriceInput} onChange={e => setPromoPriceInput(formatCurrencyInput(e.target.value))} placeholder="0,00" className="h-11 pl-9 text-base font-bold tabular-nums" />
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      // Desligar à mão limpa a validade
                      if (promoActive) { setPromoStart(''); setPromoEnd(''); }
                      setPromoActive(!promoActive);
                    }}
                    aria-pressed={promoActive}
                    className={`h-11 px-4 rounded-xl text-[13px] font-extrabold border transition-colors whitespace-nowrap ${
                      promoActive
                        ? 'bg-amber-500 text-zinc-900 border-amber-500'
                        : 'bg-zinc-900 text-stone-50 border-zinc-900 hover:bg-zinc-800'
                    }`}
                  >
                    {promoActive ? 'Promoção ativa' : 'Ativar promoção'}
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
                  <div className="mt-3 rounded-xl border border-[#e7e5df] bg-[#f4f3ef] p-3">
                    <p className="text-xs font-extrabold text-zinc-700 mb-2">Validade da oferta <span className="font-semibold text-stone-500">(opcional)</span></p>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs font-semibold text-stone-600">de</span>
                      <Input
                        type="date"
                        value={promoStart}
                        max={promoEnd || undefined}
                        onChange={e => setPromoStart(e.target.value)}
                        aria-label="Início da oferta"
                        className="h-10 w-[150px] bg-white"
                      />
                      <span className="text-xs font-semibold text-stone-600">até</span>
                      <Input
                        type="date"
                        value={promoEnd}
                        min={promoStart || undefined}
                        onChange={e => setPromoEnd(e.target.value)}
                        aria-label="Fim da oferta"
                        className="h-10 w-[150px] bg-white"
                      />
                      {(promoStart || promoEnd) && (
                        <button type="button" onClick={() => { setPromoStart(''); setPromoEnd(''); }} className="text-xs font-semibold text-stone-500 hover:text-red-600">
                          Sem validade
                        </button>
                      )}
                    </div>
                    <p className="text-[11px] text-stone-500 mt-2">
                      {(() => {
                        const today = localToday();
                        if (promoEnd && promoEnd < today) return `Essa data já passou — ao salvar, a oferta fica desligada.`;
                        if (promoStart && promoStart > today) return `Agendada: liga sozinha em ${formatShortDate(promoStart)}${promoEnd ? ` e desliga depois de ${formatShortDate(promoEnd)}` : ''}.`;
                        if (promoEnd) return `Desliga sozinha depois de ${formatShortDate(promoEnd)}. Sai na etiqueta: "Oferta válida${promoStart ? ` de ${formatShortDate(promoStart)}` : ''} até ${formatShortDate(promoEnd)}".`;
                        return 'Sem data: a oferta fica ligada até você desligar.';
                      })()}
                    </p>
                  </div>
                )}
                {promoActive && (
                  <button
                    type="button"
                    onClick={() => setSuperPromo(v => !v)}
                    aria-pressed={superPromo}
                    className={`mt-2 flex items-center gap-2 h-8 px-3 rounded-full text-xs font-extrabold border transition-colors ${
                      superPromo
                        ? 'bg-zinc-900 text-amber-400 border-zinc-900'
                        : 'bg-white text-zinc-700 border-[#d6d3cc] hover:bg-[#f4f3ef]'
                    }`}
                  >
                    {superPromo ? 'Destaque em Ofertas' : 'Destacar em Ofertas'}
                  </button>
                )}
              </div>
            </div>

            {/* ── iFood ── */}
            <div className="mt-4 rounded-2xl border border-[#e7e5df] p-4">
              <div className="flex items-center justify-between gap-3 mb-3 flex-wrap">
                <label className="text-sm font-medium text-gray-700 flex items-center">
                  <span className="w-5 h-5 rounded-sm bg-red-600 text-white text-[8px] font-semibold flex items-center justify-center mr-2">iF</span>
                  Preço iFood
                  <Tag className="ml-1.5 align-middle">por UN</Tag>
                </label>
                <div className="flex rounded-lg border border-[#d6d3cc] overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setIfoodUseDelivery(false)}
                    className={`px-2.5 py-1.5 text-[10px] font-semibold transition-all ${!ifoodUseDelivery ? 'bg-red-600 text-white' : 'bg-white text-gray-500 hover:bg-red-50'}`}
                  >
                    ENTREGA PRÓPRIA · {ifoodBasicPct.toFixed(1).replace('.', ',')}%
                  </button>
                  <button
                    type="button"
                    onClick={() => setIfoodUseDelivery(true)}
                    className={`px-2.5 py-1.5 text-[10px] font-semibold transition-all ${ifoodUseDelivery ? 'bg-red-600 text-white' : 'bg-white text-gray-500 hover:bg-red-50'}`}
                  >
                    ENTREGADOR IFOOD · {ifoodDeliveryPct.toFixed(1).replace('.', ',')}%
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <div className="relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-gray-400 font-bold pointer-events-none">R$</span>
                    <Input value={ifoodPriceInput} onChange={e => setIfoodPriceInput(formatCurrencyInput(e.target.value))} placeholder="0,00" className="h-11 pl-9 text-base font-bold tabular-nums" />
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
                        Você recebe: <span className="font-semibold text-gray-800">{formatCurrency(atual.liquido)}</span>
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
            </>
            )}
          </div>

          </div>
          </div>

        </div>
      </div>

      {/* Barra de ações fixa — z-50 (acima do menu inferior mobile, que é
          md:hidden fixed bottom-0 ... z-40 no Layout.tsx): com z-20 os
          botões Salvar/Cancelar ficavam escondidos atrás do menu no
          celular/APK, sem como salvar ou cancelar a edição. */}
      <div className="fixed bottom-0 left-0 right-0 z-50 bg-white/95 backdrop-blur border-t border-[#e7e5df] px-4 py-3 flex items-center justify-end gap-3 shadow-[0_-4px_16px_rgba(24,24,27,0.06)] pb-safe md:left-auto md:right-6 md:bottom-5 md:rounded-2xl md:border md:pl-5 md:pr-3 md:py-2.5 md:shadow-[0_10px_30px_rgba(24,24,27,0.14)]">
        {buyPrice > 0 && sellPrice > 0 && (
          <span className="hidden sm:inline mr-auto md:mr-2 text-[13px] font-bold text-stone-600 tabular-nums">
            Venda {formatCurrency(sellPrice)} · lucro{' '}
            <span className={sellPrice - buyPrice >= 0 ? 'text-green-700' : 'text-red-700'}>
              {formatCurrency(sellPrice - buyPrice)}
            </span>
          </span>
        )}
        <Button
          type="button"
          variant="outline"
          onClick={() => closeOrNavigate()}
          className="h-11 px-5 text-sm"
        >
          Cancelar
        </Button>
        <Button
          type="button"
          onClick={handleSave}
          disabled={isUploadingImage || isSaving || (isEdit && !formReady)}
          className="h-11 px-6 text-sm font-extrabold"
        >
          {isSaving ? 'Salvando...' : (isEdit && !formReady) ? 'Carregando...' : 'Salvar produto'}
        </Button>
      </div>

      {existingProduct && (
        <QuickPriceModal
          product={existingProduct}
          isOpen={showQuickPriceModal}
          onClose={() => setShowQuickPriceModal(false)}
          onSaved={(updated) => {
            setBuyPriceInput(updated.buyPrice > 0 ? updated.buyPrice.toFixed(2).replace('.', ',') : '');
            setSellPriceInput(updated.sellPrice > 0 ? updated.sellPrice.toFixed(2).replace('.', ',') : '');
            setPromoPriceInput(updated.promoPrice && updated.promoPrice > 0 ? updated.promoPrice.toFixed(2).replace('.', ',') : '');
            setPromoActive(!!updated.promoActive);
            setWholesalePriceInput(updated.wholesalePrice && updated.wholesalePrice > 0 ? updated.wholesalePrice.toFixed(2).replace('.', ',') : '');
            setWholesaleMinQtyInput(updated.wholesaleMinQty && updated.wholesaleMinQty > 0 ? String(updated.wholesaleMinQty) : '');
            setAtacarejoPriceInput(updated.atacarejoPrice && updated.atacarejoPrice > 0 ? updated.atacarejoPrice.toFixed(2).replace('.', ',') : '');
            setAtacarejoMinQtyInput(updated.atacarejoMinQty && updated.atacarejoMinQty > 0 ? String(updated.atacarejoMinQty) : '');
            setBoxPriceInput(updated.boxPrice && updated.boxPrice > 0 ? updated.boxPrice.toFixed(2).replace('.', ',') : '');
            setIfoodPriceInput(updated.ifoodPrice && updated.ifoodPrice > 0 ? updated.ifoodPrice.toFixed(2).replace('.', ',') : '');
          }}
        />
      )}
    </div>
  );
}
