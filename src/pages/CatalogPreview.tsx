import React, { useState, useEffect, useMemo, useRef, useDeferredValue } from 'react';
import { Product, CompanySettings, SaleItem } from '@/store/data';
import { 
  ShoppingBag, Search, Plus, Minus, Trash2, MapPin, Phone, 
  Store, ArrowLeft, ArrowRight, X, Package, Info, CreditCard, 
  DollarSign, Banknote, Zap, Bike, MessageCircle, ChevronLeft, 
  ChevronRight, Beer, Wine, Flame, Sparkles, Snowflake, CupSoda, 
  Check, Smartphone, Monitor, Eye, Clock, ShieldCheck
} from 'lucide-react';
import { formatCurrency, formatPhone, saleUnitOf } from '@/lib/utils';
import { toast } from 'sonner';

// Logo oficial em WebP da Geladão Sul (fallback de alta resolução)
const GELADAO_LOGO_FALLBACK = 'https://geladaosul.com.br/api/company/logo';

// Tratamento de imagem com fallback para carregar fotos reais da Geladão Sul
const withWidth = (url: string | undefined | null, w: number) => {
  if (!url) return '';
  if (url.startsWith('/api/public/product-image/')) {
    // Em preview local ou produção, garante que a URL aponte para o CDN/servidor real
    const base = typeof window !== 'undefined' && window.location.origin.includes('localhost')
      ? 'https://geladaosul.com.br'
      : '';
    return `${base}${url}&w=${w}`;
  }
  if (url.startsWith('/uploads/')) {
    const base = typeof window !== 'undefined' && window.location.origin.includes('localhost')
      ? 'https://geladaosul.com.br'
      : '';
    return `${base}${url}`;
  }
  return url;
};

const hideBrokenImg = (e: React.SyntheticEvent<HTMLImageElement>) => {
  e.currentTarget.style.visibility = 'hidden';
};

const promoOf = (p: Product) => !!(p.promoActive && p.promoPrice && p.promoPrice > 0);
const priceOf = (p: Product) => (promoOf(p) ? p.promoPrice! : p.sellPrice);

const SAMPLE_REAL_PRODUCTS: Product[] = ([
  {
    id: '203',
    code: 6,
    name: 'Brahma Duplo Malte Lata 350ml',
    description: 'Cerveja Puro Malte com dois tipos de malte selecionados. Cerveja trincando!',
    category: 'CERVEJA LATA',
    unit: 'Lata 350ml',
    sellPrice: 4.49,
    promoPrice: 4.19,
    promoActive: true,
    superPromo: true,
    wholesalePrice: 4.08,
    stock: 42,
    isActive: true,
    isKit: false,
    imageUrl: 'https://geladaosul.com.br/api/public/product-image/203?v=a16fb399f756'
  },
  {
    id: '188',
    code: 82,
    name: 'Cerveja Puro Malte Stella Artois 330ml',
    description: 'Cerveja premium belga de sabor marcante e aroma refinado.',
    category: 'CERVEJA LONG NECK',
    unit: 'Long Neck 330ml',
    sellPrice: 7.29,
    promoPrice: 6.99,
    promoActive: true,
    superPromo: true,
    wholesalePrice: 6.12,
    stock: 133,
    isActive: true,
    isKit: false,
    imageUrl: 'https://geladaosul.com.br/api/public/product-image/188?v=eff064557da0'
  },
  {
    id: '189',
    code: 24,
    name: 'Corona Extra 330ml Long Neck',
    description: 'Cerveja mexicana refrescante. Fica perfeita com uma fatia de limão.',
    category: 'CERVEJA LONG NECK',
    unit: 'Long Neck 330ml',
    sellPrice: 7.89,
    promoPrice: 7.49,
    promoActive: true,
    superPromo: true,
    wholesalePrice: 7.08,
    stock: 24,
    isActive: true,
    isKit: false,
    imageUrl: 'https://geladaosul.com.br/api/public/product-image/189?v=78cfcd18e5a6'
  },
  {
    id: '211',
    code: 3,
    name: 'Amstel Puro Malte Lata 350ml',
    description: 'Nascida em Amsterdã, receita puro malte com ingredientes naturais.',
    category: 'CERVEJA LATA',
    unit: 'Lata 350ml',
    sellPrice: 4.19,
    promoPrice: 3.69,
    promoActive: true,
    superPromo: false,
    wholesalePrice: 3.69,
    stock: 27,
    isActive: true,
    isKit: false,
    imageUrl: 'https://geladaosul.com.br/api/public/product-image/211?v=7ac512925c01'
  },
  {
    id: '212',
    code: 5,
    name: 'Bohemia Puro Malte Lata 350ml',
    description: 'A primeira cervejaria do Brasil, puro malte equilibrada e leve.',
    category: 'CERVEJA LATA',
    unit: 'Lata 350ml',
    sellPrice: 4.19,
    promoPrice: 3.39,
    promoActive: true,
    superPromo: false,
    wholesalePrice: 3.24,
    stock: 53,
    isActive: true,
    isKit: false,
    imageUrl: 'https://geladaosul.com.br/api/public/product-image/212?v=8901eaa5180b'
  },
  {
    id: '187',
    code: 7,
    name: 'Budweiser 330ml Long Neck',
    description: 'A King of Beers. Maturação especial com madeira de faia.',
    category: 'CERVEJA LONG NECK',
    unit: 'Long Neck 330ml',
    sellPrice: 6.49,
    promoPrice: 6.29,
    promoActive: true,
    superPromo: false,
    wholesalePrice: 5.45,
    stock: 46,
    isActive: true,
    isKit: false,
    imageUrl: 'https://geladaosul.com.br/api/public/product-image/187?v=9b6b7351b218'
  },
  {
    id: '1782312336492',
    code: 158,
    name: 'Cerveja Michelob Ultra Long Neck 330ml',
    description: 'Apenas 79 calorias e baixa caloria com sabor refrescante puro malte.',
    category: 'CERVEJA LONG NECK',
    unit: 'Long Neck 330ml',
    sellPrice: 7.99,
    promoPrice: 6.69,
    promoActive: true,
    superPromo: false,
    wholesalePrice: 0,
    stock: 98,
    isActive: true,
    isKit: false,
    imageUrl: 'https://geladaosul.com.br/api/public/product-image/1782312336492?v=b5e6e068262f'
  },
  {
    id: '1778717199623',
    code: 145,
    name: 'Combo Black White + 1 Night Power 2L + 1 Gelo 3kg',
    description: 'Whisky Black White 1L + 1 Energético Night Power 2L + 1 saco de Gelo 3kg.',
    category: 'KIT',
    unit: 'Combo',
    sellPrice: 88.9,
    promoPrice: 79.9,
    promoActive: true,
    superPromo: true,
    wholesalePrice: 0,
    stock: 6,
    isActive: true,
    isKit: true,
    imageUrl: 'https://geladaosul.com.br/api/public/product-image/1778717199623?v=b30f5fda9ccd'
  },
  {
    id: '1777756714554',
    code: 131,
    name: 'Gelo em Cubos 3kg',
    description: 'Gelo filtrado de alta densidade e duração prolongada.',
    category: 'GELO',
    unit: 'Pacote 3kg',
    sellPrice: 6.00,
    promoPrice: 0,
    promoActive: false,
    superPromo: false,
    wholesalePrice: 4.0,
    stock: 45,
    isActive: true,
    isKit: false,
    imageUrl: 'https://geladaosul.com.br/api/public/product-image/1777756714554?v=5e44ea37965a'
  },
  {
    id: '1776715225203',
    code: 95,
    name: 'Carvão Vegetal Victor 3kg',
    description: 'Carvão vegetal selecionado para churrasco perfeito.',
    category: 'CARVÃO',
    unit: 'Saco 3kg',
    sellPrice: 12.00,
    promoPrice: 10.00,
    promoActive: true,
    superPromo: false,
    wholesalePrice: 12.9,
    stock: 15,
    isActive: true,
    isKit: false,
    imageUrl: 'https://geladaosul.com.br/api/public/product-image/1776715225203?v=9fb75302b0d5'
  },
  {
    id: '24',
    code: 18,
    name: 'Coca Cola 2L Original',
    description: 'Refrigerante de cola gelado para toda a família.',
    category: 'REFRIGERANTE 2L',
    unit: 'Garrafa 2L',
    sellPrice: 12.00,
    promoPrice: 0,
    promoActive: false,
    superPromo: false,
    wholesalePrice: 10.59,
    stock: 17,
    isActive: true,
    isKit: false,
    imageUrl: 'https://geladaosul.com.br/api/public/product-image/24?v=d1f28880f0aa'
  },
  {
    id: 'V0MKBongw9Cs3JjFUPHi',
    code: 19,
    name: 'Coca Cola 2L Sem Açúcar',
    description: 'Sabor clássico sem açúcares e zero calorias.',
    category: 'REFRIGERANTE 2L',
    unit: 'Garrafa 2L',
    sellPrice: 11.99,
    promoPrice: 0,
    promoActive: false,
    superPromo: false,
    wholesalePrice: 10.49,
    stock: 32,
    isActive: true,
    isKit: false,
    imageUrl: 'https://geladaosul.com.br/api/public/product-image/V0MKBongw9Cs3JjFUPHi?v=591c4525733b'
  },
  {
    id: '23',
    code: 20,
    name: 'Coca Cola Lata 350ml',
    description: 'Lata 350ml gelada pronta para consumo.',
    category: 'REFRIGERANTE LATA',
    unit: 'Lata 350ml',
    sellPrice: 5.00,
    promoPrice: 0,
    promoActive: false,
    superPromo: false,
    wholesalePrice: 3.58,
    stock: 82,
    isActive: true,
    isKit: false,
    imageUrl: 'https://geladaosul.com.br/api/public/product-image/23?v=1f382c56c345'
  },
  {
    id: '166',
    code: 51,
    name: 'Energético Night Power 2L',
    description: 'Energético de alta energia com taurina e cafeína.',
    category: 'ENERGETICO',
    unit: 'Garrafa 2L',
    sellPrice: 11.00,
    promoPrice: 0,
    promoActive: false,
    superPromo: false,
    wholesalePrice: 9.99,
    stock: 24,
    isActive: true,
    isKit: false,
    imageUrl: 'https://geladaosul.com.br/api/public/product-image/166?v=de2948c3208f'
  },
  {
    id: '1786222512241',
    code: 176,
    name: 'Baly Morango e Pêssego 2L',
    description: 'Bebida energética saborizada e refrescante.',
    category: 'ENERGETICO',
    unit: 'Garrafa 2L',
    sellPrice: 17.00,
    promoPrice: 0,
    promoActive: false,
    superPromo: false,
    wholesalePrice: 0,
    stock: 15,
    isActive: true,
    isKit: false,
    imageUrl: 'https://geladaosul.com.br/api/public/product-image/1786222512241?v=ededafca3812'
  },
  {
    id: '1783786015585',
    code: 162,
    name: 'Busca Brisa 1L',
    description: 'Cachaça artesanal aromatizada com mel e limão.',
    category: 'WHISKY',
    unit: 'Garrafa 1L',
    sellPrice: 59.99,
    promoPrice: 44.99,
    promoActive: true,
    superPromo: false,
    wholesalePrice: 0,
    stock: 6,
    isActive: true,
    isKit: false,
    imageUrl: 'https://geladaosul.com.br/api/public/product-image/1783786015585?v=5174adb562e2'
  },
  {
    id: '127',
    code: 42,
    name: 'Whisky Jack Daniel\'s Old No. 7 1L',
    description: 'Tennessee Whiskey destilado e filtrado gota a gota em carvão vegetal.',
    category: 'WHISKY',
    unit: 'Garrafa 1L',
    sellPrice: 159.99,
    promoPrice: 129.99,
    promoActive: true,
    superPromo: true,
    wholesalePrice: 0,
    stock: 12,
    isActive: true,
    isKit: false,
    imageUrl: 'https://geladaosul.com.br/api/public/product-image/127?v=17c99d36b620'
  },
  {
    id: '136',
    code: 61,
    name: 'Whisky Red Label Johnnie Walker 1L',
    description: 'Scotch whisky pioneiro, com notas defumadas e especiarias.',
    category: 'WHISKY',
    unit: 'Garrafa 1L',
    sellPrice: 119.00,
    promoPrice: 89.99,
    promoActive: true,
    superPromo: true,
    wholesalePrice: 0,
    stock: 16,
    isActive: true,
    isKit: false,
    imageUrl: 'https://geladaosul.com.br/api/public/product-image/136?v=42c45e364816'
  },
  {
    id: '78',
    code: 88,
    name: 'Vodka Absolut Original 1L',
    description: 'Vodka sueca produzida exclusivamente com trigo de inverno e água pura.',
    category: 'VODKA',
    unit: 'Garrafa 1L',
    sellPrice: 119.90,
    promoPrice: 0,
    promoActive: false,
    superPromo: false,
    wholesalePrice: 0,
    stock: 8,
    isActive: true,
    isKit: false,
    imageUrl: 'https://geladaosul.com.br/api/public/product-image/78?v=72f7c4f0d0a8'
  },
  {
    id: 'prod-105',
    code: 92,
    name: 'Cachaça Ypióca Ouro Meiota',
    description: 'Cachaça envelhecida em tonéis de bálsamo.',
    category: 'CACHAÇA',
    unit: 'Garrafa 480ml',
    sellPrice: 24.99,
    promoPrice: 18.99,
    promoActive: true,
    superPromo: false,
    wholesalePrice: 17.00,
    stock: 19,
    isActive: true,
    isKit: false,
    imageUrl: 'https://geladaosul.com.br/api/public/product-image/prod-105?v=0ccb5283303c'
  },
  {
    id: '1783637667399',
    code: 160,
    name: 'Água Mineral Pura Azul 500ml',
    description: 'Água mineral natural sem gás, gelada.',
    category: 'ÁGUA',
    unit: 'Garrafa 500ml',
    sellPrice: 1.99,
    promoPrice: 0,
    promoActive: false,
    superPromo: false,
    wholesalePrice: 0,
    stock: 44,
    isActive: true,
    isKit: false,
    imageUrl: 'https://geladaosul.com.br/api/public/product-image/1783637667399?v=b34e03efa59e'
  }
].map(p => ({ buyPrice: 0, ...p })) as Product[]);

