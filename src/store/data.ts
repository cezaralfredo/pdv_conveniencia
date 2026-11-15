import { companyLogoUrl, generateId } from '@/lib/utils';
import {
  isDesktopOffline, offlineGet, offlineSet, isNetworkError, isOnline, setOnlineState,
  canApproveOffline, desktopManagerApprove,
  onConnectivityChange, requestConnectivityProbe, initDesktopConnectivity, cacheProductImages, desktopHasCopy,
} from '@/lib/desktopOffline';

const genId = (): string =>
  `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;

// #region debug-point system-perf-runtime
const reportSystemPerfDebug = (hypothesisId: 'A' | 'B' | 'C' | 'D' | 'E', location: string, msg: string, data: Record<string, unknown> = {}) => {
  if (typeof window === 'undefined' || typeof fetch === 'undefined') return;
  const hostname = window.location.hostname;
  const isLocalDebugHost = hostname === 'localhost' || hostname === '127.0.0.1';
  if (!isLocalDebugHost) return;
  fetch('http://127.0.0.1:7777/event', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sessionId: 'system-slow-flow',
      runId: 'pre-fix',
      hypothesisId,
      location,
      msg: `[DEBUG] ${msg}`,
      data,
      ts: Date.now(),
    }),
  }).catch(() => {});
};
// #endregion

export type Category = {
  id: string;
  name: string;
  description?: string;
  sortOrder?: number | null; // posição do bloco no catálogo (1 = primeiro)
};

export type Unit = {
  id: string;
  name: string;
  abbreviation: string;
};

export type PurchaseRecord = {
  id: string;
  date: string;
  supplier: string;
  quantity: number;
  totalValue: number;
  unitCost: number;
};

export type KitItem = {
  productId: string;
  quantity: number;
};

export type Product = {
  id: string;
  code?: number;
  name: string;
  description?: string;
  category: string;
  unit?: string;
  buyPrice: number;
  sellPrice: number;
  isWeighted?: boolean;
  pricePerKg?: number;
  packageWeightGrams?: number;
  wholesalePrice?: number;
  atacarejoPrice?: number;
  atacarejoMinQty?: number;
  wholesaleMinQty?: number;
  boxPrice?: number;
  wholesaleBoxPrice?: number;
  boxQuantity?: number;
  boxType?: 'fardo' | 'caixa' | 'maço';
  packagesConfig?: string; // JSON: PackageRow[]
  repricePrice?: number;
  kitPrice?: number;
  stock: number;
  minStock?: number;
  barcode?: string;
  imageUrl?: string;
  purchaseHistory?: PurchaseRecord[];
  isKit?: boolean;
  kitItems?: KitItem[];
  ifoodPrice?: number;
  ifoodCommission?: number;
  promoPrice?: number;
  promoActive?: boolean;
  // Validade da oferta, "AAAA-MM-DD" (hora da loja). O servidor liga a oferta
  // no início e desliga depois do fim (server/services/promoExpiry.js).
  promoStart?: string | null;
  promoEnd?: string | null;
  superPromo?: boolean;
  isActive?: boolean;
  /** Some só dos catálogos públicos (/catalogo e /atacado); no PDV segue normal */
  hideFromCatalog?: boolean;
  beerType?: 'puro_malte' | 'ultra' | 'sem_gluten' | 'comum' | null;
};

export type Customer = {
  id: string;
  name: string;
  phone: string;
  address?: string;
  purchases?: number;
  credit?: number;
  avatarUrl?: string;
  isWholesale?: boolean;
};

export type SaleItem = {
  id?: string;
  productId: string;
  code?: number;
  name: string;
  quantity: number;
  price: number;
  isWeighted?: boolean;
  weightGrams?: number;
  weightIncrementGrams?: number;
  packageCount?: number;
  packageWeightGrams?: number;
  imageUrl?: string;
  unit?: string;
  boxQuantity?: number;
  isWholesale?: boolean;
  isAtacarejo?: boolean;
  isBox?: boolean;
  isKit?: boolean;
  buyPriceAtSale?: number;
  // Sprint 1 da auditoria do PDV — Correção 3: marca que o preço desta linha
  // destoa do preço oficial da camada (`priceOverride.mode`) e carrega o
  // token de autorização de gerente consumido no checkout. Sem essas duas
  // coisas juntas, o servidor rejeita a venda — ver server/services/priceAuth.js.
  priceOverride?: { mode: string };
  overrideAuthToken?: string;
};

export type Sale = {
  id: string;
  date: string;
  items: SaleItem[];
  total: number;
  paymentMethod: 'Pix' | 'Dinheiro' | 'Cartão' | 'Débito' | 'Crédito' | 'Crédito Parcelado' | 'Pagar Depois';
  customerId?: string;
  customerName?: string;
  deliveryAddress?: string;
  deliveryFee?: number;
  discount?: number;
  cardFee?: number;
  cardMachineFee?: number;
  cardBrand?: CardBrandId;
  cardInstallments?: number;
  usedCredit?: number;
  /** Sinal de pedido recebido antes (já contado no caixa onde foi pago) — definido pelo servidor */
  prepaidAmount?: number;
  amountReceived?: number;
  splitAmount1?: number;
  splitAmount2?: number;
  status?: string;
  registerId?: string;
  operatorId?: string;
  createdBy?: string;
  // Sprint 1 da auditoria do PDV — Correção 3: token de autorização de
  // gerente, consumido pelo servidor quando o desconto ultrapassa o limite
  // configurado (ver server/services/priceAuth.js). Sem ele, acima do
  // limite, o checkout é rejeitado.
  discountOverrideToken?: string;
};

export type OrderPayment = {
  id: string;
  date: string;
  amount: number;
  paymentMethod: string;
  registerId?: string;
};

export type Order = {
  id: string;
  orderNumber?: number;
  date: string;
  items: SaleItem[];
  total: number;
  customerId?: string;
  customerName?: string;
  customerPhone?: string;
  customerAddress?: string;
  deliveryFee?: number;
  discount?: number;
  cardFee?: number;       // taxa de cartão embutida no total do pedido
  cardMachineFee?: number;
  cardBrand?: CardBrandId;
  cardInstallments?: number;
  paymentMethod?: string; // forma de pagamento combinada ao salvar o pedido
  status: 'pending' | 'completed' | 'cancelled' | 'confirming' | 'preparing' | 'dispatched' | 'awaiting_confirmation';
  source?: 'local' | 'ifood' | 'ze' | 'catalog' | 'atacado';
  externalId?: string;
  // Estoque dos itens já baixado ao salvar (só pedido salvo pelo PDV).
  // null/ausente = pedido antigo: vale a origem (ver orderReservesStock)
  stockReserved?: boolean | null;
  payments?: OrderPayment[];
  // Pré-finalização (troco/maquininha pendente de confirmação) — dados para
  // reconstruir a Sale completa quando o operador confirmar em /pedidos
  amountReceived?: number;
  splitAmount1?: number;
  splitAmount2?: number;
  usedCredit?: number;
  changeAsCredit?: boolean;
  pinned?: boolean;
  registerId?: string;
  operatorId?: string;
  createdBy?: string;
};

// Mesma regra do servidor (server/services/presaleStock.js): o pedido já
// baixou o estoque dos itens? Só o PDV reserva; catálogo, atacado e
// integrações gravam o pedido sem mexer no estoque.
export const orderReservesStock = (order: Pick<Order, 'source' | 'stockReserved'> | null | undefined): boolean => {
  if (!order) return false;
  if (order.stockReserved === true || order.stockReserved === false) return order.stockReserved;
  return !order.source || order.source === 'local' || (order.source as string) === 'pos';
};

export type IntegrationSettings = {
  ifood: {
    active: boolean;
    clientId: string;
    clientSecret: string;
    merchantId: string;
  };
  ze: {
    active: boolean;
    clientId: string;
    clientSecret: string;
  };
  autoPolling: boolean;
};

export type CashFlow = {
  id: string;
  date: string;
  type: 'in' | 'out';
  amount: number;
  description: string;
  registerId?: string;
  operatorId?: string;
  paymentMethod?: string;
  orderId?: string;
  cashType?: string;
  // Imutabilidade: nunca deletar, apenas anular (ver feedback_db_safety)
  voided?: boolean;
  voidedAt?: string;
  voidedBy?: string;
  voidedReason?: string;
  reversalOf?: string;
};

export type PayableCategory = 'aluguel' | 'fornecedor' | 'energia' | 'agua' | 'internet' | 'salario' | 'imposto' | 'outro';
export type Payable = {
  id: string;
  description: string;
  supplier?: string;
  category?: PayableCategory;
  amount: number;
  dueDate: string;
  status: 'pending' | 'paid' | 'cancelled';
  paidAt?: string;
  paidAmount?: number;
  cashFlowId?: string;
  notes?: string;
  createdBy?: string;
  createdAt?: string;
};

export type Employee = {
  id: string;
  name: string;
  phone?: string | null;
  jobTitle?: string | null;
  baseSalary?: number | null;
  userId?: string | null;
  active: boolean;
  createdAt?: string;
};

export type EmployeeAdvancePaymentMethod = 'Dinheiro' | 'Pix';
export type EmployeeAdvance = {
  id: string;
  employeeId: string;
  amount: number;
  date: string;
  paymentMethod: EmployeeAdvancePaymentMethod;
  notes?: string | null;
  registerId?: string | null;
  cashFlowId?: string | null;
  /** settled = descontado do salário; repaid = funcionário pagou */
  status: 'open' | 'settled' | 'repaid' | 'voided';
  settlementId?: string | null;
  createdBy?: string | null;
  authorizedBy?: string | null;
  voidedAt?: string | null;
  voidedBy?: string | null;
  voidedReason?: string | null;
  finalizeMode?: 'deducted' | 'repaid' | null;
  finalizedAt?: string | null;
  finalizedBy?: string | null;
  repaidMethod?: EmployeeAdvancePaymentMethod | null;
  repaidCashFlowId?: string | null;
};

export type EmployeeSettlement = {
  id: string;
  employeeId: string;
  advanceCount: number;
  totalAdvances: number;
  grossSalary?: number | null;
  netAmount?: number | null;
  payableId?: string | null;
  notes?: string | null;
  createdBy?: string | null;
  createdAt: string;
};

export type ReceivableCategory = 'venda_prazo' | 'emprestimo' | 'servico' | 'outro';
export type Receivable = {
  id: string;
  description: string;
  customerId?: string;
  customerName?: string;
  category?: ReceivableCategory;
  amount: number;
  dueDate: string;
  status: 'pending' | 'received' | 'cancelled';
  receivedAt?: string;
  receivedAmount?: number;
  cashFlowId?: string;
  notes?: string;
  createdBy?: string;
  createdAt?: string;
};

export type PurchaseOrderItem = {
  id?: string;
  productId?: string;
  productName: string;
  quantity: number;
};
export type PurchaseOrder = {
  id: string;
  date: string;
  items: PurchaseOrderItem[];
  createdBy?: string;
};

export type CashRegister = {
  id: string;
  openedAt: string;
  closedAt?: string;
  openingBalance: number;
  closingBalance?: number;
  status: 'open' | 'closed';
  operatorId?: string;
  operatorName?: string;
};

export type InternalConsumption = {
  id: string;
  date: string;
  items: SaleItem[];
  reason: string;
  totalCost: number;
  totalPrice?: number;
  paymentMethod?: 'Pix' | 'Dinheiro' | 'Cartão';
  registerId?: string;
};

export type CompanySettings = {
  name: string;
  subtitle?: string;
  cnpj: string;
  phone: string;
  address: string;
  logoUrl?: string;
  managerPassword?: string;
  discountAuthThresholdType?: 'percent' | 'fixed';
  discountAuthThresholdValue?: number;
  retailSectionLabel?: string;
  wholesaleSectionLabel?: string;
  costPriceLabel?: string;
  retailPriceLabel?: string;
  wholesalePriceLabel?: string;
  atacarejoPriceLabel?: string;
  atacarejoEnabled?: boolean; // false = esconde o campo Atacarejo no cadastro de produto
  repricePriceLabel?: string;
  debitoFeeType?: 'percent' | 'fixed';
  debitoFeeValue?: number;
  creditoFeeType?: 'percent' | 'fixed';
  creditoFeeValue?: number;
  parceladoFeeType?: 'percent' | 'fixed';
  parceladoFeeValue?: number;
  passCardFeeToCustomer?: boolean;
  cardFeesConfig?: string; // JSON: CardFeesConfig (Plano Ton etc.)
  businessDescription?: string;
  businessHours?: string;
  acceptedPayments?: string;
  autoPrint?: boolean;
  printMode?: 'browser' | 'bluetooth' | 'usb';
  showBluetoothPrint?: boolean;
  showUsbPrint?: boolean;
  deliveryEnabled?: boolean;
  deliveryTiers?: string; // JSON: [{maxKm: number, fee: number}]
  deliveryUntil?: string | null; // "22:00" — depois disso a entrega do catálogo é combinada com o atendente
  storeLatitude?: number;
  storeLongitude?: number;
  priceFieldsConfig?: string; // JSON: PriceFieldConfig[]
  packagesGlobalConfig?: string;
  catalogOnline?: boolean;
  /** Entrega grátis (faixa de taxa 0) só a partir deste valor em produtos; abaixo, taxa da próxima faixa. 0 = sempre grátis */
  freeDeliveryMinOrder?: number | null;
  ifoodFeePct?: number;         // comissão iFood (%) — entrega própria (plano básico)
  ifoodDeliveryFeePct?: number; // comissão iFood (%) — com entregador do iFood (plano entrega)
  ifoodPaymentFeePct?: number;  // taxa de pagamento online do iFood (%)
};

export type ManagerAuthLog = {
  id: string;
  createdAt: string;
  action: string;
  details: string;
  location: string;
  status: 'approved' | 'denied';
  requesterId?: string;
  requesterName: string;
  authorizerId?: string;
  authorizerName: string;
  method: 'manager_password' | 'user_password' | 'unknown';
};

export type ManagerAuthValidationResult = {
  ok: boolean;
  authorizerId?: string;
  authorizerName: string;
  method: 'manager_password' | 'user_password' | 'offline' | 'unknown';
  error?: string;
  sessionId?: string;
  // Aprovação de uso único que o servidor exige pra cancelar/editar/devolver/
  // trocar venda quando quem pede não é admin/gerente.
  approvalToken?: string;
  // Sem internet (app desktop): senha conferida no computador — vai na fila
  offlineApproval?: OfflineApproval;
  // Falhou por falta de conexão (não por senha errada)
  networkError?: boolean;
};

export type UserSettings = {
  id: string;
  userId: string;
  sidebarCollapsed?: boolean;
  sidebarExpandedMenus?: string[];
  darkMode?: boolean;
  compactView?: boolean;
};

export type Permission =
  | 'dashboard'
  | 'pdv'
  | 'produtos'
  | 'clientes'
  | 'pedidos'
  | 'caixa'
  | 'relatorios'
  | 'consumo'
  | 'vendas'
  | 'configuracoes'
  | 'editar_produto'
  | 'taxas_cartao'
  | 'pedido_compra'
  | 'vales';

export type Role = {
  id: string;
  name: string;
  permissions: Permission[];
};

export type User = {
  id: string;
  name: string;
  username: string;
  password?: string;
  roleId: string;
  active: boolean;
};

const DEFAULT_ROLES: Role[] = [
  { id: 'admin', name: 'Administrador', permissions: ['dashboard', 'pdv', 'produtos', 'clientes', 'pedidos', 'caixa', 'relatorios', 'consumo', 'vendas', 'configuracoes', 'editar_produto', 'taxas_cartao'] },
  { id: 'gerente', name: 'Gerente', permissions: ['dashboard', 'pdv', 'produtos', 'clientes', 'pedidos', 'caixa', 'relatorios', 'consumo', 'vendas', 'configuracoes', 'editar_produto', 'taxas_cartao'] },
  { id: 'vendedor', name: 'Vendedor', permissions: ['pdv', 'pedidos', 'clientes'] },
  { id: 'caixa_vendedor', name: 'Caixa Vendedor', permissions: ['pdv', 'pedidos', 'clientes'] },
  { id: 'estoquista', name: 'Estoquista', permissions: ['dashboard', 'produtos', 'editar_produto'] }
];

export type CardBrandId = 'visa_master' | 'elo_amex';

export type CardBrandRates = {
  label: string;
  debito: number;
  creditoVista: number;
  parcelado: Record<string, number>;
};

export type CardFeesConfig = {
  provider: string;
  planName: string;
  passCardFeeToCustomer?: boolean;
  defaultBrand?: CardBrandId;
  brands: Record<CardBrandId, CardBrandRates>;
};

export const TON_6K_10K_RATES: Record<CardBrandId, CardBrandRates> = {
  visa_master: {
    label: 'Mastercard e Visa',
    debito: 1.34,
    creditoVista: 3.31,
    parcelado: {
      '2': 7.18, '3': 8.56, '4': 9.44, '5': 10.31, '6': 11.17,
      '7': 12.00, '8': 12.50, '9': 12.55, '10': 12.58, '11': 12.61,
      '12': 12.66, '13': 13.80, '14': 14.75, '15': 15.65, '16': 17.15,
      '17': 17.98, '18': 18.98, '19': 19.48, '20': 19.98, '21': 20.48,
    },
  },
  elo_amex: {
    label: 'Elo e Amex',
    debito: 2.63,
    creditoVista: 4.60,
    parcelado: {
      '2': 8.62, '3': 10.00, '4': 10.88, '5': 11.75, '6': 12.61,
      '7': 13.44, '8': 13.94, '9': 13.99, '10': 14.17, '11': 14.86,
      '12': 14.95, '13': 16.09, '14': 17.04, '15': 17.94, '16': 19.44,
      '17': 20.27, '18': 21.27, '19': 21.77, '20': 22.27, '21': 22.77,
    },
  },
};

export const DEFAULT_TON_CARD_FEES_CONFIG: CardFeesConfig = {
  provider: 'Ton',
  planName: 'De R$ 6 mil a R$ 10 mil (Recebe na hora)',
  passCardFeeToCustomer: false,
  defaultBrand: 'visa_master',
  brands: TON_6K_10K_RATES,
};

export const parseCardFeesConfig = (settings?: Partial<CompanySettings> | null): CardFeesConfig => {
  const raw = settings?.cardFeesConfig;
  if (raw && typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && parsed.brands) {
        return {
          provider: parsed.provider || DEFAULT_TON_CARD_FEES_CONFIG.provider,
          planName: parsed.planName || DEFAULT_TON_CARD_FEES_CONFIG.planName,
          passCardFeeToCustomer:
            settings?.passCardFeeToCustomer !== undefined
              ? Boolean(settings.passCardFeeToCustomer)
              : Boolean(parsed.passCardFeeToCustomer),
          defaultBrand: parsed.defaultBrand === 'elo_amex' ? 'elo_amex' : 'visa_master',
          brands: {
            visa_master: {
              label: parsed.brands.visa_master?.label || TON_6K_10K_RATES.visa_master.label,
              debito: Number(parsed.brands.visa_master?.debito ?? TON_6K_10K_RATES.visa_master.debito),
              creditoVista: Number(parsed.brands.visa_master?.creditoVista ?? TON_6K_10K_RATES.visa_master.creditoVista),
              parcelado: {
                ...TON_6K_10K_RATES.visa_master.parcelado,
                ...(parsed.brands.visa_master?.parcelado || {}),
              },
            },
            elo_amex: {
              label: parsed.brands.elo_amex?.label || TON_6K_10K_RATES.elo_amex.label,
              debito: Number(parsed.brands.elo_amex?.debito ?? TON_6K_10K_RATES.elo_amex.debito),
              creditoVista: Number(parsed.brands.elo_amex?.creditoVista ?? TON_6K_10K_RATES.elo_amex.creditoVista),
              parcelado: {
                ...TON_6K_10K_RATES.elo_amex.parcelado,
                ...(parsed.brands.elo_amex?.parcelado || {}),
              },
            },
          },
        };
      }
    } catch {
      // fallback below
    }
  }
  return {
    ...DEFAULT_TON_CARD_FEES_CONFIG,
    passCardFeeToCustomer: Boolean(settings?.passCardFeeToCustomer),
    brands: {
      visa_master: {
        ...TON_6K_10K_RATES.visa_master,
        debito: settings?.debitoFeeValue && settings.debitoFeeValue > 0 ? settings.debitoFeeValue : TON_6K_10K_RATES.visa_master.debito,
        creditoVista: settings?.creditoFeeValue && settings.creditoFeeValue > 0 ? settings.creditoFeeValue : TON_6K_10K_RATES.visa_master.creditoVista,
        parcelado: {
          ...TON_6K_10K_RATES.visa_master.parcelado,
          ...(settings?.parceladoFeeValue && settings.parceladoFeeValue > 0 ? { '2': settings.parceladoFeeValue } : {}),
        },
      },
      elo_amex: {
        ...TON_6K_10K_RATES.elo_amex,
        parcelado: { ...TON_6K_10K_RATES.elo_amex.parcelado },
      },
    },
  };
};

const DEFAULT_COMPANY_SETTINGS: CompanySettings = {
  name: 'MR Bebidas',
  cnpj: '',
  phone: '',
  address: '',
  managerPassword: '',
  retailSectionLabel: 'Varejo',
  wholesaleSectionLabel: 'Atacado',
  costPriceLabel: 'Preço de Custo Varejo',
  retailPriceLabel: 'Preço Unitário Varejo',
  wholesalePriceLabel: 'Preço Unitário Atacado',
  atacarejoPriceLabel: 'Preço Atacarejo',
  atacarejoEnabled: true,
  repricePriceLabel: 'Repreço',
  debitoFeeType: 'percent',
  debitoFeeValue: 1.34,
  creditoFeeType: 'percent',
  creditoFeeValue: 3.31,
  parceladoFeeType: 'percent',
  parceladoFeeValue: 7.18,
  passCardFeeToCustomer: false,
  cardFeesConfig: JSON.stringify(DEFAULT_TON_CARD_FEES_CONFIG),
  autoPrint: false,
  printMode: 'browser' as const,
  showBluetoothPrint: false,
  showUsbPrint: false,
  ifoodFeePct: 12,
  ifoodDeliveryFeePct: 23,
  ifoodPaymentFeePct: 3.2,
};

export type CardFeeCalcOptions = {
  brand?: CardBrandId | null;
  installments?: number | null;
};

export const getCardFeeRateInfo = (
  method: string,
  settings: CompanySettings | null,
  options?: CardFeeCalcOptions
): { type: 'percent' | 'fixed'; val: number; brand: CardBrandId; brandLabel: string; installments: number } => {
  const brand: CardBrandId = options?.brand === 'elo_amex' ? 'elo_amex' : 'visa_master';
  const brandLabel = brand === 'elo_amex' ? 'Elo / Amex' : 'Visa / Master';
  const m = (method || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const inst = m === 'credito parcelado' ? Math.min(21, Math.max(2, Number(options?.installments) || 2)) : 1;

  if (!settings) {
    return { type: 'percent', val: 0, brand, brandLabel, installments: inst };
  }

  const hasTonConfig = Boolean(settings.cardFeesConfig);
  const hasExplicitOptions = Boolean(options?.brand || options?.installments);

  if (hasTonConfig || hasExplicitOptions) {
    const cfg = parseCardFeesConfig(settings);
    const brandRates = cfg.brands[brand] || cfg.brands.visa_master;
    if (m === 'debito') {
      if (!hasExplicitOptions && settings.debitoFeeType === 'fixed') {
        return { type: 'fixed', val: settings.debitoFeeValue || 0, brand, brandLabel, installments: 1 };
      }
      const val = brand === 'visa_master' && !hasTonConfig && settings.debitoFeeValue != null
        ? settings.debitoFeeValue
        : brandRates.debito;
      return { type: 'percent', val: Number(val) || 0, brand, brandLabel, installments: 1 };
    }
    if (m === 'credito' || m === 'cartao') {
      if (!hasExplicitOptions && settings.creditoFeeType === 'fixed') {
        return { type: 'fixed', val: settings.creditoFeeValue || 0, brand, brandLabel, installments: 1 };
      }
      const val = brand === 'visa_master' && !hasTonConfig && settings.creditoFeeValue != null
        ? settings.creditoFeeValue
        : brandRates.creditoVista;
      return { type: 'percent', val: Number(val) || 0, brand, brandLabel, installments: 1 };
    }
    if (m === 'credito parcelado') {
      if (!hasExplicitOptions && settings.parceladoFeeType === 'fixed') {
        return { type: 'fixed', val: settings.parceladoFeeValue || 0, brand, brandLabel, installments: inst };
      }
      const val = brand === 'visa_master' && !hasTonConfig && inst === 2 && settings.parceladoFeeValue != null
        ? settings.parceladoFeeValue
        : (brandRates.parcelado[String(inst)] ?? brandRates.parcelado['2'] ?? 0);
      return { type: 'percent', val: Number(val) || 0, brand, brandLabel, installments: inst };
    }
    return { type: 'percent', val: 0, brand, brandLabel, installments: 1 };
  }

  if (m === 'debito') {
    return { type: settings.debitoFeeType || 'percent', val: settings.debitoFeeValue || 0, brand, brandLabel, installments: 1 };
  }
  if (m === 'credito' || m === 'cartao') {
    return { type: settings.creditoFeeType || 'percent', val: settings.creditoFeeValue || 0, brand, brandLabel, installments: 1 };
  }
  if (m === 'credito parcelado') {
    return { type: settings.parceladoFeeType || 'percent', val: settings.parceladoFeeValue || 0, brand, brandLabel, installments: inst };
  }
  return { type: 'percent', val: 0, brand, brandLabel, installments: 1 };
};

export const computeCardFee = (
  baseAmount: number,
  method: string,
  settings: CompanySettings | null,
  options?: CardFeeCalcOptions
): number => {
  if (!settings || baseAmount <= 0) return 0;
  const { type, val } = getCardFeeRateInfo(method, settings, options);
  if (val <= 0) return 0;
  if (type === 'fixed') return val;
  const raw = (baseAmount * val) / 100;
  return Math.max(0.01, parseFloat(raw.toFixed(2)));
};

/**
 * Identifica se um produto ou item de venda é cigarro/tabacaria
 * (tanto vendido na unidade avulsa quanto na carteira/maço/caixa).
 * Cigarros sempre repassam a taxa do cartão (Débito, Crédito, Crédito Parcelado)
 * ao cliente, mesmo quando `passCardFeeToCustomer` geral da loja está desativado.
 */
export const isCigaretteProduct = (item?: {
  name?: string | null;
  category?: string | null;
  unit?: string | null;
  boxType?: string | null;
} | null): boolean => {
  if (!item) return false;
  const norm = (s?: string | null) =>
    String(s || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim();

  const cat = norm(item.category);
  if (cat.includes('cigarro') || cat.includes('tabacaria') || cat.includes('tabaco') || cat.includes('fumigeno') || cat.includes('fumo')) {
    return true;
  }

  const unit = norm(item.unit);
  const boxType = norm(item.boxType);
  if (unit === 'mrc' || unit === 'maco' || unit === 'carteira' || boxType === 'mrc' || boxType === 'maco' || boxType === 'carteira') {
    return true;
  }

  const name = norm(item.name);
  return /\b(cigarro|cigarros|carteira|maco|dunhill|carlton|marlboro|malboro|rothmans|lucky\s*strike|hollywood|minister|derby|kent|chesterfield|gudang|sampoerna|palheiro|paieiro|camel)\b/i.test(name);
};

/**
 * Extrai a taxa de cartão que está embutida num valor bruto (repasse simples adicionado ao cliente).
 * Se o valor bruto é G = B + (B * v / 100) = B * (1 + v / 100),
 * então B = G / (1 + v / 100), e a taxa é G - B = G * (v / (100 + v)).
 */
export const extractCardFeeFromGross = (
  grossAmount: number,
  method: string,
  settings: CompanySettings | null,
  options?: CardFeeCalcOptions
): number => {
  if (!settings || grossAmount <= 0) return 0;
  const { type, val } = getCardFeeRateInfo(method, settings, options);
  if (val <= 0) return 0;
  if (type === 'fixed') return Math.min(val, grossAmount);
  const fee = grossAmount * (val / (100 + val));
  return parseFloat(fee.toFixed(2));
};

export const isCardPaymentMethod = (method: string) =>
  method === 'Débito' || method === 'Crédito' || method === 'Crédito Parcelado' || method === 'Cartão';

export type SaleCardFeeInfo = {
  hasCard: boolean;
  cardMethods: string[];
  brand: CardBrandId;
  brandLabel: string;
  installments: number;
  ratePct: number;
  passedToCustomer: boolean;
  customerFee: number;     // Taxa repassada ao cliente (embutida em sale.total)
  machineFee: number;      // Taxa descontada pela maquininha (Ton)
  cardGrossAmount: number; // Valor passado na maquininha
  netFromMachine: number;  // Valor líquido que a loja recebe da maquininha
  saleNetTotal: number;    // Total líquido da venda após taxa da maquininha
};

/**
 * Calcula para qualquer venda (com ou sem repasse de taxa ao cliente) o valor
 * cobrado na maquininha, a taxa da maquininha Ton e o valor líquido a receber.
 */
export const getSaleCardFeeInfo = (
  sale: {
    total: number;
    paymentMethod?: string | null;
    cardFee?: number | null;
    cardMachineFee?: number | null;
    cardBrand?: CardBrandId | string | null;
    cardInstallments?: number | null;
    splitAmount1?: number | null;
    splitAmount2?: number | null;
    prepaidAmount?: number | null;
  },
  settings: CompanySettings | null
): SaleCardFeeInfo => {
  const pm = String(sale.paymentMethod || '');
  const methods = pm.includes(' + ') ? pm.split(' + ').map(s => s.trim()) : [pm];
  const cardMethods = methods.filter(isCardPaymentMethod);
  const brand: CardBrandId = sale.cardBrand === 'elo_amex' ? 'elo_amex' : 'visa_master';
  const brandLabel = brand === 'elo_amex' ? 'Elo / Amex' : 'Visa / Master';
  const installments = Number(sale.cardInstallments) || (cardMethods.includes('Crédito Parcelado') ? 2 : 1);
  const total = Number(sale.total) || 0;
  const customerFee = Math.round((Number(sale.cardFee) || 0) * 100) / 100;

  if (cardMethods.length === 0) {
    return {
      hasCard: false,
      cardMethods: [],
      brand,
      brandLabel,
      installments: 1,
      ratePct: 0,
      passedToCustomer: false,
      customerFee: 0,
      machineFee: 0,
      cardGrossAmount: 0,
      netFromMachine: 0,
      saleNetTotal: total,
    };
  }

  let cardGrossAmount = 0;
  let computedMachineFee = 0;
  let primaryRatePct = 0;

  if (pm.includes(' + ') && (sale.splitAmount1 != null || sale.splitAmount2 != null)) {
    const amounts = [Number(sale.splitAmount1) || 0, Number(sale.splitAmount2) || 0];
    methods.forEach((m, idx) => {
      if (isCardPaymentMethod(m)) {
        const legAmt = Math.max(0, amounts[idx] || 0);
        cardGrossAmount += legAmt;
        const rateInfo = getCardFeeRateInfo(m, settings, { brand, installments });
        if (primaryRatePct === 0) primaryRatePct = rateInfo.val;
        computedMachineFee += computeCardFee(legAmt, m, settings, { brand, installments });
      }
    });
  } else {
    const due = Math.max(0, total - (Number(sale.prepaidAmount) || 0));
    cardGrossAmount = due;
    const primaryMethod = cardMethods[0];
    const rateInfo = getCardFeeRateInfo(primaryMethod, settings, { brand, installments });
    primaryRatePct = rateInfo.val;
    computedMachineFee = computeCardFee(due, primaryMethod, settings, { brand, installments });
  }

  cardGrossAmount = Math.round(cardGrossAmount * 100) / 100;
  const savedMachineFee = Number(sale.cardMachineFee) || 0;
  // Venda anterior ao controle Ton (sem bandeira e sem taxa da máquina gravadas):
  // não recalcula com a tabela atual — usa só a taxa que foi gravada na época.
  // Assim relatórios e caixas de meses passados não mudam.
  const isLegacySale = !sale.cardBrand && savedMachineFee <= 0;
  const machineFee = Math.round(
    (savedMachineFee > 0 ? savedMachineFee
      : customerFee > 0 ? customerFee
      : isLegacySale ? 0
      : computedMachineFee) * 100
  ) / 100;
  if (isLegacySale && machineFee === 0) primaryRatePct = 0;
  const netFromMachine = Math.max(0, Math.round((cardGrossAmount - machineFee) * 100) / 100);
  const saleNetTotal = Math.max(0, Math.round((total - machineFee) * 100) / 100);

  return {
    hasCard: true,
    cardMethods,
    brand,
    brandLabel,
    installments,
    ratePct: primaryRatePct,
    passedToCustomer: customerFee > 0,
    customerFee,
    machineFee,
    cardGrossAmount,
    netFromMachine,
    saleNetTotal,
  };
};

// Reconstrói os lançamentos de caixa (CashFlow) a partir dos dados de pagamento
// gravados numa Sale ou num Presale pré-finalizado. Usado tanto ao concluir uma
// venda na hora (POS) quanto ao confirmar depois um pedido pré-finalizado
// (troco/maquininha pendente) — mesma convenção de "paymentMethod.split(' + ')"
// já usada para exibir pagamentos divididos em Sales.tsx.
export const buildPaymentCashFlowEntries = (params: {
  paymentMethod: string;
  total: number;
  cardFee?: number;
  splitAmount1?: number | null;
  splitAmount2?: number | null;
  registerId?: string | null;
  companySettings: CompanySettings | null;
  descriptionPrefix?: string;
}): CashFlow[] => {
  const { paymentMethod, total, cardFee = 0, splitAmount1, splitAmount2, registerId, companySettings, descriptionPrefix = 'Venda' } = params;
  if (!registerId || !paymentMethod || paymentMethod === 'Pagar Depois') return [];
  const now = new Date().toISOString();

  if (splitAmount1 != null && splitAmount2 != null) {
    const parts = paymentMethod.split(' + ');
    const legs: Array<[string, number]> = [[parts[0] || paymentMethod, splitAmount1], [parts[1] || paymentMethod, splitAmount2]];
    const shouldExtractFee = cardFee > 0 || (companySettings?.passCardFeeToCustomer ?? (companySettings?.cardFeesConfig ? false : true));
    return legs
      .filter(([, amt]) => amt > 0)
      .map(([method, amt]) => ({
        id: generateId(),
        type: 'in',
        amount: isCardPaymentMethod(method) && shouldExtractFee
          ? Math.round((amt - extractCardFeeFromGross(amt, method, companySettings)) * 100) / 100
          : amt,
        description: `${descriptionPrefix} - ${method}`,
        date: now,
        registerId,
        paymentMethod: method,
      }));
  }

  const net = isCardPaymentMethod(paymentMethod) ? Math.round((total - cardFee) * 100) / 100 : total;
  return [{ id: generateId(), type: 'in', amount: net, description: `${descriptionPrefix} - ${paymentMethod}`, date: now, registerId, paymentMethod }];
};

const withCompanySettingsDefaults = (settings?: Partial<CompanySettings> | null): CompanySettings => {
  const merged: CompanySettings = {
    ...DEFAULT_COMPANY_SETTINGS,
    ...(settings || {}),
  };
  if (!merged.cardFeesConfig) {
    merged.cardFeesConfig = DEFAULT_COMPANY_SETTINGS.cardFeesConfig;
  }
  if (!merged.debitoFeeValue && merged.debitoFeeValue === 0) merged.debitoFeeValue = 1.34;
  if (!merged.creditoFeeValue && merged.creditoFeeValue === 0) merged.creditoFeeValue = 3.31;
  if (!merged.parceladoFeeValue && merged.parceladoFeeValue === 0) merged.parceladoFeeValue = 7.18;
  return merged;
};

const ensureDefaultRoles = (roles: Role[]) => {
  const existingIds = new Set(roles.map(role => role.id));
  const missingDefaults = DEFAULT_ROLES.filter(role => !existingIds.has(role.id));
  return missingDefaults.length > 0 ? [...roles, ...missingDefaults] : roles;
};

// --- INTERFACE PARA ESTADO GLOBAL ---
interface AppState {
  products: Product[];
  categories: Category[];
  units: Unit[];
  customers: Customer[];
  sales: Sale[];
  registers: CashRegister[];
  cashflow: CashFlow[];
  consumptions: InternalConsumption[];
  orders: Order[];
  users: User[];
  roles: Role[];
  settings: CompanySettings;
  integrations: IntegrationSettings;
  managerAuthLogs: ManagerAuthLog[];
  returns: ProductReturn[];
  payables: Payable[];
  receivables: Receivable[];
  purchaseOrders: PurchaseOrder[];
  employees: Employee[];
  employeeAdvances: EmployeeAdvance[];
  employeeSettlements: EmployeeSettlement[];
}

// --- SESSÃO EM MEMÓRIA ---
let currentSessionId: string | null = null;
let currentUserData: (User & { settings?: any }) | null = null;
let temporarySessionId: string | null = null;
let _dataReady = false;
let _fastSyncDone = false;
let _initialSyncComplete = false;
let _authResolved = false;
export const isDataReady = () => _dataReady;
export const isInitialSyncComplete = () => _initialSyncComplete;
export const isAuthResolved = () => _authResolved;
export const getCurrentUser = (): (User & { settings?: any }) | null => currentUserData;

export const restoreSessionFromServer = async () => {
  try {
    // apiFetch já reforça 401 transitório com retry, mas uma falha de rede total
    // (ex: container do servidor reiniciando durante um deploy — conexão
    // recusada, não 401) derruba o fetch inteiro antes disso. Tenta mais uma
    // vez aqui antes de desistir, pra não deslogar por um soluço momentâneo.
    let res: Response;
    try {
      res = await apiFetch('/api/auth/me', { timeoutMs: 10000 });
    } catch {
      await new Promise(r => setTimeout(r, 3000));
      res = await apiFetch('/api/auth/me', { timeoutMs: 10000 });
    }
    if (!res.ok) {
      currentSessionId = null;
      currentUserData = null;
      void offlineSet(OFFLINE_SESSION_KEY, null);
      return false;
    }
    const user = await res.json().catch(() => null);
    const headerSessionId = res.headers.get('X-Session-Id');
    currentUserData = user;
    if (headerSessionId) currentSessionId = headerSessionId;
    if (user) void saveOfflineSession();
    return !!user;
  } catch {
    // App desktop sem internet: entra com o último usuário logado neste
    // computador (a sessão continua valendo no servidor; quando a internet
    // voltar, as vendas da fila sobem com ela).
    const saved = await offlineGet<{ sessionId: string; user: User & { settings?: any } }>(OFFLINE_SESSION_KEY);
    if (saved?.user && saved.sessionId) {
      currentSessionId = saved.sessionId;
      currentUserData = saved.user;
      setOnlineState(false);
      return true;
    }
    currentSessionId = null;
    currentUserData = null;
    return false;
  } finally {
    _authResolved = true;
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('authResolved'));
    }
  }
};

export const setSession = (sessionId: string, user: User & { settings?: any }) => {
  currentSessionId = sessionId;
  currentUserData = user;
  _authResolved = true;
  _fastSyncDone = false;
  _salesLoaded = false;
  _salesWindowDays = 0;
  _returnsLoaded = false;
  _ordersLoaded = false;
  _cashflowLoaded = false;
  _logsLoaded = false;
  _productImagesLoaded = false;
  void saveOfflineSession();
  void refreshAllData();
  // Vendas feitas offline aguardando: sobem assim que alguém loga
  void flushOfflineQueue();
};

export const clearSession = () => {
  currentSessionId = null;
  currentUserData = null;
  _authResolved = true;
  void offlineSet(OFFLINE_SESSION_KEY, null);
};

// ──────────────────────────────────────────────────────────────
// MODO OFFLINE (somente app desktop — ver src/lib/desktopOffline.ts)
// Sem internet o PDV continua vendendo: a venda vai para uma fila gravada
// em disco e é enviada ao /api/checkout (idempotente pelo sale.id) quando a
// conexão volta. Produtos, clientes, caixa e configurações vêm do último
// snapshot salvo enquanto estava online.
// ──────────────────────────────────────────────────────────────
const OFFLINE_SESSION_KEY = 'session';
const OFFLINE_SNAPSHOT_KEY = 'snapshot';
// Nome antigo mantido: filas gravadas pela v1.1 (só vendas) continuam válidas
const OFFLINE_QUEUE_KEY = 'sale-queue';
const OFFLINE_FAILED_KEY = 'sale-failed';
const OFFLINE_BUNDLE_KEY = 'manager-bundle';

/** Prova de que um gerente autorizou sem internet (ver server/services/offlineApproval.js). */
export interface OfflineApproval {
  credId: string;
  proof: string;
  approvedAt: string;
  authorizerName?: string;
}

/** Texto de cada operação autorizável sem internet — IGUAL ao do servidor. */
export const offlineApprovalPayload = {
  cashEntry: (e: { id: string; type: string; amount: number; registerId: string }) =>
    `cashEntry|${e.id}|${e.type}|${Number(e.amount).toFixed(2)}|${e.registerId}`,
  registerClose: (e: { registerId: string }) => `registerClose|${e.registerId}`,
};

type OfflineOpBase = { queuedAt: string; operatorName?: string; error?: string };
export type OfflineSaleOp = OfflineOpBase & {
  kind?: 'sale'; // filas da v1.1 não têm `kind`: são vendas
  sale: Sale;
  stockChanges: CheckoutStockChange[];
  cashFlowEntries: CashFlow[];
};
export type OfflineOp =
  | OfflineSaleOp
  | (OfflineOpBase & { kind: 'registerOpen'; register: CashRegister })
  | (OfflineOpBase & { kind: 'cashEntry'; entry: CashFlow; approval?: OfflineApproval })
  | (OfflineOpBase & {
      kind: 'registerClose'; registerId: string; countedCash: number | null;
      closedBy: string; closedAt: string; approval: OfflineApproval;
    })
  | (OfflineOpBase & { kind: 'customer'; customer: Customer });
/** @deprecated nome da v1.1 — use OfflineOp */
export type OfflineQueuedSale = OfflineSaleOp;

export const isOfflineSaleOp = (op: OfflineOp): op is OfflineSaleOp => !op.kind || op.kind === 'sale';
const offlineOpKey = (op: OfflineOp): string => {
  switch (op.kind) {
    case 'registerOpen': return `registerOpen:${op.register.id}`;
    case 'cashEntry': return `cashEntry:${op.entry.id}`;
    case 'registerClose': return `registerClose:${op.registerId}`;
    case 'customer': return `customer:${op.customer.id}:${op.queuedAt}`;
    default: return `sale:${op.sale.id}`;
  }
};

let offlineQueue: OfflineOp[] = [];
let offlineFailed: OfflineOp[] = [];
let offlineSyncing = false;
let offlineNeedsLogin = false;
let offlineInitDone = false;

export interface OfflineSyncStatus {
  enabled: boolean;
  online: boolean;
  /** Operações na fila (vendas, caixa, clientes) */
  pending: number;
  /** Só as vendas da fila */
  pendingSales: number;
  pendingTotal: number;
  failed: OfflineOp[];
  syncing: boolean;
  needsLogin: boolean;
  /** Tudo guardado neste computador para funcionar sem internet */
  ready: boolean;
}

// O que já está no disco para funcionar sem internet: a cópia do sistema
// (telas), os dados (produtos, clientes, caixa) e as senhas de gerente.
const offlineReady = { copy: false, data: false, approvals: false };
const markOfflineReady = (k: keyof typeof offlineReady) => {
  if (offlineReady[k]) return;
  offlineReady[k] = true;
  emitOfflineStatus();
};
const isOfflineReady = () =>
  offlineReady.copy && offlineReady.data && (offlineReady.approvals || !canApproveOffline());

export const getOfflineSyncStatus = (): OfflineSyncStatus => {
  const sales = offlineQueue.filter(isOfflineSaleOp);
  return {
    enabled: isDesktopOffline(),
    online: isOnline(),
    pending: offlineQueue.length,
    pendingSales: sales.length,
    pendingTotal: Math.round(sales.reduce((s, q) => s + (Number(q.sale.total) || 0), 0) * 100) / 100,
    failed: offlineFailed,
    syncing: offlineSyncing,
    needsLogin: offlineNeedsLogin,
    ready: isOfflineReady(),
  };
};

/** App desktop trabalhando sem internet agora (operações vão para a fila). */
export const isWorkingOffline = () => isDesktopOffline() && !isOnline();

const emitOfflineStatus = () => {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('offlineStatusChanged'));
};

const saveOfflineSession = async () => {
  if (!isDesktopOffline() || !currentSessionId || !currentUserData) return;
  await offlineSet(OFFLINE_SESSION_KEY, { sessionId: currentSessionId, user: currentUserData });
  void refreshOfflineApprovalBundle();
};

// Pacote para conferir a senha do gerente sem internet. Baixado enquanto
// online (no login, ao abrir e quando a conexão volta), no máximo a cada 10 min.
let bundleFetchedAt = 0;
let bundleFetching = false;
export const refreshOfflineApprovalBundle = async (force = false) => {
  if (!canApproveOffline() || !isOnline() || !currentSessionId || bundleFetching) return;
  if (!force && Date.now() - bundleFetchedAt < 10 * 60_000) return;
  bundleFetching = true;
  try {
    const res = await apiFetch('/api/manager-auth/offline-bundle', { timeoutMs: 20000 });
    if (!res.ok) return;
    const bundle = await res.json();
    if (bundle && Array.isArray(bundle.credentials)) {
      if (await offlineSet(OFFLINE_BUNDLE_KEY, bundle)) markOfflineReady('approvals');
      bundleFetchedAt = Date.now();
    }
  } catch {
    // sem conexão: fica com o pacote que já estava no disco
  } finally {
    bundleFetching = false;
  }
};

/** Confere a senha do gerente NESTE computador (sem internet) e gera a prova da operação. */
export const approveManagerOffline = async (
  password: string,
  payload: string,
): Promise<{ ok: true; approval: OfflineApproval; authorizerName: string } | { ok: false; error: string }> => {
  if (!canApproveOffline()) {
    return { ok: false, error: 'Sem internet. Atualize o app do computador para autorizar sem internet.' };
  }
  const bundle = await offlineGet<{ credentials?: unknown[] }>(OFFLINE_BUNDLE_KEY);
  if (!bundle?.credentials?.length) {
    return { ok: false, error: 'Sem internet, e este computador ainda não recebeu as senhas de gerente. Conecte à internet uma vez com o sistema aberto.' };
  }
  const r = await desktopManagerApprove(password.trim(), bundle, payload);
  if (!r.ok || !r.credId || !r.proof) return { ok: false, error: r.error || 'Senha incorreta ou usuário não autorizado.' };
  const authorizerName = r.name || 'Gerente';
  return { ok: true, authorizerName, approval: { credId: r.credId, proof: r.proof, approvedAt: new Date().toISOString(), authorizerName } };
};

// Snapshot do que o PDV precisa para vender sem internet: o ÚLTIMO estado
// conhecido (estoque, clientes, caixa, preços). Gravado poucos segundos depois
// de cada mudança vinda do servidor e na hora em que a conexão cai. Nunca
// grava com vendas na fila: o estoque do snapshot tem de ser o do servidor,
// e as vendas da fila são descontadas por cima ao carregar.
let snapshotTimer: ReturnType<typeof setTimeout> | null = null;
const writeOfflineSnapshot = () => {
  if (snapshotTimer) { clearTimeout(snapshotTimer); snapshotTimer = null; }
  if (!isDesktopOffline() || offlineQueue.length > 0 || state.products.length === 0) return;
  const { logoUrl: _logo, ...settingsWithoutLogo } = (state.settings || {}) as any;
  void offlineSet(OFFLINE_SNAPSHOT_KEY, {
    savedAt: new Date().toISOString(),
    products: state.products,
    categories: state.categories,
    units: state.units,
    customers: state.customers,
    registers: state.registers.filter(r => r.status === 'open'),
    settings: settingsWithoutLogo,
    users: state.users,
    roles: state.roles,
  }).then(ok => { if (ok) markOfflineReady('data'); });
  // Fotos dos produtos: o app baixa só as que ainda não tem
  if (isOnline()) cacheProductImages(state.products.filter(p => p.imageUrl).map(p => ({ id: p.id, url: p.imageUrl! })));
};
const scheduleOfflineSnapshot = () => {
  if (!isDesktopOffline() || snapshotTimer) return;
  // 1ª gravação logo que os dados chegam; depois agrupa mudanças a cada 5 s
  snapshotTimer = setTimeout(writeOfflineSnapshot, offlineReady.data ? 5_000 : 300);
};

const hydrateFromOfflineSnapshot = async () => {
  if (state.products.length > 0) return false;
  const snap = await offlineGet<any>(OFFLINE_SNAPSHOT_KEY);
  if (!snap || state.products.length > 0) return false;
  state.products = snap.products || [];
  state.categories = snap.categories || [];
  state.units = snap.units || [];
  state.customers = snap.customers || [];
  state.registers = snap.registers || [];
  state.settings = withCompanySettingsDefaults(snap.settings);
  state.users = snap.users || [];
  state.roles = ensureDefaultRoles(snap.roles || []);
  // O que ainda está na fila aconteceu depois do snapshot: reaplica por cima
  // (estoque das vendas, caixa aberto/fechado, sangrias, clientes novos)
  for (const op of offlineQueue) applyOfflineOpLocally(op);
  for (const ev of ['products', 'categories', 'units', 'customers', 'registers', 'settings', 'users', 'roles', 'sales', 'cashflow']) {
    window.dispatchEvent(new Event(`${ev}Updated`));
  }
  console.log(`[offline] dados do computador carregados (salvos em ${snap.savedAt})`);
  return true;
};

const applyStockChangesLocally = (stockChanges: CheckoutStockChange[]) => {
  for (const { productId, delta } of stockChanges) {
    state.products = state.products.map((p: any) =>
      p.id === productId ? { ...p, stock: Math.max(0, p.stock - delta) } : p
    );
  }
};

/** O que não dá pra fazer sem internet (precisa do servidor pra validar). */
export const getOfflineBlockReason = (sale: Partial<Sale> & Record<string, any>): string | null => {
  if (sale.presaleId) return 'Confirmar pedido precisa de internet.';
  if (Number(sale.usedCredit) > 0) return 'Usar crédito do cliente precisa de internet.';
  if (sale.deliveryAddress || Number(sale.deliveryFee) > 0) return 'Entrega precisa de internet. Sem internet, só venda no balcão.';
  return null;
};

// Efeito de uma operação da fila no estado local (sem disparar eventos)
const upsertById = <T extends { id: string }>(list: T[], item: T): T[] =>
  list.some(x => x.id === item.id) ? list.map(x => (x.id === item.id ? item : x)) : [...list, item];

// ─── Histórico das telas (vendas, pedidos, caixa, financeiro…) ───────────────
// Essas listas não vêm no snapshot: são carregadas quando a tela abre. Cada vez
// que chegam do servidor, vão também para o disco; sem internet, a tela abre
// com a última cópia (e o que foi feito offline aparece por cima).
type LazyKey = 'sales' | 'returns' | 'orders' | 'purchaseOrders' | 'cashflow' | 'registers'
  | 'consumptions' | 'payables' | 'receivables' | 'managerAuthLogs';
const LAZY_KEYS: LazyKey[] = ['sales', 'returns', 'orders', 'purchaseOrders', 'cashflow', 'registers',
  'consumptions', 'payables', 'receivables', 'managerAuthLogs'];
const lazyDiskKey = (k: LazyKey) => `lazy-${k.toLowerCase()}`;
const lazyLoadedFromServer = (k: LazyKey): boolean => {
  switch (k) {
    case 'sales': return _salesLoaded;
    case 'returns': return _returnsLoaded;
    case 'orders': return _ordersLoaded;
    case 'purchaseOrders': return _purchaseOrdersLoaded;
    case 'cashflow': case 'registers': case 'consumptions': return _cashflowLoaded;
    case 'payables': return _payablesLoaded;
    case 'receivables': return _receivablesLoaded;
    case 'managerAuthLogs': return _logsLoaded;
  }
};
const lazySaveTimers = new Map<LazyKey, ReturnType<typeof setTimeout>>();
const scheduleLazySave = (k: LazyKey) => {
  if (!isDesktopOffline() || lazySaveTimers.has(k)) return;
  lazySaveTimers.set(k, setTimeout(() => {
    lazySaveTimers.delete(k);
    // Só o que veio do servidor: com operações na fila a memória já tem coisas
    // feitas offline, que não podem virar "cópia do servidor"
    if (!isOnline() || offlineQueue.length > 0 || !lazyLoadedFromServer(k)) return;
    void offlineSet(lazyDiskKey(k), (state as any)[k]);
  }, 3_000));
};

// Telas que abriram com a cópia do disco: recarregam do servidor quando a internet voltar
const lazyReloadOnReconnect = new Set<() => Promise<void>>();

/** Sem internet: preenche as listas com a última cópia do disco. */
const hydrateLazyFromDisk = async (keys: LazyKey[], reload: () => Promise<void>) => {
  if (!isDesktopOffline()) return;
  lazyReloadOnReconnect.add(reload);
  for (const k of keys) {
    const saved = await offlineGet<any[]>(lazyDiskKey(k));
    if (!Array.isArray(saved)) continue;
    // O que já está na memória (ex.: vendas feitas offline) fica por cima
    const current: any[] = (state as any)[k] || [];
    const byId = new Map<string, any>(saved.map(x => [x.id, x]));
    for (const x of current) if (x?.id) byId.set(x.id, x);
    (state as any)[k] = [...byId.values()];
    window.dispatchEvent(new Event(`${k}Updated`));
  }
};

const applyOfflineOpLocally = (op: OfflineOp) => {
  switch (op.kind) {
    case 'registerOpen':
      state.registers = upsertById(state.registers, op.register);
      break;
    case 'registerClose':
      state.registers = state.registers.map(r => r.id === op.registerId
        ? { ...r, status: 'closed', closedAt: op.closedAt, countedCash: op.countedCash ?? undefined, closedOffline: true } as CashRegister
        : r);
      break;
    case 'cashEntry':
      state.cashflow = [op.entry, ...state.cashflow.filter(c => c.id !== op.entry.id)];
      break;
    case 'customer': {
      const prev = state.customers.find(c => c.id === op.customer.id);
      // Crédito nunca vem da fila (ver queueOfflineCustomer): mantém o conhecido
      state.customers = upsertById(state.customers, { ...op.customer, credit: prev?.credit ?? op.customer.credit ?? 0 } as Customer);
      break;
    }
    default:
      applyStockChangesLocally(op.stockChanges);
      state.sales = upsertById(state.sales as any[], { ...op.sale }) as Sale[];
      if (op.cashFlowEntries.length > 0) {
        const ids = new Set(op.cashFlowEntries.map(c => c.id));
        state.cashflow = [...op.cashFlowEntries, ...state.cashflow.filter(c => !ids.has(c.id))];
      }
  }
};

const persistOfflineQueue = async () => {
  const ok = await offlineSet(OFFLINE_QUEUE_KEY, offlineQueue);
  await offlineSet(OFFLINE_FAILED_KEY, offlineFailed);
  emitOfflineStatus();
  return ok;
};

/** Põe a operação na fila; só dá como feita depois de gravada no disco. */
const enqueueOfflineOp = async (op: OfflineOp): Promise<boolean> => {
  const key = offlineOpKey(op);
  if (offlineQueue.some(q => offlineOpKey(q) === key)) return true;
  offlineQueue = [...offlineQueue, op];
  const saved = await persistOfflineQueue();
  if (!saved) {
    offlineQueue = offlineQueue.filter(q => offlineOpKey(q) !== key);
    emitOfflineStatus();
  } else if (isOnline()) {
    // A internet já voltou (ou nem tinha caído de vez): envia logo
    void flushOfflineQueue();
  }
  return saved;
};

const opBase = (): OfflineOpBase => ({
  queuedAt: new Date().toISOString(),
  operatorName: currentUserData?.name || currentUserData?.username,
});

const enqueueOfflineSale = async (
  sale: Sale,
  stockChanges: CheckoutStockChange[],
  cashFlowEntries: CashFlow[],
): Promise<{ ok: boolean; error?: string; total?: number; offline?: boolean }> => {
  const blocked = getOfflineBlockReason(sale as any);
  if (blocked) return { ok: false, error: `Sem internet. ${blocked}` };
  if (offlineQueue.some(q => isOfflineSaleOp(q) && q.sale.id === sale.id)) return { ok: true, total: sale.total, offline: true };
  const saved = await enqueueOfflineOp({ ...opBase(), kind: 'sale', sale, stockChanges, cashFlowEntries });
  if (!saved) return { ok: false, error: 'Sem internet e não foi possível guardar a venda neste computador.' };
  applyCheckoutLocally(sale, stockChanges, cashFlowEntries, sale.total);
  return { ok: true, total: sale.total, offline: true };
};

const NOT_SAVED = 'Sem internet e não foi possível guardar neste computador.';

/** Abre o caixa sem internet: entra na fila (antes das vendas dele). */
export const queueOfflineRegisterOpen = async (register: CashRegister): Promise<{ ok: boolean; error?: string }> => {
  const op: OfflineOp = { ...opBase(), kind: 'registerOpen', register };
  if (!(await enqueueOfflineOp(op))) return { ok: false, error: NOT_SAVED };
  applyOfflineOpLocally(op);
  window.dispatchEvent(new Event('registersUpdated'));
  return { ok: true };
};

/** Fecha o caixa sem internet. Vira oficial quando a fila sobe (o servidor recalcula tudo). */
export const queueOfflineRegisterClose = async (params: {
  registerId: string; countedCash: number | null; closedBy: string; approval: OfflineApproval;
}): Promise<{ ok: boolean; error?: string; closedAt?: string }> => {
  const closedAt = new Date().toISOString();
  const op: OfflineOp = { ...opBase(), kind: 'registerClose', ...params, closedAt };
  if (!(await enqueueOfflineOp(op))) return { ok: false, error: NOT_SAVED };
  applyOfflineOpLocally(op);
  window.dispatchEvent(new Event('registersUpdated'));
  return { ok: true, closedAt };
};

/** Cliente novo/alterado sem internet. O crédito não vai junto (só o servidor mexe nele). */
const queueOfflineCustomer = async (customer: Customer): Promise<boolean> => {
  const { credit: _credit, ...rest } = customer as any;
  const op: OfflineOp = { ...opBase(), kind: 'customer', customer: rest as Customer };
  if (!(await enqueueOfflineOp(op))) return false;
  applyOfflineOpLocally(op);
  window.dispatchEvent(new Event('customersUpdated'));
  return true;
};

const sendOfflineOp = (op: OfflineOp): Promise<Response> => {
  const json = (url: string, body: unknown, method = 'POST') => apiFetch(url, {
    method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), timeoutMs: 30000,
  });
  switch (op.kind) {
    case 'registerOpen':
      return json(`/api/cashRegister/${op.register.id}`, op.register, 'PUT');
    case 'cashEntry': {
      const { approval } = op;
      return json('/api/cashFlow/manual', {
        id: op.entry.id, type: op.entry.type, amount: op.entry.amount, description: op.entry.description,
        registerId: op.entry.registerId, paymentMethod: op.entry.paymentMethod, date: op.entry.date,
        offline: true,
        ...(approval ? { offlineApproval: { credId: approval.credId, proof: approval.proof, approvedAt: approval.approvedAt } } : {}),
      });
    }
    case 'registerClose':
      return json(`/api/cashRegister/${op.registerId}/close`, {
        ...(op.countedCash != null ? { countedCash: op.countedCash } : {}),
        closedBy: op.closedBy,
        offline: true,
        offlineClosedAt: op.closedAt,
        offlineApproval: { credId: op.approval.credId, proof: op.approval.proof, approvedAt: op.approval.approvedAt },
      });
    case 'customer':
      return json(`/api/customer/${op.customer.id}`, op.customer, 'PUT');
    default:
      return json('/api/checkout', {
        sale: op.sale, stockChanges: op.stockChanges, cashFlowEntries: op.cashFlowEntries,
        offline: true, offlineQueuedAt: op.queuedAt,
      });
  }
};

/** Envia as vendas da fila, na ordem em que foram feitas. */
export const flushOfflineQueue = async (): Promise<void> => {
  if (!isDesktopOffline() || offlineSyncing || offlineQueue.length === 0 || !currentSessionId) return;
  offlineSyncing = true;
  offlineNeedsLogin = false;
  emitOfflineStatus();
  let synced = 0;
  let syncedSales = 0;
  const shortages: { productName: string; shortage: number }[] = [];
  try {
    while (offlineQueue.length > 0) {
      const item = offlineQueue[0];
      let res: Response;
      try {
        res = await sendOfflineOp(item);
      } catch (err) {
        if (isNetworkError(err)) { setOnlineState(false); requestConnectivityProbe(); }
        break; // sem conexão: tenta de novo depois
      }
      if (res.status === 401) { offlineNeedsLogin = true; break; }
      if (res.status >= 500 || res.status === 429) break; // servidor instável: tenta depois
      const body = await res.json().catch(() => ({} as any));
      offlineQueue = offlineQueue.slice(1);
      // Caixa já fechado no servidor (ex.: reenvio depois de um timeout) = feito
      const alreadyDone = item.kind === 'registerClose' && res.status === 409 && body?.code === 'ALREADY_CLOSED';
      if (res.ok || alreadyDone) {
        synced++;
        if (isOfflineSaleOp(item)) {
          syncedSales++;
          for (const s of body.stockShortages || []) shortages.push({ productName: s.productName, shortage: s.shortage });
        }
      } else {
        // Recusada pelo servidor (ex.: autorização vencida): fica guardada
        // para o gerente ver — nunca é descartada sozinha.
        offlineFailed = [...offlineFailed, { ...item, error: body.error || `Erro ${res.status}` }];
      }
      await persistOfflineQueue();
    }
  } finally {
    offlineSyncing = false;
    emitOfflineStatus();
  }
  if (synced > 0) {
    setOnlineState(true);
    window.dispatchEvent(new CustomEvent('offlineSalesSynced', { detail: { synced, sales: syncedSales, shortages } }));
    void refreshAllData();
    refreshLoadedLazyModels();
  }
};

/** Coloca as vendas recusadas de volta na fila e tenta enviar de novo. */
export const retryFailedOfflineSales = async () => {
  if (offlineFailed.length === 0) return;
  offlineQueue = [...offlineFailed.map(({ error: _e, ...q }) => q), ...offlineQueue];
  offlineFailed = [];
  await persistOfflineQueue();
  await flushOfflineQueue();
};

const initOfflineMode = async () => {
  if (offlineInitDone || !isDesktopOffline()) return;
  offlineInitDone = true;
  await initDesktopConnectivity();
  offlineQueue = (await offlineGet<OfflineOp[]>(OFFLINE_QUEUE_KEY)) || [];
  offlineFailed = (await offlineGet<OfflineOp[]>(OFFLINE_FAILED_KEY)) || [];
  emitOfflineStatus();
  // A cópia do sistema é baixada pelo app assim que a tela abre; confere de
  // tempos em tempos até ela estar no disco (para o aviso "pronto").
  const checkCopy = async (tries: number) => {
    if (await desktopHasCopy()) { markOfflineReady('copy'); return; }
    if (tries > 0) setTimeout(() => void checkCopy(tries - 1), 3_000);
  };
  void checkCopy(200);
  // Qualquer mudança vinda do servidor (estoque, cliente, caixa, preço)
  // atualiza o snapshot — sem internet, o PDV vende pelo último estado.
  for (const ev of ['productsUpdated', 'customersUpdated', 'registersUpdated', 'settingsUpdated', 'categoriesUpdated']) {
    window.addEventListener(ev, () => { if (isOnline() && offlineQueue.length === 0) scheduleOfflineSnapshot(); });
  }
  for (const k of LAZY_KEYS) window.addEventListener(`${k}Updated`, () => scheduleLazySave(k));
  // Com internet, já baixa o histórico das telas (vendas, pedidos, caixa,
  // financeiro) para elas abrirem sem internet mesmo sem terem sido visitadas.
  const prefetchForOffline = () => {
    if (!isOnline() || !currentSessionId) return;
    void loadHistoricalData(['sales', 'orders', 'cashflow', 'returns', 'finance']);
    void ensurePurchaseOrdersLoaded();
  };
  if (_initialSyncComplete) setTimeout(prefetchForOffline, 1_000);
  else window.addEventListener('initialSyncComplete', () => setTimeout(prefetchForOffline, 1_000), { once: true });
  onConnectivityChange((online) => {
    emitOfflineStatus();
    // Caiu a conexão: grava agora o último estado (se houver mudança pendente)
    if (!online && snapshotTimer) writeOfflineSnapshot();
    if (online) {
      void flushOfflineQueue().then(() => {
        void refreshAllData();
        refreshLoadedLazyModels();
        const reloads = [...lazyReloadOnReconnect];
        lazyReloadOnReconnect.clear();
        reloads.forEach(r => void r());
        void refreshOfflineApprovalBundle(true);
      });
    }
  });
};

export const getSessionId = () => currentSessionId;

type ApiFetchInit = RequestInit & {
  timeoutMs?: number;
};

// Electron com cópia embutida (file://, instaladores antigos): URL base do servidor.
// No navegador e no app desktop v1.1+ (que abre o site direto) fica vazio → mesma origem.
const API_BASE: string = (() => {
  try {
    if (window.location.protocol !== 'file:') return '';
    return (window as any).electronAPI?.apiBase ?? '';
  } catch { return ''; }
})();

export const apiFetch = async (input: RequestInfo | URL, init: ApiFetchInit = {}) => {
  if (API_BASE && typeof input === 'string' && input.startsWith('/')) {
    input = API_BASE + input;
  }
  const { timeoutMs, ...requestInit } = init;
  const headers: Record<string, string> = {
    ...(requestInit.headers as Record<string, string> || {}),
  };
  const sessionIdToUse = temporarySessionId || currentSessionId;
  if (sessionIdToUse) {
    headers['X-Session-Id'] = sessionIdToUse;
  }
  const doFetch = () =>
    timeoutMs && timeoutMs > 0
      ? fetchWithTimeout(input, { ...requestInit, headers }, timeoutMs)
      : fetch(input, { ...requestInit, headers });
  const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const response = await doFetch();
  // #region debug-point system-perf-apiFetch
  try {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url;
    reportSystemPerfDebug('A', 'data.ts:apiFetch', 'apiFetch finished', {
      url,
      method: (requestInit.method || 'GET').toString().toUpperCase(),
      status: response.status,
      ok: response.ok,
      timeoutMs: timeoutMs || 0,
      durationMs: Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt),
    });
  } catch {}
  // #endregion
  if (response.status === 401) {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url;
    // Login/logout não entram nessa proteção (não há sessão válida a defender ali),
    // mas /api/auth/me precisa do mesmo retry que qualquer outra rota autenticada —
    // sem isso, um restart momentâneo do servidor (ex: deploy) derruba a sessão na
    // hora em vez de só tentar de novo, mesmo com o token ainda válido no banco.
    if (!url.includes('/api/auth/login') && !url.includes('/api/auth/logout') && currentSessionId) {
      // Aguarda 3s e tenta novamente antes de deslogar — protege contra restart momentâneo do servidor
      await new Promise(r => setTimeout(r, 3000));
      const retry = await doFetch().catch(() => null);
      if (retry && retry.status !== 401) return retry;
      // Só desloga se o retry também falhar com 401
      clearSession();
      window.dispatchEvent(new CustomEvent('session:expired'));
    }
  }
  return response;
};

export const runWithAuthorizedSession = async <T>(sessionId: string | undefined, action: () => Promise<T> | T): Promise<T> => {
  const previousTemporarySessionId = temporarySessionId;
  temporarySessionId = sessionId || null;
  try {
    return await action();
  } finally {
    temporarySessionId = previousTemporarySessionId;
  }
};

// --- ESTADO GLOBAL EM MEMÓRIA ---
let state: AppState = {
  products: [],
  categories: [],
  units: [],
  customers: [],
  sales: [],
  registers: [],
  cashflow: [],
  consumptions: [],
  orders: [],
  users: [],
  roles: [],
  settings: withCompanySettingsDefaults(),
  returns: [],
  integrations: {
    ifood: { active: false, clientId: '', clientSecret: '', merchantId: '' },
    ze: { active: false, clientId: '', clientSecret: '' },
    autoPolling: false
  },
  managerAuthLogs: [],
  payables: [],
  receivables: [],
  purchaseOrders: [],
  employees: [],
  employeeAdvances: [],
  employeeSettlements: [],
};

// --- API SYNC HELPERS ---
const isAbortError = (err: unknown) =>
  !!err && (
    (err as any).name === 'AbortError' ||
    (err instanceof DOMException && err.name === 'AbortError')
  );

const logFriendlyTimeout = (context: string, timeoutMs: number) => {
  console.warn(`[sync] Timeout amigavel em ${context} apos ${Math.round(timeoutMs / 1000)}s. O sistema continuara usando os dados leves e pode tentar novamente depois.`);
};

const fetchWithTimeout = async (input: RequestInfo | URL, init: RequestInit = {}, timeoutMs = 15000) => {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timeoutId);
  }
};

const syncWithPrisma = async (collection: string, data: any) => {
  try {
    const res = await fetchWithTimeout(`/api/${collection}/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data)
    });
    if (!res.ok) {
      const contentType = res.headers.get('content-type') || '';
      let details: any = null;
      try {
        details = contentType.includes('application/json') ? await res.json() : await res.text();
      } catch {
        details = null;
      }
      console.error(`Falha ao sincronizar ${collection}:`, res.status, details);
    }
    return res.ok;
  } catch (err) {
    if (isAbortError(err)) {
      logFriendlyTimeout(`sincronizar ${collection}`, 15000);
      return false;
    }
    console.error(`Falha ao sincronizar ${collection}:`, err);
    return false;
  }
};

