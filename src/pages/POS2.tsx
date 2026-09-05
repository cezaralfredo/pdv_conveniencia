import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import {
  getProducts, getCustomers, getCurrentRegister, getCurrentUser, getCompanySettings,
  getSales, submitCheckout, computeCardFee, adjustCustomerCredit, saveCustomerFast, hasPermission,
  adjustProductStock, saveOrderFast,
  Product, Customer, SaleItem, Sale, CashFlow, Order,
} from '@/store/data';
import { SIDEBAR_GROUPS } from '@/components/layout/sidebar/sidebar.config';
import { useDataSync } from '@/hooks/useDataSync';
import { formatCurrency, parseCurrency, formatCurrencyInput, generateId } from '@/lib/utils';
import { roundCurrency } from '@/lib/weight';
import { printReceipt } from '@/lib/print';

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
  const [showDropdown, setShowDropdown] = useState(false);
  const [dropdownIndex, setDropdownIndex] = useState(0);
  // Painel de atalhos (F1-F11) recolhido por padrão — só ocupa espaço
  // quando o usuário pede, deixando mais altura livre pro resto da tela
  // (ex: imagem do produto maior).
  const [showShortcuts, setShowShortcuts] = useState(false);

  const barcodeRef = useRef<HTMLInputElement>(null);
  const qtyRef = useRef<HTMLInputElement>(null);
  const priceRef = useRef<HTMLInputElement>(null);
  const customerRef = useRef<HTMLSelectElement>(null);

  const filteredProducts = useMemo(() => {
    const q = barcodeInput.trim().toLowerCase();
    if (!q) return [];
    return products
      .filter(p => p.isActive !== false)
      .filter(p =>
        p.name.toLowerCase().includes(q) ||
        String(p.code || '').includes(q) ||
        (p.barcode || '').toLowerCase().includes(q))
      .slice(0, 15);
  }, [products, barcodeInput]);

  useEffect(() => { setDropdownIndex(0); }, [barcodeInput]);
  useEffect(() => {
    document.getElementById(`pdv2-search-item-${dropdownIndex}`)?.scrollIntoView({ block: 'nearest' });
  }, [dropdownIndex]);

  const selectProduct = (p: Product) => {
    setStagedProduct(p);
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

  // priceOverride/qtyOverride existem pra quando o botão de camada de preço
  // chama commit direto no clique/Enter — setStagedPrice/setStagedQty ainda
  // não refletiram no estado nesse mesmo evento (closure antiga), então
  // passamos os valores escolhidos direto em vez de ler o estado aqui.
  const commitStagedItem = (priceOverride?: string, qtyOverride?: string) => {
    if (!stagedProduct) { barcodeRef.current?.focus(); return; }
    const qty = parseFloat((qtyOverride ?? stagedQty).replace(',', '.')) || 0;
    const price = parseCurrency(priceOverride ?? stagedPrice) || stagedProduct.sellPrice;
    if (qty <= 0) { toast.error('Quantidade inválida.'); qtyRef.current?.focus(); return; }
    if (stagedProduct.stock < qty) { toast.error(`Estoque insuficiente (${stagedProduct.stock} disponível).`); return; }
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
    setCart(prev => [...prev, item]);
    setStagedProduct(null);
    setBarcodeInput('');
    setStagedQty('1');
    setStagedPrice('');
    setTimeout(() => barcodeRef.current?.focus(), 0);
  };

  const removeSelectedRow = () => {
    if (selectedRow === null || !cart[selectedRow]) return;
    setCart(prev => prev.filter((_, i) => i !== selectedRow));
    setSelectedRow(null);
  };

  const editSelectedRowQty = () => {
    if (selectedRow === null || !cart[selectedRow]) { qtyRef.current?.focus(); return; }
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

      const newOrder: Order = {
        id: generateId(),
        date: new Date().toISOString(),
        items: cart,
        total: totalLiquido,
        discount: discountValue || 0,
        status: 'pending',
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

    const cardFeeTotal = roundCurrency(activeEntries.reduce((s, e) => s + computeCardFee(parseCurrency(e.amount), e.method, companySettings), 0));

    const newSale: Sale = {
      id: generateId(),
      date: new Date().toISOString(),
      items: cart,
      total: totalLiquido,
      paymentMethod: primaryMethod,
      discount: discountValue || 0,
      cardFee: cardFeeTotal > 0 ? cardFeeTotal : undefined,
      registerId: currentRegister?.id,
      ...(customerId ? { customerId } : {}),
      ...(selectedCustomer ? { customerName: selectedCustomer.name } : {}),
      ...(isSplit ? {
        splitAmount1: parseCurrency(activeEntries[0].amount),
        splitAmount2: roundCurrency(totalLiquido - parseCurrency(activeEntries[0].amount)),
      } : {}),
    };

    const stockChanges = cart.map(it => ({ productId: it.productId, delta: it.quantity }));

    // Lançamentos de caixa — mesmo critério do PDV normal: taxa de cartão
    // não entra no caixa (fica com a operadora), e o troco sai do valor em
    // Dinheiro antes de registrar (o caixa recebe só o líquido que fica).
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
        const net = isCardMethod(entry.method) ? roundCurrency(amt - computeCardFee(amt, entry.method, companySettings)) : amt;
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
    const sale = lastCompletedSale || (cart.length > 0 ? {
      id: 'PREVIEW', date: new Date().toISOString(), items: cart, total: totalLiquido,
      paymentMethod: entries[0].method, discount: discountValue,
    } as Sale : null);
    if (!sale) { toast.error('Nenhuma venda pra imprimir.'); return; }
    setReceiptForPrint({ sale, width });
    setTimeout(() => printReceipt('pdv2-printable-receipt'), 50);
  };

  const [receiptForPrint, setReceiptForPrint] = useState<{ sale: Sale; width: '80mm' | '58mm' } | null>(null);

  // ── Atalhos de teclado — mesma legenda mostrada na tela ──
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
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
      else if (e.key === 'F10') { e.preventDefault(); customerRef.current?.focus(); }
      else if (e.key === 'F11') { e.preventDefault(); if (cart.length === 0 || window.confirm('Cancelar/excluir a venda atual?')) resetSale(); }
      else if (e.key.toLowerCase() === 'q' && !inTextInput) { e.preventDefault(); qtyRef.current?.focus(); }
      else if (e.altKey && e.key.toLowerCase() === 'f') { e.preventDefault(); openPaymentModal(); }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cart, selectedRow, products, discountPercent, entries, totalLiquido, isProcessing]);

  useEffect(() => { barcodeRef.current?.focus(); }, []);

  const shortcuts: [string, string][] = [
    ['F1', 'Aplicar Desc. Geral %'], ['F2', 'Nova Venda'], ['F3', 'Localizar Prod.'],
    ['F4', 'Alterar Prod.'], ['F5', 'Forma Pgto'], ['F6', 'Excluir Prod.'],
    ['F7', 'Imprimir Cupom 80mm'], ['F8', 'Imprimir Cupom 58mm'], ['F9', 'Localizar Venda'],
    ['F10', 'Selecionar Cliente'], ['F11', 'Cancelar / Excluir Venda'],
    ['ALT+F', 'Finalizar Venda'], ['Q', 'Alterar Qtd'], ['P', 'Pesq. Produtos'],
  ];

  return (
    <div className="flex flex-col h-full min-h-0 overflow-hidden bg-gray-100 text-gray-900 font-sans">
      {/* ── Cabeçalho ── */}
      <div className="shrink-0 grid grid-cols-3 items-center px-4 py-3 bg-[#1A237E] text-white shadow-md">
        <div className="flex items-center gap-2">
          <button onClick={handleExit} className="text-[11px] font-bold text-gray-600 hover:text-white border border-gray-200 rounded px-2 py-1">← Sair</button>
          <button onClick={() => navigate('/painel/pdv')} className="text-[11px] font-bold text-gray-600 hover:text-white border border-gray-200 rounded px-2 py-1">PDV normal</button>
        </div>
        <div className="flex justify-center">
          <span className={`px-4 py-1 rounded font-black text-sm uppercase tracking-wide ${!currentRegister ? 'bg-gray-600 text-gray-200' : cart.length > 0 ? 'bg-red-700 text-white' : 'bg-green-700 text-white'}`}>
            {!currentRegister ? 'Caixa Fechado' : cart.length > 0 ? 'Caixa Ocupado' : 'Caixa Livre'}
          </span>
        </div>
        <div className="text-right font-mono text-xl font-bold text-yellow-300">
          {now.toLocaleTimeString('pt-BR')}
        </div>
      </div>

<div className="flex-1 min-h-0 flex bg-white overflow-hidden">

    {/* Esquerda: Marketing / Imagem (Igual SysPDV original) / Encosta no topo azul */}
    <div className="w-[400px] shrink-0 bg-[#0E154F] flex flex-col items-center justify-center p-8 relative overflow-hidden">
        <div className="absolute inset-0 bg-gradient-to-b from-[#1A237E]/50 to-black/80 z-0"></div>
        <div className="relative z-10 w-full flex flex-col items-center text-center">
            {companySettings?.logoUrl ? (
                <img src={companySettings.logoUrl} alt="Logo" className="max-w-full max-h-[300px] object-contain drop-shadow-[0_10px_35px_rgba(0,0,0,0.5)] mb-8" />
            ) : (
                <div className="w-64 h-64 border-4 border-white/20 rounded-full flex items-center justify-center mb-8">
                    <span className="text-white/50 font-black text-4xl">SYS PDV</span>
                </div>
            )}
            <h2 className="text-white pt-4 border-t border-white/10 font-bold text-2xl uppercase tracking-widest">{companySettings?.name || 'SUPERMERCADO'}</h2>
            <p className="text-blue-300 font-mono mt-2">(11) 2628-1356</p>
        </div>
    </div>

    {/* Direita: Tudo que é operacional fica aqui */}
    <div className="flex-1 min-w-0 flex flex-col bg-gray-50 border-l border-gray-300">

        {/* Mini Top-bar dentro da coluna direita (Venda / Cliente) */}
        <div className="shrink-0 flex items-center justify-between px-6 py-2 bg-white border-b border-gray-200 text-xs text-gray-700 shadow-[0_2px_4px_rgba(0,0,0,0.02)]">
            <div className="flex items-center gap-6">
                <div>
                    <span className="font-semibold text-gray-500 mr-2">Nr. Venda:</span>
                    <span className="font-mono font-bold text-black">{String(saleNumber).padStart(6, '0')}</span>
                </div>
                <div>
                    <span className="font-semibold text-gray-500 mr-2">Data:</span>
                    <span className="font-mono text-black">{now.toLocaleDateString('pt-BR')} {now.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span>
                </div>
            </div>
            <div className="flex items-center flex-1 max-w-[300px] justify-end">
                <span className="font-semibold text-gray-500 mr-2">Cliente:</span>
                <select ref={customerRef} value={customerId} onChange={e => setCustomerId(e.target.value)}
                    className="bg-transparent text-black font-bold outline-none cursor-pointer">
                    <option value="">CLIENTE PADRÃO</option>
                    {customers.map(c => <option key={c.id} value={c.id}>{c.name.toUpperCase()}</option>)}
                </select>
            </div>
        </div>

        {/* Área "Registro Atual" e Inputs Invisíveis (Simulando Painel Físico) */}
        <div className="shrink-0 bg-white border-b-2 border-gray-300 px-6 py-4 flex flex-col shadow-[0_4px_10px_rgba(0,0,0,0.03)] z-10">
            <h3 className="text-gray-400 font-bold text-[10px] uppercase tracking-wider mb-2">Registro Atual:</h3>

            <div className="flex items-center justify-center min-h-[50px] mb-4">
                <span className="text-red-700 font-black text-5xl tracking-tighter text-center">
                    {stagedProduct ? `${stagedQty} X ${stagedProduct.name.toUpperCase()}` : (cart.length > 0 ? `${cart[cart.length - 1].quantity} X ${cart[cart.length - 1].name.toUpperCase()}` : 'CAIXA LIVRE')}
                </span>
            </div>

            {/* Linha discreta de captura de inputs (O sistema precisa do input focado, mas não precisa parecer um formulário web) */}
            <div className="flex items-end justify-center gap-4 max-w-4xl mx-auto w-full pt-4 border-t border-gray-100 mt-2">
                <div className="flex flex-col items-center">
                    <label className="text-[9px] font-bold text-gray-400 uppercase tracking-wider mb-1">Quantidade</label>
                    <Input2 ref={qtyRef} value={stagedQty} onChange={setStagedQty} onEnter={() => priceRef.current?.focus()} className="w-16 text-center font-bold text-xl border-b-2 border-gray-200 focus:border-blue-600 bg-transparent text-gray-800 outline-none transition-all pb-0.5" />
                </div>

                <div className="text-xl font-bold text-gray-300 pb-1 w-6 text-center">X</div>

                <div className="flex flex-col items-center relative flex-1 max-w-[400px]">
                    <label className="text-[9px] font-bold text-gray-400 uppercase tracking-wider mb-1">Código de barras (F3)</label>
                    <input ref={barcodeRef} value={barcodeInput} onChange={e => { setBarcodeInput(e.target.value); setShowDropdown(true); setStagedProduct(null); }} onKeyDown={handleBarcodeKeyDown} onFocus={() => setShowDropdown(true)} className="w-full text-center font-bold text-xl border-b-2 border-gray-200 focus:border-blue-600 bg-transparent text-gray-800 outline-none transition-all pb-0.5 placeholder-gray-300" placeholder="Bipe aqui..." />

                    {showDropdown && filteredProducts.length > 0 && (
                        <div className="absolute z-20 top-full mt-2 w-full min-w-[500px] left-1/2 -translate-x-1/2 bg-white text-black rounded-lg shadow-2xl max-h-64 overflow-y-auto border border-gray-200">
                            {filteredProducts.map((p, i) => (
                                <button key={p.id} id={`pdv2-search-item-${i}`} onClick={() => selectProduct(p)} className={`w-full text-left px-5 py-3 text-sm border-b border-gray-100 last:border-0 flex justify-between items-center gap-4 ${i === dropdownIndex ? 'bg-blue-50 border-l-4 border-blue-600' : 'hover:bg-gray-50'}`}>
                                    <span className="truncate font-bold text-gray-700">{p.code} - {p.name}</span>
                                    <span className="font-black text-blue-700">{formatCurrency(p.sellPrice)}</span>
                                </button>
                            ))}
                        </div>
                    )}
                </div>

                <div className="text-xl font-bold text-gray-300 pb-1 w-6 text-center">X</div>

                <div className="flex flex-col items-center relative">
                    <label className="text-[9px] font-bold text-gray-400 uppercase tracking-wider mb-1">Valor Unitário</label>
                    <input ref={priceRef} value={stagedPrice} onChange={e => setStagedPrice(formatCurrencyInput(e.target.value))} onFocus={e => e.target.select()} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); commitStagedItem(); } else if (e.key === 'ArrowDown' || e.key === 'ArrowRight') { e.preventDefault(); document.getElementById('btn-add-item')?.focus(); } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') { e.preventDefault(); barcodeRef.current?.focus(); } }} className="w-28 text-center font-bold text-xl border-b-2 border-gray-200 focus:border-blue-600 bg-transparent text-gray-800 outline-none transition-all pb-0.5" />

                    {stagedProduct && (() => {
                        const tierKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
                            if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
                            e.preventDefault();
                            const all = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-pdv2-tier]'));
                            const idx = all.indexOf(e.currentTarget);
                            const next = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? all[(idx + 1) % all.length] : all[(idx - 1 + all.length) % all.length];
                            next?.focus();
                        };
                        return (
                            <div className="absolute top-full mt-2 w-[340px] flex flex-wrap gap-2 z-10 bg-white p-3 border border-gray-200 shadow-xl rounded-lg justify-center left-1/2 -translate-x-1/2">
                                <button type="button" data-pdv2-tier onKeyDown={tierKeyDown} onClick={() => { const p = Number(stagedProduct.sellPrice || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); setStagedPrice(p); commitStagedItem(p); }} className="px-3 py-1.5 rounded text-[11px] font-bold bg-white border border-blue-200 text-blue-900 hover:bg-blue-50 focus:ring-2 focus:ring-blue-500 focus:outline-none">Varejo: {formatCurrency(stagedProduct.sellPrice)}</button>
                                {stagedProduct.promoActive && stagedProduct.promoPrice > 0 && <button type="button" data-pdv2-tier onKeyDown={tierKeyDown} onClick={() => { const p = Number(stagedProduct.promoPrice || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); setStagedPrice(p); commitStagedItem(p); }} className="px-3 py-1.5 rounded text-[11px] font-bold bg-amber-50 border border-amber-300 text-amber-900 focus:ring-2 focus:ring-amber-500 focus:outline-none">Promo: {formatCurrency(stagedProduct.promoPrice)}</button>}
                                {stagedProduct.wholesalePrice > 0 && <button type="button" data-pdv2-tier onKeyDown={tierKeyDown} onClick={() => { const p = Number(stagedProduct.wholesalePrice || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); setStagedPrice(p); commitStagedItem(p); }} className="px-3 py-1.5 rounded text-[11px] font-bold bg-blue-50 border border-blue-300 text-blue-900 focus:ring-2 focus:ring-blue-500 focus:outline-none">Atac: {formatCurrency(stagedProduct.wholesalePrice)}</button>}
                                {stagedProduct.atacarejoPrice > 0 && <button type="button" data-pdv2-tier onKeyDown={tierKeyDown} onClick={() => { const p = Number(stagedProduct.atacarejoPrice || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); setStagedPrice(p); commitStagedItem(p); }} className="px-3 py-1.5 rounded text-[11px] font-bold bg-cyan-50 border border-cyan-300 text-cyan-900 focus:ring-2 focus:ring-cyan-500 focus:outline-none">Atacarejo: {formatCurrency(stagedProduct.atacarejoPrice)}</button>}
                                {stagedProduct.boxPrice > 0 && stagedProduct.boxQuantity > 0 && <button type="button" data-pdv2-tier onKeyDown={tierKeyDown} onClick={() => { const p = Number(stagedProduct.boxPrice / stagedProduct.boxQuantity).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); const q = String(stagedProduct.boxQuantity); setStagedPrice(p); setStagedQty(q); commitStagedItem(p, q); }} className="px-3 py-1.5 rounded text-[11px] font-bold bg-green-50 border border-green-300 text-green-900 focus:ring-2 focus:ring-green-500 focus:outline-none">{stagedProduct.boxType}: {formatCurrency(stagedProduct.boxPrice)} ({stagedProduct.boxQuantity}un)</button>}
                            </div>
                        );
                    })()}
                </div>

                <div className="text-xl font-bold text-gray-300 pb-1 w-6 text-center">=</div>

                <div className="flex flex-col items-center">
                    <label className="text-[9px] font-bold text-gray-400 uppercase tracking-wider mb-1">Total Item</label>
                    <div className="w-28 text-center font-bold text-xl text-gray-800 border-b-2 border-transparent pb-0.5">
                        {stagedProduct ? formatCurrency((parseFloat(stagedQty.replace(',', '.')) || 1) * stagedProduct.sellPrice) : ''}
                    </div>
                </div>

                <button id="btn-add-item" onClick={() => commitStagedItem()} className="h-9 px-4 ml-6 bg-green-700 hover:bg-green-600 text-white font-bold text-xs rounded transition-transform uppercase cursor-pointer">Adicionar</button>
            </div>
        </div>

        <div className="grid grid-cols-[50px_1fr_60px_90px_110px_110px] gap-2 px-8 py-2 bg-gray-200 text-[11px] font-black uppercase text-gray-500 border-b border-gray-300 shrink-0">
            <div>Item</div><div>Descrição</div><div>UN</div><div className="text-right">Qtd</div><div className="text-right">R$ Unit.</div><div className="text-right">R$ Total</div>
        </div>

        {/* Tabela de Itens (Branca) */}
        <div className="flex-1 overflow-y-auto relative bg-white">
            {cart.length === 0 ? (
                <div className="absolute inset-0 flex flex-col items-center justify-center opacity-30 pointer-events-none">
                    <span className="text-gray-300 font-black text-2xl uppercase tracking-widest">Aguardando Produtos</span>
                </div>
            ) : cart.map((item, idx) => (
                <div key={item.id || idx} tabIndex={0} onClick={() => setSelectedRow(idx)} onFocus={() => setSelectedRow(idx)} onKeyDown={e => { if (e.key === 'Enter' || e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); setCart(prev => prev.filter((_, i) => i !== idx)); setSelectedRow(null); barcodeRef.current?.focus(); } else if (e.key === 'ArrowDown') { e.preventDefault(); (e.currentTarget.nextElementSibling as HTMLElement)?.focus(); } else if (e.key === 'ArrowUp') { e.preventDefault(); (e.currentTarget.previousElementSibling as HTMLElement)?.focus(); } }} className={`grid grid-cols-[50px_1fr_60px_90px_110px_110px] gap-2 px-8 py-3 text-sm font-semibold border-b border-gray-100 cursor-pointer focus:outline-none transition-colors ${selectedRow === idx ? 'bg-blue-100' : 'hover:bg-gray-50'}`}>
                    <div className="text-gray-400">#{idx + 1}</div>
                    <div className="truncate flex flex-col">
                        <span className="font-bold text-gray-900 uppercase">{item.name}</span>
                        <span className="text-[10px] text-gray-400 font-mono mt-0.5">{item.code || '000000000000'}</span>
                    </div>
                    <div className="text-gray-500 uppercase">{item.unit || 'UN'}</div>
                    <div className="text-right tabular-nums">{item.quantity.toLocaleString('pt-BR', { minimumFractionDigits: item.quantity % 1 ? 3 : 0 })} un x</div>
                    <div className="text-right tabular-nums text-gray-700">{item.price.toFixed(2).replace('.', ',')}</div>
                    <div className="text-right tabular-nums font-black text-gray-900">{(item.quantity * item.price).toFixed(2).replace('.', ',')}</div>
                </div>
            ))}
        </div>

        {/* Subtotal Footer */}
        <div className="shrink-0 flex items-center justify-between px-8 py-4 border-t-2 border-gray-200 bg-gray-50 h-[100px]">
            <div className="text-gray-500 font-medium">Atendido por: <span className="text-gray-800 font-bold uppercase">{currentUser?.name || 'OPERADOR CAIXA'}</span></div>
            <div className="text-right flex items-baseline gap-4">
                <span className="text-gray-800 font-black text-4xl uppercase tracking-tighter">Subtotal</span>
                <span className="font-black tracking-tighter text-black" style={{ fontSize: '4.5rem', lineHeight: '1' }}>{formatCurrency(totalLiquido)}</span>
            </div>
        </div>
    </div>
