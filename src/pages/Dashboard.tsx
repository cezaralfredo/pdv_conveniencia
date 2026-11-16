import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { Package, ShoppingCart, TrendingUp, ArrowUpRight, ArrowDownRight, Wallet, Trophy, Unlock, AlertTriangle, RefreshCw, ChevronRight } from "lucide-react";
import { AreaChart, Donut, Spark, SectionCard } from './dashboardCharts';
import { getSales, getProducts, Sale, Product, getCashFlow, CashFlow, getCurrentUser, getRoles, Role, hasPermission, getCurrentRegister, getRegisters, CashRegister, isInitialSyncComplete, loadHistoricalData, isManagerialRole, getPayables, getReceivables } from '@/store/data';
import { Skeleton } from '@/components/ui/skeleton';
import { formatCurrency, filterSalesForRegister, getSaleCashNet } from '@/lib/utils';
import { useDataSync } from '@/hooks/useDataSync';
import { format } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import './Dashboard.css';


const getProductColor = (name: string) => {
  const palette = ['#e11d48','#7c3aed','#0284c7','#059669','#d97706','#db2777','#4f46e5','#0891b2'];
  let h = 0;
  for (let i = 0; i < name.length; i++) h = name.charCodeAt(i) + ((h << 5) - h);
  return palette[Math.abs(h) % palette.length];
};

const getProductInitials = (name: string) => {
  const words = name.trim().split(/\s+/);
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
};