const deleteFromPrisma = async (collection: string, id: string) => {
  try {
    const res = await fetchWithTimeout(`/api/${collection}/${id}`, {
      method: 'DELETE'
    });
    return res.ok;
  } catch (err) {
    if (isAbortError(err)) {
      logFriendlyTimeout(`excluir ${collection}/${id}`, 15000);
      return false;
    }
    console.error(`Falha ao excluir ${collection}/${id}:`, err);
    return false;
  }
};

const fetchFromPrisma = async (collection: string) => {
  try {
    const res = await fetchWithTimeout(`/api/${collection}`, {}, 15000);
    if (res.ok) return await res.json();
  } catch (err) {
    if (isAbortError(err)) {
      logFriendlyTimeout(`buscar ${collection}`, 15000);
      return null;
    }
    console.error(`Falha ao buscar ${collection}:`, err);
  }
  return null;
};

// --- SOCKET.IO + POLLING DE BACKUP PARA TEMPO REAL ---
const REALTIME_POLLING_INTERVAL_MS = 30000; // 30s — rede de fallback caso um evento de socket se perca durante uma micro-queda; o socket segue sendo o caminho principal em tempo real
let pollingInterval: NodeJS.Timeout | null = null;
let isRefreshingAllData = false;
let refreshAllDataQueued = false;
let _lastFullSync = 0;
let _lastFullFastSync = 0;
let removeRealtimeRefreshListeners: (() => void) | null = null;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let _socket: any = null;
// Lazy loading flags — true após o primeiro fetch; resetados no login/logout ou invalidação por socket
let _salesLoaded = false;
let _salesWindowDays = 0; // 0 = não carregado, 30 = parcial, 90 = completo
let _returnsLoaded = false;
let _ordersLoaded = false;
let _purchaseOrdersLoaded = false;
let _cashflowLoaded = false;
let _payablesLoaded = false;
let _receivablesLoaded = false;
let _employeesLoaded = false;
let _logsLoaded = false;
let _productImagesLoaded = false;

