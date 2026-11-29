import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { getOrders, saveOrderFast, cancelPresale, Order, OrderPayment, getCustomers, Customer, getProducts, getCurrentUser, addCashFlowEntry, getCurrentRegister, loadHistoricalData, isOrdersLoaded, submitCheckout, adjustCustomerCredit, Sale, fetchCancelledOrders, isManagerialRole, type CancelledOrder } from '@/store/data';
import { useDataSync } from '@/hooks/useDataSync';
import { Button } from '@/components/ui/button';
import { useNavigate } from 'react-router-dom';
import {
  Search, ShoppingBag, CheckCircle2, X, Clock, Trash2, Edit, AlertCircle,
  Truck, ChefHat, Printer, DollarSign, CreditCard, Eye, Phone, Package, MessageCircle, Image as ImageIcon, CalendarClock
} from 'lucide-react';
import { formatCurrency, formatProductDisplay, getDisplayQuantity, parseCurrency, formatCurrencyInput, matchesSearch, generateId } from '@/lib/utils';
import { roundCurrency } from '@/lib/weight';
import { motion, AnimatePresence } from 'motion/react';
const AdminAuthModal = React.lazy(() => import('@/components/AdminAuthModal').then(module => ({ default: module.AdminAuthModal })));
import { acknowledgeIFoodOrder } from '@/services/integrations/ifood';
import { printReceipt } from '@/lib/print';
import { OrderReceiptBody, useOrderShare } from '@/components/OrderShare';
import { parseBottlesInfo } from '@shared/bottles.js';
import { dueInfo, formatDueDate } from '@shared/paymentDue.js';
import { getCompanySettings, CompanySettings } from '@/store/data';
import { toast } from 'sonner';
import { isOpenOrderStatus } from '@shared/orders.js';
import { buildPaymentCashFlowEntries } from '@shared/cardFee.js';

// Pedido ainda em andamento (regra em shared/orders.js)
const isPending = isOpenOrderStatus;


const SOURCE_LABEL: Record<string, string> = { catalog: 'Catálogo', atacado: 'Atacado', ifood: 'iFood', ze: 'Zé Delivery', pos: 'PDV', local: 'PDV' };

// Aba "Cancelados": pedidos cancelados nos últimos N dias, com quem cancelou
// e quando. Só leitura (o cancelamento já devolveu o estoque reservado).
function CancelledOrdersList({ search }: { search: string }) {
  const [days, setDays] = useState(7);
  const [rows, setRows] = useState<CancelledOrder[] | null>(null);
  const [error, setError] = useState(false);

  const load = useCallback(async () => {
    const data = await fetchCancelledOrders(days);
    if (data) { setRows(data); setError(false); } else setError(true);
  }, [days]);

  useEffect(() => { setRows(null); void load(); }, [load]);
  // Cancelou um pedido em outra tela/terminal: atualiza
  useDataSync(useMemo(() => ['ordersUpdated'], []), () => { void load(); });

  const raw = search.trim();
  const lc = raw.toLowerCase();
  const list = (rows || []).filter(o => {
    const num = o.orderNumber ? String(o.orderNumber) : '';
    return (
      !raw ||
      matchesSearch([o.customerName, o.cancelledBy], raw) ||
      o.id.toLowerCase().includes(lc) ||
      num.includes(lc) ||
      `#${num}`.includes(lc)
    );
  });
  const total = list.reduce((s, o) => s + (Number(o.total) || 0), 0);
  const fmt = (d: string) => new Date(d).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const dayBtn = (active: boolean) =>
    `h-9 px-3.5 rounded-[9px] text-[13px] font-extrabold transition-colors ${active ? 'bg-zinc-900 text-stone-50' : 'text-zinc-700 hover:bg-white'}`;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="group" aria-label="Período" className="flex items-center gap-1 rounded-xl bg-[#f4f3ef] p-1">
          {[1, 7, 30, 90].map(d => (
            <button key={d} type="button" onClick={() => setDays(d)} className={dayBtn(days === d)}>
              {d === 1 ? 'Hoje' : `${d} dias`}
            </button>
          ))}
        </div>
        {rows && (
          <span className="text-[13px] font-bold text-zinc-600">
            {list.length} {list.length === 1 ? 'pedido cancelado' : 'pedidos cancelados'} · {formatCurrency(total)}
          </span>
        )}
      </div>

      {error ? (
        <p className="py-10 text-center text-sm font-bold text-red-700">Não foi possível carregar os cancelados. Tente de novo.</p>
      ) : !rows ? (
        <p className="py-10 text-center text-sm font-bold text-zinc-500">Carregando...</p>
      ) : list.length === 0 ? (
        <div className="py-12 text-center">
          <X className="mx-auto mb-3 h-10 w-10 text-zinc-300" />
          <p className="text-base font-extrabold text-zinc-700">Nenhum pedido cancelado no período</p>
        </div>
      ) : (
        list.map(o => (
          <div key={o.id} className="rounded-[18px] border border-red-100 bg-red-50/40 p-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0 flex-1">
                <div className="mb-1 flex flex-wrap items-center gap-2">
                  <span className="rounded-md bg-white px-1.5 py-0.5 text-xs font-extrabold tabular-nums text-zinc-600">#{o.orderNumber || o.id.slice(-6)}</span>
                  <span className="rounded-md bg-red-100 px-2 py-0.5 text-[11px] font-extrabold uppercase text-red-800">Cancelado</span>
                  {o.source && SOURCE_LABEL[o.source] && (
                    <span className="rounded-md bg-white px-2 py-0.5 text-[11px] font-extrabold text-zinc-600">{SOURCE_LABEL[o.source]}</span>
                  )}
                </div>
                <h3 className="truncate text-lg font-extrabold text-zinc-900">{o.customerName || 'Cliente Padrão'}</h3>
                <p className="text-xs font-semibold text-zinc-600">
                  Feito em {fmt(o.date)} · <b className="text-red-800">cancelado em {fmt(o.cancelledAt)}{o.cancelledBy ? ` por ${o.cancelledBy}` : ''}</b>
                </p>
                <div className="mt-2 flex flex-wrap gap-1">
                  {(o.items || []).map((it: any, i: number) => (
                    <span key={i} className="rounded-md bg-white px-2 py-0.5 text-xs font-semibold text-zinc-700">
                      {Number(it.quantity)}× {it.name || it.productName}
                    </span>
                  ))}
                </div>
              </div>
              <span className="font-display text-[22px] font-extrabold tabular-nums text-red-700 line-through decoration-2">{formatCurrency(Number(o.total) || 0)}</span>
            </div>
          </div>
        ))
      )}
    </div>
  );
}