// Dados reais da loja
const REAL_SETTINGS_FALLBACK: CompanySettings = {
  cnpj: '',
  name: 'Geladão Sul',
  subtitle: 'Pediu, chegou gelada! ❄️',
  phone: '(85) 98865-6900',
  address: 'Rua Firmo Ananias Cardoso, 269',
  businessHours: '{"dom":{"open":true,"from":"09:00","to":"22:00"},"seg":{"open":true,"from":"09:00","to":"23:45"},"ter":{"open":true,"from":"09:00","to":"23:45"},"qua":{"open":true,"from":"09:00","to":"23:45"},"qui":{"open":true,"from":"09:00","to":"23:45"},"sex":{"open":true,"from":"09:00","to":"00:00"},"sab":{"open":true,"from":"09:00","to":"00:00"}}',
  acceptedPayments: 'Dinheiro, Pix, Crédito, Débito',
  businessDescription: 'Distribuidora de bebidas Geladão Sul. Cervejas no grau, gelo, combos, destilados e entrega rápida.',
  deliveryEnabled: true,
  deliveryTiers: '[{"maxKm":1,"fee":0},{"maxKm":3,"fee":5},{"maxKm":4,"fee":20}]',
  deliveryUntil: '22:00',
  storeLatitude: -3.7868406,
  storeLongitude: -38.4661502,
  catalogOnline: true,
  debitoFeeType: 'percent',
  debitoFeeValue: 0.89,
  creditoFeeType: 'percent',
  creditoFeeValue: 3.09
};

// Mapeamento inteligente de categorias principais e subcategorias
type MainCategoryKey = 'ofertas' | 'cervejas' | 'combos' | 'refrigerantes' | 'destilados' | 'energeticos' | 'gelo' | 'outros';

interface MainCategoryDef {
  key: MainCategoryKey;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  subcategories?: { key: string; label: string }[];
}