// Targeted sync: fetch only the model that changed instead of all 14 tables
const MODEL_REFRESH: Record<string, { key: string; url: string }> = {
  products:            { key: 'products',      url: '/api/products' },
  product:             { key: 'products',      url: '/api/products' }, // singular emitido pelo data:push
  sale:                { key: 'sales',         url: '/api/sale' },
  cashRegister:        { key: 'registers',     url: '/api/cashRegister' },
  cashFlow:            { key: 'cashflow',      url: '/api/cashFlow' },
  presale:             { key: 'orders',        url: '/api/presale' },
  customer:            { key: 'customers',     url: '/api/customer' },
  category:            { key: 'categories',    url: '/api/category' },
  unit:                { key: 'units',         url: '/api/unit' },
  user:                { key: 'users',         url: '/api/user' },
  role:                { key: 'roles',         url: '/api/role' },
  internalConsumption: { key: 'consumptions',  url: '/api/internalConsumption' },
  companySettings:     { key: 'settings',      url: '/api/companySettings' },
  payable:             { key: 'payables',      url: '/api/payable' },
  receivable:          { key: 'receivables',   url: '/api/receivable' },
};

const pendingRefresh = new Map<string, ReturnType<typeof setTimeout>>();

// Estoque atual de todos os produtos (só id+stock, poucos KB). Atualiza o
// estado local e avisa as telas só se algo mudou.
let _stockLevelsInFlight: Promise<void> | null = null;
export const refreshStockLevels = (): Promise<void> => {
  if (!currentSessionId) return Promise.resolve();
  if (_stockLevelsInFlight) return _stockLevelsInFlight;
  _stockLevelsInFlight = (async () => {
    try {
      const res = await apiFetch('/api/products/stock-levels', { timeoutMs: 10000 });
      if (!res.ok) return;
      const rows = await res.json().catch(() => null) as { id: string; stock: number }[] | null;
      if (!Array.isArray(rows)) return;
      const byId = new Map(rows.map(r => [r.id, Number(r.stock)]));
      let changed = false;
      const next = state.products.map(p => {
        const stock = byId.get(p.id);
        if (stock === undefined || stock === p.stock) return p;
        changed = true;
        return { ...p, stock };
      });
      if (changed) {
        state.products = next;
        window.dispatchEvent(new Event('productsUpdated'));
      }
    } catch { /* o polling de backup recupera */ } finally {
      _stockLevelsInFlight = null;
    }
  })();
  return _stockLevelsInFlight;
};

