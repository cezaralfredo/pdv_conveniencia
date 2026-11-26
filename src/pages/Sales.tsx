import React, { useState, useEffect, useMemo, useRef } from 'react';
import { getSales, cancelSale, editSaleAtomic, Sale, SaleItem, getCustomers, Customer, getCompanySettings, CompanySettings, getProducts, Product, getCurrentUser, getCurrentRegister, processReturn, loadHistoricalData, isSalesLoaded, loadFullSalesHistory, getSalesWindowDays, isManagerialRole, getUsers, getRegisters, getCashFlow, getOrders, CashFlow } from '@/store/data';
import type { User } from '@/store/data';
import { useNavigate, useLocation } from 'react-router-dom';
import { useDataSync } from '@/hooks/useDataSync';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Search, Receipt, Eye, Printer, X, Edit2, Trash2, Check, Package, Plus, Minus, ArrowLeftRight, DollarSign, Wallet } from 'lucide-react';
import { formatCurrency, formatProductDisplay, getDisplayQuantity, getDisplayPrice, generateId, matchesSearch } from '@/lib/utils';
import { isOrderPayment } from '@shared/registerTotals.js';
import { getSaleCardFeeInfo } from '@shared/cardFee.js';
import { printReceipt, printReturnReceipt } from '@/lib/print';
import { motion, AnimatePresence } from 'motion/react';
import { toast } from 'sonner';
const AdminAuthModal = React.lazy(() => import('@/components/AdminAuthModal').then(module => ({ default: module.AdminAuthModal })));

const SALES_PAGE_SIZE = 50;

// Cor do pontinho por forma de pagamento (pagamento misto usa a da primeira).
const PAYMENT_DOTS: [RegExp, string][] = [
  [/pix/i, '#0d9488'],
  [/dinheiro/i, '#16a34a'],
  [/d[ée]bito/i, '#2563eb'],
  [/cr[ée]dito|cart[ãa]o/i, '#7c3aed'],
  [/fiado|depois|prazo/i, '#d97706'],
];

function PaymentChip({ method }: { method?: string }) {
  const label = method || '—';
  const dot = PAYMENT_DOTS.find(([re]) => re.test(label))?.[1] ?? '#71717a';
  return (
    <span className="pg-tag">
      <i style={{ background: dot }} />
      {label}
    </span>
  );
}

