import React, { useState, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import * as Dialog from '@radix-ui/react-dialog';
import {
  getProducts, getCustomers, getCurrentRegister, getCurrentUser, getCompanySettings,
  getSales, submitCheckout, computeCardFee, extractCardFeeFromGross, isCigaretteProduct, adjustCustomerCredit, saveCustomerFast, hasPermission,
  adjustProductStock, saveOrderFast, getOrders,
  Product, Customer, SaleItem, Sale, CashFlow, Order,
} from '@/store/data';
import { SIDEBAR_GROUPS } from '@/components/layout/sidebar/sidebar.config';
import { useDataSync } from '@/hooks/useDataSync';
import { formatCurrency, parseCurrency, formatCurrencyInput, generateId, matchesSearch } from '@/lib/utils';
import { roundCurrency } from '@/lib/weight';
import { printReceipt } from '@/lib/print';
import { POS2Receipt } from '@/components/POS2Receipt';
import { addPOS2CartItem } from '@/lib/pos2Cart';
import { Search, ShoppingCart, Barcode, Calculator, Package, UserCircle, ReceiptText, ChevronDown, Plus, Minus, Trash2, Tag, Save, CreditCard, Banknote, Settings, BarChart3, ClipboardList, LogOut, Wallet, Pencil } from 'lucide-react';
import './POS2.css';

// ───────────────────────────────────────────────────────────────────────────
// PDV 2 — layout inspirado num PDV de balcão clássico (referência trazida
// pelo usuário): barra de atalhos F1-F11 sempre visível, grade de itens
// tabular, 2 formas de pagamento simultâneas com cálculo de troco.
//
// Reaproveita as MESMAS funções de dados/checkout do PDV normal
// (submitCheckout, computeCardFee, adjustCustomerCredit) — a venda cai no
// mesmo caixa/estoque/relatórios de sempre, só a interface é diferente.
//
// Fora do escopo desta 1ª versão (não existe na referência ou é avançado
// demais pra reproduzir aqui sem risco): kits/combo, produto pesável,
// override de gerente pra desconto acima do limite, troca/devolução,
// integração com pedidos/iFood, desconto por linha (%Desc/R$Desc da grade
// ficam zerados — só existe desconto geral, via F1).
// ───────────────────────────────────────────────────────────────────────────

type PaymentMethod = 'Pix' | 'Dinheiro' | 'Débito' | 'Crédito' | 'Crédito Parcelado' | 'Pagar Depois';
const PAYMENT_METHODS: PaymentMethod[] = ['Dinheiro', 'Pix', 'Débito', 'Crédito', 'Crédito Parcelado', 'Pagar Depois'];
const isCardMethod = (m: PaymentMethod) => m === 'Débito' || m === 'Crédito' || m === 'Crédito Parcelado';

type PaymentEntry = { method: PaymentMethod; amount: string };

export default function POS2() {
  const navigate = useNavigate();

  // "Sair" — mesma lógica do PDV normal: navegar direto pra /painel quebra
  // pra quem não tem permissão 'dashboard' (ex: Vendedor), o PrivateRoute
  // joga de volta pro primeiro PDV que a role tem acesso. Exclui os dois
  // PDVs da lista de destinos válidos, senão "sair" podia cair no outro PDV.
  const handleExit = () => {
    const firstAllowed = SIDEBAR_GROUPS
      .flatMap(g => g.items)
      .find(item => !item.comingSoon && !item.external && item.path !== '/painel/pdv' && item.path !== '/painel/pdv2' && hasPermission(item.permission));
    navigate(firstAllowed?.path || '/painel');
  };

  const [products, setProducts] = useState<Product[]>(() => getProducts());
  const [customers, setCustomers] = useState<Customer[]>(() => getCustomers());
  const [companySettings, setCompanySettings] = useState(() => getCompanySettings());
  const [now, setNow] = useState(() => new Date());
  const [saleNumber] = useState(() => getSales().length + 1);

  useDataSync(['productsUpdated'], () => setProducts(getProducts()));
  useDataSync(['customersUpdated'], () => setCustomers(getCustomers()));
  useDataSync(['companySettingsUpdated', 'settingsUpdated'], () => setCompanySettings(getCompanySettings()));

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  // ── Item em edição (Qtd + Descrição + Código de Barras + Valor Unitário) ──
  const [barcodeInput, setBarcodeInput] = useState('');
  const [stagedProduct, setStagedProduct] = useState<Product | null>(null);
  const [stagedQty, setStagedQty] = useState('1');
  const [stagedPrice, setStagedPrice] = useState('');
  const [selectedTier, setSelectedTier] = useState('retail');
  const [showDropdown, setShowDropdown] = useState(false);
  const [dropdownIndex, setDropdownIndex] = useState(0);
  // Painel de atalhos (F1-F11) recolhido por padrão — só ocupa espaço
  // quando o usuário pede, deixando mais altura livre pro resto da tela
  // (ex: imagem do produto maior).
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [keypadValue, setKeypadValue] = useState<string | null>(null);

  const barcodeRef = useRef<HTMLInputElement>(null);
  const qtyRef = useRef<HTMLInputElement>(null);
  const priceRef = useRef<HTMLInputElement>(null);
  const customerRef = useRef<HTMLSelectElement>(null);

  const filteredProducts = useMemo(() => {
    const raw = barcodeInput.trim();
    if (!raw) return [];
    return products
      .filter(p => p.isActive !== false)
      .filter(p =>
        matchesSearch([p.name, p.category], raw) ||
        String(p.code || '').includes(raw) ||
        (p.barcode || '').toLowerCase().includes(raw.toLowerCase()))
      .slice(0, 15);
  }, [products, barcodeInput]);

  useEffect(() => { setDropdownIndex(0); }, [barcodeInput]);
  useEffect(() => {
    document.getElementById(`pdv2-search-item-${dropdownIndex}`)?.scrollIntoView({ block: 'nearest' });
  }, [dropdownIndex]);

  const selectProduct = (p: Product) => {
    setStagedProduct(p);
    setSelectedTier(p.promoActive && p.promoPrice > 0 ? 'promo' : 'retail');
    setBarcodeInput(p.name);
    // Promoção ativa prevalece por padrão — só cai pro Varejo quando o
    // produto não está em promoção (mesmo critério do PDV normal).
    const defaultPrice = p.promoActive && p.promoPrice > 0 ? p.promoPrice : p.sellPrice;
    setStagedPrice(Number(defaultPrice || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
    setStagedQty('1');
    setShowDropdown(false);
    setTimeout(() => qtyRef.current?.focus(), 0);
  };

  const handleBarcodeKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      setBarcodeInput('');
      setStagedProduct(null);
      setStagedPrice('');
      setStagedQty('1');
      setShowDropdown(false);
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setShowDropdown(true);
      setDropdownIndex(i => Math.min(i + 1, filteredProducts.length - 1));
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setDropdownIndex(i => Math.max(i - 1, 0));
      return;
    }
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const q = barcodeInput.trim();
    if (!q) return;
    // Bipagem: código de barras exato tem prioridade sobre busca por nome.
    const exact = products.find(p => p.barcode && p.barcode === q);
    if (exact) { selectProduct(exact); return; }
    // Lista aberta com o teclado (seta) já navegando — Enter confirma o
    // item destacado, igual ao PDV normal.
    if (showDropdown && filteredProducts[dropdownIndex]) { selectProduct(filteredProducts[dropdownIndex]); return; }
    if (filteredProducts.length === 1) { selectProduct(filteredProducts[0]); return; }
    setShowDropdown(true);
  };

  // ── Grade de itens (carrinho) ──
  const [cart, setCart] = useState<SaleItem[]>([]);
  const [selectedRow, setSelectedRow] = useState<number | null>(null);
  const returnToSearchRef = useRef(false);

  useLayoutEffect(() => {
    if (!returnToSearchRef.current) return;
    returnToSearchRef.current = false;
    barcodeRef.current?.focus({ preventScroll: true });
    barcodeRef.current?.select();
  }, [cart]);

  // priceOverride/qtyOverride existem pra quando o botão de camada de preço
  // chama commit direto no clique/Enter — setStagedPrice/setStagedQty ainda
  // não refletiram no estado nesse mesmo evento (closure antiga), então
  // passamos os valores escolhidos direto em vez de ler o estado aqui.
  const commitStagedItem = (priceOverride?: string, qtyOverride?: string) => {
    if (!stagedProduct) { barcodeRef.current?.focus(); return; }
    const enteredQty = Number((qtyOverride ?? stagedQty).replace(',', '.')) || 0;
    const qty = enteredQty * (selectedTier === 'box' ? stagedProduct.boxQuantity : 1);
    const price = parseCurrency(priceOverride ?? stagedPrice) || stagedProduct.sellPrice;
    if (selectedTier === 'wholesale' && qty < (stagedProduct.wholesaleMinQty || 1)) { toast.error('A quantidade mínima para atacado é ' + stagedProduct.wholesaleMinQty + '.'); return; }
    if (!Number.isFinite(qty) || qty <= 0) { toast.error('Quantidade inválida.'); qtyRef.current?.focus(); return; }
    const alreadyInCart = cart.filter(item => item.productId === stagedProduct.id).reduce((sum, item) => sum + item.quantity, 0);
    if (stagedProduct.stock < qty + alreadyInCart) { toast.error(`Estoque insuficiente (${stagedProduct.stock} disponível).`); return; }
    const item: SaleItem = {
      id: generateId(),
      productId: stagedProduct.id,
      code: stagedProduct.code,
      name: stagedProduct.name,
      quantity: qty,
      price,
      unit: stagedProduct.unit,
      buyPriceAtSale: stagedProduct.buyPrice,
    };
    const updatedCart = addPOS2CartItem(cart, item);
    returnToSearchRef.current = true;
    setSelectedRow(updatedCart.index);
    setCart(updatedCart.items);
    setStagedProduct(null);
    setBarcodeInput('');
    setShowDropdown(false);
    setStagedQty('1');
    setStagedPrice('');
  };

  const removeSelectedRow = () => {
    if (selectedRow === null || !cart[selectedRow]) return;
    setCart(prev => prev.filter((_, i) => i !== selectedRow));
    setSelectedRow(null);
  };

  const editSelectedRowQty = () => {
    if (stagedProduct) { qtyRef.current?.focus(); return; }
    if (selectedRow === null || !cart[selectedRow]) { barcodeRef.current?.focus(); return; }
    const row = cart[selectedRow];
    const input = window.prompt(`Nova quantidade para "${row.name}":`, String(row.quantity));
    if (input === null) return;
    const qty = parseFloat(input.replace(',', '.'));
    if (!qty || qty <= 0) { toast.error('Quantidade inválida.'); return; }
    setCart(prev => prev.map((it, i) => i === selectedRow ? { ...it, quantity: qty } : it));
  };

  // ── Cliente ──
  const [customerId, setCustomerId] = useState('');
  const selectedCustomer = customers.find(c => c.id === customerId) || null;

  // ── Desconto geral (F1) ──
  const [discountPercent, setDiscountPercent] = useState('');

  // ── Salvar Pedido (pré-venda — mesmo conceito de /painel/pedidos,
  //     estoque já sai agora, forma de pagamento é opcional/"a definir"). ──
  const [isSaveOrderOpen, setIsSaveOrderOpen] = useState(false);
  const [orderCustomerName, setOrderCustomerName] = useState('');
  const [orderCustomerPhone, setOrderCustomerPhone] = useState('');
  const [orderCustomerAddress, setOrderCustomerAddress] = useState('');
  const [orderPaymentMethod, setOrderPaymentMethod] = useState<PaymentMethod | ''>('');
  const [isSavingOrder, setIsSavingOrder] = useState(false);

  // ── Pagamento (Forma Pgto 1 e 2, como na referência) ──
  const [entries, setEntries] = useState<[PaymentEntry, PaymentEntry]>([
    { method: 'Dinheiro', amount: '' },
    { method: 'Dinheiro', amount: '' },
  ]);

  const totalBruto = useMemo(() => roundCurrency(cart.reduce((s, it) => s + it.quantity * it.price, 0)), [cart]);
  const discountValue = useMemo(() => {
    const pct = parseFloat((discountPercent || '0').replace(',', '.')) || 0;
    return roundCurrency(totalBruto * Math.min(Math.max(pct, 0), 100) / 100);
  }, [totalBruto, discountPercent]);
  const totalLiquido = useMemo(() => roundCurrency(Math.max(0, totalBruto - discountValue)), [totalBruto, discountValue]);

  const isFiado = entries[0].method === 'Pagar Depois';
  // Enquanto nada foi digitado em nenhuma forma de pagamento, mostra como
  // se o total inteiro já tivesse sido pago na Forma Pgto (1) — é o que
  // finalizeSale vai assumir de verdade nesse caso (ver lá), então o
  // Total Pago/Troco na tela não pode dar a entender que falta pagamento
  // quando na prática não falta nada pra finalizar.
  const totalPago = useMemo(() => {
    if (isFiado) return 0;
    const anyTyped = entries.some(e => parseCurrency(e.amount) > 0);
    if (!anyTyped) return totalLiquido;
    return roundCurrency(entries.reduce((s, e) => s + parseCurrency(e.amount), 0));
  }, [entries, isFiado, totalLiquido]);
  const troco = useMemo(() => roundCurrency(totalPago - totalLiquido), [totalPago, totalLiquido]);

  const setEntry = (idx: 0 | 1, patch: Partial<PaymentEntry>) => {
    setEntries(prev => {
      const next = [...prev] as [PaymentEntry, PaymentEntry];
      next[idx] = { ...next[idx], ...patch };
      return next;
    });
  };

  const currentRegister = getCurrentRegister();
  const currentUser = getCurrentUser();

  const resetSale = () => {
    setCart([]);
    setSelectedRow(null);
    setStagedProduct(null);
    setBarcodeInput('');
    setStagedQty('1');
    setStagedPrice('');
    setCustomerId('');
    setDiscountPercent('');
    setEntries([{ method: 'Dinheiro', amount: '' }, { method: 'Dinheiro', amount: '' }]);
    setIsPaymentModalOpen(false);
    setTimeout(() => barcodeRef.current?.focus(), 0);
  };

  const openSaveOrder = () => {
    if (cart.length === 0) { toast.error('Carrinho vazio.'); return; }
    setOrderCustomerName(selectedCustomer?.name || '');
    setOrderCustomerPhone(selectedCustomer?.phone || '');
    setOrderCustomerAddress('');
    setOrderPaymentMethod('');
    setIsSaveOrderOpen(true);
  };

  const confirmSaveOrder = async () => {
    if (cart.length === 0 || isSavingOrder) return;
    setIsSavingOrder(true);
    try {
      // adjustProductStock usa delta positivo = devolve ao estoque,
      // negativo = retira — convenção invertida da usada em
      // submitCheckout (CheckoutStockChange), cuidado ao reaproveitar.
      const stockChanges = cart.map(it => ({
        productId: it.productId,
        delta: -it.quantity,
        type: 'manual_adjustment' as const,
        reason: 'Salvar pedido (PDV 2)',
      }));
      if (stockChanges.length > 0) {
        const stockResult = await adjustProductStock(stockChanges, currentRegister?.id);
        if (!stockResult.ok) {
          toast.error(stockResult.error || 'Erro ao ajustar estoque do pedido.');
          return;
        }
        setProducts(getProducts());
      }

      const allOrders = getOrders();
      const maxOrderNumber = allOrders.reduce((max, o) => Math.max(max, o.orderNumber || 0), 0);
      const newOrder: Order = {
        id: generateId(),
        orderNumber: maxOrderNumber + 1,
        date: new Date().toISOString(),
        items: cart,
        total: totalLiquido,
        discount: discountValue || 0,
        status: 'pending',
        stockReserved: true,
        ...(customerId ? { customerId } : {}),
        ...(orderCustomerName.trim() ? { customerName: orderCustomerName.trim() } : {}),
        ...(orderCustomerPhone.trim() ? { customerPhone: orderCustomerPhone.trim() } : {}),
        ...(orderCustomerAddress.trim() ? { customerAddress: orderCustomerAddress.trim() } : {}),
        ...(orderPaymentMethod ? { paymentMethod: orderPaymentMethod } : {}),
      };
      await saveOrderFast(newOrder);
      toast.success('Pedido salvo! Confira em Pedidos.');
      setIsSaveOrderOpen(false);
      resetSale();
    } finally {
      setIsSavingOrder(false);
    }
  };

  const [isProcessing, setIsProcessing] = useState(false);

  // "Finalizar Venda" não finaliza direto — abre a janela de pagamento
  // (pedido do usuário). A confirmação de verdade acontece lá dentro, no
  // botão "Confirmar Pagamento", que chama finalizeSale.
  const [isPaymentModalOpen, setIsPaymentModalOpen] = useState(false);
  const openPaymentModal = () => {
    if (cart.length === 0) { toast.error('Carrinho vazio.'); return; }
    if (!isFiado && !currentRegister) { toast.error('Abra o caixa antes de finalizar a venda.'); return; }
    setIsPaymentModalOpen(true);
  };

  const finalizeSale = async () => {
    if (cart.length === 0) { toast.error('Carrinho vazio.'); return; }
    if (!isFiado && !currentRegister) { toast.error('Abra o caixa antes de finalizar a venda.'); return; }
    if (isProcessing) return;

    // Se o operador não digitou nenhum valor em Forma Pgto (1)/(2), assume
    // que o total foi pago inteiro na Forma Pgto (1) — é o caso mais comum
    // (pagamento certinho, sem troco) e não devia exigir digitar o valor
    // exato toda vez. Só quando ele digita algo (troco, pagamento dividido)
    // é que o valor entra em jogo de verdade.
    const anyTyped = entries.some(e => parseCurrency(e.amount) > 0);
    const effectiveEntries: PaymentEntry[] = isFiado ? [] : anyTyped
      ? entries
      : [{ ...entries[0], amount: totalLiquido.toFixed(2).replace('.', ',') }, entries[1]];

    const activeEntries = effectiveEntries.filter(e => parseCurrency(e.amount) > 0);
    const effectiveTotalPago = roundCurrency(activeEntries.reduce((s, e) => s + parseCurrency(e.amount), 0));
    const effectiveTroco = roundCurrency(effectiveTotalPago - totalLiquido);

    if (!isFiado && effectiveTroco < -0.009) { toast.error('Valor pago é menor que o total.'); return; }

    const isSplit = activeEntries.length >= 2;
    const primaryMethod: PaymentMethod = isFiado ? 'Pagar Depois' : (activeEntries[0]?.method || 'Dinheiro');

    const passFeeToCustomer = Boolean(companySettings?.passCardFeeToCustomer);
    const cigaretteSubtotal = roundCurrency(
      cart.reduce((s, it) => {
        const prod = products.find(p => p.id === it.productId);
        const isCig = (prod && isCigaretteProduct(prod)) || isCigaretteProduct(it as any);
        return isCig ? s + it.quantity * it.price : s;
      }, 0)
    );
    const feeBearingBase = passFeeToCustomer ? totalLiquido : Math.min(totalLiquido, cigaretteSubtotal);
    const cardMachineFeeTotal = roundCurrency(activeEntries.reduce((s, e) => s + computeCardFee(parseCurrency(e.amount), e.method, companySettings), 0));
    const cardFeeTotal = passFeeToCustomer
      ? cardMachineFeeTotal
      : roundCurrency(activeEntries.reduce((s, e) => {
          const amt = parseCurrency(e.amount);
          if (amt <= 0 || !isCardMethod(e.method) || feeBearingBase <= 0) return s;
          return s + computeCardFee(Math.min(amt, feeBearingBase), e.method, companySettings);
        }, 0));

    const newSale: Sale = {
      id: generateId(),
      date: new Date().toISOString(),
      items: cart,
      total: roundCurrency(totalLiquido + cardFeeTotal),
      paymentMethod: (isSplit ? activeEntries.map(e => e.method).join(' + ') : primaryMethod) as any,
      discount: discountValue || 0,
      cardFee: cardFeeTotal > 0 ? cardFeeTotal : undefined,
      cardMachineFee: cardMachineFeeTotal > 0 ? cardMachineFeeTotal : undefined,
      cardBrand: cardMachineFeeTotal > 0 ? 'visa_master' : undefined,
      cardInstallments: cardMachineFeeTotal > 0 ? (activeEntries.some(e => e.method === 'Crédito Parcelado') ? 2 : 1) : undefined,
      registerId: currentRegister?.id,
      ...(customerId ? { customerId } : {}),
      ...(selectedCustomer ? { customerName: selectedCustomer.name } : {}),
      ...(isSplit ? {
        splitAmount1: parseCurrency(activeEntries[0].amount),
        splitAmount2: roundCurrency(totalLiquido + cardFeeTotal - parseCurrency(activeEntries[0].amount)),
      } : {}),
    };

    const stockChanges = cart.map(it => ({ productId: it.productId, delta: it.quantity }));

    // Lançamentos de caixa — mesmo critério do PDV normal
    const cashFlowEntries: CashFlow[] = [];
    if (currentRegister && !isFiado) {
      let changeLeft = effectiveTroco > 0 ? effectiveTroco : 0;
      for (const entry of activeEntries) {
        let amt = parseCurrency(entry.amount);
        if (amt <= 0) continue;
        if (entry.method === 'Dinheiro' && changeLeft > 0) {
          const deducted = Math.min(amt, changeLeft);
          amt = roundCurrency(amt - deducted);
          changeLeft = roundCurrency(changeLeft - deducted);
          if (amt <= 0) continue;
        }
        const net = isCardMethod(entry.method) && passFeeToCustomer
          ? roundCurrency(amt - extractCardFeeFromGross(amt, entry.method, companySettings))
          : amt;
        cashFlowEntries.push({
          id: generateId(), type: 'in', amount: net, description: `Venda PDV2 - ${entry.method}`,
          date: new Date().toISOString(), registerId: currentRegister.id, paymentMethod: entry.method,
        });
      }
    }

    setIsProcessing(true);
    let result: Awaited<ReturnType<typeof submitCheckout>>;
    try {
      result = await submitCheckout(newSale, stockChanges, cashFlowEntries);
    } finally {
      setIsProcessing(false);
    }
    if (!result.ok) {
      toast.error(result.error || 'Erro ao finalizar venda');
      return;
    }

    if (selectedCustomer) {
      void saveCustomerFast({ ...selectedCustomer, purchases: (selectedCustomer.purchases || 0) + 1 });
      if (isFiado) {
        const r = await adjustCustomerCredit(selectedCustomer.id, -totalLiquido);
        if (!r.ok) toast.error(r.error || 'Erro ao registrar fiado no crédito do cliente.');
      }
    }

    setProducts(getProducts());
    toast.success('Venda finalizada!');
    setLastCompletedSale(newSale);
    setIsPaymentModalOpen(false);
    resetSale();
  };

  const [lastCompletedSale, setLastCompletedSale] = useState<Sale | null>(null);

  const handlePrint = (width: '80mm' | '58mm') => {
    const sale = cart.length > 0 ? {
      id: 'PREVIEW', date: new Date().toISOString(), items: cart, total: totalLiquido,
      paymentMethod: entries[0].method, discount: discountValue,
      customerId: selectedCustomer?.id, customerName: selectedCustomer?.name,
    } as Sale : lastCompletedSale;
    if (!sale) { toast.error('Nenhuma venda pra imprimir.'); return; }
    setReceiptForPrint({ sale, width });
    setTimeout(() => printReceipt('pdv2-printable-receipt'), 50);
  };

  const [receiptForPrint, setReceiptForPrint] = useState<{ sale: Sale; width: '80mm' | '58mm' } | null>(null);

  // ── Atalhos de teclado — mesma legenda mostrada na tela ──
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (isSaveOrderOpen) return;
      const tag = (document.activeElement?.tagName || '').toUpperCase();
      const inTextInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

      if (e.key === 'F1') { e.preventDefault(); const v = window.prompt('Desconto geral (%)', discountPercent || '0'); if (v !== null) setDiscountPercent(v.replace(/[^\d,.]/g, '')); }
      else if (e.key === 'F2') { e.preventDefault(); resetSale(); }
      else if (e.key === 'F3' || (e.key.toLowerCase() === 'p' && !inTextInput)) { e.preventDefault(); barcodeRef.current?.focus(); }
      else if (e.key === 'F4') { e.preventDefault(); if (selectedRow !== null && cart[selectedRow]) { const p = products.find(pr => pr.id === cart[selectedRow].productId); if (p) selectProduct(p); } }
      else if (e.key === 'F5') { e.preventDefault(); openPaymentModal(); }
      else if (e.key === 'F6') { e.preventDefault(); removeSelectedRow(); }
      else if (e.key === 'F7') { e.preventDefault(); handlePrint('80mm'); }
      else if (e.key === 'F8') { e.preventDefault(); handlePrint('58mm'); }
      else if (e.key === 'F9') { e.preventDefault(); navigate('/painel/vendas'); }
      else if (e.key === 'F10') { e.preventDefault(); const menu = customerRef.current?.closest('details'); if (menu) menu.open = true; customerRef.current?.focus(); }
      else if (e.key === 'F11') { e.preventDefault(); if (cart.length === 0 || window.confirm('Cancelar/excluir a venda atual?')) resetSale(); }
      else if (e.key.toLowerCase() === 'q' && !inTextInput) { e.preventDefault(); editSelectedRowQty(); }
      else if (e.altKey && e.key.toLowerCase() === 'f') { e.preventDefault(); openPaymentModal(); }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cart, selectedRow, products, discountPercent, entries, totalLiquido, isProcessing, isSaveOrderOpen]);

  useEffect(() => { barcodeRef.current?.focus(); }, []);

  const shortcuts: [string, string][] = [
    ['F1', 'Aplicar Desc. Geral %'], ['F2', 'Nova Venda'], ['F3', 'Localizar Prod.'],
    ['F4', 'Alterar Prod.'], ['F5', 'Forma Pgto'], ['F6', 'Excluir Prod.'],
    ['F7', 'Imprimir Cupom 80mm'], ['F8', 'Imprimir Cupom 58mm'], ['F9', 'Localizar Venda'],
    ['F10', 'Selecionar Cliente'], ['F11', 'Cancelar / Excluir Venda'],
    ['ALT+F', 'Finalizar Venda'], ['Q', 'Alterar Qtd'], ['P', 'Pesq. Produtos'],
  ];

  const displayItem = cart[selectedRow ?? cart.length - 1];
  const displayProduct = stagedProduct || products.find(p => p.id === displayItem?.productId);
  const displayPrice = stagedProduct ? parseCurrency(stagedPrice) : displayItem?.price;
  const quickPayment = (method: PaymentMethod) => {
    if (!cart.length) { toast.error('Carrinho vazio.'); return; }
    if (!currentRegister) { toast.error('Abra o caixa antes de finalizar a venda.'); return; }
    setEntries([{ method, amount: '' }, { method: 'Dinheiro', amount: '' }]);
    setIsPaymentModalOpen(true);
  };
  const priceOptions = displayProduct ? [
    { id: 'retail', label: 'Varejo', price: displayProduct.sellPrice, quantity: 1, note: '' },
    ...(displayProduct.promoActive && displayProduct.promoPrice > 0 ? [{ id: 'promo', label: 'Promoção', price: displayProduct.promoPrice, quantity: 1, note: 'Ativa' }] : []),
    ...(displayProduct.wholesalePrice > 0 ? [{ id: 'wholesale', label: 'Atacado', price: displayProduct.wholesalePrice, quantity: 1, note: displayProduct.wholesaleMinQty > 1 ? 'Mínimo de ' + displayProduct.wholesaleMinQty + ' unidades' : '' }] : []),
    ...(displayProduct.atacarejoPrice > 0 ? [{ id: 'atacarejo', label: 'Atacarejo', price: displayProduct.atacarejoPrice, quantity: 1, note: '' }] : []),
    ...(displayProduct.boxPrice > 0 && displayProduct.boxQuantity > 0 ? [{ id: 'box', label: (displayProduct.boxType || 'Fardo') + ' • ' + displayProduct.boxQuantity + ' unidades', price: displayProduct.boxPrice, quantity: displayProduct.boxQuantity, note: '' }] : []),
  ] : [];
  const chooseTier = (option: typeof priceOptions[number], focusAdd = true) => {
    if (!displayProduct) return;
    if (!stagedProduct) { selectProduct(displayProduct); return; }
    setSelectedTier(option.id);
    setStagedPrice(String(option.price / option.quantity).replace('.', ','));
    if (focusAdd) setTimeout(() => document.getElementById('btn-add-item')?.focus(), 0);
  };
  const handlePriceKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!stagedProduct || !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]'));
    const currentIndex = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (currentIndex < 0 || !buttons.length) return;
    event.preventDefault();
    event.stopPropagation();
    const nextIndex = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 :
      (currentIndex + (event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 1) + buttons.length) % buttons.length;
    chooseTier(priceOptions[nextIndex], false);
    buttons[nextIndex].focus();
  };
  const proceedToPrice = () => {
    const quantity = Number(stagedQty.replace(',', '.'));
    if (!Number.isFinite(quantity) || quantity <= 0) { toast.error('Quantidade inválida.'); qtyRef.current?.focus(); return; }
    const selectedPrice = document.querySelector<HTMLButtonElement>('.pos2-price-options [aria-checked="true"]');
    (selectedPrice || document.querySelector<HTMLButtonElement>('.pos2-price-options button'))?.focus();
  };
  const changeRowQuantity = (index: number, quantity: number) => {
    if (!Number.isFinite(quantity) || quantity <= 0) return;
    const item = cart[index];
    const product = products.find(p => p.id === item.productId);
    const otherQuantity = cart.reduce((sum, row, i) => sum + (i !== index && row.productId === item.productId ? row.quantity : 0), 0);
    if (product && otherQuantity + quantity > product.stock) { toast.error('Estoque insuficiente.'); return; }
    setCart(items => items.map((row, i) => i === index ? { ...row, quantity } : row));
  };
  const applyDiscount = () => { const value = window.prompt('Desconto geral (%)', discountPercent || '0'); if (value !== null) setDiscountPercent(value.replace(/[^\d,.]/g, '')); };
  const selectCartRow = (index: number) => { setSelectedRow(index); setStagedProduct(null); setBarcodeInput(''); setShowDropdown(false); };
  return (
    <div className="pos2">
      <header className="pos2-header">
        <div className="pos2-navigation"><button className="pos2-back-system" aria-label="Sair do PDV 2 e voltar ao sistema" title="Voltar ao sistema" onClick={() => { if (!cart.length || window.confirm('Sair do PDV 2 e descartar a venda em andamento?')) handleExit(); }}><LogOut size={25}/></button><strong className="pos2-brand">PDV</strong></div>
          <div className="pos2-search"><Search size={22}/><input ref={barcodeRef} value={barcodeInput} onChange={e => { setBarcodeInput(e.target.value); setShowDropdown(true); setStagedProduct(null); }} onKeyDown={handleBarcodeKeyDown} onFocus={() => setShowDropdown(true)} aria-label="Pesquisar produto" placeholder="Leia o código de barras ou busque um produto"/><kbd>F3</kbd><Barcode size={26}/>
            {showDropdown && filteredProducts.length > 0 && <div className="pos2-search-results">{filteredProducts.map((p,i) => <button key={p.id} id={'pdv2-search-item-' + i} className={i === dropdownIndex ? 'selected' : ''} onClick={() => selectProduct(p)}>
              <span className="pos2-search-image" aria-hidden="true">
                <Package size={22}/>
                {p.imageUrl && <img key={p.imageUrl} src={p.imageUrl} alt="" loading="lazy" onError={e => { e.currentTarget.style.display = 'none'; }}/>}
              </span>
              <span className="pos2-search-description">{p.name}<small className="pos2-search-meta">
                {p.code && <span>Cód. {p.code}</span>}
                <span className={'pos2-search-stock' + (p.stock <= 0 ? ' empty' : '')}>
                  {p.stock <= 0 ? 'Sem estoque' : `Estoque: ${p.stock.toLocaleString('pt-BR')} ${p.isWeighted ? 'kg' : p.unit || 'un'}`}
                </span>
              </small></span>
              <strong>{formatCurrency(p.promoActive && p.promoPrice > 0 ? p.promoPrice : p.sellPrice)}</strong>
            </button>)}</div>}
            {showDropdown && barcodeInput.trim() && !filteredProducts.length && <div className="pos2-search-results pos2-no-results">Nenhum produto encontrado.</div>}
          </div>
        <span className="pos2-status"><i className={currentRegister ? 'is-open' : ''}/>{currentRegister ? 'Caixa aberto' : 'Caixa fechado'}</span>
        <details className="pos2-operator-menu"><summary><strong>{currentUser?.name || 'Operador'}</strong><span>• Operador</span><UserCircle size={22}/><ChevronDown size={14}/></summary>
          <div className="pos2-menu-content">{hasPermission('pedidos') && <button onClick={() => navigate('/painel/pedidos')}>Pedidos</button>}{hasPermission('relatorios') && <button onClick={() => navigate('/painel/relatorios')}>Relatórios</button>}{hasPermission('configuracoes') && <button onClick={() => navigate('/painel/configuracoes')}>Configurações</button>}<button onClick={resetSale}>Nova venda (F2)</button><button disabled={!displayProduct} onClick={() => setKeypadValue(stagedProduct ? stagedQty : String(displayItem?.quantity || 1))}>Teclado numérico</button><button onClick={() => handlePrint('80mm')}>Imprimir comprovante (F7)</button><button onClick={() => setShowShortcuts(v => !v)}>Atalhos do teclado</button><button onClick={() => navigate('/painel/pdv')}>Abrir PDV completo</button></div>
        </details>
      </header>
      <main className="pos2-workspace">
        <section className="pos2-sale" aria-label="Venda atual">
          <div className="pos2-sale-heading"><h1>Venda <span>#{String(saleNumber).padStart(6, '0')}</span></h1><span className="pos2-progress-badge">{cart.length ? 'Em andamento' : 'Nova venda'}</span>
          <div className="pos2-customer"><UserCircle size={22}/><select aria-label="Cliente" ref={customerRef} value={customerId} onChange={e => setCustomerId(e.target.value)}><option value="">Consumidor final</option>{customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select><button onClick={() => customerRef.current?.focus()}>Alterar</button></div>
            <div className="pos2-clear-sale"><button onClick={() => { if (!cart.length || window.confirm('Limpar a venda atual?')) resetSale(); }}><Trash2 size={18}/>Limpar venda</button></div>
          </div>
          <div className="pos2-cart">
            <div className="pos2-table-head"><span>Produto</span><span>Qtd</span><span>Unitário</span><span>Total</span></div>
            <div className="pos2-cart-items">
              {!cart.length && <div className="pos2-empty"><ShoppingCart size={44} strokeWidth={1.4}/><strong>Sua venda começa aqui</strong><span>Busque um produto ou leia o código de barras.</span></div>}
              {cart.map((item,index) => { const product = products.find(p => p.id === item.productId); return <div key={item.id} className={'pos2-cart-row ' + (selectedRow === index && !stagedProduct ? 'selected' : '')} tabIndex={0} onClick={() => selectCartRow(index)} onKeyDown={e => { if (e.target !== e.currentTarget) return; if (e.key === 'Enter') { e.preventDefault(); selectCartRow(index); } else if (e.key === 'Delete') { e.preventDefault(); setCart(items => items.filter((_,i) => i !== index)); setSelectedRow(null); } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const next = e.key === 'ArrowDown' ? e.currentTarget.nextElementSibling : e.currentTarget.previousElementSibling; (next as HTMLElement)?.focus(); } }} onFocus={e => { if(e.target === e.currentTarget) setSelectedRow(index); }}>
                <div className="pos2-row-product"><div className="pos2-thumbnail">{product?.imageUrl ? <img src={product.imageUrl} alt=""/> : <Package/>}</div><div><strong>{item.name}</strong><small>{item.unit || 'UN'}{item.code ? ' • ' + item.code : ''}</small>{product?.promoActive && product.promoPrice > 0 && Math.abs(item.price - product.promoPrice) < 0.001 && <span className="pos2-promo-badge">% Promoção</span>}</div></div>
                <div className="pos2-stepper" onClick={e => e.stopPropagation()}><button aria-label={'Diminuir ' + item.name} disabled={item.quantity <= 1} onClick={() => changeRowQuantity(index,item.quantity-1)}><Minus size={14}/></button><span>{item.quantity.toLocaleString('pt-BR')}</span><button aria-label={'Aumentar ' + item.name} onClick={() => changeRowQuantity(index,item.quantity+1)}><Plus size={14}/></button></div>
                <span className="pos2-unit-price">{formatCurrency(item.price)}</span><div className="pos2-row-total"><strong>{formatCurrency(item.quantity*item.price)}</strong><button className="pos2-remove-row" aria-label={'Remover ' + item.name} onClick={e => { e.stopPropagation(); setCart(items => items.filter(it => it.id !== item.id)); setSelectedRow(null); }}><Trash2 size={16}/></button></div>
              </div>; })}
            </div>
          </div>
          <div className="pos2-cart-count"><span>{cart.length} {cart.length === 1 ? 'item' : 'itens'} • {cart.reduce((sum,item) => sum+item.quantity,0).toLocaleString('pt-BR')} unidades</span><span>Total dos itens <strong>{formatCurrency(totalBruto)}</strong></span></div>
          <div className="pos2-sale-actions"><button onClick={removeSelectedRow} disabled={selectedRow === null}><Trash2 size={18}/>Remover item <kbd>F6</kbd></button><button onClick={applyDiscount}><Tag size={18}/>Desconto <kbd>F1</kbd></button><button onClick={openSaveOrder}><Save size={18}/>Salvar pedido</button></div>
        </section>
        <aside className="pos2-sidebar" aria-label="Produto e pagamento">
          <div className="pos2-product-editor">
            <div className="pos2-panel-title"><h2>Produto selecionado</h2><button title="Editar preço" aria-label="Editar preço" disabled={!displayProduct} onClick={() => { if (!stagedProduct && displayProduct) selectProduct(displayProduct); setTimeout(() => { const details = priceRef.current?.closest('details'); if (details) details.open = true; priceRef.current?.focus(); },0); }}><Pencil size={20}/></button></div>
            <div className="pos2-product"><div className="pos2-product-image">{displayProduct?.imageUrl ? <img src={displayProduct.imageUrl} alt={displayProduct.name}/> : <Package size={54} strokeWidth={1.3}/>}</div><div><h3>{displayProduct?.name || 'Selecione um produto'}</h3><p>{displayProduct ? displayProduct.unit || 'Unidade' : 'Use a busca para começar'}</p>{displayProduct && <span className="pos2-stock">{displayProduct.stock.toLocaleString('pt-BR')} {displayProduct.unit || 'un'} disponíveis</span>}{displayProduct?.promoActive && displayProduct.promoPrice > 0 && <span className="pos2-promo-badge">Promoção ativa</span>}</div></div>
            <div className="pos2-quantity-step">
              <label htmlFor="pos2-quantity">1. Quantidade {stagedProduct && selectedTier === 'box' ? '(' + (stagedProduct.boxType || 'fardo') + ')' : '(unidades)'}</label>
              <div className="pos2-add-row">
                <div className="pos2-stepper">
                  <button aria-label="Diminuir quantidade" disabled={!stagedProduct} onClick={() => setStagedQty(String(Math.max(1,(Number(stagedQty.replace(',', '.')) || 1)-1)))}><Minus size={16}/></button>
                  <input id="pos2-quantity" ref={qtyRef} aria-label="Quantidade para adicionar" inputMode="decimal" disabled={!stagedProduct} value={stagedQty} onChange={e => setStagedQty(e.target.value)} onFocus={e => e.target.select()} onKeyDown={e => { if(e.key === 'Enter') { e.preventDefault(); proceedToPrice(); } }}/>
                  <button aria-label="Aumentar quantidade" disabled={!stagedProduct} onClick={() => setStagedQty(String((Number(stagedQty.replace(',', '.')) || 0)+1))}><Plus size={16}/></button>
                </div>
                <button disabled={!stagedProduct} onClick={proceedToPrice}>Escolher preço →</button>
              </div>
            </div>
            <h3 className="pos2-price-heading">2. Preço de venda</h3>
            <div className="pos2-price-options" role="radiogroup" aria-label="Preço de venda" onKeyDown={handlePriceKeyDown}>{priceOptions.map(option => <button key={option.id} role="radio" aria-checked={!!stagedProduct && selectedTier === option.id} onClick={() => chooseTier(option)} className={'pos2-price-option ' + (stagedProduct && selectedTier === option.id ? 'selected ' : '') + (option.id === 'promo' ? 'promo' : '')}><i/><span>{option.label}{option.note && <small>{option.note}</small>}</span><strong>{formatCurrency(option.price)}</strong></button>)}{!displayProduct && <p className="pos2-price-placeholder">Os preços disponíveis aparecem aqui.</p>}</div>
            {stagedProduct && <p className="pos2-price-placeholder" style={{ padding: '6px 0', margin: 0, fontSize: 11 }}>↑ ↓ Escolher preço · Enter confirmar</p>}
            {stagedProduct && <details className="pos2-custom-price"><summary>Valor unitário personalizado</summary><input ref={priceRef} aria-label="Valor unitário" value={stagedPrice} onChange={e => { setStagedPrice(formatCurrencyInput(e.target.value)); setSelectedTier('custom'); }} onFocus={e => e.target.select()} onKeyDown={e => { if(e.key === 'Enter') commitStagedItem(); }}/></details>}
            <div className="pos2-add-row"><button id="btn-add-item" disabled={!stagedProduct} onClick={() => commitStagedItem()}><Plus size={20}/>Adicionar à venda <kbd>Enter</kbd></button></div>
          </div>
          <div className="pos2-checkout"><h2>Resumo da venda</h2><div className="pos2-summary-line"><span>Subtotal</span><span>{formatCurrency(totalBruto)}</span></div>{discountValue > 0 && <div className="pos2-summary-line"><span>Desconto</span><span>− {formatCurrency(discountValue)}</span></div>}<div className="pos2-total"><span>Total</span><strong>{formatCurrency(totalLiquido)}</strong></div>
            <div className="pos2-payments">{(['Pix','Dinheiro','Crédito'] as PaymentMethod[]).map(method => <button key={method} className={entries[0].method === method ? 'selected' : ''} onClick={() => setEntries([{method,amount:''},{method:'Dinheiro',amount:''}])}>{method === 'Pix' ? <Wallet size={20}/> : method === 'Dinheiro' ? <Banknote size={20}/> : <CreditCard size={20}/>} {method === 'Crédito' ? 'Cartão' : method}</button>)}</div>
            <button className="pos2-finalize" disabled={isProcessing || !cart.length} onClick={openPaymentModal}>Finalizar venda · {formatCurrency(totalLiquido)} <kbd>F5</kbd></button>
          </div>
        </aside>
      </main><footer className="pos2-bottom-bar"><span>Atalhos:</span><span><kbd>F3</kbd> Buscar produto</span><span><kbd>Enter</kbd> Avançar / adicionar</span><span><kbd>↑ ↓</kbd> Escolher preço</span><span><kbd>F5</kbd> Finalizar venda</span><span><kbd>F6</kbd> Remover item</span><button onClick={() => navigate('/painel/pdv')}>PDV completo</button><button onClick={() => { if (!cart.length || window.confirm('Sair e descartar a venda?')) handleExit(); }}>Sair</button></footer>
    {showShortcuts && <div className="pos2-shortcuts"><button onClick={() => setShowShortcuts(false)}>Fechar atalhos ×</button><div className="pos2-shortcuts-list">{shortcuts.map(([key, label]) => <span key={key}><kbd>{key}</kbd> {label}</span>)}</div></div>}
    {keypadValue !== null && <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4" onClick={e => { if (e.target === e.currentTarget) setKeypadValue(null); }}>
      <div className="pos2-keypad" onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); setKeypadValue(null); } }} role="dialog" aria-modal="true" aria-label="Teclado numérico">
        <h3>Quantidade</h3>
        <input aria-label="Quantidade do produto" inputMode="decimal" autoFocus value={keypadValue} onChange={e => setKeypadValue(e.target.value.replace(/[^0-9,.]/g, ''))}/>
        <div>{['7','8','9','4','5','6','1','2','3',',','0','⌫'].map(key => <button key={key} onClick={() => setKeypadValue(value => key === '⌫' ? value!.slice(0,-1) : value + key)}>{key}</button>)}</div>
        <footer><button onClick={() => setKeypadValue(null)}>Cancelar</button><button onClick={() => {
          const qty = Number(keypadValue.replace(',', '.'));
          if (!Number.isFinite(qty) || qty <= 0) { toast.error('Quantidade inválida.'); return; }
          const availableProduct = stagedProduct || products.find(p => p.id === displayItem?.productId);
          const otherQuantity = cart.filter(item => item.productId === availableProduct?.id && (stagedProduct || item.id !== displayItem?.id)).reduce((sum, item) => sum + item.quantity, 0);
          const stockQuantity = qty * (stagedProduct && selectedTier === 'box' ? stagedProduct.boxQuantity : 1);
          if (availableProduct && stockQuantity + otherQuantity > availableProduct.stock) { toast.error('Estoque insuficiente para essa quantidade.'); return; }
          if (stagedProduct) { setStagedQty(keypadValue); }
          else if (displayItem) { setCart(items => items.map(item => item.id === displayItem.id ? { ...item, quantity: qty } : item)); }
          setKeypadValue(null);
        }}>Confirmar</button></footer>
      </div>
    </div>}
      {/* Modal Salvar Pedido — pedido pendente, cliente/entrega/pagamento
          opcionais (podem ser definidos depois em Pedidos). */}
      <Dialog.Root open={isSaveOrderOpen} onOpenChange={open => { if (!isSavingOrder) setIsSaveOrderOpen(open); }}>
        <Dialog.Portal>
          <Dialog.Overlay className="pos2-order-overlay" />
          <Dialog.Content className="pos2-order-dialog" onOpenAutoFocus={event => { event.preventDefault(); document.getElementById('pos2-order-name')?.focus(); }}>
            <header className="pos2-order-header">
              <div className="pos2-order-icon"><ClipboardList size={23}/></div>
              <div><Dialog.Title>Salvar pedido</Dialog.Title><Dialog.Description>Organize a retirada ou entrega do cliente.</Dialog.Description></div>
              <Dialog.Close className="pos2-order-close" aria-label="Fechar" disabled={isSavingOrder}>×</Dialog.Close>
            </header>
            <div className="pos2-order-body">
              <div className="pos2-order-total">
                <div><span>Total do pedido</span><strong>{formatCurrency(totalLiquido)}</strong></div>
                <div className="pos2-order-meta"><span className="pos2-order-badge">Pendente</span><small>{cart.length} {cart.length === 1 ? 'item' : 'itens'} no pedido</small></div>
              </div>
              <div className="pos2-order-fields">
                <div><label htmlFor="pos2-order-name">Nome do cliente</label><input id="pos2-order-name" autoComplete="name" value={orderCustomerName} onChange={e => setOrderCustomerName(e.target.value)} placeholder="Quem vai receber?" disabled={isSavingOrder}/></div>
                <div><label htmlFor="pos2-order-phone">Telefone</label><input id="pos2-order-phone" type="tel" autoComplete="tel" value={orderCustomerPhone} onChange={e => setOrderCustomerPhone(e.target.value)} placeholder="(00) 00000-0000" disabled={isSavingOrder}/></div>
                <div className="pos2-order-wide"><label htmlFor="pos2-order-address">Endereço <span>Se for entrega</span></label><input id="pos2-order-address" autoComplete="street-address" value={orderCustomerAddress} onChange={e => setOrderCustomerAddress(e.target.value)} placeholder="Rua, número, bairro e complemento" disabled={isSavingOrder}/></div>
                <div className="pos2-order-wide"><label htmlFor="pos2-order-payment">Forma de pagamento</label><div className="pos2-order-select"><CreditCard size={19}/><select id="pos2-order-payment" value={orderPaymentMethod} onChange={e => setOrderPaymentMethod(e.target.value as PaymentMethod | '')} disabled={isSavingOrder}><option value="">A definir depois</option>{PAYMENT_METHODS.map(m => <option key={m} value={m}>{m}</option>)}</select></div></div>
              </div>
              <div className="pos2-order-note"><Package size={19}/><p>Ao salvar, o estoque será baixado. Você pode acompanhar e concluir este pedido em <strong>Pedidos</strong>.</p></div>
            </div>
            <footer className="pos2-order-footer"><Dialog.Close className="pos2-order-cancel" disabled={isSavingOrder}>Cancelar</Dialog.Close><button className="pos2-order-confirm" onClick={() => void confirmSaveOrder()} disabled={isSavingOrder}><Save size={18}/>{isSavingOrder ? 'Salvando pedido...' : 'Salvar pedido'}</button></footer>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* Modal de Pagamento — "Finalizar Venda" abre isso em vez de
          finalizar direto (pedido do usuário). A confirmação de verdade
          acontece no botão "Confirmar Pagamento" aqui dentro. */}
      {isPaymentModalOpen && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4"
          onClick={e => { if (e.target === e.currentTarget && !isProcessing) setIsPaymentModalOpen(false); }}>
          <div className="bg-white border-2 border-gray-300 shadow-xl rounded-lg w-full max-w-md text-gray-900">
            <div className="flex items-center justify-between px-4 py-3 border-b border-blue-800">
              <h3 className="font-black uppercase text-sm">Pagamento</h3>
              <button onClick={() => !isProcessing && setIsPaymentModalOpen(false)} className="text-gray-500 hover:text-white text-xl leading-none">×</button>
            </div>
            <div className="p-4 space-y-4">
              <div className="bg-white border border-gray-200 shadow-sm text-gray-800 rounded-lg px-4 py-3 text-center">
                <p className="text-[10px] font-bold text-gray-500 uppercase tracking-wide">Total a pagar</p>
                <p className="text-3xl font-black">{formatCurrency(totalLiquido)}</p>
              </div>

              <div className="grid grid-cols-[auto_1fr_100px] gap-2 items-center">
                <span className="text-xs font-bold text-gray-600">Forma (1):</span>
                <select value={entries[0].method} onChange={e => setEntry(0, { method: e.target.value as PaymentMethod })}
                  className="bg-white text-black rounded px-2 py-2 text-sm font-semibold">
                  {PAYMENT_METHODS.map(m => <option key={m} value={m}>{m}</option>)}
                </select>
                <input value={entries[0].amount} onChange={e => setEntry(0, { amount: formatCurrencyInput(e.target.value) })}
                  disabled={isFiado} autoFocus onFocus={e => e.target.select()}
                  onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void finalizeSale(); } }}
                  className="bg-white text-black rounded px-2 py-2 text-sm font-bold text-right disabled:opacity-40" placeholder="0,00" />
                {isCardMethod(entries[0].method) && (() => {
                  const base = parseCurrency(entries[0].amount) || totalLiquido;
                  const fee = computeCardFee(base, entries[0].method, companySettings);
                  return (
                    <p className="col-span-3 text-[10px] text-amber-300 -mt-1">
                      Taxa {entries[0].method}: −{formatCurrency(fee)} (líquido {formatCurrency(roundCurrency(base - fee))})
                    </p>
                  );
                })()}

                <span className="text-xs font-bold text-gray-600">Forma (2):</span>
                <select value={entries[1].method} onChange={e => setEntry(1, { method: e.target.value as PaymentMethod })}
                  disabled={isFiado} className="bg-white text-black rounded px-2 py-2 text-sm font-semibold disabled:opacity-40">
                  {PAYMENT_METHODS.filter(m => m !== 'Pagar Depois').map(m => <option key={m} value={m}>{m}</option>)}
                </select>
                <input value={entries[1].amount} onChange={e => setEntry(1, { amount: formatCurrencyInput(e.target.value) })}
                  disabled={isFiado} onFocus={e => e.target.select()}
                  className="bg-white text-black rounded px-2 py-2 text-sm font-bold text-right disabled:opacity-40" placeholder="0,00" />
                {!isFiado && isCardMethod(entries[1].method) && parseCurrency(entries[1].amount) > 0 && (() => {
                  const fee = computeCardFee(parseCurrency(entries[1].amount), entries[1].method, companySettings);
                  return (
                    <p className="col-span-3 text-[10px] text-amber-300 -mt-1">
                      Taxa {entries[1].method}: −{formatCurrency(fee)} (líquido {formatCurrency(roundCurrency(parseCurrency(entries[1].amount) - fee))})
                    </p>
                  );
                })()}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="bg-white border border-gray-200 shadow-sm text-gray-800 rounded-lg px-3 py-2 text-center">
                  <p className="text-[9px] font-bold text-gray-500 uppercase">Total Pago</p>
                  <p className="text-lg font-black">{formatCurrency(totalPago)}</p>
                </div>
                <div className={`border rounded-lg px-3 py-2 text-center ${troco < 0 ? 'bg-red-900 border-red-700' : 'bg-emerald-900 border-emerald-700'}`}>
                  <p className={`text-[9px] font-bold uppercase ${troco < 0 ? 'text-red-300' : 'text-emerald-300'}`}>Troco</p>
                  <p className="text-lg font-black">{formatCurrency(Math.abs(troco))}</p>
                </div>
              </div>
            </div>
            <div className="flex gap-3 px-4 pb-4">
              <button onClick={() => setIsPaymentModalOpen(false)} disabled={isProcessing}
                className="flex-1 h-11 rounded bg-gray-600 hover:bg-gray-500 disabled:opacity-50 font-black uppercase text-xs">
                Voltar
              </button>
              <button onClick={() => void finalizeSale()} disabled={isProcessing}
                className="flex-1 h-11 rounded bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 font-black uppercase text-xs">
                {isProcessing ? 'Processando...' : 'Confirmar Pagamento'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Recibo oculto pra impressão (F7/F8) */}
      {receiptForPrint && (
        <div id="pdv2-printable-receipt" className="hidden">
          <POS2Receipt sale={receiptForPrint.sale} company={companySettings} width={receiptForPrint.width} />
        </div>
      )}
    </div>
  );
}

// Input numérico simples com forwardRef, usado no box de Qtd (aceita
// vírgula/ponto, seleciona tudo ao focar pra facilitar digitar por cima).
const Input2 = React.forwardRef<HTMLInputElement, {
  value: string; onChange: (v: string) => void; onEnter?: () => void; className?: string;
}>(({ value, onChange, onEnter, className }, ref) => (
  <input
    ref={ref}
    value={value}
    onChange={e => onChange(e.target.value.replace(/[^\d,.]/g, ''))}
    onFocus={e => e.target.select()}
    onKeyDown={e => { if (e.key === 'Enter' && onEnter) { e.preventDefault(); onEnter(); } }}
    className={className}
    inputMode="decimal"
  />
));
Input2.displayName = 'Input2';