const refreshSingleModel = async (model: string) => {
  // productStock: venda/ajuste/recebimento em outro terminal ou aba. O sync
  // leve (applyFastSync) NÃO traz produtos — sem refreshStockLevels o PDV
  // aberto ficava com o estoque antigo por até 5 min.
  if (model === 'productStock') {
    void applyFastSync();
    void refreshStockLevels();
    return;
  }
  // Modelos lazy: atualiza só se já carregado; senão marca como sujo para próxima abertura da tela
  if (model === 'sale' || model === 'productReturn') {
    if (model === 'sale') {
      if (_salesLoaded) void ensureSalesLoaded(true); else _salesLoaded = false;
      return;
    }
    if (_returnsLoaded) void ensureReturnsLoaded(true); else _returnsLoaded = false;
    return;
  }
  if (model === 'presale') {
    if (_ordersLoaded) void ensureOrdersLoaded(true); else _ordersLoaded = false;
    return;
  }
  if (model === 'purchaseOrder') {
    if (_purchaseOrdersLoaded) void ensurePurchaseOrdersLoaded(true); else _purchaseOrdersLoaded = false;
    return;
  }
  if (model === 'cashFlow' || model === 'internalConsumption') {
    if (_cashflowLoaded) void ensureCashFlowLoaded(true); else _cashflowLoaded = false;
    return;
  }
  // Pix novo lido do celular: a tela "Pix Recebidos" busca de novo
  if (model === 'pixNotification') {
    window.dispatchEvent(new Event('pixNotificationsUpdated'));
    return;
  }
  if (model === 'managerAuthLog') {
    if (_logsLoaded) void ensureLogsLoaded(true); else _logsLoaded = false;
    return;
  }
  if (model === 'employee' || model === 'employeeAdvance') {
    if (_employeesLoaded) void ensureEmployeesLoaded(true); else _employeesLoaded = false;
    return;
  }
  // cashRegister: atualiza fast sync imediatamente + cashflow se já carregado
  if (model === 'cashRegister') {
    void applyFastSync();
    if (_cashflowLoaded) void ensureCashFlowLoaded(true);
    return;
  }
  // Modelos do fast sync: atualiza direto
  const cfg = MODEL_REFRESH[model];
  if (!cfg) return;
  try {
    const res = await apiFetch(cfg.url);
    if (!res.ok) return;
    const data = await res.json();
    if (cfg.key === 'settings') {
      const s = Array.isArray(data) ? data[0] : data;
      if (s) state.settings = withCompanySettingsDefaults(s);
    } else if (cfg.key === 'roles') {
      const merged = ensureDefaultRoles(Array.isArray(data) ? data : []);
      state.roles = merged;
    } else {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (state as any)[cfg.key] = data;
    }
    window.dispatchEvent(new Event(`${cfg.key}Updated`));
  } catch { /* silent — fallback polling will recover */ }
};

// Push direto: recebe o registro alterado e atualiza o estado local sem HTTP extra
const applyDataPush = (model: string, action: 'create' | 'update' | 'delete', record: any) => {
  if (model === 'companySettings') {
    if (action !== 'delete' && record) {
      // O push vem sem logoUrl (payload leve) — preserva a logo em memória
      // e re-busca em background caso ela tenha sido alterada
      const preservedLogo = state.settings?.logoUrl;
      state.settings = withCompanySettingsDefaults(
        record.logoUrl !== undefined ? record : { ...record, logoUrl: preservedLogo }
      );
      if (record.logoUrl === undefined) void fetchCompanyLogo(true);
    }
    window.dispatchEvent(new Event('settingsUpdated'));
    window.dispatchEvent(new Event('companySettingsUpdated'));
    return;
  }
  const cfg = MODEL_REFRESH[model];
  if (!cfg || cfg.key === 'settings') return; // desconhecido → fallback via data:changed
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const arr: any[] = (state as any)[cfg.key];
  if (!Array.isArray(arr)) return;
  if (action === 'create') {
    if (!arr.some((item: any) => item.id === record.id)) (state as any)[cfg.key] = [...arr, record];
  } else if (action === 'update') {
    const exists = arr.some((item: any) => item.id === record.id);
    (state as any)[cfg.key] = exists
      ? arr.map((item: any) => item.id === record.id ? record : item)
      : [...arr, record];
    if (cfg.key === 'roles') state.roles = ensureDefaultRoles(state.roles);
  } else if (action === 'delete') {
    (state as any)[cfg.key] = arr.filter((item: any) => item.id !== record.id);
  }
  window.dispatchEvent(new Event(`${cfg.key}Updated`));
};

