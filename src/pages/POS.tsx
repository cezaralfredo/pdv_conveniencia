import './POS.css';
import React, { useState, useEffect, useMemo, useDeferredValue, useRef } from 'react';
import { getProducts, adjustProductStock, submitCheckout, CheckoutStockChange, submitTradeCheckout, TradeStockChange, getSales, Product, SaleItem, Sale, getCustomers, saveCustomerFast, adjustCustomerCredit, Customer, getCurrentRegister, CashRegister, CashFlow, getCompanySettings, CompanySettings, getOrders, setOrderLocal, saveOrderFast, Order, getCurrentUser, isDataReady, ensureCashFlowLoaded, getRegisters, refreshAllData, hasPermission, getOfflineBlockReason } from '@/store/data';
import { isDesktopOffline, isOnline } from '@/lib/desktopOffline';
import { SIDEBAR_GROUPS } from '@/components/layout/sidebar/sidebar.config';
import { useDataSync } from '@/hooks/useDataSync';
const AdminAuthModal = React.lazy(() => import('@/components/AdminAuthModal').then(module => ({ default: module.AdminAuthModal })));
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tag } from '@/components/ui/tag';
import { Label } from '@/components/ui/label';
import { SectionHeader } from '@/components/ui/section-header';
import { Search, ShoppingCart, Plus, Minus, Trash2, Printer, CheckCircle2, Package, X, Lock, AlertCircle, TrendingUp, ChevronUp, ChevronDown, Banknote, CreditCard, QrCode, Wallet, ArrowLeft, ArrowRight, User, Truck, Percent, Keyboard, ClipboardList } from 'lucide-react';
import { PosOrdersDrawer } from '@/components/PosOrdersDrawer';
import { loadHistoricalData } from '@/store/data';
import { isOpenOrderStatus, orderReservesStock } from '@shared/orders.js';
import { normalizeDueDate, addDays, dueInfo, formatDueDate } from '@shared/paymentDue.js';
import { storeDay } from '@shared/dates.js';
import { isCardMethod } from '@shared/paymentMethods.js';
import { returnableLines, pendingBottles, bottleCount, depositTotal, buildBottlesInfo, parseBottlesInfo, broughtFromBottlesInfo } from '@shared/bottles.js';
import { BottlesPanel } from '@/components/BottlesPanel';
import { computeCardFee, extractCardFeeFromGross, getCardFeeRateInfo, isCigaretteProduct, type CardBrandId } from '@shared/cardFee.js';

const ORDERS_SYNC_EVENTS = ['ordersUpdated'];
const countOpenOrders = () => getOrders().filter(o => isOpenOrderStatus(o.status)).length;
import { motion, AnimatePresence } from 'motion/react';
import { useNavigate, useLocation } from 'react-router-dom';
import { formatCurrency, parseCurrency, formatCurrencyInput, formatProductDisplay, getDisplayQuantity, getDisplayPrice, formatStockDisplay, generateId, shouldConfirmQuickPay, matchesSearch } from '@/lib/utils';
import { printReceipt, printViaBluetooth, printViaUSBSerial, buildReceiptLines } from '@/lib/print';
import { formatWeightLabel, resolveWeightedSale, roundCurrency } from '@/lib/weight';
import { calculatePrice, getDefaultPrice, applyUnitPriceRules, officialPriceForMode, priceDeviatesFromOfficial, discountExceedsThreshold } from '@/lib/pricing';
import { BeerType, BEER_TYPE_OPTIONS, detectBeerType, getBeerTypeBadge } from '@/lib/beer';
import { toast } from 'sonner';