export default function Orders() {
  const [tab, setTab] = useState<'open' | 'cancelled'>('open');
  // Aba "Cancelados" só para administrador e gerente (o servidor também barra)
  // Admin/gerente logado: vê cancelados e dá baixa em "já pago" sem senha
  const canSeeCancelled = isManagerialRole(getCurrentUser()?.roleId || '');
  const navigate = useNavigate();
  const [orders, setOrders] = useState<Order[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [search, setSearch] = useState('');
  const [orderToCancel, setOrderToCancel] = useState<string | null>(null);
  const [isCancelling, setIsCancelling] = useState(false);
  const [viewingOrder, setViewingOrder] = useState<Order | null>(null);
  const [alertMessage, setAlertMessage] = useState('');
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [products, setProducts] = useState<any[]>([]);
  const [companySettings, setCompanySettings] = useState<CompanySettings | null>(null);
  const [printingOrder, setPrintingOrder] = useState<Order | null>(null);
  // "Copiar imagem" do comprovante (+ janela de conferência e botão do WhatsApp)
  const { handleShare, sharingOrderId, shareButtonLabel, shareUi } = useOrderShare();
  const [paymentOrderId, setPaymentOrderId] = useState<string | null>(null);
  const [paymentAmount, setPaymentAmount] = useState('');
  const [receivingPayment, setReceivingPayment] = useState(false);
  const receivingPaymentRef = useRef(false);
  const [paymentMethod, setPaymentMethod] = useState<string>('Dinheiro');
  const [confirmingOrderId, setConfirmingOrderId] = useState<string | null>(null);
  // "Já pago": pedido que o cliente pagou antes e ninguém deu baixa
  const [paidBeforeOrder, setPaidBeforeOrder] = useState<Order | null>(null);
  const [paidBeforeMethod, setPaidBeforeMethod] = useState('Pix');
  const [isPaidBeforeAuthOpen, setIsPaidBeforeAuthOpen] = useState(false);
  const [dataLoading, setDataLoading] = useState(() => !isOrdersLoaded());

  useEffect(() => {
    void loadHistoricalData(['orders'])
      .then(() => {
        setDataLoading(false);
      })
      .catch((error) => {
        setDataLoading(false);
      });
    setOrders(getOrders().filter(o => isPending(o.status)));
    setCustomers(getCustomers());
    setProducts(getProducts());
    setCompanySettings(getCompanySettings());
  }, []);

  const syncEvents = useMemo(() => ['ordersUpdated', 'customersUpdated', 'productsUpdated', 'settingsUpdated', 'companySettingsUpdated'], []);
  useDataSync(syncEvents, () => {
    setOrders(getOrders().filter(o => isPending(o.status)));
    setCustomers(getCustomers());
    setProducts(getProducts());
    setCompanySettings(getCompanySettings());
  });

  const resolveItemData = (item: any) => {
    const product = products.find(p => p.id === item.productId);
    const price = Number(item.price ?? item.unitPrice ?? product?.sellPrice ?? 0);
    return {
      ...item,
      name: item.name || item.productName || product?.name || 'Produto Não Identificado',
      code: item.code ?? product?.code,
      price: price,
      quantity: Number(item.quantity || 1),
      unit: item.unit || product?.unit,
      boxQuantity: item.boxQuantity || product?.boxQuantity,
      isWholesale: item.isWholesale ?? (price !== product?.sellPrice),
      isBox: item.isBox ?? false
    };
  };

  const customerMap = useMemo(() => new Map(customers.map(c => [c.id, c])), [customers]);

  const orderNumberMap = useMemo(() => {
    const all = [...orders].sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
    const map = new Map<string, string>();
    let fallbackCounter = 1;
    for (const o of all) {
      if (o.orderNumber != null && Number(o.orderNumber) > 0) {
        map.set(o.id, String(o.orderNumber));
        fallbackCounter = Math.max(fallbackCounter, Number(o.orderNumber) + 1);
      } else {
        map.set(o.id, String(fallbackCounter));
        fallbackCounter++;
      }
    }
    return map;
  }, [orders]);

  const getOrderNumber = useCallback((order: Order | null | undefined): string => {
    if (!order) return '';
    if (order.orderNumber != null && Number(order.orderNumber) > 0) {
      return String(order.orderNumber);
    }
    if (order.id && orderNumberMap.has(order.id)) {
      return orderNumberMap.get(order.id)!;
    }
    return order.id ? order.id.slice(-6).toUpperCase() : '1';
  }, [orderNumberMap]);

  const filteredOrders = useMemo(() => {
    const lc = search.toLowerCase().trim();
    return orders
      .filter(order => {
        const customer = customerMap.get(order.customerId || '');
        const customerName = order.customerName ? order.customerName.toLowerCase() : (customer ? (customer.name || '').toLowerCase() : '');
        const orderId = (order.id || '').toLowerCase();
        const num = getOrderNumber(order);
        return customerName.includes(lc) || orderId.includes(lc) || num.includes(lc) || `#${num}`.includes(lc);
      })
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  }, [orders, customerMap, search, getOrderNumber]);

  const handleCancelOrder = (id: string) => {
    const user = getCurrentUser();
    const isRestricted = !isManagerialRole(user?.roleId || '');

    setOrderToCancel(id);
    
    if (isRestricted) {
      setShowAuthModal(true);
    }
  };

  const confirmCancelOrder = async () => {
    // F9 (auditoria de estoque): cancelamento agora é uma chamada atômica
    // única no servidor (checagem de status + devolução de estoque, kits
    // expandidos nos componentes reais, tudo na mesma transação) — ver
    // POST /api/presales/:id/cancel. Substitui as duas chamadas separadas
    // (ajustar estoque + salvar pedido) que não protegiam contra duas
    // tentativas de cancelamento simultâneas da mesma ordem.
    if (!orderToCancel || isCancelling) return;
    const idToCancel = orderToCancel;
    setOrderToCancel(null);
    setIsCancelling(true);

    try {
      const result = await cancelPresale(idToCancel);
      if (!result.ok) {
        toast.error(result.error || 'Erro ao cancelar pedido. Verifique a conexão e tente novamente.');
        return;
      }

      setOrders(prev => prev.filter(o => isPending(o.status) && o.id !== idToCancel));
    } finally {
      setIsCancelling(false);
    }
  };

  const handlePrint = (order: Order) => {
    setPrintingOrder(order);
    setTimeout(() => {
      printReceipt('printable-order-receipt');
    }, 100);
  };


  const openPaymentModal = (order: Order) => {
    const paidSoFar = (order.payments || []).reduce((s, p) => s + p.amount, 0);
    const remaining = order.total - paidSoFar;
    setPaymentAmount(formatCurrencyInput(String(remaining.toFixed(2))));
    setPaymentMethod('Dinheiro');
    setPaymentOrderId(order.id);
  };

  const handleConfirmPayment = async () => {
    // Trava síncrona contra clique repetido (o pedido #415 chegou a receber
    // 3x o próprio valor em 40 segundos)
    if (!paymentOrderId || receivingPaymentRef.current) return;
    let amount = parseCurrency(paymentAmount);
    if (amount <= 0) return;

    const allOrders = getOrders();
    const order = allOrders.find(o => o.id === paymentOrderId);
    if (!order) return;

    const currentRegister = getCurrentRegister();
    // Sem caixa aberto o dinheiro entrava sem caixa e ficava fora do fechamento
    if (!currentRegister) {
      toast.error('Abra o caixa antes de receber pagamento.');
      return;
    }

    // Nunca recebe mais do que falta. Em dinheiro, o excedente é troco: lança
    // só o que fica e avisa quanto devolver.
    const paidSoFar = (order.payments || []).reduce((s, p) => s + (p.amount || 0), 0);
    const remaining = roundCurrency(order.total - paidSoFar);
    if (remaining <= 0.004) {
      toast.error('Este pedido já está totalmente pago.');
      return;
    }
    let change = 0;
    if (amount > remaining + 0.004) {
      if (paymentMethod !== 'Dinheiro') {
        toast.error(`Valor maior que o saldo a receber (${formatCurrency(remaining)}).`);
        return;
      }
      change = roundCurrency(amount - remaining);
      amount = remaining;
    }

    const newPayment: OrderPayment = {
      id: crypto.randomUUID(),
      date: new Date().toISOString(),
      amount,
      paymentMethod,
      registerId: currentRegister?.id,
    };

    const changedOrder = { ...order, payments: [...(order.payments || []), newPayment] };
    const orderNum = `#${getOrderNumber(changedOrder)}`;
    const newEntry = {
      id: crypto.randomUUID(),
      type: 'in' as const,
      amount,
      description: `Pagamento Parcial Pedido ${orderNum}`,
      date: new Date().toISOString(),
      registerId: currentRegister.id,
      paymentMethod,
      orderId: order.id,
    };

    receivingPaymentRef.current = true;
    setReceivingPayment(true);
    try {
      // 1º o dinheiro no caixa (é o que vale); só depois marca no pedido.
      // Antes nada era esperado: se a conexão falhasse, a tela mostrava
      // "recebido" sem nada gravado — e o operador recebia de novo.
      const flowOk = await addCashFlowEntry(newEntry);
      if (!flowOk) {
        toast.error('Não foi possível registrar o recebimento. Verifique a conexão e tente de novo.');
        return;
      }
      const orderOk = await saveOrderFast(changedOrder);
      if (!orderOk) {
        toast.warning('Recebimento lançado no caixa, mas o pedido não atualizou. Recarregue a página antes de receber de novo.', { duration: 10000 });
      }
      setOrders(getOrders().filter(o => isPending(o.status)));
      setPaymentOrderId(null);
      setPaymentAmount('');
      if (change > 0) toast.success(`Recebido ${formatCurrency(amount)}. Troco: ${formatCurrency(change)}`, { duration: 8000 });
      else toast.success(`Recebido ${formatCurrency(amount)}`);
    } finally {
      receivingPaymentRef.current = false;
      setReceivingPayment(false);
    }
  };

  // Confirma um pedido pré-finalizado no PDV (troco/maquininha pendente):
  // monta a Sale a partir dos dados de pagamento já gravados no pedido e
  // chama o mesmo endpoint atômico do checkout do PDV — o estoque NÃO é
  // debitado de novo (já foi baixado quando o pedido foi pré-finalizado).
  const confirmPreFinalizedOrder = async (order: Order) => {
    if (confirmingOrderId) return;
    const currentRegister = getCurrentRegister();
    if (!currentRegister) {
      toast.error('Abra o caixa antes de confirmar o pagamento.');
      return;
    }
    setConfirmingOrderId(order.id);
    try {
      // `order.total` é o valor CHEIO do pedido (mesma convenção de Sale.total
      // — bate com os itens). Se o pedido já tinha pagamento parcial recebido
      // antes da pré-finalização (via "Receber"), só o que falta é que entra
      // no caixa agora — senão o valor já recebido seria cobrado de novo.
      const alreadyPaid = (order.payments || []).reduce((s, p) => s + (p.amount || 0), 0);
      const amountDueNow = roundCurrency(order.total - alreadyPaid);

      const sale: Sale = {
        id: order.id,
        date: new Date().toISOString(),
        items: order.items,
        total: order.total,
        paymentMethod: order.paymentMethod as Sale['paymentMethod'],
        deliveryFee: order.deliveryFee,
        discount: order.discount,
        cardFee: order.cardFee,
        cardMachineFee: order.cardMachineFee,
        cardBrand: order.cardBrand,
        cardInstallments: order.cardInstallments,
        usedCredit: order.usedCredit,
        splitAmount1: order.splitAmount1,
        splitAmount2: order.splitAmount2,
        registerId: currentRegister.id,
        customerId: order.customerId,
        customerName: order.customerName,
        deliveryAddress: order.customerAddress,
        presaleId: order.id,
      } as any;

      const cashFlowEntries = buildPaymentCashFlowEntries({
        paymentMethod: order.paymentMethod || '',
        total: amountDueNow,
        cardFee: order.cardFee,
        splitAmount1: order.splitAmount1,
        splitAmount2: order.splitAmount2,
        registerId: currentRegister.id,
        companySettings,
        descriptionPrefix: 'Venda',
        newId: generateId,
      });

      const result = await submitCheckout(sale, [], cashFlowEntries);
      if (!result.ok) {
        toast.error(result.error || 'Erro ao confirmar pagamento do pedido.');
        return;
      }

      // A venda leva o valor CHEIO do pedido (linha 542) — o /api/checkout
      // estorna atomicamente, na mesma transação, qualquer pagamento parcial
      // já recebido antes (via "Receber"), já que o valor dele passa a estar
      // embutido nesse total. Sem isso, contava duas vezes no caixa.

      if (order.customerId) {
        const troco = order.paymentMethod !== 'Pagar Depois' && (order.amountReceived || 0) > amountDueNow
          ? (order.amountReceived || 0) - amountDueNow
          : 0;
        if (order.changeAsCredit && troco > 0) {
          const creditResult = await adjustCustomerCredit(order.customerId, troco, order.id);
          if (!creditResult.ok) toast.error(creditResult.error || 'Erro ao creditar troco ao cliente.');
        }
      }

      setOrders(prev => prev.filter(o => o.id !== order.id));
      toast.success('Pedido confirmado! Venda lançada no caixa.');
    } finally {
      setConfirmingOrderId(null);
    }
  };

  // Pedido que o cliente JÁ PAGOU ANTES: vira venda e baixa o estoque, mas
  // nada entra no caixa de hoje (o servidor grava o valor inteiro como já
  // recebido e confere o token da senha do gerente — ver checkout.routes).
  const finalizePaidBefore = async (order: Order, method: string, managerApprovalToken?: string) => {
    if (confirmingOrderId) return;
    setConfirmingOrderId(order.id);
    try {
      const cardFee = Number(order.cardFee) || 0;
      const sale: Sale = {
        id: generateId(),
        date: new Date().toISOString(),
        items: order.items,
        // Sem taxa de cartão: nada passa na maquininha agora
        total: roundCurrency(Math.max(0, order.total - cardFee)),
        paymentMethod: method as Sale['paymentMethod'],
        deliveryFee: order.deliveryFee,
        discount: order.discount,
        usedCredit: order.usedCredit,
        registerId: getCurrentRegister()?.id,
        customerId: order.customerId,
        customerName: order.customerName,
        deliveryAddress: order.customerAddress,
        presaleId: order.id,
        notes: order.notes || undefined,
      } as any;
      // Cascos combinados no pedido continuam pendentes no nome do cliente
      // (sem caução — não há cobrança agora).
      const bottles = parseBottlesInfo(order.bottlesInfo);
      const pendingLines = (bottles?.lines || []).filter(l => l.pending > 0);
      const hasCustomer = !!order.customerId || !!String(order.customerName || '').trim();
      const bottlesPayload = pendingLines.length > 0 && hasCustomer ? {
        loans: pendingLines.map(l => ({ productId: l.productId, productName: l.productName, quantity: l.pending, depositPerUnit: 0 })),
        depositTotal: 0,
        depositPaymentMethod: null,
        notes: bottles?.notes || null,
      } : undefined;

      const result = await submitCheckout(sale, [], [], bottlesPayload, { method, managerApprovalToken });
      if (!result.ok) {
        toast.error(result.error || 'Erro ao dar baixa no pedido.');
        return;
      }
      setOrders(prev => prev.filter(o => o.id !== order.id));
      toast.success(`Pedido #${getOrderNumber(order)} concluído como pago antes (${method}). Não entrou no caixa de hoje.`);
    } finally {
      setConfirmingOrderId(null);
    }
  };

  // Desfaz uma pré-finalização feita por engano: volta o pedido para 'pending'
  // e apaga os dados de pagamento (troco/maquininha). Os itens e o estoque já
  // baixado NÃO são mexidos — só o pagamento é removido.
  const clearOrderPayment = async (order: Order) => {
    const cleared = {
      ...order,
      status: 'pending',
      paymentMethod: null,
      cardFee: 0,
      amountReceived: null,
      splitAmount1: null,
      splitAmount2: null,
      usedCredit: null,
      changeAsCredit: false,
    } as any as Order;

    const saved = await saveOrderFast(cleared);
    if (!saved) {
      toast.error('Erro ao limpar pagamento do pedido.');
      return;
    }
    setOrders(prev => prev.map(o => o.id === order.id ? cleared : o));
    toast.success('Pagamento removido — pedido voltou para pendente.');
  };


  return (
    <div className="pg-page">
      <div className="pg-head">
        <div>
          <h1 className="pg-title">Pedidos</h1>
          <p className="pg-sub">
            {!dataLoading && filteredOrders.length > 0
              ? `${filteredOrders.length} ${filteredOrders.length === 1 ? 'pedido em aberto' : 'pedidos em aberto'} · finalize, receba ou despache`
              : 'Pedidos salvos no PDV e recebidos do iFood, Zé e catálogo.'}
          </p>
        </div>
      </div>

      <section className="gs-card overflow-hidden">
        <div className="pg-toolbar">
          <div role="tablist" aria-label="Pedidos" className="pg-seg">
            <button
              type="button" role="tab" aria-selected={tab === 'open'} onClick={() => setTab('open')}
              className={`pg-segb ${tab === 'open' ? 'is-on' : ''}`}
            >
              Em aberto
              {filteredOrders.length > 0 && <span className="pg-badge">{filteredOrders.length}</span>}
            </button>
            {canSeeCancelled && (
              <button
                type="button" role="tab" aria-selected={tab === 'cancelled'} onClick={() => setTab('cancelled')}
                className={`pg-segb ${tab === 'cancelled' ? 'is-on' : ''}`}
              >
                Cancelados
              </button>
            )}
          </div>
          <div className="pg-search od-search">
            <Search />
            <input
              aria-label="Buscar pedidos"
              placeholder="Buscar por cliente ou número"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </div>
        <div className="od-body">
          {tab === 'cancelled' && canSeeCancelled ? (
            <CancelledOrdersList search={search} />
          ) : dataLoading ? (
            <div className="pg-empty">Carregando pedidos...</div>
          ) : filteredOrders.length === 0 ? (
            <div className="pg-empty">
              <ShoppingBag className="w-10 h-10 mx-auto mb-3 opacity-40" />
              <p>Nenhum pedido em aberto</p>
              <p className="text-sm mt-1">Os pedidos salvos no PDV aparecerão aqui.</p>
            </div>
          ) : (
            <div className="od-grid">
              {filteredOrders.map(order => {
                const customer = customerMap.get(order.customerId || '');
                const displayName = order.customerName || (customer ? customer.name : 'Cliente Padrão');
                const paidSoFar = (order.payments || []).reduce((s, p) => s + p.amount, 0);
                const remaining = order.total - paidSoFar;
                const source = order.source === 'ifood' ? { label: 'iFood', cls: 'is-red' }
                  : order.source === 'catalog' ? { label: 'Pedido online', cls: 'is-blue' }
                  : order.source === 'ze' ? { label: 'Zé Delivery', cls: 'is-orange' }
                  : order.source === 'atacado' ? { label: 'Catálogo atacado', cls: '' }
                  : null;
                const status = order.status === 'awaiting_confirmation' ? { label: 'Aguardando confirmação', cls: 'is-orange', Icon: Clock }
                  : order.status === 'confirming' ? { label: 'Confirmando', cls: 'is-blue', Icon: Clock }
                  : order.status === 'preparing' ? { label: 'Preparando', cls: 'is-orange', Icon: ChefHat }
                  : order.status === 'dispatched' ? { label: 'Despachado', cls: 'is-purple', Icon: Truck }
                  : null;
                const bottles = parseBottlesInfo(order.bottlesInfo);
                // Só mostra enquanto falta pagar
                const due = remaining > 0.005 ? dueInfo(order.paymentDueDate) : null;
                return (
                  <article key={order.id} className="od-card">
                    <div className="od-top">
                      <span className="od-num">#{getOrderNumber(order)}</span>
                      <span className="od-date">
                        {new Date(order.date).toLocaleDateString('pt-BR')} · {new Date(order.date).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </span>
                      {/* Selo de origem: só para as origens conhecidas */}
                      {source && <span className={`pg-tag ${source.cls}`}>{source.label}</span>}
                      {status && <span className={`pg-tag ${status.cls}`}><status.Icon className="w-3.5 h-3.5" />{status.label}</span>}
                      {due && (
                        <span
                          className={`pg-tag ${due.status === 'late' ? 'is-red' : due.status === 'today' ? 'is-orange' : 'is-blue'}`}
                          title={`Cliente vai pagar em ${formatDueDate(due.day)}`}
                        >
                          <CalendarClock className="w-3.5 h-3.5" />{due.label}
                        </span>
                      )}
                      {bottles && (
                        <span className="pg-tag is-orange">
                          {bottles.pendingCount} {bottles.pendingCount === 1 ? 'casco' : 'cascos'}
                          {bottles.depositTotal > 0 ? ` · caução ${formatCurrency(bottles.depositTotal)}` : ''}
                        </span>
                      )}
                      {/* Ações secundárias no canto de cima; embaixo ficam só os botões principais */}
                      <div className="od-icons">
                        <button type="button" className="pg-iconbtn" title="Ver pedido" aria-label="Ver pedido" onClick={() => setViewingOrder(order)}>
                          <Eye />
                        </button>
                        <button type="button" className="pg-iconbtn" title="Imprimir" aria-label="Imprimir" onClick={() => handlePrint(order)}>
                          <Printer />
                        </button>
                        <button
                          type="button"
                          className="pg-iconbtn is-whatsapp"
                          title={sharingOrderId === order.id ? 'Gerando...' : `${shareButtonLabel} do pedido para o WhatsApp`}
                          aria-label={`${shareButtonLabel} do pedido para o WhatsApp`}
                          disabled={sharingOrderId === order.id}
                          onClick={() => handleShare(order, getOrderNumber(order))}
                        >
                          <MessageCircle />
                        </button>
                        <button type="button" className="pg-iconbtn" title="Editar no PDV" aria-label="Editar no PDV" onClick={() => navigate('/painel/pdv', { state: { editOrder: order } })}>
                          <Edit />
                        </button>
                        <button type="button" className="pg-iconbtn is-danger" title="Cancelar pedido" aria-label="Cancelar pedido" onClick={() => handleCancelOrder(order.id)}>
                          <Trash2 />
                        </button>
                      </div>
                    </div>

                    <div className="od-mid">
                      <div className="min-w-0">
                        <h3 className="od-name">{displayName}</h3>
                        <div className="od-meta">
                          {order.customerPhone && <span><Phone className="w-3.5 h-3.5" /> {order.customerPhone}</span>}
                          <span><Package className="w-3.5 h-3.5" /> {order.items.length} {order.items.length === 1 ? 'item' : 'itens'}</span>
                          {order.customerAddress && <span className="od-addr"><Truck className="w-3.5 h-3.5" /> {order.customerAddress}</span>}
                        </div>
                      </div>
                      <div className="od-total">
                        <b>{formatCurrency(order.total)}</b>
                        {paidSoFar > 0 ? (
                          <span>
                            <em className="is-green">Pago {formatCurrency(paidSoFar)}</em>
                            {remaining > 0.009 ? <em className="is-orange"> · falta {formatCurrency(remaining)}</em> : <em className="is-green"> · quitado</em>}
                          </span>
                        ) : (
                          <span>Total do pedido</span>
                        )}
                      </div>
                    </div>

                    <div className="od-actions">
                      <button type="button" className="pg-btn is-green" onClick={() => openPaymentModal(order)}>
                        <DollarSign /> Receber
                      </button>
                      {(order.status === 'pending' || order.status === 'dispatched') && (
                        <button
                          type="button"
                          className="pg-btn od-paid"
                          title="O cliente já pagou antes: dar baixa sem entrar no caixa de hoje"
                          disabled={confirmingOrderId === order.id}
                          onClick={() => { setPaidBeforeMethod('Pix'); setPaidBeforeOrder(order); }}
                        >
                          <CheckCircle2 /> {confirmingOrderId === order.id ? 'Dando baixa...' : 'Já pago'}
                        </button>
                      )}
                      {order.status === 'confirming' && (
                        <button
                          type="button"
                          className="pg-btn is-primary od-main"
                          onClick={() => {
                            saveOrderFast({ ...order, status: 'preparing' });
                            if (order.source === 'ifood') acknowledgeIFoodOrder(order.id, 'CONFIRM');
                          }}
                        >
                          <CheckCircle2 /> Confirmar
                        </button>
                      )}
                      {order.status === 'preparing' && (
                        <button
                          type="button"
                          className="pg-btn is-primary od-main"
                          onClick={() => {
                            saveOrderFast({ ...order, status: 'dispatched' });
                            if (order.source === 'ifood') acknowledgeIFoodOrder(order.id, 'DISPATCH');
                          }}
                        >
                          <Truck /> Despachar
                        </button>
                      )}
                      {(order.status === 'pending' || order.status === 'dispatched') && (
                        <button
                          type="button"
                          className="pg-btn is-primary od-main"
                          onClick={() => navigate('/painel/pdv', { state: { editOrder: order } })}
                        >
                          <CheckCircle2 /> {order.status === 'dispatched' ? 'Entregue' : 'Finalizar'}
                        </button>
                      )}
                      {order.status === 'awaiting_confirmation' && (
                        <button
                          type="button"
                          className="pg-btn is-primary od-main"
                          disabled={confirmingOrderId === order.id}
                          onClick={() => confirmPreFinalizedOrder(order)}
                        >
                          <CheckCircle2 /> {confirmingOrderId === order.id ? 'Confirmando...' : 'Confirmar'}
                        </button>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* Partial Payment Modal */}
      <AnimatePresence>
        {paymentOrderId && (() => {
          const order = orders.find(o => o.id === paymentOrderId);
          if (!order) return null;
          const paidSoFar = (order.payments || []).reduce((s, p) => s + p.amount, 0);
          const remaining = order.total - paidSoFar;
          return (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 bg-black/60 z-[150] flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
              onClick={(e) => { if (e.target === e.currentTarget) setPaymentOrderId(null); }}
            >
              <motion.div
                initial={{ scale: 0.95, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={{ scale: 0.95, opacity: 0 }}
                className="bg-white rounded-2xl shadow-2xl w-full max-w-md p-4 sm:p-6 max-h-[92vh] flex flex-col my-auto"
              >
                <div className="flex items-center justify-between shrink-0 mb-3 sm:mb-4">
                  <div className="flex items-center gap-2">
                    <CreditCard className="w-5 h-5 text-green-600" />
                    <h3 className="text-base sm:text-lg font-black text-gray-900">Receber Pagamento</h3>
                  </div>
                  <button onClick={() => setPaymentOrderId(null)} className="p-1 -mr-1 rounded-lg text-gray-400 hover:text-gray-600 hover:bg-gray-100 transition-colors">
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <div className="flex-1 min-h-0 overflow-y-auto pr-1 space-y-3">
                  <div className="bg-gray-50 rounded-xl p-3 text-sm space-y-1">
                    <div className="flex justify-between">
                      <span className="text-gray-500">Pedido</span>
                      <span className="font-bold">#{getOrderNumber(order)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-gray-500">Cliente</span>
                      <span className="font-bold">{order.customerName || 'Consumidor'}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-gray-500">Total do Pedido</span>
                      <span className="font-bold">{formatCurrency(order.total)}</span>
                    </div>
                    {paidSoFar > 0 && (
                      <div className="flex justify-between text-green-600">
                        <span>Já pago</span>
                        <span className="font-bold">{formatCurrency(paidSoFar)}</span>
                      </div>
                    )}
                    <div className="flex justify-between text-orange-600 border-t border-gray-200 pt-1 mt-1">
                      <span className="font-bold">Saldo a receber</span>
                      <span className="font-black">{formatCurrency(remaining)}</span>
                    </div>
                  </div>

                  {(order.payments || []).length > 0 && (
                    <div>
                      <p className="text-xs font-bold text-gray-500 uppercase mb-2">Histórico de Pagamentos</p>
                      <div className="space-y-1">
                        {(order.payments || []).map(p => (
                          <div key={p.id} className="flex justify-between text-xs bg-green-50 rounded-lg px-3 py-1.5">
                            <span className="text-gray-500">{new Date(p.date).toLocaleDateString('pt-BR')} {new Date(p.date).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} — {p.paymentMethod}</span>
                            <span className="font-bold text-green-700">{formatCurrency(p.amount)}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="space-y-3">
                    <div>
                      <label className="text-xs font-bold text-gray-600 uppercase mb-1 block">Valor a receber agora</label>
                      <input
                        type="text"
                        inputMode="numeric"
                        className="w-full h-11 text-lg font-bold text-center border-2 border-gray-200 rounded-xl focus:outline-none focus:border-green-400"
                        value={paymentAmount}
                        onChange={e => setPaymentAmount(formatCurrencyInput(e.target.value))}
                      />
                    </div>
                    <div>
                      <label className="text-xs font-bold text-gray-600 uppercase mb-1 block">Forma de Pagamento</label>
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                        {['Dinheiro', 'Pix', 'Débito', 'Crédito', 'Cartão', 'Pagar Depois'].map(m => (
                          <button
                            key={m}
                            onClick={() => setPaymentMethod(m)}
                            className={`h-9 rounded-xl text-xs sm:text-sm font-bold border-2 transition-colors ${paymentMethod === m ? 'bg-green-600 border-green-600 text-white' : 'border-gray-200 text-gray-600 hover:border-green-300'}`}
                          >
                            {m}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="shrink-0 pt-3 mt-2 border-t border-gray-100">
                  <Button
                    className="w-full h-11 bg-green-600 hover:bg-green-700 text-white font-bold rounded-xl text-base"
                    onClick={handleConfirmPayment}
                    disabled={receivingPayment}
                  >
                    <CheckCircle2 className="w-5 h-5 mr-2" />
                    {receivingPayment ? 'Registrando…' : `Confirmar Recebimento — ${paymentAmount}`}
                  </Button>
                </div>
              </motion.div>
            </motion.div>
          );
        })()}
      </AnimatePresence>

      {/* View Order Modal */}
      <AnimatePresence>
        {viewingOrder && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
            onClick={(e) => {
              if (e.target === e.currentTarget) setViewingOrder(null);
            }}
          >
            <motion.div 
              initial={{ scale: 0.95, y: 20 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.95, y: 20 }}
              className="bg-white rounded-2xl p-4 sm:p-6 w-full max-w-lg shadow-2xl max-h-[92vh] flex flex-col my-auto"
            >
              <div className="flex justify-between items-start shrink-0 mb-3 sm:mb-4">
                <div>
                  <h3 className="text-lg sm:text-xl font-bold text-gray-900">Detalhes do Pedido</h3>
                  <p className="text-xs sm:text-sm text-gray-500 font-mono">#{getOrderNumber(viewingOrder)}</p>
                </div>
                <button 
                  onClick={() => setViewingOrder(null)} 
                  className="p-1 -mr-1 rounded-lg text-gray-400 hover:text-gray-600 hover:bg-gray-100 transition-colors"
                >
                  <X className="w-5 h-5 sm:w-6 sm:h-6" />
                </button>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto pr-1 space-y-3 sm:space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 sm:gap-3">
                  <div className="bg-gray-50 p-2.5 sm:p-3 rounded-xl border border-gray-100">
                    <p className="text-[10px] uppercase font-bold text-gray-400 mb-0.5">Cliente</p>
                    <p className="font-bold text-sm sm:text-base text-gray-900 leading-tight">
                      {viewingOrder.customerName || (customers.find(c => c.id === viewingOrder.customerId)?.name || 'Cliente Padrão')}
                    </p>
                    {viewingOrder.customerPhone && <p className="text-xs text-gray-500 mt-0.5">{viewingOrder.customerPhone}</p>}
                  </div>
                  <div className="bg-gray-50 p-2.5 sm:p-3 rounded-xl border border-gray-100">
                    <p className="text-[10px] uppercase font-bold text-gray-400 mb-0.5">Data/Hora</p>
                    <p className="font-bold text-sm sm:text-base text-gray-900 leading-tight">
                      {new Date(viewingOrder.date).toLocaleDateString('pt-BR')} {new Date(viewingOrder.date).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
                    </p>
                  </div>
                </div>

                {(() => {
                  const due = dueInfo(viewingOrder.paymentDueDate);
                  if (!due) return null;
                  const late = due.status === 'late';
                  return (
                    <div className={`p-2.5 sm:p-3 rounded-xl border ${late ? 'bg-red-50 border-red-200' : 'bg-gray-50 border-gray-100'}`}>
                      <p className="text-[10px] uppercase font-bold text-gray-400 mb-0.5">Cliente vai pagar em</p>
                      <p className={`font-bold text-sm sm:text-base leading-tight ${late ? 'text-red-700' : 'text-gray-900'}`}>
                        {formatDueDate(due.day)} <span className="text-xs font-semibold">· {due.label}</span>
                      </p>
                    </div>
                  );
                })()}

                {viewingOrder.customerAddress && (
                  <div className="bg-gray-50 p-2.5 sm:p-3 rounded-xl border border-gray-100">
                    <p className="text-[10px] uppercase font-bold text-gray-400 mb-0.5">Endereço de Entrega</p>
                    <p className="text-xs sm:text-sm text-gray-700 leading-relaxed">{viewingOrder.customerAddress}</p>
                  </div>
                )}

                <div className="border rounded-xl overflow-hidden">
                  <div className="bg-gray-50 px-3 sm:px-4 py-2 border-b text-[10px] font-bold text-gray-500 uppercase flex justify-between">
                    <span>Item</span>
                    <span>Subtotal</span>
                  </div>
                  <div className="max-h-36 sm:max-h-48 overflow-y-auto divide-y">
                    {viewingOrder.items.map((rawItem, idx) => {
                      const item = resolveItemData(rawItem);
                      return (
                        <div key={idx} className="px-3 sm:px-4 py-2.5 flex justify-between items-center">
                          <div>
                            <p className="text-xs sm:text-sm font-semibold text-gray-900">{formatProductDisplay(item.name, item.unit, item.boxQuantity)}</p>
                            <p className="text-[11px] sm:text-xs text-gray-500">{getDisplayQuantity(item.quantity, item.boxQuantity, item.isBox)} x {formatCurrency(item.price)}</p>
                          </div>
                          <span className="font-bold text-xs sm:text-sm text-gray-900">{formatCurrency(item.price * item.quantity)}</span>
                        </div>
                      );
                    })}
                  </div>
                  <div className="bg-gray-50 p-3 sm:p-4 space-y-1.5 sm:space-y-2 border-t text-xs sm:text-sm">
                    {viewingOrder.deliveryFee ? (
                      <div className="flex justify-between text-gray-600">
                        <span>Taxa de Entrega</span>
                        <span>{formatCurrency(viewingOrder.deliveryFee)}</span>
                      </div>
                    ) : null}
                    {(viewingOrder.cardFee || 0) > 0 ? (
                      <div className="flex justify-between text-gray-600">
                        <span>Taxa do Cartão{viewingOrder.paymentMethod ? ` (${viewingOrder.paymentMethod})` : ''}</span>
                        <span>{formatCurrency(viewingOrder.cardFee!)}</span>
                      </div>
                    ) : viewingOrder.paymentMethod ? (
                      <div className="flex justify-between text-gray-600">
                        <span>Pagamento</span>
                        <span>{viewingOrder.paymentMethod}</span>
                      </div>
                    ) : null}
                    <div className="flex justify-between items-center pt-2 border-t border-gray-200">
                      <span className="font-bold text-gray-900">Total do Pedido</span>
                      <span className="text-lg sm:text-xl font-black text-mr-red">{formatCurrency(viewingOrder.total)}</span>
                    </div>

                    {(() => {
                      const payments = viewingOrder.payments || [];
                      const paidSoFar = payments.reduce((s, p) => s + (p.amount || 0), 0);
                      const isSplit = viewingOrder.splitAmount1 != null && viewingOrder.splitAmount2 != null;
                      const hasCashReceived = viewingOrder.amountReceived != null && !isSplit;
                      const hasPaymentsOrPre = payments.length > 0 || isSplit || hasCashReceived;
                      if (!hasPaymentsOrPre) return null;

                      const dueAtPreFinalizacao = Math.max(0, viewingOrder.total - paidSoFar);
                      const remaining = Math.max(0, viewingOrder.total - paidSoFar - (isSplit ? (viewingOrder.splitAmount1! + viewingOrder.splitAmount2!) : (hasCashReceived ? Math.min(viewingOrder.amountReceived!, dueAtPreFinalizacao) : 0)));

                      return (
                        <div className="pt-2 border-t border-gray-200 space-y-2">
                          {payments.length > 0 && (
                            <div className="space-y-1">
                              <p className="text-xs font-bold text-gray-500 uppercase">Pagamentos Recebidos</p>
                              {payments.map((p, idx) => (
                                <div key={p.id || idx} className="flex justify-between text-sm text-green-700 font-semibold">
                                  <span>Pago ({p.paymentMethod || 'Valor'})</span>
                                  <span>{formatCurrency(p.amount)}</span>
                                </div>
                              ))}
                            </div>
                          )}

                          {isSplit ? (() => {
                            const parts = (viewingOrder.paymentMethod || '').split(' + ');
                            return (
                              <div className="space-y-1">
                                <div className="flex justify-between text-sm text-gray-600">
                                  <span>Pago ({parts[0] || '?'})</span>
                                  <span>{formatCurrency(viewingOrder.splitAmount1!)}</span>
                                </div>
                                <div className="flex justify-between text-sm text-gray-600">
                                  <span>Pago ({parts[1] || '?'})</span>
                                  <span>{formatCurrency(viewingOrder.splitAmount2!)}</span>
                                </div>
                              </div>
                            );
                          })() : hasCashReceived ? (
                            <div className="space-y-1">
                              <div className="flex justify-between text-sm text-gray-600">
                                <span>Valor Recebido</span>
                                <span>{formatCurrency(viewingOrder.amountReceived!)}</span>
                              </div>
                              {viewingOrder.amountReceived! > dueAtPreFinalizacao && (
                                <div className="flex justify-between text-sm font-bold text-amber-600">
                                  <span>Troco a devolver</span>
                                  <span>{formatCurrency(viewingOrder.amountReceived! - dueAtPreFinalizacao)}</span>
                                </div>
                              )}
                            </div>
                          ) : null}

                          <div className="flex justify-between text-sm font-black pt-1 border-t border-gray-200">
                            <span className={remaining <= 0.009 ? 'text-green-800' : 'text-orange-700'}>
                              {remaining <= 0.009 ? 'Status' : 'Saldo Restante a Pagar'}
                            </span>
                            <span className={remaining <= 0.009 ? 'text-green-800 uppercase' : 'text-orange-700'}>
                              {remaining <= 0.009 ? 'Quitado' : formatCurrency(remaining)}
                            </span>
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                </div>
              </div>

              <div className="shrink-0 pt-3 mt-2 border-t border-gray-100 space-y-2">
                {viewingOrder.status === 'awaiting_confirmation' ? (
                  <Button
                    className="w-full h-10 sm:h-11 rounded-xl bg-amber-600 hover:bg-amber-700 text-white"
                    disabled={confirmingOrderId === viewingOrder.id}
                    onClick={() => {
                      const order = viewingOrder;
                      setViewingOrder(null);
                      confirmPreFinalizedOrder(order);
                    }}
                  >
                    <CheckCircle2 className="w-4 h-4 mr-2" />
                    Confirmar Pagamento
                  </Button>
                ) : (
                  <Button
                    className="w-full h-10 sm:h-11 rounded-xl bg-green-600 hover:bg-green-700 text-white"
                    onClick={() => {
                      setViewingOrder(null);
                      navigate('/painel/pdv', { state: { editOrder: viewingOrder } });
                    }}
                  >
                    <CheckCircle2 className="w-4 h-4 mr-2" />
                    Finalizar no PDV
                  </Button>
                )}
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    className="flex-1 h-10 sm:h-11 rounded-xl text-xs sm:text-sm"
                    onClick={() => setViewingOrder(null)}
                  >
                    Fechar
                  </Button>
                  <Button
                    variant="outline"
                    className="flex-1 h-10 sm:h-11 rounded-xl text-xs sm:text-sm text-gray-600"
                    onClick={() => handlePrint(viewingOrder)}
                  >
                    <Printer className="w-4 h-4 mr-1.5 sm:mr-2" />
                    Imprimir
                  </Button>
                  <Button
                    variant="outline"
                    className="flex-1 h-10 sm:h-11 rounded-xl text-xs sm:text-sm text-gray-600"
                    disabled={sharingOrderId === viewingOrder.id}
                    onClick={() => handleShare(viewingOrder, getOrderNumber(viewingOrder))}
                  >
                    <ImageIcon className="w-4 h-4 mr-1.5 sm:mr-2" />
                    {sharingOrderId === viewingOrder.id ? 'Gerando...' : shareButtonLabel}
                  </Button>
                </div>
                {viewingOrder.status === 'awaiting_confirmation' && (
                  <button
                    className="w-full text-center text-xs font-semibold text-gray-400 hover:text-red-500 underline underline-offset-2 pt-1"
                    onClick={() => {
                      const order = viewingOrder;
                      setViewingOrder(null);
                      clearOrderPayment(order);
                    }}
                  >
                    Limpar pagamento e voltar pedido para pendente
                  </button>
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>


      {/* Alert Modal */}
      <AnimatePresence>
        {alertMessage && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/60 z-[100] flex items-center justify-center p-4"
          >
            <motion.div 
              initial={{ scale: 0.95, y: 20 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.95, y: 20 }}
              className="bg-white rounded-2xl p-6 w-full max-w-sm shadow-2xl text-center"
            >
              <div className="w-16 h-16 bg-blue-100 rounded-full flex items-center justify-center mx-auto mb-4">
                <AlertCircle className="w-8 h-8 text-blue-600" />
              </div>
              <h3 className="text-xl font-bold text-gray-900 mb-2">Aviso</h3>
              <p className="text-gray-600 mb-6">{alertMessage}</p>
              <Button className="w-full h-12 text-lg rounded-xl" onClick={() => setAlertMessage('')}>
                Entendi
              </Button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Cancel Confirmation Modal */}
      <AnimatePresence>
        {orderToCancel && !showAuthModal && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/60 z-[100] flex items-center justify-center p-4"
          >
            <motion.div 
              initial={{ scale: 0.95, y: 20 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.95, y: 20 }}
              className="bg-white rounded-2xl p-6 w-full max-w-sm shadow-2xl text-center"
            >
              <div className="w-16 h-16 bg-red-100 rounded-full flex items-center justify-center mx-auto mb-4">
                <Trash2 className="w-8 h-8 text-red-600" />
              </div>
              <h3 className="text-xl font-bold text-gray-900 mb-2">Cancelar Pedido</h3>
              <p className="text-gray-600 mb-6">Tem certeza que deseja cancelar este pedido? Esta ação não pode ser desfeita.</p>
              <div className="flex gap-3">
                <Button variant="outline" className="flex-1 h-12" onClick={() => setOrderToCancel(null)}>
                  Voltar
                </Button>
                <Button className="flex-1 h-12 bg-red-600 hover:bg-red-700 text-white" onClick={confirmCancelOrder} disabled={isCancelling}>
                  {isCancelling ? 'Cancelando...' : 'Cancelar Pedido'}
                </Button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <React.Suspense fallback={null}>
        <AdminAuthModal 
          isOpen={showAuthModal}
          onClose={() => {
            setShowAuthModal(false);
            setOrderToCancel(null);
          }}
          onSuccess={() => {
            confirmCancelOrder();
            setShowAuthModal(false);
          }}
          message="Vendedores não podem cancelar pedidos sem autorização."
          actionLabel="Cancelar Pedido"
          actionDetails={orderToCancel ? `Cancelamento do pedido #${getOrderNumber(orders.find(o => o.id === orderToCancel) || { id: orderToCancel } as any)}` : 'Cancelamento de pedido'} 
          actionLocation="Pedidos"
        />
      </React.Suspense>

      {/* "Já pago": escolhe como o cliente pagou e pede a senha do gerente */}
      {paidBeforeOrder && !isPaidBeforeAuthOpen && (
        <div className="fixed inset-0 z-[150] flex items-center justify-center bg-black/60 p-4" onClick={() => setPaidBeforeOrder(null)}>
          <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-2xl space-y-4" role="dialog" aria-modal="true" aria-labelledby="paid-before-title" onClick={e => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="paid-before-title" className="text-lg font-black text-zinc-900">Pedido já pago</h2>
                <p className="text-sm text-zinc-600">
                  #{getOrderNumber(paidBeforeOrder)} · {paidBeforeOrder.customerName || 'Cliente'} · <strong>{formatCurrency(roundCurrency(Math.max(0, paidBeforeOrder.total - (Number(paidBeforeOrder.cardFee) || 0))))}</strong>
                </p>
              </div>
              <button type="button" className="pg-iconbtn" aria-label="Fechar" onClick={() => setPaidBeforeOrder(null)}><X /></button>
            </div>
            <p className="rounded-xl bg-sky-50 border border-sky-200 p-3 text-[13px] text-sky-900 leading-snug">
              Baixa o estoque e conclui o pedido, mas <strong>não entra no caixa de hoje</strong>. Use quando o cliente pagou antes e ninguém deu baixa.
            </p>
            <div className="space-y-2">
              <p className="text-xs font-bold uppercase tracking-wide text-zinc-500">Como o cliente pagou?</p>
              <div className="grid grid-cols-4 gap-2" role="group" aria-label="Como o cliente pagou">
                {['Pix', 'Dinheiro', 'Débito', 'Crédito'].map(m => (
                  <button
                    key={m}
                    type="button"
                    aria-pressed={paidBeforeMethod === m}
                    onClick={() => setPaidBeforeMethod(m)}
                    className={`h-10 rounded-xl border text-sm font-bold transition-colors ${paidBeforeMethod === m ? 'bg-zinc-900 border-zinc-900 text-white' : 'border-zinc-200 text-zinc-700 hover:border-zinc-400'}`}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex gap-2">
              <Button variant="outline" className="flex-1" onClick={() => setPaidBeforeOrder(null)}>Voltar</Button>
              {/* Admin/gerente logado não precisa digitar senha (o servidor também libera direto) */}
              {canSeeCancelled ? (
                <Button
                  className="flex-[2] bg-zinc-900 hover:bg-zinc-800 text-white font-bold"
                  onClick={() => { const order = paidBeforeOrder; setPaidBeforeOrder(null); void finalizePaidBefore(order, paidBeforeMethod); }}
                >
                  Dar baixa
                </Button>
              ) : (
                <Button className="flex-[2] bg-zinc-900 hover:bg-zinc-800 text-white font-bold" onClick={() => setIsPaidBeforeAuthOpen(true)}>
                  Dar baixa · senha do gerente
                </Button>
              )}
            </div>
          </div>
        </div>
      )}

      <React.Suspense fallback={null}>
        <AdminAuthModal
          isOpen={isPaidBeforeAuthOpen}
          onClose={() => setIsPaidBeforeAuthOpen(false)}
          onSuccess={(result) => {
            const order = paidBeforeOrder;
            const method = paidBeforeMethod;
            const token = result.approvalToken;
            setIsPaidBeforeAuthOpen(false);
            setPaidBeforeOrder(null);
            // Fora da sessão do gerente: a venda fica no nome do operador
            // (o token de aprovação é o que libera no servidor).
            if (order) setTimeout(() => { void finalizePaidBefore(order, method, token); }, 0);
          }}
          title="Pedido já pago"
          message={`Dar baixa no pedido sem entrar no caixa de hoje (pago em ${paidBeforeMethod}). Digite a senha do Gerente/Admin.`}
          actionLabel="Pedido pago antes (fora do caixa)"
          actionDetails={paidBeforeOrder ? `Pedido #${getOrderNumber(paidBeforeOrder)} · ${paidBeforeOrder.customerName || 'Cliente'} · ${formatCurrency(paidBeforeOrder.total)} · pago em ${paidBeforeMethod}` : ''}
          actionLocation="Pedidos"
        />
      </React.Suspense>

      {/* Hidden Printable Order Receipt */}
      <div
        id="printable-order-receipt"
        className="hidden print:block p-1 bg-white text-black font-sans text-[12px] w-full mx-auto leading-[1.3]"
      >
        {printingOrder && (
          <OrderReceiptBody
            order={printingOrder}
            companySettings={companySettings}
            customers={customers}
            resolveItemData={resolveItemData}
            displayNumber={getOrderNumber(printingOrder)}
          />
        )}
      </div>

      {shareUi}
    </div>
  );
}