// Vendas, caixa e pedidos são carregados sob demanda e NÃO vêm no sync leve
// (refreshAllData). Se o aviso do socket se perde — aba em segundo plano,
// queda e reconexão —, a tela Início e o Caixa ficavam com os números
// parados até a próxima venda ou um F5. Recarrega só o que já está aberto.
const refreshLoadedLazyModels = () => {
  if (_salesLoaded) void ensureSalesLoaded(true);
  if (_cashflowLoaded) void ensureCashFlowLoaded(true);
  if (_ordersLoaded) void ensureOrdersLoaded(true);
};

const connectSocket = () => {
  if (_socket) return;
  if (typeof window !== 'undefined' && window !== window.parent) return; // nunca em iframe
  // Dynamic import so socket.io-client doesn't break SSR/build
  import('socket.io-client').then(({ io }) => {
    // A sessão vai no handshake: sem ela o servidor trata a conexão como
    // pública e só manda o aviso `data:changed`, nunca o registro completo.
    // Função (e não objeto) pra reenviar a sessão atual a cada reconexão.
    _socket = io(API_BASE || window.location.origin, {
      transports: ['websocket', 'polling'],
      auth: (cb: (data: { sessionId: string | null }) => void) => cb({ sessionId: currentSessionId }),
    });
    _socket.on('data:push', ({ model, action, record }: { model: string; action: 'create' | 'update' | 'delete'; record: any }) => {
      applyDataPush(model, action, record);
    });
    _socket.on('data:changed', ({ model }: { model?: string }) => {
      if (!model) { void refreshAllData(); return; }
      // Debounce 250ms per model — collapses rapid-fire events into one fetch
      if (pendingRefresh.has(model)) clearTimeout(pendingRefresh.get(model)!);
      pendingRefresh.set(model, setTimeout(() => {
        pendingRefresh.delete(model);
        void refreshSingleModel(model);
      }, 250));
    });
    let _firstConnect = true;
    _socket.on('connect', () => {
      if (offlineQueue.length > 0) void flushOfflineQueue();
      if (_firstConnect) {
        _firstConnect = false;
        console.log('⚡ Socket.io conectado — sincronização em tempo real ativa');
      } else {
        // RECONEXÃO: eventos data:changed emitidos enquanto o socket esteve
        // fora NÃO são reenviados pelo Socket.io. Sem re-sincronizar aqui, o
        // terminal ficava com dado velho até o polling de backup (a causa raiz
        // do "às vezes não atualiza"). Um refresh completo recupera tudo que
        // mudou durante a queda.
        console.log('🔄 Socket.io reconectado — re-sincronizando dados');
        void refreshAllData();
        refreshLoadedLazyModels();
      }
    });
    _socket.on('disconnect', (reason: string) => console.log(`⚠️ Socket.io desconectado: ${reason}`));
  }).catch(console.error);
};

export const initializeDataPolling = async () => {
  // App desktop: fila de vendas offline + dados guardados no computador.
  // Carrega o snapshot ANTES do sync — sem internet é dele que o PDV vende.
  if (isDesktopOffline()) {
    await initOfflineMode();
    if (currentSessionId) await hydrateFromOfflineSnapshot();
  }

  // Se já existe sessão salva, libera a UI imediatamente e carrega dados em background.
  // Isso elimina o spinner longo em recarregamentos — o usuário vê a tela de imediato
  // com skeletons enquanto os dados chegam, em vez de uma tela branca por vários segundos.
  if (currentSessionId && !_dataReady) {
    _dataReady = true;
    window.dispatchEvent(new Event('dataReady'));

  }

  // Vendas feitas offline em outra abertura do app: envia antes do sync,
  // pra o estoque que chega do servidor já estar com elas descontadas.
  await flushOfflineQueue();

  // Carrega somente o sync leve no bootstrap. O historico pesado fica sob demanda por tela.
  await refreshAllData();

  // Pré-carrega histórico de caixa em background após o sync inicial para eliminar o delay
  // ao abrir a tela de Caixa. Não bloqueia — acontece 2,5s depois que a UI já está visível.
  setTimeout(() => { if (currentSessionId && !_cashflowLoaded) void ensureCashFlowLoaded(); }, 2500);
  // Pré-carrega vendas em background para que a tela de Vendas abra instantaneamente.
  // 1 s após cashflow (1,5 s) — janela de 30 dias é leve o suficiente para rodar cedo.
  setTimeout(() => { if (currentSessionId && !_salesLoaded) void ensureSalesLoaded(); }, 1000);
  // Carrega imageUrl dos produtos em background — stripada do sync/fast para reduzir payload de polling
  setTimeout(() => { if (currentSessionId && !_productImagesLoaded) void ensureProductImagesLoaded(); }, 2000);
  // Conecta via Socket.io para push em tempo real
  if (typeof window !== 'undefined') {
    connectSocket();
  }

  if (!removeRealtimeRefreshListeners && typeof window !== 'undefined') {
    const handleRealtimeRefresh = () => {
      if (document.visibilityState === 'visible') {
        // Ao voltar para a aba (ex.: acertou o estoque em outra aba e voltou
        // pro PDV), o estoque é conferido NA HORA — aba em segundo plano tem
        // os timers atrasados pelo navegador e o aviso do socket podia ficar
        // parado. O resto re-sincroniza se passaram 10s desde o último sync.
        void refreshStockLevels();
        if (Date.now() - _lastFullSync > 10_000) {
          void refreshAllData();
          refreshLoadedLazyModels();
        }
      }
    };

    window.addEventListener('focus', handleRealtimeRefresh);
    document.addEventListener('visibilitychange', handleRealtimeRefresh);

    removeRealtimeRefreshListeners = () => {
      window.removeEventListener('focus', handleRealtimeRefresh);
      document.removeEventListener('visibilitychange', handleRealtimeRefresh);
    };
  }

  // Polling de backup (30s) para cobrir reconexões e casos extremos
  if (!pollingInterval) {
    pollingInterval = setInterval(async () => {
      if (offlineQueue.length > 0) await flushOfflineQueue();
      await refreshAllData();
      // Socket fora do ar: nenhum aviso de venda/caixa chega — busca direto.
      // Com o socket conectado não precisa (evita baixar as vendas a cada 30s).
      if (_socket && !_socket.connected) refreshLoadedLazyModels();
    }, REALTIME_POLLING_INTERVAL_MS);
  }
};

export const initializeIframeMode = async (productId: string): Promise<void> => {
  console.log('[ProductEdit] opening product', productId);

  // Dispara dataReady imediatamente — restoreSessionFromServer já validou a sessão antes desta
  // chamada. O formulário é exibido instantaneamente; dados carregam em background via eventos.
  if (!_dataReady) {
    _dataReady = true;
    window.dispatchEvent(new Event('dataReady'));
  }
  if (!_initialSyncComplete) {
    _initialSyncComplete = true;
    window.dispatchEvent(new Event('initialSyncComplete'));
  }

  try {
    const [pRes, sRes, cRes] = await Promise.all([
      apiFetch(`/api/products/${productId}`),
      apiFetch('/api/companySettings'),
      apiFetch('/api/category'),
    ]);

    if (pRes.ok) {
      const product = await pRes.json() as Product;
      state.products = [product];
      window.dispatchEvent(new Event('productsUpdated'));
      console.log('[ProductEdit] product loaded', product?.name);
    } else {
      console.error('[ProductEdit] failed to load product — HTTP', pRes.status);
    }

    if (sRes.ok) {
      const data = await sRes.json();
      state.settings = withCompanySettingsDefaults(Array.isArray(data) ? data[0] : data);
      window.dispatchEvent(new Event('settingsUpdated'));
    }

    if (cRes.ok) {
      state.categories = await cRes.json() as Category[];
      window.dispatchEvent(new Event('categoriesUpdated'));
    }

    console.log('[ProductEdit] dependencies loaded');
  } catch (error) {
    console.error('[ProductEdit] failed', error);
  }
};

export const stopDataPolling = () => {
  if (pollingInterval) {
    clearInterval(pollingInterval);
    pollingInterval = null;
    console.log("⏹️ Polling parado");
  }
  if (removeRealtimeRefreshListeners) {
    removeRealtimeRefreshListeners();
    removeRealtimeRefreshListeners = null;
  }
  if (_socket) {
    _socket.disconnect();
    _socket = null;
  }
};

export const syncInitialData = async () => {
  await refreshAllData();
};

// Busca logoUrl separadamente (não vem no sync/fast para evitar 2 MB por polling).
// fresh=true fura o cache HTTP de 1h — usado quando a logo acabou de ser alterada.
export const fetchCompanyLogo = async (fresh = false): Promise<void> => {
  try {
    const res = await apiFetch(companyLogoUrl(fresh));
    if (!res.ok) return;
    const data = await res.json().catch(() => null);
    if (data && data.logoUrl !== undefined) {
      if (!state.settings) state.settings = withCompanySettingsDefaults({} as CompanySettings);
      state.settings.logoUrl = data.logoUrl;
      window.dispatchEvent(new Event('settingsUpdated'));
    }
  } catch {}
};

const FAST_SYNC_KEYS: Record<string, string> = {
  products: 'products',
  category: 'categories',
  unit: 'units',
  customer: 'customers',
  cashRegister: 'registers',
  companySettings: 'settings',
  user: 'users',
  role: 'roles',
};

// Aplica dados do /api/sync/fast ao estado e dispara eventos
const applyFastSync = async (): Promise<boolean> => {
  if (!currentSessionId) return false;
  const now = Date.now();
  const shouldUseLight = _fastSyncDone && (now - _lastFullFastSync) < 5 * 60_000;
  const url = shouldUseLight ? '/api/sync/fast?light=1' : '/api/sync/fast';
  const res = await apiFetch(url, { timeoutMs: 10000 });
  if (!res.ok) return false;
  const fastData = await res.json().catch(() => null);
  if (!fastData || typeof fastData !== 'object') return false;
  if (!shouldUseLight) _lastFullFastSync = now;
  let settingsTouched = false;
  for (const [apiName, stateKey] of Object.entries(FAST_SYNC_KEYS)) {
    const data = (fastData as any)[apiName];
    if (!data) continue;
    if (stateKey === 'settings') {
      const s = Array.isArray(data) ? data[0] : data;
      if (s) {
        const existingLogo = state.settings?.logoUrl;
        state.settings = withCompanySettingsDefaults(s);
        // sync/fast não traz logoUrl (2 MB) — preservar o que já está em memória
        if (!state.settings.logoUrl && existingLogo) {
          state.settings.logoUrl = existingLogo;
        }
        settingsTouched = true;
      }
    } else if (stateKey === 'registers') {
      const incomingRegisters = Array.isArray(data) ? data : [];
      const preservedClosedRegisters = state.registers.filter(register => register.status === 'closed');
      const incomingIds = new Set(incomingRegisters.map(register => register.id));
      state.registers = [
        ...incomingRegisters,
        ...preservedClosedRegisters.filter(register => !incomingIds.has(register.id)),
      ];
    } else if (stateKey === 'roles') {
      const merged = ensureDefaultRoles(Array.isArray(data) ? data : []);
      state.roles = merged;
      if (merged.length !== (data as any[]).length) void syncWithPrisma('role', merged);
    } else if (stateKey === 'products') {
      // imageUrl foi stripada do sync/fast para reduzir payload (~74%).
      // Preserva imageUrl do estado anterior para não perder imagens já carregadas.
      const prevImageMap = new Map(
        state.products.filter(p => p.imageUrl).map(p => [p.id, p.imageUrl!])
      );
      state.products = (data as Product[]).map(p => ({
        ...p,
        imageUrl: p.imageUrl ?? prevImageMap.get(p.id),
      }));
    } else {
      (state as any)[stateKey] = data;
    }
    window.dispatchEvent(new Event(`${stateKey}Updated`));
  }
  if (settingsTouched || !shouldUseLight) {
    window.dispatchEvent(new Event('settingsUpdated'));
  }
  _fastSyncDone = true;
  // App desktop: guarda os dados no computador para vender se a internet cair.
  // Não grava enquanto há vendas na fila (o estoque do servidor ainda não as tem).
  if (offlineQueue.length === 0) scheduleOfflineSnapshot();
  if (!_dataReady) { _dataReady = true; window.dispatchEvent(new Event('dataReady')); }
  if (!_initialSyncComplete) {
    _initialSyncComplete = true;
    window.dispatchEvent(new Event('initialSyncComplete'));
  }
  return true;
};

// --- CARREGAMENTO LAZY (sob demanda por tela) ---

export type HistoricalDataSection = 'sales' | 'orders' | 'cashflow' | 'logs' | 'returns' | 'finance';

export const loadHistoricalData = async (
  sections: HistoricalDataSection[] = ['sales', 'orders', 'cashflow', 'logs', 'returns'],
  options: { force?: boolean } = {}
) => {
  const uniqueSections = Array.from(new Set(sections));
  const { force = false } = options;
  const tasks: Promise<void>[] = [];

  if (uniqueSections.includes('sales')) {
    tasks.push(ensureSalesLoaded(force));
  }
  if (uniqueSections.includes('returns')) {
    tasks.push(ensureReturnsLoaded(force));
  }
  if (uniqueSections.includes('orders')) {
    tasks.push(ensureOrdersLoaded(force));
  }
  if (uniqueSections.includes('cashflow')) {
    tasks.push(ensureCashFlowLoaded(force));
  }
  if (uniqueSections.includes('logs')) {
    tasks.push(ensureLogsLoaded(force));
  }
  if (uniqueSections.includes('finance')) {
    tasks.push(ensurePayablesLoaded(force));
    tasks.push(ensureReceivablesLoaded(force));
  }

  await Promise.all(tasks);
};

export const ensureSalesLoaded = async (force = false) => {
  if (_salesLoaded && !force) return;
  _salesLoaded = true; // otimista — evita fetches concorrentes
  _salesWindowDays = 30;
  try {
    // Carrega últimos 30 dias (backend default alterado de 90→30); ~3× menos dados
    const salesRes = await apiFetch('/api/sale', { timeoutMs: 15000 });
    if (salesRes.ok) {
      state.sales = await salesRes.json();
      window.dispatchEvent(new Event('salesUpdated'));
    }
  } catch {
    _salesLoaded = false;
    _salesWindowDays = 0;
    await hydrateLazyFromDisk(['sales'], () => ensureSalesLoaded(true));
  }
};

// Carrega histórico completo (90 dias) sob demanda — chamado pelo botão na tela de Vendas
export const loadFullSalesHistory = async (): Promise<void> => {
  try {
    const res = await apiFetch('/api/sale?days=90', { timeoutMs: 20000 });
    if (res.ok) {
      state.sales = await res.json();
      _salesWindowDays = 90;
      _salesLoaded = true;
      window.dispatchEvent(new Event('salesUpdated'));
    }
  } catch { /* silencioso */ }
};

/**
 * Histórico completo de um cliente, direto do servidor (sem o limite de 30/90
 * dias da listagem geral): vendas dele + contas a receber pendentes.
 * Devolve null sem internet ou em erro — a tela cai no que já está carregado.
 */
export type CustomerHistory = { sales: Sale[]; receivables: Receivable[] };
export const fetchCustomerHistory = async (customerId: string): Promise<CustomerHistory | null> => {
  try {
    const res = await apiFetch(`/api/customer-history/${encodeURIComponent(customerId)}`, { timeoutMs: 20000 });
    if (!res.ok) return null;
    const data = await res.json();
    return {
      sales: Array.isArray(data?.sales) ? data.sales : [],
      receivables: Array.isArray(data?.receivables) ? data.receivables : [],
    };
  } catch {
    return null;
  }
};

export const getSalesWindowDays = () => _salesWindowDays;
export const isSalesFullyLoaded = () => _salesWindowDays >= 90;

export const ensureReturnsLoaded = async (force = false) => {
  if (_returnsLoaded && !force) return;
  _returnsLoaded = true;
  try {
    const returnsRes = await apiFetch('/api/returns', { timeoutMs: 15000 });
    if (returnsRes.ok) {
      state.returns = await returnsRes.json();
      window.dispatchEvent(new Event('returnsUpdated'));
    }
  } catch {
    _returnsLoaded = false;
    await hydrateLazyFromDisk(['returns'], () => ensureReturnsLoaded(true));
  }
};

export const ensureOrdersLoaded = async (force = false) => {
  if (_ordersLoaded && !force) return;
  _ordersLoaded = true;
  try {
    const res = await apiFetch('/api/presale', { timeoutMs: 15000 });
    if (res.ok) {
      state.orders = await res.json();
      window.dispatchEvent(new Event('ordersUpdated'));
    }
  } catch {
    _ordersLoaded = false;
    await hydrateLazyFromDisk(['orders'], () => ensureOrdersLoaded(true));
  }
};

export const ensurePurchaseOrdersLoaded = async (force = false) => {
  if (_purchaseOrdersLoaded && !force) return;
  _purchaseOrdersLoaded = true;
  try {
    const res = await apiFetch('/api/purchaseOrder', { timeoutMs: 15000 });
    if (res.ok) {
      state.purchaseOrders = await res.json();
      window.dispatchEvent(new Event('purchaseOrdersUpdated'));
    }
  } catch {
    _purchaseOrdersLoaded = false;
    await hydrateLazyFromDisk(['purchaseOrders'], () => ensurePurchaseOrdersLoaded(true));
  }
};

export const ensureCashFlowLoaded = async (force = false) => {
  if (_cashflowLoaded && !force) return;
  _cashflowLoaded = true;
  try {
    const [cashFlowRes, registersRes, consumptionsRes] = await Promise.all([
      apiFetch('/api/cashFlow', { timeoutMs: 15000 }),
      apiFetch('/api/cashRegister', { timeoutMs: 15000 }),
      apiFetch('/api/internalConsumption', { timeoutMs: 15000 }),
    ]);
    if (cashFlowRes.ok) {
      state.cashflow = await cashFlowRes.json();
      window.dispatchEvent(new Event('cashflowUpdated'));
    }
    if (registersRes.ok) {
      state.registers = await registersRes.json();
      window.dispatchEvent(new Event('registersUpdated'));
    }
    if (consumptionsRes.ok) {
      state.consumptions = await consumptionsRes.json();
      window.dispatchEvent(new Event('consumptionsUpdated'));
    }
  } catch {
    _cashflowLoaded = false;
    await hydrateLazyFromDisk(['cashflow', 'registers', 'consumptions'], () => ensureCashFlowLoaded(true));
  }
};

export const ensurePayablesLoaded = async (force = false) => {
  if (_payablesLoaded && !force) return;
  _payablesLoaded = true;
  try {
    const res = await apiFetch('/api/payable', { timeoutMs: 15000 });
    if (res.ok) {
      state.payables = await res.json();
      window.dispatchEvent(new Event('payablesUpdated'));
    }
  } catch {
    _payablesLoaded = false;
    await hydrateLazyFromDisk(['payables'], () => ensurePayablesLoaded(true));
  }
};