</div>

      {/* ── Rodapé: atalhos (recolhível) + ações — uma linha só quando
          recolhido, pra não sobrar vão vazio do lado dos botões (que
          antes ficavam empilhados/bem mais altos que a barra de atalhos
          fechada). ── */}
      <div className="shrink-0 flex flex-col gap-2 px-3 pb-3">
        <div className="flex items-center gap-3">
          <button type="button" onClick={() => setShowShortcuts(v => !v)}
            className="flex-1 h-10 flex items-center justify-between px-3 rounded bg-white border border-gray-200 shadow-sm text-gray-800 text-xs font-bold text-gray-600 hover:bg-blue-800/50 transition-colors">
            <span>⌨ Atalhos (F1-F11)</span>
            <span className="text-gray-400">{showShortcuts ? '▲ recolher' : '▼ expandir'}</span>
          </button>
          <div className="flex gap-2 shrink-0">
            <button onClick={resetSale} className="h-10 px-4 rounded bg-blue-700 hover:bg-blue-600 font-black uppercase text-xs whitespace-nowrap">Nova Venda</button>
            <button onClick={openSaveOrder} className="h-10 px-4 rounded bg-indigo-600 hover:bg-indigo-500 font-black uppercase text-xs whitespace-nowrap">Salvar Pedido</button>
            <button onClick={openPaymentModal} disabled={isProcessing}
              className="h-10 px-4 rounded bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 font-black uppercase text-xs whitespace-nowrap">
              Finalizar Venda
            </button>
            <button onClick={() => navigate('/painel/pdv')} className="h-10 px-4 rounded bg-gray-600 hover:bg-gray-500 font-black uppercase text-xs whitespace-nowrap">Tela vendas completa</button>
            <button onClick={() => { if (cart.length === 0 || window.confirm('Sair do PDV 2? A venda em andamento será perdida.')) handleExit(); }}
              className="h-10 px-4 rounded bg-red-700 hover:bg-red-600 font-black uppercase text-xs whitespace-nowrap">Sair</button>
          </div>
        </div>
        {showShortcuts && (
          <div className="grid grid-cols-4 gap-x-6 gap-y-1 p-2 bg-white border border-gray-200 shadow-sm text-gray-800 rounded">
            {shortcuts.map(([key, label]) => (
              <div key={key} className="flex items-center gap-2 text-xs">
                <kbd className="bg-blue-950 border border-blue-600 text-yellow-300 font-black px-1.5 py-0.5 rounded w-16 text-center shrink-0">{key}</kbd>
                <span className="text-gray-700">{label}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Modal Salvar Pedido — pedido pendente, cliente/entrega/pagamento
          opcionais (podem ser definidos depois em Pedidos). */}
      {isSaveOrderOpen && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4"
          onClick={e => { if (e.target === e.currentTarget) setIsSaveOrderOpen(false); }}>
          <div className="bg-white border-2 border-gray-300 shadow-xl rounded-lg w-full max-w-md text-gray-900">
            <div className="flex items-center justify-between px-4 py-3 border-b border-blue-800">
              <h3 className="font-black uppercase text-sm">Salvar Pedido</h3>
              <button onClick={() => setIsSaveOrderOpen(false)} className="text-gray-500 hover:text-white text-xl leading-none">×</button>
            </div>
            <div className="p-4 space-y-3">
              <div>
                <label className="block text-[10px] font-bold text-gray-500 uppercase mb-1">Nome do Cliente</label>
                <input value={orderCustomerName} onChange={e => setOrderCustomerName(e.target.value)}
                  className="w-full h-10 px-3 rounded bg-white text-black" placeholder="Quem vai retirar/receber" autoFocus />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-gray-500 uppercase mb-1">Telefone</label>
                <input value={orderCustomerPhone} onChange={e => setOrderCustomerPhone(e.target.value)}
                  className="w-full h-10 px-3 rounded bg-white text-black" placeholder="(00) 00000-0000" />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-gray-500 uppercase mb-1">Endereço (se for entrega)</label>
                <input value={orderCustomerAddress} onChange={e => setOrderCustomerAddress(e.target.value)}
                  className="w-full h-10 px-3 rounded bg-white text-black" placeholder="Rua, número, bairro..." />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-gray-500 uppercase mb-1">Forma de Pagamento</label>
                <select value={orderPaymentMethod} onChange={e => setOrderPaymentMethod(e.target.value as PaymentMethod | '')}
                  className="w-full h-10 px-3 rounded bg-white text-black font-semibold">
                  <option value="">— A definir depois —</option>
                  {PAYMENT_METHODS.map(m => <option key={m} value={m}>{m}</option>)}
                </select>
              </div>
              <p className="text-[11px] text-gray-500">
                Total do pedido: <strong className="text-gray-900">{formatCurrency(totalLiquido)}</strong> — o estoque já sai agora; o pedido fica pendente em <strong>Pedidos</strong> até ser confirmado/entregue.
              </p>
            </div>
            <div className="flex gap-2 px-4 pb-4">
              <button onClick={() => setIsSaveOrderOpen(false)} className="flex-1 h-10 rounded bg-gray-600 hover:bg-gray-500 font-black uppercase text-xs">Cancelar</button>
              <button onClick={() => void confirmSaveOrder()} disabled={isSavingOrder}
                className="flex-1 h-10 rounded bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 font-black uppercase text-xs">
                {isSavingOrder ? 'Salvando...' : 'Confirmar'}
              </button>
            </div>
          </div>
        </div>
      )}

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
          <div style={{ width: receiptForPrint.width === '80mm' ? '80mm' : '58mm', fontFamily: 'monospace', fontSize: 12, color: '#000' }}>
            <p style={{ textAlign: 'center', fontWeight: 'bold' }}>{companySettings?.name || 'Geladão Sul'}</p>
            <p style={{ textAlign: 'center' }}>{new Date(receiptForPrint.sale.date).toLocaleString('pt-BR')}</p>
            <hr />
            {receiptForPrint.sale.items.map((it, i) => (
              <p key={i}>{it.quantity}x {it.name} — {formatCurrency(it.quantity * it.price)}</p>
            ))}
            <hr />
            <p style={{ fontWeight: 'bold' }}>TOTAL: {formatCurrency(receiptForPrint.sale.total)}</p>
            <p>Pagamento: {receiptForPrint.sale.paymentMethod}</p>
          </div>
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