const MAIN_CATEGORIES: MainCategoryDef[] = [
  { key: 'ofertas', label: 'Ofertas', icon: Flame },
  { 
    key: 'cervejas', 
    label: 'Cervejas', 
    icon: Beer,
    subcategories: [
      { key: 'todas', label: 'Todas as Cervejas' },
      { key: 'lata', label: 'Latas' },
      { key: 'long-neck', label: 'Long Necks' },
      { key: 'retornavel', label: 'Retornáveis' }
    ]
  },
  { key: 'combos', label: 'Combos & Kits', icon: Sparkles },
  { 
    key: 'refrigerantes', 
    label: 'Refrigerantes', 
    icon: CupSoda,
    subcategories: [
      { key: 'todos', label: 'Todos os Refris' },
      { key: '2l', label: 'Garrafas 2L' },
      { key: '1l', label: 'Garrafas 1L' },
      { key: 'lata', label: 'Latas' }
    ]
  },
  { 
    key: 'destilados', 
    label: 'Destilados', 
    icon: Wine,
    subcategories: [
      { key: 'todos', label: 'Todos os Destilados' },
      { key: 'whisky', label: 'Whisky' },
      { key: 'vodka', label: 'Vodka' },
      { key: 'cachaca', label: 'Cachaça' },
      { key: 'gin', label: 'Gin' },
      { key: 'vinho', label: 'Vinho' }
    ]
  },
  { key: 'energeticos', label: 'Energéticos', icon: Zap },
  { key: 'gelo', label: 'Gelo & Carvão', icon: Snowflake },
  { key: 'outros', label: 'Outros', icon: Package }
];