export const ensureReceivablesLoaded = async (force = false) => {
  if (_receivablesLoaded && !force) return;
  _receivablesLoaded = true;
  try {
    const res = await apiFetch('/api/receivable', { timeoutMs: 15000 });
    if (res.ok) {
      state.receivables = await res.json();
      window.dispatchEvent(new Event('receivablesUpdated'));
    }
  } catch {
    _receivablesLoaded = false;
    await hydrateLazyFromDisk(['receivables'], () => ensureReceivablesLoaded(true));
  }
};

// Funcionários, vales e fechamentos vêm juntos — a tela de Vales precisa dos
// três pra montar saldo e extrato. Rotas restritas a admin/gerente.
export const ensureEmployeesLoaded = async (force = false) => {
  if (_employeesLoaded && !force) return;
  _employeesLoaded = true;
  try {
    const [empRes, advRes, setRes] = await Promise.all([
      apiFetch('/api/employees', { timeoutMs: 15000 }),
      apiFetch('/api/employee-advances', { timeoutMs: 15000 }),
      apiFetch('/api/employee-settlements', { timeoutMs: 15000 }),
    ]);
    if (!empRes.ok || !advRes.ok || !setRes.ok) {
      _employeesLoaded = false;
      return;
    }
    state.employees = await empRes.json();
    state.employeeAdvances = await advRes.json();
    state.employeeSettlements = await setRes.json();
    window.dispatchEvent(new Event('employeesUpdated'));
  } catch {
    _employeesLoaded = false;
  }
};

export const isEmployeesLoaded = () => _employeesLoaded;
export const isPayablesLoaded = () => _payablesLoaded;
export const isReceivablesLoaded = () => _receivablesLoaded;

export const ensureLogsLoaded = async (force = false) => {
  if (_logsLoaded && !force) return;
  _logsLoaded = true;
  try {
    const res = await apiFetch('/api/managerAuthLog', { timeoutMs: 15000 });
    if (res.ok) {
      state.managerAuthLogs = await res.json();
      window.dispatchEvent(new Event('managerAuthLogsUpdated'));
    }
  } catch {
    _logsLoaded = false;
    await hydrateLazyFromDisk(['managerAuthLogs'], () => ensureLogsLoaded(true));
  }
};

// Carrega imageUrl de todos os produtos — stripada do sync/fast para reduzir payload.
// Usa endpoint dedicado que retorna só {id, imageUrl} para evitar download de 3+ MB.
export const ensureProductImagesLoaded = async (force = false) => {
  if (_productImagesLoaded && !force) return;
  _productImagesLoaded = true;
  try {
    // /api/product-media (sem "images" no caminho): adblockers bloqueavam a rota antiga
    const res = await apiFetch('/api/product-media', { timeoutMs: 20000 });
    if (!res.ok) { _productImagesLoaded = false; return; }
    const images: { id: string; imageUrl: string }[] = await res.json();
    const imageMap = new Map(
      images.filter(p => p.imageUrl).map(p => [p.id, p.imageUrl])
    );
    state.products = state.products.map(p => ({
      ...p,
      imageUrl: imageMap.get(p.id) ?? p.imageUrl,
    }));
    window.dispatchEvent(new Event('productsUpdated'));
  } catch {
    _productImagesLoaded = false;
  }
};

export const isSalesLoaded = () => _salesLoaded;
export const isReturnsLoaded = () => _returnsLoaded;
export const isOrdersLoaded = () => _ordersLoaded;
export const isCashFlowDataLoaded = () => _cashflowLoaded;
export const isLogsDataLoaded = () => _logsLoaded;

export const refreshAllData = async () => {
  if (!currentSessionId) {
    return;
  }
  if (isRefreshingAllData) {
    refreshAllDataQueued = true;
    return;
  }
  isRefreshingAllData = true;
  try {
    const ok = await applyFastSync();
    if (!ok && currentSessionId) {
      const [
        productsRes,
        categoriesRes,
        unitsRes,
        customersRes,
        registersRes,
        settingsRes,
        usersRes,
        rolesRes,
      ] = await Promise.all([
        apiFetch('/api/products', { timeoutMs: 15000 }),
        apiFetch('/api/category', { timeoutMs: 15000 }),
        apiFetch('/api/unit', { timeoutMs: 15000 }),
        apiFetch('/api/customer', { timeoutMs: 15000 }),
        apiFetch('/api/cashRegister', { timeoutMs: 15000 }),
        apiFetch('/api/companySettings', { timeoutMs: 15000 }),
        apiFetch('/api/user', { timeoutMs: 15000 }),
        apiFetch('/api/role', { timeoutMs: 15000 }),
      ]);

      if (productsRes.ok) {
        state.products = await productsRes.json().catch(() => state.products);
        window.dispatchEvent(new Event('productsUpdated'));
      }
      if (categoriesRes.ok) {
        state.categories = await categoriesRes.json().catch(() => state.categories);
        window.dispatchEvent(new Event('categoriesUpdated'));
      }
      if (unitsRes.ok) {
        state.units = await unitsRes.json().catch(() => state.units);
        window.dispatchEvent(new Event('unitsUpdated'));
      }
      if (customersRes.ok) {
        state.customers = await customersRes.json().catch(() => state.customers);
        window.dispatchEvent(new Event('customersUpdated'));
      }
      if (registersRes.ok) {
        const incomingRegisters = await registersRes.json().catch(() => state.registers);
        if (Array.isArray(incomingRegisters)) {
          state.registers = incomingRegisters;
          window.dispatchEvent(new Event('registersUpdated'));
        }
      }
      if (settingsRes.ok) {
        const s = await settingsRes.json().catch(() => null);
        if (s) state.settings = withCompanySettingsDefaults(Array.isArray(s) ? s[0] : s);
        window.dispatchEvent(new Event('settingsUpdated'));
      }
      if (usersRes.ok) {
        state.users = await usersRes.json().catch(() => state.users);
        window.dispatchEvent(new Event('usersUpdated'));
      }
      if (rolesRes.ok) {
        const roles = await rolesRes.json().catch(() => state.roles);
        state.roles = ensureDefaultRoles(Array.isArray(roles) ? roles : []);
        window.dispatchEvent(new Event('rolesUpdated'));
      }

    }
  } catch (err) {
    if (isAbortError(err)) {
      logFriendlyTimeout('carregamento inicial rapido', 10000);
    } else {
      console.error('Falha a puxar dados leves:', err);
    }
  } finally {
    isRefreshingAllData = false;
    _lastFullSync = Date.now();
    if (!_dataReady) {
      _dataReady = true;
      window.dispatchEvent(new Event('dataReady'));
    }
    if (refreshAllDataQueued) {
      refreshAllDataQueued = false;
      queueMicrotask(() => {
        void refreshAllData();
      });
    }
  }
};

// --- GETTERS & SETTERS (Lógica de Negócio) ---

// Fast single-record upsert — calls PUT /api/:model/:id (1 DB query, no bulk)
const upsertOne = async (collection: string, record: any): Promise<boolean> => {
  try {
    const res = await apiFetch(`/api/${collection}/${record.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(record),
    });
    return res.ok;
  } catch (err) {
    console.error(`upsertOne ${collection}:`, err);
    return false;
  }
};

export const getProducts = (): Product[] => state.products;

// Optimistic update with rollback: state is updated immediately; reverts if server fails
export const saveProduct = async (product: Product): Promise<boolean> => {
  const prevProducts = [...state.products];
  state.products = state.products.some((p: any) => p.id === product.id)
    ? state.products.map((p: any) => p.id === product.id ? product : p)
    : [...state.products, product];
  window.dispatchEvent(new Event('productsUpdated'));
  const ok = await syncWithPrisma('products', [product]);
  if (!ok) {
    state.products = prevProducts;
    window.dispatchEvent(new Event('productsUpdated'));
  }
  return ok;
};

export const saveProducts = (products: Product[]) => {
  state.products = products;
  const promise = syncWithPrisma('products', products);
  window.dispatchEvent(new Event('productsUpdated'));
  return promise;
};

// Fast single-product save — PUT /api/products/:id (upsert no banco, suporta create e update)
// Rollback: se o servidor falhar, estado anterior é restaurado
export const uploadProductImage = async (image: string): Promise<string> => {
  const response = await apiFetch('/api/upload-image', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ image }),
  });
  if (!response.ok) throw new Error('Não foi possível enviar a foto. Tente novamente.');
  const result = await response.json();
  if (typeof result.url !== 'string' || !result.url.startsWith('/uploads/')) throw new Error('O servidor não confirmou o envio da foto.');
  return result.url;
};

export const saveProductFast = async (product: Product): Promise<boolean> => {
  const prevProducts = [...state.products];
  state.products = state.products.some((p: Product) => p.id === product.id)
    ? state.products.map((p: Product) => p.id === product.id ? product : p)
    : [...state.products, product];
  window.dispatchEvent(new Event('productsUpdated'));
  const ok = await upsertOne('products', product);
  if (!ok) {
    state.products = prevProducts;
    window.dispatchEvent(new Event('productsUpdated'));
  }
  return ok;
};

export const deleteProduct = async (id: string) => {
  state.products = state.products.filter((p: any) => p.id !== id);
  const success = await deleteFromPrisma('products', id);
  window.dispatchEvent(new Event('productsUpdated'));
  return success;
};

export const deleteAllProducts = async () => {
  state.products = [];
  try {
    const response = await apiFetch('/api/products', { method: 'DELETE' });
    if (!response.ok) throw new Error('Falha ao excluir todos os produtos.');
    window.dispatchEvent(new Event('productsUpdated'));
    return true;
  } catch (error) {
    console.error('deleteAllProducts:', error);
    return false;
  }
};

export const getCategories = (): Category[] => state.categories;
export const saveCategories = (categories: Category[]) => {
  state.categories = categories;
  const promise = syncWithPrisma('category', categories);
  window.dispatchEvent(new Event('categoriesUpdated'));
  return promise;
};

export const deleteCategory = async (id: string) => {
  state.categories = state.categories.filter((c: any) => c.id !== id);
  const success = await deleteFromPrisma('category', id);
  window.dispatchEvent(new Event('categoriesUpdated'));
  return success;
};

export const getUnits = (): Unit[] => state.units;
export const saveUnits = (units: Unit[]) => {
  state.units = units;
  const promise = syncWithPrisma('unit', units);
  window.dispatchEvent(new Event('unitsUpdated'));
  return promise;
};

export const deleteUnit = async (id: string) => {
  state.units = state.units.filter((u: any) => u.id !== id);
  const success = await deleteFromPrisma('unit', id);
  window.dispatchEvent(new Event('unitsUpdated'));
  return success;
};

export const getCustomers = (): Customer[] => state.customers;
export const saveCustomers = (customers: Customer[]) => {
  state.customers = customers;
  const promise = syncWithPrisma('customer', customers);
  window.dispatchEvent(new Event('customersUpdated'));
  return promise;
};

// Upsert de UM cliente (PUT single-record) — evita reenviar o array inteiro
// de saveCustomers, que sobrescrevia (absoluto) todos os clientes de uma vez.
export const saveCustomerFast = (customer: Customer): Promise<boolean> => {
  if (isWorkingOffline()) return queueOfflineCustomer(customer);
  state.customers = state.customers.some((c: Customer) => c.id === customer.id)
    ? state.customers.map((c: Customer) => c.id === customer.id ? customer : c)
    : [...state.customers, customer];
  window.dispatchEvent(new Event('customersUpdated'));
  return upsertOne('customer', customer);
};

// Ajusta o crédito do cliente por DELTA, de forma atômica no servidor —
// nunca lê o saldo do cache local para calcular um valor absoluto (duas
// operações concorrentes no mesmo cliente — ex.: venda usando crédito em
// um terminal e devolução gerando crédito em outro — perdiam uma das
// mudanças). positivo = credita; negativo = debita (com validação de saldo).
export const adjustCustomerCredit = async (
  customerId: string,
  delta: number,
  // Venda de onde vem o crédito (troco) — o servidor exige pra crédito
  // positivo de quem não é admin/gerente.
  saleId?: string
): Promise<{ ok: boolean; error?: string; credit?: number }> => {
  if (!delta) return { ok: true, credit: state.customers.find(c => c.id === customerId)?.credit };
  try {
    const res = await apiFetch(`/api/customers/${customerId}/adjust-credit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ delta, saleId }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      return { ok: false, error: body.error || 'Erro ao ajustar crédito' };
    }
    const body = await res.json();
    state.customers = state.customers.map((c: any) => c.id === customerId ? { ...c, credit: body.credit } : c);
    window.dispatchEvent(new Event('customersUpdated'));
    return { ok: true, credit: body.credit };
  } catch (err) {
    console.error('adjustCustomerCredit:', err);
    return { ok: false, error: 'Erro de conexão com o servidor' };
  }
};

export const deleteCustomer = async (id: string) => {
  state.customers = state.customers.filter((c: any) => c.id !== id);
  const success = await deleteFromPrisma('customer', id);
  window.dispatchEvent(new Event('customersUpdated'));
  return success;
};

export const getSales = (): Sale[] => state.sales;

export const saveSale = async (sale: Sale): Promise<boolean> => {
  state.sales = state.sales.map((s: any) => s.id === sale.id ? sale : s);
  window.dispatchEvent(new Event('salesUpdated'));
  return upsertOne('sale', sale);
};

// Adiciona UMA venda nova ao estado + persiste via PUT (não envia histórico todo)
export const addSale = async (sale: Sale): Promise<boolean> => {
  state.sales = [...state.sales, sale];
  window.dispatchEvent(new Event('salesUpdated'));
  return upsertOne('sale', sale);
};

export const saveSales = (sales: Sale[]) => {
  state.sales = sales;
  const promise = syncWithPrisma('sale', sales);
  window.dispatchEvent(new Event('salesUpdated'));
  return promise;
};

// ──────────────────────────────────────────────────────────────
// STOCK MOVEMENT — histórico de movimentações (append-only)
// ──────────────────────────────────────────────────────────────
export type StockMovementType =
  | 'sale'
  | 'purchase_entry'
  | 'manual_adjustment'
  | 'loss'
  | 'consumption'
  | 'return'
  | 'transfer'
  | 'cancel_sale'
  | 'cancel_purchase';

export type StockMovement = {
  id: string;
  productId: string;
  productName?: string;
  operatorId?: string;
  operatorName?: string;
  operatorDisplayName?: string;
  registerId?: string;
  type: StockMovementType;
  quantity: number;         // negativo = saída, positivo = entrada
  previousStock: number;
  newStock: number;
  unitCost?: number;
  totalCost?: number;
  reason?: string;
  referenceId?: string;
  createdAt: string;
};

export const fetchStockMovements = async (filters: {
  productId?: string;
  operatorId?: string;
  type?: StockMovementType | string;
  start?: string;
  end?: string;
  limit?: number;
  offset?: number;
} = {}): Promise<{ movements: StockMovement[]; total: number }> => {
  const params = new URLSearchParams();
  if (filters.productId)  params.set('productId',  filters.productId);
  if (filters.operatorId) params.set('operatorId', filters.operatorId);
  if (filters.type)       params.set('type',       filters.type);
  if (filters.start)      params.set('start',      filters.start);
  if (filters.end)        params.set('end',        filters.end);
  if (filters.limit  != null) params.set('limit',  String(filters.limit));
  if (filters.offset != null) params.set('offset', String(filters.offset));

  const res = await apiFetch(`/api/stock-movements?${params.toString()}`);
  if (!res.ok) return { movements: [], total: 0 };
  return res.json();
};

// ──────────────────────────────────────────────────────────────
// CHECKOUT ATÔMICO — venda + estoque + cashflow em 1 transação
// Substitui saveProductFast() + addSale() separados
// ──────────────────────────────────────────────────────────────
export interface CheckoutStockChange {
  productId: string;
  delta: number; // quantidade a descontar (positivo = decrementa estoque)
}

export const submitCheckout = async (
  sale: Sale,
  stockChanges: CheckoutStockChange[],
  cashFlowEntries: CashFlow[] = []
): Promise<{ ok: boolean; error?: string; total?: number; offline?: boolean }> => {
  const offlineCapable = isDesktopOffline();
  // App desktop já sabe que está sem internet: nem tenta (evita esperar o timeout)
  if (offlineCapable && !isOnline()) {
    return enqueueOfflineSale(sale, stockChanges, cashFlowEntries);
  }
  try {
    const res = await apiFetch('/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sale, stockChanges, cashFlowEntries }),
      // No app desktop, sem resposta em 20 s a venda vai pra fila (reenvio é
      // seguro: o servidor ignora o mesmo sale.id se já tiver processado)
      ...(offlineCapable ? { timeoutMs: 20000 } : {}),
    });

    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      return { ok: false, error: body.error || 'Erro desconhecido no checkout' };
    }

    const body = await res.json();
    applyCheckoutLocally(sale, stockChanges, cashFlowEntries, body.total ?? sale.total);
    return { ok: true, total: body.total };
  } catch (err) {
    if (offlineCapable && isNetworkError(err)) {
      setOnlineState(false);
      requestConnectivityProbe();
      return enqueueOfflineSale(sale, stockChanges, cashFlowEntries);
    }
    console.error('submitCheckout:', err);
    return { ok: false, error: 'Erro de conexão com o servidor' };
  }
};

// Atualiza o estado local depois de uma venda (aceita pelo servidor ou na fila offline)
const applyCheckoutLocally = (
  sale: Sale,
  stockChanges: CheckoutStockChange[],
  cashFlowEntries: CashFlow[],
  total: number,
) => {
  const saleFinal = { ...sale, total };
  state.sales = [...state.sales.filter((s: any) => s.id !== sale.id), saleFinal];
  window.dispatchEvent(new Event('salesUpdated'));

  applyStockChangesLocally(stockChanges);
  window.dispatchEvent(new Event('productsUpdated'));

  if (cashFlowEntries.length > 0) {
    state.cashflow = [...cashFlowEntries, ...state.cashflow];
    window.dispatchEvent(new Event('cashflowUpdated'));
  }

  // Se a venda veio de um pedido, marca como completed no estado local imediatamente
  const presaleId = (sale as any).presaleId;
  if (presaleId) {
    state.orders = state.orders.map((o: any) =>
      o.id === presaleId ? { ...o, status: 'completed' } : o
    );
    window.dispatchEvent(new Event('ordersUpdated'));
  }
};

export interface TradeStockChange {
  productId: string;
  /** Positivo = devolve ao estoque; negativo = retira. */
  delta: number;
}

// Troca: estoque + venda atualizada + lançamento de caixa numa única chamada
// atômica (POST /api/checkout/trade) — substitui as antigas 4 chamadas
// separadas (ajuste de estoque, PUT da venda sem await, cashflow sem await)
// que podiam deixar o estoque mudado com a venda não salva se a rede
// falhasse no meio. Se qualquer parte falhar no servidor, nada é persistido.
export const submitTradeCheckout = async (
  sale: Sale,
  stockChanges: TradeStockChange[],
  cashFlowEntries: CashFlow[] = [],
  managerApprovalToken?: string
): Promise<{ ok: boolean; error?: string; total?: number }> => {
  try {
    const res = await apiFetch('/api/checkout/trade', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sale, stockChanges, cashFlowEntries, managerApprovalToken }),
    });

    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      return { ok: false, error: body.error || 'Erro desconhecido ao concluir a troca' };
    }

    const body = await res.json();

    const saleFinal = { ...sale, total: body.total ?? sale.total };
    state.sales = state.sales.map((s: any) => s.id === sale.id ? saleFinal : s);
    window.dispatchEvent(new Event('salesUpdated'));

    for (const { productId, delta } of stockChanges) {
      state.products = state.products.map((p: any) =>
        p.id === productId ? { ...p, stock: Math.max(0, p.stock + delta) } : p
      );
    }
    window.dispatchEvent(new Event('productsUpdated'));

    if (cashFlowEntries.length > 0) {
      state.cashflow = [...cashFlowEntries, ...state.cashflow];
      window.dispatchEvent(new Event('cashflowUpdated'));
    }

    return { ok: true, total: body.total };
  } catch (err) {
    console.error('submitTradeCheckout:', err);
    return { ok: false, error: 'Erro de conexão com o servidor' };
  }
};