export default function POS() {
  const navigate = useNavigate();
  const location = useLocation();

  // "Sair do PDV" (tela cheia esconde a sidebar) — navegar direto pra
  // /painel quebrava pra quem não tem permissão 'dashboard' (ex: Vendedor):
  // o PrivateRoute joga de volta pra /painel/pdv, e o botão parecia não
  // fazer nada. Usa a mesma lista de navegação da sidebar e vai pro
  // primeiro item interno (não-externo, não-"em breve") que o usuário
  // realmente pode acessar.
  const handleExitPdv = () => {
    const firstAllowed = SIDEBAR_GROUPS
      .flatMap(g => g.items)
      .find(item => !item.comingSoon && !item.external && item.path !== '/painel/pdv' && hasPermission(item.permission));
    navigate(firstAllowed?.path || '/painel');
  };
  const [products, setProducts] = useState<Product[]>(() => getProducts());
  const [customers, setCustomers] = useState<Customer[]>(() => getCustomers());
  const [currentRegister, setCurrentRegister] = useState<CashRegister | null>(null);
  const [search, setSearch] = useState('');
  const [cart, setCart] = useState<SaleItem[]>([]);
  type PaymentKey = 'Pix' | 'Dinheiro' | 'Débito' | 'Crédito' | 'Crédito Parcelado';
  interface PaymentEntry { method: PaymentKey; amount: string; }
  const [paymentEntries, setPaymentEntries] = useState<PaymentEntry[]>([{ method: 'Pix', amount: '' }]);
  const [isFiado, setIsFiado] = useState(false);
  const [selectedCustomer, setSelectedCustomer] = useState<string>('');
  const [customerName, setCustomerName] = useState<string>('');
  const [deliveryFee, setDeliveryFee] = useState<string>('');
  const [deliveryAddress, setDeliveryAddress] = useState<string>('');
  const [discount, setDiscount] = useState<string>('');
  const [amountReceived, setAmountReceived] = useState<string>('');
  const [, setIsCheckoutOpen] = useState(false);
  // Redesign visual — Lista da Venda (desktop, xl+): Cliente/Entrega/
  // Desconto viram 3 seções próprias (cada uma com seu próprio toggle),
  // em vez de um único acordeão combinado. Só afeta a coluna direita do
  // desktop — o carrinho mobile (isCheckoutOpen) continua como estava.
  const [isClienteSectionOpen, setIsClienteSectionOpen] = useState(false);
  const [isEntregaSectionOpen, setIsEntregaSectionOpen] = useState(false);
  const [isDescontoSectionOpen, setIsDescontoSectionOpen] = useState(false);
  const [isCompleted, setIsCompleted] = useState(false);
  const [isPreFinalized, setIsPreFinalized] = useState(false);
  const [btStatus, setBtStatus] = useState<'idle' | 'connecting' | 'done' | 'error'>('idle');
  const [usbStatus, setUsbStatus] = useState<'idle' | 'connecting' | 'done' | 'error'>('idle');
  const [mobileTab, setMobileTab] = useState<'products' | 'cart'>('products');
  const [mobileCategory, setMobileCategory] = useState<string>('all');
  const [posBeerFilter, setPosBeerFilter] = useState<BeerType | 'all'>('all');
  const [companySettings, setCompanySettings] = useState<CompanySettings>(getCompanySettings());
  const [selectedProductForAdd, setSelectedProductForAdd] = useState<Product | null>(null);
  const [addQuantity, setAddQuantity] = useState<string>('');
  const [addPrice, setAddPrice] = useState<string>('');
  const [priceMode, setPriceMode] = useState<'unit' | 'wholesale' | 'atacarejo' | 'box' | 'kit' | 'wholesaleBox' | 'promo' | 'reprice' | 'weight'>('unit');
  // true assim que o usuário clica manualmente numa camada de preço —
  // trava o modo pra mudança de quantidade parar de recalcular/sobrescrever
  // a escolha (bug: selecionar Atacado e depois ajustar a quantidade fazia
  // a camada voltar sozinha pro Varejo se a qty ficasse abaixo do mínimo).
  // Reseta a cada produto novo, pra manter a sugestão automática por qty.
  const [priceModeLocked, setPriceModeLocked] = useState(false);
  const [weightInputMode, setWeightInputMode] = useState<'grams' | 'package'>('grams');
  const [addWeightGrams, setAddWeightGrams] = useState<string>('');
  const [addPackageCount, setAddPackageCount] = useState<string>('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [showCustomerDropdown, setShowCustomerDropdown] = useState(false);
  const [addChangeAsCredit, setAddChangeAsCredit] = useState(false);
  const [usedCredit, setUsedCredit] = useState(0);
  // Saldo de crédito do cliente depois da venda — só pro cupom
  const [receiptCreditBalance, setReceiptCreditBalance] = useState<number | null>(null);
  const [orderPreviouslyPaid, setOrderPreviouslyPaid] = useState(0);
  // Cascos: quantos o cliente trouxe por produto (sem entrada = trouxe todos),
  // cobrar caução (null = padrão: cobra), observação dos cascos e da venda.
  const [bottleBrought, setBottleBrought] = useState<Record<string, number>>({});
  const [chargeBottleDeposit, setChargeBottleDeposit] = useState<boolean | null>(null);
  const [bottleNotes, setBottleNotes] = useState('');
  const [saleNotes, setSaleNotes] = useState('');
  // Fotografia dos cascos da venda finalizada — pro comprovante
  const [receiptBottles, setReceiptBottles] = useState<{ count: number; deposit: number } | null>(null);
  // Trava síncrona de "salvar pedido" (o state só muda no próximo render —
  // dois cliques/atalhos no mesmo instante passavam pela checagem)
  const saveOrderLockRef = useRef(false);
  const [orderPreviousPaymentsLabel, setOrderPreviousPaymentsLabel] = useState('');
  const [editingOrderId, setEditingOrderId] = useState<string | null>(null);
  // Itens do pedido aberto como estavam ao abrir: o estoque deles já está
  // reservado (baixado) no banco desde que o pedido foi salvo.
  const [editingOrderItems, setEditingOrderItems] = useState<SaleItem[]>([]);
  const [tradeFromSaleId, setTradeFromSaleId] = useState<string | null>(null);
  // Aprovação do gerente dada na tela Vendas ("Abrir no PDV para troca") — o
  // servidor a exige em /api/checkout/trade quando o operador não é admin/gerente.
  const [tradeApprovalToken, setTradeApprovalToken] = useState<string | undefined>(undefined);
  const [tradeOriginalTotal, setTradeOriginalTotal] = useState<number>(0);
  const [alertMessage, setAlertMessage] = useState('');
  const [pendingAuthAction, setPendingAuthAction] = useState<{ type: 'cancel' } | null>(null);
  // Sprint 1 da auditoria do PDV — Correção 3: gate de autorização de
  // gerente para desconto acima do limite / preço manual fora da camada.
  // `onApproved` recebe o token de uso único emitido pelo servidor e
  // retoma exatamente a ação que estava pendente.
  const [pendingOverrideAuth, setPendingOverrideAuth] = useState<{
    type: 'discount' | 'manualPrice';
    details: string;
    onApproved: (token: string) => void;
  } | null>(null);
  const [isCheckoutProcessing, setIsCheckoutProcessing] = useState(false);
  const [isPaymentModalOpen, setIsPaymentModalOpen] = useState(false);
  const [isSaveOrderPayOpen, setIsSaveOrderPayOpen] = useState(false); // forma de pagamento ao salvar pedido
  const [saveOrderCashStep, setSaveOrderCashStep] = useState(false); // sub-tela: valor recebido em dinheiro + troco
  const [saveOrderCashAmount, setSaveOrderCashAmount] = useState('');
  const [orderDueDate, setOrderDueDate] = useState(''); // "Cliente vai pagar em" (AAAA-MM-DD) — ver @shared/paymentDue.js
  const [saveOrderNameError, setSaveOrderNameError] = useState(false); // nome do cliente é obrigatório ao salvar pedido
  const saveOrderNameRef = useRef<HTMLInputElement>(null);
  const [focusedPaymentIndex, setFocusedPaymentIndex] = useState(0);
  const [pendingPaymentSelectAllKey, setPendingPaymentSelectAllKey] = useState<PaymentKey | null>(null);
  // Sprint 2 (UX/UI) — Fase 2: atalho de pagamento rápido (Pix/Débito/
  // Crédito/Parcelado) com confirmação leve — ver renderQuickPayButtons.
  const [pendingQuickPay, setPendingQuickPay] = useState<PaymentKey | null>(null);
  const [pendingQuickPayAt, setPendingQuickPayAt] = useState(0);
  const hasRetriedProductsBootstrap = useRef(false);
  const keyboardHandlerRef = useRef<(e: KeyboardEvent) => void>(() => { });

  const cloneCartItemsWithFreshIds = (items: SaleItem[]) =>
    items.map(item => ({
      ...item,
      id: generateId(),
    }));

  // Derived payment state (drop-in replacements for the old individual useState variables)
  const paymentMethod = isFiado ? 'Pagar Depois' as const : paymentEntries[0].method;
  const paymentMethod2 = paymentEntries[1]?.method ?? 'Dinheiro';
  const isSplitPayment = useMemo(() => {
    return paymentEntries.filter((e, i) => parseCurrency(e.amount) > 0 || (i === 0 && e.method === 'Dinheiro' && parseCurrency(amountReceived) > 0)).length >= 2;
  }, [paymentEntries, amountReceived]);
  const splitAmount1 = (paymentEntries[0]?.method === 'Dinheiro' && !parseCurrency(paymentEntries[0]?.amount) && parseCurrency(amountReceived) > 0)
    ? amountReceived
    : (paymentEntries[0]?.amount ?? '');
  const deliveryFeeParsed = useMemo(() => parseCurrency(deliveryFee) || 0, [deliveryFee]);
  const discountParsed = useMemo(() => parseCurrency(discount) || 0, [discount]);
  const [cardBrand, setCardBrand] = useState<CardBrandId>('visa_master');
  const [cardInstallments, setCardInstallments] = useState<number>(2);
  const passFeeToCustomer = Boolean(companySettings?.passCardFeeToCustomer);
  const cardFeeOpts = useMemo(() => ({ brand: cardBrand, installments: cardInstallments }), [cardBrand, cardInstallments]);

  // Cigarro (tanto na carteira/maço quanto na unidade avulsa) SEMPRE repassa
  // a taxa de cartão (Débito, Crédito e Crédito Parcelado) ao cliente, mesmo
  // quando o repasse geral da loja (passFeeToCustomer) estiver desativado.
  const cigaretteSubtotal = useMemo(() => {
    return roundCurrency(
      cart.reduce((sum, item) => {
        const prod = products.find(p => p.id === item.productId);
        const isCig =
          (prod && isCigaretteProduct(prod)) ||
          (prod?.isKit && prod.kitItems?.some(ki => isCigaretteProduct(products.find(p => p.id === ki.productId)))) ||
          isCigaretteProduct(item as any);
        return isCig ? sum + getItemLineTotal(item) : sum;
      }, 0)
    );
  }, [cart, products]);

  const baseTotal = useMemo(() => roundCurrency(Math.max(0, cart.reduce((sum, item) => sum + getItemLineTotal(item), 0) + deliveryFeeParsed - discountParsed)), [cart, deliveryFeeParsed, discountParsed]);
  const netSaleBase = useMemo(() => roundCurrency(Math.max(0, baseTotal - usedCredit - orderPreviouslyPaid)), [baseTotal, usedCredit, orderPreviouslyPaid]);
  const feeBearingTotal = useMemo(
    () => roundCurrency(passFeeToCustomer ? netSaleBase : Math.min(netSaleBase, cigaretteSubtotal)),
    [passFeeToCustomer, netSaleBase, cigaretteSubtotal]
  );
  const hasFeePassThrough = passFeeToCustomer || feeBearingTotal > 0;

  // Taxa repassada que vem embutida no valor `gross` de UMA forma de cartão.
  // `pool` = quanto do valor do cigarro ainda não foi coberto por outra forma
  // de cartão — assim, com dois cartões, a taxa do cigarro é cobrada uma vez só.
  // Devolve a taxa e quanto do pool essa forma consumiu.
  const customerFeeForLeg = (gross: number, method: string, pool: number): { fee: number; used: number } => {
    if (!isCardMethod(method) || gross <= 0 || !hasFeePassThrough) return { fee: 0, used: 0 };
    if (passFeeToCustomer) {
      const fee = extractCardFeeFromGross(gross, method, companySettings, cardFeeOpts);
      return { fee, used: roundCurrency(gross - fee) };
    }
    if (pool <= 0.005) return { fee: 0, used: 0 };
    const maxCigFee = computeCardFee(pool, method, companySettings, cardFeeOpts);
    if (gross >= pool + maxCigFee - 0.005) return { fee: maxCigFee, used: pool };
    const fee = extractCardFeeFromGross(gross, method, companySettings, cardFeeOpts);
    return { fee, used: roundCurrency(gross - fee) };
  };

  // Percorre as formas na ordem, consumindo o pool do cigarro.
  // `fees[i]` = taxa repassada embutida na forma i; `poolLeft` = cigarro ainda sem taxa.
  const walkCardLegs = (entries: Array<{ method: string; amount: string }>) => {
    let pool = feeBearingTotal;
    const fees = entries.map(e => {
      const r = customerFeeForLeg(parseCurrency(e.amount), e.method, pool);
      pool = Math.max(0, roundCurrency(pool - r.used));
      return r.fee;
    });
    return { fees, poolLeft: pool };
  };

  // Taxa somada ao total cobrado do cliente (geral ou somente sobre o cigarro)
  const cardFee = useMemo(() => {
    if (!hasFeePassThrough) return 0;
    if (!isSplitPayment) {
      const activeMethod = paymentEntries[0]?.method || paymentMethod;
      return feeBearingTotal > 0 ? computeCardFee(feeBearingTotal, activeMethod, companySettings, cardFeeOpts) : 0;
    }
    return roundCurrency(walkCardLegs(paymentEntries).fees.reduce((s, f) => s + f, 0));
  }, [hasFeePassThrough, isSplitPayment, paymentEntries, paymentMethod, feeBearingTotal, companySettings, cardFeeOpts, passFeeToCustomer]);

  const cardMachineFee = useMemo(() => {
    if (!isSplitPayment) {
      const activeMethod = paymentEntries[0]?.method || paymentMethod;
      return computeCardFee(netSaleBase > 0 ? netSaleBase : baseTotal, activeMethod, companySettings, cardFeeOpts);
    }
    const { fees } = walkCardLegs(paymentEntries);
    return roundCurrency(paymentEntries.reduce((s, e, i) => {
      const amt = parseCurrency(e.amount);
      if (amt <= 0) return s;
      const legBase = Math.max(0, amt - fees[i]);
      return s + computeCardFee(legBase, e.method, companySettings, cardFeeOpts);
    }, 0));
  }, [paymentEntries, isSplitPayment, netSaleBase, baseTotal, paymentMethod, companySettings, cardFeeOpts, passFeeToCustomer, feeBearingTotal]);

  const total = useMemo(() => roundCurrency(Math.max(0, baseTotal + cardFee - usedCredit)), [baseTotal, cardFee, usedCredit]);
  // Valor da VENDA ainda a pagar (sem a caução dos cascos)
  const saleToPay = useMemo(() => roundCurrency(Math.max(0, total - orderPreviouslyPaid)), [total, orderPreviouslyPaid]);

  // Cascos (garrafas retornáveis) — shared/bottles.js. A caução não é receita:
  // fica fora de `total`, mas o cliente paga junto (entra em `totalToPay`).
  const productsById = useMemo(() => new Map(products.map(p => [p.id, p])), [products]);
  const bottleLines = useMemo(
    () => (tradeFromSaleId ? [] : returnableLines(cart, productsById)),
    [cart, productsById, tradeFromSaleId]
  );
  const pendingBottleLines = useMemo(() => pendingBottles(bottleLines, bottleBrought), [bottleLines, bottleBrought]);
  const pendingBottleCount = bottleCount(pendingBottleLines);
  const bottleDepositPending = depositTotal(pendingBottleLines);
  const chargeDeposit = chargeBottleDeposit ?? true;
  const bottleDepositDue = !isFiado && chargeDeposit ? bottleDepositPending : 0;
  // O que o cliente paga agora: venda + caução
  const totalToPay = roundCurrency(saleToPay + bottleDepositDue);

  // Total mostrado no rodapé/barra do carrinho: só inclui a taxa de cartão
  // depois que a forma de pagamento é escolhida (janela de pagamento aberta
  // ou pagamento rápido clicado). Antes disso a forma marcada pode ser só a
  // que sobrou de uma tentativa anterior, e o total ficava com centavos a mais.
  const footerTotal = useMemo(() => {
    const t = orderPreviouslyPaid > 0 ? saleToPay : total;
    if (isPaymentModalOpen || pendingQuickPay) return t;
    return roundCurrency(Math.max(0, t - cardFee));
  }, [orderPreviouslyPaid, saleToPay, total, isPaymentModalOpen, pendingQuickPay, cardFee]);

  // Valor passado na maquininha e valor líquido que a loja vai receber da Ton (uso interno)
  const hasParceladoSelected = useMemo(
    () => paymentEntries.some(e => e.method === 'Crédito Parcelado') || paymentMethod === 'Crédito Parcelado',
    [paymentEntries, paymentMethod]
  );
  const { netFromMachine, activeCardRateInfo } = useMemo(() => {
    const activeCards = paymentEntries.map(e => e.method).filter(isCardMethod);
    const primaryCardMethod = activeCards[0] || (isCardMethod(paymentMethod) ? paymentMethod : '');
    const rateInfo = primaryCardMethod
      ? getCardFeeRateInfo(primaryCardMethod, companySettings, cardFeeOpts)
      : { type: 'percent' as const, val: 0, brand: cardBrand, brandLabel: cardBrand === 'elo_amex' ? 'Elo / Amex' : 'Visa / Master', installments: cardInstallments };
    if (!primaryCardMethod) {
      return { netFromMachine: 0, activeCardRateInfo: rateInfo };
    }
    const gross = !isSplitPayment
      ? (orderPreviouslyPaid > 0 ? saleToPay : total)
      : roundCurrency(paymentEntries.reduce((s, e) => isCardMethod(e.method) ? s + parseCurrency(e.amount) : s, 0));
    const net = Math.max(0, roundCurrency(gross - cardMachineFee));
    return { netFromMachine: net, activeCardRateInfo: rateInfo };
  }, [paymentEntries, paymentMethod, isSplitPayment, orderPreviouslyPaid, saleToPay, total, cardMachineFee, companySettings, cardFeeOpts, cardBrand, cardInstallments]);
  // Sprint Visual: valor SÓ PARA EXIBIÇÃO no rodapé do carrinho (soma dos
  // itens, sem entrega/desconto/taxa) — nunca é lido de volta em nenhum
  // cálculo de checkout, desconto ou total real da venda.
  const cartItemsSubtotal = useMemo(() => roundCurrency(cart.reduce((sum, item) => sum + getItemLineTotal(item), 0)), [cart]);
  const totalItems = useMemo(() => cart.reduce((sum, item) => sum + (item.isWeighted ? 1 : item.quantity), 0), [cart]);
  const totalEntered = useMemo(() => {
    return roundCurrency(paymentEntries.reduce((s, e, i) => {
      let amt = parseCurrency(e.amount);
      if (amt <= 0 && e.method === 'Dinheiro' && i === 0 && parseCurrency(amountReceived) > 0) {
        amt = parseCurrency(amountReceived);
      }
      return s + amt;
    }, 0));
  }, [paymentEntries, amountReceived]);
  const remainder = useMemo(() => roundCurrency(Math.max(0, totalToPay - totalEntered)), [totalToPay, totalEntered]);
  const amountReceivedNum = useMemo(() => parseCurrency(amountReceived), [amountReceived]);
  // Troco que fica como crédito do cliente em vez de voltar em dinheiro.
  // Exige cliente: sem ele o crédito não tem onde ser lançado e o valor
  // sumiria do controle. Usado na validação do pagamento, no lançamento de
  // caixa e no cálculo do crédito — sempre a mesma condição.
  const changeKeptAsCredit = addChangeAsCredit && !!selectedCustomer;

  // Config de taxa por forma de cartão (tipo + valor), lida das configurações
  const cardFeeConfig = (method: string) => {
    const info = getCardFeeRateInfo(method, companySettings, cardFeeOpts);
    return info.val > 0 ? { type: info.type, val: info.val } : null;
  };

  // Quanto cobrar numa forma para cobrir `base` — cartão com a taxa embutida
  // quando `passFeeToCustomer` estiver ativo OU quando houver cigarro no carrinho.
  // `cigPool` = cigarro ainda sem taxa (padrão: o cigarro todo, forma única).
  const grossChargeFor = (method: string, base: number, cigPool: number = feeBearingTotal) => {
    if (base <= 0) return 0;
    if (!hasFeePassThrough || !isCardMethod(method)) return roundCurrency(base);
    const feeBase = passFeeToCustomer ? base : Math.min(base, cigPool);
    const fee = feeBase > 0 ? computeCardFee(feeBase, method, companySettings, cardFeeOpts) : 0;
    return roundCurrency(base + fee);
  };

  // Base restante a cobrir (sem taxa), considerando o que já foi digitado
  // (cada forma com valor cobre valor − taxa da própria forma quando há repasse)
  const remainingBaseToCover = () => {
    const { fees } = walkCardLegs(paymentEntries);
    let baseCovered = paymentEntries.reduce((s, e, i) => {
      let amt = parseCurrency(e.amount);
      if (amt <= 0 && e.method === 'Dinheiro' && i === 0 && parseCurrency(amountReceived) > 0) {
        amt = parseCurrency(amountReceived);
      }
      if (amt <= 0) return s;
      return s + (amt - fees[i]);
    }, 0);
    return roundCurrency(baseTotal - usedCredit - orderPreviouslyPaid - baseCovered);
  };

  // Quanto cobrar nesta forma de cartão para fechar o restante da venda,
  // JÁ com a taxa embutida (quando repasse geral ou taxa de cigarro estiver ativa).
  const cardChargeForRemaining = (method: string) => {
    if (!hasFeePassThrough || !cardFeeConfig(method)) return 0;
    const remainingBase = remainingBaseToCover();
    if (remainingBase <= 0.005) return 0;
    return grossChargeFor(method, remainingBase, walkCardLegs(paymentEntries).poolLeft);
  };

  const calculateSecondLegAmount = (method2: string, amount1Str: string) => {
    const val1 = parseCurrency(amount1Str);
    const m1 = paymentEntries[0]?.method || 'Pix';
    const leg1 = customerFeeForLeg(val1, m1, feeBearingTotal);
    const base1 = Math.max(0, val1 - leg1.fee);
    const netTotalBase = Math.max(0, baseTotal - usedCredit - orderPreviouslyPaid);
    const remainingBase = Math.max(0, netTotalBase - base1);
    if (remainingBase <= 0.005) return 0;
    const poolAfter1 = Math.max(0, roundCurrency(feeBearingTotal - leg1.used));
    return hasFeePassThrough && cardFeeConfig(method2) ? grossChargeFor(method2, remainingBase, poolAfter1) : remainingBase;
  };

  // Compat setters used throughout the component
  const setPaymentMethod = (m: typeof paymentMethod) => {
    if (m === 'Pagar Depois') { setIsFiado(true); return; }
    setIsFiado(false);
    setPaymentEntries(prev => {
      const first = { method: m, amount: prev[0]?.amount || '' };
      if (prev.length >= 2) {
        const secondMethod = prev[1]?.method ?? 'Dinheiro';
        const rest = calculateSecondLegAmount(secondMethod, first.amount);
        const second = { method: secondMethod, amount: rest > 0 ? formatPaymentEntryAmount(rest) : (prev[1]?.amount ?? '') };
        return [first, second];
      }
      return [first];
    });
  };
  const setIsSplitPayment = (v: boolean | ((prev: boolean) => boolean)) => {
    setPaymentEntries(prev => {
      const cur = prev.filter(e => parseCurrency(e.amount) > 0).length >= 2;
      const next = typeof v === 'function' ? v(cur) : v;
      if (!next) return [{ method: prev[0].method, amount: '' }];
      const m2 = prev[1]?.method ?? 'Dinheiro';
      const rest = calculateSecondLegAmount(m2, prev[0]?.amount || '');
      return prev.length < 2 ? [...prev, { method: m2, amount: rest > 0 ? formatPaymentEntryAmount(rest) : '' }] : prev;
    });
  };
  const formatPaymentEntryAmount = (value: number) =>
    roundCurrency(Math.max(0, value)).toFixed(2).replace('.', ',');
  const PAYMENT_MODAL_KEYS = ['Pix', 'Dinheiro', 'Débito', 'Crédito', 'Crédito Parcelado'] as const;

  const handleQuickAmount = (value: number | 'exato') => {
    const focusedKey = PAYMENT_MODAL_KEYS[focusedPaymentIndex];
    let amountStr: string;
    if (value === 'exato') {
      const dinSingle = focusedKey === 'Dinheiro' && !isSplitPayment && paymentEntries[0]?.method === 'Dinheiro';
      if (dinSingle) {
        amountStr = formatPaymentEntryAmount(totalToPay);
      } else {
        const cur = parseCurrency(paymentEntries.find(e => e.method === focusedKey)?.amount || '');
        amountStr = formatPaymentEntryAmount(roundCurrency(cur + remainder));
      }
    } else {
      amountStr = `${value},00`;
    }
    const entryIdx = paymentEntries.findIndex(e => e.method === focusedKey);
    const isPrimary = entryIdx === 0;
    if (focusedKey === 'Dinheiro' && isPrimary && !isSplitPayment) {
      setAmountReceived(amountStr);
      setPaymentEntries(prev => prev.map((en, i) => i === 0 ? { ...en, amount: amountStr } : en));
      setAddChangeAsCredit(false);
      return;
    }
    if (focusedKey === 'Dinheiro' && entryIdx < 0) {
      // Se já existe outra forma com valor (split em andamento), adiciona o
      // Dinheiro como entrada normal — NÃO reseta para "dinheiro recebido"
      // (isso apagava as outras formas ao usar Exato no split).
      const hasOther = paymentEntries.some(e => parseCurrency(e.amount) > 0);
      if (hasOther) {
        setPaymentEntries(prev => {
          const me = prev.filter((en, i) => i === 0 || parseCurrency(en.amount) > 0);
          return [...me, { method: 'Dinheiro', amount: amountStr }];
        });
        return;
      }
      setAmountReceived(amountStr);
      setPaymentEntries([{ method: 'Dinheiro', amount: amountStr }]);
      return;
    }
    if (entryIdx >= 0) {
      setPaymentEntries(prev => prev.map((en, i) => i === entryIdx ? { ...en, amount: amountStr } : en));
    } else {
      if (paymentEntries.length === 1 && !parseCurrency(paymentEntries[0]?.amount) && parseCurrency(amountReceived) <= 0) {
        setAmountReceived(focusedKey === 'Dinheiro' ? amountStr : '');
        setPaymentEntries([{ method: focusedKey, amount: amountStr }]);
      } else {
        setPaymentEntries(prev => {
          const me = prev.map((en, i) => {
            if (i === 0 && en.method === 'Dinheiro' && !parseCurrency(en.amount) && parseCurrency(amountReceived) > 0) {
              return { ...en, amount: amountReceived };
            }
            return en;
          }).filter((en, i) => i === 0 || parseCurrency(en.amount) > 0);
          return [...me, { method: focusedKey, amount: amountStr }];
        });
      }
    }
  };

  // Clique (ou Enter) numa forma de pagamento: preenche o campo com o valor
  // que fecha a venda — cartão já com a taxa embutida. O valor entra
  // selecionado, então digitar por cima substitui. Não sobrescreve campo
  // que já tem valor digitado.
  const fillPaymentMethod = (key: PaymentKey) => {
    const dinPrimary = key === 'Dinheiro' && paymentEntries[0]?.method === 'Dinheiro' && !isSplitPayment;
    const currentVal = dinPrimary
      ? (parseCurrency(amountReceived) || parseCurrency(paymentEntries[0]?.amount))
      : parseCurrency(paymentEntries.find(e => e.method === key)?.amount || '');
    if (currentVal > 0) return;

    const charge = cardFeeConfig(key) ? cardChargeForRemaining(key) : remainingBaseToCover();
    if (charge <= 0.005) {
      // Venda já coberta: se só UMA forma tem valor, clicar em outra TROCA o
      // pagamento para ela (recalculando a taxa). Split real (2+ formas com
      // valor) não é alterado — o operador edita os campos manualmente.
      const entriesWithValue = paymentEntries.filter(e => parseCurrency(e.amount) > 0);
      const dinReceived = paymentEntries[0]?.method === 'Dinheiro' && !isSplitPayment && parseCurrency(amountReceived) > 0 ? 1 : 0;
      if (entriesWithValue.length + dinReceived !== 1) return;
      const fullBase = roundCurrency(Math.max(0, baseTotal - usedCredit - orderPreviouslyPaid));
      if (fullBase <= 0.005) return;
      const switched = grossChargeFor(key, fullBase);
      if (key === 'Dinheiro') {
        setAmountReceived(formatPaymentEntryAmount(switched));
        setPaymentEntries([{ method: 'Dinheiro', amount: formatPaymentEntryAmount(switched) }]);
        setAddChangeAsCredit(false);
      } else {
        setAmountReceived('');
        setPaymentEntries([{ method: key, amount: formatPaymentEntryAmount(switched) }]);
      }
      setPendingPaymentSelectAllKey(key);
      return;
    }

    const nothingTypedYet = paymentEntries.every(e => parseCurrency(e.amount) <= 0) && parseCurrency(amountReceived) <= 0;
    if (key === 'Dinheiro' && nothingTypedYet) {
      // Dinheiro como forma única usa amountReceived (permite receber a mais e dar troco)
      setAmountReceived(formatPaymentEntryAmount(charge));
      setPaymentEntries([{ method: 'Dinheiro', amount: formatPaymentEntryAmount(charge) }]);
      setAddChangeAsCredit(false);
      setPendingPaymentSelectAllKey(key);
      return;
    }
    setCardAmount(key, charge);
    setPendingPaymentSelectAllKey(key);
  };

  // Preenche uma forma de cartão com o valor calculado (restante c/ taxa)
  const setCardAmount = (method: string, amountNum: number) => {
    const amtStr = formatPaymentEntryAmount(amountNum);
    setPaymentEntries(prev => {
      // Mantém apenas formas com valor (descarta a pré-selecionada vazia, que
      // ficava como principal e gravava a venda com o método errado) e a mesma forma
      const kept = prev.filter(e => parseCurrency(e.amount) > 0 && e.method !== method);
      // Preserva dinheiro digitado como primário (guardado em amountReceived)
      const dinPrimary = prev[0]?.method === 'Dinheiro' && parseCurrency(prev[0]?.amount) <= 0;
      if (dinPrimary && parseCurrency(amountReceived) > 0 && !kept.some(e => e.method === 'Dinheiro')) {
        kept.unshift({ method: 'Dinheiro', amount: formatPaymentEntryAmount(parseCurrency(amountReceived)) });
      }
      return [...kept, { method: method as any, amount: amtStr }];
    });
    if (parseCurrency(amountReceived) > 0) setAmountReceived('');
  };

  // Sprint 2 (UX/UI) — Fase 2: abrir o modal completo (Finalizar Venda ou
  // Salvar Pedido), por qualquer caminho (clique ou F7/F8), sempre cancela
  // uma confirmação de pagamento rápido pendente — evita ficar um "Confirmar
  // Pix" preso depois do operador decidir usar o modal completo.
  useEffect(() => {
    if (isPaymentModalOpen || isSaveOrderPayOpen) setPendingQuickPay(null);
  }, [isPaymentModalOpen, isSaveOrderPayOpen]);

  // Sincroniza índice focado ao abrir o modal
  useEffect(() => {
    if (isPaymentModalOpen) {
      const idx = PAYMENT_MODAL_KEYS.indexOf(paymentMethod as typeof PAYMENT_MODAL_KEYS[number]);
      setFocusedPaymentIndex(idx >= 0 ? idx : 0);
    }
  }, [isPaymentModalOpen]);

  // Se o operador já preencheu o valor em uma única forma de cartão e troca a
  // Bandeira (Visa/Master ↔ Elo/Amex) ou o número de Parcelas, atualiza o
  // valor preenchido caso a taxa repassada ao cliente (ex.: cigarro) tenha mudado.
  useEffect(() => {
    if (isSplitPayment || paymentEntries.length !== 1) return;
    const entry = paymentEntries[0];
    if (!entry || !isCardMethod(entry.method)) return;
    if (parseCurrency(entry.amount) <= 0) return;
    const expected = formatPaymentEntryAmount(totalToPay);
    if (entry.amount !== expected) {
      setPaymentEntries([{ method: entry.method, amount: expected }]);
    }
  }, [cardBrand, cardInstallments, totalToPay]);

  // Navegação por teclado no modal de pagamento
  useEffect(() => {
    if (!isPaymentModalOpen) return;
    const handle = (e: KeyboardEvent) => {
      const noAmountsYet = paymentEntries.length === 1 && !parseCurrency(paymentEntries[0]?.amount) && parseCurrency(amountReceived) <= 0;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        const newIdx = Math.min(focusedPaymentIndex + 1, PAYMENT_MODAL_KEYS.length - 1);
        setFocusedPaymentIndex(newIdx);
        if (noAmountsYet) { setAmountReceived(''); setPaymentEntries([{ method: PAYMENT_MODAL_KEYS[newIdx], amount: '' }]); }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        const newIdx = Math.max(focusedPaymentIndex - 1, 0);
        setFocusedPaymentIndex(newIdx);
        if (noAmountsYet) { setAmountReceived(''); setPaymentEntries([{ method: PAYMENT_MODAL_KEYS[newIdx], amount: '' }]); }
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const key = PAYMENT_MODAL_KEYS[focusedPaymentIndex];
        fillPaymentMethod(key);
      } else if (e.key === 'Escape') {
        setIsPaymentModalOpen(false);
      }
    };
    window.addEventListener('keydown', handle);
    return () => window.removeEventListener('keydown', handle);
  }, [isPaymentModalOpen, focusedPaymentIndex, paymentEntries, isSplitPayment, amountReceived, total]);

  useEffect(() => {
    if (!isPaymentModalOpen) return;
    const key = PAYMENT_MODAL_KEYS[focusedPaymentIndex];
    if (!key) return;
    const input = document.querySelector<HTMLInputElement>(`input[data-payment-key="${key}"]`);
    if (!input || document.activeElement === input) return;
    input.focus({ preventScroll: true });
    const len = input.value.length;
    try {
      if (pendingPaymentSelectAllKey === key) {
        input.setSelectionRange(0, len);
        setPendingPaymentSelectAllKey(null);
      } else {
        input.setSelectionRange(len, len);
      }
    } catch {
      // Some input modes may not support manual selection; focus alone is enough.
    }
  }, [isPaymentModalOpen, focusedPaymentIndex, paymentEntries, pendingPaymentSelectAllKey]);

  useEffect(() => {
    setProducts(getProducts());
    setCustomers(getCustomers());
    setCurrentRegister(getCurrentRegister());
    setCompanySettings(getCompanySettings());

    if (location.state?.editOrder) {
      applyOrderToPos(location.state.editOrder as Order);
      // Clear state
      window.history.replaceState({}, document.title);
    } else if (location.state?.importCart) {
      setCart(cloneCartItemsWithFreshIds(location.state.importCart as SaleItem[]));
      window.history.replaceState({}, document.title);
    } else if (location.state?.tradeFromSale) {
      const sale = location.state.tradeFromSale as Sale;
      setCart(cloneCartItemsWithFreshIds(sale.items));
      setTradeFromSaleId(sale.id);
      setTradeApprovalToken(location.state.managerApprovalToken);
      setTradeOriginalTotal(sale.total);
      if (sale.customerId) setSelectedCustomer(sale.customerId);
      const tradeName = (sale as any).customerName || '';
      if (tradeName) setCustomerName(tradeName);
      window.history.replaceState({}, document.title);
    }
  }, [location.state]);

  // Carrega um pedido no PDV para finalizar/editar — usado ao vir da tela de
  // Pedidos (location.state.editOrder) e pela gaveta "Pedidos" do próprio PDV.
  function applyOrderToPos(order: Order) {
    setCart(cloneCartItemsWithFreshIds(order.items));
    // Pedido do catálogo/atacado não reservou nada — não há o que somar
    setEditingOrderItems(orderReservesStock(order) ? (order.items || []) : []);
    setSelectedCustomer(order.customerId || '');
    setCustomerName(order.customerName || '');
    setDeliveryFee(order.deliveryFee != null ? Number(order.deliveryFee).toFixed(2).replace('.', ',') : '');
    setDeliveryAddress(order.customerAddress || '');
    setDiscount(order.discount != null ? Number(order.discount).toFixed(2).replace('.', ',') : '');
    setEditingOrderId(order.id);
    setSaleNotes(order.notes || '');
    setOrderDueDate(normalizeDueDate(order.paymentDueDate) || '');
    // Cascos combinados ao salvar o pedido: volta o "Trouxe", a caução e a
    // observação — ao finalizar, o checkout grava os BottleLoan como sempre.
    const savedBottles = parseBottlesInfo(order.bottlesInfo);
    setBottleBrought(broughtFromBottlesInfo(savedBottles));
    setChargeBottleDeposit(savedBottles ? savedBottles.chargeDeposit : null);
    setBottleNotes(savedBottles?.notes || '');
    // Pré-seleciona a forma combinada no pedido — no cartão, a taxa é
    // recalculada sobre o total e bate com o valor salvo no pedido.
    // Se o pedido já tinha valor recebido/troco anotado (pré-finalização ou
    // "Salvar Pedido" em Dinheiro), restaura também — evita o operador ter
    // que digitar tudo de novo na hora de finalizar.
    const asCurrencyStr = (n: number) => n.toFixed(2).replace('.', ',');
    if (order.splitAmount1 != null && order.splitAmount2 != null && order.paymentMethod) {
      const [method1, method2] = order.paymentMethod.split(' + ');
      const isValidMethod = (m?: string): m is PaymentEntry['method'] =>
        !!m && ['Pix', 'Dinheiro', 'Débito', 'Crédito', 'Crédito Parcelado'].includes(m);
      setPaymentEntries([
        { method: isValidMethod(method1) ? method1 : 'Pix', amount: asCurrencyStr(order.splitAmount1) },
        { method: isValidMethod(method2) ? method2 : 'Dinheiro', amount: asCurrencyStr(order.splitAmount2) },
      ]);
    } else if (order.paymentMethod && ['Pix', 'Dinheiro', 'Débito', 'Crédito', 'Crédito Parcelado'].includes(order.paymentMethod)) {
      setPaymentEntries([{ method: order.paymentMethod as PaymentEntry['method'], amount: '' }]);
      if (order.amountReceived != null) setAmountReceived(asCurrencyStr(order.amountReceived));
    }
    setUsedCredit(order.usedCredit || 0);
    setAddChangeAsCredit(!!order.changeAsCredit);
    const paidSoFar = (order.payments || []).reduce((s, p) => s + (p.amount || 0), 0);
    setOrderPreviouslyPaid(roundCurrency(paidSoFar));
    if (order.payments && order.payments.length > 0) {
      // Agrupa por forma de pagamento — um pedido pode ter recebido mais de
      // um pagamento parcial (ex: sinal em Pix, depois mais em Dinheiro).
      const byMethod = new Map<string, number>();
      order.payments.forEach(p => {
        byMethod.set(p.paymentMethod, roundCurrency((byMethod.get(p.paymentMethod) || 0) + (p.amount || 0)));
      });
      setOrderPreviousPaymentsLabel(
        Array.from(byMethod.entries()).map(([method, amt]) => `${method} ${formatCurrency(amt)}`).join(' + ')
      );
    } else {
      setOrderPreviousPaymentsLabel('');
    }
  }

  // Gaveta "Pedidos" (F6): carregar um pedido em aberto direto no PDV.
  const [isOrdersDrawerOpen, setIsOrdersDrawerOpen] = useState(false);
  const [openOrdersCount, setOpenOrdersCount] = useState(countOpenOrders);
  useEffect(() => {
    void loadHistoricalData(['orders']).then(() => setOpenOrdersCount(countOpenOrders()));
  }, []);
  useDataSync(ORDERS_SYNC_EVENTS, () => setOpenOrdersCount(countOpenOrders()));
  const loadOrderFromDrawer = (order: Order) => {
    if (cart.length > 0 && editingOrderId !== order.id) {
      const ok = window.confirm('Já existe uma venda em andamento no PDV. Trocar pelo pedido escolhido? Os itens atuais serão descartados.');
      if (!ok) return;
    }
    resetPOS();
    setEditingOrderItems([]);
    setIsPaymentModalOpen(false);
    applyOrderToPos(order);
    setIsOrdersDrawerOpen(false);
    setTimeout(() => document.getElementById('pos-search-input')?.focus(), 80);
  };

  // Fontes do visual do PDV (as mesmas do catálogo público)
  useEffect(() => {
    if (document.getElementById('pos-fonts')) return;
    const link = document.createElement('link');
    link.id = 'pos-fonts';
    link.rel = 'stylesheet';
    link.href = 'https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,700;12..96,800&family=Manrope:wght@500;600;700;800&display=swap';
    document.head.appendChild(link);
  }, []);

  const syncEvents = useMemo(() => ['productsUpdated', 'customersUpdated', 'registersUpdated', 'settingsUpdated', 'dataReady'], []);
  useDataSync(syncEvents, () => {
    setProducts(getProducts());
    setCustomers(getCustomers());
    setCurrentRegister(getCurrentRegister());
    setCompanySettings(getCompanySettings());
  });

  useEffect(() => {
    if (products.length > 0) {
      return;
    }
    if (!isDataReady() || hasRetriedProductsBootstrap.current) return;

    hasRetriedProductsBootstrap.current = true;
    let cancelled = false;

    const rescueProductsBootstrap = async () => {
      try {
        await refreshAllData();
      } catch {
        // Keep fallback behavior below; a failed rescue should not break the PDV.
      }

      if (cancelled) return;

      const rescuedProducts = getProducts();
      setProducts(rescuedProducts);
    };

    void rescueProductsBootstrap();

    return () => {
      cancelled = true;
    };
  }, [products.length]);

  useEffect(() => {
    if (currentRegister) return;

    let cancelled = false;

    const refreshRegisterState = async () => {
      const localRegister = getCurrentRegister();
      if (localRegister) {
        if (!cancelled) setCurrentRegister(localRegister);
        return;
      }

      if (getRegisters().length > 0) return;

      try {
        await ensureCashFlowLoaded();
      } catch {
        return;
      }

      if (!cancelled) {
        setCurrentRegister(getCurrentRegister());
      }
    };

    void refreshRegisterState();

    return () => {
      cancelled = true;
    };
  }, [currentRegister]);

  useEffect(() => {
    let cancelled = false;

    const refreshRegisterState = async () => {
      const localRegister = getCurrentRegister();
      if (localRegister) {
        if (!cancelled) setCurrentRegister(localRegister);
        return;
      }

      if (getRegisters().length > 0) {
        if (!cancelled) setCurrentRegister(null);
        return;
      }

      try {
        await ensureCashFlowLoaded();
        if (!cancelled) {
          setCurrentRegister(getCurrentRegister());
        }
      } catch {
        // Keep the last known register state if the refresh fails.
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void refreshRegisterState();
      }
    };

    const handleWindowFocus = () => {
      void refreshRegisterState();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('focus', handleWindowFocus);

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', handleWindowFocus);
    };
  }, []);

  // Reset selected index when search changes
  useEffect(() => {
    setSelectedIndex(0);
  }, [search]);

  // Cursor sempre pronto na busca ao abrir o PDV — antes só focava depois
  // de uma ação (F2, confirmar item, etc.), então ao entrar na tela ou
  // recarregar a página o operador precisava clicar no campo antes de
  // digitar/bipar o primeiro produto.
  useEffect(() => {
    document.getElementById('pos-search-input')?.focus();
  }, []);

  // Global Keyboard Shortcuts — ref atualizado a cada render; listener registrado uma única vez
  keyboardHandlerRef.current = (e: KeyboardEvent) => {
    // F6: abre/fecha a gaveta de Pedidos. Com ela aberta, os outros atalhos
    // do PDV ficam desligados (a gaveta trata o próprio Esc).
    if (e.key === 'F6') {
      e.preventDefault();
      if (!isPaymentModalOpen && !selectedProductForAdd) setIsOrdersDrawerOpen(v => !v);
      return;
    }
    if (isOrdersDrawerOpen) return;

    // F2: Focus Search
    if (e.key === 'F2') {
      e.preventDefault();
      document.getElementById('pos-search-input')?.focus();
    }

    // F3: Focar no Carrinho
    if (e.key === 'F3') {
      e.preventDefault();
      const firstCartItem = document.querySelector('[data-cart-item]') as HTMLElement;
      if (firstCartItem) {
        firstCartItem.focus();
      }
    }

    // F8: Finalizar Venda — abre modal de pagamento
    if (e.key === 'F8') {
      e.preventDefault();
      if (cart.length > 0 && !isCompleted && !selectedProductForAdd) {
        setIsPaymentModalOpen(true);
      }
    }

    // F7: Salvar Pedido — pergunta a forma de pagamento antes
    if (e.key === 'F7') {
      e.preventDefault();
      if (cart.length > 0 && !isCompleted && !selectedProductForAdd) {
        setIsSaveOrderPayOpen(true);
      }
    }

    // F9: Cancelar Venda (Limpar carrinho)
    if (e.key === 'F9') {
      e.preventDefault();
      if (cart.length > 0 && !isCompleted && !selectedProductForAdd) {
        if (window.confirm('Deseja cancelar a venda atual e limpar o carrinho?')) {
          setPendingAuthAction({ type: 'cancel' });
        }
      }
    }

    // Alt + 1/2/3/4: Payment Methods
    if (e.altKey && !isCompleted && !selectedProductForAdd) {
      if (e.key === '1') { e.preventDefault(); setPaymentMethod('Pix'); }
      if (e.key === '2') { e.preventDefault(); setPaymentMethod('Dinheiro'); }
      if (e.key === '3') { e.preventDefault(); setPaymentMethod('Débito'); }
      if (e.key === '4') { e.preventDefault(); setPaymentMethod('Crédito'); }
    }

    // Esc: Close modal or clear search
    if (e.key === 'Escape') {
      if (selectedProductForAdd) {
        setSelectedProductForAdd(null);
        setSearch('');
        setTimeout(() => document.getElementById('pos-search-input')?.focus(), 100);
      } else if (search) {
        setSearch('');
        document.getElementById('pos-search-input')?.focus();
      }
    }

    // F4: Focar valor recebido
    if (e.key === 'F4') {
      e.preventDefault();
      const el = document.getElementById('pos-amount-received') as HTMLInputElement | null;
      el?.focus();
      el?.select();
    }

    // Ctrl+D: Focar campo de desconto
    if (e.ctrlKey && (e.key === 'd' || e.key === 'D')) {
      e.preventDefault();
      setIsCheckoutOpen(true);
      setIsDescontoSectionOpen(true);
      setTimeout(() => document.getElementById('pos-discount-input')?.focus(), 120);
    }

    // Ctrl+Enter: Confirmar modal de produto
    if (e.ctrlKey && e.key === 'Enter') {
      e.preventDefault();
      if (selectedProductForAdd) confirmAddToCart();
    }

    // + / =: Incrementa último item do carrinho
    if ((e.key === '+' || e.key === '=') && !selectedProductForAdd && document.activeElement?.tagName !== 'INPUT' && document.activeElement?.tagName !== 'TEXTAREA') {
      e.preventDefault();
      if (cart.length > 0) { const last = cart[cart.length - 1]; updateQuantity(last, 1); }
    }

    // -: Decrementa último item do carrinho
    if (e.key === '-' && !selectedProductForAdd && document.activeElement?.tagName !== 'INPUT' && document.activeElement?.tagName !== 'TEXTAREA') {
      e.preventDefault();
      if (cart.length > 0) { const last = cart[cart.length - 1]; updateQuantity(last, -1); }
    }
  };

  useEffect(() => {
    const handler = (e: KeyboardEvent) => keyboardHandlerRef.current(e);
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  // Auto-print receipt when sale is completed ou pré-finalizada (só se habilitado nas configurações)
  useEffect(() => {
    if (!isCompleted && !isPreFinalized) return;
    if (!companySettings?.autoPrint) return;
    const timer = setTimeout(() => {
      if (companySettings.printMode === 'bluetooth') {
        void handleBluetoothPrint();
      } else {
        printReceipt('printable-receipt');
        resetPOS();
      }
    }, 600);
    return () => clearTimeout(timer);
  }, [isCompleted, isPreFinalized, companySettings?.autoPrint, companySettings?.printMode]);

  const filteredCustomers = useMemo(() => {
    if (selectedCustomer) return [];
    const raw = customerName.trim();
    if (!raw) return customers.slice(0, 10);
    // Telefone comparado só pelos dígitos: o cadastro salva com máscara
    // "(85) 98109-0421", então digitar "8598109" não achava ninguém.
    const digits = raw.replace(/\D/g, '');
    return customers.filter(c =>
      matchesSearch(c.name, raw) ||
      (digits.length >= 3 && (c.phone || '').replace(/\D/g, '').includes(digits))
    ).slice(0, 10);
  }, [customers, customerName, selectedCustomer]);

  // Cliente com acordo de atacado: novos itens já entram na camada Atacado
  // (ver src/lib/pricing.ts `preferWholesale`), sem depender de qty mínima.
  const isWholesaleCustomer = useMemo(
    () => !!customers.find(c => c.id === selectedCustomer)?.isWholesale,
    [customers, selectedCustomer]
  );



  // Sprint 2 (UX/UI) — Fase 2: atalho de pagamento rápido. Reusa
  // fillPaymentMethod (mesmo cálculo de taxa/valor do modal completo) — só
  // adiciona uma confirmação leve (2º clique) antes de chamar
  // handleCheckout(), sem alterar nem recalcular nada por conta própria.
  // Dinheiro tem botão próprio que abre o modal já em Dinheiro (precisa do
  // valor recebido pro troco); split e fiado seguem pelo "Finalizar Venda". Chamada tanto pelo carrinho mobile quanto pelo
  // desktop — ver os dois pontos de uso mais abaixo.
  const QUICK_PAY_KEYS: PaymentKey[] = ['Pix', 'Débito', 'Crédito', 'Crédito Parcelado'];

  const renderQuickPayButtons = () => {
    if (tradeFromSaleId || cart.length === 0) return null;
    const disabled = isCheckoutProcessing || !currentRegister;

    const label = <SectionHeader label="Pagamento rápido" className="mb-1.5 pb-1 border-blue-800" />;

    if (pendingQuickPay) {
      const key = pendingQuickPay;
      return (
        <div className="px-4 pb-2">
          {label}
          <div className="flex gap-2">
            <button
              type="button"
              disabled={disabled}
              onClick={() => {
                if (!shouldConfirmQuickPay(pendingQuickPayAt, Date.now())) return;
                setPendingQuickPay(null);
                handleCheckout();
              }}
              className={`flex-1 h-11 rounded-lg text-sm font-bold text-white transition-colors ${disabled ? 'bg-blue-800 text-blue-400 cursor-not-allowed' : 'bg-emerald-600 hover:bg-emerald-700'}`}
            >
              Confirmar {key === 'Crédito Parcelado' ? 'Parcelado' : key} — {formatCurrency(totalToPay)}
            </button>
            <button
              type="button"
              onClick={() => setPendingQuickPay(null)}
              aria-label="Cancelar pagamento rápido"
              className="h-11 w-11 shrink-0 rounded-lg border border-blue-700 text-blue-300 hover:text-white hover:bg-blue-800 flex items-center justify-center"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      );
    }

    return (
      <div className="px-4 pb-2">
        {label}
        <div className="grid grid-cols-5 gap-1.5">
          {/* Dinheiro precisa do valor recebido (troco): abre a janela de
              pagamento já em Dinheiro, com o cursor no valor recebido */}
          <button
            type="button"
            disabled={disabled}
            onClick={() => {
              setIsFiado(false);
              setIsSplitPayment(false);
              setPaymentMethod('Dinheiro');
              setAmountReceived('');
              setPaymentEntries([{ method: 'Dinheiro', amount: '' }]);
              // Marca o Dinheiro ANTES de abrir: senão o foco cai primeiro no
              // Pix (posição anterior) e o onFocus dele troca a forma pra Pix
              setFocusedPaymentIndex(PAYMENT_MODAL_KEYS.indexOf('Dinheiro'));
              setIsPaymentModalOpen(true);
            }}
            className={`h-12 rounded-lg text-[10px] font-bold border transition-colors flex flex-col items-center justify-center gap-0.5 ${disabled
              ? 'bg-blue-900 border-blue-800 text-blue-500 cursor-not-allowed'
              : 'bg-blue-950 border-blue-700 text-blue-200 hover:border-amber-400 hover:text-amber-300'
              }`}
          >
            <Banknote className="w-3.5 h-3.5" />
            Dinheiro
          </button>
          {QUICK_PAY_KEYS.map(key => {
            const Icon = key === 'Pix' ? QrCode : key === 'Crédito Parcelado' ? Wallet : CreditCard;
            return (
              <button
                key={key}
                type="button"
                disabled={disabled}
                onClick={() => {
                  setIsFiado(false);
                  fillPaymentMethod(key);
                  setPendingQuickPay(key);
                  setPendingQuickPayAt(Date.now());
                }}
                className={`h-12 rounded-lg text-[10px] font-bold border transition-colors flex flex-col items-center justify-center gap-0.5 ${disabled
                  ? 'bg-blue-900 border-blue-800 text-blue-500 cursor-not-allowed'
                  : 'bg-blue-950 border-blue-700 text-blue-200 hover:border-amber-400 hover:text-amber-300'
                  }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {key === 'Crédito Parcelado' ? 'Parcelado' : key}
              </button>
            );
          })}
        </div>
      </div>
    );
  };

  // Crédito do cliente selecionado — antes só aparecia dentro do card
  // "Desconto" (fechado), e o operador não achava. Agora fica visível embaixo
  // do Cliente e na janela de pagamento.
  const selectedCustomerCredit = (() => {
    const c = customers.find(cu => cu.id === selectedCustomer);
    return c ? roundCurrency(c.credit || 0) : 0;
  })();

  const applyCustomerCredit = (on: boolean) => {
    setUsedCredit(on ? roundCurrency(Math.min(selectedCustomerCredit, baseTotal + cardFee)) : 0);
    // Valores já preenchidos foram calculados sobre o total antigo
    setAmountReceived('');
    setPaymentEntries(prev => [{ method: prev[0].method, amount: '' }]);
  };

  // Cascos + observação da venda (coluna da direita e carrinho mobile)
  const renderBottlesPanel = (variant: 'light' | 'dark') => (
    <BottlesPanel
      variant={variant}
      lines={bottleLines}
      brought={bottleBrought}
      onBroughtChange={(productId, qty) => setBottleBrought(prev => ({ ...prev, [productId]: qty }))}
      pendingCount={pendingBottleCount}
      depositPending={bottleDepositPending}
      chargeDeposit={chargeDeposit}
      onChargeDepositChange={setChargeBottleDeposit}
      depositBlocked={isFiado}
      bottleNotes={bottleNotes}
      onBottleNotesChange={setBottleNotes}
      saleNotes={saleNotes}
      onSaleNotesChange={setSaleNotes}
      customerId={selectedCustomer}
      customerName={customerName}
    />
  );

  const renderCustomerCredit = (variant: 'side' | 'modal') => {
    if (!selectedCustomer || selectedCustomerCredit <= 0 || tradeFromSaleId) return null;
    const wrap = variant === 'modal' ? 'mx-3.5 mb-2' : 'mt-2';
    if (usedCredit > 0) {
      return (
        <div className={`${wrap} flex items-center justify-between gap-2 rounded-xl border px-3 py-2`} style={{ background: '#f0fdf4', borderColor: '#86efac' }}>
          <div className="min-w-0">
            <p className="text-xs font-extrabold" style={{ color: '#166534' }}>Crédito aplicado: −{formatCurrency(usedCredit)}</p>
            <p className="text-[11px] font-semibold" style={{ color: '#3f6212' }}>
              Saldo depois da venda: {formatCurrency(Math.max(0, selectedCustomerCredit - usedCredit))}
            </p>
          </div>
          <button type="button" onClick={() => applyCustomerCredit(false)}
            className="shrink-0 rounded-lg border px-2.5 py-1 text-[11px] font-extrabold hover:opacity-80"
            style={{ background: '#ffffff', borderColor: '#86efac', color: '#166534' }}>
            Remover
          </button>
        </div>
      );
    }
    return (
      <div className={wrap}>
        <button type="button" onClick={() => applyCustomerCredit(true)}
          className="flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-left transition-opacity hover:opacity-90"
          style={{ background: '#fffbeb', borderColor: '#fcd34d' }}>
          <span className="min-w-0">
            <span className="block text-[11px] font-bold uppercase tracking-wide" style={{ color: '#92400e' }}>Cliente tem crédito</span>
            <span className="block text-sm font-extrabold" style={{ color: '#18181b' }}>{formatCurrency(selectedCustomerCredit)} disponível</span>
          </span>
          <span className="shrink-0 rounded-lg px-3 py-1.5 text-xs font-extrabold" style={{ background: '#f59e0b', color: '#18181b' }}>Usar crédito</span>
        </button>
      </div>
    );
  };

  const handleSelectRegisteredCustomer = (customer: Customer) => {
    setSelectedCustomer(customer.id);
    setCustomerName(customer.name);
    if (customer.address) setDeliveryAddress(customer.address);
    setAddChangeAsCredit(false);
    setUsedCredit(0);
    setShowCustomerDropdown(false);
  };

  // Removido o bloqueio total do PDV para permitir "Salvar Pedido" mesmo com caixa fechado

  // No PDV o rótulo vai curto ("Preço Unitário Varejo" → "Varejo"): cabe
  // nos botões de preço, na busca e nas etiquetas da lista
  const priceLabels = useMemo(() => {
    const short = (label: string) => label.replace(/^\s*pre[cç]o\s+(unit[aá]rio\s+)?/i, '').trim() || label;
    return {
      retail: short(companySettings?.retailPriceLabel || 'Varejo'),
      wholesale: short(companySettings?.wholesalePriceLabel || 'Atacado'),
      atacarejo: short(companySettings?.atacarejoPriceLabel || 'Preço Atacarejo'),
    };
  }, [companySettings]);

  function getItemLineTotal(item: SaleItem) {
    return roundCurrency(Number(item.price || 0) * Number(item.quantity || 0));
  }

  const getItemQuantityLabel = (item: SaleItem) => {
    if (item.isWeighted) {
      return formatWeightLabel(item.weightGrams, item.quantity);
    }
    return getDisplayQuantity(item.quantity, item.boxQuantity, item.isBox, undefined, item.unit);
  };

  const getItemUnitPriceLabel = (item: SaleItem) => {
    if (item.isWeighted) {
      return `${Number(item.price || 0).toFixed(2).replace('.', ',')}/kg`;
    }
    return getDisplayPrice(Number(item.price || 0), item.quantity, item.boxQuantity, item.isBox).toFixed(2).replace('.', ',');
  };

  const deferredSearch = useDeferredValue(search);

  // Quanto do estoque de cada produto o pedido aberto já reservou (kits
  // expandidos nos componentes, como o servidor faz). Esse estoque é DESTE
  // pedido: sem somá-lo de volta, o produto cuja última unidade estava no
  // próprio pedido aparecia "sem estoque" e não deixava aumentar a quantidade.
  const reservedByOpenOrder = useMemo(() => {
    const reserved = new Map<string, number>();
    if (!editingOrderId) return reserved;
    const add = (id: string, qty: number) => reserved.set(id, (reserved.get(id) || 0) + qty);
    for (const item of editingOrderItems) {
      const product = products.find(p => p.id === item.productId);
      if (product?.isKit && product.kitItems?.length) {
        product.kitItems.forEach(ki => add(ki.productId, ki.quantity * Number(item.quantity || 0)));
      } else {
        add(item.productId, Number(item.quantity || 0));
      }
    }
    return reserved;
  }, [editingOrderId, editingOrderItems, products]);

  const getEffectiveStock = (product: Product): number => {
    const available = (id: string, stock: number) => Number(stock || 0) + (reservedByOpenOrder.get(id) || 0);
    if (!product.isKit || !product.kitItems?.length) return available(product.id, product.stock);
    const quantities = product.kitItems.map(ki => {
      const comp = products.find(p => p.id === ki.productId);
      return comp ? Math.floor(available(comp.id, comp.stock) / ki.quantity) : 0;
    });
    if (quantities.length === 0) return 0;
    return Math.floor(Math.min(...quantities));
  };

  const isOfflineNow = () => isDesktopOffline() && !isOnline();
  const showAlert = (msg: string, ms = 4000) => {
    setAlertMessage(msg);
    setTimeout(() => setAlertMessage(''), ms);
  };

  // "Salvar Pedido" abre por vários caminhos (F7, botões): sem internet, fecha
  // na hora e avisa — pedido precisa do servidor, só venda no balcão funciona.
  useEffect(() => {
    if (isSaveOrderPayOpen && isOfflineNow()) {
      setIsSaveOrderPayOpen(false);
      showAlert('Sem internet. Salvar pedido precisa de internet — finalize como venda no balcão.', 6000);
      return;
    }
    // Abriu sem nome de cliente: o cursor já vai para o campo (obrigatório)
    if (isSaveOrderPayOpen && !customerName.trim()) {
      setTimeout(() => saveOrderNameRef.current?.focus(), 60);
    }
    if (!isSaveOrderPayOpen) setSaveOrderNameError(false);
  }, [isSaveOrderPayOpen]);

  // Resultados da busca — usados só pelo dropdown embaixo da busca e pela
  // navegação por teclado (Enter/setas). A grade de produtos, abaixo, não
  // depende disso — ela sempre mostra o catálogo inteiro, sem categorias.
  const filteredProducts = useMemo(() => {
    const raw = deferredSearch.trim();
    if (!raw && posBeerFilter === 'all') return [];
    let list = products;
    if (posBeerFilter !== 'all') {
      list = list.filter(p => detectBeerType(p) === posBeerFilter);
    }
    if (raw) {
      list = list.filter(p =>
        matchesSearch([p.name, p.category], raw) ||
        p.barcode?.includes(raw) ||
        p.code?.toString() === raw
      );
    }
    // Ordem: código/código de barras digitado exato primeiro; depois o que dá
    // para vender (com estoque), depois sem estoque e por último desativados.
    const exact = (p: Product) => !!raw && (p.code?.toString() === raw || p.barcode === raw);
    const availability = (p: Product) => p.isActive === false ? 2 : getEffectiveStock(p) <= 0 ? 1 : 0;
    return [...list]
      .sort((a, b) => {
        const ea = exact(a) ? 0 : 1, eb = exact(b) ? 0 : 1;
        if (ea !== eb) return ea - eb;
        const aa = availability(a), ab = availability(b);
        if (aa !== ab) return aa - ab;
        if (a.code !== b.code) return (a.code || 0) - (b.code || 0);
        return a.name.localeCompare(b.name);
      })
      .slice(0, 80);
  }, [deferredSearch, products, posBeerFilter]);

  const browseProducts = useMemo(() => {
    let list = products;
    if (posBeerFilter !== 'all') {
      list = list.filter(p => detectBeerType(p) === posBeerFilter);
    }
    return [...list].sort((a, b) => {
      if (a.code !== b.code) return (a.code || 0) - (b.code || 0);
      return a.name.localeCompare(b.name);
    });
  }, [products, posBeerFilter]);

  const productCategories = useMemo(() => {
    const cats = new Set<string>();
    products.forEach(p => {
      if (p.category && p.category.trim()) cats.add(p.category.trim());
    });
    return Array.from(cats).sort();
  }, [products]);

  const mobileDisplayProducts = useMemo(() => {
    let list = browseProducts;
    if (mobileCategory !== 'all') {
      list = list.filter(p => p.category === mobileCategory);
    }
    if (deferredSearch.trim()) {
      const raw = deferredSearch.trim();
      list = list.filter(p =>
        matchesSearch([p.name, p.category], raw) ||
        p.barcode?.includes(raw) ||
        p.code?.toString() === raw
      );
    }
    return list;
  }, [browseProducts, mobileCategory, deferredSearch]);

  const handleSelectProduct = (product: Product) => {
    if (getEffectiveStock(product) <= 0) return;
    // A grade nunca mais é escondida (não existe mais painel grande
    // ocupando o lugar dela) — clicar num produto complexo só ativa a
    // área compacta de quantidade/preço perto da busca. Mantém o nome
    // visível na busca, igual ao fluxo de seleção via dropdown.
    setSearch(product.name);
    setSelectedProductForAdd(product);
    setAddQuantity('');
    setAddWeightGrams('');
    setAddPackageCount('');
    setPriceModeLocked(false);

    if (product.isWeighted) {
      setAddPrice(Number(getDefaultPrice(product)).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
      setPriceMode('weight');
      setWeightInputMode('grams');
    } else if (isWholesaleCustomer && product.wholesalePrice && product.wholesalePrice > 0) {
      // Cliente com acordo de atacado — já entra em Atacado, sem depender de qty mínima
      setAddPrice(Number(product.wholesalePrice).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
      setPriceMode('wholesale');
    } else {
      // Default to promo price if active
      if (product.promoActive && product.promoPrice && product.promoPrice > 0) {
        setAddPrice(Number(product.promoPrice).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
        setPriceMode('promo');
      } else {
        setAddPrice(Number(product.sellPrice || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
        setPriceMode('unit');
      }
    }
  };

  useEffect(() => {
    if (!selectedProductForAdd) return;

    const targetId = selectedProductForAdd.isWeighted
      ? (weightInputMode === 'grams' ? 'add-weight-grams-input' : 'add-package-count-input')
      : 'add-quantity-input';

    const timer = window.setTimeout(() => {
      const input = document.getElementById(targetId) as HTMLInputElement | null;
      input?.focus();
      input?.select?.();
    }, 80);

    return () => window.clearTimeout(timer);
  }, [selectedProductForAdd, weightInputMode]);


  // Sprint 1 da auditoria do PDV — Correção 3: executa a adição ao carrinho
  // de fato. Recebe `overrideAuthToken` só quando confirmAddToCart detectou
  // que o preço digitado destoa do preço oficial da camada e o operador já
  // passou pela autorização de gerente — nesse caso a linha carrega
  // `priceOverride`/`overrideAuthToken`, que o servidor exige e consome no
  // checkout (ver server/services/priceAuth.js). Preço dentro do esperado
  // não carrega marcação nenhuma.
  // Sprint 2 (UX/UI) — Fase 1: `directAdd` é o único jeito do clique direto
  // (produto simples, ver isSimpleProduct em utils.ts) chegar aqui — reusa
  // literalmente a mesma função, o mesmo cálculo de preço (via
  // getDefaultPrice, chamado por quem invoca performAddToCart), a mesma
  // checagem de estoque e a mesma regra de merge do modal. Nenhuma lógica
  // nova de carrinho é criada; só os campos que hoje vêm do estado do modal
  // (addQuantity/addPrice/priceMode) passam a ter uma origem alternativa
  // explícita, nunca lida do state (evitaria pegar priceMode "sujo" de uma
  // interação anterior com outro produto).
  const performAddToCart = (
    overrideAuthToken?: string,
    directAdd?: { product: Product; price: number },
  ) => {
    const product = directAdd?.product ?? selectedProductForAdd;
    if (!product) return;
    const overrideFields = overrideAuthToken
      ? { priceOverride: { mode: priceMode }, overrideAuthToken }
      : {};

    if (!directAdd && product.isWeighted) {
      try {
        const weightSale = resolveWeightedSale({
          mode: weightInputMode,
          gramsInput: addWeightGrams,
          packageCountInput: addPackageCount,
          packageWeightGrams: product.packageWeightGrams,
          pricePerKg: parseCurrency(addPrice) || getDefaultPrice(product),
          availableStockKg: Number(product.stock || 0),
        });

        const weightedItem: SaleItem = {
          id: generateId(),
          productId: product.id,
          code: product.code,
          name: product.name,
          price: weightSale.unitPricePerKg,
          quantity: weightSale.quantityKg,
          isWeighted: true,
          weightGrams: weightSale.weightGrams,
          weightIncrementGrams: weightSale.incrementGrams,
          packageCount: weightSale.packageCount,
          packageWeightGrams: weightSale.packageWeightGrams,
          imageUrl: product.imageUrl,
          unit: product.unit || 'KG',
          ...overrideFields,
        };

        setCart(prev => [...prev, weightedItem]);
        setSelectedProductForAdd(null);
        setSearch('');
        setTimeout(() => {
          document.getElementById('pos-search-input')?.focus();
        }, 100);
        return;
      } catch (error: any) {
        showAlert(error?.message || 'Nao foi possivel calcular o produto por peso.');
        return;
      }
    }

    let qty = directAdd ? 1 : (parseFloat(addQuantity) || 1);
    let price = directAdd ? directAdd.price : (parseCurrency(addPrice) || product.sellPrice);

    // If in bundle mode, multiply quantity by bundle quantity and adjust unit price
    // (produto simples nunca tem boxPrice com boxQuantity > 1 — ver critério
    // em isSimpleProduct — então este bloco nunca roda para directAdd).
    if (!directAdd && (priceMode === 'box' || priceMode === 'wholesaleBox') && product.boxQuantity) {
      const boxQty = product.boxQuantity;
      const totalUnits = qty * boxQty;
      price = price / boxQty;
      qty = totalUnits;
    }

    if (qty <= 0) {
      showAlert('Quantidade inválida.');
      return;
    }

    // Stock check — cannot sell more than available (including what's already in cart)
    const alreadyInCart = cart
      .filter(item => item.productId === product.id)
      .reduce((sum, item) => sum + Number(item.quantity), 0);
    const availableStock = getEffectiveStock(product);
    const remaining = availableStock - alreadyInCart;
    if (qty > remaining) {
      if (remaining <= 0) {
        showAlert(`Estoque esgotado. Não há mais unidades disponíveis de ${product.name}.`);
      } else {
        const boxQty = product.boxQuantity || 1;
        const isBox = !directAdd && (priceMode === 'box' || priceMode === 'wholesaleBox');
        const remainingBoxes = isBox && boxQty > 1 ? Math.floor(remaining / boxQty) : null;
        showAlert(
          `Estoque insuficiente.\nDisponível: ${remaining} UN${remainingBoxes !== null ? ` (${remainingBoxes} ${product.boxType || 'caixa'}s)` : ''}.`
        );
      }
      return;
    }

    const tierFlags = directAdd
      ? { isWholesale: false, isAtacarejo: false, isBox: false }
      : {
        isWholesale: priceMode === 'wholesale' || priceMode === 'kit' || priceMode === 'wholesaleBox',
        isAtacarejo: priceMode === 'atacarejo',
        isBox: priceMode === 'box' || priceMode === 'wholesaleBox',
      };

    const existing = !overrideAuthToken && cart.find(item => item.productId === product.id && item.price === price);
    let nextCart: SaleItem[];
    if (existing) {
      nextCart = cart.map(item =>
        item.productId === product.id && item.price === price
          ? { ...item, quantity: item.quantity + qty, ...tierFlags }
          : item
      );
    } else {
      nextCart = [...cart, {
        id: generateId(),
        productId: product.id,
        code: product.code,
        name: product.name,
        price: price,
        quantity: qty,
        imageUrl: product.imageUrl,
        unit: product.unit,
        boxQuantity: product.boxQuantity,
        ...tierFlags,
        isKit: !!product.isKit,
        ...overrideFields,
      }];
    }

    nextCart = applyUnitPriceRules(nextCart, product, isWholesaleCustomer);
    setCart(nextCart);
    toast.success(`+${qty} ${product.name} adicionado`);

    setSelectedProductForAdd(null);
    setSearch('');
    setTimeout(() => {
      document.getElementById('pos-search-input')?.focus();
    }, 100);
  };

  // Sprint 1 da auditoria do PDV — Correção 3: antes de adicionar ao
  // carrinho, compara o preço que será usado com o preço oficial da camada
  // selecionada. Se destoar (pra mais ou pra menos, fora de uma diferença
  // de arredondamento), abre o modal de autorização de gerente em vez de
  // adicionar direto — só chama performAddToCart depois de aprovado, com o
  // token retornado pelo servidor.
  const confirmAddToCart = () => {
    if (!selectedProductForAdd) return;

    let enteredPrice: number;
    let modeForCheck = priceMode;
    if (selectedProductForAdd.isWeighted) {
      enteredPrice = parseCurrency(addPrice) || getDefaultPrice(selectedProductForAdd);
      modeForCheck = 'weight';
    } else {
      enteredPrice = parseCurrency(addPrice) || selectedProductForAdd.sellPrice;
      if ((priceMode === 'box' || priceMode === 'wholesaleBox') && selectedProductForAdd.boxQuantity) {
        enteredPrice = enteredPrice / selectedProductForAdd.boxQuantity;
      }
    }

    const official = officialPriceForMode(selectedProductForAdd, modeForCheck);
    if (priceDeviatesFromOfficial(enteredPrice, official)) {
      setPendingOverrideAuth({
        type: 'manualPrice',
        details: `Produto: ${selectedProductForAdd.name}. Preço informado: ${formatCurrency(enteredPrice)} — preço oficial: ${formatCurrency(official || 0)}.`,
        onApproved: (token) => performAddToCart(token),
      });
      return;
    }

    performAddToCart();
  };

  // Clique manual numa camada de preço (Promo/Varejo/Repreço/Atacado/
  // Atacarejo/Caixa/Fardo/Kit) — trava priceModeLocked pra mudança de
  // quantidade depois não sobrescrever essa escolha sozinha.
  const selectPriceMode = (mode: typeof priceMode, price: number) => {
    setAddPrice(Number(price || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
    setPriceMode(mode);
    setPriceModeLocked(true);
    document.getElementById('add-price-input')?.focus();
  };

  // Redesign visual — Produto Ativo: botões +/- grandes ao lado da
  // quantidade. Mesma lógica de recálculo de camada que já existe no
  // onChange do input de quantidade (calculatePrice) — só um jeito
  // alternativo de disparar a mesma mudança de estado, não é lógica nova.
  const adjustAddQuantity = (delta: number) => {
    if (!selectedProductForAdd) return;
    const step = (priceMode === 'box' || priceMode === 'wholesaleBox') ? 0.5 : 1;
    const current = parseFloat(addQuantity) || 0;
    const next = Math.max(0, roundCurrency(current + delta * step));
    setAddQuantity(String(next));
    if (!priceModeLocked && priceMode !== 'box' && priceMode !== 'wholesaleBox' && priceMode !== 'kit') {
      const nextTier = calculatePrice({ product: selectedProductForAdd, quantity: next, preferWholesale: isWholesaleCustomer });
      setAddPrice(Number(nextTier.price || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
      setPriceMode(nextTier.mode);
    }
  };

  // Redesign visual — Produto Ativo: preço unitário/subtotal do item
  // exibidos ao vivo no painel (só leitura — nunca usados no cálculo do
  // carrinho real, que continua sendo feito por performAddToCart).
  const activeItemUnitPrice = selectedProductForAdd ? parseCurrency(addPrice) : 0;
  const activeItemSubtotal = (() => {
    if (!selectedProductForAdd) return 0;
    if (!selectedProductForAdd.isWeighted) return activeItemUnitPrice * (parseFloat(addQuantity) || 1);
    try {
      return resolveWeightedSale({
        mode: weightInputMode,
        gramsInput: addWeightGrams,
        packageCountInput: addPackageCount,
        packageWeightGrams: selectedProductForAdd.packageWeightGrams,
        pricePerKg: activeItemUnitPrice,
        availableStockKg: Number(selectedProductForAdd.stock || 0),
      }).totalPrice;
    } catch {
      return 0;
    }
  })();

  // Feedback visual de lucro e margem ao vivo conforme o operador digita o preço
  const renderProfitFeedback = () => {
    if (!selectedProductForAdd) return null;

    const product = selectedProductForAdd;
    const isKit = !!product.isKit;
    const isWeighted = !!product.isWeighted;
    const boxQty = Number(product.boxQuantity) || 1;
    const hasBox = boxQty > 1;
    const boxLabel = product.boxType === 'caixa' ? 'Caixa' : product.boxType === 'maço' ? 'Maço' : 'Fardo';
    const isBoxMode = priceMode === 'box' || priceMode === 'wholesaleBox';

    // Custo unitário ou do kit
    let unitCost = Number(product.buyPrice) || 0;
    if (isKit && product.kitItems && product.kitItems.length > 0) {
      unitCost = product.kitItems.reduce((acc, item) => {
        const p = products.find(prod => prod.id === item.productId);
        return acc + (Number(p?.buyPrice) || 0) * item.quantity;
      }, 0);
    }

    const currentPrice = parseCurrency(addPrice);

    if (!unitCost || unitCost <= 0) {
      return (
        <div className="pos-add-field">
          <span className="pos-add-label">Lucro / Margem</span>
          <div className="pos-profit-card neutral" title="Preço de custo não cadastrado para este produto">
            <span className="text-[11px] font-semibold text-stone-500">Custo não cadastrado</span>
          </div>
        </div>
      );
    }

    if (!currentPrice || currentPrice <= 0) return null;

    if (isKit) {
      const profit = Math.round((currentPrice - unitCost) * 100) / 100;
      const margin = (profit / currentPrice) * 100;
      const isPositive = profit >= 0;

      return (
        <div className="pos-add-field">
          <span className="pos-add-label">Lucro / Margem</span>
          <div className={`pos-profit-card ${isPositive ? 'positive' : 'negative'}`}>
            <div className="pos-profit-row">
              <span className="pos-profit-title">Ganho no Kit:</span>
              <span className="pos-profit-val">{formatCurrency(profit)}</span>
              {isPositive && <span className="pos-profit-margin">~{margin.toFixed(0)}% margem</span>}
            </div>
            <div className="pos-profit-row secondary">
              <span className="pos-profit-cost-info">Custo total do kit: {formatCurrency(unitCost)}</span>
            </div>
          </div>
        </div>
      );
    }

    if (isWeighted) {
      const profitKg = Math.round((currentPrice - unitCost) * 100) / 100;
      const marginKg = (profitKg / currentPrice) * 100;
      const isPositive = profitKg >= 0;

      return (
        <div className="pos-add-field">
          <span className="pos-add-label">Lucro / Margem</span>
          <div className={`pos-profit-card ${isPositive ? 'positive' : 'negative'}`}>
            <div className="pos-profit-row">
              <span className="pos-profit-title">Ganho por Kg:</span>
              <span className="pos-profit-val">{formatCurrency(profitKg)}</span>
              {isPositive && <span className="pos-profit-margin">~{marginKg.toFixed(0)}% margem</span>}
            </div>
            <div className="pos-profit-row secondary">
              <span className="pos-profit-cost-info">Custo/Kg: {formatCurrency(unitCost)}</span>
            </div>
          </div>
        </div>
      );
    }

    if (hasBox) {
      const boxCost = unitCost * boxQty;

      if (isBoxMode) {
        // Preço informado é do fardo/caixa inteiro
        const profitBox = Math.round((currentPrice - boxCost) * 100) / 100;
        const marginBox = (profitBox / currentPrice) * 100;
        const profitUnit = Math.round((profitBox / boxQty) * 100) / 100;
        const isPositive = profitBox >= 0;

        return (
          <div className="pos-add-field">
            <span className="pos-add-label">Lucro / Margem</span>
            <div className={`pos-profit-card ${isPositive ? 'positive' : 'negative'}`}>
              <div className="pos-profit-row">
                <span className="pos-profit-title">No {boxLabel}:</span>
                <span className="pos-profit-val">{formatCurrency(profitBox)}</span>
                {isPositive && <span className="pos-profit-margin">~{marginBox.toFixed(0)}% margem</span>}
              </div>
              <div className="pos-profit-row secondary">
                <span>Na unidade:</span>
                <strong className={profitUnit >= 0 ? 'text-emerald-700' : 'text-rose-600'}>
                  {formatCurrency(profitUnit)}
                </strong>
                <span className="pos-profit-cost-info">
                  (Custo {boxLabel.toLowerCase()}: {formatCurrency(boxCost)})
                </span>
              </div>
            </div>
          </div>
        );
      } else {
        // Preço informado é da unidade
        const profitUnit = Math.round((currentPrice - unitCost) * 100) / 100;
        const marginUnit = (profitUnit / currentPrice) * 100;
        const profitBox = Math.round((profitUnit * boxQty) * 100) / 100;
        const isPositive = profitUnit >= 0;

        return (
          <div className="pos-add-field">
            <span className="pos-add-label">Lucro / Margem</span>
            <div className={`pos-profit-card ${isPositive ? 'positive' : 'negative'}`}>
              <div className="pos-profit-row">
                <span className="pos-profit-title">Na unidade:</span>
                <span className="pos-profit-val">{formatCurrency(profitUnit)}</span>
                {isPositive && <span className="pos-profit-margin">~{marginUnit.toFixed(0)}% margem</span>}
              </div>
              <div className="pos-profit-row secondary">
                <span>No {boxLabel} ({boxQty} un):</span>
                <strong className={profitBox >= 0 ? 'text-emerald-700' : 'text-rose-600'}>
                  {formatCurrency(profitBox)}
                </strong>
                <span className="pos-profit-cost-info">
                  (Custo un: {formatCurrency(unitCost)})
                </span>
              </div>
            </div>
          </div>
        );
      }
    }

    // Unidade simples
    const profitUnit = Math.round((currentPrice - unitCost) * 100) / 100;
    const marginUnit = (profitUnit / currentPrice) * 100;
    const isPositive = profitUnit >= 0;

    return (
      <div className="pos-add-field">
        <span className="pos-add-label">Lucro / Margem</span>
        <div className={`pos-profit-card ${isPositive ? 'positive' : 'negative'}`}>
          <div className="pos-profit-row">
            <span className="pos-profit-title">Na unidade:</span>
            <span className="pos-profit-val">{formatCurrency(profitUnit)}</span>
            {isPositive && <span className="pos-profit-margin">~{marginUnit.toFixed(0)}% margem</span>}
          </div>
          <div className="pos-profit-row secondary">
            <span className="pos-profit-cost-info">Custo unitário: {formatCurrency(unitCost)}</span>
          </div>
        </div>
      </div>
    );
  };

  // Dropdown de busca — todo produto abre a faixa de quantidade/preço
  // (Confirmar) e mantém o nome na busca.
  const handleSearchResultClick = (product: Product) => {
    handleSelectProduct(product);
    setSearch(product.name);
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex(prev => {
        const next = Math.min(prev + 1, filteredProducts.length - 1);
        document.getElementById(`search-item-${next}`)?.scrollIntoView({ block: 'nearest' });
        return next;
      });
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex(prev => {
        const next = Math.max(prev - 1, 0);
        document.getElementById(`search-item-${next}`)?.scrollIntoView({ block: 'nearest' });
        return next;
      });
    } else if (e.key === 'Enter' && search.trim().length > 0 && filteredProducts.length > 0) {
      e.preventDefault();
      const selectedProduct = filteredProducts[selectedIndex];
      if (selectedProduct && getEffectiveStock(selectedProduct) > 0) {
        handleSearchResultClick(selectedProduct);
      }
    } else if (e.key === 'Escape') {
      setSearch('');
    }
  };

  // Linha do carrinho identificada pelo id próprio. Antes era produto+preço:
  // duas linhas iguais (ex.: dois pesáveis do mesmo produto, ou unidade e
  // fardo com o mesmo preço unitário) eram removidas/alteradas juntas.
  const isSameLine = (a: SaleItem, b: SaleItem) =>
    a.id && b.id ? a.id === b.id : a.productId === b.productId && a.price === b.price;

  const updateQuantity = (line: SaleItem, delta: number) => {
    const productId = line.productId;
    const product = products.find(p => p.id === productId);
    const cartItem = cart.find(item => isSameLine(item, line));
    if (!cartItem) return;

    let actualDelta = delta;
    if (cartItem.isWeighted && cartItem.weightIncrementGrams && cartItem.weightIncrementGrams > 0) {
      actualDelta = (delta > 0 ? 1 : -1) * (Number(cartItem.weightIncrementGrams) / 1000);
    } else if (cartItem.isBox && cartItem.boxQuantity && cartItem.boxQuantity > 1) {
      actualDelta = (delta > 0 ? 1 : -1) * cartItem.boxQuantity;
    }

    const newQuantity = cartItem.quantity + actualDelta;

    if (newQuantity <= 0) {
      removeFromCart(cartItem);
      return;
    }
    // Produto que sumiu da lista (excluído/inativado) ainda pode ser
    // diminuído ou removido — só não dá pra aumentar
    if (!product && delta > 0) return;

    // Estoque vale pro produto inteiro: soma as outras linhas dele no carrinho
    const otherLinesQty = cart
      .filter(item => item.productId === productId && !isSameLine(item, cartItem))
      .reduce((sum, item) => sum + Number(item.quantity || 0), 0);

    let nextCart = cart.map(item => {
      if (isSameLine(item, cartItem)) {
        if (delta > 0 && product && newQuantity + otherLinesQty > getEffectiveStock(product)) {
          showAlert('Quantidade máxima em estoque atingida!');
          return item;
        }
        if (item.isWeighted) {
          const nextWeightGrams = Math.max(0, roundCurrency(newQuantity * 1000));
          return { ...item, quantity: roundCurrency(newQuantity), weightGrams: nextWeightGrams };
        }
        return { ...item, quantity: newQuantity };
      }
      return item;
    });

    if (product) {
      nextCart = applyUnitPriceRules(nextCart, product, isWholesaleCustomer);
    }
    setCart(nextCart);
  };

  const removeFromCart = (line: SaleItem) => {
    const product = products.find(p => p.id === line.productId);
    let nextCart = cart.filter(item => !isSameLine(item, line));
    if (product) {
      nextCart = applyUnitPriceRules(nextCart, product, isWholesaleCustomer);
    }
    setCart(nextCart);
  };

  // Validação dos valores informados no pagamento + método/troco efetivos.
  // Compartilhada entre `handleCheckout` (finaliza na hora) e `handlePreFinalize`
  // (pré-finaliza aguardando troco/maquininha) para nunca divergir a regra.
  const computePaymentBreakdown = (): {
    error: string | null;
    splitCashChange: number;
    activeEntries: { method: string; amount: string }[];
    effectivePaymentMethod: string;
  } => {
    const invalid = (error: string) => ({ error, splitCashChange: 0, activeEntries: [], effectivePaymentMethod: '' });

    // Comparações em centavos inteiros: em float, 76.00 - 75.99 dá 0.01000...5
    // e estourava a tolerância de 1 centavo.
    const toPayCents = Math.round(totalToPay * 100);

    if (paymentMethod === 'Dinheiro' && !isSplitPayment) {
      const received = parseCurrency(amountReceived) || parseCurrency(paymentEntries[0]?.amount);
      if (Math.round(received * 100) < toPayCents) {
        return invalid('Valor recebido é menor que o total da venda!');
      }
    }

    const enteredCents = Math.round(totalEntered * 100);
    const cashEntered = paymentEntries.reduce((s, e, i) => {
      let amt = e.method === 'Dinheiro' ? parseCurrency(e.amount) : 0;
      if (amt <= 0 && e.method === 'Dinheiro' && i === 0 && parseCurrency(amountReceived) > 0) {
        amt = parseCurrency(amountReceived);
      }
      return s + amt;
    }, 0);
    const cashEnteredCents = Math.round(cashEntered * 100);
    if (enteredCents > 0 && enteredCents < toPayCents) {
      return invalid(`Os valores informados (${formatCurrency(totalEntered)}) não somam o total da venda (${formatCurrency(totalToPay)}). Faltam ${formatCurrency((toPayCents - enteredCents) / 100)}.`);
    }
    // Excedente só é permitido se a parte em Dinheiro cobrir o troco
    // (PIX/cartão não devolvem troco) — OU se o excedente virar crédito do
    // cliente: aí nada sai da gaveta, o valor recebido fica no caixa e vira
    // saldo na conta dele. Um Pix de R$100 numa venda de R$58,33 com
    // "+troco como crédito" marcado é o caso real que isso libera.
    // Sem cliente selecionado não há onde creditar, então a regra do troco
    // em dinheiro continua valendo.
    if (enteredCents > toPayCents && !changeKeptAsCredit && enteredCents - toPayCents > cashEnteredCents) {
      return invalid(`Os valores informados (${formatCurrency(totalEntered)}) ultrapassam o total da venda (${formatCurrency(totalToPay)}) e o excedente não está coberto pela parte em Dinheiro para dar troco.`);
    }
    // Troco devolvido ao cliente sobre a parte paga em Dinheiro (pagamento dividido)
    const splitCashChange = enteredCents > toPayCents ? roundCurrency((enteredCents - toPayCents) / 100) : 0;
    if (isSplitPayment) {
      const amt1 = parseCurrency(splitAmount1);
      if (!amt1 || amt1 <= 0) {
        return invalid('Informe um valor válido para a primeira forma de pagamento.');
      }
    }

    const activeEntries = paymentEntries
      .map((e, i) => {
        if (e.method === 'Dinheiro' && i === 0 && parseCurrency(e.amount) <= 0 && parseCurrency(amountReceived) > 0) {
          return { ...e, amount: amountReceived };
        }
        return e;
      })
      .filter(e => parseCurrency(e.amount) > 0);
    // Método efetivo vem da(s) forma(s) que TÊM valor — não de uma forma
    // pré-selecionada vazia (senão uma venda no débito era gravada como "Pix").
    // Sem entradas com valor (dinheiro puro / fiado), usa o método primário.
    const effectivePaymentMethod = activeEntries.length >= 2
      ? activeEntries.map(e => e.method).join(' + ')
      : (activeEntries[0]?.method || paymentMethod);

    return { error: null, splitCashChange, activeEntries, effectivePaymentMethod };
  };

  const handleCheckout = async (discountOverrideToken?: string) => {
    if (cart.length === 0 || isCheckoutProcessing) return;

    // App desktop sem internet: só venda simples no balcão (vai pra fila e é
    // enviada quando a conexão voltar). O resto precisa do servidor.
    if (isOfflineNow()) {
      const blocked = tradeFromSaleId
        ? 'Troca precisa de internet.'
        : addChangeAsCredit
          ? 'Troco como crédito do cliente precisa de internet. Desmarque essa opção.'
          : getOfflineBlockReason({
              presaleId: editingOrderId || undefined,
              usedCredit,
              deliveryAddress: deliveryAddress.trim() || undefined,
              deliveryFee: parseCurrency(deliveryFee) || 0,
            });
      if (blocked) {
        showAlert(`Sem internet. ${blocked}`, 6000);
        return;
      }
      if (!discountOverrideToken) {
        const discountValue = parseCurrency(discount) || 0;
        const cartSubtotal = cart.reduce((sum, item) => sum + getItemLineTotal(item), 0);
        if (discountExceedsThreshold(discountValue, cartSubtotal, companySettings)) {
          showAlert('Sem internet. Desconto acima do limite precisa da senha do gerente, que precisa de internet.', 6000);
          return;
        }
      }
    }

    if (!currentRegister && paymentMethod !== 'Pagar Depois') {
      showAlert('O caixa está FECHADO! Para finalizar esta venda, você deve primeiro abrir o caixa na aba lateral.');
      return;
    }

    // Casco pendente fica no nome de alguém
    if (pendingBottleCount > 0 && !selectedCustomer && !customerName.trim()) {
      showAlert(`Ficaram ${pendingBottleCount} casco(s) pendente(s). Selecione ou digite o nome do cliente antes de finalizar.`, 6000);
      return;
    }

    const breakdown = computePaymentBreakdown();
    if (breakdown.error !== null) {
      showAlert(breakdown.error);
      return;
    }
    const { splitCashChange, effectivePaymentMethod: computedEffectiveMethod } = breakdown;

    // Sprint 1 da auditoria do PDV — Correção 3: desconto acima do limite
    // configurado exige autorização de gerente. Essa checagem aqui é só
    // UX (abre o modal antes de tentar); quem realmente barra é o servidor
    // (ver assertOverridesAuthorized em priceAuth.js), que nunca aceita a
    // palavra do cliente de que já foi autorizado.
    if (!discountOverrideToken) {
      const discountValue = parseCurrency(discount) || 0;
      const cartSubtotal = cart.reduce((sum, item) => sum + getItemLineTotal(item), 0);
      if (discountExceedsThreshold(discountValue, cartSubtotal, companySettings)) {
        setPendingOverrideAuth({
          type: 'discount',
          details: `Desconto de ${formatCurrency(discountValue)} em uma venda de ${formatCurrency(cartSubtotal)}.`,
          onApproved: (token) => handleCheckout(token),
        });
        return;
      }
    }

    // Update stock
    const currentProducts = getProducts();
    const allOrders = getOrders();
    const oldOrder = editingOrderId ? allOrders.find(o => o.id === editingOrderId) : null;

    // Helper to calculate stock changes
    const stockChanges: Record<string, number> = {};

    // Add changes from current cart
    cart.forEach(item => {
      const product = currentProducts.find(p => p.id === item.productId);
      if (product?.isKit && product.kitItems && product.kitItems.length > 0) {
        product.kitItems.forEach(kitItem => {
          stockChanges[kitItem.productId] = (stockChanges[kitItem.productId] || 0) + (kitItem.quantity * item.quantity);
        });
      } else {
        stockChanges[item.productId] = (stockChanges[item.productId] || 0) + item.quantity;
      }
    });

    // Subtract changes from old order (if editing)
    if (oldOrder && orderReservesStock(oldOrder)) {
      oldOrder.items.forEach(item => {
        const product = currentProducts.find(p => p.id === item.productId);
        if (product?.isKit && product.kitItems && product.kitItems.length > 0) {
          product.kitItems.forEach(kitItem => {
            stockChanges[kitItem.productId] = (stockChanges[kitItem.productId] || 0) - (kitItem.quantity * item.quantity);
          });
        } else {
          stockChanges[item.productId] = (stockChanges[item.productId] || 0) - item.quantity;
        }
      });
    }

    // Restore stock from original sale when in trade mode
    if (tradeFromSaleId) {
      const allSales = getSales();
      const originalSale = allSales.find(s => s.id === tradeFromSaleId);
      if (originalSale) {
        originalSale.items.forEach(item => {
          const product = currentProducts.find(p => p.id === item.productId);
          if (product?.isKit && product.kitItems && product.kitItems.length > 0) {
            product.kitItems.forEach(kitItem => {
              stockChanges[kitItem.productId] = (stockChanges[kitItem.productId] || 0) - (kitItem.quantity * item.quantity);
            });
          } else {
            stockChanges[item.productId] = (stockChanges[item.productId] || 0) - item.quantity;
          }
        });
      }
    }

    const sales = getSales();
    const activeEntries = breakdown.activeEntries;
    const effectivePaymentMethod = computedEffectiveMethod as any;

    // Converte Record<productId, delta> → array para o endpoint atômico
    const stockChangesArray: CheckoutStockChange[] = Object.entries(stockChanges)
      .filter(([, delta]) => delta > 0)
      .map(([productId, delta]) => ({ productId, delta }));

    // === MODO TROCA: atualiza a venda original no lugar (atômico) ===
    if (tradeFromSaleId) {
      // `stockChanges` aqui usa a convenção "positivo = decrementar" (mesma
      // do checkout normal); o endpoint de troca usa "positivo = somar ao
      // estoque" (mesma convenção de stock-adjust), daí o sinal invertido.
      const tradeStockChanges: TradeStockChange[] = Object.entries(stockChanges)
        .filter(([, delta]) => delta !== 0)
        .map(([productId, delta]) => ({ productId, delta: -delta }));

      const originalSale = sales.find(s => s.id === tradeFromSaleId);
      const originalTotal = tradeOriginalTotal;
      const updatedSale = {
        ...(originalSale || {}),
        items: cart, total,
        paymentMethod: effectivePaymentMethod,
        deliveryFee: parseCurrency(deliveryFee) || 0,
        discount: parseCurrency(discount) || 0,
        discountOverrideToken,
        cardFee: cardFee > 0 ? cardFee : undefined,
        cardMachineFee: cardMachineFee > 0 ? cardMachineFee : undefined,
        cardBrand: cardMachineFee > 0 ? cardBrand : undefined,
        cardInstallments: cardMachineFee > 0 ? (effectivePaymentMethod.includes('Crédito Parcelado') ? cardInstallments : 1) : undefined,
        usedCredit: usedCredit > 0 ? usedCredit : undefined,
        status: 'completed', source: 'trade',
        customerId: selectedCustomer || (originalSale as any)?.customerId,
        customerName: customerName.trim() || (originalSale as any)?.customerName,
      };

      const activeRegisterTrade = getCurrentRegister();
      const diff = roundCurrency(total - originalTotal);
      const tradeCashFlowEntries: CashFlow[] = [];
      if (activeRegisterTrade) {
        if (diff > 0.01) {
          tradeCashFlowEntries.push({ id: generateId(), type: 'in', amount: diff, description: `Troca - ${effectivePaymentMethod} (complemento)`, date: new Date().toISOString(), registerId: activeRegisterTrade.id });
        } else if (diff < -0.01) {
          tradeCashFlowEntries.push({ id: generateId(), type: 'out', amount: Math.abs(diff), description: `Troca - devolução ao cliente`, date: new Date().toISOString(), registerId: activeRegisterTrade.id });
        }
      }

      // Estoque + venda + lançamento de caixa numa transação só — se qualquer
      // parte falhar no servidor, nada é persistido (ver /api/checkout/trade).
      setIsCheckoutProcessing(true);
      let tradeResult: Awaited<ReturnType<typeof submitTradeCheckout>>;
      try {
        tradeResult = await submitTradeCheckout(updatedSale as Sale, tradeStockChanges, tradeCashFlowEntries, tradeApprovalToken);
      } finally {
        setIsCheckoutProcessing(false);
      }
      if (!tradeResult.ok) {
        showAlert(tradeResult.error || 'Erro ao concluir a troca.');
        return;
      }
      setProducts(getProducts());

      if (selectedCustomer) {
        // Mesmo excedente único da venda normal — ver comentário lá.
        const creditToAdd = changeKeptAsCredit ? splitCashChange : 0;
        const previousUsedCredit = (originalSale as any)?.usedCredit || 0;
        // Ajuste atômico por delta — restaura o crédito usado na venda
        // original, consome o novo usedCredit e soma o troco convertido em
        // crédito. Continua como chamada separada (mesmo padrão já aceito
        // pela venda normal — troco-em-crédito nunca fez parte da transação
        // principal ali também), já que uma falha aqui não deixa estoque e
        // venda inconsistentes entre si, só o troco não vira crédito.
        const creditDelta = roundCurrency(previousUsedCredit - usedCredit + creditToAdd);
        if (creditDelta !== 0) {
          const creditResult = await adjustCustomerCredit(selectedCustomer, creditDelta, tradeFromSaleId ?? undefined);
          if (!creditResult.ok) {
            showAlert(creditResult.error || 'Erro ao ajustar crédito do cliente.');
          }
        }
        setCustomers(getCustomers());
      }

      setIsCompleted(true);
      return;
    }

    // === VENDA NORMAL — checkout atômico (estoque + venda + cashflow em 1 transação) ===
    const activeRegister = getCurrentRegister();

    // Caução dos cascos: paga na 1ª forma (ou na 2ª, se a 1ª não cobre o
    // valor). O servidor grava como "Caução de cascos" nessa forma; a venda
    // e os lançamentos dela ficam só com o valor da venda.
    const depositLeg = (() => {
      if (bottleDepositDue <= 0 || !isSplitPayment) return 0;
      const amt1 = parseCurrency(splitAmount1);
      const change1 = paymentEntries[0]?.method === 'Dinheiro' ? Math.min(splitCashChange, amt1) : 0;
      return roundCurrency(amt1 - change1) >= bottleDepositDue ? 0 : 1;
    })();
    const depositMethod = isSplitPayment
      ? (paymentEntries[depositLeg]?.method || paymentMethod)
      : (effectivePaymentMethod as string);

    const newSale: Sale = {
      id: generateId(),
      date: new Date().toISOString(),
      items: cart,
      // Valor CHEIO (bate com os itens). Sinal já recebido do pedido o
      // servidor lê do banco e grava em prepaidAmount — o caixa conta só o
      // restante, que é o que os lançamentos abaixo registram.
      total,
      paymentMethod: effectivePaymentMethod,
      deliveryFee: parseCurrency(deliveryFee) || 0,
      discount: parseCurrency(discount) || 0,
      discountOverrideToken,
      cardFee: cardFee > 0 ? cardFee : undefined,
      cardMachineFee: cardMachineFee > 0 ? cardMachineFee : undefined,
      cardBrand: cardMachineFee > 0 ? cardBrand : undefined,
      cardInstallments: cardMachineFee > 0 ? (effectivePaymentMethod.includes('Crédito Parcelado') ? cardInstallments : 1) : undefined,
      usedCredit: usedCredit > 0 ? usedCredit : undefined,
      registerId: activeRegister?.id,
      ...(selectedCustomer ? { customerId: selectedCustomer } : {}),
      ...(customerName.trim() ? { customerName: customerName.trim() } : {}),
      ...(deliveryAddress.trim() ? { deliveryAddress: deliveryAddress.trim() } : {}),
      ...(editingOrderId ? { presaleId: editingOrderId } : {}),
      ...(saleNotes.trim() ? { notes: saleNotes.trim() } : {}),
      ...(isSplitPayment ? (() => {
        // Se a 1ª forma é Dinheiro com excedente, grava o líquido (sem o troco)
        const amt1 = parseCurrency(splitAmount1);
        const change1 = paymentEntries[0]?.method === 'Dinheiro' ? Math.min(splitCashChange, amt1) : 0;
        const s1 = roundCurrency(amt1 - change1);
        // A caução sai da forma em que foi paga — a venda grava só o dela
        const s1Sale = depositLeg === 0 ? roundCurrency(s1 - bottleDepositDue) : s1;
        return { splitAmount1: s1Sale, splitAmount2: roundCurrency(saleToPay - s1Sale) };
      })() : {}),
    } as any;

    // Monta lançamentos de caixa que entram na mesma transação.
    // A taxa de cartão NÃO entra no caixa (vai para a operadora): cada
    // lançamento no cartão registra o valor líquido (cobrado − taxa).
    const cashFlowEntries: CashFlow[] = [];
    if (activeRegister && paymentMethod !== 'Pagar Depois') {
      if (activeEntries.length >= 2) {
        // O troco sai da parte em Dinheiro — o caixa registra só o líquido.
        // Se o troco vira crédito do cliente, o dinheiro fica no caixa.
        let changeLeft = changeKeptAsCredit ? 0 : splitCashChange;
        let depositLeft = bottleDepositDue;
        const { fees: legFees } = walkCardLegs(activeEntries);
        for (const [legIdx, entry] of activeEntries.entries()) {
          let amt = parseCurrency(entry.amount);
          if (amt <= 0) continue;
          if (entry.method === 'Dinheiro' && changeLeft > 0) {
            const deducted = Math.min(amt, changeLeft);
            amt = roundCurrency(amt - deducted);
            changeLeft = roundCurrency(changeLeft - deducted);
            if (amt <= 0) continue;
          }
          if (legIdx === depositLeg && depositLeft > 0) {
            const deducted = Math.min(amt, depositLeft);
            amt = roundCurrency(amt - deducted);
            depositLeft = roundCurrency(depositLeft - deducted);
            if (amt <= 0) continue;
          }
          const net = isCardMethod(entry.method) && hasFeePassThrough
            ? roundCurrency(amt - legFees[legIdx])
            : amt;
          cashFlowEntries.push({ id: generateId(), type: 'in', amount: net, description: `Venda - ${entry.method}`, date: new Date().toISOString(), registerId: activeRegister.id, paymentMethod: entry.method });
        }
      } else {
        // Crédito do cliente pode cobrir o total inteiro (totalToPay = 0) —
        // nesse caso não há dinheiro/cartão de verdade entrando no caixa
        // pra essa forma de pagamento, então não registra lançamento (o
        // servidor rejeita CashFlow com amount <= 0; sem essa checagem a
        // venda inteira falhava e o crédito nunca chegava a ser debitado).
        // Troco que vira crédito não sai da gaveta: o caixa recebe o valor
        // cheio que o cliente entregou, não só o da venda. Registrar só
        // saleToPay fazia o fechamento acusar falta igual ao troco creditado
        // — e, no Pix, o total do dia ficava menor que o extrato da conta.
        // (No caminho de 2+ formas acima isso já valia, via changeLeft = 0.)
        const gross = roundCurrency(saleToPay + (changeKeptAsCredit ? splitCashChange : 0));
        const net = isCardMethod(effectivePaymentMethod) ? roundCurrency(gross - cardFee) : gross;
        if (net > 0) {
          cashFlowEntries.push({ id: generateId(), type: 'in', amount: net, description: `Venda - ${effectivePaymentMethod}`, date: new Date().toISOString(), registerId: activeRegister.id });
        }
      }
    }

    setIsCheckoutProcessing(true);
    let checkoutResult: Awaited<ReturnType<typeof submitCheckout>>;
    try {
      checkoutResult = await submitCheckout(newSale, stockChangesArray, cashFlowEntries, pendingBottleLines.length > 0 ? {
        loans: pendingBottleLines.map(l => ({ productId: l.productId, productName: l.productName, quantity: l.quantity, depositPerUnit: l.depositPerUnit })),
        depositTotal: bottleDepositDue,
        depositPaymentMethod: bottleDepositDue > 0 ? depositMethod : null,
        notes: bottleNotes.trim() || null,
      } : undefined);
    } finally {
      setIsCheckoutProcessing(false);
    }
    if (!checkoutResult.ok) {
      toast.error(checkoutResult.error || 'Erro ao finalizar venda');
      return;
    }
    setReceiptBottles(pendingBottleCount > 0 ? { count: pendingBottleCount, deposit: bottleDepositDue } : null);
    if (checkoutResult.offline) {
      toast.warning('Sem internet: venda guardada neste computador. Ela será enviada sozinha quando a conexão voltar.', { duration: 6000 });
    }

    // Atualiza UI local com estado retornado pela função (já atualizado dentro de submitCheckout)
    setProducts(getProducts());

    // Crédito do cliente: o CONSUMO de usedCredit já foi validado e debitado
    // atomicamente dentro da transação do /api/checkout (server-side) —
    // repetir aqui duplicaria o débito. Só falta o troco convertido em
    // crédito, aplicado como delta atômico (nunca cálculo absoluto local).
    if (selectedCustomer && !checkoutResult.offline) {
      // splitCashChange JÁ é o excedente inteiro (totalEntered − totalToPay),
      // e totalEntered considera o campo de dinheiro recebido. Somar
      // pixChange/cashChange em cima creditava o troco DUAS VEZES numa venda
      // em dinheiro puro: R$100 numa venda de R$58,33 virava R$83,34 de
      // crédito em vez de R$41,67.
      const creditToAdd = changeKeptAsCredit ? splitCashChange : 0;
      if (creditToAdd > 0) {
        const creditResult = await adjustCustomerCredit(selectedCustomer, creditToAdd, newSale.id);
        if (!creditResult.ok) toast.error(creditResult.error || 'Erro ao creditar troco ao cliente.');
      }
      const customer = getCustomers().find(c => c.id === selectedCustomer);
      if (customer) {
        // BUG real corrigido aqui: esse save só existe pra incrementar
        // `purchases`, mas mandava o objeto INTEIRO do cache local — cujo
        // `credit` ainda não sabia do débito de usedCredit que acabou de
        // acontecer server-side dentro da transação do /api/checkout (só
        // chega ao cache local depois, via sync/socket). Resultado: essa
        // chamada sobrescrevia o crédito recém-debitado de volta pro valor
        // antigo. Reconstrói o credit correto aqui (mesmo delta que o
        // servidor já aplicou) em vez de reler o cache desatualizado.
        const correctedCredit = roundCurrency(Math.max(0, (customer.credit || 0) - usedCredit));
        void saveCustomerFast({ ...customer, credit: correctedCredit, purchases: (customer.purchases || 0) + 1 });
        // Pro cupom: crédito usado e saldo que sobrou (inclui troco virado crédito)
        setReceiptCreditBalance(roundCurrency(correctedCredit + creditToAdd));
      }
    }

    // O servidor já marcou o pedido como concluído dentro do /api/checkout —
    // aqui só tira da lista local (sem reenviar os outros pedidos)
    if (editingOrderId) setOrderLocal(editingOrderId, null);

    setIsCompleted(true);
  };

  // Pré-finaliza a venda/pedido quando o pagamento só se resolve depois —
  // troco que o operador vai devolver ao retornar, ou confirmação da
  // maquininha de cartão. Estoque é baixado agora (produto já saiu), mas
  // nenhum CashFlow é criado: isso só acontece na confirmação, em /pedidos
  // (ver `confirmPreFinalizedOrder` em Orders.tsx), via /api/checkout.
  const handlePreFinalize = async () => {
    if (cart.length === 0 || isCheckoutProcessing || tradeFromSaleId || paymentMethod === 'Pagar Depois') return;
    if (isOfflineNow()) { showAlert('Sem internet. Pré-finalizar pedido precisa de internet.', 6000); return; }
    if (pendingBottleCount > 0) {
      showAlert('Venda com cascos pendentes não pode ser pré-finalizada. Finalize a venda normalmente (ou marque que o cliente trouxe os cascos).', 7000);
      return;
    }

    const breakdown = computePaymentBreakdown();
    if (breakdown.error !== null) {
      showAlert(breakdown.error);
      return;
    }
    const { splitCashChange, effectivePaymentMethod } = breakdown;

    const currentProducts = getProducts();
    const allOrders = getOrders();
    const oldOrder = editingOrderId ? allOrders.find(o => o.id === editingOrderId) : null;

    const stockChanges: Record<string, number> = {};
    cart.forEach(item => {
      const product = currentProducts.find(p => p.id === item.productId);
      if (product?.isKit && product.kitItems && product.kitItems.length > 0) {
        product.kitItems.forEach(kitItem => {
          stockChanges[kitItem.productId] = (stockChanges[kitItem.productId] || 0) + (kitItem.quantity * item.quantity);
        });
      } else {
        stockChanges[item.productId] = (stockChanges[item.productId] || 0) + item.quantity;
      }
    });
    if (oldOrder && orderReservesStock(oldOrder)) {
      oldOrder.items.forEach(item => {
        const product = currentProducts.find(p => p.id === item.productId);
        if (product?.isKit && product.kitItems && product.kitItems.length > 0) {
          product.kitItems.forEach(kitItem => {
            stockChanges[kitItem.productId] = (stockChanges[kitItem.productId] || 0) - (kitItem.quantity * item.quantity);
          });
        } else {
          stockChanges[item.productId] = (stockChanges[item.productId] || 0) - item.quantity;
        }
      });
    }

    // Ajuste atômico de estoque por delta — mesmo padrão de `handleSaveOrder`.
    const orderStockChanges = Object.entries(stockChanges)
      .filter(([, delta]) => delta !== 0)
      .map(([productId, delta]) => ({
        productId, delta: -delta, type: 'manual_adjustment' as const,
        reason: 'Pré-finalizar venda (aguardando confirmação)', referenceId: editingOrderId || undefined,
      }));

    setIsCheckoutProcessing(true);
    try {
      if (orderStockChanges.length > 0) {
        const stockResult = await adjustProductStock(orderStockChanges, getCurrentRegister()?.id);
        if (!stockResult.ok) {
          showAlert(stockResult.error || 'Erro ao ajustar estoque do pedido.');
          return;
        }
        setProducts(getProducts());
      }

      const activeRegister = getCurrentRegister();
      const allOrders = getOrders();
      const maxOrderNumber = allOrders.reduce((max, o) => Math.max(max, o.orderNumber || 0), 0);
      const newOrder: Order = {
        id: editingOrderId || generateId(),
        orderNumber: oldOrder?.orderNumber || (maxOrderNumber + 1),
        date: new Date().toISOString(),
        items: cart,
        // Valor cheio do pedido (não `totalToPay`) — mesma convenção de
        // `handleSaveOrder`. `totalToPay` já desconta `orderPreviouslyPaid`
        // (pagamento parcial anterior via "Receber"); se fosse gravado aqui,
        // o pedido perderia o valor total real (mismatch com os itens) e
        // `confirmPreFinalizedOrder` cobraria de novo o que já foi recebido.
        total,
        paymentMethod: effectivePaymentMethod,
        deliveryFee: parseCurrency(deliveryFee) || 0,
        discount: parseCurrency(discount) || 0,
        ...(cardFee > 0 ? { cardFee } : {}),
        ...(cardMachineFee > 0 ? {
          cardMachineFee,
          cardBrand,
          cardInstallments: effectivePaymentMethod.includes('Crédito Parcelado') ? cardInstallments : 1,
        } : {}),
        ...(usedCredit > 0 ? { usedCredit } : {}),
        ...(paymentMethod === 'Dinheiro' && !isSplitPayment ? { amountReceived: parseCurrency(amountReceived) } : {}),
        // Mesmo guard do checkout: sem cliente não há onde creditar, então
        // o pedido não carrega a intenção adiante.
        changeAsCredit: changeKeptAsCredit,
        registerId: activeRegister?.id,
        status: 'awaiting_confirmation',
        stockReserved: true,
        notes: saleNotes.trim() || null,
        paymentDueDate: normalizeDueDate(orderDueDate),
        // Pré-finalização não aceita casco pendente (checado acima)
        bottlesInfo: null,
        ...(oldOrder?.payments ? { payments: oldOrder.payments } : {}),
        ...(isSplitPayment ? (() => {
          // Mesma convenção da Sale: se a 1ª forma é Dinheiro com excedente, grava o líquido (sem o troco)
          const amt1 = parseCurrency(splitAmount1);
          const change1 = paymentEntries[0]?.method === 'Dinheiro' ? Math.min(splitCashChange, amt1) : 0;
          const s1 = roundCurrency(amt1 - change1);
          return { splitAmount1: s1, splitAmount2: roundCurrency(totalToPay - s1) };
        })() : {}),
      } as Order;

      if (selectedCustomer) {
        newOrder.customerId = selectedCustomer;
        const customer = customers.find(c => c.id === selectedCustomer);
        if (customer) newOrder.customerPhone = customer.phone;
      }
      if (customerName.trim()) newOrder.customerName = customerName.trim();
      if (deliveryAddress.trim()) newOrder.customerAddress = deliveryAddress.trim();

      const saved = await saveOrderFast(newOrder);
      if (!saved) {
        // Desfaz a reserva de estoque feita acima (senão sumia sem pedido)
        setOrderLocal(newOrder.id, oldOrder || null);
        if (orderStockChanges.length > 0) {
          const undo = await adjustProductStock(
            orderStockChanges.map(c => ({ ...c, delta: -c.delta, reason: 'Desfazer: pré-finalização não foi salva' })),
            getCurrentRegister()?.id,
          );
          if (undo.ok) setProducts(getProducts());
          else toast.error('O estoque não pôde ser devolvido automaticamente. Confira o estoque desses produtos.', { duration: 10000 });
        }
        toast.error('Erro ao pré-finalizar. Verifique a conexão e tente novamente.');
        return;
      }

      setIsPreFinalized(true);
    } finally {
      setIsCheckoutProcessing(false);
    }
  };

  // Nome do cliente obrigatório ao salvar pedido: sem nome, marca o campo em
  // vermelho no modal "Salvar Pedido" e leva o cursor até ele.
  const ensureOrderCustomer = () => {
    if (customerName.trim()) return true;
    setSaveOrderNameError(true);
    setSaveOrderCashStep(false);
    setIsSaveOrderPayOpen(true);
    setTimeout(() => saveOrderNameRef.current?.focus(), 60);
    showAlert('Informe o nome do cliente para salvar o pedido.');
    return false;
  };

  const handleSaveOrder = async (orderPayMethod?: 'Pix' | 'Dinheiro' | 'Débito' | 'Crédito' | null, cashAmount?: number) => {
    // Trava contra clique duplo: sem isso o mesmo pedido era criado 2x e o
    // estoque baixava 2x
    if (cart.length === 0 || isCheckoutProcessing || saveOrderLockRef.current) return;
    if (isOfflineNow()) { showAlert('Sem internet. Salvar pedido precisa de internet — finalize como venda no balcão.', 6000); return; }
    // Nome do cliente é obrigatório em todo pedido salvo (pedido do usuário).
    // Também cobre os cascos pendentes, que já exigiam um cliente.
    if (!ensureOrderCustomer()) return;
    // "Cliente vai pagar em" (opcional). Data no passado só se já era a do
    // pedido sendo editado (não trava reabrir um pedido atrasado).
    const dueDate = orderDueDate ? normalizeDueDate(orderDueDate) : null;
    if (orderDueDate && !dueDate) { showAlert('Data de pagamento inválida.'); return; }
    if (dueDate && dueDate < storeDay()) {
      const previousDue = editingOrderId ? getOrders().find(o => o.id === editingOrderId)?.paymentDueDate : null;
      if (dueDate !== previousDue) { showAlert('A data para o cliente pagar já passou. Escolha hoje ou um dia depois.', 5000); return; }
    }

    // Taxa de cartão do pedido quando a forma combinada é débito/crédito
    const orderMachineFee = orderPayMethod === 'Débito' || orderPayMethod === 'Crédito'
      ? computeCardFee(baseTotal, orderPayMethod, companySettings, cardFeeOpts)
      : 0;
    const orderCardFee = (orderPayMethod === 'Débito' || orderPayMethod === 'Crédito') && feeBearingTotal > 0
      ? computeCardFee(feeBearingTotal, orderPayMethod, companySettings, cardFeeOpts)
      : 0;
    const orderTotal = roundCurrency(Math.max(0, baseTotal + orderCardFee - usedCredit));

    if (orderPayMethod === 'Dinheiro' && cashAmount != null) {
      if (Math.round(cashAmount * 100) < Math.round(orderTotal * 100)) {
        showAlert('Valor recebido é menor que o total do pedido!');
        return;
      }
    }

    setIsSaveOrderPayOpen(false);
    setSaveOrderCashStep(false);
    setSaveOrderCashAmount('');

    const orders = getOrders();
    const currentProducts = getProducts();
    const oldOrder = editingOrderId ? orders.find(o => o.id === editingOrderId) : null;

    // Helper to calculate stock changes
    const stockChanges: Record<string, number> = {};

    // Add changes from current cart
    cart.forEach(item => {
      const product = currentProducts.find(p => p.id === item.productId);
      if (product?.isKit && product.kitItems && product.kitItems.length > 0) {
        product.kitItems.forEach(kitItem => {
          stockChanges[kitItem.productId] = (stockChanges[kitItem.productId] || 0) + (kitItem.quantity * item.quantity);
        });
      } else {
        stockChanges[item.productId] = (stockChanges[item.productId] || 0) + item.quantity;
      }
    });

    // Subtract changes from old order (if editing)
    if (oldOrder && orderReservesStock(oldOrder)) {
      oldOrder.items.forEach(item => {
        const product = currentProducts.find(p => p.id === item.productId);
        if (product?.isKit && product.kitItems && product.kitItems.length > 0) {
          product.kitItems.forEach(kitItem => {
            stockChanges[kitItem.productId] = (stockChanges[kitItem.productId] || 0) - (kitItem.quantity * item.quantity);
          });
        } else {
          stockChanges[item.productId] = (stockChanges[item.productId] || 0) - item.quantity;
        }
      });
    }

    // Ajuste atômico de estoque por delta — nunca escreve um valor absoluto
    // calculado a partir do cache local. `stockChanges` usa a convenção
    // "positivo = decrementar"; o endpoint usa "positivo = somar ao
    // estoque", daí o sinal invertido abaixo.
    const orderStockChanges = Object.entries(stockChanges)
      .filter(([, delta]) => delta !== 0)
      .map(([productId, delta]) => ({
        productId, delta: -delta, type: 'manual_adjustment' as const,
        reason: editingOrderId ? 'Editar pedido' : 'Salvar pedido', referenceId: editingOrderId || undefined,
      }));

    saveOrderLockRef.current = true;
    setIsCheckoutProcessing(true);
    try {
    if (orderStockChanges.length > 0) {
      const stockResult = await adjustProductStock(orderStockChanges, getCurrentRegister()?.id);
      if (!stockResult.ok) {
        showAlert(stockResult.error || 'Erro ao ajustar estoque do pedido.');
        return;
      }
      setProducts(getProducts());
    }

    const allOrders = getOrders();
    const maxOrderNumber = allOrders.reduce((max, o) => Math.max(max, o.orderNumber || 0), 0);
    const newOrder: Order = {
      id: editingOrderId || generateId(),
      orderNumber: oldOrder?.orderNumber || (maxOrderNumber + 1),
      date: new Date().toISOString(),
      items: cart,
      total: orderTotal,
      deliveryFee: parseCurrency(deliveryFee) || 0,
      discount: parseCurrency(discount) || 0,
      ...(orderCardFee > 0 ? { cardFee: orderCardFee } : {}),
      ...(orderMachineFee > 0 ? { cardMachineFee: orderMachineFee, cardBrand, cardInstallments: 1 } : {}),
      ...(orderPayMethod ? { paymentMethod: orderPayMethod } : {}),
      ...(orderPayMethod === 'Dinheiro' && cashAmount != null ? { amountReceived: cashAmount } : {}),
      // O total já vem com o crédito abatido: sem gravar quanto foi, ao
      // reabrir o pedido o crédito sumia e o total ficava errado. O crédito
      // só é debitado do cliente quando o pedido é finalizado.
      ...(usedCredit > 0 ? { usedCredit } : {}),
      ...(oldOrder?.payments ? { payments: oldOrder.payments } : {}),
      status: 'pending',
      stockReserved: true,
      notes: saleNotes.trim() || null,
      paymentDueDate: dueDate,
      // Cascos: só o combinado (comprovante + reabrir no PDV). Os BottleLoan
      // são registrados quando o pedido é finalizado no PDV.
      bottlesInfo: (() => {
        const info = buildBottlesInfo(bottleLines, bottleBrought, { chargeDeposit, depositBlocked: isFiado, notes: bottleNotes });
        return info ? JSON.stringify(info) : null;
      })(),
    };

    if (selectedCustomer) {
      newOrder.customerId = selectedCustomer;
      const customer = customers.find(c => c.id === selectedCustomer);
      if (customer) {
        newOrder.customerPhone = customer.phone;
      }
    }
    if (customerName.trim()) newOrder.customerName = customerName.trim();
    if (deliveryAddress.trim()) newOrder.customerAddress = deliveryAddress.trim();

    // Só diz "salvo" depois que o servidor confirmou. Se falhar, devolve o
    // estoque que acabou de ser reservado (senão ele sumia sem pedido) e
    // mantém o carrinho pra tentar de novo.
    const saved = await saveOrderFast(newOrder);
    if (!saved) {
      setOrderLocal(newOrder.id, oldOrder || null);
      if (orderStockChanges.length > 0) {
        const undo = await adjustProductStock(
          orderStockChanges.map(c => ({ ...c, delta: -c.delta, reason: 'Desfazer: pedido não foi salvo' })),
          getCurrentRegister()?.id,
        );
        if (undo.ok) setProducts(getProducts());
        else toast.error('O pedido não salvou e o estoque não pôde ser devolvido automaticamente. Confira o estoque desses produtos.', { duration: 10000 });
      }
      toast.error('Não foi possível salvar o pedido. Verifique a conexão e tente de novo.');
      return;
    }
    showAlert(editingOrderId ? 'Pedido atualizado com sucesso!' : 'Pedido salvo com sucesso!');
    resetPOS();
    } finally {
      saveOrderLockRef.current = false;
      setIsCheckoutProcessing(false);
    }
  };

  const resetPOS = () => {
    setCart([]);
    setSearch('');
    setSelectedCustomer('');
    setCustomerName('');
    setDeliveryFee('');
    setDeliveryAddress('');
    setDiscount('');
    setPaymentEntries([{ method: 'Pix', amount: '' }]);
    setIsFiado(false);
    setIsCompleted(false);
    setIsPreFinalized(false);
    setEditingOrderId(null);
    setAmountReceived('');
    setAddChangeAsCredit(false);
    setUsedCredit(0);
    setReceiptCreditBalance(null);
    setOrderPreviouslyPaid(0);
    setOrderPreviousPaymentsLabel('');
    setTradeFromSaleId(null);
    setTradeOriginalTotal(0);
    setIsCheckoutOpen(false);
    setIsSaveOrderPayOpen(false);
    setSaveOrderCashStep(false);
    setSaveOrderCashAmount('');
    setPendingQuickPay(null);
    setBottleBrought({});
    setChargeBottleDeposit(null);
    setBottleNotes('');
    setSaleNotes('');
    setOrderDueDate('');
    setSaveOrderNameError(false);
    setReceiptBottles(null);
  };

  const handleBluetoothPrint = async () => {
    setBtStatus('connecting');
    try {
      const lines = buildReceiptLines({
        companyName: companySettings?.name || 'Geladão Sul',
        date: new Date().toLocaleString('pt-BR'),
        customerName: customerName || (customers.find(c => c.id === selectedCustomer)?.name),
        deliveryAddress: deliveryAddress.trim() || undefined,
        items: cart.map(item => ({
          name: `${item.name || (item as any).productName || ''}${item.isWeighted ? ` (${getItemQuantityLabel(item)})` : ''}`,
          quantity: item.isWeighted ? 1 : item.quantity,
          price: Number(item.price ?? (item as any).unitPrice ?? 0),
        })),
        total,
        paymentMethod: isSplitPayment ? `${paymentMethod} + ${paymentMethod2}` : paymentMethod,
        discount: parseCurrency(discount) || 0,
        deliveryFee: parseCurrency(deliveryFee) || 0,
        amountReceived: paymentMethod === 'Dinheiro' && !isSplitPayment ? parseCurrency(amountReceived) : undefined,
        usedCredit: usedCredit > 0 ? usedCredit : undefined,
        creditBalance: selectedCustomer && receiptCreditBalance != null ? receiptCreditBalance : undefined,
        orderPreviouslyPaid: orderPreviouslyPaid > 0 ? orderPreviouslyPaid : undefined,
        orderPreviousPaymentsLabel: orderPreviouslyPaid > 0 ? orderPreviousPaymentsLabel : undefined,
        pendingBottles: receiptBottles?.count,
        bottleDeposit: receiptBottles?.deposit,
        notes: saleNotes.trim() || undefined,
      });
      await printViaBluetooth(lines);
      setBtStatus('done');
      setTimeout(() => resetPOS(), 1500);
    } catch (err: any) {
      setBtStatus('error');
      toast.error(err?.message || 'Erro ao imprimir via Bluetooth.');
    }
  };

  const handleUSBPrint = async () => {
    setUsbStatus('connecting');
    try {
      const lines = buildReceiptLines({
        companyName: companySettings?.name || 'Geladão Sul',
        date: new Date().toLocaleString('pt-BR'),
        customerName: customerName || (customers.find(c => c.id === selectedCustomer)?.name),
        deliveryAddress: deliveryAddress.trim() || undefined,
        items: cart.map(item => ({
          name: `${item.name || (item as any).productName || ''}${item.isWeighted ? ` (${getItemQuantityLabel(item)})` : ''}`,
          quantity: item.isWeighted ? 1 : item.quantity,
          price: Number(item.price ?? (item as any).unitPrice ?? 0),
        })),
        total,
        paymentMethod: isSplitPayment ? `${paymentMethod} + ${paymentMethod2}` : paymentMethod,
        discount: parseCurrency(discount) || 0,
        deliveryFee: parseCurrency(deliveryFee) || 0,
        amountReceived: paymentMethod === 'Dinheiro' && !isSplitPayment ? parseCurrency(amountReceived) : undefined,
        usedCredit: usedCredit > 0 ? usedCredit : undefined,
        creditBalance: selectedCustomer && receiptCreditBalance != null ? receiptCreditBalance : undefined,
        orderPreviouslyPaid: orderPreviouslyPaid > 0 ? orderPreviouslyPaid : undefined,
        orderPreviousPaymentsLabel: orderPreviouslyPaid > 0 ? orderPreviousPaymentsLabel : undefined,
        pendingBottles: receiptBottles?.count,
        bottleDeposit: receiptBottles?.deposit,
        notes: saleNotes.trim() || undefined,
      });
      await printViaUSBSerial(lines);
      setUsbStatus('done');
      setTimeout(() => resetPOS(), 1500);
    } catch (err: any) {
      setUsbStatus('error');
      toast.error(err?.message || 'Erro ao imprimir via USB.');
    }
  };

  // Tela "Venda finalizada": se ninguém clicar em 5 min, volta sozinha pra
  // nova venda (o PDV não fica parado nela). Ref pra sempre chamar o resetPOS
  // atual sem reiniciar o cronômetro a cada renderização.
  const AUTO_NEW_SALE_MS = 5 * 60 * 1000;
  const resetPOSRef = useRef(resetPOS);
  resetPOSRef.current = resetPOS;
  const showingFinished = isCompleted || isPreFinalized;
  const [autoNewSaleLeft, setAutoNewSaleLeft] = useState(AUTO_NEW_SALE_MS);
  useEffect(() => {
    if (!showingFinished) return;
    const deadline = Date.now() + AUTO_NEW_SALE_MS;
    setAutoNewSaleLeft(AUTO_NEW_SALE_MS);
    const tick = setInterval(() => {
      const left = deadline - Date.now();
      if (left <= 0) {
        clearInterval(tick);
        resetPOSRef.current();
      } else {
        setAutoNewSaleLeft(left);
      }
    }, 1000);
    return () => clearInterval(tick);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showingFinished]);

  if (isCompleted || isPreFinalized) {
    const pendingConfirmation = isPreFinalized && !isCompleted;
    const autoSecs = Math.ceil(autoNewSaleLeft / 1000);
    const autoLabel = `${Math.floor(autoSecs / 60)}:${String(autoSecs % 60).padStart(2, '0')}`;
    return (
      <>
        <div className="flex flex-col items-center justify-center h-[80vh] space-y-6 animate-in zoom-in duration-300 bg-blue-950 text-white">
          <div className={`w-24 h-24 rounded-full flex items-center justify-center ${pendingConfirmation ? 'bg-amber-500/15' : 'bg-emerald-500/15'}`}>
            <CheckCircle2 className={`w-12 h-12 ${pendingConfirmation ? 'text-amber-300' : 'text-emerald-300'}`} />
          </div>
          <h2 className="text-3xl font-bold text-white">{pendingConfirmation ? 'Pré-Finalizado — Aguardando Confirmação' : 'Venda Finalizada!'}</h2>
          {pendingConfirmation && (
            <p className="text-sm text-blue-300 -mt-4 text-center max-w-md">Confirme em <strong>Pedidos</strong> quando devolver o troco ou confirmar a maquininha.</p>
          )}
          <p className="text-2xl font-bold text-white tabular-nums">{formatCurrency(total)}</p>
          <div className="flex flex-col gap-3 w-full max-w-md">
            <div className="flex gap-3">
              <Button onClick={() => { printReceipt('printable-receipt'); setTimeout(() => resetPOS(), 1500); }} variant="outline" className="flex-1 h-14 text-base rounded-xl bg-blue-900 border-blue-700 text-blue-200 hover:bg-blue-800 hover:text-white">
                <Printer className="w-5 h-5 mr-2" /> Imprimir
              </Button>
              {companySettings?.showBluetoothPrint && (
                <Button
                  onClick={handleBluetoothPrint}
                  disabled={btStatus === 'connecting'}
                  variant="outline"
                  className={`flex-1 h-14 text-base rounded-xl bg-blue-900 border-blue-500/50 text-blue-300 hover:bg-blue-800 ${btStatus === 'done' ? 'border-green-400 text-green-300' : ''} ${btStatus === 'error' ? 'border-red-400 text-red-300' : ''}`}
                >
                  <Printer className="w-5 h-5 mr-2" />
                  {btStatus === 'connecting' ? 'Conectando...' : btStatus === 'done' ? 'Enviado!' : btStatus === 'error' ? 'Erro BT' : 'Bluetooth'}
                </Button>
              )}
              {companySettings?.showUsbPrint && (
                <Button
                  onClick={handleUSBPrint}
                  disabled={usbStatus === 'connecting'}
                  variant="outline"
                  className={`flex-1 h-14 text-base rounded-xl bg-blue-900 border-purple-500/50 text-purple-300 hover:bg-blue-800 ${usbStatus === 'done' ? 'border-green-400 text-green-300' : ''} ${usbStatus === 'error' ? 'border-red-400 text-red-300' : ''}`}
                >
                  <Printer className="w-5 h-5 mr-2" />
                  {usbStatus === 'connecting' ? 'Conectando...' : usbStatus === 'done' ? 'Enviado!' : usbStatus === 'error' ? 'Erro USB' : 'USB'}
                </Button>
              )}
            </div>
            <Button onClick={resetPOS} className="h-14 text-lg rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white">
              Nova Venda
            </Button>
            <p className="text-center text-sm font-semibold text-blue-300 tabular-nums" aria-live="off">
              Nova venda automática em {autoLabel}
            </p>
          </div>
        </div>

        {/* Printable Receipt */}
        <div id="printable-receipt" className="hidden print:block p-1 bg-white text-black font-sans text-[12px] w-full mx-auto leading-[1.3]">
          <div className="text-center mb-1 text-[10px] font-bold uppercase border-b border-black pb-1">
            <p>Documento Auxiliar de Venda (DAV)</p>
            <p>Nao e Documento Fiscal</p>
          </div>

          <div className="text-center mb-1">
            <h1 className="font-bold text-[16px] uppercase">{companySettings?.name || 'MR BEBIDAS'}</h1>
            {companySettings?.subtitle && <p className="text-[12px] font-bold uppercase">{companySettings.subtitle}</p>}
            <p className="uppercase text-[12px] font-bold">{companySettings?.address || ''}</p>
            {companySettings?.cnpj && companySettings.cnpj.replace(/\D/g, '') !== '' && (
              <p className="text-[12px] font-bold">CNPJ: {companySettings.cnpj}</p>
            )}
            {companySettings?.phone && (
              <p className="text-[12px] font-bold">WhatsApp: {companySettings.phone}</p>
            )}
          </div>

          <div className="border-t border-dashed border-black my-1 pt-1 text-[11px] font-bold">
            <p>No: {String(Date.now()).slice(-8).padStart(8, '0')}</p>
            <p>Data: {new Date().toLocaleDateString('pt-BR')} {new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</p>
            <p>Pag: {isSplitPayment ? `${paymentMethod} + ${paymentMethod2}` : paymentMethod}</p>
            <p className="truncate">Cli: {selectedCustomer ? (customers.find(c => c.id === selectedCustomer)?.name || customerName || selectedCustomer).toUpperCase() : 'CONSUMIDOR'}</p>
            {deliveryAddress.trim() && <p className="truncate">End: {deliveryAddress.trim().toUpperCase()}</p>}
          </div>

          <div className="border-t border-black mt-1 pt-1">
            <div className="flex font-bold text-[11px] border-b border-black pb-1">
              <span className="w-[10%]">CÓD</span>
              <span className="w-[34%]">DESCRIÇÃO</span>
              <span className="w-[13%] text-center">QT</span>
              <span className="w-[20%] text-right">UN</span>
              <span className="w-[23%] text-right">TOTAL</span>
            </div>
          </div>

          <div className="w-full py-1">
            {[...cart].sort((a, b) => {
              const codeA = Number(a.code) || 0;
              const codeB = Number(b.code) || 0;
              if (codeA !== codeB) return codeA - codeB;
              return a.name.localeCompare(b.name);
            }).map((item, idx) => (
              <div key={idx} className="flex items-start py-1 border-b border-dashed border-black text-[11px] font-bold">
                <span className="w-[10%] break-all pr-1">{item.code ?? '---'}</span>
                <span className="w-[34%] uppercase break-words pr-1">{formatProductDisplay(item.name || (item as any).productName || '', item.unit, item.boxQuantity)}</span>
                <span className="w-[13%] text-center">{getItemQuantityLabel(item)}</span>
                <span className="w-[20%] text-right whitespace-nowrap">R$ {getItemUnitPriceLabel(item)}</span>
                <span className="w-[23%] text-right whitespace-nowrap font-black">R$ {getItemLineTotal(item).toFixed(2).replace('.', ',')}</span>
              </div>
            ))}
          </div>

          <div className="border-t border-black pt-1 mt-1">
            {deliveryFee && parseCurrency(deliveryFee) > 0 && (
              <div className="flex justify-between text-[11px] font-bold">
                <span>TAXA ENTREGA:</span>
                <span>{formatCurrency(parseCurrency(deliveryFee))}</span>
              </div>
            )}
            {discount && parseCurrency(discount) > 0 && (
              <div className="flex justify-between text-[11px] font-bold">
                <span>DESCONTO:</span>
                <span>-{formatCurrency(parseCurrency(discount))}</span>
              </div>
            )}
            {cardFee > 0 && (
              <div className="flex justify-between text-[11px] font-bold">
                <span>TAXA {paymentMethod.toUpperCase()}:</span>
                <span>+{formatCurrency(cardFee)}</span>
              </div>
            )}
            {usedCredit > 0 && (
              <>
                <div className="flex justify-between text-[11px] font-bold">
                  <span>SUBTOTAL:</span>
                  <span>{formatCurrency(roundCurrency(total + usedCredit))}</span>
                </div>
                <div className="flex justify-between text-[11px] font-bold">
                  <span>CRÉDITO DO CLIENTE:</span>
                  <span>-{formatCurrency(usedCredit)}</span>
                </div>
              </>
            )}
            <div className="flex justify-between font-black text-[14px] mt-1">
              <span>{usedCredit > 0 ? 'TOTAL A PAGAR:' : 'TOTAL GERAL:'}</span>
              <span>{formatCurrency(total)}</span>
            </div>

            {orderPreviouslyPaid > 0 && (
              <>
                <div className="flex justify-between text-[11px] font-bold">
                  <span>PAGO ANTERIOR{orderPreviousPaymentsLabel ? ` (${orderPreviousPaymentsLabel.toUpperCase()})` : ''}:</span>
                  <span>{formatCurrency(orderPreviouslyPaid)}</span>
                </div>
                <div className="flex justify-between font-black text-[13px] mt-0.5">
                  <span>RESTANTE A PAGAR:</span>
                  <span>{formatCurrency(saleToPay)}</span>
                </div>
              </>
            )}

            {receiptBottles && (
              <div className="flex justify-between text-[11px] font-bold mt-0.5">
                <span>Cascos pendentes: {receiptBottles.count}</span>
                {receiptBottles.deposit > 0 && <span>caução +{formatCurrency(receiptBottles.deposit)}</span>}
              </div>
            )}

            <div className="mt-1 pt-1 border-t border-dashed border-black text-[11px] font-bold">
              {usedCredit > 0 && totalToPay <= 0.005 ? (
                <div className="flex justify-between font-black">
                  <span>PAGO COM CRÉDITO:</span>
                  <span>{formatCurrency(usedCredit)}</span>
                </div>
              ) : isSplitPayment ? (
                <>
                  {paymentEntries.filter(e => parseCurrency(e.amount) > 0).map(e => (
                    <div key={e.method} className="flex justify-between">
                      <span>PAGO ({e.method.toUpperCase()}):</span>
                      <span>{formatCurrency(parseCurrency(e.amount))}</span>
                    </div>
                  ))}
                </>
              ) : paymentMethod === 'Dinheiro' ? (
                <>
                  <div className="flex justify-between">
                    <span>PAGO (DINHEIRO):</span>
                    <span>{formatCurrency(amountReceivedNum || totalToPay)}</span>
                  </div>
                  {amountReceivedNum > totalToPay && (
                    <div className="flex justify-between font-black">
                      <span>TROCO:</span>
                      <span>{formatCurrency(amountReceivedNum - totalToPay)}</span>
                    </div>
                  )}
                </>
              ) : (
                <div className="flex justify-between font-black">
                  <span>PAGO ({paymentMethod.toUpperCase()}):</span>
                  <span>{formatCurrency(totalToPay)}</span>
                </div>
              )}
              {selectedCustomer && receiptCreditBalance != null && (usedCredit > 0 || receiptCreditBalance > 0) && (
                <div className="flex justify-between mt-1 pt-1 border-t border-dashed border-black">
                  <span>SALDO DE CRÉDITO:</span>
                  <span>{formatCurrency(receiptCreditBalance)}</span>
                </div>
              )}
            </div>
          </div>

          {saleNotes.trim() && (
            <div className="mt-2 pt-1 border-t border-dashed border-black text-[11px] font-bold whitespace-pre-wrap break-words">
              OBS: {saleNotes.trim()}
            </div>
          )}

          {isPreFinalized && (
            <div className="flex justify-center mt-2">
              <div style={{ border: '2px solid black', borderRadius: '4px', padding: '2px 8px', fontWeight: 'bold', fontSize: '11px', textTransform: 'uppercase' }}>
                Aguardando Confirmação
              </div>
            </div>
          )}

          <div className="text-center mt-3 pt-2 border-t border-dashed border-black text-[12px] font-black">
            <p>Obrigado pela preferência!</p>
          </div>
        </div>
      </>
    );
  }

  return (
    <div className="pos-neutral flex flex-col h-full min-h-0 overflow-hidden bg-blue-950 text-white [&_input]:text-gray-900 [&_select]:text-gray-900">

      {/* ── BARRA SUPERIOR: BUSCA ── */}
      <div className="pos-neutral-header shrink-0 flex gap-2 items-center px-6 py-2.5 border-b border-blue-800 bg-blue-950">
        {/* PDV em tela cheia no desktop (Layout esconde sidebar/topbar) —
            esse botão é o único jeito de voltar pro resto do sistema
            nessa largura. Só aparece em md+; no mobile a sidebar já não
            existe e o menu inferior continua disponível normalmente. */}
        <button
          type="button"
          onClick={handleExitPdv}
          title="Sair do PDV"
          className="flex shrink-0 items-center justify-center w-9 h-9 sm:w-10 sm:h-10 md:w-12 md:h-12 rounded-xl border border-blue-700 text-blue-300 hover:bg-blue-900 hover:text-white transition-colors"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <div className="pos-title-block">
          <strong className="pos-screen-title">PDV</strong>
          <small>{getCurrentUser()?.name || getCurrentUser()?.username || ''}</small>
        </div>
        <div className="pos-header-search w-full max-w-xl relative">
          <Search className="absolute left-4 top-1/2 -translate-y-1/2 h-5 w-5 text-gray-400 z-10 pointer-events-none" />
          <Input
            id="pos-search-input"
            placeholder="Buscar produto por nome ou código..."
            className="pl-12 pr-14 h-11 md:h-12 text-sm md:text-base bg-white border-blue-700 text-gray-900 placeholder:text-gray-400 shadow-sm focus:border-amber-400 focus:ring-2 focus:ring-amber-400/25 rounded-xl transition-shadow"
            value={search || ''}
            onChange={(e) => {
              setSearch(e.target.value);
              if (e.target.value.trim() && mobileTab !== 'products') {
                setMobileTab('products');
              }
            }}
            onKeyDown={handleSearchKeyDown}
            autoComplete="off"
          />
          {search.length > 0 ? (
            <button className="absolute right-4 top-1/2 -translate-y-1/2 text-gray-400 hover:text-mr-red z-10" onClick={() => setSearch('')}>
              <X className="w-5 h-5" />
            </button>
          ) : (
            <kbd className="hidden sm:inline-block absolute right-4 top-1/2 -translate-y-1/2 text-[10px] font-semibold text-gray-500 bg-gray-50 border border-gray-200 rounded px-1.5 py-0.5 pointer-events-none">F2</kbd>
          )}

          {/* Dropdown de resultados — só desktop xl+, no mobile renderiza direto na aba de produtos */}
          {(search.trim().length > 0 || posBeerFilter !== 'all') && !selectedProductForAdd && (
            <div className="pos-search-results hidden xl:block absolute z-40 left-0 top-full mt-2 max-h-[min(560px,calc(100vh-140px))] overflow-y-auto">
              {filteredProducts.length === 0 ? (
                <div className="pos-result-empty">Nenhum produto encontrado</div>

              ) : (
                filteredProducts.map((product, index) => {
                  const outOfStock = getEffectiveStock(product) <= 0;
                  const inactive = product.isActive === false;
                  const displayPrice = product.promoActive && product.promoPrice > 0 ? product.promoPrice : product.sellPrice;
                  const lowStock = getEffectiveStock(product) <= Math.max(Number((product as any).minStock) || 0, 3);
                  // Até 3 preços já na lista: varejo (ou promo), atacado e fardo/caixa
                  const resultPrices = [
                    { label: product.promoActive && product.promoPrice > 0 ? 'Promo' : priceLabels.retail, value: displayPrice, tone: product.promoActive && product.promoPrice > 0 ? 'promo' : 'retail' },
                    ...(product.wholesalePrice > 0 ? [{ label: `${priceLabels.wholesale}${product.wholesaleMinQty ? ` ${product.wholesaleMinQty}+` : ''}`, value: product.wholesalePrice, tone: 'wholesale' }] : []),
                    ...(product.boxPrice > 0 ? [{ label: `${product.boxType === 'caixa' ? 'Caixa' : 'Fardo'}${product.boxQuantity ? ` ${product.boxQuantity}` : ''}`, value: product.boxPrice, tone: 'box' }] : []),
                  ].slice(0, 3);
                  return (
                    <button
                      key={product.id}
                      id={`search-item-${index}`}
                      onClick={() => { if (!outOfStock && !inactive) handleSearchResultClick(product); }}
                      disabled={outOfStock || inactive}
                      className={`pos-result ${inactive || outOfStock ? 'is-disabled' : index === selectedIndex ? 'is-active' : ''}`}
                    >
                      {product.imageUrl ? (
                        <img src={product.imageUrl} alt="" className="pos-result-thumb" loading="lazy" />
                      ) : (
                        <div className="pos-result-thumb">
                          {product.name.split(' ').slice(0, 2).map(w => w[0]).join('').toUpperCase()}
                        </div>
                      )}
                      <div className="pos-result-info">
                        <div className="flex items-start gap-1.5 min-w-0">
                          <p className="pos-result-name" title={product.name}>{product.name}</p>
                          {(() => {
                            const bBadge = getBeerTypeBadge(detectBeerType(product));
                            return bBadge ? (
                              <span className={`shrink-0 px-1.5 py-0.5 rounded text-[9px] font-extrabold border ${bBadge.bgClass} ${bBadge.textClass} ${bBadge.borderClass}`}>
                                {bBadge.emoji} {bBadge.badge}
                              </span>
                            ) : null;
                          })()}
                          {product.isKit && (
                            <span className="shrink-0 px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[9px] font-extrabold uppercase border border-amber-500/30">
                              Kit
                            </span>
                          )}
                        </div>
                        <div className="pos-result-meta">
                          <span className={`pos-stock ${inactive ? 'is-off' : outOfStock ? 'is-empty' : lowStock ? 'is-low' : 'is-ok'}`}>
                            {inactive ? 'Desativado' : outOfStock ? 'Sem estoque' : product.isKit ? `${getEffectiveStock(product)} kits` : formatStockDisplay(getEffectiveStock(product), product.boxQuantity, product.isWeighted, product.boxType)}
                          </span>
                          {product.code != null && String(product.code) !== '' && <span>Cód. {product.code}</span>}
                        </div>
                      </div>
                      <div className="pos-result-prices">
                        {resultPrices.map(p => (
                          <div key={p.label} className={`is-${p.tone}`}>
                            <span>{p.label}</span>
                            <strong>{formatCurrency(p.value)}</strong>
                          </div>
                        ))}
                      </div>
                      {index === selectedIndex && !outOfStock && !inactive && <kbd className="pos-result-enter">Enter</kbd>}
                    </button>
                  );
                })
              )}
              {filteredProducts.length > 0 && (
                <div className="pos-result-hint"><span>↑ ↓ navegar</span><span>Enter escolher</span><span>Esc fechar</span></div>
              )}
            </div>
          )}
        </div>

        {/* Filtro de cervejas do topo removido (nov/2026, pedido do Rafael) —
            a busca fica com a largura toda. No celular os chips continuam. */}
        <button
          type="button"
          onClick={() => setIsOrdersDrawerOpen(true)}
          className="pos-orders-btn"
          title="Pedidos em aberto (F6)"
        >
          <ClipboardList className="w-4 h-4" />
          <span>Pedidos</span>
          {openOrdersCount > 0 && <b>{openOrdersCount}</b>}
          <kbd>F6</kbd>
        </button>
        <span className="pos-register-state"><i className={currentRegister ? 'open' : ''}/>{currentRegister ? 'Caixa aberto' : 'Caixa fechado'}</span>
        {!currentRegister && (
          <Button variant="outline" size="sm" onClick={() => navigate('/painel/caixa')}
            className="pos-open-register h-12 shrink-0 border-amber-500 text-amber-300 hover:bg-amber-500 hover:text-white whitespace-nowrap bg-transparent rounded-xl">
            <Lock className="w-4 h-4 mr-1.5" /> Abrir Caixa
          </Button>
        )}
      </div>

      {/* ── ABAS MOBILE: PRODUTOS vs VENDA ATUAL ── */}
      <div className="xl:hidden shrink-0 px-3 py-2 bg-white border-b border-stone-200 shadow-2xs">
        <div className="grid grid-cols-2 p-1 bg-stone-100 rounded-xl gap-1 border border-stone-200">
          <button
            type="button"
            onClick={() => setMobileTab('products')}
            className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs font-bold transition-all ${
              mobileTab === 'products'
                ? 'bg-amber-400 text-stone-950 shadow-xs'
                : 'text-stone-600 hover:text-stone-900'
            }`}
          >
            <Search className="w-3.5 h-3.5" />
            <span>Buscar / Produtos</span>
          </button>
          <button
            type="button"
            onClick={() => setMobileTab('cart')}
            className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs font-bold transition-all relative ${
              mobileTab === 'cart'
                ? 'bg-amber-400 text-stone-950 shadow-xs'
                : 'text-stone-600 hover:text-stone-900'
            }`}
          >
            <ShoppingCart className="w-3.5 h-3.5" />
            <span>Venda Atual</span>
            {cart.length > 0 && (
              <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-black ${
                mobileTab === 'cart' ? 'bg-stone-950 text-amber-300' : 'bg-emerald-600 text-white'
              }`}>
                {totalItems}
              </span>
            )}
          </button>
        </div>
      </div>

      {/* Faixa compacta de quantidade/preço — substitui o painel grande de
          Produto Ativo (removido). Produto complexo, seja escolhido no
          dropdown de busca ou clicado direto na grade, mostra aqui a
          Tabela de Preço (ou peso/pacote pra pesável) + Confirmar/Limpar.
          Mesmos estados/handlers de sempre (addQuantity, addPrice,
          priceMode, confirmAddToCart) — só mudou a composição visual. */}
      {selectedProductForAdd && (
        <div className="hidden xl:block pos-add-bar shrink-0">
          <div className="pos-add-inner">

            <div className="pos-add-product">
              {selectedProductForAdd.imageUrl ? (
                <img src={selectedProductForAdd.imageUrl} alt="" className="pos-add-thumb" />
              ) : (
                <div className="pos-add-thumb"><Package className="w-6 h-6" /></div>
              )}
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <p className="pos-add-name">{selectedProductForAdd.name}</p>
                  {selectedProductForAdd.isKit && (
                    <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[10px] font-black uppercase border border-amber-500/40">
                      Kit / Combo
                    </span>
                  )}
                </div>
                <p className="pos-add-meta">
                  {selectedProductForAdd.code != null && String(selectedProductForAdd.code) !== '' ? `Cód. ${selectedProductForAdd.code} · ` : ''}
                  {selectedProductForAdd.isKit
                    ? `${getEffectiveStock(selectedProductForAdd)} kits disponíveis`
                    : formatStockDisplay(getEffectiveStock(selectedProductForAdd), selectedProductForAdd.boxQuantity, selectedProductForAdd.isWeighted, selectedProductForAdd.boxType)}
                </p>
                {selectedProductForAdd.isKit && selectedProductForAdd.kitItems && selectedProductForAdd.kitItems.length > 0 && (
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {selectedProductForAdd.kitItems.map((ki, idx) => {
                      const comp = products.find(p => p.id === ki.productId);
                      return (
                        <span key={idx} className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-blue-950/80 text-[10px] font-semibold text-blue-200 border border-blue-800">
                          <strong className="text-amber-300">{ki.quantity}x</strong> {comp ? comp.name : 'Item'}
                        </span>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
            {selectedProductForAdd.isWeighted ? (
              <div className="flex flex-wrap items-start gap-3">
                <div className="pos-add-field">
                  <span className="pos-add-label">Modo</span>
                  <div className="flex gap-1 h-[44px] items-center">
                    <Button type="button" variant="outline" size="sm" className={`h-full rounded-xl px-3 font-bold text-xs ${weightInputMode === 'grams' ? 'border-amber-400 text-amber-900 bg-amber-400' : 'bg-stone-100 border-stone-200 text-stone-700 hover:bg-stone-200'}`} onClick={() => setWeightInputMode('grams')}>Gramas</Button>
                    <Button type="button" variant="outline" size="sm" disabled={!selectedProductForAdd.packageWeightGrams || selectedProductForAdd.packageWeightGrams <= 0} className={`h-full rounded-xl px-3 font-bold text-xs ${weightInputMode === 'package' ? 'border-amber-400 text-amber-900 bg-amber-400' : 'bg-stone-100 border-stone-200 text-stone-700 hover:bg-stone-200'}`} onClick={() => setWeightInputMode('package')}>Pacotes</Button>
                  </div>
                </div>
                {weightInputMode === 'grams' ? (
                  <div className="pos-add-field">
                    <span className="pos-add-label">Peso (g)</span>
                    <Input
                      id="add-weight-grams-input"
                      type="number"
                      min="1"
                      step="1"
                      max={Math.floor(Number(selectedProductForAdd.stock || 0) * 1000)}
                      value={addWeightGrams || ''}
                      onChange={(e) => setAddWeightGrams(e.target.value)}
                      className="pos-price-input"
                      style={{ width: '110px' }}
                      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); document.getElementById('add-price-input')?.focus(); } }}
                    />
                  </div>
                ) : (
                  <div className="pos-add-field">
                    <span className="pos-add-label">Pacotes ({formatWeightLabel(selectedProductForAdd.packageWeightGrams)})</span>
                    <Input
                      id="add-package-count-input"
                      type="number"
                      min="1"
                      step="1"
                      value={addPackageCount || ''}
                      onChange={(e) => setAddPackageCount(e.target.value)}
                      className="pos-price-input"
                      style={{ width: '100px' }}
                      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); document.getElementById('add-price-input')?.focus(); } }}
                    />
                  </div>
                )}
                <div className="pos-add-field">
                  <span className="pos-add-label">Preço/Kg (R$)</span>
                  <Input
                    id="add-price-input"
                    type="text"
                    inputMode="numeric"
                    value={addPrice || ''}
                    onChange={(e) => setAddPrice(formatCurrencyInput(e.target.value))}
                    className="pos-price-input"
                    style={{ width: '110px' }}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); confirmAddToCart(); } }}
                  />
                  <div className="pos-add-hint">
                    {(() => {
                      const peso = weightInputMode === 'grams'
                        ? formatWeightLabel(Number(addWeightGrams || 0))
                        : formatWeightLabel((Number(addPackageCount || 0) * Number(selectedProductForAdd.packageWeightGrams || 0)));
                      return <>{peso}</>;
                    })()}
                  </div>
                </div>
                {renderProfitFeedback()}
                <div className="pos-add-actions">
                  <div className="pos-add-subtotal"><span>Subtotal</span><strong>{formatCurrency(activeItemSubtotal)}</strong></div>
                  <Button
                    variant="outline"
                    className="pos-add-clear"
                    onClick={() => {
                      setSelectedProductForAdd(null);
                      setSearch('');
                      setTimeout(() => document.getElementById('pos-search-input')?.focus(), 100);
                    }}
                  >
                    Limpar
                  </Button>
                  <Button className="pos-add-confirm" onClick={confirmAddToCart}>Adicionar <kbd>Enter</kbd></Button>
                </div>
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-start gap-2.5">
                  {/* Quantidade primeiro (antes das faixas de preço): é o que o
                      operador digita logo depois de escolher o produto */}
                  <div className="pos-add-field">
                    <span className="pos-add-label">Quantidade</span>
                    <div className="pos-qty-stepper">
                      <button type="button" aria-label="Diminuir quantidade" onClick={() => adjustAddQuantity(-1)}><Minus className="w-4 h-4" /></button>
                      <Input
                        id="add-quantity-input"
                        type="number"
                        placeholder="1"
                        min={priceMode === 'box' || priceMode === 'wholesaleBox' ? "0.5" : "1"}
                        step={priceMode === 'box' || priceMode === 'wholesaleBox' ? "0.5" : "1"}
                        max={priceMode === 'box' || priceMode === 'wholesaleBox' ? selectedProductForAdd.stock / (selectedProductForAdd.boxQuantity || 1) : selectedProductForAdd.stock}
                        value={addQuantity || ''}
                        onChange={(e) => {
                          const val = e.target.value;
                          setAddQuantity(val);
                          const qty = parseFloat(val);
                          if (!priceModeLocked && !isNaN(qty) && priceMode !== 'box' && priceMode !== 'wholesaleBox' && priceMode !== 'kit') {
                            const nextTier = calculatePrice({ product: selectedProductForAdd, quantity: qty, preferWholesale: isWholesaleCustomer });
                            setAddPrice(Number(nextTier.price || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
                            setPriceMode(nextTier.mode);
                          }
                        }}
                        className="pos-qty-input"
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            const modeToId: Record<string, string> = {
                              promo: 'price-btn-promo',
                              unit: 'price-btn-varejo',
                              wholesale: 'price-btn-atacado',
                              atacarejo: 'price-btn-atacarejo',
                              box: 'price-btn-caixa',
                              wholesaleBox: 'price-btn-wholesale-box',
                              kit: 'price-btn-kit',
                            };
                            const btnId = modeToId[priceMode] || 'price-btn-varejo';
                            (document.getElementById(btnId) || document.getElementById('price-btn-varejo'))?.focus();
                          }
                        }}
                      />
                      <button type="button" aria-label="Aumentar quantidade" onClick={() => adjustAddQuantity(1)}><Plus className="w-4 h-4" /></button>
                    </div>
                  </div>
                  <div className="pos-add-field">
                    <span className="pos-add-label">Tabela de Preço</span>
                    {(() => {
                      const priceBtnKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          e.currentTarget.click();
                        } else if (e.key === 'ArrowRight' || e.key === 'ArrowDown' || e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
                          e.preventDefault();
                          const allBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('[id^="price-btn-"]'));
                          const idx = allBtns.indexOf(e.currentTarget);
                          const next = e.key === 'ArrowRight' || e.key === 'ArrowDown'
                            ? allBtns[(idx + 1) % allBtns.length]
                            : allBtns[(idx - 1 + allBtns.length) % allBtns.length];
                          next?.focus();
                        }
                      };
                      return (
                        <div className="pos-tier-group" role="group" aria-label="Tabela de preço">
                          {selectedProductForAdd.promoActive && selectedProductForAdd.promoPrice > 0 && (
                            <Button id="price-btn-promo" aria-pressed={priceMode === 'promo'} variant="outline" className={`h-auto py-1 px-2.5 flex flex-col items-center gap-0.5 rounded-lg border-2 transition-all focus:ring-2 focus:ring-amber-500 focus:outline-none ${priceMode === 'promo' ? 'border-amber-300 bg-amber-400 shadow-lg shadow-amber-500/30' : 'border-blue-700 bg-blue-950 hover:border-amber-400 hover:bg-amber-500/10'}`} onClick={() => selectPriceMode('promo', selectedProductForAdd.promoPrice)} onKeyDown={priceBtnKeyDown}>
                              <span className={`text-[9px] uppercase font-bold flex items-center gap-1 ${priceMode === 'promo' ? 'text-amber-950' : 'text-amber-300'}`}>
                                {priceMode === 'promo' ? <CheckCircle2 className="w-3 h-3" /> : <TrendingUp className="w-3 h-3" />} Promocional
                              </span>
                              <span className={`font-black text-sm ${priceMode === 'promo' ? 'text-amber-950' : 'text-amber-300'}`}>{formatCurrency(selectedProductForAdd.promoPrice)}</span>
                            </Button>
                          )}
                          <Button id="price-btn-varejo" aria-pressed={priceMode === 'unit'} variant="outline" className={`h-auto py-1 px-2.5 flex flex-col items-center gap-0.5 rounded-lg border-2 transition-all focus:ring-2 focus:ring-amber-400 focus:outline-none ${priceMode === 'unit' ? 'border-amber-300 bg-amber-400 shadow-lg shadow-amber-500/30' : 'border-blue-700 bg-blue-950 hover:border-amber-400/60 hover:bg-blue-800'}`} onClick={() => selectPriceMode('unit', selectedProductForAdd.sellPrice)} onKeyDown={priceBtnKeyDown}>
                            <span className={`text-[9px] uppercase font-bold flex items-center gap-1 ${priceMode === 'unit' ? 'text-amber-950' : 'text-blue-300'}`}>{priceMode === 'unit' && <CheckCircle2 className="w-3 h-3" />} {priceLabels.retail}</span>
                            <span className={`font-bold text-sm ${priceMode === 'unit' ? 'text-amber-950' : 'text-white'}`}>{formatCurrency(selectedProductForAdd.sellPrice)}</span>
                          </Button>
                          {selectedProductForAdd.wholesalePrice > 0 && (
                            <Button id="price-btn-atacado" aria-pressed={priceMode === 'wholesale'} variant="outline" className={`h-auto py-1 px-2.5 flex flex-col items-center gap-0.5 rounded-lg border-2 transition-all focus:ring-2 focus:ring-blue-400 focus:outline-none ${priceMode === 'wholesale' ? 'border-blue-300 bg-blue-400 shadow-lg shadow-blue-500/30' : 'border-blue-700 bg-blue-950 hover:border-blue-400/60 hover:bg-blue-800'}`} onClick={() => selectPriceMode('wholesale', selectedProductForAdd.wholesalePrice)} onKeyDown={priceBtnKeyDown}>
                              <span className={`text-[9px] uppercase font-bold flex items-center gap-1 ${priceMode === 'wholesale' ? 'text-blue-950' : 'text-blue-300'}`}>{priceMode === 'wholesale' && <CheckCircle2 className="w-3 h-3" />} {priceLabels.wholesale}</span>
                              <span className={`font-bold text-sm ${priceMode === 'wholesale' ? 'text-blue-950' : 'text-blue-300'}`}>{formatCurrency(selectedProductForAdd.wholesalePrice)}</span>
                            </Button>
                          )}
                          {selectedProductForAdd.atacarejoPrice > 0 && (
                            <Button id="price-btn-atacarejo" aria-pressed={priceMode === 'atacarejo'} variant="outline" className={`h-auto py-1 px-2.5 flex flex-col items-center gap-0.5 rounded-lg border-2 transition-all focus:ring-2 focus:ring-cyan-400 focus:outline-none ${priceMode === 'atacarejo' ? 'border-cyan-300 bg-cyan-400 shadow-lg shadow-cyan-500/30' : 'border-blue-700 bg-blue-950 hover:border-cyan-400/60 hover:bg-blue-800'}`} onClick={() => selectPriceMode('atacarejo', selectedProductForAdd.atacarejoPrice)} onKeyDown={priceBtnKeyDown}>
                              <span className={`text-[9px] uppercase font-bold flex items-center gap-1 ${priceMode === 'atacarejo' ? 'text-cyan-950' : 'text-blue-300'}`}>{priceMode === 'atacarejo' && <CheckCircle2 className="w-3 h-3" />} {priceLabels.atacarejo}</span>
                              <span className={`font-bold text-sm ${priceMode === 'atacarejo' ? 'text-cyan-950' : 'text-cyan-300'}`}>{formatCurrency(selectedProductForAdd.atacarejoPrice)}</span>
                            </Button>
                          )}
                          {selectedProductForAdd.boxPrice > 0 && (
                            <Button id="price-btn-caixa" aria-pressed={priceMode === 'box'} variant="outline" className={`h-auto py-1 px-2.5 flex flex-col items-center gap-0.5 rounded-lg border-2 transition-all focus:ring-2 focus:ring-green-400 focus:outline-none ${priceMode === 'box' ? 'border-green-300 bg-green-400 shadow-lg shadow-green-500/30' : 'border-blue-700 bg-blue-950 hover:border-green-400/60 hover:bg-blue-800'}`} onClick={() => selectPriceMode('box', selectedProductForAdd.boxPrice)} onKeyDown={priceBtnKeyDown}>
                              <span className={`text-[9px] uppercase font-bold flex items-center gap-1 ${priceMode === 'box' ? 'text-green-950' : 'text-blue-300'}`}>{priceMode === 'box' && <CheckCircle2 className="w-3 h-3" />} {selectedProductForAdd.boxType === 'caixa' ? 'Caixa' : 'Fardo'} Varejo</span>
                              <span className={`font-bold text-sm ${priceMode === 'box' ? 'text-green-950' : 'text-green-300'}`}>{formatCurrency(selectedProductForAdd.boxPrice)}</span>
                            </Button>
                          )}
                          {selectedProductForAdd.wholesaleBoxPrice > 0 && (
                            <Button id="price-btn-wholesale-box" aria-pressed={priceMode === 'wholesaleBox'} variant="outline" className={`h-auto py-1 px-2.5 flex flex-col items-center gap-0.5 rounded-lg border-2 transition-all focus:ring-2 focus:ring-orange-400 focus:outline-none ${priceMode === 'wholesaleBox' ? 'border-orange-300 bg-orange-400 shadow-lg shadow-orange-500/30' : 'border-blue-700 bg-blue-950 hover:border-orange-400/60 hover:bg-blue-800'}`} onClick={() => selectPriceMode('wholesaleBox', selectedProductForAdd.wholesaleBoxPrice)} onKeyDown={priceBtnKeyDown}>
                              <span className={`text-[9px] uppercase font-bold flex items-center gap-1 ${priceMode === 'wholesaleBox' ? 'text-orange-950' : 'text-blue-300'}`}>{priceMode === 'wholesaleBox' && <CheckCircle2 className="w-3 h-3" />} {selectedProductForAdd.boxType === 'caixa' ? 'Caixa' : 'Fardo'} Atacado</span>
                              <span className={`font-bold text-sm ${priceMode === 'wholesaleBox' ? 'text-orange-950' : 'text-orange-300'}`}>{formatCurrency(selectedProductForAdd.wholesaleBoxPrice)}</span>
                            </Button>
                          )}
                          {selectedProductForAdd.kitPrice > 0 && (
                            <Button id="price-btn-kit" aria-pressed={priceMode === 'kit'} variant="outline" className={`h-auto py-1 px-2.5 flex flex-col items-center gap-0.5 rounded-lg border-2 transition-all focus:ring-2 focus:ring-purple-400 focus:outline-none ${priceMode === 'kit' ? 'border-purple-300 bg-purple-400 shadow-lg shadow-purple-500/30' : 'border-blue-700 bg-blue-950 hover:border-purple-400/60 hover:bg-blue-800'}`} onClick={() => selectPriceMode('kit', selectedProductForAdd.kitPrice)} onKeyDown={priceBtnKeyDown}>
                              <span className={`text-[9px] uppercase font-bold flex items-center gap-1 ${priceMode === 'kit' ? 'text-purple-950' : 'text-blue-300'}`}>{priceMode === 'kit' && <CheckCircle2 className="w-3 h-3" />} Kit / Combo</span>
                              <span className={`font-bold text-sm ${priceMode === 'kit' ? 'text-purple-950' : 'text-purple-300'}`}>{formatCurrency(selectedProductForAdd.kitPrice)}</span>
                            </Button>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                  <div className="pos-add-field">
                    <label className="pos-add-label">
                      {priceMode === 'box'
                        ? `Preço ${selectedProductForAdd?.boxType === 'caixa' ? 'Caixa' : 'Fardo'} ${priceLabels.retail} (R$)`
                        : priceMode === 'wholesaleBox'
                          ? `Preço ${selectedProductForAdd?.boxType === 'caixa' ? 'Caixa' : 'Fardo'} ${priceLabels.wholesale} (R$)`
                          : priceMode === 'atacarejo'
                            ? `Preço ${priceLabels.atacarejo} (R$)`
                            : `Preço ${priceLabels.retail} (R$)`}
                    </label>
                    <Input id="add-price-input" type="text" inputMode="numeric" value={addPrice || ''} onChange={(e) => setAddPrice(formatCurrencyInput(e.target.value))} className="pos-price-input" onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); confirmAddToCart(); } }} />
                    {/* Dica do mínimo do atacado embaixo do preço — ao lado ocupava
                        largura e empurrava Subtotal/Adicionar pra outra linha */}
                    {(() => {
                      const atacarejoMinQty = Number(selectedProductForAdd.atacarejoMinQty || 0);
                      const wholesaleMinQty = Number(selectedProductForAdd.wholesaleMinQty || 0);
                      const hints: string[] = [];
                      if (atacarejoMinQty > 0 && selectedProductForAdd.atacarejoPrice && selectedProductForAdd.atacarejoPrice > 0) {
                        hints.push(`${priceLabels.atacarejo}: a partir de ${atacarejoMinQty} un`);
                      }
                      if (wholesaleMinQty > 0 && selectedProductForAdd.wholesalePrice && selectedProductForAdd.wholesalePrice > 0) {
                        hints.push(`${priceLabels.wholesale}: a partir de ${wholesaleMinQty} un`);
                      }
                      if (hints.length === 0) return null;
                      return <p className="pos-add-hint">{hints.join(' · ')}</p>;
                    })()}
                  </div>
                  {renderProfitFeedback()}
                  <div className="pos-add-actions">
                    <div className="pos-add-subtotal"><span>Subtotal</span><strong>{formatCurrency(activeItemSubtotal)}</strong></div>
                    <Button
                      variant="outline"
                      className="pos-add-clear"
                      onClick={() => {
                        setSelectedProductForAdd(null);
                        setSearch('');
                        setTimeout(() => document.getElementById('pos-search-input')?.focus(), 100);
                      }}
                    >
                      Limpar
                    </Button>
                    <Button className="pos-add-confirm" onClick={confirmAddToCart}>Adicionar <kbd>Enter</kbd></Button>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* ── MODAL TOUCH MOBILE: QUANTIDADE / PREÇO ── */}
      <AnimatePresence>
        {selectedProductForAdd && (
          <div className="xl:hidden fixed inset-0 z-50 flex flex-col justify-end">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 bg-black/60 backdrop-blur-xs"
              onClick={() => {
                setSelectedProductForAdd(null);
                setSearch('');
              }}
            />
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', damping: 28, stiffness: 280 }}
              className="relative z-10 bg-white border-t border-stone-200 rounded-t-3xl max-h-[90vh] flex flex-col shadow-2xl text-stone-900 overflow-hidden"
            >
              <div className="w-12 h-1.5 bg-stone-300 rounded-full mx-auto mt-2.5 mb-1 shrink-0" />

              <div className="flex items-center gap-3 px-4 py-2.5 border-b border-stone-100 shrink-0">
                {selectedProductForAdd.imageUrl ? (
                  <img src={selectedProductForAdd.imageUrl} alt="" className="w-12 h-12 rounded-xl object-contain bg-stone-100 border border-stone-200 shrink-0" />
                ) : (
                  <div className="w-12 h-12 rounded-xl bg-stone-100 border border-stone-200 flex items-center justify-center shrink-0 text-amber-800 font-black text-sm">
                    <Package className="w-6 h-6 text-stone-400" />
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <p className="font-bold text-sm text-stone-900 line-clamp-1">{selectedProductForAdd.name}</p>
                    {selectedProductForAdd.isKit && (
                      <span className="shrink-0 px-1.5 py-0.2 rounded bg-amber-100 text-amber-800 text-[9px] font-black uppercase border border-amber-300">
                        Kit
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-stone-500 mt-0.5">
                    {selectedProductForAdd.code != null && String(selectedProductForAdd.code) !== '' ? `Cód. ${selectedProductForAdd.code} · ` : ''}
                    <span className="text-amber-800 font-semibold">
                      {selectedProductForAdd.isKit
                        ? `${getEffectiveStock(selectedProductForAdd)} kits disp.`
                        : formatStockDisplay(getEffectiveStock(selectedProductForAdd), selectedProductForAdd.boxQuantity, selectedProductForAdd.isWeighted, selectedProductForAdd.boxType)}
                    </span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => { setSelectedProductForAdd(null); setSearch(''); }}
                  className="w-9 h-9 rounded-xl bg-stone-100 border border-stone-200 text-stone-500 hover:text-stone-900 hover:bg-stone-200 flex items-center justify-center shrink-0 active:scale-95"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {selectedProductForAdd.isWeighted ? (
                <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3.5">
                  <div className="space-y-1.5">
                    <label className="text-[11px] font-bold uppercase tracking-wider text-stone-600">Modo de Entrada</label>
                    <div className="grid grid-cols-2 gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        className={`h-11 rounded-xl font-bold text-xs ${weightInputMode === 'grams' ? 'border-amber-400 text-stone-950 bg-amber-400' : 'bg-stone-100 border-stone-200 text-stone-700 hover:bg-stone-200'}`}
                        onClick={() => setWeightInputMode('grams')}
                      >
                        Gramas
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        disabled={!selectedProductForAdd.packageWeightGrams || selectedProductForAdd.packageWeightGrams <= 0}
                        className={`h-11 rounded-xl font-bold text-xs ${weightInputMode === 'package' ? 'border-amber-400 text-stone-950 bg-amber-400' : 'bg-stone-100 border-stone-200 text-stone-700 hover:bg-stone-200'}`}
                        onClick={() => setWeightInputMode('package')}
                      >
                        Pacotes ({formatWeightLabel(selectedProductForAdd.packageWeightGrams)})
                      </Button>
                    </div>
                  </div>

                  {weightInputMode === 'grams' ? (
                    <div className="space-y-1.5">
                      <label className="text-[11px] font-bold uppercase tracking-wider text-stone-600">Peso (Gramas)</label>
                      <Input
                        type="number"
                        min="1"
                        step="1"
                        placeholder="Ex: 500"
                        value={addWeightGrams || ''}
                        onChange={(e) => setAddWeightGrams(e.target.value)}
                        className="w-full h-12 text-center text-xl font-black bg-stone-50 text-stone-950 rounded-xl border border-stone-300 focus:bg-white focus:border-amber-400"
                      />
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      <label className="text-[11px] font-bold uppercase tracking-wider text-stone-600">Quantidade de Pacotes</label>
                      <Input
                        type="number"
                        min="1"
                        step="1"
                        placeholder="1"
                        value={addPackageCount || ''}
                        onChange={(e) => setAddPackageCount(e.target.value)}
                        className="w-full h-12 text-center text-xl font-black bg-stone-50 text-stone-950 rounded-xl border border-stone-300 focus:bg-white focus:border-amber-400"
                      />
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <label className="text-[11px] font-bold uppercase tracking-wider text-stone-600">Preço por Kg (R$)</label>
                    <Input
                      type="text"
                      inputMode="numeric"
                      value={addPrice || ''}
                      onChange={(e) => setAddPrice(formatCurrencyInput(e.target.value))}
                      className="w-full h-12 text-center text-xl font-black bg-stone-50 text-stone-950 rounded-xl border border-stone-300 focus:bg-white focus:border-amber-400"
                    />
                  </div>
                </div>
              ) : (
                <div className="flex-1 overflow-y-auto px-4 py-3 space-y-4">
                  {/* Stepper Touch Quantidade */}
                  <div className="space-y-1.5">
                    <label className="text-[11px] font-bold uppercase tracking-wider text-stone-600">Quantidade</label>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        aria-label="Diminuir"
                        onClick={() => adjustAddQuantity(-1)}
                        className="w-13 h-13 rounded-2xl bg-stone-100 border border-stone-200 hover:bg-stone-200 text-stone-800 flex items-center justify-center shrink-0 active:scale-95 transition-transform"
                      >
                        <Minus className="w-5 h-5 text-stone-700" />
                      </button>
                      <Input
                        type="number"
                        placeholder="1"
                        min={priceMode === 'box' || priceMode === 'wholesaleBox' ? "0.5" : "1"}
                        step={priceMode === 'box' || priceMode === 'wholesaleBox' ? "0.5" : "1"}
                        value={addQuantity || ''}
                        onChange={(e) => {
                          const val = e.target.value;
                          setAddQuantity(val);
                          const qty = parseFloat(val);
                          if (!priceModeLocked && !isNaN(qty) && priceMode !== 'box' && priceMode !== 'wholesaleBox' && priceMode !== 'kit') {
                            const nextTier = calculatePrice({ product: selectedProductForAdd, quantity: qty, preferWholesale: isWholesaleCustomer });
                            setAddPrice(Number(nextTier.price || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
                            setPriceMode(nextTier.mode);
                          }
                        }}
                        className="flex-1 h-13 text-center text-2xl font-black bg-stone-50 text-stone-950 rounded-2xl border border-stone-300 focus:bg-white focus:border-amber-400"
                      />
                      <button
                        type="button"
                        aria-label="Aumentar"
                        onClick={() => adjustAddQuantity(1)}
                        className="w-13 h-13 rounded-2xl bg-stone-100 border border-stone-200 hover:bg-stone-200 text-stone-800 flex items-center justify-center shrink-0 active:scale-95 transition-transform"
                      >
                        <Plus className="w-5 h-5 text-stone-700" />
                      </button>
                    </div>
                  </div>

                  {/* Tabela de Preço Touch */}
                  <div className="space-y-1.5">
                    <label className="text-[11px] font-bold uppercase tracking-wider text-stone-600">Tabela de Preço</label>
                    <div className="grid grid-cols-2 gap-2">
                      {selectedProductForAdd.promoActive && selectedProductForAdd.promoPrice > 0 && (
                        <button
                          type="button"
                          onClick={() => selectPriceMode('promo', selectedProductForAdd.promoPrice)}
                          className={`p-2.5 rounded-xl border text-left flex flex-col gap-0.5 transition-all ${
                            priceMode === 'promo'
                              ? 'bg-amber-400 border-amber-400 text-stone-950 shadow-xs font-bold'
                              : 'bg-stone-50 border-stone-200 text-stone-800 hover:bg-stone-100 hover:border-stone-300'
                          }`}
                        >
                          <span className={`text-[10px] font-black uppercase tracking-wide flex items-center gap-1 ${priceMode === 'promo' ? 'text-stone-950' : 'text-amber-700'}`}>
                            <TrendingUp className="w-3 h-3" /> Promocional
                          </span>
                          <span className={`text-base font-black tabular-nums ${priceMode === 'promo' ? 'text-stone-950' : 'text-stone-900'}`}>{formatCurrency(selectedProductForAdd.promoPrice)}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => selectPriceMode('unit', selectedProductForAdd.sellPrice)}
                        className={`p-2.5 rounded-xl border text-left flex flex-col gap-0.5 transition-all ${
                          priceMode === 'unit'
                            ? 'bg-amber-400 border-amber-400 text-stone-950 shadow-xs font-bold'
                            : 'bg-stone-50 border-stone-200 text-stone-800 hover:bg-stone-100 hover:border-stone-300'
                        }`}
                      >
                        <span className={`text-[10px] font-bold uppercase tracking-wide ${priceMode === 'unit' ? 'text-stone-950' : 'text-stone-500'}`}>
                          {priceLabels.retail}
                        </span>
                        <span className={`text-base font-black tabular-nums ${priceMode === 'unit' ? 'text-stone-950' : 'text-stone-900'}`}>{formatCurrency(selectedProductForAdd.sellPrice)}</span>
                      </button>
                      {selectedProductForAdd.wholesalePrice > 0 && (
                        <button
                          type="button"
                          onClick={() => selectPriceMode('wholesale', selectedProductForAdd.wholesalePrice)}
                          className={`p-2.5 rounded-xl border text-left flex flex-col gap-0.5 transition-all ${
                            priceMode === 'wholesale'
                              ? 'bg-amber-400 border-amber-400 text-stone-950 shadow-xs font-bold'
                              : 'bg-stone-50 border-stone-200 text-stone-800 hover:bg-stone-100 hover:border-stone-300'
                          }`}
                        >
                          <span className={`text-[10px] font-bold uppercase tracking-wide ${priceMode === 'wholesale' ? 'text-stone-950' : 'text-blue-700'}`}>
                            {priceLabels.wholesale}{selectedProductForAdd.wholesaleMinQty ? ` (${selectedProductForAdd.wholesaleMinQty}+)` : ''}
                          </span>
                          <span className={`text-base font-black tabular-nums ${priceMode === 'wholesale' ? 'text-stone-950' : 'text-stone-900'}`}>{formatCurrency(selectedProductForAdd.wholesalePrice)}</span>
                        </button>
                      )}
                      {selectedProductForAdd.atacarejoPrice > 0 && (
                        <button
                          type="button"
                          onClick={() => selectPriceMode('atacarejo', selectedProductForAdd.atacarejoPrice)}
                          className={`p-2.5 rounded-xl border text-left flex flex-col gap-0.5 transition-all ${
                            priceMode === 'atacarejo'
                              ? 'bg-amber-400 border-amber-400 text-stone-950 shadow-xs font-bold'
                              : 'bg-stone-50 border-stone-200 text-stone-800 hover:bg-stone-100 hover:border-stone-300'
                          }`}
                        >
                          <span className={`text-[10px] font-bold uppercase tracking-wide ${priceMode === 'atacarejo' ? 'text-stone-950' : 'text-teal-700'}`}>
                            {priceLabels.atacarejo}
                          </span>
                          <span className={`text-base font-black tabular-nums ${priceMode === 'atacarejo' ? 'text-stone-950' : 'text-stone-900'}`}>{formatCurrency(selectedProductForAdd.atacarejoPrice)}</span>
                        </button>
                      )}
                      {selectedProductForAdd.boxPrice > 0 && (
                        <button
                          type="button"
                          onClick={() => selectPriceMode('box', selectedProductForAdd.boxPrice)}
                          className={`p-2.5 rounded-xl border text-left flex flex-col gap-0.5 transition-all ${
                            priceMode === 'box'
                              ? 'bg-amber-400 border-amber-400 text-stone-950 shadow-xs font-bold'
                              : 'bg-stone-50 border-stone-200 text-stone-800 hover:bg-stone-100 hover:border-stone-300'
                          }`}
                        >
                          <span className={`text-[10px] font-bold uppercase tracking-wide ${priceMode === 'box' ? 'text-stone-950' : 'text-emerald-700'}`}>
                            {selectedProductForAdd.boxType === 'caixa' ? 'Caixa' : 'Fardo'} ({selectedProductForAdd.boxQuantity || 1} un)
                          </span>
                          <span className={`text-base font-black tabular-nums ${priceMode === 'box' ? 'text-stone-950' : 'text-stone-900'}`}>{formatCurrency(selectedProductForAdd.boxPrice)}</span>
                        </button>
                      )}
                      {selectedProductForAdd.wholesaleBoxPrice > 0 && (
                        <button
                          type="button"
                          onClick={() => selectPriceMode('wholesaleBox', selectedProductForAdd.wholesaleBoxPrice)}
                          className={`p-2.5 rounded-xl border text-left flex flex-col gap-0.5 transition-all ${
                            priceMode === 'wholesaleBox'
                              ? 'bg-amber-400 border-amber-400 text-stone-950 shadow-xs font-bold'
                              : 'bg-stone-50 border-stone-200 text-stone-800 hover:bg-stone-100 hover:border-stone-300'
                          }`}
                        >
                          <span className={`text-[10px] font-bold uppercase tracking-wide ${priceMode === 'wholesaleBox' ? 'text-stone-950' : 'text-amber-800'}`}>
                            {selectedProductForAdd.boxType === 'caixa' ? 'Caixa' : 'Fardo'} Atac.
                          </span>
                          <span className={`text-base font-black tabular-nums ${priceMode === 'wholesaleBox' ? 'text-stone-950' : 'text-stone-900'}`}>{formatCurrency(selectedProductForAdd.wholesaleBoxPrice)}</span>
                        </button>
                      )}
                      {selectedProductForAdd.kitPrice > 0 && (
                        <button
                          type="button"
                          onClick={() => selectPriceMode('kit', selectedProductForAdd.kitPrice)}
                          className={`p-2.5 rounded-xl border text-left flex flex-col gap-0.5 transition-all ${
                            priceMode === 'kit'
                              ? 'bg-amber-400 border-amber-400 text-stone-950 shadow-xs font-bold'
                              : 'bg-stone-50 border-stone-200 text-stone-800 hover:bg-stone-100 hover:border-stone-300'
                          }`}
                        >
                          <span className={`text-[10px] font-bold uppercase tracking-wide ${priceMode === 'kit' ? 'text-stone-950' : 'text-amber-800'}`}>Kit / Combo</span>
                          <span className={`text-base font-black tabular-nums ${priceMode === 'kit' ? 'text-stone-950' : 'text-stone-900'}`}>{formatCurrency(selectedProductForAdd.kitPrice)}</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Preço Unitário Ajustável */}
                  <div className="space-y-1.5">
                    <label className="text-[11px] font-bold uppercase tracking-wider text-stone-600">
                      Preço Unitário Aplicado (R$)
                    </label>
                    <Input
                      type="text"
                      inputMode="numeric"
                      value={addPrice || ''}
                      onChange={(e) => setAddPrice(formatCurrencyInput(e.target.value))}
                      className="w-full h-11 text-base font-bold bg-white text-stone-900 rounded-xl border border-stone-300 focus:border-amber-400"
                    />
                  </div>
                </div>
              )}

              {/* Rodapé Fixo do Modal com safe area para botões do Android */}
              <div className="p-3.5 bg-stone-50 border-t border-stone-200 shrink-0 space-y-2.5 pb-[max(1rem,calc(env(safe-area-inset-bottom,0px)+0.75rem))]">
                <div className="flex items-center justify-between px-1">
                  <span className="text-xs font-bold text-stone-500 uppercase tracking-wide">Subtotal</span>
                  <span className="text-2xl font-black text-stone-900 tabular-nums">
                    {formatCurrency(activeItemSubtotal)}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    onClick={() => { setSelectedProductForAdd(null); setSearch(''); }}
                    className="h-12 px-4 rounded-xl border-stone-300 text-stone-700 bg-white hover:bg-stone-100 hover:text-stone-900 font-bold"
                  >
                    Cancelar
                  </Button>
                  <Button
                    onClick={confirmAddToCart}
                    className="flex-1 h-12 bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-base rounded-xl shadow-sm flex items-center justify-center gap-2 active:scale-[0.99]"
                  >
                    <Plus className="w-5 h-5" /> Adicionar à Venda
                  </Button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ── ÁREA PRINCIPAL ──
          xl+: 2 colunas — Lista da Venda (principal, larga) + barra
          lateral (Cliente/Entrega/Desconto + Atalhos), igual à referência
          que o usuário trouxe. Abaixo de xl continua 1 coluna só (grade
          de produtos), sem mudança. */}
      <div className="pos-main-panels flex flex-col xl:grid xl:grid-cols-[1fr_320px] gap-4 px-2 sm:px-4 xl:px-6 flex-1 min-h-0 overflow-hidden pb-2 xl:pb-4">


        {/* ── VISÃO MOBILE DO PDV (xl:hidden) ── */}
        <div className="xl:hidden flex-1 flex flex-col min-h-0 overflow-hidden">
          {mobileTab === 'products' ? (
            <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
              {/* Chips de Categorias com rolagem horizontal touch */}
              <div className="shrink-0 flex items-center gap-1.5 overflow-x-auto pb-2.5 pt-0.5 scrollbar-none px-0.5">
                <button
                  type="button"
                  onClick={() => setMobileCategory('all')}
                  className={`shrink-0 px-3.5 py-1.5 rounded-full text-xs font-bold transition-all ${
                    mobileCategory === 'all'
                      ? 'bg-amber-400 text-stone-950 shadow-xs'
                      : 'bg-white border border-stone-200 text-stone-700 hover:bg-stone-50 hover:text-stone-900 shadow-2xs'
                  }`}
                >
                  Todos ({products.length})
                </button>
                {productCategories.map(cat => {
                  const count = products.filter(p => p.category === cat).length;
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setMobileCategory(cat)}
                      className={`shrink-0 px-3.5 py-1.5 rounded-full text-xs font-bold transition-all ${
                        mobileCategory === cat
                          ? 'bg-amber-400 text-stone-950 shadow-xs'
                          : 'bg-white border border-stone-200 text-stone-700 hover:bg-stone-50 hover:text-stone-900 shadow-2xs'
                      }`}
                    >
                      {cat} ({count})
                    </button>
                  );
                })}
              </div>

              {/* Chips de Cervejas Touch no Mobile */}
              <div className="shrink-0 flex items-center gap-1.5 overflow-x-auto pb-2 pt-0 scrollbar-none px-0.5">
                <span className="text-[10px] font-bold text-stone-500 shrink-0 flex items-center gap-1">
                  🍺 Cervejas:
                </span>
                {BEER_TYPE_OPTIONS.map(opt => {
                  const isSelected = posBeerFilter === opt.key;
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => setPosBeerFilter(opt.key)}
                      className={`shrink-0 px-2.5 py-1 rounded-full text-[11px] font-bold transition-all flex items-center gap-1 ${
                        isSelected
                          ? 'bg-amber-400 text-stone-950 font-black shadow-xs ring-1 ring-amber-500'
                          : 'bg-white border border-stone-200 text-stone-700 hover:bg-stone-50 shadow-2xs'
                      }`}
                    >
                      <span>{opt.emoji}</span>
                      <span>{opt.badge}</span>
                    </button>
                  );
                })}
              </div>

              {/* Lista de Produtos Touch */}
              <div className={`flex-1 overflow-y-auto space-y-2 pr-0.5 ${cart.length > 0 ? 'pb-28' : 'pb-6'}`}>
                {mobileDisplayProducts.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-12 text-center bg-white rounded-2xl border border-stone-200 p-6 shadow-xs">
                    <Package className="w-12 h-12 text-stone-400 mb-2" />
                    <p className="text-stone-900 font-bold text-base">Nenhum produto encontrado</p>
                    <p className="text-xs text-stone-500 mt-1">Tente outro termo na busca ou selecione outra categoria</p>
                    {search && (
                      <button
                        type="button"
                        onClick={() => setSearch('')}
                        className="mt-3 px-3.5 py-1.5 rounded-lg bg-stone-100 text-stone-800 border border-stone-200 text-xs font-bold hover:bg-stone-200"
                      >
                        Limpar busca
                      </button>
                    )}
                  </div>
                ) : (
                  mobileDisplayProducts.map(product => {
                    const outOfStock = getEffectiveStock(product) <= 0;
                    const inactive = product.isActive === false;
                    const displayPrice = product.promoActive && product.promoPrice > 0 ? product.promoPrice : product.sellPrice;
                    const lowStock = getEffectiveStock(product) <= Math.max(Number((product as any).minStock) || 0, 3);

                    return (
                      <button
                        key={product.id}
                        type="button"
                        onClick={() => {
                          if (!outOfStock && !inactive) handleSelectProduct(product);
                        }}
                        disabled={outOfStock || inactive}
                        className={`w-full flex items-center gap-3 p-3 rounded-2xl border text-left transition-all ${
                          inactive || outOfStock
                            ? 'bg-stone-100/70 border-stone-200 opacity-50 cursor-not-allowed'
                            : 'bg-white border-stone-200/90 shadow-2xs hover:border-amber-400/80 hover:shadow-xs active:scale-[0.99] active:bg-stone-50'
                        }`}
                      >
                        {product.imageUrl ? (
                          <img src={product.imageUrl} alt="" className="w-12 h-12 rounded-xl object-contain bg-stone-100 border border-stone-200 shrink-0" loading="lazy" />
                        ) : (
                          <div className="w-12 h-12 rounded-xl bg-stone-100 border border-stone-200 flex items-center justify-center shrink-0">
                            <span className="text-[11px] font-black text-amber-800">
                              {product.name.split(' ').slice(0, 2).map(w => w[0]).join('').toUpperCase()}
                            </span>
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <p className="text-sm font-bold text-stone-900 truncate">{product.name}</p>
                            {(() => {
                              const bBadge = getBeerTypeBadge(detectBeerType(product));
                              return bBadge ? (
                                <span className={`shrink-0 px-1.5 py-0.5 rounded text-[9px] font-extrabold border ${bBadge.bgClass} ${bBadge.textClass} ${bBadge.borderClass}`}>
                                  {bBadge.emoji} {bBadge.badge}
                                </span>
                              ) : null;
                            })()}
                            {product.isKit && (
                              <span className="shrink-0 px-1.5 py-0.2 rounded bg-amber-100 text-amber-800 text-[9px] font-black uppercase border border-amber-300">
                                Kit
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                            <span className="text-base font-black text-stone-900 tabular-nums">
                              {formatCurrency(displayPrice)}
                            </span>
                            {product.boxPrice > 0 && (
                              <span className="text-[10px] font-bold text-emerald-800 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">
                                {product.boxType === 'caixa' ? 'Cx' : 'Fardo'}: {formatCurrency(product.boxPrice)}
                              </span>
                            )}
                            {product.wholesalePrice > 0 && (
                              <span className="text-[10px] font-bold text-blue-800 bg-blue-50 px-1.5 py-0.5 rounded border border-blue-200">
                                Atac: {formatCurrency(product.wholesalePrice)}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2 mt-1 text-[11px]">
                            <span className={`font-semibold ${inactive ? 'text-stone-400' : outOfStock ? 'text-rose-600' : lowStock ? 'text-amber-700' : 'text-stone-500'}`}>
                              {inactive ? 'Desativado' : outOfStock ? 'Sem estoque' : product.isKit ? `${getEffectiveStock(product)} kits` : formatStockDisplay(getEffectiveStock(product), product.boxQuantity, product.isWeighted, product.boxType)}
                            </span>
                            {product.code != null && String(product.code) !== '' && (
                              <span className="text-stone-400">· Cód. {product.code}</span>
                            )}
                          </div>
                        </div>
                        {!outOfStock && !inactive && (
                          <div className="w-10 h-10 rounded-xl bg-amber-400 hover:bg-amber-300 text-stone-950 flex items-center justify-center shrink-0 font-black shadow-xs active:scale-95 transition-transform">
                            <Plus className="w-5 h-5" />
                          </div>
                        )}
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          ) : (
            /* TAB VENDA ATUAL NO MOBILE */
            <div className="flex-1 flex flex-col min-h-0 overflow-y-auto space-y-3 pb-[max(2.5rem,calc(env(safe-area-inset-bottom,0px)+2rem))] pr-0.5">
              {cart.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-16 text-center bg-white rounded-2xl border border-stone-200 p-6 shadow-xs">
                  <ShoppingCart className="w-14 h-14 text-stone-300 mb-3" />
                  <p className="text-stone-900 font-bold text-lg">Carrinho vazio</p>
                  <p className="text-xs text-stone-500 mt-1 mb-5">Adicione produtos para iniciar a venda</p>
                  <Button
                    type="button"
                    onClick={() => setMobileTab('products')}
                    className="bg-amber-400 hover:bg-amber-500 text-stone-950 font-bold rounded-xl px-5 h-12 flex items-center gap-2 shadow-xs"
                  >
                    <Search className="w-4 h-4" /> Buscar Produtos
                  </Button>
                </div>
              ) : (
                <>
                  {/* Cabeçalho dos Itens */}
                  <div className="flex items-center justify-between pb-1 px-1">
                    <span className="text-xs font-black uppercase tracking-wider text-stone-600">
                      Itens na Venda ({totalItems} un)
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        if (window.confirm('Limpar todos os itens da venda?')) {
                          setPendingAuthAction({ type: 'cancel' });
                        }
                      }}
                      className="text-xs text-rose-600 hover:text-rose-700 font-semibold hover:underline"
                    >
                      Limpar Carrinho
                    </button>
                  </div>

                  {/* Lista de Itens do Carrinho */}
                  <div className="space-y-2">
                    {cart.map(item => (
                      <div
                        key={item.id || `${item.productId}-${item.price}`}
                        className="bg-white border border-stone-200 rounded-2xl p-3 flex flex-col gap-2 shadow-2xs"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <p className="font-bold text-sm text-stone-900 line-clamp-1">
                              {formatProductDisplay(item.name, item.unit, item.boxQuantity)}
                            </p>
                            <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                              <span className="text-xs text-stone-500 font-medium">
                                {item.isWeighted
                                  ? `${getItemQuantityLabel(item)} x ${formatCurrency(item.price)}/kg`
                                  : `${formatCurrency(item.price)}/un`}
                              </span>
                              {!item.isWeighted && (item.isBox || (item as any).isWholesaleBox) && (
                                <span className="text-[10px] font-bold text-emerald-800 bg-emerald-50 px-1.5 py-0.2 rounded border border-emerald-200">
                                  Fardo: {formatCurrency(item.price * (item.boxQuantity || 1))}
                                </span>
                              )}
                              {!item.isWeighted && item.isAtacarejo && (
                                <Tag tone="info">Atacarejo</Tag>
                              )}
                              {!item.isWeighted && item.isWholesale && (
                                <Tag tone="warning">Atacado</Tag>
                              )}
                            </div>
                          </div>
                          <span className="text-base font-black text-stone-900 tabular-nums shrink-0">
                            {formatCurrency(getItemLineTotal(item))}
                          </span>
                        </div>
                        <div className="flex items-center justify-between pt-1 border-t border-stone-100">
                          <div className="flex items-center gap-1.5 bg-stone-100 rounded-xl p-0.5 border border-stone-200">
                            <button
                              type="button"
                              onClick={() => updateQuantity(item, -1)}
                              className="w-8 h-8 rounded-lg bg-white hover:bg-stone-50 text-stone-700 border border-stone-200/60 shadow-2xs flex items-center justify-center active:scale-95"
                            >
                              <Minus className="w-4 h-4" />
                            </button>
                            <span className="px-3 text-sm font-bold text-stone-900 tabular-nums">
                              {getItemQuantityLabel(item)}
                            </span>
                            <button
                              type="button"
                              onClick={() => updateQuantity(item, 1)}
                              className="w-8 h-8 rounded-lg bg-white hover:bg-stone-50 text-stone-700 border border-stone-200/60 shadow-2xs flex items-center justify-center active:scale-95"
                            >
                              <Plus className="w-4 h-4" />
                            </button>
                          </div>
                          <button
                            type="button"
                            onClick={() => removeFromCart(item)}
                            className="w-8 h-8 rounded-lg text-stone-400 hover:text-rose-600 hover:bg-rose-50 flex items-center justify-center transition-colors"
                            title="Remover item"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Cliente / Entrega / Desconto em Acordeões Touch */}
                  <div className="space-y-2 pt-1">
                    {/* Cliente */}
                    <div className="rounded-2xl border border-stone-200 bg-white overflow-hidden shadow-2xs">
                      <button
                        type="button"
                        onClick={() => setIsClienteSectionOpen(v => !v)}
                        className="w-full flex items-center justify-between p-3.5 text-left hover:bg-stone-50 transition-colors"
                      >
                        <div className="flex items-center gap-2">
                          <User className="w-4 h-4 text-stone-500" />
                          <span className="text-xs font-bold text-stone-800 uppercase tracking-wider">Cliente</span>
                          {customerName && (
                            <span className="text-xs font-semibold text-amber-700 truncate max-w-[150px]">
                              {customerName}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1">
                          {selectedCustomer && (
                            <span className="text-[10px] font-bold bg-amber-400 text-stone-950 px-1.5 py-0.2 rounded shadow-2xs">Cadastrado</span>
                          )}
                          {isClienteSectionOpen ? <ChevronUp className="w-4 h-4 text-stone-400" /> : <ChevronDown className="w-4 h-4 text-stone-400" />}
                        </div>
                      </button>
                      {isClienteSectionOpen && (
                        <div className="p-3 border-t border-stone-200 space-y-2 bg-stone-50/70">
                          <div className="relative">
                            <Input
                              type="text"
                              value={customerName}
                              onChange={(e) => {
                                setCustomerName(e.target.value);
                                if (selectedCustomer) setSelectedCustomer('');
                                setShowCustomerDropdown(true);
                              }}
                              onFocus={() => setShowCustomerDropdown(true)}
                              onBlur={() => setTimeout(() => setShowCustomerDropdown(false), 200)}
                              placeholder="Buscar cliente cadastrado..."
                              className="h-11 bg-white text-stone-900 border border-stone-300 rounded-xl text-sm focus:border-amber-400"
                            />
                            {selectedCustomer && (
                              <button
                                type="button"
                                onClick={() => { setSelectedCustomer(''); setCustomerName(''); }}
                                className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-amber-700 font-bold hover:underline"
                              >
                                Limpar
                              </button>
                            )}
                          </div>
                          {showCustomerDropdown && filteredCustomers.length > 0 && (
                            <div className="bg-white rounded-xl shadow-xl border border-stone-200 overflow-hidden max-h-48 overflow-y-auto">
                              {filteredCustomers.map(c => (
                                <button
                                  key={c.id}
                                  type="button"
                                  onClick={() => handleSelectRegisteredCustomer(c)}
                                  className="w-full px-3 py-2 text-left hover:bg-stone-50 flex items-center justify-between border-b border-stone-100 text-stone-900"
                                >
                                  <div>
                                    <p className="font-bold text-xs">{c.name}</p>
                                    {c.phone && <p className="text-[11px] text-stone-500">{c.phone}</p>}
                                  </div>
                                  {c.credit && c.credit > 0 ? (
                                    <span className="text-[10px] font-bold text-emerald-700">Crédito: {formatCurrency(c.credit)}</span>
                                  ) : null}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Entrega */}
                    <div className="rounded-2xl border border-stone-200 bg-white overflow-hidden shadow-2xs">
                      <button
                        type="button"
                        onClick={() => setIsEntregaSectionOpen(v => !v)}
                        className="w-full flex items-center justify-between p-3.5 text-left hover:bg-stone-50 transition-colors"
                      >
                        <div className="flex items-center gap-2">
                          <Truck className="w-4 h-4 text-stone-500" />
                          <span className="text-xs font-bold text-stone-800 uppercase tracking-wider">Entrega</span>
                          {parseCurrency(deliveryFee) > 0 && (
                            <span className="text-xs font-bold text-amber-700">+{formatCurrency(parseCurrency(deliveryFee))}</span>
                          )}
                        </div>
                        {isEntregaSectionOpen ? <ChevronUp className="w-4 h-4 text-stone-400" /> : <ChevronDown className="w-4 h-4 text-stone-400" />}
                      </button>
                      {isEntregaSectionOpen && (
                        <div className="p-3 border-t border-stone-200 space-y-2 bg-stone-50/70">
                          <div>
                            <label className="text-[10px] font-bold text-stone-600 uppercase">Endereço</label>
                            <Input
                              type="text"
                              value={deliveryAddress}
                              onChange={(e) => setDeliveryAddress(e.target.value)}
                              placeholder="Rua, número, bairro..."
                              className="h-10 bg-white text-stone-900 border border-stone-300 rounded-xl text-sm mt-1 focus:border-amber-400"
                            />
                          </div>
                          <div>
                            <label className="text-[10px] font-bold text-stone-600 uppercase">Taxa de Entrega (R$)</label>
                            <Input
                              type="text"
                              inputMode="numeric"
                              value={deliveryFee || ''}
                              onChange={(e) => setDeliveryFee(formatCurrencyInput(e.target.value))}
                              placeholder="0,00"
                              className="h-10 bg-white text-stone-900 border border-stone-300 rounded-xl text-sm mt-1 focus:border-amber-400"
                            />
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Desconto */}
                    <div className="rounded-2xl border border-stone-200 bg-white overflow-hidden shadow-2xs">
                      <button
                        type="button"
                        onClick={() => setIsDescontoSectionOpen(v => !v)}
                        className="w-full flex items-center justify-between p-3.5 text-left hover:bg-stone-50 transition-colors"
                      >
                        <div className="flex items-center gap-2">
                          <Percent className="w-4 h-4 text-stone-500" />
                          <span className="text-xs font-bold text-stone-800 uppercase tracking-wider">Desconto</span>
                          {parseCurrency(discount) > 0 && (
                            <span className="text-xs font-bold text-amber-700">-{formatCurrency(parseCurrency(discount))}</span>
                          )}
                        </div>
                        {isDescontoSectionOpen ? <ChevronUp className="w-4 h-4 text-stone-400" /> : <ChevronDown className="w-4 h-4 text-stone-400" />}
                      </button>
                      {isDescontoSectionOpen && (
                        <div className="p-3 border-t border-stone-200 space-y-2 bg-stone-50/70">
                          <div>
                            <label className="text-[10px] font-bold text-stone-600 uppercase">Valor do Desconto (R$)</label>
                            <Input
                              type="text"
                              inputMode="numeric"
                              value={discount || ''}
                              onChange={(e) => setDiscount(formatCurrencyInput(e.target.value))}
                              placeholder="0,00"
                              className="h-10 bg-white text-stone-900 border border-stone-300 rounded-xl text-sm mt-1 focus:border-amber-400"
                            />
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Cascos + Observação */}
                    {renderBottlesPanel('light')}
                  </div>

                  {/* Resumo Financeiro */}
                  <div className="rounded-2xl border border-stone-200 bg-white p-4 space-y-2 shadow-2xs">
                    <div className="flex justify-between text-xs text-stone-600">
                      <span>Subtotal ({totalItems} un):</span>
                      <span className="font-bold tabular-nums text-stone-900">{formatCurrency(cartItemsSubtotal)}</span>
                    </div>
                    {parseCurrency(discount) > 0 && (
                      <div className="flex justify-between text-xs text-amber-700 font-semibold">
                        <span>Desconto:</span>
                        <span className="tabular-nums">-{formatCurrency(parseCurrency(discount))}</span>
                      </div>
                    )}
                    {parseCurrency(deliveryFee) > 0 && (
                      <div className="flex justify-between text-xs text-stone-600">
                        <span>Taxa de Entrega:</span>
                        <span className="tabular-nums text-stone-900 font-semibold">+{formatCurrency(parseCurrency(deliveryFee))}</span>
                      </div>
                    )}
                    {cardFee > 0 && (
                      <div className="flex justify-between text-xs text-stone-600">
                        <span>Taxa Cartão (Cliente):</span>
                        <span className="tabular-nums text-stone-900 font-semibold">+{formatCurrency(cardFee)}</span>
                      </div>
                    )}
                    {cardMachineFee > 0 && (
                      <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2 space-y-1 text-xs">
                        <div className="flex justify-between text-stone-600">
                          <span>Taxa Ton ({activeCardRateInfo.brandLabel}{hasParceladoSelected ? ` ${cardInstallments}x` : ''} · {activeCardRateInfo.val.toFixed(2).replace('.', ',')}%):</span>
                          <span className="tabular-nums font-bold text-red-600">−{formatCurrency(cardMachineFee)}</span>
                        </div>
                        <div className="flex justify-between items-center text-emerald-900 font-black">
                          <span>Recebe da máquina (líquido):</span>
                          <span className="tabular-nums text-emerald-700 text-sm">{formatCurrency(netFromMachine)}</span>
                        </div>
                      </div>
                    )}
                    {usedCredit > 0 && (
                      <div className="flex justify-between text-xs text-emerald-700 font-semibold">
                        <span>Crédito Utilizado:</span>
                        <span className="tabular-nums">-{formatCurrency(usedCredit)}</span>
                      </div>
                    )}
                    <div className="pt-2.5 border-t border-stone-200 flex items-center justify-between">
                      <span className="text-sm font-black text-stone-800 uppercase tracking-wide">Total a Pagar:</span>
                      <span className="text-2xl font-black text-stone-950 tabular-nums">
                        {formatCurrency(orderPreviouslyPaid > 0 ? totalToPay : total)}
                      </span>
                    </div>
                  </div>

                  {/* Botões de Ação Final */}
                  <div className="grid grid-cols-2 gap-2.5 pt-1 pb-[max(1rem,calc(env(safe-area-inset-bottom,0px)+0.75rem))]">
                    <Button
                      type="button"
                      disabled={cart.length === 0}
                      onClick={() => setIsSaveOrderPayOpen(true)}
                      className="h-13 bg-slate-800 hover:bg-slate-900 active:bg-slate-950 text-white font-bold text-sm rounded-xl shadow-xs transition-colors flex items-center justify-center"
                    >
                      Salvar Pedido
                    </Button>
                    <Button
                      type="button"
                      disabled={cart.length === 0 || isCheckoutProcessing}
                      onClick={() => setIsPaymentModalOpen(true)}
                      className="h-13 bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white font-black text-sm rounded-xl shadow-md flex items-center justify-center gap-1 active:scale-[0.99] transition-all"
                    >
                      {isCheckoutProcessing ? 'Processando…' : tradeFromSaleId ? 'Concluir Troca' : 'Finalizar Venda'}
                    </Button>
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        {/* COLUNA PRINCIPAL (xl+): Lista da Venda — Cliente/Entrega/
            Desconto saíram daqui, agora moram na barra lateral própria
            logo abaixo. */}
        <div className="pos-sale-panel hidden xl:flex xl:min-w-0 flex-col bg-blue-900 border border-blue-700 rounded-xl shadow-sm overflow-hidden">


          {/* Cabeçalho do painel */}
          <div className="pos-sale-head shrink-0">
            <h2>Lista da venda</h2>
            <span className="pos-count">{cart.length} {cart.length === 1 ? 'item' : 'itens'} · {totalItems} un.</span>
          </div>

          {/* Banner modo troca */}
          {tradeFromSaleId && (
            <div className="shrink-0 mx-3 mt-3 p-3 bg-amber-500/10 border border-amber-500/40 rounded-xl">
              <div className="flex items-center justify-between mb-1">
                <span className="text-xs font-black text-amber-300 uppercase tracking-wide">⟳ Modo Troca</span>
                <button onClick={() => navigate('/painel/vendas')} className="text-[10px] font-bold text-amber-300 hover:underline">Cancelar</button>
              </div>
              <div className="flex gap-4 text-xs">
                <span className="text-amber-200">Original: <strong className="text-amber-100">{formatCurrency(tradeOriginalTotal)}</strong></span>
                <span className="text-amber-200">Nova: <strong className="text-amber-100">{formatCurrency(total)}</strong></span>
                {Math.abs(roundCurrency(total - tradeOriginalTotal)) >= 0.01 && (
                  <span className={`font-black ${total > tradeOriginalTotal ? 'text-red-400' : 'text-green-400'}`}>
                    {total > tradeOriginalTotal ? '▲' : '▼'} {formatCurrency(Math.abs(roundCurrency(total - tradeOriginalTotal)))}
                  </span>
                )}
              </div>
            </div>
          )}

          {/* Cabeçalho tabela carrinho */}
          <div className="pos-cart-head shrink-0 grid grid-cols-[2.5rem_9.5rem_1fr_7.5rem_2.75rem] gap-3">
            <span>#</span>
            <span>Qtd</span>
            <span>Produto</span>
            <span className="text-right">Total</span>
            <span></span>
          </div>

          {/* Itens do carrinho */}
          <div className="flex-1 overflow-y-auto min-h-0">
            <AnimatePresence>
              {cart.length === 0 ? (
                <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}
                  className="pos-empty-state">
                  {/* Estado vazio numa linha só — a versão anterior (ícone
                      grande + 2 linhas de texto + dicas F2/F8, que já
                      aparecem na barra de atalhos no rodapé da tela) não
                      cabia em telas de altura reduzida com a faixa
                      compacta de preço/quantidade aberta (o espaço
                      disponível pode cair a ~40px nesse cenário). Mantido
                      como uma linha só, só com um pouco mais de destaque
                      visual (ícone num círculo) pra não ficar tão nu. */}
                  <div className="pos-empty-icon"><ShoppingCart className="w-8 h-8" /></div>
                  <p className="pos-empty-title">Venda nova</p>
                  <p className="pos-empty-sub">Bipe o código de barras ou digite o nome do produto (F2)</p>
                </motion.div>
              ) : (
                cart.map((item, idx) => (
                  <motion.div
                    key={item.id || `${item.productId}-${item.price}`}
                    layout
                    initial={{ opacity: 0, x: -8 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, scale: 0.95 }}
                    data-cart-item="true"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Delete' || e.key === 'Backspace') removeFromCart(item);
                      else if (e.key === 'ArrowDown') { e.preventDefault(); (e.currentTarget.nextElementSibling as HTMLElement)?.focus(); }
                      else if (e.key === 'ArrowUp') { e.preventDefault(); const prev = e.currentTarget.previousElementSibling as HTMLElement; if (prev) prev.focus(); else document.getElementById('pos-search-input')?.focus(); }
                    }}
                    className="pos-cart-row grid grid-cols-[2.5rem_9.5rem_1fr_7.5rem_2.75rem] gap-3 items-center focus:outline-none"
                  >
                    <span className="pos-line-index">{idx + 1}</span>
                    <div className="pos-qty-stepper is-compact">
                      <button type="button" aria-label="Diminuir" onClick={() => updateQuantity(item, -1)}><Minus className="w-4 h-4" /></button>
                      <span className={`pos-qty-value ${item.isWeighted ? 'is-weight' : ''}`}>{getItemQuantityLabel(item)}</span>
                      <button type="button" aria-label="Aumentar" onClick={() => updateQuantity(item, 1)}><Plus className="w-4 h-4" /></button>
                    </div>
                    <div className="min-w-0">
                      <p className="pos-line-name">{formatProductDisplay(item.name, item.unit, item.boxQuantity)}</p>
                      <p className="pos-line-meta">
                        <span>{formatCurrency(item.price)}/un</span>
                        {(item.isBox || (item as any).isWholesaleBox) && (item.boxQuantity || 1) > 1 && (
                          <span className="text-green-300 font-semibold pl-1 border-l border-blue-700/50">
                            Fardo: {formatCurrency(item.price * (item.boxQuantity || 1))}
                          </span>
                        )}
                        {item.isAtacarejo && (
                          <Tag tone="info">{priceLabels.atacarejo}</Tag>
                        )}
                        {item.isWholesale && (
                          <Tag tone="warning">{priceLabels.wholesale}</Tag>
                        )}
                      </p>
                    </div>
                    <p className="pos-line-total">{formatCurrency(getItemLineTotal(item))}</p>
                    <button
                      type="button"
                      aria-label={`Remover ${item.name}`}
                      className="pos-line-remove"
                      onClick={() => removeFromCart(item)}
                    ><Trash2 className="w-4 h-4" /></button>
                  </motion.div>
                ))
              )}
            </AnimatePresence>
          </div>
        </div>

        {/* BARRA LATERAL (xl+): Cliente/Entrega/Desconto + Atalhos —
            antes ficavam dentro do próprio card da Lista da Venda e numa
            faixa preta no rodapé da tela; agora moram na coluna lateral
            própria, igual à referência que o usuário trouxe. */}
        <div className={`pos-side-panel hidden xl:flex xl:min-w-0 flex-col bg-blue-900 border border-blue-700 rounded-xl shadow-sm ${isClienteSectionOpen && showCustomerDropdown && filteredCustomers.length > 0 ? 'overflow-visible' : 'overflow-hidden'}`}>

          {/* Cliente / Entrega / Desconto — 3 seções próprias (cada uma
              expande/recolhe sozinha), em vez de um acordeão único
              combinando as três. Mesmos campos/handlers de sempre, só
              reorganizados. */}
          <div className="pos-side-sections shrink-0">

            {/* Cliente */}
            <div className="pos-side-card">
              <button className={`pos-side-toggle w-full flex items-center justify-between ${customerName ? 'bg-amber-500/10 border-amber-400 hover:bg-amber-500/15' : 'bg-blue-950 border-blue-700 hover:bg-blue-800'}`}
                onClick={() => setIsClienteSectionOpen(v => !v)}>
                <div className="flex items-center gap-2 min-w-0">
                  <User className={`w-3.5 h-3.5 shrink-0 ${customerName ? 'text-amber-300' : 'text-blue-400'}`} />
                  <span className={`text-sm font-semibold ${customerName ? 'text-amber-300' : 'text-blue-200'}`}>Cliente<small className="pos-section-value">{customerName || 'Consumidor final'}</small></span>
                  {customerName && <span className="text-sm font-bold text-amber-200 truncate">— {customerName}</span>}
                </div>
                {isClienteSectionOpen
                  ? <ChevronDown className={`w-4 h-4 shrink-0 ${customerName ? 'text-amber-300' : 'text-blue-400'}`} />
                  : <ChevronUp className={`w-4 h-4 shrink-0 ${customerName ? 'text-amber-300' : 'text-blue-400'}`} />}
              </button>
              <AnimatePresence initial={false}>
                {isClienteSectionOpen && (
                  <motion.div initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1, transitionEnd: { overflow: 'visible' } }}
                    exit={{ height: 0, opacity: 0, overflow: 'hidden' }}
                    transition={{ duration: 0.18 }} className="overflow-hidden">
                    <div className="px-4 pb-3 pt-2 bg-blue-900 border-t border-blue-800">
                      <div className="relative">
                        <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
                        <Input type="text"
                          className={`w-full h-8 pl-8 text-sm rounded-lg border-blue-700 ${selectedCustomer ? 'border-amber-400 bg-amber-50 font-bold' : ''}`}
                          value={customerName || ''}
                          onChange={(e) => { setCustomerName(e.target.value); if (selectedCustomer) setSelectedCustomer(''); setShowCustomerDropdown(true); }}
                          onFocus={() => setShowCustomerDropdown(true)}
                          onBlur={() => setTimeout(() => setShowCustomerDropdown(false), 200)}
                          placeholder="Buscar cliente..." />
                        {selectedCustomer && <CheckCircle2 size={13} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-mr-red" />}
                        <AnimatePresence>
                          {showCustomerDropdown && filteredCustomers.length > 0 && (
                            <motion.div initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
                              className="pos-customer-dropdown absolute z-[60] left-0 right-0 top-full mt-1 bg-white rounded-xl shadow-2xl border border-gray-100 overflow-hidden max-h-40 overflow-y-auto">
                              {filteredCustomers.map(c => (
                                <button key={c.id} onClick={() => handleSelectRegisteredCustomer(c)}
                                  className="w-full px-3 py-2 text-left hover:bg-mr-red/5 flex items-center gap-2 text-xs border-b border-gray-50 last:border-0">
                                  <div className="w-6 h-6 rounded-full bg-mr-red/10 flex items-center justify-center shrink-0 text-[9px] font-bold text-mr-red">
                                    {c.name.trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase()}
                                  </div>
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-1.5 min-w-0">
                                      <p className="font-bold text-gray-800 truncate text-xs">{c.name}</p>
                                      {c.isWholesale && (
                                        <Tag tone="warning" className="shrink-0">ATACADO</Tag>
                                      )}
                                    </div>
                                    {c.phone && <p className="text-gray-400 text-[10px]">{c.phone}</p>}
                                  </div>
                                </button>
                              ))}
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
              {renderCustomerCredit('side')}
            </div>

            {/* Entrega */}
            <div className="pos-side-card">
              <button className={`pos-side-toggle w-full flex items-center justify-between ${parseCurrency(deliveryFee) > 0 ? 'bg-amber-500/10 border-amber-400 hover:bg-amber-500/15' : 'bg-blue-950 border-blue-700 hover:bg-blue-800'}`}
                onClick={() => setIsEntregaSectionOpen(v => !v)}>
                <div className="flex items-center gap-2 min-w-0">
                  <Truck className={`w-3.5 h-3.5 shrink-0 ${parseCurrency(deliveryFee) > 0 ? 'text-amber-300' : 'text-blue-400'}`} />
                  <span className={`text-sm font-semibold ${parseCurrency(deliveryFee) > 0 ? 'text-amber-300' : 'text-blue-200'}`}>Entrega<small className="pos-section-value">{deliveryAddress.trim() ? deliveryAddress : 'Retirada no balcão'}</small></span>
                </div>
                <div className="flex items-center gap-2 shrink-0 ml-2">
                  {parseCurrency(deliveryFee) > 0 && (
                    <span className="text-xs font-bold text-amber-200">+{formatCurrency(parseCurrency(deliveryFee))}</span>
                  )}
                  {isEntregaSectionOpen
                    ? <ChevronDown className={`w-4 h-4 shrink-0 ${parseCurrency(deliveryFee) > 0 ? 'text-amber-300' : 'text-blue-400'}`} />
                    : <ChevronUp className={`w-4 h-4 shrink-0 ${parseCurrency(deliveryFee) > 0 ? 'text-amber-300' : 'text-blue-400'}`} />}
                </div>
              </button>
              <AnimatePresence initial={false}>
                {isEntregaSectionOpen && (
                  <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.18 }} className="overflow-hidden">
                    <div className="px-4 pb-3 pt-2 space-y-2 bg-blue-900 border-t border-blue-800">
                      <div className="space-y-1">
                        <Label className="text-[10px] mb-0.5 text-blue-300">Endereço de Entrega</Label>
                        <Input type="text" className="h-8 text-sm rounded-lg border-blue-700"
                          value={deliveryAddress} onChange={(e) => setDeliveryAddress(e.target.value)} placeholder="Rua, número, bairro..." />
                      </div>
                      <div>
                        <Label className="text-[10px] mb-0.5 text-blue-300">Entrega (R$)</Label>
                        <Input id="pos-delivery-input" type="text" inputMode="numeric" className="h-8 text-sm rounded-lg border-blue-700"
                          value={deliveryFee || ''} onChange={(e) => setDeliveryFee(formatCurrencyInput(e.target.value))} placeholder="0,00" />
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* Desconto */}
            <div className="pos-side-card">
              <button className={`pos-side-toggle w-full flex items-center justify-between ${parseCurrency(discount) > 0 ? 'bg-amber-500/10 border-amber-400 hover:bg-amber-500/15' : 'bg-blue-950 border-blue-700 hover:bg-blue-800'}`}
                onClick={() => setIsDescontoSectionOpen(v => !v)}>
                <div className="flex items-center gap-2 min-w-0">
                  <Percent className={`w-3.5 h-3.5 shrink-0 ${parseCurrency(discount) > 0 ? 'text-amber-300' : 'text-blue-400'}`} />
                  <span className={`text-sm font-semibold ${parseCurrency(discount) > 0 ? 'text-amber-300' : 'text-blue-200'}`}>Desconto<small className="pos-section-value">{formatCurrency(parseCurrency(discount) || 0)}</small></span>
                </div>
                <div className="flex items-center gap-2 shrink-0 ml-2">
                  {parseCurrency(discount) > 0 && (
                    <span className="text-xs font-bold text-amber-200">-{formatCurrency(parseCurrency(discount))}</span>
                  )}
                  <span className="text-[10px] font-bold bg-amber-500/20 text-amber-300 px-1.5 py-0.5 rounded">Ctrl+D</span>
                  {isDescontoSectionOpen
                    ? <ChevronDown className={`w-4 h-4 shrink-0 ${parseCurrency(discount) > 0 ? 'text-amber-300' : 'text-blue-400'}`} />
                    : <ChevronUp className={`w-4 h-4 shrink-0 ${parseCurrency(discount) > 0 ? 'text-amber-300' : 'text-blue-400'}`} />}
                </div>
              </button>
              <AnimatePresence initial={false}>
                {isDescontoSectionOpen && (
                  <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.18 }} className="overflow-hidden">
                    <div className="px-4 pb-3 pt-2 space-y-2 bg-blue-900 border-t border-blue-800">
                      <div>
                        <Label className="text-[10px] mb-0.5 text-blue-300">Desconto (R$)</Label>
                        <Input id="pos-discount-input" type="text" inputMode="numeric" className="h-8 text-sm rounded-lg border-blue-700"
                          value={discount || ''} onChange={(e) => setDiscount(formatCurrencyInput(e.target.value))} placeholder="0,00" />
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* Cascos + Observação */}
            {renderBottlesPanel('dark')}
          </div>

          {/* Atalhos — antes era uma faixa preta no rodapé da tela
              (hidden xl:flex, só desktop); migrou pra dentro da barra
              lateral. Mesmas teclas de sempre, nenhum handler novo. */}
          <div className="pos-shortcuts-card shrink-0">
            <div className="flex items-center gap-1.5 mb-2">
              <Keyboard className="w-3 h-3 text-blue-400" />
              <p className="text-[10px] font-black uppercase tracking-wide text-blue-400">Atalhos</p>
            </div>
            <div className="pos-shortcuts">
              <div className="flex items-center gap-2">
                <kbd className="text-[10px] bg-blue-950 border border-blue-600 text-amber-300 px-1.5 py-0.5 rounded font-semibold shrink-0 w-12 text-center">F2</kbd>
                <span className="text-xs text-blue-200">Buscar</span>
              </div>
              <div className="flex items-center gap-2">
                <kbd className="text-[10px] bg-blue-950 border border-blue-600 text-amber-300 px-1.5 py-0.5 rounded font-semibold shrink-0 w-12 text-center">F7</kbd>
                <span className="text-xs text-blue-200">Salvar Pedido</span>
              </div>
              <div className="flex items-center gap-2">
                <kbd className="text-[10px] bg-blue-950 border border-blue-600 text-amber-300 px-1.5 py-0.5 rounded font-semibold shrink-0 w-12 text-center">F8</kbd>
                <span className="text-xs text-blue-200">Finalizar Venda</span>
              </div>
              <div className="flex items-center gap-2">
                <kbd className="text-[10px] bg-blue-950 border border-blue-600 text-amber-300 px-1.5 py-0.5 rounded font-semibold shrink-0 w-12 text-center">F9</kbd>
                <span className="text-xs text-blue-200">Cancelar Venda</span>
              </div>
              <div className="flex items-center gap-2">
                <kbd className="text-[10px] bg-blue-950 border border-blue-600 text-amber-300 px-1.5 py-0.5 rounded font-semibold shrink-0 w-12 text-center">F6</kbd>
                <span className="text-xs text-blue-200">Pedidos</span>
              </div>
              <div className="flex items-center gap-2">
                <kbd className="text-[10px] bg-blue-950 border border-blue-600 text-amber-300 px-1.5 py-0.5 rounded font-semibold shrink-0 w-12 text-center">Ctrl+D</kbd>
                <span className="text-xs text-blue-200">Desconto</span>
              </div>
              <div className="flex items-center gap-2">
                <kbd className="text-[10px] bg-blue-950 border border-blue-600 text-amber-300 px-1.5 py-0.5 rounded font-semibold shrink-0 w-12 text-center">Del</kbd>
                <span className="text-xs text-blue-200">Remover item</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* ── RODAPÉ FINANCEIRO: resumo | pagamentos | finalização ──
          Redesign visual: mesmo conteúdo/handlers de "Total + botões de
          ação" que antes ficava dentro da coluna direita, só relocado pra
          uma faixa própria abaixo das duas colunas. Estilo interno
          (cards de pagamento, cores dos botões) ainda não mudou — isso é
          a Fase 4 (Refinar pagamentos e CTA). */}
      <div className="pos-financial-footer hidden xl:grid shrink-0">
        {/* Resumo */}
        <div>
          {orderPreviouslyPaid > 0 && (
            <div className="flex items-center justify-between mb-2 px-3 py-1.5 rounded-lg bg-amber-500/10 border border-amber-500/30">
              <span className="text-[11px] font-bold text-blue-300">Pedido {formatCurrency(total)}</span>
              <span className="text-xs font-bold text-green-300">
                ✓ Pago: {formatCurrency(orderPreviouslyPaid)}
                {orderPreviousPaymentsLabel && <span className="font-semibold text-green-400"> ({orderPreviousPaymentsLabel})</span>}
              </span>
            </div>
          )}
          {orderPreviouslyPaid > 0 && (
            <div className="text-[11px] text-amber-300 font-bold uppercase tracking-wide leading-none mb-1.5">
              Restante a cobrar
            </div>
          )}
          {/* Sprint Visual 5: mesmos 3 valores de sempre (itens/subtotal/
              total), só reorganizados em blocos — regra de quando
              mostrar Subtotal é a mesma de antes, não mudou. */}
          <div className={`pos-fin-stats grid gap-2 ${Math.abs(cartItemsSubtotal - footerTotal) > 0.01 ? 'grid-cols-3' : 'grid-cols-2'}`}>
            <div className="pos-fin-stat min-w-0">
              <p className="text-[9px] font-semibold text-blue-300 uppercase tracking-wide leading-none mb-1">Itens</p>
              <p className="text-lg font-bold text-white tabular-nums leading-none truncate">{totalItems}</p>
            </div>
            {Math.abs(cartItemsSubtotal - footerTotal) > 0.01 && (
              <div className="pos-fin-stat min-w-0">
                <p className="text-[9px] font-semibold text-blue-300 uppercase tracking-wide leading-none mb-1">Subtotal</p>
                <p className="text-lg font-bold text-white tabular-nums leading-none truncate">{formatCurrency(cartItemsSubtotal)}</p>
              </div>
            )}
            <div className="pos-fin-stat is-total min-w-0">
              <p className="text-[9px] font-semibold text-amber-300 uppercase tracking-wide leading-none mb-1">Total</p>
              <p className="text-2xl font-bold text-white tabular-nums leading-none truncate">
                {formatCurrency(footerTotal)}
              </p>
              {bottleDepositDue > 0 && (
                <p className="text-[10px] font-semibold text-amber-200 tabular-nums leading-none mt-1 truncate">+ Caução {formatCurrency(bottleDepositDue)}</p>
              )}
            </div>
          </div>
        </div>

        {/* Pagamentos */}
        <div className="pos-fin-quickpay">
          {renderQuickPayButtons()}
        </div>

        {/* Finalização */}
        <div className="flex gap-2">
          <Button
            className="pos-save-secondary h-11 px-4 text-sm font-bold rounded-xl bg-slate-800 hover:bg-slate-700 active:bg-slate-900 text-white shrink-0"
            disabled={cart.length === 0}
            onClick={() => setIsSaveOrderPayOpen(true)}
          >
            Salvar Pedido <span className="ml-1 text-[9px] bg-black/20 px-1 py-0.5 rounded">F7</span>
          </Button>
          <Button
            className={`pos-finalize flex-1 h-11 text-sm font-bold rounded-xl transition-all ${paymentMethod === 'Pagar Depois' ? 'bg-orange-500 hover:bg-orange-600 text-white'
              : !currentRegister ? 'bg-blue-800 text-blue-400 cursor-not-allowed'
                : tradeFromSaleId ? 'bg-amber-600 hover:bg-amber-700 text-white'
                  : 'bg-emerald-600 hover:bg-emerald-700 text-white'
              }`}
            disabled={cart.length === 0 || isCheckoutProcessing}
            onClick={() => setIsPaymentModalOpen(true)}
          >
            <span className="flex flex-col items-center leading-tight">
              <span>
                {isCheckoutProcessing ? 'Processando…' : tradeFromSaleId ? 'Concluir Troca' : 'Finalizar Venda'}
                {!isCheckoutProcessing && <span className="text-[9px] bg-white/20 px-1.5 py-0.5 rounded ml-1">F8</span>}
              </span>
              {!currentRegister && paymentMethod !== 'Pagar Depois' && <span className="text-[9px] font-normal opacity-60">Caixa Fechado</span>}
            </span>
          </Button>
        </div>
      </div>

      {/* Mobile: botão flutuante do carrinho — md:left-64 evita ficar por
          cima da sidebar (visível a partir de md/768px, `hidden md:flex`
          em Sidebar.tsx), já que esse botão continua "mobile" até xl
          (1280px) — faixa 768-1279px tinha os dois se sobrepondo. */}
      {/* Mobile: Barra de Resumo Flutuante quando na aba Buscar e com itens no carrinho */}
      {mobileTab === 'products' && cart.length > 0 && (
        <div className="xl:hidden fixed bottom-[max(0.75rem,calc(env(safe-area-inset-bottom,0px)+0.5rem))] left-2.5 right-2.5 z-40">
          <button
            type="button"
            onClick={() => setMobileTab('cart')}
            className="pos-floating-cart-bar w-full rounded-2xl p-3 flex items-center justify-between active:scale-[0.99] transition-all cursor-pointer"
          >
            <div className="flex items-center gap-3">
              <div className="relative flex items-center justify-center w-11 h-11 rounded-xl bg-amber-400 text-zinc-950 shrink-0 font-bold shadow-xs">
                <ShoppingCart className="w-5 h-5 text-zinc-950" />
                <span className="absolute -top-1.5 -right-1.5 bg-emerald-500 text-white text-[10px] font-black w-5 h-5 rounded-full flex items-center justify-center border-2 border-zinc-900">
                  {totalItems}
                </span>
              </div>
              <div className="text-left min-w-0">
                <p className="pos-floating-title text-[11px] font-black uppercase tracking-wider leading-tight">
                  Venda em andamento
                </p>
                <p className="pos-floating-subtitle text-xs truncate font-semibold">
                  {cart.length} {cart.length === 1 ? 'item' : 'itens'}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2.5 shrink-0">
              <span className="flex flex-col items-end leading-tight">
                <span className="pos-floating-total font-black text-lg tabular-nums tracking-tight">
                  {formatCurrency(footerTotal)}
                </span>
                {bottleDepositDue > 0 && (
                  <span className="pos-floating-subtitle text-[10px] font-semibold tabular-nums">+ Caução {formatCurrency(bottleDepositDue)}</span>
                )}
              </span>
              <span className="pos-floating-btn px-3 py-2 rounded-xl text-xs font-black flex items-center gap-1.5 shadow-sm active:scale-95 transition-transform">
                Ver Venda <ArrowRight className="w-3.5 h-3.5" />
              </span>
            </div>
          </button>
        </div>
      )}


      {/* Alert Modal */}
      <AnimatePresence>
        {alertMessage && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/60 z-[200] flex items-center justify-center p-4"
          >
            <motion.div
              initial={{ scale: 0.95, y: 20 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.95, y: 20 }}
              className="bg-blue-950 border-2 border-blue-700 rounded-2xl p-6 w-full max-w-sm shadow-2xl text-center text-white"
            >
              <div className="w-16 h-16 bg-blue-500/15 rounded-full flex items-center justify-center mx-auto mb-4">
                <AlertCircle className="w-8 h-8 text-blue-300" />
              </div>
              <h3 className="text-xl font-bold text-white mb-2">Aviso</h3>
              <p className="text-blue-200 mb-6">{alertMessage}</p>
              <Button className="w-full h-12 text-lg rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white" onClick={() => showAlert('')}>
                Entendi
              </Button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Gaveta de pedidos em aberto (F6) */}
      <PosOrdersDrawer
        open={isOrdersDrawerOpen}
        onClose={() => setIsOrdersDrawerOpen(false)}
        onLoad={loadOrderFromDrawer}
        currentOrderId={editingOrderId}
      />

      {/* Modal: forma de pagamento ao Salvar Pedido */}
      <AnimatePresence>
        {isSaveOrderPayOpen && (
          <motion.div
            key="save-order-pay-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/60 z-[200] flex items-center justify-center p-4"
            onClick={(e) => { if (e.target === e.currentTarget) { setIsSaveOrderPayOpen(false); setSaveOrderCashStep(false); setSaveOrderCashAmount(''); } }}
          >
            <motion.div
              initial={{ scale: 0.95, y: 20 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.95, y: 20 }}
              className="bg-blue-950 border-2 border-blue-700 rounded-2xl p-5 w-full max-w-sm shadow-2xl text-white"
            >
              <div className="flex items-center justify-between mb-1">
                <h3 className="text-lg font-bold text-white">{saveOrderCashStep ? 'Valor em Dinheiro' : 'Salvar Pedido'}</h3>
                <button onClick={() => { setIsSaveOrderPayOpen(false); setSaveOrderCashStep(false); setSaveOrderCashAmount(''); }} className="p-1.5 rounded-lg text-blue-300 hover:bg-blue-900">
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Cliente — pedido do usuário: poder definir/selecionar o
                  cliente (com telefone/endereço) direto no fluxo de Salvar
                  Pedido, sem precisar abrir a seção lateral separada antes.
                  Mesmos estados/handlers da sidebar (customerName,
                  selectedCustomer, deliveryAddress) — handleSaveOrder já lê
                  esses valores, só faltava dar pra editá-los aqui também. */}
              <div className="mb-3 pb-3 border-b border-blue-800">
                <label className="block text-[11px] font-bold text-blue-300 uppercase tracking-wide mb-1">
                  Cliente <span className="text-amber-300">*</span>
                </label>
                <div className="relative">
                  <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
                  <Input
                    ref={saveOrderNameRef}
                    type="text"
                    aria-invalid={saveOrderNameError && !customerName.trim()}
                    className={`w-full h-9 pl-8 text-sm rounded-lg border-blue-700 ${selectedCustomer ? 'border-amber-400 bg-amber-50 font-bold' : ''} ${saveOrderNameError && !customerName.trim() ? '!border-red-500 ring-2 ring-red-500/60' : ''}`}
                    value={customerName || ''}
                    onChange={(e) => { setCustomerName(e.target.value); if (selectedCustomer) setSelectedCustomer(''); setShowCustomerDropdown(true); if (e.target.value.trim()) setSaveOrderNameError(false); }}
                    onFocus={() => setShowCustomerDropdown(true)}
                    onBlur={() => setTimeout(() => setShowCustomerDropdown(false), 200)}
                    placeholder="Nome do cliente ou buscar cadastrado..."
                  />
                  {selectedCustomer && <CheckCircle2 size={14} className="absolute right-3 top-1/2 -translate-y-1/2 text-mr-red" />}
                  {saveOrderNameError && !customerName.trim() && (
                    <p className="mt-1 text-xs font-bold text-red-300">Informe o nome do cliente para salvar o pedido.</p>
                  )}
                  <AnimatePresence>
                    {showCustomerDropdown && filteredCustomers.length > 0 && (
                      <motion.div initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
                        className="absolute z-[210] left-0 right-0 top-full mt-1 bg-white rounded-xl shadow-2xl border border-gray-100 overflow-hidden max-h-40 overflow-y-auto">
                        {filteredCustomers.map(c => (
                          <button key={c.id} onClick={() => handleSelectRegisteredCustomer(c)}
                            className="w-full px-3 py-2 text-left hover:bg-mr-red/5 flex items-center gap-2 text-xs border-b border-gray-50 last:border-0">
                            <div className="w-6 h-6 rounded-full bg-mr-red/10 flex items-center justify-center shrink-0 text-[9px] font-bold text-mr-red">
                              {c.name.trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase()}
                            </div>
                            <div className="min-w-0">
                              <p className="font-bold text-gray-800 truncate text-xs">{c.name}</p>
                              {c.phone && <p className="text-gray-400 text-[10px]">{c.phone}</p>}
                            </div>
                          </button>
                        ))}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
                {(() => {
                  const c = selectedCustomer ? customers.find(cu => cu.id === selectedCustomer) : null;
                  return (
                    <div className="mt-2 space-y-2">
                      {c?.phone && (
                        <p className="text-xs text-blue-300">Telefone: <span className="text-blue-100 font-semibold">{c.phone}</span></p>
                      )}
                      <div className="relative">
                        <Truck size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
                        <Input type="text" className="w-full h-8 pl-7 text-xs rounded-lg border-blue-700"
                          value={deliveryAddress} onChange={(e) => setDeliveryAddress(e.target.value)} placeholder="Endereço de entrega (opcional)" />
                      </div>
                    </div>
                  );
                })()}

                {/* "Cliente vai pagar em": dia combinado (opcional). Aparece
                    no card do pedido, nos detalhes e no comprovante. */}
                {(() => {
                  const today = storeDay();
                  const info = dueInfo(orderDueDate, today);
                  const chips = [
                    { label: 'Hoje', day: today },
                    { label: 'Amanhã', day: addDays(today, 1) },
                    { label: '+7 dias', day: addDays(today, 7) },
                  ];
                  return (
                    <div className="mt-3">
                      <label className="block text-[11px] font-bold text-blue-300 uppercase tracking-wide mb-1">Cliente vai pagar em</label>
                      <div className="flex items-center gap-1.5">
                        <Input
                          type="date"
                          min={today}
                          className="h-8 flex-1 min-w-0 text-xs rounded-lg border-blue-700"
                          value={orderDueDate}
                          onChange={(e) => setOrderDueDate(e.target.value)}
                          aria-label="Data em que o cliente vai pagar"
                        />
                        {chips.map(c => (
                          <button
                            key={c.label}
                            type="button"
                            onClick={() => setOrderDueDate(c.day)}
                            className={`h-8 shrink-0 rounded-lg px-2 text-[11px] font-bold border transition-colors ${orderDueDate === c.day ? 'bg-amber-400 border-amber-400 text-zinc-950' : 'border-blue-700 text-blue-200 hover:bg-blue-900'}`}
                          >
                            {c.label}
                          </button>
                        ))}
                        {orderDueDate && (
                          <button type="button" onClick={() => setOrderDueDate('')} className="h-8 w-8 shrink-0 rounded-lg text-blue-300 hover:bg-blue-900 flex items-center justify-center" title="Sem data" aria-label="Tirar a data">
                            <X className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                      {info && (
                        <p className={`mt-1 text-xs font-semibold ${info.status === 'late' ? 'text-red-300' : 'text-blue-200'}`}>
                          {info.label} · {formatDueDate(info.day)}
                        </p>
                      )}
                    </div>
                  );
                })()}
              </div>

              {saveOrderCashStep ? (() => {
                const orderTotalNow = roundCurrency(Math.max(0, baseTotal - usedCredit));
                const receivedNow = parseCurrency(saveOrderCashAmount);
                const trocoNow = roundCurrency(Math.max(0, receivedNow - orderTotalNow));
                return (
                  <div className="space-y-3">
                    <p className="text-sm text-blue-300">
                      Total do pedido: <span className="font-bold text-white">{formatCurrency(orderTotalNow)}</span>
                    </p>
                    <div className="relative">
                      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 font-bold">R$</span>
                      <Input
                        type="text" inputMode="numeric" autoFocus
                        className="w-full h-12 pl-10 rounded-lg border-blue-700 bg-white text-lg font-bold focus:ring-2 focus:ring-amber-400 focus:border-transparent"
                        value={saveOrderCashAmount || ''}
                        onChange={(e) => setSaveOrderCashAmount(formatCurrencyInput(e.target.value))}
                        placeholder="0,00"
                      />
                    </div>
                    {receivedNow > 0 && (
                      trocoNow > 0.005 ? (
                        <div className="flex items-center justify-between px-4 py-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30">
                          <span className="text-sm font-bold text-emerald-300">Troco</span>
                          <span className="text-lg font-black text-emerald-300">{formatCurrency(trocoNow)}</span>
                        </div>
                      ) : receivedNow < orderTotalNow ? (
                        <div className="flex items-center justify-between px-4 py-2.5 rounded-lg bg-red-500/10 border border-red-500/30">
                          <span className="text-sm font-bold text-red-300">Faltam</span>
                          <span className="text-lg font-black text-red-300">{formatCurrency(roundCurrency(orderTotalNow - receivedNow))}</span>
                        </div>
                      ) : (
                        <div className="flex items-center justify-between px-4 py-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30">
                          <span className="text-sm font-bold text-emerald-300">Valor exato</span>
                          <span className="text-lg font-black text-emerald-300">&#10003;</span>
                        </div>
                      )
                    )}
                    <div className="flex gap-2 pt-1">
                      <Button variant="outline" className="flex-1 h-11 rounded-xl bg-blue-900 border-blue-700 text-blue-200 hover:bg-blue-800 hover:text-white" onClick={() => { setSaveOrderCashStep(false); setSaveOrderCashAmount(''); }}>
                        Voltar
                      </Button>
                      <Button
                        className="flex-1 h-11 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold"
                        onClick={() => handleSaveOrder('Dinheiro', receivedNow)}
                      >
                        Salvar Pedido
                      </Button>
                    </div>
                  </div>
                );
              })() : (
                <>
                  <p className="text-sm text-blue-300 mb-4">
                    Forma de pagamento combinada · Total: <span className="font-bold text-white">{formatCurrency(Math.max(0, baseTotal - usedCredit))}</span>
                  </p>
                  <div className="space-y-2">
                    {([
                      { key: 'Pix' as const, label: 'PIX' },
                      { key: 'Dinheiro' as const, label: 'Dinheiro' },
                      { key: 'Débito' as const, label: 'Cartão de Débito' },
                      { key: 'Crédito' as const, label: 'Cartão de Crédito' },
                    ]).map(({ key, label }) => {
                      const fee = (key === 'Débito' || key === 'Crédito') && feeBearingTotal > 0
                        ? computeCardFee(feeBearingTotal, key, companySettings, cardFeeOpts)
                        : 0;
                      const totalComTaxa = roundCurrency(Math.max(0, baseTotal + fee - usedCredit));
                      return (
                        <button
                          key={key}
                          onClick={() => { if (key === 'Dinheiro') { if (ensureOrderCustomer()) setSaveOrderCashStep(true); } else handleSaveOrder(key); }}
                          className="w-full flex items-center justify-between px-4 py-3 rounded-xl border-2 border-blue-700 bg-blue-900 hover:border-amber-400 hover:bg-blue-800 transition-all text-left"
                        >
                          <span className="text-sm font-bold text-blue-100">{label}</span>
                          {fee > 0 ? (
                            <span className="text-right">
                              <span className="block text-sm font-black text-white">{formatCurrency(totalComTaxa)}</span>
                              <span className="block text-[11px] font-semibold text-amber-300">taxa + {formatCurrency(fee)}</span>
                            </span>
                          ) : (
                            <span className="text-sm font-black text-white">{formatCurrency(totalComTaxa)}</span>
                          )}
                        </button>
                      );
                    })}
                    <button
                      onClick={() => handleSaveOrder(null)}
                      className="w-full px-4 py-2.5 rounded-xl text-sm font-bold text-blue-400 hover:text-blue-200 hover:bg-blue-900 transition-all"
                    >
                      Salvar sem definir pagamento
                    </button>
                  </div>
                </>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Modal de Pagamento */}
      <AnimatePresence>
        {isPaymentModalOpen && (
          <motion.div
            key="payment-modal-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm p-0 sm:p-4"
            onClick={(e) => { if (e.target === e.currentTarget) setIsPaymentModalOpen(false); }}
          >
            <motion.div
              key="payment-modal-panel"
              initial={{ y: '100%', opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: '100%', opacity: 0 }}
              transition={{ type: 'spring', damping: 28, stiffness: 280 }}
              className="pos-pay-modal bg-blue-950 w-full sm:max-w-[460px] rounded-t-2xl sm:rounded-2xl shadow-2xl flex flex-col max-h-[92vh] text-white"
            >
              {/* Topo: X */}
              <div className="flex items-center justify-end px-3.5 pt-2 pb-0 shrink-0">
                <button onClick={() => setIsPaymentModalOpen(false)} className="p-1 rounded-lg hover:bg-blue-900 text-blue-300 transition-colors">
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Total centralizado */}
              <div className="text-center px-4 pb-2 shrink-0">
                <p className="pos-pay-total"><span>Total a pagar</span><strong>{formatCurrency(roundCurrency((orderPreviouslyPaid > 0 ? saleToPay : total) + bottleDepositDue))}</strong></p>
                {bottleDepositDue > 0 && (
                  <p className="text-[11px] text-amber-300 font-semibold mt-0.5">
                    Venda {formatCurrency(orderPreviouslyPaid > 0 ? saleToPay : total)} · Caução de cascos +{formatCurrency(bottleDepositDue)}
                  </p>
                )}
                {orderPreviouslyPaid > 0 && (
                  <p className="text-[11px] text-amber-300 font-semibold mt-0.5">
                    Total pedido: {formatCurrency(total)} · Pago anteriormente: {formatCurrency(orderPreviouslyPaid)}
                    {orderPreviousPaymentsLabel && ` (${orderPreviousPaymentsLabel})`}
                  </p>
                )}
                {customerName && (
                  <p className="text-[11px] text-blue-300 font-semibold mt-0.5">{customerName}{usedCredit > 0 ? ` · -${formatCurrency(usedCredit)} crédito` : ''}</p>
                )}
                {(cardFee > 0) && (
                  <p className="text-[11px] text-purple-300 font-semibold mt-0.5">
                    Taxa {!passFeeToCustomer && cigaretteSubtotal > 0 ? 'cartão cigarro' : (isSplitPayment ? 'cartão' : paymentMethod)} (repassada): +{formatCurrency(cardFee)}
                  </p>
                )}
                {paymentEntries.some(e => isCardMethod(e.method)) && (
                  <div className="pos-ton-card">
                    <div className="pos-ton-toolbar">
                      <div className="pos-ton-seg">
                        {([
                          { id: 'visa_master' as CardBrandId, label: 'Visa / Master' },
                          { id: 'elo_amex' as CardBrandId, label: 'Elo / Amex' },
                        ]).map(b => (
                          <button
                            key={b.id}
                            type="button"
                            onClick={() => setCardBrand(b.id)}
                            className={`pos-ton-seg-btn ${cardBrand === b.id ? 'is-active' : ''}`}
                          >
                            {b.label}
                          </button>
                        ))}
                      </div>
                      {paymentEntries.some(e => e.method === 'Crédito Parcelado') ? (
                        <select
                          value={cardInstallments}
                          onChange={e => setCardInstallments(Number(e.target.value) || 2)}
                          className="pos-ton-select"
                        >
                          {Array.from({ length: 20 }, (_, i) => i + 2).map(n => {
                            const rInfo = getCardFeeRateInfo('Crédito Parcelado', companySettings, { brand: cardBrand, installments: n });
                            return (
                              <option key={n} value={n}>
                                {n}x ({rInfo.val.toFixed(2).replace('.', ',')}%)
                              </option>
                            );
                          })}
                        </select>
                      ) : (
                        <span className="pos-ton-rate-pill">
                          Taxa {activeCardRateInfo.val.toFixed(2).replace('.', ',')}%
                        </span>
                      )}
                    </div>
                    {cardMachineFee > 0 && (
                      <div className="pos-ton-summary">
                        <span className="pos-ton-fee">
                          Taxa Ton: <strong>−{formatCurrency(cardMachineFee)}</strong>
                        </span>
                        <span className="pos-ton-net">
                          Você recebe: <strong>{formatCurrency(netFromMachine)}</strong>
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {renderCustomerCredit('modal')}

              {/* Lista de formas de pagamento */}
              <div className="flex-1 overflow-y-auto border-t border-blue-800 min-h-0">
                {([
                  { key: 'Pix' as PaymentKey, label: 'PIX', Icon: QrCode },
                  { key: 'Dinheiro' as PaymentKey, label: 'Dinheiro', Icon: Banknote },
                  { key: 'Débito' as PaymentKey, label: 'Cartão de Débito', Icon: CreditCard },
                  { key: 'Crédito' as PaymentKey, label: 'Cartão de Crédito', Icon: CreditCard },
                  { key: 'Crédito Parcelado' as PaymentKey, label: 'Crédito Parcelado', Icon: Wallet },
                ] as const).map(({ key, label, Icon }, idx) => {
                  const entryIdx = paymentEntries.findIndex(e => e.method === key);
                  const isActive = entryIdx >= 0;
                  const isPrimary = entryIdx === 0;
                  const focused = focusedPaymentIndex === idx;

                  let value: string;
                  let handleChange: React.ChangeEventHandler<HTMLInputElement>;
                  if (isActive) {
                    if (isPrimary && !isSplitPayment && key === 'Dinheiro') {
                      value = amountReceived || paymentEntries[0]?.amount || '';
                      handleChange = (e) => {
                        const formatted = formatCurrencyInput(e.target.value);
                        setAmountReceived(formatted);
                        setPaymentEntries(prev => prev.map((en, i) => i === 0 ? { ...en, amount: formatted } : en));
                        setAddChangeAsCredit(false);
                      };
                    } else {
                      value = paymentEntries[entryIdx].amount || (isPrimary && key === 'Dinheiro' ? amountReceived : '') || '';
                      handleChange = (e) => {
                        const v = formatCurrencyInput(e.target.value);
                        setPaymentEntries(prev => prev.map((en, i) => i === entryIdx ? { ...en, amount: v } : en));
                        if (isPrimary && key === 'Dinheiro') setAmountReceived(v);
                      };
                    }
                  } else {
                    value = '';
                    handleChange = (e) => {
                      const v = formatCurrencyInput(e.target.value);
                      if (!v) return;
                      if (paymentEntries.length === 1 && !parseCurrency(paymentEntries[0]?.amount) && parseCurrency(amountReceived) <= 0) {
                        setAmountReceived(key === 'Dinheiro' ? v : '');
                        setPaymentEntries([{ method: key, amount: v }]);
                        return;
                      }
                      setPaymentEntries(prev => {
                        const me = prev.map((en, i) => {
                          if (i === 0 && en.method === 'Dinheiro' && !parseCurrency(en.amount) && parseCurrency(amountReceived) > 0) {
                            return { ...en, amount: amountReceived };
                          }
                          return en;
                        }).filter((en, i) => i === 0 || parseCurrency(en.amount) > 0);
                        return [...me, { method: key, amount: v }];
                      });
                    };
                  }

                  const hasAmount = isActive && (
                    parseCurrency(paymentEntries[entryIdx]?.amount || '') > 0 ||
                    (key === 'Dinheiro' && isPrimary && parseCurrency(amountReceived) > 0)
                  );

                  return (
                    <div
                      key={key}
                      onClick={() => {
                        setFocusedPaymentIndex(idx);
                        setPendingPaymentSelectAllKey(key);
                        fillPaymentMethod(key);
                      }}
                      className={`flex items-center gap-2.5 px-3.5 py-1.5 sm:py-2 border-b border-blue-800 cursor-pointer transition-colors ${focused ? 'bg-blue-800' : 'hover:bg-blue-900'}`}
                    >
                      <div className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${focused ? 'bg-amber-500/20' : 'bg-blue-800'}`}>
                        <Icon className={`w-4 h-4 ${focused ? 'text-amber-300' : 'text-blue-300'}`} />
                      </div>
                      {(() => {
                        const isCardKey = isCardMethod(key);
                        const cardHint = isCardKey && !hasAmount ? cardChargeForRemaining(key) : 0;
                        return (
                          <div className="flex-1 min-w-0">
                            <span className="text-sm font-semibold text-blue-100 leading-tight block">{label}</span>
                            {cardHint > 0 && (
                              <button
                                type="button"
                                onClick={(e) => { e.stopPropagation(); setFocusedPaymentIndex(idx); setCardAmount(key, cardHint); }}
                                className="block text-xs font-semibold text-purple-300 hover:text-purple-200 mt-0 text-left whitespace-nowrap"
                              >
                                c/ taxa: {formatCurrency(cardHint)}
                              </button>
                            )}
                          </div>
                        );
                      })()}
                      <div
                        className={`flex items-center gap-1 border-2 rounded-lg px-2 h-9 w-[130px] shrink-0 bg-white transition-colors ${focused ? 'border-blue-500' : hasAmount ? 'border-emerald-400' : 'border-blue-300'}`}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <span className="text-gray-400 text-xs font-medium">R$</span>
                        <input
                          type="text"
                          inputMode="numeric"
                          data-payment-key={key}
                          className="w-full bg-transparent text-right text-base font-bold text-gray-800 outline-none"
                          value={value}
                          onChange={handleChange}
                          onFocus={() => {
                            setFocusedPaymentIndex(idx);
                            setPendingPaymentSelectAllKey(key);
                            if (paymentEntries.length === 1 && !parseCurrency(paymentEntries[0]?.amount) && parseCurrency(amountReceived) <= 0) {
                              setAmountReceived('');
                              setPaymentEntries([{ method: key, amount: '' }]);
                            }
                          }}
                          onClick={() => fillPaymentMethod(key)}
                          placeholder="0,00"
                        />
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Botoes rapidos */}
              <div className="px-3.5 py-2 border-t border-blue-800 shrink-0">
                <div className="grid grid-cols-6 gap-1.5">
                  {([10, 20, 50, 100, 200] as const).map(amt => (
                    <button key={amt} type="button"
                      onClick={() => handleQuickAmount(amt)}
                      className="py-1.5 bg-blue-900 hover:bg-blue-800 active:bg-blue-700 border border-blue-700 rounded-lg text-xs font-bold text-blue-100 transition-colors"
                    >
                      R$ {amt}
                    </button>
                  ))}
                  <button type="button"
                    onClick={() => handleQuickAmount('exato')}
                    className="py-1.5 bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 rounded-lg text-xs font-bold text-white transition-colors"
                  >
                    Exato
                  </button>
                </div>
              </div>

              {/* Faltam / Troco / Completo */}
              {(() => {
                const dinSingle = paymentEntries[0]?.method === 'Dinheiro' && !isSplitPayment;
                const effectiveEntered = dinSingle ? (amountReceivedNum || parseCurrency(paymentEntries[0]?.amount)) : totalEntered;
                const faltam = roundCurrency(Math.max(0, totalToPay - effectiveEntered));
                const troco = roundCurrency(Math.max(0, effectiveEntered - totalToPay));
                if (faltam > 0.005) return (
                  <div className="flex items-center justify-between px-4 py-2 bg-red-500/10 border-t border-red-500/30 shrink-0">
                    <span className="text-xs sm:text-sm font-bold text-red-300">Faltam</span>
                    <span className="text-base sm:text-lg font-black text-red-300">{formatCurrency(faltam)}</span>
                  </div>
                );
                if (troco > 0.005) {
                  const c = customers.find(cu => cu.id === selectedCustomer);
                  return (
                    <div className="px-4 py-2 bg-emerald-500/10 border-t border-emerald-500/30 shrink-0 space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="text-xs sm:text-sm font-bold text-emerald-300">Troco</span>
                        <span className="text-base sm:text-lg font-black text-emerald-300">{formatCurrency(troco)}</span>
                      </div>
                      {c && (
                        <button onClick={() => setAddChangeAsCredit(v => !v)}
                          className={`w-full text-left px-2.5 py-1.5 rounded-lg border text-xs font-bold flex items-center gap-2 transition-all ${addChangeAsCredit ? 'bg-emerald-600 border-emerald-600 text-white' : 'bg-blue-900 border-blue-700 text-blue-200'}`}>
                          <span className={`w-3.5 h-3.5 rounded border flex items-center justify-center shrink-0 ${addChangeAsCredit ? 'border-white bg-white' : 'border-blue-400'}`}>
                            {addChangeAsCredit && <span className="text-emerald-600 text-[8px] font-black leading-none">&#10003;</span>}
                          </span>
                          +{formatCurrency(troco)} como cr&#233;dito &#8594; {c.name.split(' ')[0]}
                        </button>
                      )}
                    </div>
                  );
                }
                return (
                  <div className="flex items-center justify-between px-4 py-2 bg-emerald-500/10 border-t border-emerald-500/30 shrink-0">
                    <span className="text-xs sm:text-sm font-bold text-emerald-300">Valor completo</span>
                    <span className="text-base sm:text-lg font-black text-emerald-300">&#10003;</span>
                  </div>
                );
              })()}

              {/* Rodapé: Fiado + Concluir */}
              <div className="px-3.5 pt-2 pb-[max(0.75rem,calc(env(safe-area-inset-bottom,0px)+0.75rem))] shrink-0 space-y-2 border-t border-blue-800">
                {/* Fiado */}
                {selectedCustomer && (
                  <button
                    onClick={() => setPaymentMethod(paymentMethod === 'Pagar Depois' ? 'Pix' : 'Pagar Depois')}
                    className={`flex items-center gap-2 w-full px-3 py-1.5 rounded-xl border text-xs sm:text-sm font-semibold transition-all ${paymentMethod === 'Pagar Depois' ? 'bg-orange-500/10 border-orange-400 text-orange-300' : 'border-blue-700 text-blue-300 hover:border-blue-500'}`}
                  >
                    <span className={`w-3.5 h-3.5 rounded border-2 flex items-center justify-center shrink-0 ${paymentMethod === 'Pagar Depois' ? 'border-orange-500 bg-orange-500' : 'border-blue-500'}`}>
                      {paymentMethod === 'Pagar Depois' && <span className="text-white text-[8px] font-black leading-none">✓</span>}
                    </span>
                    Fiado (pagar depois) — {customerName}
                  </button>
                )}

                {!currentRegister && paymentMethod !== 'Pagar Depois' && (
                  <p className="text-center text-xs text-red-300 font-semibold">Abra o caixa antes de finalizar</p>
                )}

                <Button
                  className={`pos-pay-confirm w-full h-11 rounded-xl font-black text-sm sm:text-base text-white tracking-wide transition-all ${paymentMethod === 'Pagar Depois' ? 'bg-orange-500 hover:bg-orange-600'
                    : isCheckoutProcessing ? 'bg-blue-800 cursor-not-allowed'
                      : tradeFromSaleId ? 'bg-amber-600 hover:bg-amber-700'
                        : 'bg-emerald-600 hover:bg-emerald-700'
                    }`}
                  disabled={isCheckoutProcessing || (!currentRegister && paymentMethod !== 'Pagar Depois')}
                  onClick={() => { setIsPaymentModalOpen(false); handleCheckout(); }}
                >
                  {isCheckoutProcessing ? 'Processando…' : tradeFromSaleId ? 'F8  CONCLUIR TROCA' : paymentMethod === 'Pagar Depois' ? 'F8  CONFIRMAR FIADO' : 'F8  CONCLUIR'}
                </Button>

                {!tradeFromSaleId && paymentMethod !== 'Pagar Depois' && (
                  <Button
                    variant="outline"
                    className="w-full h-9 rounded-xl font-bold text-xs sm:text-sm text-amber-300 bg-blue-900 border-amber-500/40 hover:bg-amber-500/10"
                    disabled={isCheckoutProcessing || !currentRegister}
                    onClick={() => { setIsPaymentModalOpen(false); handlePreFinalize(); }}
                    title="Salva com comprovante completo; confirme depois com o troco ou a maquininha em Pedidos"
                  >
                    Pré-Finalizar (aguardar troco/maquininha)
                  </Button>
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <React.Suspense fallback={null}>
        <AdminAuthModal
          isOpen={pendingAuthAction !== null}
          onClose={() => {
            setPendingAuthAction(null);
            setTimeout(() => document.getElementById('pos-search-input')?.focus(), 100);
          }}
          onSuccess={() => {
            setCart([]);
            setSearch('');
            setPendingAuthAction(null);
            setTimeout(() => document.getElementById('pos-search-input')?.focus(), 100);
          }}
          title="Cancelar Venda"
          message="Para cancelar esta venda, digite a senha do Gerente/Admin."
          actionLabel="Cancelar Venda no PDV"
          actionDetails={`Cancelamento da venda atual com ${cart.length} item(ns).`}
          actionLocation="PDV"
        />
      </React.Suspense>

      <React.Suspense fallback={null}>
        <AdminAuthModal
          isOpen={pendingOverrideAuth !== null}
          authType={pendingOverrideAuth?.type}
          onClose={() => setPendingOverrideAuth(null)}
          onSuccess={(result) => {
            const action = pendingOverrideAuth;
            setPendingOverrideAuth(null);
            if (result.token && action) action.onApproved(result.token);
          }}
          title={pendingOverrideAuth?.type === 'discount' ? 'Autorizar Desconto' : 'Autorizar Preço Manual'}
          message={pendingOverrideAuth?.details || 'Esta ação exige autorização de um administrador ou gerente.'}
          actionLabel={pendingOverrideAuth?.type === 'discount' ? 'Desconto acima do limite' : 'Preço manual fora da camada'}
          actionDetails={pendingOverrideAuth?.details}
          actionLocation="PDV"
        />
      </React.Suspense>

    </div>
  );
}