export default function Dashboard() {
  const navigate = useNavigate();
  const [sales, setSales] = useState<Sale[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [cashFlow, setCashFlow] = useState<CashFlow[]>([]);
  const [registers, setRegisters] = useState<CashRegister[]>([]);
  const [roles, setRoles] = useState<Role[]>([]);
  const [currentUser, setCurrentUser] = useState<any>(null);
  const [syncReady, setSyncReady] = useState(isInitialSyncComplete());
  const [historicalMetricsReady, setHistoricalMetricsReady] = useState(false);

  const hydrateDashboardStateFromStore = () => {
    setSales(getSales());
    setProducts(getProducts());
    setCashFlow(getCashFlow());
    setRegisters(getRegisters());
    setRoles(getRoles());
  };

  useEffect(() => {
    setCurrentUser(getCurrentUser());
    hydrateDashboardStateFromStore();

    const onSyncComplete = () => {
      setSyncReady(true);
      hydrateDashboardStateFromStore();
    };

    window.addEventListener('initialSyncComplete', onSyncComplete);
    return () => window.removeEventListener('initialSyncComplete', onSyncComplete);
  }, []);

  const dashSyncEvents = useMemo(() => ['salesUpdated', 'productsUpdated', 'cashflowUpdated', 'registersUpdated', 'rolesUpdated'], []);
  useDataSync(dashSyncEvents, () => {
    setCurrentUser(getCurrentUser());
    hydrateDashboardStateFromStore();
  });

  const safeStartsWith = (value: any, prefix: string) =>
    typeof value === 'string' && value.startsWith(prefix);

  const userRole = useMemo(
    () => roles.find(r => r.id === currentUser?.roleId),
    [roles, currentUser?.roleId]
  );

  const isEstoquista = useMemo(() => {
    const roleName = (userRole?.name || '').trim().toLowerCase();
    if (roleName === 'estoquista') return true;
    if (String(currentUser?.roleId || '').trim().toLowerCase() === 'estoquista') return true;
    if (String(currentUser?.username || '').trim().toLowerCase() === 'estoquista') return true;
    return false;
  }, [userRole?.name, currentUser?.roleId, currentUser?.username]);

  const showStockDashboard = useMemo(() => {
    if (isEstoquista) return true;
    const canSeeFinance = hasPermission('vendas') || hasPermission('caixa') || hasPermission('relatorios');
    const canSeeProducts = hasPermission('produtos');
    return !canSeeFinance && canSeeProducts;
  }, [isEstoquista]);

  const currentRegister = useMemo(() => getCurrentRegister() || null, [registers]);

  // Admin/gerente: TODAS as vendas do dia (qualquer caixa, aberto ou já
  // fechado) e os caixas de hoje (abertos + fechados hoje). Gavetas: só os
  // abertos (é o dinheiro na loja agora). Demais perfis: só o próprio caixa.
  const isManagerUser = useMemo(
    () => isManagerialRole(String(currentUser?.roleId || '')),
    // roles na dependência: isManagerialRole também compara pelo NOME do perfil
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [currentUser?.roleId, roles]
  );
  const openRegisters = useMemo(() => registers.filter(r => r.status === 'open'), [registers]);
  const scopeRegisters = useMemo(
    () => (isManagerUser ? openRegisters : currentRegister ? [currentRegister] : []),
    [isManagerUser, openRegisters, currentRegister]
  );
  // Caixas que aparecem na faixa "Caixas de hoje": abertos agora + os que
  // abriram ou fecharam hoje
  const todayRegisters = useMemo(() => {
    if (!isManagerUser) return scopeRegisters;
    const dayStart = new Date();
    dayStart.setHours(0, 0, 0, 0);
    const isToday = (d?: string) => !!d && new Date(d) >= dayStart;
    return registers
      .filter(r => r.status === 'open' || isToday(r.closedAt) || isToday(r.openedAt))
      .sort((a, b) => (a.status === b.status ? new Date(a.openedAt).getTime() - new Date(b.openedAt).getTime() : a.status === 'open' ? -1 : 1));
  }, [isManagerUser, scopeRegisters, registers]);
  const scopeRegisterIds = useMemo(() => new Set(scopeRegisters.map(r => r.id)), [scopeRegisters]);

  const shouldLoadHistoricalMetrics = !showStockDashboard && (isManagerUser || scopeRegisters.length > 0);

  useEffect(() => {
    if (!shouldLoadHistoricalMetrics) {
      setHistoricalMetricsReady(true);
      return;
    }

    let cancelled = false;
    setHistoricalMetricsReady(false);
    void loadHistoricalData(['sales', 'cashflow'])
      .then(() => {
        if (cancelled) return;
        hydrateDashboardStateFromStore();
        setHistoricalMetricsReady(true);
      })
      .catch((error) => {
        if (cancelled) return;
        setHistoricalMetricsReady(true);
      });

    return () => {
      cancelled = true;
    };
  }, [shouldLoadHistoricalMetrics, currentRegister?.id, showStockDashboard]);

  const registerSales = useMemo(() => {
    if (isManagerUser) {
      // Dia inteiro, todos os caixas (inclusive venda sem caixa vinculado)
      const dayStart = new Date();
      dayStart.setHours(0, 0, 0, 0);
      return sales.filter((s: any) => s && s.status !== 'cancelled' && new Date(s.date) >= dayStart);
    }
    if (scopeRegisters.length === 0) return [];
    const seen = new Set<string>();
    const out: Sale[] = [];
    for (const reg of scopeRegisters) {
      for (const s of filterSalesForRegister(sales, reg)) {
        if (!s || (s as any).status === 'cancelled' || seen.has(s.id)) continue;
        seen.add(s.id);
        out.push(s);
      }
    }
    return out;
  }, [sales, scopeRegisters, isManagerUser]);

  // Por caixa aberto (faixa do admin/gerente): operador, vendas e gaveta
  // Se o caixa fechou, não aparece no dashboard em tempo real
  const perRegister = useMemo(() => openRegisters.map(reg => {
    // Admin/gerente: só vendas vinculadas a ESTE caixa — a regra antiga de
    // adivinhar pelo horário colocava a mesma venda sem caixa em todos os
    // cartões. Operador (1 caixa só): mantém a regra de sempre.
    const regSales = (isManagerUser
      ? sales.filter((s: any) => s && s.registerId === reg.id)
      : filterSalesForRegister(sales, reg)
    ).filter((s: any) => s && s.status !== 'cancelled');
    const flow = cashFlow.filter((f: any) => f?.registerId === reg.id && !f.voided && !f.reversalOf);
    const inflow = flow.filter((f: any) => f.type === 'in').reduce((a, f: any) => a + (Number(f.amount) || 0), 0);
    const outflow = flow.filter((f: any) => f.type === 'out').reduce((a, f: any) => a + (Number(f.amount) || 0), 0);
    // Faturado por forma de pagamento (sem taxa de cartão; fiado à parte,
    // porque não entrou dinheiro — mesma regra do getSaleCashNet)
    const byMethod = { Dinheiro: 0, Pix: 0, 'Cartão': 0, Fiado: 0 } as Record<'Dinheiro' | 'Pix' | 'Cartão' | 'Fiado', number>;
    const bucket = (m: string): keyof typeof byMethod | null =>
      m === 'Dinheiro' ? 'Dinheiro' : m === 'Pix' ? 'Pix' : m === 'Pagar Depois' ? 'Fiado'
        : /d[ée]bito|cr[ée]dito|cart[ãa]o/i.test(m) ? 'Cartão' : null;
    for (const s of regSales as any[]) {
      const pm = String(s.paymentMethod || '');
      let fee = Number(s.cardFee) || 0;
      const parts: [string, number][] = pm.includes(' + ')
        ? pm.split(' + ').map((m, i) => [m, Number(i === 0 ? s.splitAmount1 : s.splitAmount2) || 0])
        : [[pm, (Number(s.total) || 0) - (Number(s.prepaidAmount) || 0)]];
      for (const [m, amt] of parts) {
        const b = bucket(m);
        if (!b) continue;
        let value = amt;
        if (b === 'Cartão' && fee > 0) { value -= fee; fee = 0; }
        byMethod[b] += value;
      }
    }
    // Pagamentos (parciais) de pedido recebidos neste caixa — lançamento com
    // orderId. Já entravam no "Total no caixa", mas não apareciam em nenhuma
    // forma de pagamento (ex.: sinal de R$ 300 no Pix sumia da divisão).
    // Sem contagem dupla: a venda do pedido conta só total − prepaidAmount.
    // A gaveta usa só o dinheiro das VENDAS (os pedidos em dinheiro entram
    // nela pelo orderCashIn, logo abaixo).
    const salesDinheiro = byMethod.Dinheiro;
    for (const f of flow as any[]) {
      if (f.type !== 'in' || !f.orderId) continue;
      const b = bucket(String(f.paymentMethod || 'Dinheiro')) ?? 'Dinheiro';
      byMethod[b] += Number(f.amount) || 0;
    }
    // Dinheiro físico na gaveta — mesma regra do fechamento (expectedDinheiro
    // em cashRegister.routes.js): inicial + vendas em dinheiro + pedidos pagos
    // em dinheiro + reforços em dinheiro − saídas em dinheiro. Pix e cartão
    // entram no total do caixa, mas não estão na gaveta.
    const isCashPm = (pm?: string) => !pm || pm === 'Dinheiro' || pm === 'Outros';
    const isSaleFlow = (d?: string) => !!d && (d.startsWith('Venda ') || d.startsWith('Troca -') || d.startsWith('Ajuste Venda'));
    const orderCashIn = flow
      .filter((f: any) => f.type === 'in' && f.orderId && !/^(Pix|D[ée]bito|Cr[ée]dito)/i.test(f.paymentMethod || ''))
      .reduce((a, f: any) => a + (Number(f.amount) || 0), 0);
    const manualCashIn = flow
      .filter((f: any) => f.type === 'in' && !f.orderId && !isSaleFlow(f.description) && isCashPm(f.paymentMethod))
      .reduce((a, f: any) => a + (Number(f.amount) || 0), 0);
    const cashOut = flow
      .filter((f: any) => f.type === 'out' && !f.description?.startsWith('Estorno Venda') && !f.description?.startsWith('Troca -') && isCashPm(f.paymentMethod))
      .reduce((a, f: any) => a + (Number(f.amount) || 0), 0);
    const cashDrawer = (Number(reg.openingBalance) || 0) + salesDinheiro + orderCashIn + manualCashIn - cashOut;
    return {
      id: reg.id,
      operator: reg.operatorName || 'Caixa',
      cashDrawer,
      openedAt: reg.openedAt,
      sales: regSales.reduce((sum, s) => sum + getSaleCashNet(s as any), 0),
      count: regSales.length,
      drawer: (Number(reg.openingBalance) || 0) + inflow - outflow,
      open: reg.status === 'open',
      closedAt: reg.closedAt,
      closingBalance: reg.closingBalance,
      byMethod,
    };
  }), [openRegisters, sales, cashFlow, isManagerUser]);

  // Vendas de hoje sem caixa vinculado (entram no total do dia, fora dos cartões)
  const unlinkedToday = useMemo(() => {
    if (!isManagerUser) return { count: 0, total: 0 };
    const dayStart = new Date();
    dayStart.setHours(0, 0, 0, 0);
    const isToday = (d?: string) => !!d && new Date(d) >= dayStart;
    const allTodayRegisterIds = new Set(
      registers.filter(r => r.status === 'open' || isToday(r.closedAt) || isToday(r.openedAt)).map(r => r.id)
    );
    const list = registerSales.filter((s: any) => !s.registerId || !allTodayRegisterIds.has(s.registerId));
    return { count: list.length, total: list.reduce((sum, s) => sum + getSaleCashNet(s as any), 0) };
  }, [isManagerUser, registers, registerSales]);

  // Vendas do caixa SEM a taxa de cartão (a taxa vai para a operadora, não é
  // receita da loja) — usado nas métricas gerais (ontem, gráfico por hora)
  const saleNet = (s: any) => (Number(s?.total) || 0) - (Number(s?.cardFee) || 0);
  // "Vendas Hoje" precisa bater com o caixa: sem a taxa de cartão E sem a
  // parte "Pagar Depois" (mesma regra do fechamento de caixa — ver
  // getSaleCashNet). Sem isso, "Vendas Hoje" ficava maior que o dinheiro
  // real no caixa sempre que havia venda fiada no dia.
  const totalToday = useMemo(() =>
    registerSales.reduce((sum, s) => sum + getSaleCashNet(s as any), 0)
  , [registerSales]);

  const totalOrdersToday = registerSales.length;

  // Sinais/pagamentos parciais de pedido recebidos HOJE (lançamento com
  // orderId). Contam no dia em que o dinheiro entrou: quando o pedido é
  // finalizado, a venda já desconta o que foi pago antes (getSaleCashNet
  // tira o prepaidAmount). Sem esta soma, o sinal nunca aparecia em
  // "Vendas hoje" — nem no dia do pagamento, nem no da finalização.
  const orderPaymentsToday = useMemo(() => {
    const dayStart = new Date();
    dayStart.setHours(0, 0, 0, 0);
    return cashFlow
      .filter((f: any) => f && f.type === 'in' && f.orderId && !f.voided && !f.reversalOf
        && new Date(f.date) >= dayStart
        && (isManagerUser || scopeRegisterIds.has(f.registerId)))
      .reduce((sum, f: any) => sum + (Number(f.amount) || 0), 0);
  }, [cashFlow, isManagerUser, scopeRegisterIds]);

  const productMap = useMemo(() => new Map(products.map(p => [p.id, p])), [products]);

  const profitToday = useMemo(() => {
    const totalCost = registerSales.reduce((acc, sale) => {
      return acc + (sale.items || []).reduce((itemAcc, item) => {
        const product = productMap.get(item.productId);
        return itemAcc + (((item as any).buyPriceAtSale ?? product?.buyPrice ?? 0) * (item.quantity || 0));
      }, 0);
    }, 0);
    return totalToday - totalCost;
  }, [registerSales, productMap, totalToday]);

  // Lucro é informação restrita: apenas admin/gerente (quem fecha o caixa).
  // Operadores veem "Itens Vendidos" no lugar do card de lucro.
  const canSeeProfit = isManagerUser;

  const itemsSoldToday = useMemo(() =>
    registerSales.reduce((sum, s) =>
      sum + (s.items || []).reduce((acc, i) => acc + (Number(i.quantity) || 0), 0), 0)
  , [registerSales]);

  // Vendas de ontem (dia completo) — base do comparativo "vs ontem" nos cards
  const yesterdayStats = useMemo(() => {
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const yesterdayStart = new Date(todayStart.getTime() - 86_400_000);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const ySales = sales.filter((s: any) => {
      if (!s || s.status === 'cancelled') return false;
      const d = new Date(s.date);
      return d >= yesterdayStart && d < todayStart;
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const total = ySales.reduce((sum, s: any) => sum + saleNet(s), 0);
    // Lucro de ontem: receita líquida − custo (mesma regra do lucro de hoje)
    const profit = ySales.reduce((sum, s: any) => {
      const cost = (Array.isArray(s.items) ? s.items : []).reduce((c: number, i: any) =>
        c + ((Number(i.buyPriceAtSale ?? productMap.get(i.productId)?.buyPrice) || 0) * (Number(i.quantity) || 0)), 0);
      return sum + (saleNet(s) - cost);
    }, 0);
    return { total, ticket: ySales.length > 0 ? total / ySales.length : 0, profit, count: ySales.length };
  }, [sales, productMap]);

  // Pill de comparação: verde/vermelho com % vs ontem; cai no rótulo padrão sem histórico
  const deltaPill = (current: number, previous: number, fallback: React.ReactNode) => {
    if (previous <= 0 || !metricsReady) return fallback;
    const pct = Math.round(((current - previous) / previous) * 100);
    const up = pct >= 0;
    return (
      <p className={`text-xs font-medium flex items-center mt-2 w-fit px-2 py-1 rounded-full ${up ? 'text-green-600 bg-green-50' : 'text-red-600 bg-red-50'}`}>
        {up ? <ArrowUpRight className="w-3 h-3 mr-1" /> : <ArrowDownRight className="w-3 h-3 mr-1" />}
        {up ? '+' : ''}{pct}% vs ontem
      </p>
    );
  };

  const registerFlow = useMemo(() => {
    if (scopeRegisterIds.size === 0) return [];
    return cashFlow.filter(item => scopeRegisterIds.has((item as any)?.registerId) && !item.voided && !(item as any)?.reversalOf);
  }, [cashFlow, scopeRegisterIds]);

  const totalIn = useMemo(() =>
    registerFlow.filter(i => (i as any)?.type === 'in').reduce((acc, curr) => acc + (Number((curr as any)?.amount) || 0), 0)
  , [registerFlow]);

  const totalOut = useMemo(() =>
    registerFlow.filter(i => (i as any)?.type === 'out').reduce((acc, curr) => acc + (Number((curr as any)?.amount) || 0), 0)
  , [registerFlow]);

  const balance = totalIn - totalOut;

  const lowStockProducts  = useMemo(() => products.filter(p => p.stock > 0 && p.stock < 10).sort((a, b) => a.stock - b.stock), [products]);
  const outOfStockProducts = useMemo(() => products.filter(p => p.stock <= 0), [products]);
  const lowStock = lowStockProducts.length;

  // Best Sellers Calculation (TODAY ONLY)
  const bestSellers = useMemo(() => {
    if (showStockDashboard) return [];
    const productSales: Record<string, { name: string, imageUrl: string, quantity: number, total: number }> = {};

    registerSales.forEach((sale: any) => {
      const items = Array.isArray(sale?.items) ? sale.items : [];
      items.forEach((item: any) => {
        const productId = String(item?.productId || '');
        if (!productId) return;
        if (!productSales[productId]) {
          const product = productMap.get(productId);
          productSales[productId] = {
            name: product?.name || 'Produto Removido',
            imageUrl: product?.imageUrl || '',
            quantity: 0,
            total: 0
          };
        }
        const qty = Number(item?.quantity) || 0;
        const price = Number(item?.price) || 0;
        productSales[productId].quantity += qty;
        productSales[productId].total += price * qty;
      });
    });

    return Object.values(productSales)
      .sort((a, b) => b.quantity - a.quantity)
      .slice(0, 5);
  }, [showStockDashboard, registerSales, productMap]);

  // Chart data (Sales by Hour TODAY)
  const chartData = useMemo(() => {
    if (showStockDashboard) return [];
    const hours: Record<string, number> = {};
    
    // Initialize hours from 08:00 to 22:00
    for (let i = 8; i <= 22; i++) {
      hours[`${i.toString().padStart(2, '0')}:00`] = 0;
    }

    registerSales.forEach((sale: any) => {
      if (!sale.date) return;
      const dateObj = new Date(sale.date);
      if (isNaN(dateObj.getTime())) return;
      
      const hour = dateObj.getHours();
      const hourKey = `${hour.toString().padStart(2, '0')}:00`;
      
      if (hours[hourKey] !== undefined) {
        hours[hourKey] += saleNet(sale);
      }
    });

    return Object.entries(hours)
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([time, total]) => ({
        name: time,
        total
      }));
  }, [showStockDashboard, registerSales]);

  const averageTicket = registerSales.length > 0 ? totalToday / registerSales.length : 0;
  // Hora de pico — usado pra destacar a barra mais alta e rotular só ela
  // (nunca um valor em cima de cada barra, vira poluição visual)
  const peakHourEntry = useMemo(() => {
    if (chartData.length === 0) return null;
    const peak = chartData.reduce((max, item) => (Number(item.total) > Number(max.total) ? item : max), chartData[0]);
    return Number(peak.total) > 0 ? peak : null;
  }, [chartData]);
  const metricsReady = historicalMetricsReady && (syncReady || products.length > 0 || registers.length > 0 || cashFlow.length > 0 || sales.length > 0 || !shouldLoadHistoricalMetrics);
  const productsReady = syncReady || products.length > 0;

  // ── Filtro de período (Hoje/Ontem/7 dias/30 dias) ──
  // "Hoje" mantém exatamente o comportamento já existente (baseado no caixa
  // aberto — registerSales — que é o que precisa bater com dinheiro real no
  // caixa). Os outros períodos filtram por data em TODAS as vendas (não só
  // o caixa atual), já que podem abranger caixas já fechados.
  type DashPeriod = 'hoje' | 'ontem' | '7dias' | '30dias';
  const [period, setPeriod] = useState<DashPeriod>('hoje');
  const periodLabels: Record<DashPeriod, string> = { hoje: 'Hoje', ontem: 'Ontem', '7dias': '7 dias', '30dias': '30 dias' };

  const periodRange = useMemo(() => {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const end = new Date();
    if (period === 'ontem') {
      start.setDate(start.getDate() - 1);
      end.setTime(start.getTime() + 86_400_000 - 1);
    } else if (period === '7dias') {
      start.setDate(start.getDate() - 6);
    } else if (period === '30dias') {
      start.setDate(start.getDate() - 29);
    }
    return { start, end };
  }, [period]);

  const periodSales = useMemo(() => {
    if (period === 'hoje') return registerSales;
    return sales.filter((s: any) => {
      if (!s || s.status === 'cancelled') return false;
      const d = new Date(s.date);
      return d >= periodRange.start && d <= periodRange.end;
    });
  }, [period, registerSales, sales, periodRange]);

  const periodTotal = useMemo(() =>
    period === 'hoje' ? totalToday + orderPaymentsToday : periodSales.reduce((sum, s: any) => sum + saleNet(s), 0)
  , [period, totalToday, orderPaymentsToday, periodSales]);

  const periodOrders = periodSales.length;

  const periodProfit = useMemo(() => {
    if (period === 'hoje') return profitToday;
    const totalCost = periodSales.reduce((acc, sale: any) => {
      return acc + (sale.items || []).reduce((itemAcc: number, item: any) => {
        const product = productMap.get(item.productId);
        return itemAcc + ((item.buyPriceAtSale ?? product?.buyPrice ?? 0) * (item.quantity || 0));
      }, 0);
    }, 0);
    return periodTotal - totalCost;
  }, [period, profitToday, periodSales, productMap, periodTotal]);

  const periodTicket = periodOrders > 0 ? periodTotal / periodOrders : 0;

  // Vendas por Hora só faz sentido pra 1 dia (hoje/ontem); 7/30 dias vira
  // vendas por dia — mesmo componente de gráfico, eixo diferente.
  const periodChartData = useMemo(() => {
    if (period === 'hoje') return chartData;
    if (period === 'ontem') {
      const hours: Record<string, number> = {};
      for (let i = 8; i <= 22; i++) hours[`${i.toString().padStart(2, '0')}:00`] = 0;
      periodSales.forEach((sale: any) => {
        const d = new Date(sale.date);
        if (isNaN(d.getTime())) return;
        const key = `${d.getHours().toString().padStart(2, '0')}:00`;
        if (hours[key] !== undefined) hours[key] += saleNet(sale);
      });
      return Object.entries(hours).sort((a, b) => a[0].localeCompare(b[0])).map(([name, total]) => ({ name, total }));
    }
    // 7dias / 30dias: um bucket por dia (dd/mm)
    const days: Record<string, number> = {};
    const dayCount = period === '7dias' ? 7 : 30;
    for (let i = dayCount - 1; i >= 0; i--) {
      const d = new Date();
      d.setHours(0, 0, 0, 0);
      d.setDate(d.getDate() - i);
      days[format(d, 'dd/MM')] = 0;
    }
    periodSales.forEach((sale: any) => {
      const d = new Date(sale.date);
      if (isNaN(d.getTime())) return;
      const key = format(d, 'dd/MM');
      if (days[key] !== undefined) days[key] += saleNet(sale);
    });
    return Object.entries(days).map(([name, total]) => ({ name, total }));
  }, [period, chartData, periodSales]);

  // Hoje/ontem: corta as horas vazias antes da primeira venda e depois da
  // última (ou da hora atual, hoje) — barras mais largas e legíveis.
  const chartBars = useMemo(() => {
    if (period !== 'hoje' && period !== 'ontem') return periodChartData;
    const hourOf = (name: string) => parseInt(name, 10);
    const withSales = periodChartData.filter(d => (Number(d.total) || 0) > 0);
    if (withSales.length === 0) return periodChartData;
    const first = hourOf(withSales[0].name);
    let last = hourOf(withSales[withSales.length - 1].name);
    if (period === 'hoje') last = Math.max(last, Math.min(new Date().getHours(), 22));
    return periodChartData.filter(d => hourOf(d.name) >= first && hourOf(d.name) <= last);
  }, [period, periodChartData]);

  const periodPeakEntry = useMemo(() => {
    if (periodChartData.length === 0) return null;
    const peak = periodChartData.reduce((max, item) => (Number(item.total) > Number(max.total) ? item : max), periodChartData[0]);
    return Number(peak.total) > 0 ? peak : null;
  }, [periodChartData]);

  const periodBestSellers = useMemo(() => {
    if (period === 'hoje') return bestSellers;
    const productSales: Record<string, { name: string, imageUrl: string, quantity: number, total: number }> = {};
    periodSales.forEach((sale: any) => {
      (Array.isArray(sale?.items) ? sale.items : []).forEach((item: any) => {
        const productId = String(item?.productId || '');
        if (!productId) return;
        if (!productSales[productId]) {
          const product = productMap.get(productId);
          productSales[productId] = { name: product?.name || 'Produto Removido', imageUrl: product?.imageUrl || '', quantity: 0, total: 0 };
        }
        const qty = Number(item?.quantity) || 0;
        productSales[productId].quantity += qty;
        productSales[productId].total += (Number(item?.price) || 0) * qty;
      });
    });
    return Object.values(productSales).sort((a, b) => b.quantity - a.quantity).slice(0, 5);
  }, [period, bestSellers, periodSales, productMap]);

  // ── Caixa (Saldo inicial/Entradas/Saídas/Saldo atual) ──
  // "Saldo atual" aqui é o total esperado na gaveta (abertura + movimento),
  // diferente do card "Caixa (Aberto)" acima (totalIn - totalOut), que mede
  // só o fluxo do dia — mantido como já era pra não mudar esse número.
  const cashOpeningBalance = scopeRegisters.reduce((sum, r) => sum + (Number(r.openingBalance) || 0), 0);
  const hasOpenScope = scopeRegisters.length > 0;
  const cashCurrentBalance = cashOpeningBalance + totalIn - totalOut;

  // ── Financeiro (contas a pagar/receber em aberto) ──
  const [payables, setPayables] = useState(() => getPayables());
  const [receivables, setReceivables] = useState(() => getReceivables());
  useDataSync(['payablesUpdated', 'receivablesUpdated'], () => {
    setPayables(getPayables());
    setReceivables(getReceivables());
  });
  const pendingPayables = useMemo(() => payables.filter(p => p.status === 'pending'), [payables]);
  const pendingReceivables = useMemo(() => receivables.filter(r => r.status === 'pending'), [receivables]);
  const totalPendingPayables = useMemo(() => pendingPayables.reduce((s, p) => s + (Number(p.amount) || 0), 0), [pendingPayables]);
  const totalPendingReceivables = useMemo(() => pendingReceivables.reduce((s, r) => s + (Number(r.amount) || 0), 0), [pendingReceivables]);
  const projectedFlow = totalPendingReceivables - totalPendingPayables;

  const [lastUpdated, setLastUpdated] = useState(new Date());
  useDataSync(dashSyncEvents, () => setLastUpdated(new Date()));
  const refreshDashboard = () => {
    hydrateDashboardStateFromStore();
    setPayables(getPayables());
    setReceivables(getReceivables());
    setLastUpdated(new Date());
  };

  // ── Visual: tema Apple (claro/escuro) — src/styles/apple-theme.css + Dashboard.css ──
  // Admin/gerente: todos os caixas abertos do dia + lucro, financeiro e
  // períodos anteriores. Operador: só o próprio caixa (sem lucro, sem
  // financeiro e só "Hoje" — os outros períodos somariam a loja toda).
  // Estoquista (ou perfil só de produtos): visão de estoque.
  const showSalesView = !isEstoquista && !showStockDashboard;
  useEffect(() => {
    if (!isManagerUser && period !== 'hoje') setPeriod('hoje');
  }, [isManagerUser, period]);

  const firstName = currentUser?.name?.split(' ')[0] || 'Usuário';
  const hour = new Date().getHours();
  const greeting = hour < 5 ? 'Boa noite' : hour < 12 ? 'Bom dia' : hour < 18 ? 'Boa tarde' : 'Boa noite';
  // Taxa de cartão já descontada de "Vendas hoje" — a tela de Vendas mostra o
  // total com a taxa, então avisa aqui pra os dois números não parecerem errados
  const periodCardFees = useMemo(() =>
    (period === 'hoje' ? registerSales : periodSales)
      .reduce((sum, s: any) => sum + (s?.status === 'cancelled' ? 0 : Number(s?.cardFee) || 0), 0)
  , [period, registerSales, periodSales]);
  const periodSalesLabel = period === 'hoje' ? 'Vendas hoje' : period === 'ontem' ? 'Vendas ontem' : `Vendas · ${periodLabels[period]}`;
  const salesDelta = isManagerUser && period === 'hoje' && yesterdayStats.total > 0
    ? Math.round(((totalToday + orderPaymentsToday - yesterdayStats.total) / yesterdayStats.total) * 100)
    : null;
  const ticketDelta = isManagerUser && period === 'hoje' && yesterdayStats.ticket > 0
    ? Math.round(((averageTicket - yesterdayStats.ticket) / yesterdayStats.ticket) * 100)
    : null;
  const ordersDelta = isManagerUser && period === 'hoje' && yesterdayStats.count > 0
    ? Math.round(((totalOrdersToday - yesterdayStats.count) / yesterdayStats.count) * 100)
    : null;
  const chartEmpty = chartBars.every(d => (Number(d.total) || 0) <= 0);
  const chartTick = (name: string) => (period === 'hoje' || period === 'ontem') ? `${parseInt(name, 10)}h` : name;
  const periodItems = useMemo(() =>
    periodSales.reduce((sum, s: any) => sum + (Array.isArray(s.items) ? s.items : []).reduce((a: number, i: any) => a + (Number(i.quantity) || 0), 0), 0)
  , [periodSales]);

  // Últimos 12 dias (para os minigráficos dos cartões)
  const dailySeries = useMemo(() => {
    const dayMs = 86_400_000;
    const start = new Date(); start.setHours(0, 0, 0, 0);
    const first = start.getTime() - 11 * dayMs;
    const buckets = Array.from({ length: 12 }, () => ({ total: 0, count: 0, items: 0, cost: 0 }));
    for (const s of sales as any[]) {
      if (!s || s.status === 'cancelled') continue;
      const idx = Math.floor((new Date(s.date).getTime() - first) / dayMs);
      if (idx < 0 || idx > 11) continue;
      const b = buckets[idx];
      b.total += saleNet(s);
      b.count += 1;
      for (const i of Array.isArray(s.items) ? s.items : []) {
        const q = Number(i.quantity) || 0;
        b.items += q;
        b.cost += (Number(i.buyPriceAtSale ?? productMap.get(i.productId)?.buyPrice) || 0) * q;
      }
    }
    return {
      total: buckets.map(b => b.total),
      count: buckets.map(b => b.count),
      ticket: buckets.map(b => (b.count ? b.total / b.count : 0)),
      items: buckets.map(b => b.items),
      profit: buckets.map(b => b.total - b.cost),
    };
  }, [sales, productMap]);

  // "Aberto às 22:45" de um caixa aberto ontem parecia hoje — e o faturado
  // dele (desde ontem) não batia com "Vendas hoje". Deixa explícito.
  const openedLabel = (iso: string) => {
    const d = new Date(iso);
    const todayStart = new Date(); todayStart.setHours(0, 0, 0, 0);
    if (d >= todayStart) return `às ${format(d, 'HH:mm')}`;
    if (d >= new Date(todayStart.getTime() - 86_400_000)) return `ontem às ${format(d, 'HH:mm')}`;
    return `em ${format(d, "dd/MM 'às' HH:mm")}`;
  };

  const money = (v: number) => {
    const [int, cents] = formatCurrency(v).split(',');
    return <>{int}<span className="gs-cents">,{cents}</span></>;
  };
  const delta = (d: number | null) => d === null ? null : (
    <span className={`gs-delta ${d >= 0 ? 'up' : 'down'}`}>
      {d >= 0 ? <ArrowUpRight className="h-3.5 w-3.5" /> : <ArrowDownRight className="h-3.5 w-3.5" />}
      {Math.abs(d)}%
    </span>
  );

  const METHOD_COLORS: Record<'Dinheiro' | 'Pix' | 'Cartão' | 'Fiado', string> = {
    Dinheiro: '#34c759', Pix: '#30b0c7', 'Cartão': '#af52de', Fiado: '#ff9500',
  };

  // Uma linha por caixa aberto (nov/2026): barra horizontal das formas de
  // pagamento + totais. Antes cada caixa era um cartão alto com rosca — com
  // vários caixas a tela ficava comprida e os valores longe dos nomes.
  const registerRow = (r: (typeof perRegister)[number]) => {
    const methods = (['Dinheiro', 'Pix', 'Cartão', 'Fiado'] as const).filter(m => r.byMethod[m] >= 0.005);
    const methodsTotal = methods.reduce((sum, m) => sum + r.byMethod[m], 0);
    return (
      <div key={r.id} className="gs-regrow">
        <div className="gs-regrow-who">
          <span className="gs-reg-av">{(r.operator || '?').trim().charAt(0).toUpperCase()}</span>
          <div className="min-w-0">
            <b className="block truncate">{r.operator}</b>
            <span>Aberto {openedLabel(r.openedAt)} · {r.count} {r.count === 1 ? 'venda' : 'vendas'}</span>
          </div>
        </div>
        <div className="gs-regrow-mix">
          {methodsTotal > 0 ? (
            <>
              <div className="gs-stack" aria-hidden>
                {methods.map(m => <i key={m} style={{ width: `${(r.byMethod[m] / methodsTotal) * 100}%`, background: METHOD_COLORS[m] }} />)}
              </div>
              <div className="gs-stack-legend">
                {methods.map(m => (
                  <span key={m}><i style={{ background: METHOD_COLORS[m] }} />{m === 'Fiado' ? 'Pagar depois' : m} <b className="gs-num">{formatCurrency(r.byMethod[m])}</b></span>
                ))}
              </div>
            </>
          ) : (
            <span className="gs-regrow-none">Sem vendas neste caixa ainda</span>
          )}
        </div>
        <div className="gs-regrow-val"><small>Total no caixa</small><b className="gs-num">{formatCurrency(r.drawer)}</b></div>
        <div className="gs-regrow-val is-cash"><small>Dinheiro na gaveta</small><b className="gs-num">{formatCurrency(r.cashDrawer)}</b></div>
        {hasPermission('caixa') ? (
          <button type="button" onClick={() => navigate('/painel/caixa')} className="gs-link gs-regrow-go">
            Ver caixa <ChevronRight className="h-4 w-4" />
          </button>
        ) : <span />}
      </div>
    );
  };

  const registerCard = (r: (typeof perRegister)[number]) => {
    const methods = (['Dinheiro', 'Pix', 'Cartão', 'Fiado'] as const).filter(m => r.byMethod[m] >= 0.005);
    const methodsTotal = methods.reduce((sum, m) => sum + r.byMethod[m], 0);
    return (
      <SectionCard key={r.id} className="gs-reg" aria-label={`Caixa de ${r.operator}`}>
        <div className="gs-reg-head">
          <span className="gs-reg-av">{(r.operator || '?').trim().charAt(0).toUpperCase()}</span>
          <div className="min-w-0">
            <b className="block truncate">Caixa de {r.operator}</b>
            <span className="gs-muted text-[13px] font-medium">Aberto {openedLabel(r.openedAt)} · {r.count} {r.count === 1 ? 'venda' : 'vendas'}</span>
          </div>
          <span className="gs-open"><i />Aberto</span>
        </div>
        {methods.length > 0 && methodsTotal > 0 ? (
          <div className="gs-reg-body">
            <Donut
              parts={methods.map(m => ({ value: r.byMethod[m], color: METHOD_COLORS[m] }))}
              center={formatCurrency(r.sales).replace('R$', '').trim()}
              caption="Vendido"
            />
            <div className="gs-legend">
              {methods.map(m => (
                <div key={m} className="gs-lg">
                  <i style={{ background: METHOD_COLORS[m] }} />
                  <span>{m === 'Fiado' ? 'Pagar depois' : m}</span>
                  <em>{Math.round((r.byMethod[m] / methodsTotal) * 100)}%</em>
                  <b className="gs-num">{formatCurrency(r.byMethod[m])}</b>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <p className="gs-reg-none">Sem vendas neste caixa ainda</p>
        )}
        <div className="gs-reg-foot">
          <div className="gs-reg-totals">
            <div>
              <div className="gs-label">Total no caixa</div>
              <div className="gs-num text-[22px] font-semibold">{formatCurrency(r.drawer)}</div>
            </div>
            <div>
              <div className="gs-label">Dinheiro na gaveta</div>
              <div className="gs-num text-[22px] font-semibold" style={{ color: 'var(--gs-green)' }}>{formatCurrency(r.cashDrawer)}</div>
            </div>
          </div>
          {hasPermission('caixa') && (
            <button type="button" onClick={() => navigate('/painel/caixa')} className="gs-link inline-flex items-center gap-0.5 text-sm">
              Ver caixa <ChevronRight className="h-4 w-4" />
            </button>
          )}
        </div>
      </SectionCard>
    );
  };

  type Kpi = { label: string; value: string; sub: React.ReactNode; spark: number[]; color: string; soft: string; Icon: typeof TrendingUp; to: string | null };
  const kpis: Kpi[] = [
    isManagerUser ? {
      label: 'Lucro bruto', value: formatCurrency(periodProfit),
      sub: <>Margem {periodTotal > 0 ? ((periodProfit / periodTotal) * 100).toFixed(1).replace('.', ',') : '0,0'}%</>,
      spark: dailySeries.profit, color: '#34c759', soft: 'var(--gs-green-soft)', Icon: TrendingUp,
      to: hasPermission('relatorios') ? '/painel/relatorios' : null,
    } : {
      label: 'Itens vendidos', value: String(itemsSoldToday), sub: 'No seu caixa',
      spark: [], color: '#ff9500', soft: 'var(--gs-accent-soft)', Icon: Package, to: null,
    },
    {
      label: 'Vendas', value: String(periodOrders),
      sub: ordersDelta !== null ? <>{delta(ordersDelta)} vs ontem</> : (period === 'hoje' ? 'Hoje' : 'No período'),
      spark: isManagerUser ? dailySeries.count : [], color: '#0a84ff', soft: 'var(--gs-blue-soft)', Icon: ShoppingCart,
      to: hasPermission('vendas') ? '/painel/vendas' : null,
    },
    {
      label: 'Ticket médio', value: formatCurrency(periodTicket),
      sub: ticketDelta !== null ? <>{delta(ticketDelta)} vs ontem</> : 'Por venda',
      spark: isManagerUser ? dailySeries.ticket : [], color: '#af52de', soft: 'var(--gs-purple-soft)', Icon: Wallet,
      to: hasPermission('vendas') ? '/painel/vendas' : null,
    },
    isManagerUser ? {
      label: 'Itens vendidos', value: periodItems.toLocaleString('pt-BR', { maximumFractionDigits: 1 }),
      sub: periodOrders > 0 ? `${(periodItems / periodOrders).toFixed(1).replace('.', ',')} por venda` : 'Por venda',
      spark: dailySeries.items, color: '#ff9500', soft: 'var(--gs-accent-soft)', Icon: Package,
      to: hasPermission('relatorios') ? '/painel/relatorios' : null,
    } : {
      label: 'Total no caixa', value: hasOpenScope ? formatCurrency(cashCurrentBalance) : '—',
      sub: hasOpenScope ? `Inicial ${formatCurrency(cashOpeningBalance)}` : 'Caixa fechado',
      spark: [], color: '#34c759', soft: 'var(--gs-green-soft)', Icon: Wallet,
      to: hasPermission('caixa') ? '/painel/caixa' : null,
    },
  ];
  const kpiGrid = (cols: string) => (
    <div className={`gs-kpis ${cols}`}>
      {kpis.map(k => (
        <button key={k.label} type="button" disabled={!k.to} onClick={() => k.to && navigate(k.to)} className="gs-card gs-kpi">
          <div className="gs-kpi-top">
            <span className="gs-label">{k.label}</span>
            <span className="gs-kpi-ic" style={{ background: k.soft, color: k.color }}><k.Icon className="h-4 w-4" strokeWidth={1.9} /></span>
          </div>
          {metricsReady ? <span className="gs-kpi-v gs-num">{k.value}</span> : <Skeleton className="h-8 w-32" />}
          <span className="gs-kpi-sub">{k.sub}</span>
          {k.spark.length > 0 && <Spark values={k.spark} color={k.color} />}
        </button>
      ))}
    </div>
  );

  const productThumb = (name: string, imageUrl?: string) => (
    <span className="gs-thumb">
      {imageUrl ? <img src={imageUrl} alt="" loading="lazy" /> : getProductInitials(name)}
    </span>
  );
  const unitsLabel = (n: number) => `${n} ${n === 1 ? 'unidade' : 'unidades'}`;

  const lowStockNotice = productsReady && lowStock > 0 && (
    <SectionCard className="gs-notice" aria-label="Reposição">
      <span className="gs-notice-ic"><AlertTriangle className="h-[18px] w-[18px]" /></span>
      <p>
        {lowStock} {lowStock === 1 ? 'produto precisa' : 'produtos precisam'} de reposição
        <span>{lowStockProducts.filter(p => p.stock <= 3).length} com 3 unidades ou menos{outOfStockProducts.length > 0 ? ` · ${outOfStockProducts.length} esgotados` : ''}</span>
      </p>
      <div className="gs-notice-actions">
        {hasPermission('produtos') && <button type="button" onClick={() => navigate('/painel/estoque')} className="gs-btn ghost">Ver críticos</button>}
        {hasPermission('pedido_compra') && <button type="button" onClick={() => navigate('/painel/pedido-compra')} className="gs-btn dark">Gerar pedido de compra</button>}
      </div>
    </SectionCard>
  );

  const criticalList = (
    <SectionCard className="gs-list" aria-label="Estoque crítico">
      <div className="gs-list-head">
        <h2>Estoque crítico</h2>
        {hasPermission('produtos') && <button type="button" onClick={() => navigate('/painel/estoque')} className="gs-link text-sm">Ver todos</button>}
      </div>
      {lowStockProducts.slice(0, 5).map(product => (
        <div key={product.id} className="gs-it gs-it-crit">
          {productThumb(product.name, product.imageUrl)}
          <div className="min-w-0"><b className="truncate">{product.name}</b><small>{product.category}</small></div>
          <span className={`gs-cap ${product.stock <= 3 ? 'red' : 'org'}`}>{unitsLabel(product.stock)}</span>
        </div>
      ))}
      {lowStockProducts.length === 0 && (
        <div className="gs-empty"><Package className="h-9 w-9" /><p>Estoque em dia.</p></div>
      )}
    </SectionCard>
  );

  const registerStatus = hasOpenScope ? (
    <span className="gs-chip"><i className="ok" />{isManagerUser ? `${scopeRegisters.length} ${scopeRegisters.length === 1 ? 'caixa aberto' : 'caixas abertos'}` : 'Seu caixa está aberto'}</span>
  ) : (
    <span className="gs-chip"><i className="off" />{isManagerUser ? 'Nenhum caixa aberto' : 'Seu caixa está fechado'}</span>
  );

  const headActions = (
    <div className="gs-head-actions">
      {registerStatus}
      {!currentRegister && !hasOpenScope && hasPermission('caixa') && (
        <button type="button" onClick={() => navigate('/painel/caixa')} className="gs-btn dark inline-flex items-center gap-1.5"><Unlock className="h-4 w-4" />Abrir caixa</button>
      )}
      {currentRegister && hasPermission('pdv') && (
        <button type="button" onClick={() => navigate('/painel/pdv')} className="gs-btn ghost">Abrir PDV</button>
      )}
      {isManagerUser && showSalesView && (
        <div className="gs-seg" role="group" aria-label="Período">
          {(['hoje', 'ontem', '7dias', '30dias'] as const).map(p => (
            <button key={p} type="button" aria-pressed={period === p} onClick={() => setPeriod(p)}>{periodLabels[p]}</button>
          ))}
        </div>
      )}
    </div>
  );

  const singleRegisterLayout = isManagerUser && perRegister.length === 1;

  return (
    <div className="gs-dash">
      <header className="gs-head">
        <div>
          <div className="gs-eyebrow">
            {format(new Date(), "EEEE, d 'de' MMMM", { locale: ptBR }).replace(/^./, c => c.toUpperCase())}
            <button type="button" onClick={refreshDashboard} title="Atualizar agora" className="gs-refresh"><RefreshCw className="h-3 w-3" />{format(lastUpdated, 'HH:mm')}</button>
          </div>
          <h1>{greeting}, {firstName}</h1>
        </div>
        {headActions}
      </header>

      {showSalesView ? (
        <>
          {/* Destaque: total do período + gráfico */}
          <SectionCard className="gs-hero" aria-label="Resumo">
            <div className="gs-hero-left">
              <span className="gs-label">{periodSalesLabel}</span>
              {metricsReady ? <span className="gs-big gs-num">{money(periodTotal)}</span> : <Skeleton className="my-3 h-14 w-64" />}
              <div className="gs-hero-meta">
                {salesDelta !== null && metricsReady && <>{delta(salesDelta)}<span className="gs-muted text-[13px] font-medium">vs ontem ({formatCurrency(yesterdayStats.total)})</span></>}
                {salesDelta === null && <span className="gs-muted text-[13px] font-medium">{isManagerUser ? (period === 'hoje' ? 'Todos os caixas' : 'No período') : 'No seu caixa'}</span>}
              </div>
              {metricsReady && periodCardFees > 0.004 && (
                <span className="gs-muted text-[12.5px] font-medium">Já sem a taxa de cartão ({formatCurrency(periodCardFees)})</span>
              )}
              {metricsReady && period === 'hoje' && orderPaymentsToday > 0.004 && (
                <span className="gs-muted text-[12.5px] font-medium">Inclui {formatCurrency(orderPaymentsToday)} recebidos de pedidos (sinal/parcial)</span>
              )}
              {/* Gerente: os números do dia ficam todos aqui (antes vendas e
                  ticket se repetiam nos cartões de baixo, e lucro/itens ficavam
                  abaixo da dobra). Operador continua com os cartões. */}
              {isManagerUser ? (
                <div className="gs-facts is-4">
                  <button type="button" disabled={!hasPermission('vendas')} onClick={() => navigate('/painel/vendas')}>
                    <span>Vendas</span>
                    <b className="gs-num">{periodOrders}</b>
                    {ordersDelta !== null ? <em>{delta(ordersDelta)} <small>vs ontem</small></em> : <em>{period === 'hoje' ? 'hoje' : 'no período'}</em>}
                  </button>
                  <button type="button" disabled={!hasPermission('vendas')} onClick={() => navigate('/painel/vendas')}>
                    <span>Ticket médio</span>
                    <b className="gs-num">{formatCurrency(periodTicket)}</b>
                    {ticketDelta !== null ? <em>{delta(ticketDelta)} <small>vs ontem</small></em> : <em>por venda</em>}
                  </button>
                  <button type="button" disabled={!hasPermission('relatorios')} onClick={() => navigate('/painel/relatorios')}>
                    <span>Lucro bruto</span>
                    <b className="gs-num" style={{ color: 'var(--gs-green)' }}>{formatCurrency(periodProfit)}</b>
                    <em>margem {periodTotal > 0 ? ((periodProfit / periodTotal) * 100).toFixed(1).replace('.', ',') : '0,0'}%</em>
                  </button>
                  <button type="button" disabled={!hasPermission('relatorios')} onClick={() => navigate('/painel/relatorios')}>
                    <span>Itens vendidos</span>
                    <b className="gs-num">{periodItems.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}</b>
                    <em>{periodOrders > 0 ? `${(periodItems / periodOrders).toFixed(1).replace('.', ',')} por venda` : 'por venda'}</em>
                  </button>
                </div>
              ) : (
                <div className="gs-facts">
                  <div><b className="gs-num">{periodOrders}</b><span>{periodOrders === 1 ? 'venda' : 'vendas'}</span></div>
                  <div><b className="gs-num">{formatCurrency(periodTicket)}</b><span>ticket médio</span></div>
                  <div><b>{periodPeakEntry ? chartTick(periodPeakEntry.name) : '—'}</b><span>{period === 'hoje' || period === 'ontem' ? 'melhor horário' : 'melhor dia'}</span></div>
                </div>
              )}
            </div>
            <div className="gs-hero-chart">
              <div className="gs-chart-title">
                <b>Vendas por {period === 'hoje' || period === 'ontem' ? 'hora' : 'dia'}</b>
                <span className="gs-muted text-[13px]">
                  {periodPeakEntry && !chartEmpty ? `${period === 'hoje' || period === 'ontem' ? 'Pico às' : 'Melhor dia:'} ${chartTick(periodPeakEntry.name)} · ` : ''}{periodLabels[period]}
                </span>
              </div>
              {chartEmpty ? (
                <div className="gs-empty gs-chart-empty"><TrendingUp className="h-8 w-8" /><p>Nenhuma venda no período</p></div>
              ) : (
                <AreaChart data={chartBars.map(d => ({ name: d.name, total: Number(d.total) || 0 }))} height={210} tick={chartTick} peakName={periodPeakEntry?.name} />
              )}
            </div>
          </SectionCard>

          {/* Caixas abertos ocupando a largura toda (antes a grade reservava
              3 colunas e sobrava um buraco com 2 caixas). Os números do
              gerente já estão no destaque; operador mantém os cartões. */}
          {isManagerUser ? (
            perRegister.length > 0 && (
              <SectionCard className="gs-reglist" aria-label="Caixas abertos">
                <div className="gs-reglist-head">
                  <h2>{perRegister.length === 1 ? 'Caixa aberto' : 'Caixas abertos'}</h2>
                  <span className="gs-reglist-cols"><span>Total no caixa</span><span>Dinheiro na gaveta</span><span /></span>
                </div>
                {perRegister.map(r => registerRow(r))}
              </SectionCard>
            )
          ) : (
            kpiGrid('cols-4')
          )}
          {isManagerUser && unlinkedToday.count > 0 && (
            <p className="gs-muted -mt-2 text-[13px] font-medium">
              + {formatCurrency(unlinkedToday.total)} em {unlinkedToday.count} {unlinkedToday.count === 1 ? 'venda' : 'vendas'} sem caixa vinculado (já no total do dia)
            </p>
          )}

          {lowStockNotice}

          <div className="gs-row3">
            <SectionCard className="gs-list" aria-label="Mais vendidos">
              <div className="gs-list-head">
                <h2>Mais vendidos {period === 'hoje' ? 'hoje' : period === 'ontem' ? 'ontem' : `· ${periodLabels[period]}`}</h2>
                {hasPermission('relatorios') && <button type="button" onClick={() => navigate('/painel/relatorios')} className="gs-link text-sm">Ver relatório</button>}
              </div>
              {periodBestSellers.map((item, index) => (
                <div key={`${item.name}-${index}`} className="gs-it gs-it-best">
                  <span className={`gs-rank ${index === 0 ? 'gold' : ''}`}>{index + 1}</span>
                  {productThumb(item.name, item.imageUrl)}
                  <div className="min-w-0">
                    <b className="truncate">{item.name}</b>
                    <small>{unitsLabel(item.quantity)}</small>
                    <div className="gs-bar"><i style={{ width: `${(item.quantity / Math.max(1, periodBestSellers[0]?.quantity || 1)) * 100}%` }} /></div>
                  </div>
                  <span className="gs-num font-semibold">{formatCurrency(item.total)}</span>
                </div>
              ))}
              {periodBestSellers.length === 0 && (
                <div className="gs-empty"><Trophy className="h-9 w-9" /><p>Sem vendas no período</p></div>
              )}
            </SectionCard>
            {criticalList}
          </div>

          <div className={isManagerUser ? 'gs-row3' : ''}>
            <SectionCard className="gs-list" aria-label="Caixa">
              <div className="gs-list-head">
                <h2>Caixa</h2>
                {hasPermission('caixa') && <button type="button" onClick={() => navigate('/painel/caixa')} className="gs-link text-sm">Abrir / fechar caixa</button>}
              </div>
              {hasOpenScope ? (
                <div className="gs-tiles">
                  {[
                    { label: 'Saldo inicial', value: cashOpeningBalance, tone: '' },
                    { label: 'Entradas', value: totalIn, tone: 'up' },
                    { label: 'Saídas', value: totalOut, tone: 'down' },
                    { label: 'Saldo atual', value: cashCurrentBalance, tone: '' },
                  ].map(t => (
                    <div key={t.label} className="gs-tile">
                      <span className="gs-label">{t.label}</span>
                      <b className={`gs-num ${t.tone}`}>{formatCurrency(t.value)}</b>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="gs-empty"><Wallet className="h-9 w-9" /><p>{isManagerUser ? 'Nenhum caixa aberto no momento.' : 'Seu caixa está fechado.'}</p></div>
              )}
            </SectionCard>

            {isManagerUser && (
              <SectionCard className="gs-list" aria-label="Financeiro">
                <div className="gs-list-head">
                  <h2>Financeiro</h2>
                  {hasPermission('caixa') && <button type="button" onClick={() => navigate('/painel/fluxo-caixa')} className="gs-link text-sm">Ver fluxo de caixa</button>}
                </div>
                <div className="gs-tiles cols-3">
                  <div className="gs-tile"><span className="gs-label">A receber</span><b className="gs-num">{formatCurrency(totalPendingReceivables)}</b><small>{pendingReceivables.length} título{pendingReceivables.length === 1 ? '' : 's'}</small></div>
                  <div className="gs-tile"><span className="gs-label">A pagar</span><b className="gs-num down">{formatCurrency(totalPendingPayables)}</b><small>{pendingPayables.length} título{pendingPayables.length === 1 ? '' : 's'}</small></div>
                  <div className="gs-tile"><span className="gs-label">Fluxo projetado</span><b className={`gs-num ${projectedFlow >= 0 ? '' : 'down'}`}>{projectedFlow < 0 ? '− ' : ''}{formatCurrency(Math.abs(projectedFlow))}</b><small className={projectedFlow >= 0 ? 'up' : 'down'}>{projectedFlow >= 0 ? 'Positivo' : 'Negativo'}</small></div>
                </div>
              </SectionCard>
            )}
          </div>
        </>
      ) : (
        <>
          {/* Perfis sem acesso a valores: atalhos e estoque */}
          <div className="gs-head-actions">
            {hasPermission('pedidos') && <button type="button" onClick={() => navigate('/painel/pedidos')} className="gs-btn ghost">Pedidos</button>}
            {hasPermission('produtos') && <button type="button" onClick={() => navigate('/painel/estoque')} className="gs-btn ghost">Estoque</button>}
            {hasPermission('produtos') && <button type="button" onClick={() => navigate('/painel/produtos')} className="gs-btn ghost">Produtos</button>}
          </div>

          <div className="gs-kpis cols-3">
            {[
              { label: 'Produtos', value: products.length, sub: 'No catálogo', color: 'var(--gs-ink)' },
              { label: 'Estoque baixo', value: lowStockProducts.length, sub: 'Menos de 10 unidades', color: 'var(--gs-accent-ink)' },
              { label: 'Esgotados', value: outOfStockProducts.length, sub: 'Estoque zerado', color: 'var(--gs-red)' },
            ].map(s => (
              <div key={s.label} className="gs-card gs-kpi">
                <span className="gs-label">{s.label}</span>
                {productsReady ? <span className="gs-kpi-v gs-num" style={{ color: s.color }}>{s.value}</span> : <Skeleton className="h-8 w-16" />}
                <span className="gs-kpi-sub">{s.sub}</span>
              </div>
            ))}
          </div>

          {lowStockNotice}

          <div className="gs-row3">
            {criticalList}
            <SectionCard className="gs-list" aria-label="Esgotados">
              <div className="gs-list-head">
                <h2>Esgotados</h2>
                {hasPermission('produtos') && <button type="button" onClick={() => navigate('/painel/estoque')} className="gs-link text-sm">Ver todos</button>}
              </div>
              <div className="max-h-[420px] overflow-y-auto">
                {outOfStockProducts.map(product => (
                  <div key={product.id} className="gs-it gs-it-crit">
                    {productThumb(product.name, product.imageUrl)}
                    <div className="min-w-0"><b className="truncate">{product.name}</b><small>{product.category}</small></div>
                    <span className="gs-cap gray">Esgotado</span>
                  </div>
                ))}
              </div>
              {outOfStockProducts.length === 0 && (
                <div className="gs-empty"><Package className="h-9 w-9" /><p>Nenhum produto esgotado.</p></div>
              )}
            </SectionCard>
          </div>
        </>
      )}
    </div>
  );
}