// Tipos de movimentação aceitos pelo ajuste atômico (StockMovement.type).
export type StockAdjustType =
  | 'cancel_sale' | 'cancel_order' | 'cancel_purchase' | 'return' | 'trade'
  | 'edit_sale' | 'consumption' | 'purchase_entry' | 'manual_adjustment'
  | 'bulk_adjustment' | 'loss' | 'transfer';

export type StockAdjustChange = {
  productId: string;
  /** Positivo = devolve ao estoque; negativo = retira do estoque. */
  delta: number;
  type: StockAdjustType;
  reason?: string;
  referenceId?: string;
};

/**
 * Ajusta o estoque de um ou mais produtos de forma atômica no servidor —
 * cada produto é alterado com `stock = stock + delta` (nunca um valor
 * absoluto calculado a partir do cache local, que pode estar desatualizado
 * por vendas/ajustes concorrentes em outros terminais). Substitui o padrão
 * antigo de ler `getProducts()`, somar/subtrair e gravar via saveProductFast
 * ou saveProducts (que reenviava o catálogo inteiro com stock absoluto).
 */
const STOCK_ADJUST_CHUNK_SIZE = 150; // evita transação gigante/timeout em ajustes de catálogo inteiro

export const adjustProductStock = async (
  changes: StockAdjustChange[],
  registerId?: string
): Promise<{ ok: boolean; error?: string; changes?: { productId: string; previousStock: number; newStock: number }[] }> => {
  if (changes.length === 0) return { ok: true, changes: [] };

  const allApplied: { productId: string; previousStock: number; newStock: number }[] = [];
  for (let i = 0; i < changes.length; i += STOCK_ADJUST_CHUNK_SIZE) {
    const chunk = changes.slice(i, i + STOCK_ADJUST_CHUNK_SIZE);
    try {
      const res = await apiFetch('/api/products/stock-adjust', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ changes: chunk, registerId }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        return { ok: false, error: body.error || 'Erro ao ajustar estoque', changes: allApplied };
      }
      const body = await res.json();
      const applied: { productId: string; previousStock: number; newStock: number }[] = body.changes || [];
      for (const { productId, newStock } of applied) {
        state.products = state.products.map((p: any) => p.id === productId ? { ...p, stock: newStock } : p);
      }
      allApplied.push(...applied);
    } catch (err) {
      console.error('adjustProductStock:', err);
      return { ok: false, error: 'Erro de conexão com o servidor', changes: allApplied };
    }
  }
  window.dispatchEvent(new Event('productsUpdated'));
  return { ok: true, changes: allApplied };
};

// Atualiza somente packagesConfig no servidor, sem tocar em stock ou outros
// campos — usado por "aplicar embalagens a todos", que antes reenviava o
// produto inteiro (com o stock desatualizado do cache local) via saveProducts.
export const savePackagesConfigOnly = async (productId: string, packagesConfig: string): Promise<boolean> => {
  try {
    const res = await apiFetch(`/api/products/${productId}/packages-config`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ packagesConfig }),
    });
    if (res.ok) {
      state.products = state.products.map((p: any) => p.id === productId ? { ...p, packagesConfig } : p);
      window.dispatchEvent(new Event('productsUpdated'));
    }
    return res.ok;
  } catch (err) {
    console.error('savePackagesConfigOnly:', err);
    return false;
  }
};

// Desativa promoActive de todos os produtos em promoção numa única chamada —
// nunca reenvia o catálogo inteiro via saveProducts (sobrescreveria o stock
// desatualizado do cache do navegador em todo o catálogo).
export const disableAllPromotions = async (): Promise<{ ok: boolean; count?: number; error?: string }> => {
  try {
    const res = await apiFetch('/api/products/promotions/disable-all', { method: 'POST' });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      return { ok: false, error: body.error || 'Erro ao desativar promoções' };
    }
    const body = await res.json();
    state.products = state.products.map((p: any) => (p.promoActive || p.promoStart)
      ? { ...p, promoActive: false, promoStart: null, promoEnd: null } : p);
    window.dispatchEvent(new Event('productsUpdated'));
    return { ok: true, count: body.count };
  } catch (err) {
    console.error('disableAllPromotions:', err);
    return { ok: false, error: 'Erro de conexão com o servidor' };
  }
};

// Pedidos cancelados dos últimos N dias (não ficam no estado: o sync só traz
// os ativos). Usado na aba "Cancelados" de Pedidos.
export type CancelledOrder = Order & { cancelledAt: string; cancelledBy: string | null; source?: string | null };
export const fetchCancelledOrders = async (days = 30): Promise<CancelledOrder[] | null> => {
  try {
    const res = await apiFetch(`/api/presales/cancelled?days=${days}`);
    if (!res.ok) return null;
    return await res.json();
  } catch (err) {
    console.error('fetchCancelledOrders:', err);
    return null;
  }
};

// Validade da oferta ("AAAA-MM-DD" ou vazio) em vários produtos de uma vez —
// só os que estão em oferta mudam. Grava só as datas (UPDATE parcial, nunca
// reenvia o produto inteiro). Início no futuro deixa a oferta agendada.
export const setPromoDates = async (
  ids: string[],
  promoStart: string,
  promoEnd: string
): Promise<{ ok: boolean; count?: number; error?: string }> => {
  try {
    const res = await apiFetch('/api/products/promotions/dates', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids, promoStart, promoEnd }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: body.error || 'Erro ao salvar a validade' };
    const changed = new Map<string, any>((body.products || []).map((p: any) => [p.id, p]));
    state.products = state.products.map((p: any) => changed.has(p.id) ? { ...p, ...changed.get(p.id) } : p);
    window.dispatchEvent(new Event('productsUpdated'));
    return { ok: true, count: changed.size };
  } catch (err) {
    console.error('setPromoDates:', err);
    return { ok: false, error: 'Erro de conexão com o servidor' };
  }
};

// Cancela uma venda de forma atômica no servidor (estoque + crédito + status
// em uma transação). O estoque é estornado com INCREMENT no banco — nunca com
// valor absoluto calculado no cliente, que podia estar desatualizado.
export const cancelSale = async (
  saleId: string,
  managerApprovalToken?: string
): Promise<{ ok: boolean; error?: string; creditRestored?: number; alreadyCancelled?: boolean }> => {
  try {
    const res = await apiFetch(`/api/sales/${saleId}/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ managerApprovalToken }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      return { ok: false, error: body.error || 'Erro ao cancelar venda' };
    }
    const body = await res.json();

    // Atualiza estado local: venda cancelada + estoque restaurado pelo servidor
    state.sales = state.sales.map((s: any) => s.id === saleId ? { ...s, status: 'cancelled' } : s);
    window.dispatchEvent(new Event('salesUpdated'));

    for (const { productId, newStock } of (body.restoredStock || [])) {
      state.products = state.products.map((p: any) =>
        p.id === productId ? { ...p, stock: newStock } : p
      );
    }
    window.dispatchEvent(new Event('productsUpdated'));

    if (body.creditRestored > 0) {
      const sale: any = state.sales.find((s: any) => s.id === saleId);
      if (sale?.customerId) {
        state.customers = state.customers.map((c: any) =>
          c.id === sale.customerId
            ? { ...c, credit: Math.round(((c.credit || 0) + body.creditRestored) * 100) / 100 }
            : c
        );
        window.dispatchEvent(new Event('customersUpdated'));
      }
    }

    return { ok: true, creditRestored: body.creditRestored || 0, alreadyCancelled: !!body.alreadyCancelled };
  } catch (err) {
    console.error('cancelSale:', err);
    return { ok: false, error: 'Erro de conexão com o servidor' };
  }
};

// F6 (auditoria de estoque) — edição de venda atômica no servidor: estoque
// (delta calculado no servidor contra os itens ATUAIS no banco, não contra
// o que o navegador lembra), substituição dos itens, total recalculado e
// lançamento de caixa da diferença, tudo numa única transação. Substitui o
// padrão antigo de 2-4 chamadas HTTP separadas (adjustProductStock +
// saveCashFlow + deleteSale/saveSale), que podia deixar estoque e venda
// inconsistentes entre si se uma falhasse no meio do caminho.
export const editSaleAtomic = async (
  saleId: string,
  items: SaleItem[],
  idempotencyKey?: string,
  managerApprovalToken?: string
): Promise<{ ok: boolean; error?: string; total?: number; deleted?: boolean }> => {
  try {
    const res = await apiFetch(`/api/sales/${saleId}/edit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items, idempotencyKey, managerApprovalToken }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, error: body.error || 'Erro ao editar venda' };
    }

    if (body.deleted) {
      state.sales = state.sales.filter((s: any) => s.id !== saleId);
    } else {
      state.sales = state.sales.map((s: any) =>
        s.id === saleId ? { ...s, items, total: body.total } : s
      );
    }
    window.dispatchEvent(new Event('salesUpdated'));
    // Estoque final é sincronizado pelo polling/socket normal
    // ('data:changed' → productStock, já emitido pelo servidor); não há
    // necessidade de recalcular localmente aqui.

    return { ok: true, total: body.total, deleted: !!body.deleted };
  } catch (err) {
    console.error('editSaleAtomic:', err);
    return { ok: false, error: 'Erro de conexão com o servidor' };
  }
};

// Estorna um lançamento de caixa (livro-caixa imutável)
export const voidCashFlowEntry = async (
  entryId: string,
  reason: string
): Promise<{ ok: boolean; error?: string; reversalId?: string }> => {
  try {
    const res = await apiFetch(`/api/cashFlow/${entryId}/void`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: body.error || 'Erro ao estornar lançamento' };
    return { ok: true, reversalId: body.reversalId };
  } catch (err) {
    return { ok: false, error: 'Erro de conexão' };
  }
};

export const deleteSale = async (id: string) => {
  const success = await deleteFromPrisma('sale', id);
  if (success) {
    state.sales = state.sales.filter((s: any) => s.id !== id);
    window.dispatchEvent(new Event('salesUpdated'));
  }
  return success;
};

// --- INTEGRATION HELPERS ---
export const getIntegrationSettings = (): IntegrationSettings => state.integrations;

export const saveIntegrationSettings = (settings: IntegrationSettings) => {
  state.integrations = settings;
  const promise = syncWithPrisma('integrations', settings);
  window.dispatchEvent(new Event('integrationsUpdated'));
  return promise;
};

export const getCashFlow = (): CashFlow[] => state.cashflow;
export const saveCashFlow = (flow: CashFlow[]) => {
  state.cashflow = flow;
  const promise = syncWithPrisma('cashFlow', flow);
  window.dispatchEvent(new Event('cashflowUpdated'));
  return promise;
};

// Lançamento manual do Caixa (reforço/retirada/sangria) — o servidor confere a
// aprovação do gerente e grava; só atualiza o estado local se der certo.
export const createManualCashEntry = async (
  entry: CashFlow,
  managerApprovalToken?: string,
  // Senha do gerente conferida no computador (sem internet) — ver approveManagerOffline
  offlineApproval?: OfflineApproval,
): Promise<{ ok: boolean; error?: string; offline?: boolean }> => {
  if (isWorkingOffline() || (offlineApproval && !managerApprovalToken)) {
    if (!isDesktopOffline()) return { ok: false, error: 'Erro de conexão com o servidor' };
    const op: OfflineOp = { ...opBase(), kind: 'cashEntry', entry, approval: offlineApproval };
    if (!(await enqueueOfflineOp(op))) return { ok: false, error: NOT_SAVED };
    applyOfflineOpLocally(op);
    window.dispatchEvent(new Event('cashflowUpdated'));
    return { ok: true, offline: true };
  }
  try {
    const res = await apiFetch('/api/cashFlow/manual', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...entry, managerApprovalToken }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: body.error || 'Erro ao registrar lançamento' };
    const saved = (body.entry || entry) as CashFlow;
    state.cashflow = [saved, ...state.cashflow.filter(c => c.id !== saved.id)];
    window.dispatchEvent(new Event('cashflowUpdated'));
    return { ok: true };
  } catch (err) {
    console.error('createManualCashEntry:', err);
    if (isDesktopOffline() && isNetworkError(err)) {
      // Caiu a internet agora: na próxima tentativa já vai pelo modo offline
      setOnlineState(false);
      requestConnectivityProbe();
      return { ok: false, error: 'A internet caiu. Faça o lançamento de novo (a senha do gerente será conferida neste computador).' };
    }
    return { ok: false, error: 'Erro de conexão com o servidor' };
  }
};

// Fast single cash flow entry — only sends the new entry via PUT (no bulk sync)
export const addCashFlowEntry = async (entry: CashFlow): Promise<boolean> => {
  state.cashflow = [entry, ...state.cashflow];
  window.dispatchEvent(new Event('cashflowUpdated'));
  const ok = await upsertOne('cashFlow', entry);
  // Servidor recusou/falhou: tira da tela o lançamento que não existe no banco
  if (!ok) {
    state.cashflow = state.cashflow.filter(c => c.id !== entry.id);
    window.dispatchEvent(new Event('cashflowUpdated'));
  }
  return ok;
};

export const getRegisters = (): CashRegister[] => state.registers;
export const saveRegisters = (registers: CashRegister[]) => {
  state.registers = registers;
  const promise = syncWithPrisma('cashRegister', registers);
  window.dispatchEvent(new Event('registersUpdated'));
  return promise;
};

export const saveRegister = (register: CashRegister): Promise<boolean> => {
  state.registers = state.registers.map(r => r.id === register.id ? register : r);
  window.dispatchEvent(new Event('registersUpdated'));
  return upsertOne('cashRegister', register);
};

export const getCurrentRegister = (): CashRegister | null => {
  const user = getCurrentUser();
  if (!user) return state.registers.find((r: any) => r.status === 'open') || null;

  const managerial = isManagerialRole(user.roleId);

  // Every user (including managers) sees only their own register.
  // Managers can view other open registers via the UI panel, but they don't "inherit" them.
  // Fallback to unassigned registers only for backward compat (legacy registers without operatorId).
  return (
    state.registers.find((r: any) => r.status === 'open' && r.operatorId === user.id) ||
    (managerial ? null : state.registers.find((r: any) => r.status === 'open' && !r.operatorId)) ||
    null
  );
};

export const getInternalConsumptions = (): InternalConsumption[] => state.consumptions;
export const saveInternalConsumptions = (consumptions: InternalConsumption[]) => {
  state.consumptions = consumptions;
  syncWithPrisma('internalConsumption', consumptions);
  window.dispatchEvent(new Event('consumptionsUpdated'));
};

export const getCompanySettings = (): CompanySettings => withCompanySettingsDefaults(state.settings);
export const saveCompanySettings = (settings: CompanySettings) => {
  const normalizedSettings = withCompanySettingsDefaults(settings);
  // A senha gerencial digitada vai só neste envio (o servidor grava com hash);
  // não fica guardada em memória pra não ser reenviada por outras telas.
  state.settings = { ...normalizedSettings, managerPassword: '' };
  const promise = syncWithPrisma('companySettings', normalizedSettings);
  window.dispatchEvent(new Event('settingsUpdated'));
  return promise;
};

export const getManagerAuthLogs = (): ManagerAuthLog[] =>
  [...state.managerAuthLogs].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

export const saveManagerAuthLogs = (logs: ManagerAuthLog[]) => {
  state.managerAuthLogs = logs;
  syncWithPrisma('managerAuthLog', logs);
  window.dispatchEvent(new Event('managerAuthLogsUpdated'));
};

export const getOrders = (): Order[] => state.orders;
export const saveOrders = (orders: Order[]) => {
  state.orders = orders;
  syncWithPrisma('presale', orders);
  window.dispatchEvent(new Event('ordersUpdated'));
};

// Fast single order upsert — sends only the changed/new order via PUT (no bulk sync)
export const saveOrderFast = (order: Order): Promise<boolean> => {
  const exists = state.orders.some((o: Order) => o.id === order.id);
  state.orders = exists
    ? state.orders.map((o: Order) => o.id === order.id ? order : o)
    : [...state.orders, order];
  window.dispatchEvent(new Event('ordersUpdated'));
  return upsertOne('presale', order);
};

// Atualiza SÓ a memória local (sem enviar nada ao servidor). Usado quando o
// servidor já gravou a mudança (ex.: /api/checkout marcou o pedido como
// concluído) ou pra desfazer uma gravação otimista que falhou. Antes o PDV
// usava saveOrders(), que reenviava TODOS os pedidos do cache — uma cópia
// antiga podia desfazer o que outro computador tinha acabado de mudar.
export const setOrderLocal = (id: string, order: Order | null) => {
  state.orders = order
    ? (state.orders.some((o: Order) => o.id === id)
        ? state.orders.map((o: Order) => o.id === id ? order : o)
        : [...state.orders, order])
    : state.orders.filter((o: Order) => o.id !== id);
  window.dispatchEvent(new Event('ordersUpdated'));
};

// F9 (auditoria de estoque): cancela um pedido pendente de forma atômica no
// servidor (checagem de status + devolução de estoque, com kits expandidos
// nos componentes reais, na mesma transação). Substitui o padrão antigo de
// duas chamadas separadas (adjustProductStock + saveOrderFast), que não
// tinha proteção contra duas tentativas de cancelamento simultâneas.
export const cancelPresale = async (
  presaleId: string
): Promise<{ ok: boolean; error?: string; alreadyCancelled?: boolean }> => {
  try {
    const res = await apiFetch(`/api/presales/${presaleId}/cancel`, { method: 'POST' });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, error: body.error || 'Erro ao cancelar pedido' };
    }

    state.orders = state.orders.map((o: any) => o.id === presaleId ? { ...o, status: 'cancelled' } : o);
    window.dispatchEvent(new Event('ordersUpdated'));

    for (const { productId, newStock } of (body.restoredStock || [])) {
      state.products = state.products.map((p: any) =>
        p.id === productId ? { ...p, stock: newStock } : p
      );
    }
    window.dispatchEvent(new Event('productsUpdated'));

    return { ok: true, alreadyCancelled: !!body.alreadyCancelled };
  } catch (err) {
    console.error('cancelPresale:', err);
    return { ok: false, error: 'Erro de conexão com o servidor' };
  }
};

export const getPurchaseOrders = (): PurchaseOrder[] => state.purchaseOrders;
export const savePurchaseOrderFast = (order: PurchaseOrder): Promise<boolean> => {
  const exists = state.purchaseOrders.some(o => o.id === order.id);
  state.purchaseOrders = exists
    ? state.purchaseOrders.map(o => o.id === order.id ? order : o)
    : [...state.purchaseOrders, order];
  window.dispatchEvent(new Event('purchaseOrdersUpdated'));
  return upsertOne('purchaseOrder', order);
};
export const deletePurchaseOrder = async (id: string): Promise<boolean> => {
  state.purchaseOrders = state.purchaseOrders.filter(o => o.id !== id);
  window.dispatchEvent(new Event('purchaseOrdersUpdated'));
  return deleteFromPrisma('purchaseOrder', id);
};

export const getUsers = (): User[] => state.users;
export const saveUsers = (users: User[]) => {
  state.users = users;
  syncWithPrisma('user', users);
  window.dispatchEvent(new Event('usersUpdated'));
};
export const saveUser = (user: User): Promise<boolean> => {
  state.users = state.users.some((u: any) => u.id === user.id)
    ? state.users.map((u: any) => u.id === user.id ? user : u)
    : [...state.users, user];
  window.dispatchEvent(new Event('usersUpdated'));
  return upsertOne('user', user);
};