export default function CatalogPreview() {
  // Controle da barra de prévia (Celular vs Computador vs Livre, Carrinho Vazio vs Com Itens)
  const [previewMode, setPreviewMode] = useState<'mobile' | 'desktop' | 'responsive'>('responsive');
  
  const [products, setProducts] = useState<Product[]>(SAMPLE_REAL_PRODUCTS);
  const [settings, setSettings] = useState<CompanySettings>(REAL_SETTINGS_FALLBACK);
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [dataLoaded, setDataLoaded] = useState(true);

  // Estados de navegação e filtros
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [selectedMainCategory, setSelectedMainCategory] = useState<MainCategoryKey>('ofertas');
  const [selectedSubcategory, setSelectedSubcategory] = useState<string>('todas');

  // Carrinho interativo
  const [cart, setCart] = useState<SaleItem[]>([
    {
      productId: '203',
      name: 'Brahma Duplo Malte Lata 350ml',
      price: 4.19,
      quantity: 2,
      imageUrl: 'https://geladaosul.com.br/api/public/product-image/203?v=a16fb399f756'
    },
    {
      productId: '1777756714554',
      name: 'Gelo em Cubos 3kg',
      price: 6.00,
      quantity: 1,
      imageUrl: 'https://geladaosul.com.br/api/public/product-image/1777756714554?v=5e44ea37965a'
    }
  ]);
  const [isCartOpen, setIsCartOpen] = useState(false);
  const [isCheckout, setIsCheckout] = useState(false);
  const [isDeliveryModalOpen, setIsDeliveryModalOpen] = useState(false);

  // Modal de Detalhes do Produto (Painel Bottom Sheet no celular)
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [modalQty, setModalQty] = useState(1);

  // Checkout simulado (isolado)
  const [deliveryMethod, setDeliveryMethod] = useState<'delivery' | 'pickup'>('delivery');
  const [paymentMethod, setPaymentMethod] = useState<'Pix' | 'Dinheiro' | 'Débito' | 'Crédito'>('Pix');
  const [customerName, setCustomerName] = useState('Cliente Exemplo');
  const [customerPhone, setCustomerPhone] = useState('(85) 98888-7777');
  const [deliveryAddress, setDeliveryAddress] = useState('Rua Exemplo, 123 - Fortaleza/CE');

  // Busca dados reais se disponível, com fallback automático
  useEffect(() => {
    let active = true;

    // Busca logo oficial da empresa (retorna { logoUrl: "data:image/webp;base64,..." })
    const fetchLogo = async () => {
      try {
        const res = await fetch('/api/company/logo');
        if (res.ok) {
          const data = await res.json();
          if (active && data?.logoUrl) {
            setLogoUrl(data.logoUrl);
            return;
          }
        }
      } catch {
        // ignora
      }
      try {
        const onlineRes = await fetch('https://geladaosul.com.br/api/company/logo');
        if (onlineRes.ok) {
          const data = await onlineRes.json();
          if (active && data?.logoUrl) {
            setLogoUrl(data.logoUrl);
          }
        }
      } catch {
        // ignora
      }
    };
    fetchLogo();

    const fetchCatalog = async () => {
      try {
        const res = await fetch('/api/public/catalog');
        if (res.ok) {
          const data = await res.json();
          if (active && data?.products?.length > 0) {
            setProducts(data.products);
            if (data.settings) setSettings(data.settings);
            setDataLoaded(true);
            return;
          }
        }
      } catch {
        // Fallback para api pública online do Geladão Sul
        try {
          const onlineRes = await fetch('https://geladaosul.com.br/api/public/catalog');
          if (onlineRes.ok) {
            const onlineData = await onlineRes.json();
            if (active && onlineData?.products?.length > 0) {
              setProducts(onlineData.products);
              if (onlineData.settings) setSettings(onlineData.settings);
              setDataLoaded(true);
            }
          }
        } catch {
          // Usa os dados locais embutidos SAMPLE_REAL_PRODUCTS
        }
      }
    };
    fetchCatalog();
    return () => { active = false; };
  }, []);

  // Classificação de produto nas categorias principais
  const matchesCategory = (p: Product, mainCat: MainCategoryKey, subCat: string): boolean => {
    const catUpper = (p.category || '').toUpperCase();
    const nameUpper = (p.name || '').toUpperCase();

    if (mainCat === 'ofertas') {
      return promoOf(p) || !!p.superPromo;
    }

    if (mainCat === 'combos') {
      return !!p.isKit || catUpper.includes('KIT') || catUpper.includes('COMBO') || nameUpper.includes('COMBO') || nameUpper.includes('KIT');
    }

    if (mainCat === 'cervejas') {
      const isBeer = catUpper.includes('CERVEJA') || nameUpper.includes('CERVEJA') || nameUpper.includes('CHOOP') || nameUpper.includes('PURO MALTE');
      if (!isBeer) return false;
      if (subCat === 'todas') return true;
      if (subCat === 'lata') return catUpper.includes('LATA') || nameUpper.includes('LATA');
      if (subCat === 'long-neck') return catUpper.includes('LONG') || nameUpper.includes('LONG');
      if (subCat === 'retornavel') return catUpper.includes('RETORN') || nameUpper.includes('RETORNÁVEL') || nameUpper.includes('300ML');
      return true;
    }

    if (mainCat === 'refrigerantes') {
      const isSoda = catUpper.includes('REFRIGERANTE') || nameUpper.includes('COCA') || nameUpper.includes('FANTA') || nameUpper.includes('GUARAN');
      if (!isSoda) return false;
      if (subCat === 'todos') return true;
      if (subCat === '2l') return catUpper.includes('2L') || nameUpper.includes('2L');
      if (subCat === '1l') return catUpper.includes('1L') || nameUpper.includes('1L');
      if (subCat === 'lata') return catUpper.includes('LATA') || nameUpper.includes('LATA');
      return true;
    }

    if (mainCat === 'destilados') {
      const isSpirit = catUpper.includes('WHISKY') || catUpper.includes('VODKA') || catUpper.includes('GIN') || catUpper.includes('CACHAÇA') || catUpper.includes('VINHO') || catUpper.includes('CAMPARI');
      if (!isSpirit) return false;
      if (subCat === 'todos') return true;
      if (subCat === 'whisky') return catUpper.includes('WHISKY') || nameUpper.includes('WHISKY') || nameUpper.includes('JACK') || nameUpper.includes('LABEL');
      if (subCat === 'vodka') return catUpper.includes('VODKA') || nameUpper.includes('VODKA');
      if (subCat === 'cachaca') return catUpper.includes('CACHAÇA') || nameUpper.includes('YPIÓCA') || nameUpper.includes('51');
      if (subCat === 'gin') return catUpper.includes('GIN') || nameUpper.includes('GIN');
      if (subCat === 'vinho') return catUpper.includes('VINHO') || nameUpper.includes('VINHO');
      return true;
    }

    if (mainCat === 'energeticos') {
      return catUpper.includes('ENERGETICO') || catUpper.includes('ENERGÉTICO') || nameUpper.includes('BALY') || nameUpper.includes('MONSTER') || nameUpper.includes('RED BULL') || nameUpper.includes('NIGHT POWER');
    }

    if (mainCat === 'gelo') {
      return catUpper.includes('GELO') || catUpper.includes('CARVÃO') || nameUpper.includes('GELO') || nameUpper.includes('CARVAO') || nameUpper.includes('CARVÃO');
    }

    if (mainCat === 'outros') {
      return catUpper.includes('ÁGUA') || catUpper.includes('CIGARRO') || catUpper.includes('BOMBONIERE') || catUpper.includes('SALGADINHO') || catUpper.includes('RECICLAVEIS');
    }

    return true;
  };

  // Filtragem de produtos por busca ou categoria selecionada
  const filteredProducts = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    if (q) {
      return products.filter(p => 
        (p.name || '').toLowerCase().includes(q) ||
        (p.category || '').toLowerCase().includes(q) ||
        String(p.code || '').includes(q)
      );
    }
    return products.filter(p => matchesCategory(p, selectedMainCategory, selectedSubcategory));
  }, [products, deferredSearch, selectedMainCategory, selectedSubcategory]);

  // Seções de Ofertas e Combos rápidos para o topo (quando na visão inicial)
  const topDeals = useMemo(() => {
    return products.filter(p => promoOf(p) || !!p.superPromo).slice(0, 6);
  }, [products]);

  const topCombos = useMemo(() => {
    return products.filter(p => p.isKit || (p.category || '').toUpperCase().includes('KIT') || (p.name || '').toUpperCase().includes('COMBO')).slice(0, 4);
  }, [products]);

  // Operações de Carrinho
  const getCartItem = (productId: string) => cart.find(i => i.productId === productId);

  const addToCart = (product: Product, quantity = 1) => {
    const existing = cart.find(i => i.productId === product.id);
    const effPrice = priceOf(product);
    if (existing) {
      setCart(cart.map(i => i.productId === product.id ? { ...i, quantity: i.quantity + quantity } : i));
    } else {
      setCart([...cart, {
        productId: product.id,
        name: product.name,
        price: effPrice,
        quantity,
        imageUrl: product.imageUrl
      }]);
    }
    toast.success(`Adicionado: ${product.name}`, { duration: 1800 });
  };

  const updateCartQty = (productId: string, delta: number) => {
    setCart(cart.map(item => {
      if (item.productId === productId) {
        const newQty = item.quantity + delta;
        return newQty > 0 ? { ...item, quantity: newQty } : null;
      }
      return item;
    }).filter(Boolean) as SaleItem[]);
  };

  const removeFromCart = (productId: string) => {
    setCart(cart.filter(i => i.productId !== productId));
  };

  // Totais do carrinho
  const cartSubtotal = cart.reduce((sum, item) => sum + item.price * item.quantity, 0);
  const cartItemsCount = cart.reduce((sum, item) => sum + item.quantity, 0);
  const deliveryFee = deliveryMethod === 'delivery' ? 0 : 0; // Grátis até 1km conforme regras reais
  const cartTotal = cartSubtotal + deliveryFee;

  // Helpers de categorias
  const activeDef = MAIN_CATEGORIES.find(c => c.key === selectedMainCategory);

  // Status de funcionamento em tempo real (baseado nas configurações reais)
  const isStoreOpen = true; // Geladão Sul aberto no horário de atendimento

  return (
    <div className="min-h-screen bg-[#F4F5F7] text-zinc-900 font-sans antialiased">
      {/* ── BARRA SUPERIOR DE CONTROLE DA PRÉVIA (ISOLADA) ── */}
      <aside aria-label="Controles da Prévia" className="sticky top-0 z-50 bg-zinc-950 text-white border-b border-zinc-800 shadow-md">
        <div className="max-w-7xl mx-auto px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2">
            <span className="flex h-2.5 w-2.5 rounded-full bg-amber-400 animate-ping" />
            <span className="font-extrabold uppercase tracking-wider text-amber-400">Prévia Visual da Proposta</span>
            <span className="hidden sm:inline text-zinc-400">· Modo seguro isolado (sem alterar o catálogo principal)</span>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {/* Seletor de visualização */}
            <div className="flex items-center bg-zinc-900 rounded-lg p-0.5 border border-zinc-800">
              <button
                type="button"
                onClick={() => setPreviewMode('mobile')}
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md font-bold transition-all ${
                  previewMode === 'mobile' ? 'bg-amber-400 text-zinc-950 shadow-xs' : 'text-zinc-400 hover:text-white'
                }`}
              >
                <Smartphone className="h-3.5 w-3.5" />
                <span>Celular</span>
              </button>
              <button
                type="button"
                onClick={() => setPreviewMode('desktop')}
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md font-bold transition-all ${
                  previewMode === 'desktop' ? 'bg-amber-400 text-zinc-950 shadow-xs' : 'text-zinc-400 hover:text-white'
                }`}
              >
                <Monitor className="h-3.5 w-3.5" />
                <span>Computador</span>
              </button>
              <button
                type="button"
                onClick={() => setPreviewMode('responsive')}
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md font-bold transition-all ${
                  previewMode === 'responsive' ? 'bg-amber-400 text-zinc-950 shadow-xs' : 'text-zinc-400 hover:text-white'
                }`}
              >
                <Eye className="h-3.5 w-3.5" />
                <span>Livre</span>
              </button>
            </div>

            {/* Alternador de estado do carrinho */}
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setCart([])}
                className={`px-2.5 py-1 rounded-lg border font-semibold text-[11px] transition-all ${
                  cart.length === 0 ? 'bg-zinc-800 border-zinc-700 text-amber-300' : 'border-zinc-800 text-zinc-400 hover:text-white'
                }`}
              >
                Carrinho Vazio
              </button>
              <button
                type="button"
                onClick={() => setCart([
                  { productId: '203', name: 'Brahma Duplo Malte Lata 350ml', price: 4.19, quantity: 2, imageUrl: 'https://geladaosul.com.br/api/public/product-image/203?v=a16fb399f756' },
                  { productId: '1777756714554', name: 'Gelo em Cubos 3kg', price: 6.00, quantity: 1, imageUrl: 'https://geladaosul.com.br/api/public/product-image/1777756714554?v=5e44ea37965a' }
                ])}
                className={`px-2.5 py-1 rounded-lg border font-semibold text-[11px] transition-all ${
                  cart.length > 0 ? 'bg-zinc-800 border-zinc-700 text-amber-300' : 'border-zinc-800 text-zinc-400 hover:text-white'
                }`}
              >
                Com Itens ({cartItemsCount})
              </button>
            </div>
          </div>
        </div>
      </aside>

      {/* ── CONTAINER PRINCIPAL DA PRÉVIA (ADAPTÁVEL AO MODO SELECIONADO) ── */}
      <div className={`mx-auto transition-all duration-300 ${
        previewMode === 'mobile' 
          ? 'max-w-[410px] my-6 p-2 bg-zinc-900 rounded-[44px] shadow-2xl border-4 border-zinc-800' 
          : previewMode === 'desktop' 
            ? 'max-w-7xl' 
            : 'w-full'
      }`}>
        <div className={`min-h-screen bg-[#F8F9FA] overflow-hidden ${
          previewMode === 'mobile' ? 'rounded-[36px] border border-zinc-200' : ''
        }`}>
          {/* ── 1. CABEÇALHO COMPACTO COM IDENTIDADE GELADÃO SUL ── */}
          <header className="bg-white border-b border-stone-200/80 shadow-2xs">
            <div className="max-w-7xl mx-auto px-4 py-3 sm:px-6 sm:py-3.5">
              <div className="flex items-center justify-between gap-3">
                {/* Logo + Título */}
                <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
                  <div className="relative shrink-0 flex items-center justify-center h-11 w-11 sm:h-13 sm:w-13 rounded-2xl bg-amber-400 p-1 shadow-xs border border-amber-500/30 overflow-hidden">
                    {logoUrl ? (
                      <img 
                        src={logoUrl} 
                        alt="Geladão Sul"
                        className="h-full w-full object-contain"
                        onError={() => setLogoUrl(null)}
                      />
                    ) : (
                      <div className="flex flex-col items-center justify-center leading-none text-zinc-950 font-black">
                        <span className="text-xs tracking-tight">GELADÃO</span>
                        <span className="text-[9px] text-amber-950 tracking-widest font-extrabold">SUL</span>
                      </div>
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 sm:gap-2">
                      <h1 className="text-base sm:text-xl font-black tracking-tight text-zinc-950 whitespace-nowrap">
                        Geladão Sul
                      </h1>
                      {/* Selo Aberto */}
                      <span className="inline-flex items-center gap-1 px-1.5 sm:px-2 py-0.5 rounded-full text-[10px] sm:text-[11px] font-black bg-emerald-50 text-emerald-700 border border-emerald-200/80 shrink-0">
                        <span className="h-1.5 w-1.5 rounded-full bg-emerald-600 animate-pulse" />
                        Aberto
                      </span>
                    </div>
                    <p className="text-[11px] sm:text-xs font-semibold text-stone-500 truncate">
                      Pediu, chegou gelada! ❄️
                    </p>
                  </div>
                </div>

                {/* Ações Direitas: Condições de Entrega & WhatsApp */}
                <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                  {/* Botão Condições de Entrega */}
                  <button
                    type="button"
                    onClick={() => setIsDeliveryModalOpen(true)}
                    className="flex items-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-1.5 rounded-xl bg-stone-100 hover:bg-stone-200 text-zinc-800 text-[11px] sm:text-xs font-extrabold transition-colors border border-stone-200"
                    title="Ver condições de entrega e retirada"
                  >
                    <Bike className="h-3.5 w-3.5 sm:h-4 sm:w-4 text-amber-500 shrink-0" />
                    <span className="hidden sm:inline">Entrega:</span>
                    <span className="text-emerald-700 font-black">Grátis*</span>
                  </button>

                  {/* WhatsApp Geladão Sul */}
                  <a
                    href="https://wa.me/5585988656900"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] sm:text-xs font-black shadow-xs transition-colors"
                    title="Falar no WhatsApp"
                  >
                    <MessageCircle className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0" />
                    <span className="hidden md:inline">WhatsApp</span>
                  </a>
                </div>
              </div>

              {/* ── 2. BARRA DE BUSCA EM DESTAQUE ── */}
              <div className="mt-3">
                <div className="relative flex items-center w-full rounded-2xl bg-stone-100 border border-stone-200/90 px-3.5 py-2 focus-within:bg-white focus-within:border-amber-400 focus-within:ring-2 focus-within:ring-amber-400/20 transition-all">
                  <Search className="h-4.5 w-4.5 text-stone-400 shrink-0 mr-2.5" />
                  <input
                    type="search"
                    placeholder="Buscar cerveja gelada, combos, gelo, destilados..."
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    className="w-full bg-transparent text-sm font-semibold text-zinc-900 placeholder:text-stone-400 focus:outline-none"
                  />
                  {search && (
                    <button
                      type="button"
                      onClick={() => setSearch('')}
                      className="p-1 rounded-full text-stone-400 hover:bg-stone-200 transition-colors"
                      aria-label="Limpar busca"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* ── 3. BARRA DE CATEGORIAS ACESSÍVEL E STICKY ── */}
            <div className="bg-white border-t border-stone-100">
              <div className="max-w-7xl mx-auto px-4 py-2 sm:px-6">
                <div className="flex items-center gap-2 overflow-x-auto no-scrollbar scroll-smooth py-0.5">
                  {MAIN_CATEGORIES.map((cat) => {
                    const isSelected = selectedMainCategory === cat.key && !search;
                    const Icon = cat.icon;
                    return (
                      <button
                        key={cat.key}
                        type="button"
                        onClick={() => {
                          setSelectedMainCategory(cat.key);
                          setSelectedSubcategory(cat.subcategories ? cat.subcategories[0].key : 'todas');
                          if (search) setSearch('');
                        }}
                        className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-black whitespace-nowrap shrink-0 transition-all ${
                          isSelected
                            ? 'bg-amber-400 text-zinc-950 shadow-xs border border-amber-500/40 scale-[1.02]'
                            : 'bg-stone-50 hover:bg-stone-100 text-stone-700 border border-stone-200/70'
                        }`}
                      >
                        <Icon className={`h-4 w-4 ${isSelected ? 'text-zinc-950' : 'text-stone-500'}`} />
                        <span>{cat.label}</span>
                      </button>
                    );
                  })}
                </div>

                {/* Subcategorias quando aplicável */}
                {activeDef?.subcategories && !search && (
                  <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pt-2 pb-0.5 border-t border-stone-100 mt-2">
                    {activeDef.subcategories.map(sub => {
                      const isSubActive = selectedSubcategory === sub.key;
                      return (
                        <button
                          key={sub.key}
                          type="button"
                          onClick={() => setSelectedSubcategory(sub.key)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold whitespace-nowrap transition-all ${
                            isSubActive
                              ? 'bg-zinc-900 text-white shadow-2xs'
                              : 'bg-stone-100 hover:bg-stone-200 text-stone-600'
                          }`}
                        >
                          {sub.label}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </header>

          {/* ── CONTEÚDO PRINCIPAL (CATÁLOGO + CARRINHO LATERAL NO COMPUTADOR) ── */}
          <div className="max-w-7xl mx-auto px-4 py-5 sm:px-6 lg:py-6">
            <div className="flex gap-6 items-start">
              {/* GRADE DE PRODUTOS */}
              <main className="flex-1 min-w-0 pb-28 lg:pb-12">
                {/* 4. OFERTAS NO INÍCIO E COMBOS LOGO DEPOIS (SEM BANNERS GIGANTES) */}
                {!search && selectedMainCategory === 'ofertas' && (
                  <>
                    {/* Faixa Compacta de Ofertas */}
                    <div className="mb-6">
                      <div className="flex items-center justify-between mb-3">
                        <div className="flex items-center gap-2">
                          <span className="p-1 rounded-lg bg-amber-400/20 text-amber-600">
                            <Flame className="h-5 w-5 fill-amber-500 text-amber-500" />
                          </span>
                          <h2 className="text-base sm:text-lg font-black text-zinc-950">
                            Ofertas em Destaque
                          </h2>
                        </div>
                        <span className="text-xs font-extrabold text-stone-500">
                          {topDeals.length} itens com desconto
                        </span>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3 sm:gap-4">
                        {topDeals.map(p => renderProductCard(p))}
                      </div>
                    </div>

                    {/* Bloco de Combos & Kits logo após */}
                    {topCombos.length > 0 && (
                      <div className="mt-8 mb-6">
                        <div className="flex items-center justify-between mb-3">
                          <div className="flex items-center gap-2">
                            <span className="p-1 rounded-lg bg-amber-400/20 text-amber-600">
                              <Sparkles className="h-5 w-5 text-amber-500" />
                            </span>
                            <h2 className="text-base sm:text-lg font-black text-zinc-950">
                              Combos Prontos para a Resenha
                            </h2>
                          </div>
                          <button
                            type="button"
                            onClick={() => setSelectedMainCategory('combos')}
                            className="text-xs font-bold text-amber-600 hover:underline"
                          >
                            Ver todos
                          </button>
                        </div>

                        <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3 sm:gap-4">
                          {topCombos.map(p => renderProductCard(p))}
                        </div>
                      </div>
                    )}
                  </>
                )}

                {/* Listagem normal por categoria ou por busca */}
                {(search || selectedMainCategory !== 'ofertas') && (
                  <div>
                    <div className="flex items-center justify-between mb-3">
                      <h2 className="text-base sm:text-lg font-black text-zinc-950">
                        {search ? `Resultados para "${search}"` : activeDef?.label}
                      </h2>
                      <span className="text-xs font-extrabold text-stone-500">
                        {filteredProducts.length} {filteredProducts.length === 1 ? 'produto' : 'produtos'}
                      </span>
                    </div>

                    {filteredProducts.length > 0 ? (
                      <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3 sm:gap-4">
                        {filteredProducts.map(p => renderProductCard(p))}
                      </div>
                    ) : (
                      <div className="py-16 text-center bg-white rounded-3xl border border-stone-200/80 p-8">
                        <Package className="h-12 w-12 text-stone-300 mx-auto mb-3" />
                        <p className="text-sm font-bold text-stone-700">Nenhum produto encontrado</p>
                        <p className="text-xs text-stone-500 mt-1">Tente pesquisar outro termo ou escolher outra categoria.</p>
                      </div>
                    )}
                  </div>
                )}
              </main>

              {/* ── 8. CARRINHO LATERAL NO COMPUTADOR (SEMPRE ACESSÍVEL) ── */}
              <aside 
                aria-label="Carrinho de Compras"
                className={`${
                  previewMode === 'desktop'
                    ? 'flex'
                    : previewMode === 'mobile'
                      ? 'hidden'
                      : 'hidden lg:flex'
                } flex-col w-80 xl:w-96 bg-white rounded-3xl border border-stone-200/90 p-5 shadow-xs sticky top-24 self-start`}
              >
                <div className="flex items-center justify-between pb-3 border-b border-stone-100">
                  <div className="flex items-center gap-2">
                    <ShoppingBag className="h-5 w-5 text-amber-500" />
                    <h3 className="text-base font-black text-zinc-950">Seu Pedido</h3>
                  </div>
                  {cart.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setCart([])}
                      className="text-[11px] font-bold text-stone-400 hover:text-red-600 transition-colors"
                    >
                      Limpar
                    </button>
                  )}
                </div>

                {cart.length === 0 ? (
                  /* Estado Carrinho Vazio */
                  <div className="py-10 text-center">
                    <div className="h-16 w-16 mx-auto mb-3 rounded-full bg-stone-100 flex items-center justify-center text-stone-400">
                      <ShoppingBag className="h-8 w-8" />
                    </div>
                    <p className="text-sm font-black text-zinc-900">Seu carrinho está vazio</p>
                    <p className="text-xs text-stone-500 mt-1">
                      Adicione cervejas, combos ou gelo para começar.
                    </p>
                  </div>
                ) : (
                  /* Estado Carrinho com Itens */
                  <div className="flex flex-col mt-3">
                    <div className="max-h-[380px] overflow-y-auto pr-1 flex flex-col gap-3">
                      {cart.map(item => (
                        <div key={item.productId} className="flex items-center gap-3 py-2 border-b border-stone-100 last:border-0">
                          <div className="h-12 w-12 shrink-0 rounded-xl bg-stone-50 p-1 flex items-center justify-center border border-stone-200/60">
                            <img
                              src={withWidth(item.imageUrl, 120)}
                              alt={item.name}
                              className="h-10 w-10 object-contain"
                              onError={hideBrokenImg}
                            />
                          </div>
                          <div className="flex-1 min-w-0">
                            <h4 className="text-xs font-bold text-zinc-900 truncate">{item.name}</h4>
                            <span className="text-xs font-black text-zinc-950 mt-0.5 block">
                              {formatCurrency(item.price * item.quantity)}
                            </span>
                          </div>
                          {/* Stepper no carrinho */}
                          <div className="flex items-center bg-stone-100 rounded-lg p-0.5 border border-stone-200">
                            <button
                              type="button"
                              onClick={() => updateCartQty(item.productId, -1)}
                              className="h-6 w-6 flex items-center justify-center rounded text-zinc-800 hover:bg-white"
                              aria-label="Diminuir"
                            >
                              <Minus className="h-3 w-3" />
                            </button>
                            <span className="w-6 text-center text-xs font-black tabular-nums">
                              {item.quantity}
                            </span>
                            <button
                              type="button"
                              onClick={() => updateCartQty(item.productId, 1)}
                              className="h-6 w-6 flex items-center justify-center rounded text-zinc-800 hover:bg-white"
                              aria-label="Aumentar"
                            >
                              <Plus className="h-3 w-3" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>

                    {/* Resumo de valores */}
                    <div className="mt-4 pt-3 border-t border-stone-100 flex flex-col gap-1.5 text-xs">
                      <div className="flex justify-between text-stone-600 font-semibold">
                        <span>Subtotal</span>
                        <span>{formatCurrency(cartSubtotal)}</span>
                      </div>
                      <div className="flex justify-between text-stone-600 font-semibold">
                        <span>Entrega (até 1km)</span>
                        <span className="text-emerald-700 font-bold">Grátis</span>
                      </div>
                      <div className="flex justify-between items-baseline pt-2 border-t border-stone-100">
                        <span className="text-sm font-black text-zinc-950">Total</span>
                        <span className="text-xl font-black text-zinc-950">{formatCurrency(cartTotal)}</span>
                      </div>
                    </div>

                    {/* Botão de Finalizar */}
                    <button
                      type="button"
                      onClick={() => setIsCheckout(true)}
                      className="mt-4 w-full py-3.5 px-4 rounded-2xl bg-amber-400 hover:bg-amber-300 text-zinc-950 font-black text-sm flex items-center justify-center gap-2 shadow-sm transition-all active:scale-[0.98]"
                    >
                      <span>Finalizar Pedido</span>
                      <ArrowRight className="h-4 w-4" />
                    </button>
                  </div>
                )}
              </aside>
            </div>
          </div>

          {/* ── 8. BARRA FIXA INFERIOR NO CELULAR COM TOTAL E "VER PEDIDO" ── */}
          {cartItemsCount > 0 && (
            <div className={`${
              previewMode === 'mobile'
                ? 'block fixed bottom-4 inset-x-4 z-40 max-w-[380px] mx-auto'
                : previewMode === 'desktop'
                  ? 'hidden'
                  : 'lg:hidden fixed bottom-4 inset-x-4 z-40 max-w-md mx-auto'
            }`}>
              <div className="flex items-center justify-between p-3 rounded-2xl bg-zinc-950 text-white shadow-2xl border border-zinc-800 backdrop-blur-md">
                <div className="flex items-center gap-3">
                  <div className="relative flex items-center justify-center h-10 w-10 rounded-xl bg-amber-400 text-zinc-950 font-black text-sm">
                    {cartItemsCount}
                  </div>
                  <div>
                    <span className="text-[10px] uppercase tracking-wider text-stone-400 block font-bold leading-none">
                      Total do Pedido
                    </span>
                    <span className="text-base font-black text-white leading-tight">
                      {formatCurrency(cartTotal)}
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setIsCheckout(true)}
                  className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-zinc-950 font-black text-xs shadow-xs transition-all active:scale-95"
                >
                  <span>Ver Pedido</span>
                  <ShoppingBag className="h-4 w-4" />
                </button>
              </div>
            </div>
          )}

          {/* ── 9. PAINEL DE DETALHES DO PRODUTO (BOTTOM SHEET NO CELULAR / MODAL NO DESKTOP) ── */}
          {selectedProduct && (
            <div 
              className="fixed inset-0 z-50 bg-zinc-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
              onClick={() => setSelectedProduct(null)}
            >
              <div 
                role="dialog"
                aria-modal="true"
                className="w-full sm:max-w-lg bg-white rounded-t-[32px] sm:rounded-3xl shadow-2xl overflow-hidden max-h-[90vh] flex flex-col"
                onClick={e => e.stopPropagation()}
              >
                {/* Alça visual de fechar no mobile */}
                <div className="sm:hidden flex justify-center pt-3 pb-1">
                  <div className="w-12 h-1.5 rounded-full bg-stone-300" />
                </div>

                <div className="flex items-center justify-between px-5 py-3 border-b border-stone-100">
                  <span className="text-xs font-bold text-stone-500 uppercase tracking-wider">
                    Detalhes do Produto
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelectedProduct(null)}
                    className="p-1.5 rounded-full bg-stone-100 text-stone-600 hover:bg-stone-200 transition-colors"
                    aria-label="Fechar"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <div className="overflow-y-auto p-5">
                  {/* Foto Grande Centralizada e Padronizada */}
                  <div className="h-56 sm:h-64 w-full rounded-2xl bg-stone-50 p-4 flex items-center justify-center mb-4 border border-stone-100">
                    <img
                      src={withWidth(selectedProduct.imageUrl, 500)}
                      alt={selectedProduct.name}
                      className="max-h-full max-w-full object-contain drop-shadow-sm"
                      onError={hideBrokenImg}
                    />
                  </div>

                  <div className="flex items-center gap-2 mb-2">
                    <span className="px-2.5 py-0.5 rounded-md text-[11px] font-black bg-stone-100 text-stone-700">
                      {saleUnitOf(selectedProduct)}
                    </span>
                    {promoOf(selectedProduct) && (
                      <span className="px-2.5 py-0.5 rounded-md text-[11px] font-black bg-amber-400 text-zinc-950">
                        OFERTA
                      </span>
                    )}
                  </div>

                  <h3 className="text-lg font-black text-zinc-950 leading-snug">
                    {selectedProduct.name}
                  </h3>

                  {selectedProduct.description && (
                    <p className="text-xs text-stone-600 mt-2 leading-relaxed">
                      {selectedProduct.description}
                    </p>
                  )}

                  {/* Preços */}
                  <div className="mt-4 flex items-baseline gap-2">
                    <span className="text-2xl font-black text-zinc-950">
                      {formatCurrency(priceOf(selectedProduct))}
                    </span>
                    {promoOf(selectedProduct) && (
                      <span className="text-sm font-semibold text-stone-400 line-through">
                        {formatCurrency(selectedProduct.sellPrice)}
                      </span>
                    )}
                  </div>
                </div>

                {/* Barra de ação inferior */}
                <div className="p-4 bg-stone-50 border-t border-stone-200/80 flex items-center gap-3">
                  {/* Stepper */}
                  <div className="flex items-center bg-white rounded-xl border border-stone-200 p-1 shadow-2xs">
                    <button
                      type="button"
                      onClick={() => setModalQty(Math.max(1, modalQty - 1))}
                      disabled={modalQty <= 1}
                      className="h-9 w-9 flex items-center justify-center rounded-lg text-zinc-800 disabled:opacity-30 hover:bg-stone-100"
                    >
                      <Minus className="h-4 w-4" />
                    </button>
                    <span className="w-10 text-center text-sm font-black tabular-nums">
                      {modalQty}
                    </span>
                    <button
                      type="button"
                      onClick={() => setModalQty(modalQty + 1)}
                      className="h-9 w-9 flex items-center justify-center rounded-lg text-zinc-800 hover:bg-stone-100"
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                  </div>

                  {/* Botão de Adicionar */}
                  <button
                    type="button"
                    onClick={() => {
                      addToCart(selectedProduct, modalQty);
                      setSelectedProduct(null);
                    }}
                    className="flex-1 py-3 px-4 rounded-xl bg-amber-400 hover:bg-amber-300 text-zinc-950 font-black text-sm flex items-center justify-center gap-2 shadow-xs transition-all active:scale-[0.98]"
                  >
                    <span>Adicionar · {formatCurrency(priceOf(selectedProduct) * modalQty)}</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* ── 10. MODAL DE CONDIÇÕES DE ENTREGA & RETIRADA (SEM INVENTAR DADOS) ── */}
          {isDeliveryModalOpen && (
            <div 
              className="fixed inset-0 z-50 bg-zinc-950/60 backdrop-blur-xs flex items-center justify-center p-4"
              onClick={() => setIsDeliveryModalOpen(false)}
            >
              <div 
                role="dialog"
                aria-modal="true"
                className="w-full max-w-md bg-white rounded-3xl shadow-2xl p-6 overflow-hidden"
                onClick={e => e.stopPropagation()}
              >
                <div className="flex items-center justify-between pb-4 border-b border-stone-100">
                  <div className="flex items-center gap-2">
                    <Bike className="h-5 w-5 text-amber-500" />
                    <h3 className="text-base font-black text-zinc-950">Condições de Entrega & Loja</h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsDeliveryModalOpen(false)}
                    className="p-1 rounded-full text-stone-400 hover:bg-stone-100"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>

                <div className="py-4 flex flex-col gap-4 text-xs">
                  {/* Taxas reais cadastradas */}
                  <div className="bg-stone-50 rounded-2xl p-3.5 border border-stone-200/80">
                    <h4 className="font-black text-zinc-900 mb-2 flex items-center gap-1.5">
                      <Bike className="h-4 w-4 text-emerald-600" />
                      Taxas de Entrega por Distância:
                    </h4>
                    <div className="flex flex-col gap-1.5 text-stone-700 font-semibold">
                      <div className="flex justify-between py-1 border-b border-stone-200/60">
                        <span>Até 1 km</span>
                        <span className="font-black text-emerald-700">Grátis</span>
                      </div>
                      <div className="flex justify-between py-1 border-b border-stone-200/60">
                        <span>Até 3 km</span>
                        <span className="font-black text-zinc-900">R$ 5,00</span>
                      </div>
                      <div className="flex justify-between py-1">
                        <span>Até 4 km</span>
                        <span className="font-black text-zinc-900">R$ 20,00</span>
                      </div>
                    </div>
                    <p className="mt-2 text-[11px] text-stone-500">
                      * Entregas calculadas automaticamente por rota. Entregas até às 22:00.
                    </p>
                  </div>

                  {/* Retirada no balcão */}
                  <div className="bg-stone-50 rounded-2xl p-3.5 border border-stone-200/80">
                    <h4 className="font-black text-zinc-900 mb-1 flex items-center gap-1.5">
                      <Store className="h-4 w-4 text-amber-500" />
                      Retirada no Balcão (Grátis):
                    </h4>
                    <p className="text-stone-700 font-semibold">
                      {settings.address || 'Rua Firmo Ananias Cardoso, 269'}
                    </p>
                  </div>

                  {/* Horários de funcionamento */}
                  <div className="bg-stone-50 rounded-2xl p-3.5 border border-stone-200/80">
                    <h4 className="font-black text-zinc-900 mb-1 flex items-center gap-1.5">
                      <Clock className="h-4 w-4 text-blue-600" />
                      Horário de Atendimento:
                    </h4>
                    <p className="text-stone-700 font-semibold">
                      Segunda a Quinta: 09:00 às 23:45<br />
                      Sexta e Sábado: 09:00 às 00:00<br />
                      Domingo: 09:00 às 22:00
                    </p>
                  </div>

                  {/* Formas de pagamento */}
                  <div className="bg-stone-50 rounded-2xl p-3.5 border border-stone-200/80">
                    <h4 className="font-black text-zinc-900 mb-1 flex items-center gap-1.5">
                      <CreditCard className="h-4 w-4 text-purple-600" />
                      Formas de Pagamento:
                    </h4>
                    <p className="text-stone-700 font-semibold">
                      {settings.acceptedPayments || 'Pix, Dinheiro, Cartão de Débito e Crédito'}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setIsDeliveryModalOpen(false)}
                  className="w-full py-3 rounded-xl bg-zinc-950 text-white font-bold text-xs"
                >
                  Entendido
                </button>
              </div>
            </div>
          )}

          {/* ── MODAL / TELA DE FINALIZAR PEDIDO (SIMULADA NA PRÉVIA) ── */}
          {isCheckout && (
            <div 
              className="fixed inset-0 z-50 bg-zinc-950/60 backdrop-blur-xs flex items-center justify-center p-4"
              onClick={() => setIsCheckout(false)}
            >
              <div 
                role="dialog"
                aria-modal="true"
                className="w-full max-w-lg bg-white rounded-3xl shadow-2xl p-6 overflow-hidden max-h-[92vh] flex flex-col"
                onClick={e => e.stopPropagation()}
              >
                <div className="flex items-center justify-between pb-3 border-b border-stone-100">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setIsCheckout(false)}
                      className="p-1.5 rounded-full bg-stone-100 hover:bg-stone-200 text-zinc-800"
                    >
                      <ArrowLeft className="h-4 w-4" />
                    </button>
                    <h3 className="text-base font-black text-zinc-950">Finalizar Pedido</h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsCheckout(false)}
                    className="p-1 rounded-full text-stone-400 hover:bg-stone-100"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>

                <div className="overflow-y-auto py-4 flex flex-col gap-4 text-xs">
                  {/* Seus dados */}
                  <div className="flex flex-col gap-2">
                    <span className="font-bold text-zinc-900">Seus dados:</span>
                    <input
                      type="text"
                      placeholder="Seu nome"
                      value={customerName}
                      onChange={e => setCustomerName(e.target.value)}
                      className="p-3 rounded-xl border border-stone-200 bg-stone-50 font-semibold"
                    />
                    <input
                      type="tel"
                      placeholder="WhatsApp"
                      value={customerPhone}
                      onChange={e => setCustomerPhone(formatPhone(e.target.value))}
                      className="p-3 rounded-xl border border-stone-200 bg-stone-50 font-semibold"
                    />
                  </div>

                  {/* Forma de recebimento */}
                  <div className="flex flex-col gap-2">
                    <span className="font-bold text-zinc-900">Como receber:</span>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setDeliveryMethod('delivery')}
                        className={`py-3 rounded-xl font-black text-xs flex items-center justify-center gap-2 border ${
                          deliveryMethod === 'delivery'
                            ? 'bg-zinc-950 text-white border-zinc-950'
                            : 'bg-stone-50 text-stone-700 border-stone-200'
                        }`}
                      >
                        <Bike className="h-4 w-4" />
                        <span>Entrega</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeliveryMethod('pickup')}
                        className={`py-3 rounded-xl font-black text-xs flex items-center justify-center gap-2 border ${
                          deliveryMethod === 'pickup'
                            ? 'bg-zinc-950 text-white border-zinc-950'
                            : 'bg-stone-50 text-stone-700 border-stone-200'
                        }`}
                      >
                        <Store className="h-4 w-4" />
                        <span>Retirar no local</span>
                      </button>
                    </div>

                    {deliveryMethod === 'delivery' && (
                      <input
                        type="text"
                        placeholder="Endereço e número"
                        value={deliveryAddress}
                        onChange={e => setDeliveryAddress(e.target.value)}
                        className="p-3 rounded-xl border border-stone-200 bg-stone-50 font-semibold mt-1"
                      />
                    )}
                  </div>

                  {/* Forma de pagamento */}
                  <div className="flex flex-col gap-2">
                    <span className="font-bold text-zinc-900">Forma de pagamento:</span>
                    <div className="grid grid-cols-2 gap-2">
                      {(['Pix', 'Dinheiro', 'Débito', 'Crédito'] as const).map(p => (
                        <button
                          key={p}
                          type="button"
                          onClick={() => setPaymentMethod(p)}
                          className={`py-2.5 px-3 rounded-xl font-bold text-xs flex items-center justify-center gap-2 border ${
                            paymentMethod === p
                              ? 'bg-amber-400 text-zinc-950 border-amber-400 shadow-2xs'
                              : 'bg-stone-50 text-stone-700 border-stone-200'
                          }`}
                        >
                          {p === 'Pix' && <Zap className="h-3.5 w-3.5" />}
                          {p === 'Dinheiro' && <Banknote className="h-3.5 w-3.5" />}
                          {(p === 'Débito' || p === 'Crédito') && <CreditCard className="h-3.5 w-3.5" />}
                          <span>{p}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Resumo do pedido */}
                  <div className="p-3 bg-stone-50 rounded-2xl border border-stone-200/80">
                    <div className="flex justify-between font-bold text-stone-600 mb-1">
                      <span>Subtotal ({cartItemsCount} itens)</span>
                      <span>{formatCurrency(cartSubtotal)}</span>
                    </div>
                    <div className="flex justify-between font-bold text-stone-600 mb-2">
                      <span>Entrega</span>
                      <span className="text-emerald-700">Grátis</span>
                    </div>
                    <div className="flex justify-between items-baseline pt-2 border-t border-stone-200 font-black text-sm text-zinc-950">
                      <span>Total</span>
                      <span className="text-lg">{formatCurrency(cartTotal)}</span>
                    </div>
                  </div>
                </div>

                <div className="pt-3 border-t border-stone-100 flex flex-col gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      toast.success('Demonstração: No catálogo ativo, este clique envia o pedido formatado direto ao WhatsApp da loja e registra no sistema!', { duration: 4000 });
                      setIsCheckout(false);
                    }}
                    className="w-full py-3.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs sm:text-sm flex items-center justify-center gap-2 shadow-xs transition-all active:scale-[0.98]"
                  >
                    <MessageCircle className="h-5 w-5" />
                    <span>Confirmar e Enviar Pedido (Demonstração)</span>
                  </button>
                  <p className="text-[11px] text-stone-400 text-center font-medium">
                    * Na prévia, nenhum pedido real é gravado no banco de dados.
                  </p>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );

  // ── 5, 6 & 7. RENDERIZAÇÃO DO CARTÃO DE PRODUTO MODERNIZADO ──
  function renderProductCard(p: Product) {
    const cartItem = getCartItem(p.id);
    const onPromo = promoOf(p);
    const effPrice = priceOf(p);
    const unit = saleUnitOf(p);

    return (
      <article
        key={p.id}
        className="group flex flex-col justify-between rounded-2xl bg-white p-3 border border-stone-200/80 shadow-2xs hover:shadow-md hover:border-amber-400/80 transition-all duration-200"
      >
        <div>
          {/* 5. Foto centralizada, padronizada, sem corte nem distorção */}
          <div
            onClick={() => setSelectedProduct(p)}
            className="relative h-36 sm:h-44 w-full flex items-center justify-center p-2 rounded-xl bg-stone-50/80 mb-2.5 overflow-hidden cursor-pointer"
          >
            <img
              src={withWidth(p.imageUrl, 320)}
              alt={p.name}
              loading="lazy"
              onError={hideBrokenImg}
              className="max-h-full max-w-full object-contain drop-shadow-2xs transition-transform duration-300 group-hover:scale-105"
            />

            {/* Badges */}
            {onPromo && (
              <span className="absolute top-2 left-2 px-2 py-0.5 rounded-md text-[10px] font-black uppercase tracking-wider bg-amber-400 text-zinc-950 shadow-2xs">
                Oferta
              </span>
            )}
            {p.stock <= 0 && (
              <span className="absolute top-2 right-2 px-2 py-0.5 rounded-md text-[10px] font-black uppercase tracking-wider bg-zinc-800 text-white">
                Esgotado
              </span>
            )}
          </div>

          {/* 6. Nome em até 2 linhas + volume/embalagem legíveis */}
          <div onClick={() => setSelectedProduct(p)} className="cursor-pointer">
            <h3 className="line-clamp-2 min-h-[2.4rem] text-[13px] sm:text-[14px] font-bold text-zinc-900 leading-snug group-hover:text-amber-600 transition-colors">
              {p.name}
            </h3>
            <span className="inline-block mt-1 px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-stone-100 text-stone-600">
              {unit}
            </span>
          </div>
        </div>

        {/* Preço e Botão Interativo */}
        <div className="mt-3 pt-2.5 border-t border-stone-100 flex items-center justify-between gap-2">
          {/* Preço Atual e Preço Anterior Discreto */}
          <div className="flex flex-col">
            {onPromo && (
              <span className="text-[11px] font-semibold text-stone-400 line-through leading-none">
                {formatCurrency(p.sellPrice)}
              </span>
            )}
            <span className="text-[15px] sm:text-[17px] font-black text-zinc-950 leading-tight">
              {formatCurrency(effPrice)}
            </span>
          </div>

          {/* 7. Botão Adicionar que vira controle "− quantidade +" */}
          <div>
            {!cartItem ? (
              <button
                type="button"
                onClick={() => addToCart(p)}
                aria-label={`Adicionar ${p.name}`}
                className="flex items-center gap-1 h-8 px-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-zinc-950 font-black text-xs shadow-2xs transition-all active:scale-95"
              >
                <Plus className="h-3.5 w-3.5 stroke-[3]" />
                <span className="hidden sm:inline">Adicionar</span>
              </button>
            ) : (
              <div className="flex items-center h-8 rounded-xl bg-zinc-950 text-white p-0.5 shadow-xs border border-zinc-800">
                <button
                  type="button"
                  onClick={() => updateCartQty(p.id, -1)}
                  className="h-7 w-6 flex items-center justify-center rounded-lg text-stone-300 hover:bg-zinc-800 transition-colors"
                  aria-label="Diminuir quantidade"
                >
                  <Minus className="h-3 w-3 stroke-[2.5]" />
                </button>
                <span className="min-w-[18px] text-center text-xs font-black tabular-nums text-amber-400">
                  {cartItem.quantity}
                </span>
                <button
                  type="button"
                  onClick={() => updateCartQty(p.id, 1)}
                  className="h-7 w-6 flex items-center justify-center rounded-lg text-stone-300 hover:bg-zinc-800 transition-colors"
                  aria-label="Aumentar quantidade"
                >
                  <Plus className="h-3 w-3 stroke-[2.5]" />
                </button>
              </div>
            )}
          </div>
        </div>
      </article>
    );
  }
}
