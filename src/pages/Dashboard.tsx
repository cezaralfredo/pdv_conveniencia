import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DollarSign, Package, ShoppingCart, TrendingUp, ArrowUpRight, ArrowDownRight, Wallet, Trophy, Unlock } from "lucide-react";
import { getSales, getProducts, Sale, Product, getCashFlow, CashFlow, getCurrentUser, getRoles, Role, hasPermission, getCurrentRegister, getRegisters, CashRegister, isInitialSyncComplete, loadHistoricalData, isManagerialRole } from '@/store/data';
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
      <div className="hidden md:flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-black text-gray-900 tracking-tight">
            Olá, {currentUser?.name?.split(' ')[0] || 'Usuário'} <span className="inline-block">👋</span>
          </h1>
          <p className="text-sm text-gray-400 font-medium mt-0.5 capitalize">
            {format(new Date(), "EEEE, d 'de' MMMM", { locale: ptBR })}
          </p>
        </div>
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
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-4 md:gap-6 mb-6">
            <Card onClick={() => hasPermission('vendas') && navigate('/painel/vendas')} className="relative border border-green-100 shadow-sm hover:shadow-xl hover:-translate-y-1 transition-all duration-300 bg-gradient-to-br from-white to-green-50/50 backdrop-blur-sm cursor-pointer overflow-hidden">
          <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0 p-3 sm:p-6">
            <CardTitle className="text-[10px] sm:text-sm font-semibold text-gray-600 uppercase tracking-wider">Vendas (Caixa)</CardTitle>
            <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-xl bg-green-50 flex items-center justify-center shadow-inner shrink-0">
              <DollarSign className="h-4 w-4 sm:h-5 sm:w-5 text-green-600" />
            </div>
          </CardHeader>
          <CardContent className="p-3 sm:p-6 pt-0 sm:pt-0 relative">
            {metricsReady ? <>
              <div className="text-lg sm:text-3xl font-black text-gray-900 tracking-tight">{formatCurrency(totalToday)}</div>
              {deltaPill(totalToday, yesterdayStats.total,
                <p className="text-xs font-medium text-green-600 flex items-center mt-2 bg-green-50 w-fit px-2 py-1 rounded-full"><ArrowUpRight className="w-3 h-3 mr-1" />Faturamento do dia</p>
              )}
              {chartData.some(item => Number(item.total) > 0) && (
                <div className="hidden sm:block h-8 -mx-1 mt-1 opacity-80">
                  <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                    <AreaChart data={chartData} margin={{ top: 2, right: 0, left: 0, bottom: 0 }}>
                      <defs>
                        <linearGradient id="salesSparkline" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#16a34a" stopOpacity={0.35} />
                          <stop offset="100%" stopColor="#16a34a" stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <Area type="monotone" dataKey="total" stroke="#16a34a" strokeWidth={1.5} fill="url(#salesSparkline)" isAnimationActive={false} />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              )}
            </> : <><Skeleton className="h-8 w-28 mb-2" /><Skeleton className="h-4 w-24" /></>}
          </CardContent>
        </Card>

        <Card onClick={() => hasPermission('pedidos') && navigate('/painel/pedidos')} className="border border-gray-100 shadow-sm hover:shadow-xl hover:-translate-y-1 transition-all duration-300 bg-white/80 backdrop-blur-sm cursor-pointer">
          <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0 p-3 sm:p-6">
            <CardTitle className="text-[10px] sm:text-sm font-semibold text-gray-600 uppercase tracking-wider">Pedidos (Caixa)</CardTitle>
            <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-xl bg-purple-50 flex items-center justify-center shadow-inner shrink-0">
              <ShoppingCart className="h-4 w-4 sm:h-5 sm:w-5 text-purple-600" />
            </div>
          </CardHeader>
          <CardContent className="p-3 sm:p-6 pt-0 sm:pt-0">
            {metricsReady ? <>
              <div className="text-lg sm:text-3xl font-black text-gray-900 tracking-tight">{totalOrdersToday}</div>
              <p className="text-xs font-medium text-purple-600 mt-2 bg-purple-50 w-fit px-2 py-1 rounded-full tracking-wide">Total de pedidos</p>
            </> : <><Skeleton className="h-8 w-16 mb-2" /><Skeleton className="h-4 w-24" /></>}
          </CardContent>
        </Card>

        {canSeeProfit ? (
          <Card onClick={() => hasPermission('relatorios') && navigate('/painel/relatorios')} className="border border-gray-100 shadow-sm hover:shadow-xl hover:-translate-y-1 transition-all duration-300 bg-white/80 backdrop-blur-sm cursor-pointer">
            <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0 p-3 sm:p-6">
              <CardTitle className="text-[10px] sm:text-sm font-semibold text-gray-600 uppercase tracking-wider">Lucro (Caixa)</CardTitle>
              <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-xl bg-indigo-50 flex items-center justify-center shadow-inner shrink-0">
                <TrendingUp className="h-4 w-4 sm:h-5 sm:w-5 text-indigo-600" />
              </div>
            </CardHeader>
            <CardContent className="p-3 sm:p-6 pt-0 sm:pt-0">
              {metricsReady ? <>
                <div className="text-lg sm:text-3xl font-black text-gray-900 tracking-tight">{formatCurrency(profitToday)}</div>
                {deltaPill(profitToday, yesterdayStats.profit,
                  <p className="text-xs font-medium text-indigo-600 mt-2 bg-indigo-50 w-fit px-2 py-1 rounded-full tracking-wide">Lucro estimado</p>
                )}
              </> : <><Skeleton className="h-8 w-28 mb-2" /><Skeleton className="h-4 w-24" /></>}
            </CardContent>
          </Card>
        ) : (
          <Card className="border border-gray-100 shadow-sm hover:shadow-xl hover:-translate-y-1 transition-all duration-300 bg-white/80 backdrop-blur-sm">
            <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0 p-3 sm:p-6">
              <CardTitle className="text-[10px] sm:text-sm font-semibold text-gray-600 uppercase tracking-wider">Itens Vendidos</CardTitle>
              <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-xl bg-indigo-50 flex items-center justify-center shadow-inner shrink-0">
                <Package className="h-4 w-4 sm:h-5 sm:w-5 text-indigo-600" />
              </div>
            </CardHeader>
            <CardContent className="p-3 sm:p-6 pt-0 sm:pt-0">
              {metricsReady ? <>
                <div className="text-lg sm:text-3xl font-black text-gray-900 tracking-tight">{itemsSoldToday}</div>
                <p className="text-xs font-medium text-indigo-600 mt-2 bg-indigo-50 w-fit px-2 py-1 rounded-full tracking-wide">Unidades no caixa</p>
              </> : <><Skeleton className="h-8 w-16 mb-2" /><Skeleton className="h-4 w-24" /></>}
            </CardContent>
          </Card>
        )}

        <Card onClick={() => hasPermission('vendas') && navigate('/painel/vendas')} className="border border-gray-100 shadow-sm hover:shadow-xl hover:-translate-y-1 transition-all duration-300 bg-white/80 backdrop-blur-sm cursor-pointer">
          <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0 p-3 sm:p-6">
            <CardTitle className="text-[10px] sm:text-sm font-semibold text-gray-600 uppercase tracking-wider">Ticket Médio</CardTitle>
            <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-xl bg-pink-50 flex items-center justify-center shadow-inner shrink-0">
              <ShoppingCart className="h-4 w-4 sm:h-5 sm:w-5 text-pink-600" />
            </div>
          </CardHeader>
          <CardContent className="p-3 sm:p-6 pt-0 sm:pt-0">
            {metricsReady ? <>
              <div className="text-lg sm:text-3xl font-black text-gray-900 tracking-tight">{formatCurrency(averageTicket)}</div>
              {deltaPill(averageTicket, yesterdayStats.ticket,
                <p className="text-xs font-medium text-pink-600 mt-2 bg-pink-50 w-fit px-2 py-1 rounded-full tracking-wide">Por venda hoje</p>
              )}
            </> : <><Skeleton className="h-8 w-28 mb-2" /><Skeleton className="h-4 w-20" /></>}
          </CardContent>
        </Card>
        
        <Card onClick={() => hasPermission('caixa') && navigate('/painel/caixa')} className="border border-gray-100 shadow-sm hover:shadow-xl hover:-translate-y-1 transition-all duration-300 bg-white/80 backdrop-blur-sm cursor-pointer">
          <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0 p-3 sm:p-6">
            <CardTitle className="text-[10px] sm:text-sm font-semibold text-gray-600 uppercase tracking-wider">Caixa (Aberto)</CardTitle>
            <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-xl bg-blue-50 flex items-center justify-center shadow-inner shrink-0">
              <Wallet className="h-4 w-4 sm:h-5 sm:w-5 text-blue-600" />
            </div>
          </CardHeader>
          <CardContent className="p-3 sm:p-6 pt-0 sm:pt-0">
            {metricsReady ? <>
              <div className={`text-lg sm:text-3xl font-black tracking-tight ${balance >= 0 ? 'text-gray-900' : 'text-red-600'}`}>{formatCurrency(balance)}</div>
              <div className="flex gap-3 mt-2">
                <span className="text-[10px] font-bold text-green-600 bg-green-50 px-2 py-0.5 rounded-full flex items-center gap-1"><ArrowUpRight className="w-2 h-2" /> {formatCurrency(totalIn)}</span>
                <span className="text-[10px] font-bold text-red-600 bg-red-50 px-2 py-0.5 rounded-full flex items-center gap-1"><ArrowDownRight className="w-2 h-2" /> {formatCurrency(totalOut)}</span>
              </div>
            </> : <><Skeleton className="h-8 w-28 mb-2" /><div className="flex gap-2"><Skeleton className="h-4 w-16" /><Skeleton className="h-4 w-16" /></div></>}
          </CardContent>
        </Card>

        <Card onClick={() => hasPermission('relatorios') && navigate('/painel/relatorios')} className="border border-gray-100 shadow-sm hover:shadow-xl hover:-translate-y-1 transition-all duration-300 bg-white/80 backdrop-blur-sm cursor-pointer">
          <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0 p-3 sm:p-6">
            <CardTitle className="text-[10px] sm:text-sm font-semibold text-gray-600 uppercase tracking-wider">Melhor Produto</CardTitle>
            <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-xl bg-amber-50 flex items-center justify-center shadow-inner shrink-0">
              <Trophy className="h-4 w-4 sm:h-5 sm:w-5 text-amber-600" />
            </div>
          </CardHeader>
          <CardContent className="p-3 sm:p-6 pt-0 sm:pt-0">
            {metricsReady ? <>
              <div className="text-sm sm:text-xl font-black text-gray-900 tracking-tight line-clamp-2 sm:line-clamp-1">{bestSellers[0]?.name || 'Nenhum'}</div>
              <div className="flex items-center justify-between mt-2">
                <p className="text-xs font-medium text-amber-600 bg-amber-50 px-2 py-1 rounded-full tracking-wide">Top de vendas</p>
                {bestSellers[0] && <p className="text-xs font-black text-gray-900">{formatCurrency(bestSellers[0].total)}</p>}
              </div>
            </> : <><Skeleton className="h-6 w-36 mb-2" /><Skeleton className="h-4 w-20" /></>}
          </CardContent>
        </Card>

        <Card onClick={() => hasPermission('produtos') && navigate('/painel/produtos')} className="border border-gray-100 shadow-sm hover:shadow-xl hover:-translate-y-1 transition-all duration-300 bg-white/80 backdrop-blur-sm cursor-pointer">
          <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0 p-3 sm:p-6">
            <CardTitle className="text-[10px] sm:text-sm font-semibold text-gray-600 uppercase tracking-wider">Produtos</CardTitle>
            <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-xl bg-yellow-50 flex items-center justify-center shadow-inner shrink-0">
              <Package className="h-4 w-4 sm:h-5 sm:w-5 text-yellow-600" />
            </div>
          </CardHeader>
          <CardContent className="p-3 sm:p-6 pt-0 sm:pt-0">
            {productsReady ? <>
              <div className="text-lg sm:text-3xl font-black text-gray-900 tracking-tight">{products.length}</div>
              <p className="text-xs font-medium text-gray-500 mt-2 bg-gray-50 w-fit px-2 py-1 rounded-full tracking-wide">Cadastrados</p>
            </> : <><Skeleton className="h-8 w-16 mb-2" /><Skeleton className="h-4 w-20" /></>}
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
            {productsReady ? <>
              <div className="text-lg sm:text-3xl font-black text-orange-600 tracking-tight">{lowStock}</div>
              <p className="text-xs font-medium text-orange-600 flex items-center mt-2 bg-orange-50 w-fit px-2 py-1 rounded-full"><ArrowDownRight className="w-3 h-3 mr-1" />Requer atenção</p>
            </> : <><Skeleton className="h-8 w-16 mb-2" /><Skeleton className="h-4 w-24" /></>}
          </CardContent>
        </Card>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-6">
        <Card className="col-span-1 border border-gray-100 shadow-sm bg-white/80 backdrop-blur-sm overflow-hidden flex flex-col">
          <CardHeader className="border-b border-gray-50 bg-gray-50/30">
            <CardTitle className="text-lg font-bold text-gray-800 flex items-center gap-2">
              <TrendingUp className="w-5 h-5 text-mr-yellow" />
              Vendas por Hora (Caixa)
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-4 flex-1 flex flex-col min-h-[300px]">
            <div className="w-full h-[260px]">
              {chartData.every(item => (Number(item.total) || 0) <= 0) ? (
                <div className="h-full rounded-2xl bg-gradient-to-b from-gray-50 to-white border border-gray-100 flex flex-col items-center justify-center text-gray-400">
                  <TrendingUp className="w-10 h-10 mb-2 opacity-20" />
                  <p className="text-sm font-medium">Nenhuma venda ainda hoje</p>
                  <p className="text-xs text-gray-300 mt-0.5">As vendas do caixa aparecem aqui por hora</p>
                </div>
              ) : (
              <div className="h-full rounded-2xl bg-gradient-to-b from-gray-50 to-white border border-gray-100 pr-3 pt-4">
                <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                  <BarChart data={chartData} margin={{ top: 18, right: 4, left: 4, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#eef2f7" />
                    <XAxis
                      dataKey="name"
                      axisLine={false}
                      tickLine={false}
                      interval={1}
                      tickFormatter={(value) => `${parseInt(value, 10)}h`}
                      tick={{ fill: '#94a3b8', fontSize: 10, fontWeight: 600 }}
                    />
                    <YAxis hide domain={[0, (max) => max * 1.3]} />
                    <Tooltip
                      cursor={{ fill: '#fef3c7', radius: 8 }}
                      formatter={(value) => [formatCurrency(value), 'Vendas']}
                      contentStyle={{ borderRadius: '12px', border: 'none', boxShadow: '0 10px 15px -3px rgba(0, 0, 0, 0.1)', fontSize: '12px' }}
                    />
                    <Bar dataKey="total" radius={[6, 6, 0, 0]} maxBarSize={26} isAnimationActive={false}>
                      {chartData.map((entry, index) => (
                        <Cell
                          key={`cell-${index}`}
                          fill={peakHourEntry && entry.name === peakHourEntry.name ? '#f59e0b' : '#fde68a'}
                        />
                      ))}
                      <LabelList
                        dataKey="total"
                        position="top"
                        style={{ fontSize: 10, fontWeight: 700, fill: '#b45309' }}
                        formatter={(value) =>
                          peakHourEntry && value === peakHourEntry.total && value > 0 ? formatCurrency(value) : ''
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

        <Card className="col-span-1 border border-gray-100 shadow-sm bg-white/80 backdrop-blur-sm overflow-hidden flex flex-col">
          <CardHeader className="border-b border-gray-50 bg-gray-50/30">
            <CardTitle className="text-lg font-bold text-gray-800 flex items-center gap-2">
              <Trophy className="w-5 h-5 text-mr-yellow" />
              Mais Vendidos (Caixa)
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-6 h-[300px] overflow-y-auto custom-scrollbar">
            <div className="space-y-4">
              {bestSellers.map((item, index) => (
                <div key={index} className="flex items-center justify-between p-3 bg-white border border-gray-50 rounded-2xl shadow-sm hover:border-mr-yellow/50 transition-all group">
                  <div className="flex items-center gap-3">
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
                    <div>
                      <p className="font-bold text-sm text-gray-900 line-clamp-1">{item.name}</p>
                      <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">{item.quantity} un</p>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="font-black text-mr-red text-[10px]">{formatCurrency(item.total)}</p>
                  </div>
                </div>
              ))}
              {bestSellers.length === 0 && (
                <div className="flex flex-col items-center justify-center h-full text-gray-400">
                  <Trophy className="w-12 h-12 mb-2 opacity-10" />
                  <p className="text-sm">Sem vendas...</p>
                </div>
              )}
            </div>
          </CardContent>
        </Card>

          <Card className="col-span-1 border border-gray-100 shadow-sm bg-white/80 backdrop-blur-sm overflow-hidden flex flex-col">
            <CardHeader className="border-b border-gray-50 bg-gray-50/30">
              <CardTitle className="text-lg font-bold text-gray-800 flex items-center gap-2">
                <ShoppingCart className="w-5 h-5 text-orange-500" />
                Estoque Baixo
              </CardTitle>
            </CardHeader>
            <CardContent className="pt-6 h-[300px] overflow-y-auto custom-scrollbar">
              <div className="space-y-3">
                {products.filter(p => p.stock > 0 && p.stock < 10).map(product => (
                  <div key={product.id} className="flex items-center justify-between p-3 bg-white border border-gray-50 rounded-2xl shadow-sm hover:border-orange-200 transition-colors group">
                    <div className="flex items-center gap-3">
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
                        <div className="mt-1.5 h-1 w-16 bg-gray-100 rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full ${product.stock <= 3 ? 'bg-red-400' : 'bg-orange-400'}`}
                            style={{ width: `${Math.min(100, (product.stock / 10) * 100)}%` }}
                          />
                        </div>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className={`px-2 py-1 rounded-lg ${product.stock <= 3 ? 'bg-red-50' : 'bg-orange-50'}`}>
                        <p className={`font-black text-xs ${product.stock <= 3 ? 'text-red-600' : 'text-orange-600'}`}>{product.stock} un</p>
                      </div>
                    </div>
                  </div>
                ))}
                {products.filter(p => p.stock > 0 && p.stock < 10).length === 0 && (
                  <div className="flex flex-col items-center justify-center h-full text-gray-400">
                    <Package className="w-12 h-12 mb-2 opacity-20" />
                    <p>Regularizado.</p>
                  </div>
                )}
              </div>
            </CardContent>
          </Card>
        </div>
        </div>
      )}
    </div>
  );
}