export const deleteUser = async (id: string) => {
  state.users = state.users.filter((u: any) => u.id !== id);
  await deleteFromPrisma('user', id);
  window.dispatchEvent(new Event('usersUpdated'));
};

export const getRoles = (): Role[] => {
  if (state.roles.length === 0) {
    return DEFAULT_ROLES;
  }
  return ensureDefaultRoles(state.roles);
};

export const saveRoles = (roles: Role[]) => {
  const mergedRoles = ensureDefaultRoles(roles);
  state.roles = mergedRoles;
  syncWithPrisma('role', mergedRoles);
  window.dispatchEvent(new Event('rolesUpdated'));
};

export const deleteRole = async (id: string) => {
  state.roles = state.roles.filter((r: any) => r.id !== id);
  await deleteFromPrisma('role', id);
  window.dispatchEvent(new Event('rolesUpdated'));
};

const getRoleName = (roleId: string) => {
  const role = getRoles().find(r => r.id === roleId);
  return role?.name?.toLowerCase() || '';
};

export const isManagerialRole = (roleId: string) => {
  const normalizedId = (roleId || '').toLowerCase();
  const roleName = getRoleName(roleId);
  return normalizedId === 'admin' ||
    normalizedId === 'gerente' ||
    roleName.includes('admin') ||
    roleName.includes('gerente');
};

// Verificado NO SERVIDOR — ver POST /api/manager-auth/verify-basic em
// managerAuth.routes.js. A versão antiga comparava a senha digitada com
// `user.password` aqui no cliente, mas esse campo nunca chega ao navegador
// (omit no GET /api/user, por segurança): a opção "autorizar com a senha
// pessoal de um admin/gerente" nunca funcionava de verdade, só a Senha
// Gerencial compartilhada. O servidor também grava o ManagerAuthLog agora
// (aprovado ou negado), então o chamador não precisa mais chamar
// createManagerAuthLog depois.
export const validateManagerAuthorization = async (
  password: string,
  actionLabel?: string,
  actionDetails?: string,
  actionLocation?: string,
): Promise<ManagerAuthValidationResult> => {
  const trimmedPassword = password.trim();
  if (!trimmedPassword) {
    return {
      ok: false,
      authorizerName: 'Nao informado',
      method: 'unknown',
      error: 'Por favor, insira a senha.'
    };
  }

  try {
    const res = await apiFetch('/api/manager-auth/verify-basic', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: trimmedPassword, actionLabel, actionDetails, actionLocation }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.ok) {
      return {
        ok: false,
        authorizerName: 'Nao autorizado',
        method: 'unknown',
        error: body?.error || 'Senha incorreta ou usuario nao autorizado.'
      };
    }
    return {
      ok: true,
      authorizerId: body.authorizerId,
      authorizerName: body.authorizerName,
      method: body.method,
      sessionId: body.sessionId,
      approvalToken: body.approvalToken,
    };
  } catch {
    return {
      ok: false,
      authorizerName: 'Nao autorizado',
      method: 'unknown',
      error: 'Erro de conexão ao validar autorização.',
      networkError: true,
    };
  }
};

export type OverrideAuthResult = {
  ok: boolean;
  token?: string;
  authorizerName: string;
  error?: string;
};

// Sprint 1 da auditoria do PDV — Correção 3: pede autorização de gerente
// verificada NO SERVIDOR (nunca só no cliente) para desconto acima do
// limite ou preço manual fora da camada. O servidor confere a senha contra
// o banco, grava o ManagerAuthLog ele mesmo (aprovado ou negado) e — só se
// aprovado — devolve um token de uso único que o checkout exige e consome.
// Ver server/routes/managerAuth.routes.js.
export const requestOverrideAuthorization = async (
  password: string,
  type: 'discount' | 'manualPrice',
  reason: string,
  actionLabel?: string,
  actionDetails?: string,
): Promise<OverrideAuthResult> => {
  try {
    const res = await apiFetch('/api/manager-auth/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password, type, reason, actionLabel, actionDetails }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.ok) {
      return { ok: false, authorizerName: 'Não autorizado', error: body?.error || 'Senha incorreta ou usuário não autorizado.' };
    }
    return { ok: true, token: body.token, authorizerName: body.authorizerName || 'Gerente' };
  } catch {
    return { ok: false, authorizerName: 'Não autorizado', error: 'Erro de conexão ao validar autorização.' };
  }
};

export const hasPermission = (permission: Permission): boolean => {
  const user = getCurrentUser();
  if (!user) return false;
  if (user.roleId === 'admin') return true;
  // Vales: admin e gerente sempre (igual ao requirePermission do servidor,
  // que trata os dois como admin) — sem depender de 'vales' gravado no papel.
  if (permission === 'vales' && isManagerialRole(user.roleId)) return true;

  // Perfis ainda não chegaram do servidor: libera até sincronizar (o servidor
  // continua exigindo a permissão em cada rota). Olha o estado cru — getRoles()
  // devolve os perfis PADRÃO quando vazio, e aí um perfil criado nas
  // Configurações não era achado e o usuário ia parar no login ao recarregar.
  if (state.roles.length === 0) return true;
  const roles = getRoles();

  const role = roles.find(r => r.id === user.roleId);
  return role?.permissions.includes(permission) || false;
};

export const clearTransactionData = async (): Promise<boolean> => {
  try {
    const res = await apiFetch('/api/transaction-data', { method: 'DELETE' });
    if (!res.ok) throw new Error(await res.text());
    // Clear local cache
    saveSales([]);
    saveCashFlow([]);
    saveRegisters([]);
    saveInternalConsumptions([]);
    saveOrders([]);
    return true;
  } catch (e) {
    console.error('clearTransactionData:', e);
    return false;
  }
};

// --- TROCAS E DEVOLUÇÕES ---

export type ReturnItem = {
  productId: string;
  name: string;
  quantity: number;
  price: number;
  reason?: string;
};

export type ProductReturn = {
  id: string;
  date: string;
  originalSaleId: string;
  customerId?: string;
  customerName?: string;
  returnItems: ReturnItem[];
  exchangeItems: SaleItem[];
  returnedTotal: number;
  exchangeTotal: number;
  balance: number;
  resolution: 'refund' | 'credit' | 'exchange';
  refundMethod?: 'Pix' | 'Dinheiro' | 'Cartão';
  notes?: string;
  registerId?: string;
};

export const getReturns = (): ProductReturn[] => state.returns;

export const fetchReturns = async (): Promise<ProductReturn[]> => {
  try {
    const res = await apiFetch('/api/returns');
    if (res.ok) {
      const returns = await res.json();
      state.returns = returns;
      return returns;
    }
  } catch (error) {
    console.error('Erro ao buscar devoluções:', error);
  }
  return state.returns;
};

// Retorna true/false — o chamador PRECISA checar o resultado antes de
// prosseguir com ações dependentes (creditar cliente, imprimir recibo).
// Antes, uma falha aqui era só logada no console e o resto do fluxo
// seguia como se a devolução tivesse sido salva.
export const saveReturn = async (ret: ProductReturn): Promise<boolean> => {
  try {
    const res = await apiFetch('/api/returns', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(ret)
    });
    if (!res.ok) return false;
    const saved = await res.json();
    state.returns = [saved, ...state.returns.filter(r => r.id !== saved.id)];
    window.dispatchEvent(new Event('returnsUpdated'));
    return true;
  } catch (error) {
    console.error('Erro ao salvar devolução:', error);
    return false;
  }
};

// F11 (auditoria de estoque) — devolução/troca atômica no servidor: valida a
// venda original e as quantidades devolvidas, expande kits nos componentes
// reais (server/services/kits.js), devolve/retira estoque, cria
// ProductReturn+ReturnItem+ExchangeItem, lançamento de caixa e crédito do
// cliente — tudo numa única transação. Substitui o padrão antigo de até 4
// chamadas HTTP separadas (adjustProductStock + saveCashFlow + saveReturn +
// adjustCustomerCredit), que não expandia kits e não tinha proteção real
// contra duplo clique/retry.
export const processReturn = async (
  saleId: string,
  payload: {
    id: string;
    returnItems: ReturnItem[];
    exchangeItems: SaleItem[];
    resolution: 'refund' | 'credit' | 'exchange';
    refundMethod?: string;
    managerApprovalToken?: string;
  }
): Promise<{ ok: boolean; error?: string; productReturn?: ProductReturn }> => {
  try {
    const res = await apiFetch(`/api/sales/${saleId}/return`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, error: body.error || 'Erro ao processar devolução/troca' };
    }

    const productReturn = body.productReturn as ProductReturn;
    state.returns = [productReturn, ...state.returns.filter(r => r.id !== productReturn.id)];
    window.dispatchEvent(new Event('returnsUpdated'));
    // Estoque, caixa e crédito são sincronizados pelo polling/socket normal
    // (evento 'data:changed' já emitido pelo servidor); não recalcula nada
    // localmente aqui.

    return { ok: true, productReturn };
  } catch (err) {
    console.error('processReturn:', err);
    return { ok: false, error: 'Erro de conexão com o servidor' };
  }
};

// ─── Contas a Pagar ──────────────────────────────────────────────────────────
export const getPayables = (): Payable[] => state.payables;

export const savePayableFast = async (payable: Payable): Promise<boolean> => {
  const isNew = !state.payables.some(p => p.id === payable.id);
  state.payables = isNew
    ? [...state.payables, payable]
    : state.payables.map(p => p.id === payable.id ? payable : p);
  window.dispatchEvent(new Event('payablesUpdated'));
  return upsertOne('payable', payable);
};

export const deletePayable = async (id: string): Promise<boolean> => {
  state.payables = state.payables.filter(p => p.id !== id);
  window.dispatchEvent(new Event('payablesUpdated'));
  return deleteFromPrisma('payable', id);
};

// Paga uma conta de forma atômica no servidor — cria o lançamento de saída
// no Caixa na mesma transação (nunca fica "pago" sem rastro no livro-caixa).
export const payBill = async (
  id: string,
  amount?: number
): Promise<{ ok: boolean; error?: string; payable?: Payable }> => {
  try {
    const res = await apiFetch(`/api/payables/${id}/pay`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(amount != null ? { amount } : {}),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      return { ok: false, error: body.error || 'Erro ao pagar conta' };
    }
    const body = await res.json();
    state.payables = state.payables.map(p => p.id === id ? body.payable : p);
    window.dispatchEvent(new Event('payablesUpdated'));
    // O pagamento cria um lançamento de caixa — recarrega o livro-caixa
    void ensureCashFlowLoaded(true);
    return { ok: true, payable: body.payable };
  } catch (err) {
    console.error('payBill:', err);
    return { ok: false, error: 'Erro de conexão com o servidor' };
  }
};

// ─── Funcionários e Vales ────────────────────────────────────────────────────
export const getEmployees = (): Employee[] => state.employees;
export const getEmployeeAdvances = (): EmployeeAdvance[] => state.employeeAdvances;
export const getEmployeeSettlements = (): EmployeeSettlement[] => state.employeeSettlements;

const postJson = async <T,>(url: string, payload: unknown, fallbackError: string): Promise<{ ok: true; body: T } | { ok: false; error: string }> => {
  try {
    const res = await apiFetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: body.error || fallbackError };
    return { ok: true, body: body as T };
  } catch (err) {
    console.error(url, err);
    return { ok: false, error: 'Erro de conexão com o servidor' };
  }
};

export const saveEmployee = async (employee: Partial<Employee> & { name: string }): Promise<{ ok: boolean; error?: string }> => {
  const r = await postJson<{ employee: Employee }>('/api/employees', employee, 'Erro ao salvar funcionário');
  if (!r.ok) return r;
  const saved = r.body.employee;
  state.employees = state.employees.some(e => e.id === saved.id)
    ? state.employees.map(e => e.id === saved.id ? saved : e)
    : [...state.employees, saved].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  window.dispatchEvent(new Event('employeesUpdated'));
  return { ok: true };
};

// Vale + saída de caixa numa única transação no servidor. `id` deve ser gerado
// UMA vez por tentativa: um retry/duplo clique com o mesmo id não duplica nada.
export const createEmployeeAdvance = async (payload: {
  id: string;
  employeeId: string;
  amount: number;
  paymentMethod: EmployeeAdvancePaymentMethod;
  notes?: string;
  registerId?: string | null;
  authorizedBy?: string;
}): Promise<{ ok: boolean; error?: string; advance?: EmployeeAdvance }> => {
  const r = await postJson<{ advance: EmployeeAdvance }>('/api/employee-advances', payload, 'Erro ao registrar vale');
  if (!r.ok) return r;
  const advance = r.body.advance;
  state.employeeAdvances = [advance, ...state.employeeAdvances.filter(a => a.id !== advance.id)];
  window.dispatchEvent(new Event('employeesUpdated'));
  void ensureCashFlowLoaded(true);
  return { ok: true, advance };
};

export const voidEmployeeAdvance = async (id: string, reason: string): Promise<{ ok: boolean; error?: string }> => {
  const r = await postJson<{ advance: EmployeeAdvance }>(`/api/employee-advances/${id}/void`, { reason }, 'Erro ao anular vale');
  if (!r.ok) return r;
  const advance = r.body.advance;
  state.employeeAdvances = state.employeeAdvances.map(a => a.id === id ? advance : a);
  window.dispatchEvent(new Event('employeesUpdated'));
  void ensureCashFlowLoaded(true);
  return { ok: true };
};

// Finaliza um vale: descontado do salário, ou pago pelo funcionário (entra no caixa).
export const finalizeEmployeeAdvance = async (id: string, payload: {
  mode: 'deducted' | 'repaid';
  paymentMethod?: EmployeeAdvancePaymentMethod;
  registerId?: string | null;
  notes?: string;
}): Promise<{ ok: boolean; error?: string }> => {
  const r = await postJson<{ advance: EmployeeAdvance }>(`/api/employee-advances/${id}/finalize`, payload, 'Erro ao finalizar vale');
  if (!r.ok) return r;
  const advance = r.body.advance;
  state.employeeAdvances = state.employeeAdvances.map(a => a.id === id ? advance : a);
  window.dispatchEvent(new Event('employeesUpdated'));
  if (payload.mode === 'repaid') void ensureCashFlowLoaded(true);
  return { ok: true };
};

export const settleEmployee = async (employeeId: string, payload: {
  id: string;
  grossSalary?: number | null;
  createPayable?: boolean;
  dueDate?: string;
  notes?: string;
}): Promise<{ ok: boolean; error?: string; settlement?: EmployeeSettlement; payable?: Payable | null }> => {
  const r = await postJson<{ settlement: EmployeeSettlement; payable: Payable | null }>(
    `/api/employees/${employeeId}/settle`, payload, 'Erro ao fechar período'
  );
  if (!r.ok) return r;
  await ensureEmployeesLoaded(true);
  if (r.body.payable) void ensurePayablesLoaded(true);
  return { ok: true, settlement: r.body.settlement, payable: r.body.payable };
};

// ─── Pix recebidos (notificações do app do banco, lidas no celular) ──────────
export type PixNotification = {
  id: string;
  deviceId: string;
  packageName: string;
  title?: string | null;
  text?: string | null;
  postedAt: string;
  kind: 'received' | 'other';
  amount?: number | null;
  payerName?: string | null;
};

export type PixDevice = { id: string; name: string; createdAt: string; createdBy?: string | null; lastSeenAt?: string | null };

export const fetchPixNotifications = async (opts: { start?: string; end?: string; all?: boolean } = {}): Promise<PixNotification[]> => {
  const params = new URLSearchParams();
  if (opts.start) params.set('start', opts.start);
  if (opts.end) params.set('end', opts.end);
  if (opts.all) params.set('all', '1');
  try {
    const res = await apiFetch(`/api/pix-notifications?${params.toString()}`, { timeoutMs: 15000 });
    if (!res.ok) return [];
    return await res.json();
  } catch { return []; }
};

export const fetchPixDevices = async (): Promise<PixDevice[]> => {
  try {
    const res = await apiFetch('/api/pix-devices', { timeoutMs: 15000 });
    return res.ok ? await res.json() : [];
  } catch { return []; }
};

export const createPixDevice = async (name: string): Promise<{ ok: boolean; error?: string; token?: string }> => {
  const r = await postJson<{ token: string }>('/api/pix-devices', { name }, 'Erro ao ativar o celular');
  return r.ok ? { ok: true, token: r.body.token } : r;
};

export const revokePixDevice = async (id: string): Promise<boolean> => {
  try {
    const res = await apiFetch(`/api/pix-devices/${id}`, { method: 'DELETE' });
    return res.ok;
  } catch { return false; }
};

// ─── Contas a Receber ────────────────────────────────────────────────────────
export const getReceivables = (): Receivable[] => state.receivables;

export const saveReceivableFast = async (receivable: Receivable): Promise<boolean> => {
  const isNew = !state.receivables.some(r => r.id === receivable.id);
  state.receivables = isNew
    ? [...state.receivables, receivable]
    : state.receivables.map(r => r.id === receivable.id ? receivable : r);
  window.dispatchEvent(new Event('receivablesUpdated'));
  return upsertOne('receivable', receivable);
};

export const deleteReceivable = async (id: string): Promise<boolean> => {
  state.receivables = state.receivables.filter(r => r.id !== id);
  window.dispatchEvent(new Event('receivablesUpdated'));
  return deleteFromPrisma('receivable', id);
};

// Recebe um pagamento de forma atômica no servidor — cria o lançamento de
// entrada no Caixa na mesma transação.
export const receivePayment = async (
  id: string,
  amount?: number,
  paymentMethod?: string
): Promise<{ ok: boolean; error?: string; receivable?: Receivable }> => {
  try {
    const res = await apiFetch(`/api/receivables/${id}/receive`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...(amount != null ? { amount } : {}), ...(paymentMethod ? { paymentMethod } : {}) }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      return { ok: false, error: body.error || 'Erro ao registrar recebimento' };
    }
    const body = await res.json();
    state.receivables = state.receivables.map(r => r.id === id ? body.receivable : r);
    window.dispatchEvent(new Event('receivablesUpdated'));
    void ensureCashFlowLoaded(true);
    return { ok: true, receivable: body.receivable };
  } catch (err) {
    console.error('receivePayment:', err);
    return { ok: false, error: 'Erro de conexão com o servidor' };
  }
};

// Renumera o campo `code` de todos os produtos numa única transação
// atômica no servidor — nunca reenvia o catálogo inteiro (que sobrescrevia
// o stock de todo mundo com o valor desatualizado do cache do navegador).
export const assignInternalCodes = async (): Promise<boolean> => {
  const products = getProducts();

  const sortedProducts = [...products].sort((a, b) => {
    if (a.code && !b.code) return -1;
    if (!a.code && b.code) return 1;
    if (a.code && b.code) return a.code - b.code;
    return a.name.localeCompare(b.name);
  });

  const changes = sortedProducts
    .map((p, index) => ({ id: p.id, code: index + 1 }))
    .filter((c, i) => sortedProducts[i].code !== c.code);

  if (changes.length === 0) return true;

  try {
    const res = await apiFetch('/api/products/codes-batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ changes }),
    });
    if (res.ok) {
      const codeById = new Map(changes.map(c => [c.id, c.code]));
      state.products = state.products.map((p: any) => codeById.has(p.id) ? { ...p, code: codeById.get(p.id) } : p);
      window.dispatchEvent(new Event('productsUpdated'));
    }
    return res.ok;
  } catch (err) {
    console.error('assignInternalCodes:', err);
    return false;
  }
};
