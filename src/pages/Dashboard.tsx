import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DollarSign, Package, ShoppingCart, TrendingUp, ArrowUpRight, ArrowDownRight, Wallet, Trophy, Unlock, AlertTriangle, RefreshCw, ArrowRight } from "lucide-react";
import { getSales, getProducts, Sale, Product, getCashFlow, CashFlow, getCurrentUser, getRoles, Role, hasPermission, getCurrentRegister, getRegisters, CashRegister, isInitialSyncComplete, loadHistoricalData, isManagerialRole, getPayables, getReceivables } from '@/store/data';
import { Skeleton } from '@/components/ui/skeleton';
import { formatCurrency, filterSalesForRegister, getSaleCashNet } from '@/lib/utils';
import { useDataSync } from '@/hooks/useDataSync';
import { format } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { BarChart, Bar, Cell, LabelList, AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';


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
  const shouldLoadHistoricalMetrics = !showStockDashboard && Boolean(currentRegister);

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
    if (!currentRegister) return [];
    return filterSalesForRegister(sales, currentRegister).filter((s: any) => s && s.status !== 'cancelled');
  }, [sales, currentRegister]);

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
  const canSeeProfit = useMemo(
    () => isManagerialRole(String(currentUser?.roleId || '')),
    // roles na dependência: isManagerialRole também compara pelo NOME do perfil,
    // que só fica disponível depois que os roles sincronizam
    [currentUser?.roleId, roles]
  );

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
    if (!currentRegister) return [];
    return cashFlow.filter(item => (item as any)?.registerId === currentRegister.id);
  }, [cashFlow, currentRegister]);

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
  const cashOpeningBalance = currentRegister?.openingBalance || 0;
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

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-700 relative overflow-hidden">
      {/* Background Decoration */}
      <div className="absolute -top-24 -right-24 w-64 sm:w-96 h-64 sm:h-96 bg-mr-yellow/5 rounded-full blur-3xl -z-10 pointer-events-none"></div>
      <div className="absolute top-1/2 -left-24 w-48 sm:w-72 h-48 sm:h-72 bg-blue-500/5 rounded-full blur-3xl -z-10 pointer-events-none"></div>
      
      {/* Mobile Banner */}
      <div className="md:hidden bg-gradient-to-br from-mr-red via-mr-red-dark to-black rounded-3xl p-5 sm:p-8 text-white shadow-2xl relative overflow-hidden border border-white/5">
        <div className="relative z-10">
          <h2 className="text-2xl sm:text-3xl font-black mb-1 tracking-tight">Olá, {currentUser?.name?.split(' ')[0] || 'Usuário'}! 👋</h2>
          <div className="flex items-center gap-2">
            <p className="text-mr-yellow font-bold text-xs uppercase tracking-[0.2em] opacity-90">Resumo do dia</p>
            {!currentRegister && !showStockDashboard && (
              <span className="bg-red-500/20 text-red-200 text-[10px] px-2 py-0.5 rounded-full border border-red-500/30 font-bold uppercase tracking-wider animate-pulse">
                Caixa Fechado
              </span>
            )}
          </div>
        </div>
        <div className="absolute -right-8 -bottom-8 w-32 h-32 bg-mr-yellow opacity-10 rounded-full blur-3xl"></div>
        <div className="absolute -left-4 -top-4 w-24 h-24 bg-white opacity-5 rounded-full blur-2xl"></div>
      </div>

      {/* Desktop Header */}
      <div className="hidden md:flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-black text-gray-900 tracking-tight">
            Olá, {currentUser?.name?.split(' ')[0] || 'Usuário'} <span className="inline-block">👋</span>
          </h1>
          <p className="text-sm text-gray-400 font-medium mt-0.5 capitalize">
            {format(new Date(), "EEEE, d 'de' MMMM", { locale: ptBR })}
          </p>
        </div>
        {!showStockDashboard && (
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-1 bg-gray-100 rounded-xl p-1">
              {(['hoje', 'ontem', '7dias', '30dias'] as const).map(p => (
                <button
                  key={p}
                  onClick={() => setPeriod(p)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${period === p ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}
                >
                  {periodLabels[p]}
                </button>
              ))}
            </div>
            <button
              onClick={refreshDashboard}
              className="flex items-center gap-1.5 text-xs text-gray-400 hover:text-gray-600 font-medium transition-colors"
              title="Atualizar agora"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Atualizado às {format(lastUpdated, 'HH:mm')}
            </button>
          </div>
        )}
      </div>

      {!currentRegister && !showStockDashboard && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex items-center gap-4 text-amber-800 shadow-sm animate-in fade-in slide-in-from-top-2 duration-500">
          <div className="w-12 h-12 bg-amber-100 rounded-xl flex items-center justify-center shrink-0">
            <Wallet className="w-6 h-6 text-amber-600" />
          </div>
          <div className="flex-1">
            <h3 className="font-bold text-lg">Caixa Fechado</h3>
            <p className="text-sm opacity-90">Abra o caixa para registrar vendas e ver as métricas financeiras de hoje.</p>
          </div>
          <button
            onClick={() => navigate('/painel/caixa')}
            className="shrink-0 flex items-center gap-2 px-4 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-sm font-bold transition-colors shadow-sm"
          >
            <Unlock className="w-4 h-4" />
            Abrir Caixa
          </button>
        </div>
      )}

      {showStockDashboard ? (
        <div className="w-full animate-in fade-in duration-500">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 sm:gap-6 mb-6">
            <Card className="border border-gray-100 shadow-sm hover:shadow-xl hover:-translate-y-1 transition-all duration-300 bg-white/80 backdrop-blur-sm">
              <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0 p-3 sm:p-6">
                <CardTitle className="text-[10px] sm:text-sm font-semibold text-gray-600 uppercase tracking-wider">Produtos</CardTitle>
                <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-xl bg-blue-50 flex items-center justify-center shadow-inner shrink-0">
                  <Package className="h-4 w-4 sm:h-5 sm:w-5 text-blue-600" />
                </div>
              </CardHeader>
              <CardContent className="p-3 sm:p-6 pt-0 sm:pt-0">
                <div className="text-lg sm:text-3xl font-black text-gray-900 tracking-tight">{products.length}</div>
                <p className="text-xs font-medium text-gray-500 mt-2 bg-gray-50 w-fit px-2 py-1 rounded-full tracking-wide">Cadastrados no catálogo</p>
              </CardContent>
            </Card>

            <Card onClick={() => hasPermission('produtos') && navigate('/painel/estoque')} className={`border border-gray-100 shadow-sm hover:shadow-xl hover:-translate-y-1 transition-all duration-300 bg-white/80 backdrop-blur-sm ${hasPermission('produtos') ? 'cursor-pointer' : ''}`}>
              <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0 p-3 sm:p-6">
                <CardTitle className="text-[10px] sm:text-sm font-semibold text-gray-600 uppercase tracking-wider">Estoque Baixo</CardTitle>
                <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-xl bg-orange-50 flex items-center justify-center shadow-inner shrink-0">
                  <ShoppingCart className="h-4 w-4 sm:h-5 sm:w-5 text-orange-600" />
                </div>
              </CardHeader>
              <CardContent className="p-3 sm:p-6 pt-0 sm:pt-0">
                <div className="text-lg sm:text-3xl font-black text-orange-600 tracking-tight">{lowStockProducts.length}</div>
                <p className="text-xs font-medium text-orange-600 mt-2 bg-orange-50 w-fit px-2 py-1 rounded-full tracking-wide">Menos de 10 unidades</p>
              </CardContent>
            </Card>

            <Card className="border border-gray-100 shadow-sm hover:shadow-xl hover:-translate-y-1 transition-all duration-300 bg-white/80 backdrop-blur-sm">
              <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0 p-3 sm:p-6">
                <CardTitle className="text-[10px] sm:text-sm font-semibold text-gray-600 uppercase tracking-wider">Esgotados</CardTitle>
                <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-xl bg-red-50 flex items-center justify-center shadow-inner shrink-0">
                  <ShoppingCart className="h-4 w-4 sm:h-5 sm:w-5 text-red-600" />
                </div>
              </CardHeader>
              <CardContent className="p-3 sm:p-6 pt-0 sm:pt-0">
                <div className="text-lg sm:text-3xl font-black text-red-600 tracking-tight">{outOfStockProducts.length}</div>
                <p className="text-xs font-medium text-red-600 mt-2 bg-red-50 w-fit px-2 py-1 rounded-full tracking-wide">Estoque zerado</p>
              </CardContent>
            </Card>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6">
            <Card className="col-span-1 border border-gray-100 shadow-sm bg-white/80 backdrop-blur-sm overflow-hidden flex flex-col">
              <CardHeader className="border-b border-gray-50 bg-gray-50/30">
                <CardTitle className="text-lg font-bold text-gray-800 flex items-center gap-2">
                  <ShoppingCart className="w-5 h-5 text-orange-500" />
                  Estoque Baixo (Requer Reposição)
                </CardTitle>
              </CardHeader>
              <CardContent className="pt-6 h-[400px] overflow-y-auto custom-scrollbar">
                <div className="space-y-3">
                  {lowStockProducts.map(product => (
                    <div key={product.id} className="flex items-center justify-between p-3 bg-white border border-gray-50 rounded-2xl shadow-sm hover:border-orange-200 transition-colors group">
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-xl bg-gray-50 shrink-0 border border-gray-100 flex items-center justify-center">
                          <Package className="w-5 h-5 text-gray-300" />
                        </div>
                        <div>
                          <p className="font-bold text-sm text-gray-900 line-clamp-1">{product.name}</p>
                          <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">{product.category}</p>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="px-2 py-1 bg-orange-50 rounded-lg">
                          <p className="font-black text-orange-600 text-xs">{product.stock} {product.unit || 'un'}</p>
                        </div>
                      </div>
                    </div>
                  ))}
                  {lowStockProducts.length === 0 && (
                    <div className="flex flex-col items-center justify-center h-full text-gray-400">
                      <Package className="w-12 h-12 mb-2 opacity-20" />
                      <p>Nenhum produto com estoque baixo.</p>
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>

            <Card className="col-span-1 border border-gray-100 shadow-sm bg-white/80 backdrop-blur-sm overflow-hidden flex flex-col">
              <CardHeader className="border-b border-gray-50 bg-gray-50/30">
                <CardTitle className="text-lg font-bold text-gray-800 flex items-center gap-2">
                  <ShoppingCart className="w-5 h-5 text-red-500" />
                  Produtos Esgotados
                </CardTitle>
              </CardHeader>
              <CardContent className="pt-6 h-[400px] overflow-y-auto custom-scrollbar">
                <div className="space-y-3">
                  {outOfStockProducts.map(product => (
                    <div key={product.id} className="flex items-center justify-between p-3 bg-white border border-gray-50 rounded-2xl shadow-sm hover:border-red-200 transition-colors group">
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-xl bg-gray-50 shrink-0 border border-gray-100 flex items-center justify-center">
                          <Package className="w-5 h-5 text-gray-300" />
                        </div>
                        <div>
                          <p className="font-bold text-sm text-gray-900 line-clamp-1">{product.name}</p>
                          <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">{product.category}</p>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="px-2 py-1 bg-red-50 rounded-lg">
                          <p className="font-black text-red-600 text-xs">0 {product.unit || 'un'}</p>
                        </div>
                      </div>
                    </div>
                  ))}
                  {products.filter(p => p.stock <= 0).length === 0 && (
                    <div className="flex flex-col items-center justify-center h-full text-gray-400">
                      <Package className="w-12 h-12 mb-2 opacity-20" />
                      <p>Nenhum produto esgotado.</p>
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>
          </div>
        </div>
      ) : (
        <div className="w-full animate-in fade-in duration-500">
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 sm:gap-4 mb-4">
            <Card onClick={() => hasPermission('vendas') && navigate('/painel/vendas')} className="border border-gray-100 shadow-sm bg-white cursor-pointer">
              <CardContent className="p-4">
                <div className="flex items-center gap-2 mb-3">
                  <div className="w-8 h-8 rounded-lg bg-green-50 flex items-center justify-center shrink-0">
                    <TrendingUp className="w-4 h-4 text-green-600" />
                  </div>
                  <span className="text-xs font-semibold text-gray-500">Vendas {period === 'hoje' ? 'Hoje' : periodLabels[period]}</span>
                </div>
                {metricsReady ? <>
                  <div className="text-2xl font-black text-gray-900 tracking-tight">{formatCurrency(periodTotal)}</div>
                  {period === 'hoje' && yesterdayStats.total > 0 ? (
                    <p className="text-xs font-medium text-gray-400 mt-1.5">
                      Ontem: {formatCurrency(yesterdayStats.total)}{' '}
                      <span className={totalToday >= yesterdayStats.total ? 'text-green-600 font-bold' : 'text-red-500 font-bold'}>
                        {totalToday >= yesterdayStats.total ? '+' : ''}{Math.round(((totalToday - yesterdayStats.total) / yesterdayStats.total) * 100)}% {totalToday >= yesterdayStats.total ? '↗' : '↘'}
                      </span>
                    </p>
                  ) : <p className="text-xs font-medium text-gray-400 mt-1.5">Faturamento do período</p>}
                </> : <><Skeleton className="h-7 w-24 mb-2" /><Skeleton className="h-3 w-28" /></>}
              </CardContent>
            </Card>

            {canSeeProfit ? (
              <Card onClick={() => hasPermission('relatorios') && navigate('/painel/relatorios')} className="border border-gray-100 shadow-sm bg-white cursor-pointer">
                <CardContent className="p-4">
                  <div className="flex items-center gap-2 mb-3">
                    <div className="w-8 h-8 rounded-lg bg-amber-50 flex items-center justify-center shrink-0">
                      <DollarSign className="w-4 h-4 text-amber-600" />
                    </div>
                    <span className="text-xs font-semibold text-gray-500">Lucro Bruto</span>
                  </div>
                  {metricsReady ? <>
                    <div className="text-2xl font-black text-gray-900 tracking-tight">{formatCurrency(periodProfit)}</div>
                    <p className="text-xs font-medium text-gray-400 mt-1.5">
                      Margem {periodTotal > 0 ? ((periodProfit / periodTotal) * 100).toFixed(1) : '0,0'}%
                    </p>
                  </> : <><Skeleton className="h-7 w-24 mb-2" /><Skeleton className="h-3 w-20" /></>}
                </CardContent>
              </Card>
            ) : (
              <Card className="border border-gray-100 shadow-sm bg-white">
                <CardContent className="p-4">
                  <div className="flex items-center gap-2 mb-3">
                    <div className="w-8 h-8 rounded-lg bg-indigo-50 flex items-center justify-center shrink-0">
                      <Package className="w-4 h-4 text-indigo-600" />
                    </div>
                    <span className="text-xs font-semibold text-gray-500">Itens Vendidos</span>
                  </div>
                  {metricsReady ? <>
                    <div className="text-2xl font-black text-gray-900 tracking-tight">{itemsSoldToday}</div>
                    <p className="text-xs font-medium text-gray-400 mt-1.5">Unidades no caixa</p>
                  </> : <><Skeleton className="h-7 w-16 mb-2" /><Skeleton className="h-3 w-20" /></>}
                </CardContent>
              </Card>
            )}

            <Card onClick={() => hasPermission('pedidos') && navigate('/painel/pedidos')} className="border border-gray-100 shadow-sm bg-white cursor-pointer">
              <CardContent className="p-4">
                <div className="flex items-center gap-2 mb-3">
                  <div className="w-8 h-8 rounded-lg bg-purple-50 flex items-center justify-center shrink-0">
                    <ShoppingCart className="w-4 h-4 text-purple-600" />
                  </div>
                  <span className="text-xs font-semibold text-gray-500">Pedidos</span>
                </div>
                {metricsReady ? <>
                  <div className="text-2xl font-black text-gray-900 tracking-tight">{periodOrders}</div>
                  <p className="text-xs font-medium text-gray-400 mt-1.5">{periodOrders === 1 ? '1 pedido concluído' : `${periodOrders} pedidos concluídos`}</p>
                </> : <><Skeleton className="h-7 w-12 mb-2" /><Skeleton className="h-3 w-24" /></>}
              </CardContent>
            </Card>

            <Card onClick={() => hasPermission('vendas') && navigate('/painel/vendas')} className="border border-gray-100 shadow-sm bg-white cursor-pointer">
              <CardContent className="p-4">
                <div className="flex items-center gap-2 mb-3">
                  <div className="w-8 h-8 rounded-lg bg-blue-50 flex items-center justify-center shrink-0">
                    <Wallet className="w-4 h-4 text-blue-600" />
                  </div>
                  <span className="text-xs font-semibold text-gray-500">Ticket Médio</span>
                </div>
                {metricsReady ? <>
                  <div className="text-2xl font-black text-gray-900 tracking-tight">{formatCurrency(periodTicket)}</div>
                  {period === 'hoje' && yesterdayStats.ticket > 0 ? (
                    <p className={`text-xs font-bold mt-1.5 flex items-center gap-1 ${averageTicket >= yesterdayStats.ticket ? 'text-green-600' : 'text-red-500'}`}>
                      {averageTicket >= yesterdayStats.ticket ? <ArrowUpRight className="w-3 h-3" /> : <ArrowDownRight className="w-3 h-3" />}
                      {averageTicket >= yesterdayStats.ticket ? '+' : ''}{Math.round(((averageTicket - yesterdayStats.ticket) / yesterdayStats.ticket) * 100)}% vs ontem
                    </p>
                  ) : <p className="text-xs font-medium text-gray-400 mt-1.5">Por venda no período</p>}
                </> : <><Skeleton className="h-7 w-20 mb-2" /><Skeleton className="h-3 w-20" /></>}
              </CardContent>
            </Card>

            <Card onClick={() => hasPermission('caixa') && navigate('/painel/caixa')} className="border border-gray-100 shadow-sm bg-white cursor-pointer">
              <CardContent className="p-4">
                <div className="flex items-center gap-2 mb-3">
                  <div className="w-8 h-8 rounded-lg bg-orange-50 flex items-center justify-center shrink-0">
                    <Wallet className="w-4 h-4 text-orange-600" />
                  </div>
                  <span className="text-xs font-semibold text-gray-500">Caixa Atual</span>
                </div>
                {metricsReady ? <>
                  <div className={`text-2xl font-black tracking-tight ${cashCurrentBalance >= 0 ? 'text-gray-900' : 'text-red-600'}`}>
                    {currentRegister ? formatCurrency(cashCurrentBalance) : '—'}
                  </div>
                  <p className="text-xs font-medium text-gray-400 mt-1.5">
                    {currentRegister ? `Inicial ${formatCurrency(cashOpeningBalance)}` : 'Caixa fechado'}
                  </p>
                </> : <><Skeleton className="h-7 w-24 mb-2" /><Skeleton className="h-3 w-20" /></>}
              </CardContent>
            </Card>
          </div>

          {/* Aviso de estoque + atalho pra gerar pedido de compra */}
          {productsReady && lowStock > 0 && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 sm:p-4 flex flex-col sm:flex-row sm:items-center gap-3 mb-4">
              <div className="flex items-center gap-2 flex-1 min-w-0">
                <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" />
                <p className="text-sm font-semibold text-amber-800">{lowStock} {lowStock === 1 ? 'produto precisa' : 'produtos precisam'} de reposição</p>
              </div>
              <div className="flex gap-2 shrink-0">
                <button
                  onClick={() => navigate('/painel/estoque')}
                  className="px-4 py-2 rounded-lg border border-amber-300 text-amber-700 text-xs font-bold hover:bg-amber-100 transition-colors whitespace-nowrap"
                >
                  Ver críticos
                </button>
                {hasPermission('pedido_compra') && (
                  <button
                    onClick={() => navigate('/painel/pedido-compra')}
                    className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold transition-colors whitespace-nowrap"
                  >
                    Gerar pedido de compra
                  </button>
                )}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-6">
        <Card className="col-span-1 border border-gray-100 shadow-sm bg-white overflow-hidden flex flex-col">
          <CardHeader className="border-b border-gray-50">
            <CardTitle className="text-base font-bold text-gray-800 flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-mr-yellow" />
              Vendas por {period === 'hoje' || period === 'ontem' ? 'Hora' : 'Dia'} ({period === 'hoje' ? 'Hoje' : periodLabels[period]})
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-4 flex-1 flex flex-col min-h-[300px]">
            <div className="grid grid-cols-3 gap-2 mb-3">
              <div className="bg-gray-50 rounded-lg px-2 py-1.5 text-center">
                <p className="text-sm font-black text-gray-900">{periodOrders} venda{periodOrders === 1 ? '' : 's'}</p>
                <p className="text-[9px] font-semibold text-gray-400 uppercase tracking-wide">Total</p>
              </div>
              <div className="bg-gray-50 rounded-lg px-2 py-1.5 text-center">
                <p className="text-sm font-black text-gray-900 truncate">{periodPeakEntry ? periodPeakEntry.name : '—'}</p>
                <p className="text-[9px] font-semibold text-gray-400 uppercase tracking-wide">{period === 'hoje' || period === 'ontem' ? 'Melhor horário' : 'Melhor dia'}</p>
              </div>
              <div className="bg-gray-50 rounded-lg px-2 py-1.5 text-center">
                <p className="text-sm font-black text-gray-900 truncate">{formatCurrency(periodTotal)}</p>
                <p className="text-[9px] font-semibold text-gray-400 uppercase tracking-wide">Total vendido</p>
              </div>
            </div>
            <div className="w-full h-[220px]">
              {periodChartData.every(item => (Number(item.total) || 0) <= 0) ? (
                <div className="h-full rounded-2xl bg-gradient-to-b from-gray-50 to-white border border-gray-100 flex flex-col items-center justify-center text-gray-400">
                  <TrendingUp className="w-10 h-10 mb-2 opacity-20" />
                  <p className="text-sm font-medium">Nenhuma venda no período</p>
                </div>
              ) : (
              <div className="h-full rounded-2xl bg-gradient-to-b from-gray-50 to-white border border-gray-100 pr-3 pt-4">
                <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                  <BarChart data={periodChartData} margin={{ top: 18, right: 4, left: 4, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#eef2f7" />
                    <XAxis
                      dataKey="name"
                      axisLine={false}
                      tickLine={false}
                      interval={period === '30dias' ? 3 : period === '7dias' ? 0 : 1}
                      tickFormatter={(value) => (period === 'hoje' || period === 'ontem') ? `${parseInt(value, 10)}h` : value}
                      tick={{ fill: '#94a3b8', fontSize: 10, fontWeight: 600 }}
                    />
                    <YAxis hide domain={[0, (max) => max * 1.3]} />
                    <Tooltip
                      cursor={{ fill: '#fef3c7', radius: 8 }}
                      formatter={(value) => [formatCurrency(value), 'Vendas']}
                      contentStyle={{ borderRadius: '12px', border: 'none', boxShadow: '0 10px 15px -3px rgba(0, 0, 0, 0.1)', fontSize: '12px' }}
                    />
                    <Bar dataKey="total" radius={[6, 6, 0, 0]} maxBarSize={26} isAnimationActive={false}>
                      {periodChartData.map((entry, index) => (
                        <Cell
                          key={`cell-${index}`}
                          fill={periodPeakEntry && entry.name === periodPeakEntry.name ? '#f59e0b' : '#fde68a'}
                        />
                      ))}
                      <LabelList
                        dataKey="total"
                        position="top"
                        style={{ fontSize: 10, fontWeight: 700, fill: '#b45309' }}
                        formatter={(value) =>
                          periodPeakEntry && value === periodPeakEntry.total && value > 0 ? formatCurrency(value) : ''
                        }
                      />
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
              )}
            </div>
          </CardContent>
        </Card>

        <Card className="col-span-1 border border-gray-100 shadow-sm bg-white overflow-hidden flex flex-col">
          <CardHeader className="border-b border-gray-50 flex-row items-center justify-between space-y-0">
            <CardTitle className="text-base font-bold text-gray-800 flex items-center gap-2">
              <Trophy className="w-4 h-4 text-mr-yellow" />
              Mais Vendidos
            </CardTitle>
            {hasPermission('relatorios') && (
              <button onClick={() => navigate('/painel/relatorios')} className="text-xs font-semibold text-mr-red hover:underline">Ver relatório</button>
            )}
          </CardHeader>
          <CardContent className="pt-4 flex-1 flex flex-col">
            <div className="space-y-3 flex-1 min-h-[220px]">
              {periodBestSellers.map((item, index) => (
                <div key={index} className="flex items-center justify-between p-2.5 bg-white border border-gray-50 rounded-xl hover:border-mr-yellow/50 transition-all group">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="relative shrink-0 transition-transform group-hover:scale-105">
                      <div className="w-10 h-10 rounded-xl overflow-hidden border border-gray-100">
                        {item.imageUrl ? (
                          <img src={item.imageUrl} alt={item.name} className="w-full h-full object-cover" />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-white font-black text-[11px]" style={{ backgroundColor: getProductColor(item.name) }}>
                            {getProductInitials(item.name)}
                          </div>
                        )}
                      </div>
                      <span className={`absolute -bottom-1 -right-1 w-4 h-4 rounded-full flex items-center justify-center text-[8px] font-black border border-white ${
                        index === 0 ? 'bg-yellow-400 text-white' :
                        index === 1 ? 'bg-gray-400 text-white' :
                        index === 2 ? 'bg-orange-400 text-white' : 'bg-gray-200 text-gray-600'
                      }`}>{index + 1}</span>
                    </div>
                    <div className="min-w-0">
                      <p className="font-bold text-sm text-gray-900 line-clamp-1">{item.name}</p>
                      <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">{item.quantity} un</p>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="font-black text-mr-red text-xs">{formatCurrency(item.total)}</p>
                  </div>
                </div>
              ))}
              {periodBestSellers.length === 0 && (
                <div className="flex flex-col items-center justify-center h-full text-gray-400">
                  <Trophy className="w-12 h-12 mb-2 opacity-10" />
                  <p className="text-sm">Sem vendas no período</p>
                </div>
              )}
            </div>
            {hasPermission('produtos') && (
              <button onClick={() => navigate('/painel/produtos')} className="mt-3 w-full py-2 rounded-lg border border-gray-200 text-xs font-bold text-gray-600 hover:bg-gray-50 transition-colors">
                Ver todos os produtos
              </button>
            )}
          </CardContent>
        </Card>

          <Card className="col-span-1 border border-gray-100 shadow-sm bg-white overflow-hidden flex flex-col">
            <CardHeader className="border-b border-gray-50 flex-row items-center justify-between space-y-0">
              <CardTitle className="text-base font-bold text-gray-800 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-orange-500" />
                Estoque Crítico
              </CardTitle>
              {hasPermission('produtos') && (
                <button onClick={() => navigate('/painel/estoque')} className="text-xs font-semibold text-mr-red hover:underline">Ver todos</button>
              )}
            </CardHeader>
            <CardContent className="pt-4 flex-1 flex flex-col">
              <div className="space-y-3 flex-1 min-h-[220px]">
                {lowStockProducts.slice(0, 5).map(product => (
                  <div key={product.id} className="flex items-center justify-between p-2.5 bg-white border border-gray-50 rounded-xl hover:border-orange-200 transition-colors group">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-xl shrink-0 border border-gray-100 group-hover:scale-105 transition-transform overflow-hidden">
                        {product.imageUrl ? (
                          <img src={product.imageUrl} alt={product.name} className="w-full h-full object-cover" />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-white font-black text-[11px]" style={{ backgroundColor: getProductColor(product.name) }}>
                            {getProductInitials(product.name)}
                          </div>
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="font-bold text-sm text-gray-900 line-clamp-1">{product.name}</p>
                        <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">{product.category}</p>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className={`px-2 py-1 rounded-lg ${product.stock <= 3 ? 'bg-red-50' : 'bg-orange-50'}`}>
                        <p className={`font-black text-xs ${product.stock <= 3 ? 'text-red-600' : 'text-orange-600'}`}>{product.stock} un</p>
                      </div>
                    </div>
                  </div>
                ))}
                {lowStockProducts.length === 0 && (
                  <div className="flex flex-col items-center justify-center h-full text-gray-400">
                    <Package className="w-12 h-12 mb-2 opacity-20" />
                    <p>Regularizado.</p>
                  </div>
                )}
              </div>
              {hasPermission('produtos') && (
                <button onClick={() => navigate('/painel/estoque')} className="mt-3 w-full py-2 rounded-lg border border-gray-200 text-xs font-bold text-gray-600 hover:bg-gray-50 transition-colors">
                  Ver todos os críticos
                </button>
              )}
            </CardContent>
          </Card>
        </div>

        {/* Caixa + Financeiro Hoje */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6 mt-4 sm:mt-6">
          <Card className="border border-gray-100 shadow-sm bg-white">
            <CardHeader className="border-b border-gray-50 flex-row items-center justify-between space-y-0">
              <CardTitle className="text-base font-bold text-gray-800 flex items-center gap-2">
                <Wallet className="w-4 h-4 text-blue-600" />
                Caixa
              </CardTitle>
              {hasPermission('caixa') && (
                <button onClick={() => navigate('/painel/caixa')} className="text-xs font-semibold text-mr-red hover:underline flex items-center gap-1">
                  Abrir/Fechar caixa <ArrowRight className="w-3 h-3" />
                </button>
              )}
            </CardHeader>
            <CardContent className="pt-4">
              {currentRegister ? (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                  <div>
                    <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wide mb-1">Saldo inicial</p>
                    <p className="text-lg font-black text-gray-900">{formatCurrency(cashOpeningBalance)}</p>
                    <div className="h-1 w-full bg-orange-400 rounded-full mt-2" />
                  </div>
                  <div>
                    <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wide mb-1">Entradas</p>
                    <p className="text-lg font-black text-green-600">{formatCurrency(totalIn)}</p>
                    <div className="h-1 w-full bg-green-400 rounded-full mt-2" />
                  </div>
                  <div>
                    <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wide mb-1">Saídas</p>
                    <p className="text-lg font-black text-red-600">{formatCurrency(totalOut)}</p>
                    <div className="h-1 w-full bg-red-400 rounded-full mt-2" />
                  </div>
                  <div>
                    <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wide mb-1">Saldo atual</p>
                    <p className="text-lg font-black text-gray-900">{formatCurrency(cashCurrentBalance)}</p>
                    <div className="h-1 w-full bg-amber-400 rounded-full mt-2" />
                  </div>
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center py-6 text-gray-400">
                  <Wallet className="w-10 h-10 mb-2 opacity-20" />
                  <p className="text-sm">Caixa fechado no momento.</p>
                </div>
              )}
            </CardContent>
          </Card>

          <Card className="border border-gray-100 shadow-sm bg-white">
            <CardHeader className="border-b border-gray-50">
              <CardTitle className="text-base font-bold text-gray-800 flex items-center gap-2">
                <DollarSign className="w-4 h-4 text-emerald-600" />
                Financeiro Hoje
              </CardTitle>
            </CardHeader>
            <CardContent className="pt-4">
              <div className="grid grid-cols-3 gap-4 mb-4">
                <div>
                  <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wide mb-1">A receber</p>
                  <p className="text-lg font-black text-gray-900">{formatCurrency(totalPendingReceivables)}</p>
                  <p className="text-[10px] text-gray-400 mt-0.5">{pendingReceivables.length} título{pendingReceivables.length === 1 ? '' : 's'}</p>
                </div>
                <div>
                  <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wide mb-1">A pagar</p>
                  <p className="text-lg font-black text-red-600">{formatCurrency(totalPendingPayables)}</p>
                  <p className="text-[10px] text-gray-400 mt-0.5">{pendingPayables.length} título{pendingPayables.length === 1 ? '' : 's'}</p>
                </div>
                <div>
                  <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wide mb-1">Fluxo projetado</p>
                  <p className={`text-lg font-black ${projectedFlow >= 0 ? 'text-gray-900' : 'text-red-600'}`}>{formatCurrency(Math.abs(projectedFlow))}</p>
                  <p className={`text-[10px] font-bold mt-0.5 ${projectedFlow >= 0 ? 'text-green-600' : 'text-red-500'}`}>{projectedFlow >= 0 ? 'Positivo' : 'Negativo'}</p>
                </div>
              </div>
              {hasPermission('caixa') && (
                <button onClick={() => navigate('/painel/fluxo-caixa')} className="w-full py-2 rounded-lg border border-gray-200 text-xs font-bold text-gray-600 hover:bg-gray-50 transition-colors">
                  Ver fluxo de caixa
                </button>
              )}
            </CardContent>
          </Card>
        </div>
        </div>
      )}
    </div>
  );
}
