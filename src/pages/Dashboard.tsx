import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { DollarSign, Package, ShoppingCart, TrendingUp, ArrowUpRight, ArrowDownRight, Wallet, Trophy, Unlock, AlertTriangle, RefreshCw, ArrowRight } from "lucide-react";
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
        : [[pm, Number(s.total) || 0]];
      for (const [m, amt] of parts) {
        const b = bucket(m);
        if (!b) continue;
        let value = amt;
        if (b === 'Cartão' && fee > 0) { value -= fee; fee = 0; }
        byMethod[b] += value;
      }
    }
    return {
      id: reg.id,
      operator: reg.operatorName || 'Caixa',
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
    return { total, ticket: ySales.length > 0 ? total / ySales.length : 0, profit };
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
    period === 'hoje' ? totalToday : periodSales.reduce((sum, s: any) => sum + saleNet(s), 0)
  , [period, totalToday, periodSales]);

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

  // ── Visual "balcão" (mesmo do PDV e do catálogo) ──
  // Admin/gerente: todos os caixas abertos do dia + lucro, financeiro e
  // períodos anteriores. Operador: só o próprio caixa (sem lucro, sem
  // financeiro e só "Hoje" — os outros períodos somariam a loja toda).
  // Estoquista (ou perfil só de produtos): visão de estoque.
  const showSalesView = !isEstoquista && !showStockDashboard;
  useEffect(() => {
    if (!isManagerUser && period !== 'hoje') setPeriod('hoje');
  }, [isManagerUser, period]);

  useEffect(() => {
    if (document.getElementById('pos-fonts')) return;
    const link = document.createElement('link');
    link.id = 'pos-fonts';
    link.rel = 'stylesheet';
    link.href = 'https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,700;12..96,800&family=Manrope:wght@500;600;700;800&display=swap';
    document.head.appendChild(link);
  }, []);

  const firstName = currentUser?.name?.split(' ')[0] || 'Usuário';
  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Bom dia' : hour < 18 ? 'Boa tarde' : 'Boa noite';
  const periodSalesLabel = period === 'hoje' ? 'VENDAS HOJE' : period === 'ontem' ? 'VENDAS ONTEM' : `VENDAS · ${periodLabels[period].toUpperCase()}`;
  const salesDelta = isManagerUser && period === 'hoje' && yesterdayStats.total > 0
    ? Math.round(((totalToday - yesterdayStats.total) / yesterdayStats.total) * 100)
    : null;
  const ticketDelta = isManagerUser && period === 'hoje' && yesterdayStats.ticket > 0
    ? Math.round(((averageTicket - yesterdayStats.ticket) / yesterdayStats.ticket) * 100)
    : null;
  const chartMax = Math.max(1, ...periodChartData.map(d => Number(d.total) || 0));
  const chartEmpty = periodChartData.every(d => (Number(d.total) || 0) <= 0);
  const chartTick = (name: string) => (period === 'hoje' || period === 'ontem') ? `${parseInt(name, 10)}h` : name;
  const chartStep = period === '30dias' ? 5 : period === '7dias' ? 1 : 2;

  const display = { fontFamily: "'Bricolage Grotesque', Manrope, system-ui, sans-serif" } as const;
  const cardCls = 'rounded-[22px] border border-[#e7e5df] bg-white';
  const labelCls = 'text-[11px] font-extrabold tracking-[0.05em] text-stone-600';

  const productThumb = (name: string, imageUrl?: string) => (
    <span className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-[#f4f3ef] text-[11px] font-extrabold text-stone-500">
      {imageUrl ? <img src={imageUrl} alt="" loading="lazy" className="h-9 w-9 object-contain mix-blend-multiply" /> : getProductInitials(name)}
    </span>
  );

  const stockChip = (stock: number, unit?: string) => (
    <span className={`shrink-0 rounded-lg px-2.5 py-1 text-[13px] font-extrabold tabular-nums ${stock <= 0 ? 'bg-stone-100 text-stone-600' : stock <= 3 ? 'bg-red-100 text-red-700' : 'bg-orange-100 text-orange-800'}`}>
      {stock <= 0 ? 'Esgotado' : `${stock} ${unit || 'un'}`}
    </span>
  );

  const registerPill = hasOpenScope ? (
    <span className="flex h-9 items-center gap-2 rounded-full bg-zinc-800 px-3.5 text-[13px] font-bold text-stone-100">
      <span className="h-2 w-2 rounded-full bg-green-400" />
      {isManagerUser
        ? `${scopeRegisters.length} ${scopeRegisters.length === 1 ? 'caixa aberto' : 'caixas abertos'}${showSalesView ? ` · ${formatCurrency(cashCurrentBalance)} ${scopeRegisters.length === 1 ? 'na gaveta' : 'nas gavetas'}` : ''}`
        : `Seu caixa aberto${showSalesView ? ` · ${formatCurrency(cashCurrentBalance)} na gaveta` : ''}`}
    </span>
  ) : (
    <span className="flex h-9 items-center gap-2 rounded-full bg-red-950 px-3.5 text-[13px] font-bold text-red-200">
      <span className="h-2 w-2 rounded-full bg-red-400" />
      {isManagerUser ? 'Nenhum caixa aberto' : 'Seu caixa está fechado'}
    </span>
  );

  const heroButtons = (
    <div className="flex flex-wrap items-center gap-2">
      {registerPill}
      {!currentRegister && !hasOpenScope && hasPermission('caixa') && (
        <button type="button" onClick={() => navigate('/painel/caixa')} className="flex h-9 items-center gap-1.5 rounded-full bg-amber-500 px-4 text-[13px] font-extrabold text-zinc-900 hover:bg-amber-400">
          <Unlock className="h-3.5 w-3.5" /> Abrir caixa
        </button>
      )}
      {currentRegister && hasPermission('pdv') && (
        <button type="button" onClick={() => navigate('/painel/pdv')} className="h-9 rounded-full border border-zinc-600 px-4 text-[13px] font-bold text-stone-50 hover:bg-zinc-800">
          Abrir PDV
        </button>
      )}
    </div>
  );

  const lowStockBanner = productsReady && lowStock > 0 && (
    <section aria-label="Reposição" className="flex flex-col gap-3 rounded-[18px] border border-amber-300 bg-amber-50 px-4 py-3.5 sm:flex-row sm:items-center dash-banner">
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-700"><AlertTriangle className="h-5 w-5" /></span>
        <p className="text-[15px] font-extrabold text-amber-900">{lowStock} {lowStock === 1 ? 'produto precisa' : 'produtos precisam'} de reposição</p>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:flex">
        {hasPermission('produtos') && (
          <button type="button" onClick={() => navigate('/painel/estoque')} className="h-10 rounded-xl border border-amber-500 bg-white px-4 text-[13px] font-extrabold text-amber-800 hover:bg-amber-100">Ver críticos</button>
        )}
        {hasPermission('pedido_compra') && (
          <button type="button" onClick={() => navigate('/painel/pedido-compra')} className="h-10 rounded-xl bg-zinc-900 px-4 text-[13px] font-extrabold text-stone-50 hover:bg-zinc-700">Gerar pedido de compra</button>
        )}
      </div>
    </section>
  );

  const criticalList = (
    <section aria-label="Estoque crítico" className={`${cardCls} flex flex-col gap-1 p-5`}>
      <div className="flex items-baseline justify-between pb-1.5">
        <h2 className="m-0 text-xl font-extrabold" style={display}>Estoque crítico</h2>
        {hasPermission('produtos') && <button type="button" onClick={() => navigate('/painel/estoque')} className="text-[13px] font-extrabold text-zinc-900 hover:underline">Ver todos</button>}
      </div>
      {lowStockProducts.slice(0, 5).map(product => (
        <div key={product.id} className="flex items-center gap-3 border-b border-[#f0eee9] px-1 py-2 last:border-0">
          {productThumb(product.name, product.imageUrl)}
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-extrabold">{product.name}</p>
            <p className="text-xs font-semibold text-stone-500">{product.category}</p>
          </div>
          {stockChip(product.stock, product.unit)}
        </div>
      ))}
      {lowStockProducts.length === 0 && (
        <div className="flex flex-1 flex-col items-center justify-center py-10 text-stone-400">
          <Package className="mb-2 h-10 w-10 opacity-40" />
          <p className="text-sm font-semibold">Estoque em dia.</p>
        </div>
      )}
    </section>
  );

  return (
    <div className="flex flex-col gap-5 text-zinc-900 dash-container" style={{ fontFamily: 'Manrope, system-ui, -apple-system, sans-serif' }}>
      {showSalesView ? (
        <>
          {/* Faixa principal: vendas do período + gráfico */}
          <section aria-label="Resumo" className="grid gap-6 rounded-[26px] bg-zinc-900 p-5 text-stone-50 sm:p-7 lg:grid-cols-[minmax(0,1fr)_minmax(0,500px)] dash-hero">
            <div className="flex min-w-0 flex-col gap-3">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <h1 className="m-0 text-2xl font-extrabold sm:text-[26px]" style={display}>{greeting}, {firstName}</h1>
                <span className="text-sm font-semibold text-zinc-400 first-letter:uppercase">{format(new Date(), "EEEE, d 'de' MMMM", { locale: ptBR })}</span>
              </div>
              <span className="mt-1 text-xs font-extrabold tracking-[0.06em] text-zinc-400">{periodSalesLabel}</span>
              {metricsReady ? (
                <span className="text-[44px] font-extrabold leading-[0.95] tabular-nums text-amber-400 sm:text-[60px] dash-hero-total" style={display}>{formatCurrency(periodTotal)}</span>
              ) : <Skeleton className="h-14 w-64 bg-zinc-800" />}
              <div className="flex flex-wrap items-center gap-2.5">
                {salesDelta !== null && metricsReady && (
                  <span className={`rounded-lg px-2.5 py-1 text-[13px] font-extrabold ${salesDelta >= 0 ? 'bg-green-900 text-green-200' : 'bg-red-950 text-red-200'}`}>
                    {salesDelta >= 0 ? '+' : ''}{salesDelta}% vs ontem
                  </span>
                )}
                <span className="text-[13px] font-semibold text-zinc-400">
                  {isManagerUser && period === 'hoje' && yesterdayStats.total > 0
                    ? `Ontem: ${formatCurrency(yesterdayStats.total)}`
                    : `${periodOrders} ${periodOrders === 1 ? 'venda' : 'vendas'}${isManagerUser ? (period === 'hoje' ? (todayRegisters.length > 1 ? ` em ${todayRegisters.length} caixas hoje` : ' hoje') : ' no período') : ' no seu caixa'}`}
                </span>
              </div>
              <div className="mt-1">{heroButtons}</div>
            </div>

            <div className="flex min-w-0 flex-col gap-3">
              <div className="flex items-center justify-between gap-3">
                <button type="button" onClick={refreshDashboard} title="Atualizar agora" className="flex items-center gap-1.5 text-xs font-semibold text-zinc-400 hover:text-zinc-200">
                  <RefreshCw className="h-3.5 w-3.5" /> {format(lastUpdated, 'HH:mm')}
                </button>
                {isManagerUser && <div role="group" aria-label="Período" className="flex gap-1 rounded-xl bg-zinc-800 p-1">
                  {(['hoje', 'ontem', '7dias', '30dias'] as const).map(p => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setPeriod(p)}
                      aria-pressed={period === p}
                      className={`h-8 rounded-lg px-3 text-[13px] font-extrabold transition-colors ${period === p ? 'bg-amber-500 text-zinc-900' : 'text-zinc-300 hover:text-white'}`}
                    >
                      {periodLabels[p]}
                    </button>
                  ))}
                </div>}
              </div>
              {chartEmpty ? (
                <div className="flex h-[168px] flex-col items-center justify-center rounded-2xl bg-zinc-800/60 text-zinc-500 dash-chart-container">
                  <TrendingUp className="mb-2 h-8 w-8 opacity-50" />
                  <p className="text-sm font-semibold">Nenhuma venda no período</p>
                </div>
              ) : (
                <div className="flex h-[168px] items-end gap-1 dash-chart-container" aria-label={`Vendas por ${period === 'hoje' || period === 'ontem' ? 'hora' : 'dia'}`}>
                  {periodChartData.map((entry, i) => {
                    const value = Number(entry.total) || 0;
                    const isPeak = !!periodPeakEntry && entry.name === periodPeakEntry.name;
                    return (
                      <div key={entry.name} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1.5" title={`${chartTick(entry.name)}: ${formatCurrency(value)}`}>
                        {isPeak && <span className="whitespace-nowrap text-[10px] font-extrabold tabular-nums text-amber-400">{formatCurrency(value)}</span>}
                        <div className={`w-full rounded-t-md rounded-b-sm ${isPeak ? 'bg-amber-500' : 'bg-zinc-700'}`} style={{ height: `${Math.max(3, Math.round((value / chartMax) * 112))}px` }} />
                        <span className="h-3 text-[10px] font-bold text-zinc-500">{i % chartStep === 0 ? chartTick(entry.name) : ''}</span>
                      </div>
                    );
                  })}
                </div>
              )}
              <div className="flex justify-between text-xs font-bold text-zinc-400">
                <span>{period === 'hoje' || period === 'ontem' ? 'Melhor horário' : 'Melhor dia'}: <b className="text-stone-50">{periodPeakEntry ? chartTick(periodPeakEntry.name) : '—'}</b></span>
                <span>{periodOrders} {periodOrders === 1 ? 'venda' : 'vendas'}</span>
              </div>
            </div>
          </section>

          {/* Caixas abertos: quanto cada um faturou (admin/gerente) */}
          {isManagerUser && perRegister.length > 0 && (
            <section aria-label="Caixas abertos" className="flex flex-col gap-3 dash-registers-section">
              <div className="flex items-baseline justify-between">
                <h2 className="m-0 text-xl font-extrabold" style={display}>Caixas abertos</h2>
                {hasPermission('caixa') && <button type="button" onClick={() => navigate('/painel/caixa')} className="text-[13px] font-extrabold text-zinc-900 hover:underline">Ver caixa</button>}
              </div>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {perRegister.map(r => (
                  <div key={r.id} className={`${cardCls} flex flex-col gap-3 p-4 sm:p-5 dash-register-card`}>
                    <div className="flex items-center gap-3">
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-zinc-900 text-[15px] font-extrabold text-amber-400">{(r.operator || '?').trim().charAt(0).toUpperCase()}</span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[15px] font-extrabold">{r.operator}</p>
                        <p className="text-xs font-semibold text-stone-500">
                          Aberto às {format(new Date(r.openedAt), 'HH:mm')} · {r.count} {r.count === 1 ? 'venda' : 'vendas'}
                        </p>
                      </div>
                      <span className="flex items-center gap-1.5 rounded-full bg-green-100 px-2.5 py-1 text-[11px] font-extrabold text-green-800">
                        <span className="h-1.5 w-1.5 rounded-full bg-green-600" />Aberto
                      </span>
                    </div>
                    <div className="flex items-end justify-between gap-3">
                      <div className="flex flex-col gap-1">
                        <span className={labelCls}>FATURADO</span>
                        <span className="text-[28px] font-extrabold leading-none tabular-nums dash-register-sales" style={display}>{formatCurrency(r.sales)}</span>
                      </div>
                      <div className="flex flex-col items-end gap-1">
                        <span className={labelCls}>NA GAVETA</span>
                        <span className="text-[15px] font-extrabold tabular-nums">{formatCurrency(r.drawer)}</span>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {(['Dinheiro', 'Pix', 'Cartão', 'Fiado'] as const).filter(m => Math.abs(r.byMethod[m]) >= 0.005).map(m => (
                        <span key={m} className={`rounded-lg px-2 py-1 text-xs font-extrabold tabular-nums ${m === 'Fiado' ? 'bg-orange-100 text-orange-800' : 'bg-[#f4f3ef] text-stone-700'}`}>
                          {m} {formatCurrency(r.byMethod[m])}
                        </span>
                      ))}
                      {r.count === 0 && <span className="rounded-lg bg-[#f4f3ef] px-2 py-1 text-xs font-extrabold text-stone-500">Sem vendas ainda</span>}
                    </div>
                  </div>
                ))}
              </div>
              {unlinkedToday.count > 0 && (
                <p className="text-[13px] font-semibold text-stone-600">
                  + {formatCurrency(unlinkedToday.total)} em {unlinkedToday.count} {unlinkedToday.count === 1 ? 'venda' : 'vendas'} sem caixa vinculado (já no total do dia)
                </p>
              )}
            </section>
          )}

          {/* Números */}
          <section aria-label="Números" className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4 dash-stats-grid">
            {[
              isManagerUser ? {
                label: 'LUCRO BRUTO', value: formatCurrency(periodProfit),
                note: `Margem ${periodTotal > 0 ? ((periodProfit / periodTotal) * 100).toFixed(1).replace('.', ',') : '0,0'}%`,
                tone: 'neutral', to: hasPermission('relatorios') ? '/painel/relatorios' : null,
              } : {
                label: 'ITENS VENDIDOS', value: String(itemsSoldToday),
                note: 'No seu caixa', tone: 'neutral', to: null,
              },
              {
                label: 'PEDIDOS', value: String(periodOrders),
                note: periodOrders === 1 ? '1 concluído' : `${periodOrders} concluídos`,
                tone: 'neutral', to: hasPermission('pedidos') ? '/painel/pedidos' : null,
              },
              {
                label: 'TICKET MÉDIO', value: formatCurrency(periodTicket),
                note: ticketDelta !== null ? `${ticketDelta >= 0 ? '+' : ''}${ticketDelta}% vs ontem` : 'Por venda',
                tone: ticketDelta === null ? 'neutral' : ticketDelta >= 0 ? 'up' : 'down', to: hasPermission('vendas') ? '/painel/vendas' : null,
              },
              {
                label: isManagerUser && scopeRegisters.length > 1 ? 'NAS GAVETAS' : 'CAIXA ATUAL', value: hasOpenScope ? formatCurrency(cashCurrentBalance) : '—',
                note: hasOpenScope ? (isManagerUser && scopeRegisters.length > 1 ? `${scopeRegisters.length} caixas abertos` : `Inicial ${formatCurrency(cashOpeningBalance)}`) : 'Caixa fechado',
                tone: 'neutral', to: hasPermission('caixa') ? '/painel/caixa' : null,
              },
            ].map(stat => (
              <button
                key={stat.label}
                type="button"
                onClick={() => stat.to && navigate(stat.to)}
                disabled={!stat.to}
                className={`${cardCls} flex flex-col items-start gap-2 p-4 text-left transition-colors enabled:hover:border-stone-300 sm:px-5 sm:py-[18px] dash-stat-card`}
              >
                <span className={labelCls}>{stat.label}</span>
                {metricsReady ? (
                  <span className="text-2xl font-extrabold leading-none tabular-nums sm:text-[30px] dash-stat-value" style={display}>{stat.value}</span>
                ) : <Skeleton className="h-7 w-28" />}
                <span className={`rounded-md px-2 py-0.5 text-xs font-extrabold ${stat.tone === 'up' ? 'bg-green-100 text-green-800' : stat.tone === 'down' ? 'bg-red-100 text-red-700' : 'bg-[#f4f3ef] text-stone-700'}`}>{stat.note}</span>
              </button>
            ))}
          </section>

          {lowStockBanner}

          <div className="grid gap-4 lg:grid-cols-2 dash-bottom-grid">
            {/* Mais vendidos */}
            <section aria-label="Mais vendidos" className={`${cardCls} flex flex-col gap-1 p-5`}>
              <div className="flex items-baseline justify-between pb-1.5">
                <h2 className="m-0 text-xl font-extrabold" style={display}>Mais vendidos {period === 'hoje' ? 'hoje' : period === 'ontem' ? 'ontem' : `· ${periodLabels[period]}`}</h2>
                {hasPermission('relatorios') && <button type="button" onClick={() => navigate('/painel/relatorios')} className="text-[13px] font-extrabold text-zinc-900 hover:underline">Ver relatório</button>}
              </div>
              {periodBestSellers.map((item, index) => (
                <div key={`${item.name}-${index}`} className="flex items-center gap-3 border-b border-[#f0eee9] px-1 py-2 last:border-0">
                  <span className={`w-6 shrink-0 text-lg font-extrabold tabular-nums ${index === 0 ? 'text-amber-600' : 'text-stone-400'}`} style={display}>{index + 1}</span>
                  {productThumb(item.name, item.imageUrl)}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-extrabold">{item.name}</p>
                    <p className="text-xs font-semibold text-stone-500">{item.quantity} un</p>
                  </div>
                  <span className="shrink-0 text-[15px] font-extrabold tabular-nums">{formatCurrency(item.total)}</span>
                </div>
              ))}
              {periodBestSellers.length === 0 && (
                <div className="flex flex-1 flex-col items-center justify-center py-10 text-stone-400">
                  <Trophy className="mb-2 h-10 w-10 opacity-40" />
                  <p className="text-sm font-semibold">Sem vendas no período</p>
                </div>
              )}
            </section>

            {criticalList}
          </div>

          <div className={`grid gap-4 ${isManagerUser ? 'lg:grid-cols-2' : ''}`}>
            {/* Caixa */}
            <section aria-label="Caixa" className={`${cardCls} flex flex-col gap-4 p-5`}>
              <div className="flex items-baseline justify-between">
                <h2 className="m-0 text-xl font-extrabold" style={display}>Caixa</h2>
                {hasPermission('caixa') && (
                  <button type="button" onClick={() => navigate('/painel/caixa')} className="flex items-center gap-1 text-[13px] font-extrabold text-zinc-900 hover:underline">
                    Abrir / fechar caixa <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              {hasOpenScope ? (
                <>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 dash-cash-grid">
                  {[
                    { label: 'SALDO INICIAL', value: cashOpeningBalance, cls: 'text-zinc-900' },
                    { label: 'ENTRADAS', value: totalIn, cls: 'text-green-700' },
                    { label: 'SAÍDAS', value: totalOut, cls: 'text-red-700' },
                    { label: 'SALDO ATUAL', value: cashCurrentBalance, cls: 'text-zinc-900' },
                  ].map(k => (
                    <div key={k.label} className="flex flex-col gap-1.5 rounded-2xl bg-[#f4f3ef] p-3">
                      <span className={labelCls}>{k.label}</span>
                      <span className={`text-lg font-extrabold tabular-nums ${k.cls}`}>{formatCurrency(k.value)}</span>
                    </div>
                  ))}
                </div>
                </>
              ) : (
                <div className="flex flex-col items-center justify-center py-6 text-stone-400">
                  <Wallet className="mb-2 h-9 w-9 opacity-40" />
                  <p className="text-sm font-semibold">{isManagerUser ? 'Nenhum caixa aberto no momento.' : 'Seu caixa está fechado.'}</p>
                </div>
              )}
            </section>

            {/* Financeiro (só admin/gerente) */}
            {isManagerUser && <section aria-label="Financeiro" className={`${cardCls} flex flex-col gap-4 p-5`}>
              <div className="flex items-baseline justify-between">
                <h2 className="m-0 text-xl font-extrabold" style={display}>Financeiro</h2>
                {hasPermission('caixa') && <button type="button" onClick={() => navigate('/painel/fluxo-caixa')} className="text-[13px] font-extrabold text-zinc-900 hover:underline">Ver fluxo de caixa</button>}
              </div>
              <div className="grid grid-cols-3 gap-3 dash-financial-grid">
                <div className="flex flex-col gap-1.5 rounded-2xl bg-[#f4f3ef] p-3">
                  <span className={labelCls}>A RECEBER</span>
                  <span className="text-lg font-extrabold tabular-nums">{formatCurrency(totalPendingReceivables)}</span>
                  <span className="text-xs font-semibold text-stone-500">{pendingReceivables.length} título{pendingReceivables.length === 1 ? '' : 's'}</span>
                </div>
                <div className="flex flex-col gap-1.5 rounded-2xl bg-[#f4f3ef] p-3">
                  <span className={labelCls}>A PAGAR</span>
                  <span className="text-lg font-extrabold tabular-nums text-red-700">{formatCurrency(totalPendingPayables)}</span>
                  <span className="text-xs font-semibold text-stone-500">{pendingPayables.length} título{pendingPayables.length === 1 ? '' : 's'}</span>
                </div>
                <div className="flex flex-col gap-1.5 rounded-2xl bg-[#f4f3ef] p-3">
                  <span className={labelCls}>FLUXO PROJETADO</span>
                  <span className={`text-lg font-extrabold tabular-nums ${projectedFlow >= 0 ? 'text-zinc-900' : 'text-red-700'}`}>{projectedFlow < 0 ? '− ' : ''}{formatCurrency(Math.abs(projectedFlow))}</span>
                  <span className={`text-xs font-extrabold ${projectedFlow >= 0 ? 'text-green-700' : 'text-red-600'}`}>{projectedFlow >= 0 ? 'Positivo' : 'Negativo'}</span>
                </div>
              </div>
            </section>}
          </div>
        </>
      ) : (
        <>
          {/* Perfis sem acesso a valores: caixa, atalhos e estoque */}
          <section aria-label="Resumo" className="flex flex-col gap-4 rounded-[26px] bg-zinc-900 p-5 text-stone-50 sm:p-7">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h1 className="m-0 text-2xl font-extrabold sm:text-[26px]" style={display}>{greeting}, {firstName}</h1>
              <span className="text-sm font-semibold text-zinc-400 first-letter:uppercase">{format(new Date(), "EEEE, d 'de' MMMM", { locale: ptBR })}</span>
            </div>
            {heroButtons}
            <div className="flex flex-wrap gap-2">
              {hasPermission('pedidos') && <button type="button" onClick={() => navigate('/painel/pedidos')} className="h-10 rounded-xl bg-zinc-800 px-4 text-[13px] font-bold hover:bg-zinc-700">Pedidos</button>}
              {hasPermission('produtos') && <button type="button" onClick={() => navigate('/painel/estoque')} className="h-10 rounded-xl bg-zinc-800 px-4 text-[13px] font-bold hover:bg-zinc-700">Estoque</button>}
              {hasPermission('produtos') && <button type="button" onClick={() => navigate('/painel/produtos')} className="h-10 rounded-xl bg-zinc-800 px-4 text-[13px] font-bold hover:bg-zinc-700">Produtos</button>}
            </div>
          </section>

          <section aria-label="Estoque" className="grid grid-cols-3 gap-3 lg:gap-4">
            {[
              { label: 'PRODUTOS', value: products.length, note: 'No catálogo', cls: 'text-zinc-900', chip: 'bg-[#f4f3ef] text-stone-700' },
              { label: 'ESTOQUE BAIXO', value: lowStockProducts.length, note: 'Menos de 10 un', cls: 'text-orange-700', chip: 'bg-orange-100 text-orange-800' },
              { label: 'ESGOTADOS', value: outOfStockProducts.length, note: 'Estoque zerado', cls: 'text-red-700', chip: 'bg-red-100 text-red-700' },
            ].map(s => (
              <div key={s.label} className={`${cardCls} flex flex-col items-start gap-2 p-4 sm:px-5`}>
                <span className={labelCls}>{s.label}</span>
                {productsReady ? <span className={`text-2xl font-extrabold leading-none tabular-nums sm:text-[30px] ${s.cls}`} style={display}>{s.value}</span> : <Skeleton className="h-7 w-14" />}
                <span className={`rounded-md px-2 py-0.5 text-xs font-extrabold ${s.chip}`}>{s.note}</span>
              </div>
            ))}
          </section>

          {lowStockBanner}

          <div className="grid gap-4 lg:grid-cols-2">
            {criticalList}
            <section aria-label="Esgotados" className={`${cardCls} flex flex-col gap-1 p-5`}>
              <div className="flex items-baseline justify-between pb-1.5">
                <h2 className="m-0 text-xl font-extrabold" style={display}>Esgotados</h2>
                {hasPermission('produtos') && <button type="button" onClick={() => navigate('/painel/estoque')} className="text-[13px] font-extrabold text-zinc-900 hover:underline">Ver todos</button>}
              </div>
              <div className="max-h-[420px] overflow-y-auto">
                {outOfStockProducts.map(product => (
                  <div key={product.id} className="flex items-center gap-3 border-b border-[#f0eee9] px-1 py-2 last:border-0">
                    {productThumb(product.name, product.imageUrl)}
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-extrabold">{product.name}</p>
                      <p className="text-xs font-semibold text-stone-500">{product.category}</p>
                    </div>
                    {stockChip(0)}
                  </div>
                ))}
              </div>
              {outOfStockProducts.length === 0 && (
                <div className="flex flex-1 flex-col items-center justify-center py-10 text-stone-400">
                  <Package className="mb-2 h-10 w-10 opacity-40" />
                  <p className="text-sm font-semibold">Nenhum produto esgotado.</p>
                </div>
              )}
            </section>
          </div>
        </>
      )}
    </div>
  );
}