export default function Sales() {
  const [sales, setSales] = useState<Sale[]>(() => getSales().sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()));
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [search, setSearch] = useState('');
  const [selectedSale, setSelectedSale] = useState<Sale | null>(null);
  const [printSale, setPrintSale] = useState<Sale | null>(null);
  const [companySettings, setCompanySettings] = useState<CompanySettings | null>(null);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [editingSale, setEditingSale] = useState<Sale | null>(null);
  const [originalSale, setOriginalSale] = useState<Sale | null>(null);
  const [showEditModal, setShowEditModal] = useState(false);
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [pendingAuthAction, setPendingAuthAction] = useState<{type: 'edit' | 'delete' | 'return' | 'pdv-trade', sale: Sale} | null>(null);
  const navigate = useNavigate();
  const [editSearch, setEditSearch] = useState('');
  const [showEditResults, setShowEditResults] = useState(false);
  const [, setCurrentRegister] = useState(getCurrentRegister());
  const [dataLoading, setDataLoading] = useState(() => !isSalesLoaded());
  const [loadingFull, setLoadingFull] = useState(false);
  const [salesWindowDays, setSalesWindowDays] = useState(() => getSalesWindowDays());
  const [visibleCount, setVisibleCount] = useState(SALES_PAGE_SIZE);
  const toLocalDateStr = (d: Date) => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };
  const todayStr = () => toLocalDateStr(new Date());
  // Sempre abre já filtrado em "Hoje" — o operador quer ver o resumo do dia
  // corrente por padrão, não o histórico completo.
  const [selectedDate, setSelectedDate] = useState<string>(() => todayStr());
  // Vindo do histórico do cliente ("Abrir em Vendas"): abre o dia da venda e
  // o detalhe dela (de onde dá para imprimir, editar, devolver).
  const location = useLocation();
  useEffect(() => {
    const sale = (location.state as { openSale?: Sale } | null)?.openSale;
    if (!sale) return;
    setSelectedDate(toLocalDateStr(new Date(sale.date)));
    setSelectedSale(sale);
    window.history.replaceState({}, document.title);
  }, [location.state]);
  // Filtros do administrador: vendedor (operatorId) e caixa (registerId)
  const [sellerFilter, setSellerFilter] = useState('');
  const [registerFilter, setRegisterFilter] = useState('');
  const [users, setUsers] = useState<User[]>(() => getUsers());
  const [registers, setRegisters] = useState(() => getRegisters());

  // Return/exchange modal state
  // F11 (auditoria de estoque): id gerado UMA vez por tentativa de devolução
  // (não a cada clique) — é ele que o servidor usa como chave de
  // idempotência em POST /api/sales/:id/return. Gerar um id novo a cada
  // clique tornaria um duplo clique genuíno indistinguível de duas
  // devoluções diferentes para o servidor.
  const returnIdRef = useRef<string | null>(null);
  // Aprovação do gerente (uso único) devolvida pela senha no AdminAuthModal —
  // o servidor a exige pra cancelar/editar/devolver/trocar quando o usuário
  // logado não é admin/gerente.
  const approvalTokenRef = useRef<string | undefined>(undefined);
  const [returnSale, setReturnSale] = useState<Sale | null>(null);
  const [returnStep, setReturnStep] = useState<1 | 2 | 3>(1);
  const [returnSelections, setReturnSelections] = useState<Record<number, { selected: boolean; qty: number; reason: string }>>({});
  const [returnResolution, setReturnResolution] = useState<'refund' | 'credit' | 'exchange' | null>(null);
  const [returnRefundMethod, setReturnRefundMethod] = useState<'Pix' | 'Dinheiro' | 'Cartão'>('Dinheiro');
  const [returnExchangeItems, setReturnExchangeItems] = useState<SaleItem[]>([]);
  const [returnExchangeSearch, setReturnExchangeSearch] = useState('');
  const [returnShowExchangeResults, setReturnShowExchangeResults] = useState(false);
  const [isProcessingReturn, setIsProcessingReturn] = useState(false);

  // Sinais/pagamentos parciais de pedido (lançamento de caixa com orderId):
  // entram no valor do período em que o dinheiro foi recebido.
  const readOrderDeposits = () =>
    getCashFlow().filter((f: any) => f && isOrderPayment(f));
  const [orderDeposits, setOrderDeposits] = useState<CashFlow[]>(() => readOrderDeposits());

  useEffect(() => {
    void loadHistoricalData(['sales', 'cashflow', 'orders']).finally(() => {
      setDataLoading(false);
      setOrderDeposits(readOrderDeposits());
    });
    setSales(getSales().sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()));
    setCustomers(getCustomers());
    setProducts(getProducts());
    setCompanySettings(getCompanySettings());
    setCurrentUser(getCurrentUser());
    setCurrentRegister(getCurrentRegister());
  }, []);

  const syncEvents = useMemo(() => ['salesUpdated', 'customersUpdated', 'settingsUpdated', 'productsUpdated', 'cashRegisterUpdated', 'usersUpdated', 'cashflowUpdated', 'ordersUpdated'], []);
  useDataSync(syncEvents, () => {
    setOrderDeposits(readOrderDeposits());
    setUsers(getUsers());
    setRegisters(getRegisters());
    setSales(getSales().sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()));
    setCustomers(getCustomers());
    setProducts(getProducts());
    setCompanySettings(getCompanySettings());
    setCurrentRegister(getCurrentRegister());
    setSalesWindowDays(getSalesWindowDays());
  });

  const resolveItemData = (item: any) => {
    const product = products.find(p => p.id === item.productId);
    const price = Number(item.price ?? item.unitPrice ?? product?.sellPrice ?? 0);
    return {
      ...item,
      id: item.id || `${item.productId}-${price}`, // Fallback ID for existing items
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

  const getCustomerName = (sale: Sale) => {
    if (sale.customerName) return sale.customerName;
    if (!sale.customerId) return 'Cliente Padrão';
    const customer = customers.find(c => c.id === sale.customerId);
    return customer ? customer.name : 'Cliente Padrão';
  };

  const handleDeleteSale = async (sale: Sale) => {
    if (confirm('Tem certeza que deseja deletar (estornar) esta venda?')) {
      // Cancelamento atômico no servidor: estoque (INCREMENT), crédito do
      // cliente e status em uma única transação. O estorno client-side antigo
      // gravava estoque absoluto a partir de estado local possivelmente
      // desatualizado — vendas canceladas "criavam" estoque a mais.
      // Nota: NÃO criamos entrada de estorno no fluxo de caixa.
      // O Caixa já exclui vendas canceladas do ENTRADAS automaticamente,
      // então criar um lançamento 'out' causaria dupla contagem negativa.
      const result = await cancelSale(sale.id, approvalTokenRef.current);
      if (result.ok) {
        setSales(prev => prev.map(s => s.id === sale.id ? { ...s, status: 'cancelled' } : s));
        setCustomers(getCustomers());
        setProducts(getProducts());
        const creditMsg = (result.creditRestored || 0) > 0
          ? ` Crédito de R$ ${result.creditRestored!.toFixed(2).replace('.', ',')} estornado para o cliente.`
          : '';
        toast.success(result.alreadyCancelled
          ? 'Esta venda já estava cancelada.'
          : `Venda cancelada e estoque estornado com sucesso!${creditMsg}`);
      } else {
        toast.error(result.error || 'Erro ao cancelar venda. Tente novamente.');
      }
    }
  };

  const openReturnModal = (sale: Sale) => {
    returnIdRef.current = null; // nova tentativa de devolução → novo id
    setReturnSale(sale);
    setReturnStep(1);
    const initial: Record<number, { selected: boolean; qty: number; reason: string }> = {};
    sale.items.forEach((rawItem, idx) => {
      const item = resolveItemData(rawItem);
      initial[idx] = { selected: false, qty: item.quantity, reason: '' };
    });
    setReturnSelections(initial);
    setReturnResolution(null);
    setReturnRefundMethod('Dinheiro');
    setReturnExchangeItems([]);
    setReturnExchangeSearch('');
    setReturnShowExchangeResults(false);
  };

  const handleConfirmReturn = async () => {
    // F4 (auditoria de estoque): guard de UX contra duplo clique — a
    // garantia real contra duplicidade é do backend (idempotência do
    // /api/products/stock-adjust, F3), não deste guard.
    if (!returnSale || !returnResolution || isProcessingReturn) return;
    setIsProcessingReturn(true);
    try {
      await confirmReturnInternal();
    } finally {
      setIsProcessingReturn(false);
    }
  };

  const confirmReturnInternal = async () => {
    // F11 (auditoria de estoque): a operação inteira (validar venda,
    // validar quantidade devolvida, expandir kits, ajustar estoque dos
    // componentes reais, lançar caixa, creditar cliente e criar o registro
    // da devolução) agora é UMA chamada atômica no servidor — ver
    // POST /api/sales/:id/return. Substitui as até 4 chamadas HTTP
    // separadas de antes, que não expandiam kit e não tinham proteção real
    // contra duplo clique/retry.
    if (!returnSale || !returnResolution) return;

    type SelEntry = { selected: boolean; qty: number; reason: string };
    const selectedList = (Object.entries(returnSelections) as [string, SelEntry][])
      .filter(([, sel]) => sel.selected)
      .map(([idx, sel]) => {
        const item = resolveItemData(returnSale.items[parseInt(idx)]);
        return { item, qty: sel.qty, reason: sel.reason };
      });

    if (selectedList.length === 0) return;

    // Id gerado uma única vez por tentativa (ver returnIdRef acima) — um
    // retry ou duplo clique reenvia o MESMO id, que o servidor reconhece
    // como a mesma operação e não reaplica nenhum efeito colateral.
    if (!returnIdRef.current) returnIdRef.current = generateId();
    const returnId = returnIdRef.current;

    const result = await processReturn(returnSale.id, {
      id: returnId,
      returnItems: selectedList.map(si => ({
        productId: si.item.productId,
        name: si.item.name,
        quantity: si.qty,
        price: si.item.price,
        reason: si.reason || undefined,
      })),
      exchangeItems: returnExchangeItems,
      resolution: returnResolution,
      refundMethod: returnResolution === 'refund' ? returnRefundMethod : undefined,
      managerApprovalToken: approvalTokenRef.current,
    });

    if (!result.ok || !result.productReturn) {
      toast.error(result.error || 'Erro ao processar devolução/troca. Verifique sua conexão e tente novamente.');
      return;
    }

    setProducts(getProducts());
    if (returnResolution === 'credit') setCustomers(getCustomers());

    // Print — usa os totais recalculados pelo servidor (result.productReturn),
    // não os calculados localmente, que podiam divergir por arredondamento.
    const settings = getCompanySettings();
    const savedReturn = result.productReturn;
    printReturnReceipt({
      companyName: settings.name || 'GELADÃO SUL',
      returnId: savedReturn.id.slice(-8),
      date: new Date().toLocaleDateString('pt-BR') + ' ' + new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }),
      originalSaleId: returnSale.id,
      customerName: savedReturn.customerName || getCustomerName(returnSale),
      returnItems: savedReturn.returnItems,
      exchangeItems: returnExchangeItems.map(i => ({ name: i.name, quantity: i.quantity, price: i.price })),
      returnedTotal: savedReturn.returnedTotal,
      exchangeTotal: savedReturn.exchangeTotal,
      balance: savedReturn.balance,
      resolution: returnResolution,
      refundMethod: returnRefundMethod,
    });

    // Reset
    returnIdRef.current = null;
    setReturnSale(null);
    setReturnStep(1);
    setReturnSelections({});
    setReturnResolution(null);
    setReturnRefundMethod('Dinheiro');
    setReturnExchangeItems([]);
  };

  // Nome do vendedor: usuário do operatorId; venda antiga sem ele usa o login (createdBy)
  const userNameById = useMemo(() => new Map(users.map(u => [u.id, u.name])), [users]);
  const sellerKeyOf = (sale: Sale) => sale.operatorId || (sale.createdBy ? `login:${sale.createdBy}` : '');
  const sellerNameOf = (sale: Sale) =>
    (sale.operatorId && userNameById.get(sale.operatorId)) || sale.createdBy || 'Sem vendedor';

  // Caixas que aparecem nas vendas carregadas: "Miguel · 02/10 17:39 → 04/10 23:16".
  // Usa o caixa do cadastro quando ele já foi carregado; senão monta pelas vendas.
  const registerOptions = useMemo(() => {
    const byId = new Map<string, { id: string; first: number; last: number; seller: string }>();
    sales.forEach(s => {
      if (!s.registerId) return;
      const t = new Date(s.date).getTime();
      const cur = byId.get(s.registerId);
      if (!cur) byId.set(s.registerId, { id: s.registerId, first: t, last: t, seller: sellerNameOf(s) });
      else { cur.first = Math.min(cur.first, t); cur.last = Math.max(cur.last, t); }
    });
    const fmt = (t: number) => new Date(t).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    return [...byId.values()].map(r => {
      const reg: any = registers.find((x: any) => x.id === r.id);
      const opened = reg?.openedAt ? new Date(reg.openedAt).getTime() : r.first;
      const closed = reg?.closedAt ? new Date(reg.closedAt).getTime() : null;
      const name = reg?.operatorName || r.seller;
      // Caixa fora do cadastro carregado: período das vendas dele
      const end = closed ? fmt(closed) : reg ? (reg.status === 'open' ? 'aberto' : fmt(r.last)) : fmt(r.last);
      const label = `${name} · ${fmt(opened)} → ${end}`;
      return { id: r.id, label, sortKey: opened };
    }).sort((a, b) => b.sortKey - a.sortKey);
  }, [sales, registers, userNameById]);

  // Data/caixa/busca — sem o filtro de vendedor (o resumo "por vendedor" usa esta lista)
  const baseSales = useMemo(() => sales.filter(sale => {
    if (registerFilter && sale.registerId !== registerFilter) return false;
    // Caixa escolhido mostra o caixa inteiro (pode passar de um dia)
    if (selectedDate && !registerFilter) {
      const saleDate = toLocalDateStr(new Date(sale.date));
      if (saleDate !== selectedDate) return false;
    }
    const rawSearch = search.trim();
    if (!rawSearch) return true;
    const customerName = getCustomerName(sale);
    const seller = sellerNameOf(sale);
    const dateFormatted = new Date(sale.date).toLocaleDateString('pt-BR');
    return (
      matchesSearch(customerName, rawSearch) ||
      matchesSearch(seller, rawSearch) ||
      matchesSearch(sale.paymentMethod, rawSearch) ||
      dateFormatted.includes(rawSearch) ||
      sale.items.some(rawItem => {
        const item = resolveItemData(rawItem);
        return matchesSearch(item.name, rawSearch) || String(item.code ?? '').includes(rawSearch);
      })
    );
  }), [sales, selectedDate, search, products, registerFilter, userNameById]);

  const filteredSales = useMemo(
    () => sellerFilter ? baseSales.filter(s => sellerKeyOf(s) === sellerFilter) : baseSales,
    [baseSales, sellerFilter]
  );

  // Resumo por vendedor no período/caixa atual (canceladas fora)
  const bySeller = useMemo(() => {
    const productMap = new Map(products.map(p => [p.id, p]));
    const m = new Map<string, { id: string; name: string; count: number; total: number; profit: number }>();
    baseSales.forEach(sale => {
      if (sale.status === 'cancelled') return;
      const id = sellerKeyOf(sale) || 'none';
      const row = m.get(id) || { id, name: sellerNameOf(sale), count: 0, total: 0, profit: 0 };
      row.count += 1;
      row.total += sale.total;
      sale.items.forEach(rawItem => {
        const item = resolveItemData(rawItem);
        const buyPrice = Number((item as any).buyPriceAtSale ?? productMap.get(item.productId)?.buyPrice ?? 0);
        row.profit += (item.price - buyPrice) * item.quantity;
      });
      m.set(id, row);
    });
    return [...m.values()].sort((a, b) => b.total - a.total);
  }, [baseSales, products, userNameById]);

  useEffect(() => {
    setVisibleCount(SALES_PAGE_SIZE);
  }, [search, selectedDate, sales.length, sellerFilter, registerFilter]);

  // Vendedores para o filtro: os que aparecem nas vendas carregadas
  const sellerOptions = useMemo(() => {
    const m = new Map<string, string>();
    sales.forEach(s => { const k = sellerKeyOf(s); if (k && !m.has(k)) m.set(k, sellerNameOf(s)); });
    return [...m].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  }, [sales, userNameById]);

  // Resumo financeiro (total/líquido/lucro) só é visível para admin/gerente
  // — vendedores não devem ver margem/lucro da loja.
  const isManagerialUser = isManagerialRole(currentUser?.roleId || '');

  // Resumo do filtro atual (por padrão, o dia de hoje). Vendas canceladas
  // ficam de fora — não representam faturamento nem lucro real, mesmo
  // continuando visíveis (riscadas) na lista abaixo.
  // Sinais de pedido no mesmo filtro da lista (caixa, data, vendedor, busca)
  const filteredDeposits = useMemo(() => {
    const orderById = new Map(getOrders().map(o => [o.id, o]));
    const rawSearch = search.trim();
    return orderDeposits
      .map((f: any) => {
        const order = orderById.get(f.orderId);
        const customer = order?.customerName || (order?.customerId ? customers.find(c => c.id === order.customerId)?.name : '') || '';
        return { flow: f, customer, orderNumber: order?.orderNumber };
      })
      .filter(({ flow, customer }: any) => {
        if (registerFilter && flow.registerId !== registerFilter) return false;
        if (selectedDate && !registerFilter && toLocalDateStr(new Date(flow.date)) !== selectedDate) return false;
        if (sellerFilter && flow.operatorId !== sellerFilter) return false;
        if (rawSearch && !(matchesSearch(customer, rawSearch) || matchesSearch(flow.description, rawSearch) || matchesSearch(flow.paymentMethod, rawSearch))) return false;
        return true;
      })
      .sort((a: any, b: any) => new Date(b.flow.date).getTime() - new Date(a.flow.date).getTime());
  }, [orderDeposits, registerFilter, selectedDate, sellerFilter, search, customers]);
  const depositsTotal = filteredDeposits.reduce((s, d: any) => s + (Number(d.flow.amount) || 0), 0);

  const salesSummary = useMemo(() => {
    const productMap = new Map(products.map(p => [p.id, p]));
    let total = 0;
    let salesOnly = 0;
    let cardFees = 0;
    let profit = 0;
    filteredSales.forEach(sale => {
      if (sale.status === 'cancelled') return;
      // O sinal já recebido antes (prepaidAmount) conta no dia em que entrou,
      // como pagamento de pedido — aqui a venda conta só o restante.
      total += sale.total - (Number((sale as any).prepaidAmount) || 0);
      salesOnly += sale.total;
      const feeInfo = getSaleCardFeeInfo(sale, companySettings);
      cardFees += feeInfo.machineFee;
      sale.items.forEach(rawItem => {
        const item = resolveItemData(rawItem);
        const product = productMap.get(item.productId);
        const buyPrice = Number((item as any).buyPriceAtSale ?? product?.buyPrice ?? 0);
        profit += (item.price - buyPrice) * item.quantity;
      });
    });
    total += depositsTotal;
    return { total, salesOnly, netReal: total - cardFees, profit };
  }, [filteredSales, products, companySettings, depositsTotal]);

  const visibleSales = useMemo(
    () => filteredSales.slice(0, visibleCount),
    [filteredSales, visibleCount]
  );
  const hasMoreSales = visibleSales.length < filteredSales.length;

  // Computed values for return modal
  type SelEntry = { selected: boolean; qty: number; reason: string };
  const selectedReturnItemsList = returnSale
    ? (Object.entries(returnSelections) as [string, SelEntry][])
        .filter(([, sel]) => sel.selected)
        .map(([idx, sel]) => {
          const item = resolveItemData(returnSale.items[parseInt(idx)]);
          return { item, qty: sel.qty, reason: sel.reason };
        })
    : [];
  const returnedTotal = selectedReturnItemsList.reduce((sum: number, si) => sum + si.item.price * si.qty, 0);
  const exchangeTotal = returnExchangeItems.reduce((sum: number, i: SaleItem) => sum + i.price * i.quantity, 0);
  const returnBalance = returnedTotal - exchangeTotal;

  const yesterdayStr = (() => { const d = new Date(); d.setDate(d.getDate() - 1); return toLocalDateStr(d); })();
  // Escolher data solta o filtro de caixa (caixa = período próprio)
  const pickDate = (d: string) => { setSelectedDate(d); setRegisterFilter(''); };
  const periodLabel = registerFilter ? 'Caixa selecionado'
    : !selectedDate ? 'Todo o período'
    : selectedDate === todayStr() ? 'Hoje'
    : selectedDate === yesterdayStr ? 'Ontem'
    : selectedDate.split('-').reverse().join('/');
  const salesCountLabel = `${filteredSales.length} ${filteredSales.length === 1 ? 'venda' : 'vendas'}`;
  const cardFees = salesSummary.total - salesSummary.netReal;
  // Margem só sobre vendas (sinal de pedido ainda não tem produto vendido)
  const margin = salesSummary.salesOnly > 0 ? (salesSummary.profit / salesSummary.salesOnly) * 100 : 0;
  const periodBtn = (active: boolean) => `pg-segb ${active ? 'is-on' : ''}`;
  const actionBtn = 'pg-iconbtn';

  return (
    <div className="pg-page animate-in fade-in duration-500 pb-safe">
      <div className="pg-head">
        <div>
          <h1 className="pg-title">Vendas</h1>
          <p className="pg-sub">Todas as vendas finalizadas no PDV e nos pedidos.</p>
        </div>
        {!dataLoading && salesWindowDays > 0 && salesWindowDays < 90 && (
          <div className="pg-note">
            <span>Mostrando os últimos {salesWindowDays} dias</span>
            <button
              type="button"
              disabled={loadingFull}
              onClick={async () => {
                setLoadingFull(true);
                await loadFullSalesHistory();
                setSalesWindowDays(getSalesWindowDays());
                setLoadingFull(false);
              }}
            >
              {loadingFull ? 'Carregando...' : 'Ver 90 dias'}
            </button>
          </div>
        )}
      </div>

      {isManagerialUser && (
        <section aria-label="Resumo" className="gs-card pg-stats">
          <div className="pg-stat is-main">
            <span>Valor total · {periodLabel}{sellerFilter ? ` · ${sellerOptions.find(o => o.id === sellerFilter)?.name || ''}` : ''}</span>
            <b>{formatCurrency(salesSummary.total)}</b>
            <small>
              {salesCountLabel}
              {depositsTotal > 0.004 ? ` + ${formatCurrency(depositsTotal)} de pedidos (sinal/parcial)` : ''}
            </small>
          </div>
          <div className="pg-stat">
            <span>Valor líquido real</span>
            <b>{formatCurrency(salesSummary.netReal)}</b>
            <small>{cardFees > 0.004 ? `− ${formatCurrency(cardFees)} de taxa de cartão` : 'Sem taxa de cartão'}</small>
          </div>
          <div className="pg-stat">
            <span>Lucro</span>
            <b className={salesSummary.profit < 0 ? 'is-red' : 'is-green'}>{formatCurrency(salesSummary.profit)}</b>
            <small>Margem {margin.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%</small>
          </div>
        </section>
      )}

      {/* Sinais/pagamentos parciais de pedido recebidos no período: já estão
          no "Valor total"; quando o pedido for finalizado, a venda conta só o
          restante. */}
      {isManagerialUser && filteredDeposits.length > 0 && (
        <section aria-label="Recebido de pedidos" className="gs-card pg-block">
          <div className="pg-block-head">
            <span>Recebido de pedidos (sinal/parcial) · {periodLabel}</span>
            <b className="tabular-nums">{formatCurrency(depositsTotal)}</b>
          </div>
          <ul className="divide-y divide-gray-100">
            {filteredDeposits.map(({ flow, customer, orderNumber }: any) => (
              <li key={flow.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                <div className="min-w-0">
                  <p className="font-bold text-zinc-900 truncate">
                    {customer || 'Cliente'}{orderNumber ? ` · pedido #${orderNumber}` : ''}
                  </p>
                  <p className="text-xs font-semibold text-gray-500">
                    {new Date(flow.date).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                    {' · '}{flow.paymentMethod || 'Dinheiro'}
                    {!customer && flow.description ? ` · ${flow.description}` : ''}
                  </p>
                </div>
                <span className="shrink-0 font-extrabold tabular-nums text-emerald-700">+{formatCurrency(Number(flow.amount) || 0)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Por vendedor (admin/gerente): total e lucro de cada um no período/caixa;
          clicar filtra a lista por ele */}
      {isManagerialUser && bySeller.length > 0 && (
        <section aria-label="Vendas por vendedor" className="gs-card pg-block">
          <div className="pg-block-head">
            <span>Por vendedor · {periodLabel}</span>
            {sellerFilter && (
              <button type="button" onClick={() => setSellerFilter('')}>Ver todos</button>
            )}
          </div>
          <div className="pg-picks">
            {bySeller.map(row => {
              const active = sellerFilter === row.id;
              return (
                <button
                  key={row.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setSellerFilter(active ? '' : row.id)}
                  className="pg-pick"
                >
                  <div className="pg-pick-row">
                    <b>{row.name}</b>
                    <small>{row.count} {row.count === 1 ? 'venda' : 'vendas'}</small>
                  </div>
                  <div className="pg-pick-row">
                    <strong>{formatCurrency(row.total)}</strong>
                    <em className={row.profit < 0 ? 'is-red' : ''}>lucro {formatCurrency(row.profit)}</em>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      <section className="gs-card overflow-hidden">
        <div className="pg-toolbar">
          <div className="pg-search">
            <Search />
            <input
              aria-label="Buscar vendas"
              placeholder="Buscar por cliente, produto ou pagamento"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div role="group" aria-label="Período" className="pg-seg">
            <button type="button" onClick={() => pickDate(todayStr())} className={periodBtn(!registerFilter && selectedDate === todayStr())}>
              Hoje
            </button>
            <button type="button" onClick={() => pickDate(yesterdayStr)} className={periodBtn(!registerFilter && selectedDate === yesterdayStr)}>
              Ontem
            </button>
            <button type="button" onClick={() => pickDate('')} className={periodBtn(!registerFilter && !selectedDate)}>
              Todos
            </button>
            <input
              type="date"
              aria-label="Escolher data"
              value={selectedDate}
              onChange={e => pickDate(e.target.value)}
              className={periodBtn(!!selectedDate && selectedDate !== todayStr() && selectedDate !== yesterdayStr)}
            />
          </div>
          {isManagerialUser && (
            <>
              <select
                aria-label="Vendedor"
                value={sellerFilter}
                onChange={e => setSellerFilter(e.target.value)}
                className={`pg-select ${sellerFilter ? 'is-on' : ''}`}
              >
                <option value="">Todos os vendedores</option>
                {sellerOptions.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
              </select>
              <select
                aria-label="Caixa"
                value={registerFilter}
                // Caixa vale pelo caixa inteiro (pode passar de um dia): solta o filtro de data
                onChange={e => { setRegisterFilter(e.target.value); if (e.target.value) setSelectedDate(''); }}
                className={`pg-select ${registerFilter ? 'is-on' : ''}`}
              >
                <option value="">Todos os caixas</option>
                {registerOptions.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
              </select>
            </>
          )}
          <div className="pg-count">
            {visibleSales.length < filteredSales.length ? `${visibleSales.length} de ${salesCountLabel}` : salesCountLabel}
          </div>
        </div>

        {/* Mobile cards */}
        <div className="sm:hidden divide-y divide-[var(--gs-hair)]">
          {visibleSales.map((sale, index) => (
            <motion.div key={sale.id} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: Math.min(index, 12) * 0.03 }} className={`p-4 space-y-2 ${sale.status === 'cancelled' ? 'bg-red-50/50' : ''}`}>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-bold text-zinc-900">{getCustomerName(sale)}</p>
                  <p className="text-xs font-semibold text-zinc-500 mt-0.5">{new Date(sale.date).toLocaleString('pt-BR')} · {sellerNameOf(sale)}</p>
                </div>
                <div className="text-right">
                  <span className={`font-extrabold tabular-nums text-base block ${sale.status === 'cancelled' ? 'text-red-400 line-through' : 'text-zinc-900'}`}>{formatCurrency(sale.total)}</span>
                  {sale.status !== 'cancelled' && (() => {
                    const feeInfo = getSaleCardFeeInfo(sale, companySettings);
                    if (!feeInfo.hasCard || feeInfo.machineFee <= 0) return null;
                    return (
                      <span className="block text-[10px] font-bold text-emerald-700 tabular-nums">
                        Recebe máq.: {formatCurrency(feeInfo.netFromMachine)}
                      </span>
                    );
                  })()}
                </div>
              </div>
              <div className="flex flex-wrap gap-1">
                {sale.items.map((rawItem, idx) => { const item = resolveItemData(rawItem); return <span key={idx} className="pg-tag">{item.quantity}× {item.name}</span>; })}
              </div>
              <div className="flex items-center justify-between pt-1">
                {sale.status === 'cancelled'
                  ? <span className="pg-tag is-red">Cancelada</span>
                  : <PaymentChip method={sale.paymentMethod} />}
                <div className="flex gap-1">
                  <button type="button" className={actionBtn} onClick={() => setSelectedSale(sale)} aria-label="Ver venda"><Eye className="h-4 w-4" /></button>
                  <button type="button" className={actionBtn} onClick={() => { setPrintSale(sale); setTimeout(() => { printReceipt('printable-receipt'); setTimeout(() => setPrintSale(null), 1000); }, 200); }} aria-label="Imprimir recibo"><Printer className="h-4 w-4" /></button>
                  {sale.status !== 'cancelled' && (<>
                  <button type="button" className={actionBtn} onClick={() => { const d = JSON.parse(JSON.stringify(sale)); setPendingAuthAction({ type: 'edit', sale: d }); }} aria-label="Editar itens"><Edit2 className="h-4 w-4" /></button>
                  <button type="button" className={actionBtn} onClick={() => setPendingAuthAction({ type: 'pdv-trade', sale })} aria-label="Abrir no PDV para troca"><ArrowLeftRight className="h-4 w-4" /></button>
                  <button type="button" className="pg-iconbtn is-danger" onClick={() => setPendingAuthAction({ type: 'delete', sale })} aria-label="Cancelar venda"><Trash2 className="h-4 w-4" /></button>
                  </>)}
                </div>
              </div>
            </motion.div>
          ))}
          {dataLoading && filteredSales.length === 0 && <div className="py-16 text-center text-zinc-400 font-semibold"><p>Carregando vendas...</p></div>}
          {!dataLoading && filteredSales.length === 0 && <div className="py-16 text-center text-zinc-400 font-semibold"><p>Nenhuma venda encontrada.</p></div>}
          {!dataLoading && hasMoreSales && (
            <div className="p-4">
              <Button
                variant="outline"
                className="w-full h-11"
                onClick={() => setVisibleCount((current) => current + SALES_PAGE_SIZE)}
              >
                Carregar mais vendas
              </Button>
            </div>
          )}
        </div>

        {/* Desktop table */}
        <div className="hidden sm:block overflow-x-auto">
          <table className="pg-table">
            <thead>
              <tr>
                <th className="px-3 sm:px-4 py-2">Horário</th>
                <th className="px-2.5 sm:px-3 py-2">Cliente</th>
                <th className="px-2.5 sm:px-3 py-2">Vendedor</th>
                <th className="px-2.5 sm:px-3 py-2">Itens</th>
                <th className="px-2.5 sm:px-3 py-2">Pagamento</th>
                <th className="px-2.5 sm:px-3 py-2 text-right">Total</th>
                <th className="px-3 sm:px-4 py-2 text-right">Ações</th>
              </tr>
            </thead>
            <tbody>
              {visibleSales.map((sale, index) => {
                const d = new Date(sale.date);
                const cancelled = sale.status === 'cancelled';
                return (
                <motion.tr
                  key={sale.id}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: Math.min(index, 12) * 0.03 }}
                  className={cancelled ? 'is-cancelled' : ''}
                >
                  <td className="px-3 sm:px-4 py-2 sm:py-2.5 whitespace-nowrap">
                    <div className="flex flex-col">
                      <span className={`pg-time ${cancelled ? 'is-off' : ''}`}>
                        {d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
                      </span>
                      <span className="pg-date">{d.toLocaleDateString('pt-BR')}</span>
                    </div>
                  </td>
                  <td className="px-2.5 sm:px-3 py-2 sm:py-2.5">
                    <span className="pg-strong">{getCustomerName(sale)}</span>
                  </td>
                  <td className="px-2.5 sm:px-3 py-2 sm:py-2.5">
                    <span className="pg-muted whitespace-nowrap">{sellerNameOf(sale)}</span>
                  </td>
                  <td className="px-2.5 sm:px-3 py-2 sm:py-2.5">
                    <div className="pg-items">
                      {sale.items.map((rawItem, idx) => {
                        const item = resolveItemData(rawItem);
                        return (
                          <div key={idx}>
                            {item.quantity}× {formatProductDisplay(item.name, item.unit, item.boxQuantity)}
                          </div>
                        );
                      })}
                      {sale.deliveryFee ? (
                        <div className="pg-fee">
                          Taxa de entrega: {formatCurrency(sale.deliveryFee)}
                        </div>
                      ) : null}
                    </div>
                  </td>
                  <td className="px-2.5 sm:px-3 py-2 sm:py-2.5">
                    {cancelled ? (
                      <span className="pg-tag is-red">Cancelada</span>
                    ) : (
                      <PaymentChip method={sale.paymentMethod} />
                    )}
                  </td>
                  <td className="px-2.5 sm:px-3 py-2 sm:py-2.5 text-right whitespace-nowrap">
                    <span className={`pg-money ${cancelled ? 'is-off' : ''}`}>{formatCurrency(sale.total)}</span>
                    {!cancelled && (() => {
                      const feeInfo = getSaleCardFeeInfo(sale, companySettings);
                      if (!feeInfo.hasCard || feeInfo.machineFee <= 0) return null;
                      return (
                        <div className="text-[10px] font-bold text-emerald-700 tabular-nums mt-0.5" title={`Taxa Ton (${feeInfo.brandLabel} · ${feeInfo.ratePct.toFixed(2).replace('.', ',')}%): -${formatCurrency(feeInfo.machineFee)}`}>
                          Máq. líq.: {formatCurrency(feeInfo.netFromMachine)}
                        </div>
                      );
                    })()}
                  </td>
                  <td className="px-3 sm:px-4 py-2 sm:py-2.5">
                    <div className="flex items-center justify-end gap-1">
                      <button type="button" className={actionBtn} onClick={() => setSelectedSale(sale)} title="Ver venda" aria-label="Ver venda">
                        <Eye className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        className={actionBtn}
                        onClick={() => {
                          setPrintSale(sale);
                          setTimeout(() => { printReceipt('printable-receipt'); setTimeout(() => setPrintSale(null), 1000); }, 200);
                        }}
                        title="Imprimir recibo"
                        aria-label="Imprimir recibo"
                      >
                        <Printer className="h-4 w-4" />
                      </button>
                      {!cancelled && (<>
                      <button
                        type="button"
                        className={actionBtn}
                        onClick={() => {
                          const deepCopy = JSON.parse(JSON.stringify(sale));
                          setPendingAuthAction({ type: 'edit', sale: deepCopy });
                        }}
                        title="Editar itens"
                        aria-label="Editar itens"
                      >
                        <Edit2 className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        className={actionBtn}
                        onClick={() => setPendingAuthAction({ type: 'pdv-trade', sale })}
                        title="Abrir no PDV para troca"
                        aria-label="Abrir no PDV para troca"
                      >
                        <ArrowLeftRight className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        className="pg-iconbtn is-danger"
                        onClick={() => {
                          setPendingAuthAction({ type: 'delete', sale });
                        }}
                        title="Cancelar venda"
                        aria-label="Cancelar venda"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                      </>)}
                    </div>
                  </td>
                </motion.tr>
                );
              })}
              {dataLoading && filteredSales.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-6 py-12 text-center text-gray-400">
                    <p className="text-lg">Carregando vendas...</p>
                  </td>
                </tr>
              )}
              {!dataLoading && filteredSales.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-6 py-12 text-center text-gray-400">
                    <Receipt className="w-12 h-12 mx-auto mb-3 text-zinc-300" />
                    <p className="text-base font-bold text-zinc-500">Nenhuma venda encontrada.</p>
                  </td>
                </tr>
              )}
              {!dataLoading && hasMoreSales && (
                <tr>
                  <td colSpan={6} className="px-6 py-6 text-center">
                    <Button
                      variant="outline"
                      className="h-11 px-6"
                      onClick={() => setVisibleCount((current) => current + SALES_PAGE_SIZE)}
                    >
                      Carregar mais vendas
                    </Button>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* View Sale Modal */}
      <AnimatePresence>
        {selectedSale && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4 print:hidden"
            onClick={(e) => {
              if (e.target === e.currentTarget) setSelectedSale(null);
            }}
          >
            <motion.div 
              initial={{ scale: 0.95, y: 20 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.95, y: 20 }}
              className="bg-white rounded-2xl p-6 w-full max-w-lg shadow-2xl max-h-[90vh] overflow-y-auto"
            >
              <div className="flex justify-between items-start mb-6">
                <div>
                  <h3 className="text-xl font-bold text-gray-900">Detalhes da Venda</h3>
                  <p className="text-sm text-gray-500 font-mono">#{selectedSale.id.slice(-6)}</p>
                </div>
                <button onClick={() => setSelectedSale(null)} className="text-gray-400 hover:text-gray-600">
                  <X className="w-6 h-6" />
                </button>
              </div>

              <div className="space-y-6">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4 text-sm">
                  <div>
                    <span className="text-gray-500 block mb-1">Data e Hora</span>
                    <span className="font-medium text-gray-900">{new Date(selectedSale.date).toLocaleString('pt-BR')}</span>
                  </div>
                  <div>
                    <span className="text-gray-500 block mb-1">Cliente</span>
                    <span className="font-medium text-gray-900">{getCustomerName(selectedSale)}</span>
                  </div>
                  <div>
                    <span className="text-gray-500 block mb-1">Forma de Pagamento</span>
                    <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-gray-100 text-gray-800">
                      {selectedSale.paymentMethod}
                    </span>
                    {selectedSale.splitAmount1 != null && selectedSale.splitAmount2 != null && (() => {
                      const parts = selectedSale.paymentMethod.split(' + ');
                      return (
                        <div className="mt-1.5 text-xs text-gray-600 space-y-0.5">
                          <div>{parts[0]}: <span className="font-semibold text-gray-800">{formatCurrency(selectedSale.splitAmount1!)}</span></div>
                          <div>{parts[1]}: <span className="font-semibold text-gray-800">{formatCurrency(selectedSale.splitAmount2!)}</span></div>
                        </div>
                      );
                    })()}
                  </div>
                  <div>
                    <span className="text-gray-500 block mb-1">Total</span>
                    <span className="font-bold text-mr-red text-lg">{formatCurrency(selectedSale.total)}</span>
                  </div>
                </div>

                <div>
                  <h4 className="font-semibold text-gray-900 mb-3 border-b pb-2">Itens da Venda</h4>
                  <div className="space-y-3">
                    {selectedSale.items.map((rawItem, idx) => {
                      const item = resolveItemData(rawItem);
                      return (
                        <div key={idx} className="flex justify-between items-center text-sm">
                          <div className="flex items-center gap-2">
                            <span className="bg-gray-100 text-gray-600 px-2 py-1 rounded-md text-xs font-medium">
                              {getDisplayQuantity(item.quantity, item.boxQuantity, item.isBox)}
                            </span>
                            <span className="text-gray-900">{formatProductDisplay(item.name, item.unit, item.boxQuantity)}</span>
                          </div>
                          <span className="text-gray-600 font-medium">
                            {formatCurrency(item.price * item.quantity)}
                          </span>
                        </div>
                      );
                    })}
                    {selectedSale.deliveryFee ? (
                      <div className="flex justify-between items-center text-sm pt-2 border-t border-gray-100 mt-2">
                        <span className="text-gray-600">Taxa de Entrega</span>
                        <span className="text-gray-600 font-medium">{formatCurrency(selectedSale.deliveryFee)}</span>
                      </div>
                    ) : null}
                    {(selectedSale as any).cardFee ? (
                      <div className="flex justify-between items-center text-sm pt-2 border-t border-gray-100 mt-2">
                        <span className="text-purple-600 font-semibold">Taxa {selectedSale.paymentMethod} (repassada ao cliente)</span>
                        <span className="text-purple-600 font-bold">+{formatCurrency((selectedSale as any).cardFee)}</span>
                      </div>
                    ) : null}
                    {(() => {
                      const feeInfo = getSaleCardFeeInfo(selectedSale, companySettings);
                      if (!feeInfo.hasCard) return null;
                      return (
                        <div className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 space-y-1.5 text-xs">
                          <div className="flex items-center justify-between">
                            <span className="font-black uppercase tracking-wider text-[10px] text-emerald-800">
                              Controle Interno — Maquininha Ton ({feeInfo.brandLabel}{feeInfo.installments > 1 ? ` · ${feeInfo.installments}x` : ''})
                            </span>
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-white text-emerald-800 border border-emerald-200">
                              Taxa {feeInfo.ratePct.toFixed(2).replace('.', ',')}%
                            </span>
                          </div>
                          <div className="flex justify-between text-gray-600">
                            <span>Valor passado na máquina:</span>
                            <span className="font-bold text-gray-900 tabular-nums">{formatCurrency(feeInfo.cardGrossAmount)}</span>
                          </div>
                          <div className="flex justify-between text-red-600">
                            <span>Taxa descontada pela Ton:</span>
                            <span className="font-bold tabular-nums">− {formatCurrency(feeInfo.machineFee)}</span>
                          </div>
                          <div className="flex justify-between items-center pt-1.5 border-t border-emerald-200 text-sm font-black text-emerald-900">
                            <span>Você recebe da máquina (líquido):</span>
                            <span className="text-emerald-700 text-base tabular-nums">{formatCurrency(feeInfo.netFromMachine)}</span>
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                </div>

                <div className="flex gap-3 pt-4 border-t border-gray-100">
                  <Button 
                    variant="outline" 
                    className="flex-1 h-12" 
                    onClick={() => setSelectedSale(null)}
                  >
                    Fechar
                  </Button>
                  <Button 
                    className="flex-1 h-12 bg-mr-red hover:bg-mr-red-dark text-white" 
                    onClick={() => printReceipt('printable-receipt')}
                  >
                    <Printer className="w-4 h-4 mr-2" />
                    Imprimir Recibo
                  </Button>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Printable Receipt */}
      <div id="printable-receipt" className="hidden print:block p-1 bg-white text-black font-sans text-[12px] w-full mx-auto leading-[1.3]">
        {(() => {
          const receiptSale = printSale ?? selectedSale;
          if (!receiptSale) return null;
          return (
          <>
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
              <p className="text-[12px] font-bold">WhatsApp: {companySettings?.phone || ''}</p>
            </div>

            <div className="border-t border-dashed border-black my-1 pt-1 text-[11px] font-bold">
              <p>No: {String(receiptSale.id).slice(-8).padStart(8, '0')}</p>
              <p>Data: {new Date(receiptSale.date).toLocaleDateString('pt-BR')} {new Date(receiptSale.date).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</p>
              <p>Pag: {receiptSale.paymentMethod}</p>
              <p className="truncate">Cli: {getCustomerName(receiptSale).toUpperCase()}</p>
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
              {[...receiptSale.items].sort((a, b) => {
                const codeA = Number(a.code) || 0;
                const codeB = Number(b.code) || 0;
                if (codeA !== codeB) return codeA - codeB;
                const nameA = a.name || (a as any).productName || '';
                const nameB = b.name || (b as any).productName || '';
                return nameA.localeCompare(nameB);
              }).map((rawItem, idx) => {
                const item = resolveItemData(rawItem);
                return (
                  <div key={idx} className="flex items-start py-1 border-b border-dashed border-black text-[11px] font-bold">
                    <span className="w-[10%] break-all pr-1">{item.code ?? '---'}</span>
                    <span className="w-[34%] uppercase break-words pr-1">{formatProductDisplay(item.name, item.unit, item.boxQuantity)}</span>
                    <span className="w-[13%] text-center">{getDisplayQuantity(item.quantity, item.boxQuantity, item.isBox)}</span>
                    <span className="w-[20%] text-right whitespace-nowrap">R$ {getDisplayPrice(Number(item.price), item.quantity, item.boxQuantity, item.isBox).toFixed(2).replace('.', ',')}</span>
                    <span className="w-[23%] text-right whitespace-nowrap font-black">R$ {(Number(item.price) * item.quantity).toFixed(2).replace('.', ',')}</span>
                  </div>
                );
              })}
            </div>

            <div className="border-t border-black pt-1 mt-1">
              {receiptSale.deliveryFee ? (
                <div className="flex justify-between text-[11px] font-bold">
                  <span>TAXA ENTREGA:</span>
                  <span>{formatCurrency(receiptSale.deliveryFee)}</span>
                </div>
              ) : null}
              {receiptSale.discount ? (
                <div className="flex justify-between text-[11px] font-bold">
                  <span>DESCONTO:</span>
                  <span>-{formatCurrency(receiptSale.discount)}</span>
                </div>
              ) : null}
              {(receiptSale as any).cardFee ? (
                <div className="flex justify-between text-[11px] font-bold">
                  <span>TAXA {receiptSale.paymentMethod.toUpperCase()}:</span>
                  <span>+{formatCurrency((receiptSale as any).cardFee)}</span>
                </div>
              ) : null}
              {Number((receiptSale as any).usedCredit) > 0 && (
                <>
                  <div className="flex justify-between text-[11px] font-bold">
                    <span>SUBTOTAL:</span>
                    <span>{formatCurrency(receiptSale.total + Number((receiptSale as any).usedCredit))}</span>
                  </div>
                  <div className="flex justify-between text-[11px] font-bold">
                    <span>CRÉDITO DO CLIENTE:</span>
                    <span>-{formatCurrency(Number((receiptSale as any).usedCredit))}</span>
                  </div>
                </>
              )}
              <div className="flex justify-between font-black text-[14px] mt-1">
                <span>{Number((receiptSale as any).usedCredit) > 0 ? 'TOTAL A PAGAR:' : 'TOTAL GERAL:'}</span>
                <span>{formatCurrency(receiptSale.total)}</span>
              </div>

              <div className="mt-1 pt-1 border-t border-dashed border-black text-[11px] font-bold">
                {Number((receiptSale as any).usedCredit) > 0 && receiptSale.total <= 0.005 ? (
                  <div className="flex justify-between font-black">
                    <span>PAGO COM CRÉDITO:</span>
                    <span>{formatCurrency(Number((receiptSale as any).usedCredit))}</span>
                  </div>
                ) : receiptSale.splitAmount1 != null && receiptSale.splitAmount2 != null ? (() => {
                  const parts = receiptSale.paymentMethod.split(' + ');
                  const method1 = (parts[0] || '').toUpperCase();
                  const method2 = (parts[1] || '').toUpperCase();
                  return (
                    <>
                      <div className="flex justify-between">
                        <span>PAGO ({method1}):</span>
                        <span>{formatCurrency(receiptSale.splitAmount1!)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span>PAGO ({method2}):</span>
                        <span>{formatCurrency(receiptSale.splitAmount2!)}</span>
                      </div>
                      <div className="flex justify-between font-black border-t border-black mt-1 pt-1">
                        <span>TOTAL PAGO:</span>
                        <span>{formatCurrency(receiptSale.total)}</span>
                      </div>
                    </>
                  );
                })() : (
                  <div className="flex justify-between font-black">
                    <span>PAGO ({receiptSale.paymentMethod.toUpperCase()}):</span>
                    <span>{formatCurrency(receiptSale.total)}</span>
                  </div>
                )}
              </div>
            </div>

            <div className="text-center mt-3 pt-2 border-t border-dashed border-black text-[12px] font-black">
              <p>Obrigado pela preferência!</p>
            </div>
          </>
          );
        })()}
      </div>

      {/* Edit Sale Modal */}
      <AnimatePresence>
        {showEditModal && editingSale && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4 print:hidden"
            onClick={(e) => {
              if (e.target === e.currentTarget && !isSavingEdit) {
                setShowEditModal(false);
                setEditingSale(null);
              }
            }}
          >
            <motion.div
              initial={{ scale: 0.95, y: 20 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.95, y: 20 }}
              className="bg-white rounded-2xl p-6 w-full max-w-2xl shadow-2xl max-h-[90vh] overflow-y-auto"
            >
              <div className="flex justify-between items-start mb-6">
                <div>
                  <h3 className="text-xl font-bold text-gray-900">Editar Itens da Venda</h3>
                  <p className="text-sm text-gray-500 font-mono">#{editingSale.id.slice(-6)}</p>
                </div>
                <button
                  onClick={() => { if (!isSavingEdit) { setShowEditModal(false); setEditingSale(null); setEditSearch(''); } }}
                  disabled={isSavingEdit}
                  className="text-gray-400 hover:text-gray-600 disabled:opacity-50"
                >
                  <X className="w-6 h-6" />
                </button>
              </div>

              {/* Add Product in Edit Mode */}
              <div className="mb-6 space-y-2 relative">
                <label className="text-xs font-semibold text-gray-500 uppercase tracking-wider">Adicionar Novo Produto</label>
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
                  <Input 
                    placeholder="Buscar produto para adicionar..." 
                    className="pl-10"
                    value={editSearch}
                    onChange={(e) => {
                      setEditSearch(e.target.value);
                      setShowEditResults(true);
                    }}
                    onFocus={() => setShowEditResults(true)}
                  />
                </div>

                <AnimatePresence>
                  {showEditResults && editSearch.length > 0 && (
                    <motion.div 
                      initial={{ opacity: 0, y: -10 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -10 }}
                      className="absolute z-[60] left-0 right-0 top-full mt-1 bg-white rounded-xl shadow-2xl border border-gray-100 max-h-60 overflow-y-auto"
                    >
                      {products
                        .filter(p => matchesSearch(p.name, editSearch) || p.code?.toString() === editSearch.trim())
                        .map(product => (
                          <button
                            key={product.id}
                            className="w-full p-3 text-left hover:bg-gray-50 flex items-center justify-between border-b last:border-0"
                            onClick={() => {
                              if (product.stock <= 0) {
                                toast.warning('Produto sem estoque!');
                                return;
                              }
                              
                              const newItem = {
                                id: generateId(),
                                productId: product.id,
                                code: product.code,
                                name: product.name,
                                quantity: 1,
                                price: product.sellPrice,
                                imageUrl: product.imageUrl,
                                unit: product.unit,
                                boxQuantity: product.boxQuantity
                              };

                              const updatedItems = [...editingSale.items, newItem];
                              const newTotal = editingSale.total + product.sellPrice;
                              
                              setEditingSale({ ...editingSale, items: updatedItems, total: newTotal });
                              setEditSearch('');
                              setShowEditResults(false);
                            }}
                          >
                            <div className="flex items-center gap-3">
                              <div className="w-8 h-8 bg-gray-100 rounded flex items-center justify-center overflow-hidden">
                                {product.imageUrl ? <img src={product.imageUrl} className="w-full h-full object-cover" /> : <Package className="w-4 h-4 text-gray-400" />}
                              </div>
                              <div>
                                <p className="font-bold text-sm text-gray-800">{product.name}</p>
                                <p className="text-[10px] text-gray-500">Estoque: {product.stock} | {formatCurrency(product.sellPrice)}</p>
                              </div>
                            </div>
                            <Plus className="w-4 h-4 text-mr-red" />
                          </button>
                        ))}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              <div className="space-y-4 mb-6">
                <h4 className="font-semibold text-gray-900 mb-3 border-b pb-2">Itens para Editar</h4>
                {editingSale.items.map((rawItem, idx) => {
                  const item = resolveItemData(rawItem);
                  return (
                    <div key={item.id || idx} className="bg-gray-50 p-4 rounded-lg border border-gray-200 flex items-center justify-between">
                      <div className="flex-1">
                        <div className="flex items-center gap-2 mb-2">
                          <span className="text-gray-900 font-medium">{formatProductDisplay(item.name, item.unit, item.boxQuantity)}</span>
                        </div>
                        <p className="text-sm text-gray-500">
                          {formatCurrency(item.price)} cada = {formatCurrency(item.price * item.quantity)}
                        </p>
                      </div>

                      <div className="flex items-center gap-3">
                        <div className="flex items-center gap-2 bg-white border rounded-lg p-1">
                          <button 
                            className="w-8 h-8 flex items-center justify-center rounded hover:bg-gray-100 text-gray-600"
                            onClick={() => {
                              if (item.quantity <= 1) return;
                              const updatedItems = editingSale.items.map((ri, i) => 
                                i === idx ? { ...ri, quantity: Number(ri.quantity) - 1 } : ri
                              );
                              setEditingSale({ 
                                ...editingSale, 
                                items: updatedItems,
                                total: editingSale.total - item.price
                              });
                            }}
                          >
                            <Minus className="w-4 h-4" />
                          </button>
                          <span className="w-8 text-center font-bold">{item.quantity}</span>
                          <button 
                            className="w-8 h-8 flex items-center justify-center rounded hover:bg-gray-100 text-gray-600"
                            onClick={() => {
                              const product = products.find(p => p.id === item.productId);
                              // We need to check stock. Available stock is current product stock 
                              // PLUS what was already in the original sale for this item.
                              const originalItem = originalSale?.items.find(oi => oi.productId === item.productId && (oi.price === item.price || (oi as any).unitPrice === item.price));
                              const originalQty = originalItem ? Number(originalItem.quantity) : 0;
                              const currentInCart = item.quantity;
                              
                              if (product && (product.stock + originalQty - currentInCart) <= 0) {
                                toast.warning('Estoque insuficiente!');
                                return;
                              }

                              const updatedItems = editingSale.items.map((ri, i) => 
                                i === idx ? { ...ri, quantity: Number(ri.quantity) + 1 } : ri
                              );
                              setEditingSale({ 
                                ...editingSale, 
                                items: updatedItems,
                                total: editingSale.total + item.price
                              });
                            }}
                          >
                            <Plus className="w-4 h-4" />
                          </button>
                        </div>

                        <Button 
                          variant="outline" 
                          size="sm" 
                          className="text-red-600 hover:text-red-700 hover:bg-red-50 border-red-200"
                          onClick={() => {
                            const updatedItems = editingSale.items.filter((_, i) => i !== idx);
                            const itemTotal = item.price * item.quantity;
                            const newTotal = editingSale.total - itemTotal;
                            setEditingSale({ ...editingSale, items: updatedItems, total: newTotal });
                          }}
                          title="Remover Item"
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="bg-gray-100 p-4 rounded-lg mb-6">
                <div className="flex justify-between items-center mb-2">
                  <span className="text-gray-600 font-medium">Subtotal:</span>
                  <span className="text-gray-900 font-semibold">
                    {formatCurrency(editingSale.items.reduce((sum, ri) => {
                      const resolved = resolveItemData(ri);
                      return sum + (resolved.price * resolved.quantity);
                    }, 0))}
                  </span>
                </div>
                {editingSale.deliveryFee ? (
                  <div className="flex justify-between items-center mb-2">
                    <span className="text-gray-600 font-medium">Taxa de Entrega:</span>
                    <span className="text-gray-900 font-semibold">{formatCurrency(editingSale.deliveryFee)}</span>
                  </div>
                ) : null}
                <div className="flex justify-between items-center border-t pt-2 border-gray-300">
                  <span className="text-gray-900 font-bold">Total:</span>
                  <span className="text-mr-red font-bold text-lg">{formatCurrency(editingSale.total)}</span>
                </div>
              </div>

              <div className="flex gap-3">
                <Button
                  variant="outline"
                  className="flex-1 h-12"
                  disabled={isSavingEdit}
                  onClick={() => { setShowEditModal(false); setEditingSale(null); }}
                >
                  Cancelar
                </Button>
                <Button
                  className="flex-1 h-12 bg-mr-red hover:bg-mr-red-dark text-white disabled:opacity-60"
                  disabled={isSavingEdit}
                  onClick={async () => {
                    // F2/F6 (auditoria de estoque): a edição inteira (delta de
                    // estoque, substituição dos itens, total recalculado e
                    // diferença de caixa) agora é UMA chamada atômica no
                    // servidor (ver /api/sales/:id/edit) em vez de 2-4
                    // chamadas HTTP separadas — nunca fica estoque ajustado
                    // com a venda ainda na versão antiga, ou vice-versa. O
                    // `disabled={isSavingEdit}' acima é só proteção de UX
                    // contra duplo clique; a garantia real contra duplicidade
                    // é do servidor (delta sempre calculado contra os itens
                    // atuais no banco, nunca contra o que esta tela lembra).
                    if (!editingSale || isSavingEdit) return;
                    setIsSavingEdit(true);
                    try {
                      const result = await editSaleAtomic(editingSale.id, editingSale.items, undefined, approvalTokenRef.current);
                      if (!result.ok) {
                        toast.error(result.error || 'Erro ao salvar alterações da venda.');
                        return;
                      }
                      if (result.deleted) {
                        setSales(prev => prev.filter(s => s.id !== editingSale.id));
                        toast.success('Venda estornada (removida) com sucesso!');
                      } else {
                        setSales(prev => prev.map(s => s.id === editingSale.id ? { ...editingSale, total: result.total ?? editingSale.total } : s));
                        toast.success('Venda editada com sucesso!');
                      }
                      setProducts(getProducts());
                      setShowEditModal(false);
                      setEditingSale(null);
                      setOriginalSale(null);
                    } finally {
                      setIsSavingEdit(false);
                    }
                  }}
                >
                  <Check className="h-4 w-4 mr-2" />
                  {isSavingEdit ? 'Salvando...' : 'Salvar Alterações'}
                </Button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Return / Exchange Modal */}
      <AnimatePresence>
        {returnSale && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4 print:hidden"
            onClick={e => { if (e.target === e.currentTarget && !isProcessingReturn) setReturnSale(null); }}
          >
            <motion.div
              initial={{ scale: 0.95, y: 20 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.95, y: 20 }}
              className="bg-white rounded-2xl p-6 w-full max-w-lg shadow-2xl max-h-[90vh] overflow-y-auto"
            >
              {/* Header */}
              <div className="flex justify-between items-start mb-4">
                <div>
                  <h3 className="text-xl font-bold text-gray-900 flex items-center gap-2">
                    <ArrowLeftRight className="w-5 h-5 text-purple-600" />
                    Troca / Devolução
                  </h3>
                  <p className="text-sm text-gray-500 font-mono">Venda #{returnSale.id.slice(-6)}</p>
                </div>
                <button onClick={() => !isProcessingReturn && setReturnSale(null)} disabled={isProcessingReturn} className="text-gray-400 hover:text-gray-600 disabled:opacity-50"><X className="w-6 h-6" /></button>
              </div>

              {/* Step indicator */}
              <div className="flex items-center mb-2">
                {[1, 2, 3].map(s => (
                  <React.Fragment key={s}>
                    <div className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-black shrink-0 ${returnStep >= s ? 'bg-mr-red text-white' : 'bg-gray-100 text-gray-400'}`}>{s}</div>
                    {s < 3 && <div className={`flex-1 h-1 mx-1 rounded ${returnStep > s ? 'bg-mr-red' : 'bg-gray-200'}`} />}
                  </React.Fragment>
                ))}
              </div>
              <p className="text-xs text-gray-400 mb-5">
                {returnStep === 1 ? 'Selecionar itens para devolver' : returnStep === 2 ? 'Escolher forma de resolução' : 'Confirmar e imprimir comprovante'}
              </p>

              {/* Step 1 — Select items */}
              {returnStep === 1 && (
                <div>
                  <div className="space-y-2 mb-4">
                    {returnSale.items.map((rawItem, idx) => {
                      const item = resolveItemData(rawItem);
                      const sel = returnSelections[idx] || { selected: false, qty: item.quantity, reason: '' };
                      return (
                        <div key={idx} className={`p-3 rounded-xl border-2 transition-all ${sel.selected ? 'border-mr-red bg-red-50' : 'border-gray-200 bg-white'}`}>
                          <div className="flex items-center gap-3">
                            <input
                              type="checkbox"
                              className="w-5 h-5 accent-red-600 cursor-pointer"
                              checked={sel.selected}
                              onChange={e => setReturnSelections(prev => ({ ...prev, [idx]: { ...sel, selected: e.target.checked } }))}
                            />
                            <div className="flex-1">
                              <p className="font-semibold text-gray-900 text-sm">{item.name}</p>
                              <p className="text-xs text-gray-500">{formatCurrency(item.price)} × {item.quantity} = {formatCurrency(item.price * item.quantity)}</p>
                            </div>
                          </div>
                          {sel.selected && (
                            <div className="mt-2 flex items-center gap-2 pl-8 flex-wrap">
                              <div className="flex items-center gap-1">
                                <span className="text-xs text-gray-500">Qtd:</span>
                                <button onClick={() => setReturnSelections(prev => ({ ...prev, [idx]: { ...sel, qty: Math.max(1, sel.qty - 1) } }))} className="w-6 h-6 flex items-center justify-center rounded bg-white border hover:bg-gray-100"><Minus className="w-3 h-3" /></button>
                                <span className="w-8 text-center text-sm font-bold">{sel.qty}</span>
                                <button onClick={() => setReturnSelections(prev => ({ ...prev, [idx]: { ...sel, qty: Math.min(item.quantity, sel.qty + 1) } }))} className="w-6 h-6 flex items-center justify-center rounded bg-white border hover:bg-gray-100"><Plus className="w-3 h-3" /></button>
                                <span className="text-xs text-gray-400">/ {item.quantity}</span>
                              </div>
                              <select
                                value={sel.reason}
                                onChange={e => setReturnSelections(prev => ({ ...prev, [idx]: { ...sel, reason: e.target.value } }))}
                                className="text-xs border rounded-lg px-2 py-1 bg-white"
                              >
                                <option value="">Motivo...</option>
                                <option value="Defeito">Defeito</option>
                                <option value="Desistência">Desistência</option>
                                <option value="Troca">Troca</option>
                                <option value="Outro">Outro</option>
                              </select>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                  {returnedTotal > 0 && (
                    <div className="bg-gray-50 rounded-xl p-3 mb-4 flex justify-between items-center">
                      <span className="text-sm text-gray-600">Total selecionado:</span>
                      <span className="font-black text-mr-red">{formatCurrency(returnedTotal)}</span>
                    </div>
                  )}
                  <div className="flex gap-3">
                    <Button variant="outline" className="flex-1" onClick={() => setReturnSale(null)}>Cancelar</Button>
                    <Button className="flex-1 bg-mr-red hover:bg-mr-red-dark text-white" disabled={selectedReturnItemsList.length === 0} onClick={() => setReturnStep(2)}>Avançar →</Button>
                  </div>
                </div>
              )}

              {/* Step 2 — Resolution */}
              {returnStep === 2 && (
                <div>
                  <div className="flex items-center justify-between mb-4 p-3 bg-gray-50 rounded-xl">
                    <span className="text-sm text-gray-600">Total a devolver:</span>
                    <span className="font-black text-mr-red">{formatCurrency(returnedTotal)}</span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 sm:gap-3 mb-4">
                    {([
                      { key: 'refund' as const, label: 'Estorno', sublabel: 'Devolver $', icon: <DollarSign className="w-5 h-5" /> },
                      { key: 'credit' as const, label: 'Crédito', sublabel: 'Vale troca', icon: <Wallet className="w-5 h-5" /> },
                      { key: 'exchange' as const, label: 'Troca', sublabel: 'Novo produto', icon: <ArrowLeftRight className="w-5 h-5" /> },
                    ]).map(opt => (
                      <button
                        key={opt.key}
                        onClick={() => setReturnResolution(opt.key)}
                        className={`p-4 rounded-xl border-2 flex flex-col items-center gap-1.5 transition-all ${returnResolution === opt.key ? 'border-mr-red bg-red-50' : 'border-gray-200 hover:border-gray-300'}`}
                      >
                        <div className={returnResolution === opt.key ? 'text-mr-red' : 'text-gray-400'}>{opt.icon}</div>
                        <span className="font-bold text-sm text-gray-900">{opt.label}</span>
                        <span className="text-[10px] text-gray-400">{opt.sublabel}</span>
                      </button>
                    ))}
                  </div>

                  {returnResolution === 'refund' && (
                    <div className="mb-4">
                      <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-2">Método de devolução</p>
                      <div className="flex gap-2">
                        {(['Dinheiro', 'Pix', 'Cartão'] as const).map(m => (
                          <button key={m} onClick={() => setReturnRefundMethod(m)} className={`flex-1 py-2 rounded-xl border-2 font-semibold text-sm transition-all ${returnRefundMethod === m ? 'border-green-500 bg-green-50 text-green-700' : 'border-gray-200 text-gray-600'}`}>{m}</button>
                        ))}
                      </div>
                    </div>
                  )}

                  {returnResolution === 'credit' && (
                    <div className="mb-4 p-4 bg-blue-50 rounded-xl border border-blue-200">
                      <p className="text-sm font-bold text-blue-800">Crédito no valor de {formatCurrency(returnedTotal)}</p>
                      <p className="text-xs text-blue-600 mt-1">O comprovante servirá como voucher para uso em compras futuras.</p>
                    </div>
                  )}

                  {returnResolution === 'exchange' && (
                    <div className="mb-4 space-y-3">
                      <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider">Produto(s) da troca</p>
                      <div className="relative">
                        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
                        <Input
                          placeholder="Buscar produto..."
                          className="pl-10 text-sm"
                          value={returnExchangeSearch}
                          onChange={e => { setReturnExchangeSearch(e.target.value); setReturnShowExchangeResults(true); }}
                          onFocus={() => setReturnShowExchangeResults(true)}
                        />
                        <AnimatePresence>
                          {returnShowExchangeResults && returnExchangeSearch.length > 0 && (
                            <motion.div
                              initial={{ opacity: 0, y: -8 }}
                              animate={{ opacity: 1, y: 0 }}
                              exit={{ opacity: 0, y: -8 }}
                              className="absolute z-[70] left-0 right-0 top-full mt-1 bg-white rounded-xl shadow-2xl border max-h-48 overflow-y-auto"
                            >
                              {products
                                .filter(p => matchesSearch(p.name, returnExchangeSearch))
                                .slice(0, 8)
                                .map(product => (
                                  <button
                                    key={product.id}
                                    className="w-full p-3 text-left hover:bg-gray-50 flex items-center justify-between border-b last:border-0"
                                    onClick={() => {
                                      setReturnExchangeItems(prev => {
                                        const existing = prev.findIndex(i => i.productId === product.id);
                                        if (existing > -1) return prev.map((i, n) => n === existing ? { ...i, quantity: i.quantity + 1 } : i);
                                        return [...prev, { id: generateId(), productId: product.id, code: product.code, name: product.name, quantity: 1, price: product.sellPrice, unit: product.unit, boxQuantity: product.boxQuantity }];
                                      });
                                      setReturnExchangeSearch('');
                                      setReturnShowExchangeResults(false);
                                    }}
                                  >
                                    <div>
                                      <p className="font-semibold text-sm text-gray-800">{product.name}</p>
                                      <p className="text-xs text-gray-400">Estoque: {product.stock} | {formatCurrency(product.sellPrice)}</p>
                                    </div>
                                    <Plus className="w-4 h-4 text-mr-red" />
                                  </button>
                                ))}
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>

                      {returnExchangeItems.length > 0 && (
                        <div className="space-y-2">
                          {returnExchangeItems.map((ei, idx) => (
                            <div key={idx} className="flex items-center gap-2 p-2 bg-purple-50 rounded-lg border border-purple-200">
                              <span className="flex-1 text-sm font-medium text-gray-800">{ei.name}</span>
                              <div className="flex items-center gap-1">
                                <button onClick={() => { if (ei.quantity <= 1) setReturnExchangeItems(prev => prev.filter((_, i) => i !== idx)); else setReturnExchangeItems(prev => prev.map((i, n) => n === idx ? { ...i, quantity: i.quantity - 1 } : i)); }} className="w-6 h-6 flex items-center justify-center rounded bg-white border"><Minus className="w-3 h-3" /></button>
                                <span className="w-7 text-center text-sm font-bold">{ei.quantity}</span>
                                <button onClick={() => setReturnExchangeItems(prev => prev.map((i, n) => n === idx ? { ...i, quantity: i.quantity + 1 } : i))} className="w-6 h-6 flex items-center justify-center rounded bg-white border"><Plus className="w-3 h-3" /></button>
                              </div>
                              <span className="text-sm font-bold w-16 text-right">{formatCurrency(ei.price * ei.quantity)}</span>
                              <button onClick={() => setReturnExchangeItems(prev => prev.filter((_, i) => i !== idx))} className="text-red-400 hover:text-red-600"><X className="w-3 h-3" /></button>
                            </div>
                          ))}
                        </div>
                      )}

                      <div className="bg-gray-50 rounded-xl p-3 space-y-1.5 text-sm">
                        <div className="flex justify-between">
                          <span className="text-gray-600">Devolvido:</span>
                          <span className="font-bold text-green-600">{formatCurrency(returnedTotal)}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-gray-600">Nova troca:</span>
                          <span className="font-bold text-purple-600">{formatCurrency(exchangeTotal)}</span>
                        </div>
                        <div className="flex justify-between border-t pt-1.5">
                          <span className="font-bold">{returnBalance >= 0 ? 'A receber:' : 'A cobrar:'}</span>
                          <span className={`font-black ${returnBalance >= 0 ? 'text-green-600' : 'text-red-600'}`}>{formatCurrency(Math.abs(returnBalance))}</span>
                        </div>
                      </div>
                    </div>
                  )}

                  <div className="flex gap-3">
                    <Button variant="outline" className="flex-1" onClick={() => setReturnStep(1)}>← Voltar</Button>
                    <Button
                      className="flex-1 bg-mr-red hover:bg-mr-red-dark text-white"
                      disabled={!returnResolution || (returnResolution === 'exchange' && returnExchangeItems.length === 0)}
                      onClick={() => setReturnStep(3)}
                    >
                      Revisar →
                    </Button>
                  </div>
                </div>
              )}

              {/* Step 3 — Confirm */}
              {returnStep === 3 && (
                <div>
                  <div className="space-y-3 bg-gray-50 rounded-xl p-4 text-sm mb-4">
                    <div className="font-bold text-gray-700 border-b border-gray-200 pb-2">Itens devolvidos</div>
                    {selectedReturnItemsList.map((si, idx) => (
                      <div key={idx} className="flex justify-between gap-2">
                        <span className="text-gray-700">{si.qty}x {si.item.name}{si.reason ? <span className="text-xs text-gray-400 ml-1">({si.reason})</span> : null}</span>
                        <span className="font-medium shrink-0">{formatCurrency(si.item.price * si.qty)}</span>
                      </div>
                    ))}
                    <div className="flex justify-between font-bold border-t border-gray-200 pt-2">
                      <span>Total devolvido:</span>
                      <span className="text-green-600">{formatCurrency(returnedTotal)}</span>
                    </div>

                    {returnResolution === 'exchange' && returnExchangeItems.length > 0 && (
                      <>
                        <div className="font-bold text-gray-700 border-b border-gray-200 pb-2 mt-1">Itens da troca</div>
                        {returnExchangeItems.map((ei, idx) => (
                          <div key={idx} className="flex justify-between">
                            <span className="text-gray-700">{ei.quantity}x {ei.name}</span>
                            <span className="font-medium">{formatCurrency(ei.price * ei.quantity)}</span>
                          </div>
                        ))}
                        <div className="flex justify-between font-bold border-t border-gray-200 pt-2">
                          <span>Total troca:</span>
                          <span className="text-purple-600">{formatCurrency(exchangeTotal)}</span>
                        </div>
                      </>
                    )}

                    <div className="bg-white rounded-lg p-3 border border-gray-200 mt-1">
                      <div className="flex justify-between items-center">
                        <span className="font-bold text-gray-900">Resolução:</span>
                        <span className="font-black text-mr-red">
                          {returnResolution === 'refund' ? 'Estorno' : returnResolution === 'credit' ? 'Crédito' : 'Troca'}
                        </span>
                      </div>
                      {returnResolution === 'refund' && <p className="text-xs text-gray-500 mt-1">Método: {returnRefundMethod}</p>}
                      {returnResolution === 'credit' && <p className="text-xs text-gray-500 mt-1">Crédito gerado: {formatCurrency(returnedTotal)}</p>}
                      {returnBalance !== 0 && (
                        <div className={`flex justify-between font-bold mt-2 pt-2 border-t ${returnBalance > 0 ? 'text-green-600' : 'text-red-600'}`}>
                          <span>{returnBalance > 0 ? 'A devolver ao cliente:' : 'A cobrar do cliente:'}</span>
                          <span>{formatCurrency(Math.abs(returnBalance))}</span>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex gap-3">
                    <Button variant="outline" className="flex-1" disabled={isProcessingReturn} onClick={() => setReturnStep(2)}>← Voltar</Button>
                    <Button className="flex-1 bg-mr-red hover:bg-mr-red-dark text-white disabled:opacity-60" disabled={isProcessingReturn} onClick={handleConfirmReturn}>
                      <Printer className="w-4 h-4 mr-2" />
                      {isProcessingReturn ? 'Processando...' : 'Confirmar e Imprimir'}
                    </Button>
                  </div>
                </div>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <AdminAuthModal
        isOpen={!!pendingAuthAction}
        onClose={() => setPendingAuthAction(null)}
        onSuccess={(auth) => {
          if (!pendingAuthAction) return;
          approvalTokenRef.current = auth.approvalToken;
          if (pendingAuthAction.type === 'edit') {
            setEditingSale(pendingAuthAction.sale);
            setOriginalSale(JSON.parse(JSON.stringify(pendingAuthAction.sale)));
            setShowEditModal(true);
          } else if (pendingAuthAction.type === 'delete') {
            handleDeleteSale(pendingAuthAction.sale);
          } else if (pendingAuthAction.type === 'return') {
            openReturnModal(pendingAuthAction.sale);
          } else if (pendingAuthAction.type === 'pdv-trade') {
            navigate('/painel/pdv', { state: { tradeFromSale: pendingAuthAction.sale, managerApprovalToken: auth.approvalToken } });
          }
          setPendingAuthAction(null);
        }}
        title="Ação Gerencial"
        message={
          pendingAuthAction?.type === 'edit'
            ? "A edição de uma venda concluída exige a senha de um Gerente ou Administrador."
            : pendingAuthAction?.type === 'return'
            ? "A troca/devolução de uma venda exige a senha de um Gerente ou Administrador."
            : pendingAuthAction?.type === 'pdv-trade'
            ? "Abrir a venda no PDV para troca/ajuste exige a senha de um Gerente ou Administrador."
            : "O estorno/exclusão de uma venda exige a senha de um Gerente ou Administrador."
        }
        actionLabel={pendingAuthAction?.type === 'edit' ? 'Editar Venda' : pendingAuthAction?.type === 'return' ? 'Trocar/Devolver' : pendingAuthAction?.type === 'pdv-trade' ? 'Abrir no PDV' : 'Excluir Venda'}
        actionDetails={pendingAuthAction ? `Venda #${pendingAuthAction.sale.id.slice(-6)} - ${getCustomerName(pendingAuthAction.sale)} - ${formatCurrency(pendingAuthAction.sale.total)}` : ''}
        actionLocation="Vendas"
      />
    </div>
  );
}
