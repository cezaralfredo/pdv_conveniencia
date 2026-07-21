import React, { useState, useEffect, useRef, useMemo } from 'react';
import { getSales, getProducts, getInternalConsumptions, getCashFlow, getCompanySettings, getCurrentRegister, Sale, Product, InternalConsumption, CashFlow, CashRegister, loadHistoricalData, isSalesLoaded, isCashFlowDataLoaded } from '@/store/data';
import { useDataSync } from '@/hooks/useDataSync';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, PieChart, Pie, Cell, Legend, LineChart, Line } from 'recharts';
import { Download, TrendingUp, DollarSign, Percent, FileText, BarChart3, PieChart as PieChartIcon, Coffee, Activity, Printer, X, Ban, Minus, Equal, AlertTriangle, Wallet } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { toast } from 'sonner';
import { format } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { formatCurrency } from '@/lib/utils';
import { printA4Section } from '@/lib/print';
import jsPDF from 'jspdf';
import html2canvas from 'html2canvas';

const COLORS = ['#FFC107', '#DC3545', '#28A745', '#17A2B8', '#6610F2', '#FD7E14'];

export default function Reports() {
  const [sales, setSales] = useState<Sale[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [consumptions, setConsumptions] = useState<InternalConsumption[]>([]);
  const [cashFlow, setCashFlow] = useState<CashFlow[]>([]);
  const reportRef = useRef<HTMLDivElement>(null);
  const [dataLoading, setDataLoading] = useState(() => !isSalesLoaded() || !isCashFlowDataLoaded());

  // Filter states
  // 'register' = caixa aberto atual: filtra por registerId, ignorando o dia do
  // calendário — um caixa aberto às 22h continua no relatório depois da meia-noite
  const [period, setPeriod] = useState<'register' | 'today' | 'week' | 'month' | 'year' | 'custom'>('today');
  const [currentRegister, setCurrentRegister] = useState<CashRegister | null>(null);
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [showDetailedSales, setShowDetailedSales] = useState(false);
  const [companySettings, setCompanySettings] = useState<any>(null);

  useEffect(() => {
    void loadHistoricalData(['sales', 'cashflow']).then(() => setDataLoading(false));
    setSales(getSales());
    setProducts(getProducts());
    setConsumptions(getInternalConsumptions());
    setCashFlow(getCashFlow());
    setCompanySettings(getCompanySettings());

    // Com caixa aberto, o relatório abre já filtrado nele (caso mais comum)
    const reg = getCurrentRegister();
    setCurrentRegister(reg);
    if (reg) setPeriod('register');

    // Set default dates to today
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const fmtDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const today = fmtDate(now);
    setStartDate(today);
    setEndDate(today);
  }, []);

  // Converts any date string to local YYYY-MM-DD (avoids UTC midnight offset issues)
  const toLocalDateStr = (dateStr: string) => {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return dateStr.split('T')[0];
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  };

  const setPeriodFilter = (p: 'today' | 'week' | 'month' | 'year') => {
    setPeriod(p);
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const fmtDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    let end = fmtDate(now);
    let start = '';

    if (p === 'today') {
      start = end;
    } else if (p === 'week') {
      const weekAgo = new Date(now);
      weekAgo.setDate(now.getDate() - 7);
      start = fmtDate(weekAgo);
    } else if (p === 'month') {
      start = fmtDate(new Date(now.getFullYear(), now.getMonth(), 1));
      end = fmtDate(new Date(now.getFullYear(), now.getMonth() + 1, 0));
    } else if (p === 'year') {
      start = fmtDate(new Date(now.getFullYear(), 0, 1));
      end = fmtDate(new Date(now.getFullYear(), 11, 31));
    }

    setStartDate(start);
    setEndDate(end);
  };

  const byRegister = period === 'register' && !!currentRegister;

  const filteredSales = useMemo(() => {
    return sales.filter(s => {
      if ((s as any).status === 'cancelled') return false;
      if (byRegister) return (s as any).registerId === currentRegister!.id;
      if (!startDate || !endDate) return true;
      const date = toLocalDateStr(s.date);
      return date >= startDate && date <= endDate;
    });
  }, [sales, startDate, endDate, byRegister, currentRegister]);

  const cancelledSales = useMemo(() => {
    return sales.filter(s => {
      if ((s as any).status !== 'cancelled') return false;
      if (byRegister) return (s as any).registerId === currentRegister!.id;
      if (!startDate || !endDate) return true;
      const date = toLocalDateStr(s.date);
      return date >= startDate && date <= endDate;
    });
  }, [sales, startDate, endDate, byRegister, currentRegister]);

  const filteredCashFlow = useMemo(() => {
    if (byRegister) return cashFlow.filter(cf => (cf as any).registerId === currentRegister!.id);
    if (!startDate || !endDate) return cashFlow;
    return cashFlow.filter(cf => {
      const date = toLocalDateStr(cf.date);
      return date >= startDate && date <= endDate;
    });
  }, [cashFlow, startDate, endDate, byRegister, currentRegister]);

  const filteredConsumptions = useMemo(() => {
    if (byRegister) {
      // Consumo não tem registerId — usa o horário de abertura do caixa
      const openedAt = new Date(currentRegister!.openedAt).getTime();
      return consumptions.filter(c => new Date(c.date).getTime() >= openedAt);
    }
    if (!startDate || !endDate) return consumptions;
    return consumptions.filter(c => {
      const date = toLocalDateStr(c.date);
      return date >= startDate && date <= endDate;
    });
  }, [consumptions, startDate, endDate, byRegister, currentRegister]);

  const syncEvents = useMemo(() => ['salesUpdated', 'productsUpdated', 'consumptionsUpdated', 'cashflowUpdated', 'registersUpdated'], []);
  useDataSync(syncEvents, () => {
    setSales(getSales());
    setProducts(getProducts());
    setConsumptions(getInternalConsumptions());
    setCashFlow(getCashFlow());
    setCurrentRegister(getCurrentRegister());
  });

  const {
    totalRevenue, totalCost, estimatedProfit, profitMargin,
    topProductsData, paymentMethodData, productProfitsData, mostSoldData,
  } = useMemo(() => {
    const productMap = new Map<string, Product>(products.map(p => [p.id, p]));

    let totalRevenue = 0;
    let totalCost = 0;
    const productSales: Record<string, number> = {};
    const paymentMethodSales: Record<string, number> = {};
    const productProfits: Record<string, { name: string, quantity: number, revenue: number, cost: number, profit: number }> = {};

    filteredSales.forEach(sale => {
      totalRevenue += sale.total;
      paymentMethodSales[sale.paymentMethod] = (paymentMethodSales[sale.paymentMethod] || 0) + sale.total;

      sale.items.forEach(item => {
        const product = productMap.get(item.productId);
        const qty = item.quantity;
        const buyPrice = (item as any).buyPriceAtSale ?? product?.buyPrice ?? 0;
        totalCost += buyPrice * qty;

        if (product) {
          productSales[product.name] = (productSales[product.name] || 0) + qty;
          const revenue = (item.price ?? (item as any).unitPrice ?? 0) * qty;
          const cost = buyPrice * qty;
          if (!productProfits[product.id]) {
            productProfits[product.id] = { name: product.name, quantity: 0, revenue: 0, cost: 0, profit: 0 };
          }
          productProfits[product.id].quantity += qty;
          productProfits[product.id].revenue += revenue;
          productProfits[product.id].cost += cost;
          productProfits[product.id].profit += revenue - cost;
        }
      });
    });

    const estimatedProfit = totalRevenue - totalCost;
    return {
      totalRevenue,
      totalCost,
      estimatedProfit,
      profitMargin: totalRevenue > 0 ? (estimatedProfit / totalRevenue) * 100 : 0,
      topProductsData: Object.entries(productSales)
        .map(([name, quantity]) => ({ name, quantity }))
        .sort((a, b) => b.quantity - a.quantity)
        .slice(0, 5),
      paymentMethodData: Object.entries(paymentMethodSales).map(([name, value]) => ({ name, value })),
      productProfitsData: Object.values(productProfits).sort((a, b) => b.profit - a.profit),
      // Todos os produtos ranqueados por quantidade vendida (relatório "mais vendidos")
      mostSoldData: Object.values(productProfits).sort((a, b) => b.quantity - a.quantity),
    };
  }, [filteredSales, products]);

  // ── Lucro Real: o que efetivamente sobra no bolso, além do lucro bruto ──
  // Descontos já saem do cálculo (sale.total é gravado após desconto).
  // Prefixos excluídos das "saídas" abaixo (Troca -, Ajuste Venda, Estorno Venda)
  // são ajustes que já foram embutidos no sale.total da própria venda — contá-los
  // de novo aqui duplicaria a dedução. "Devolução Venda" fica incluído: o estorno
  // não altera o total da venda original, então é uma saída de caixa real.
  const CASHFLOW_SALE_LINKED_PREFIXES = ['Venda ', 'Troca -', 'Ajuste Venda', 'Estorno Venda'];
  const realProfitData = useMemo(() => {
    // Taxa de cartão: o cliente paga a mais para cobrir a taxa, mas esse
    // valor vai para a operadora — não fica com a loja.
    const cardFeesTotal = filteredSales.reduce((s, sale) => s + (Number(sale.cardFee) || 0), 0);

    // Saídas de caixa reais no período (despesas, retiradas, sangria, devoluções)
    // — exclui lançamentos que só existem como espelho de uma venda/troca/ajuste
    // já contabilizada no faturamento, e lançamentos estornados (imutáveis, nunca deletados).
    const cashOutTotal = filteredCashFlow
      .filter(cf => cf.type === 'out'
        && !(cf as any).voided
        && !CASHFLOW_SALE_LINKED_PREFIXES.some(p => cf.description?.startsWith(p)))
      .reduce((s, cf) => s + cf.amount, 0);

    // Consumo interno / perdas SEM pagamento (Pendente) — mercadoria que saiu do
    // estoque sem virar receita. Consumo PAGO gera entrada de caixa de valor igual
    // ao custo (ver InternalConsumption.tsx) — é um "empate", por isso não entra aqui.
    const unpaidConsumptionCost = filteredConsumptions
      .filter(c => !c.paymentMethod)
      .reduce((s, c) => s + (c.totalCost || 0), 0);

    const realProfit = estimatedProfit - cardFeesTotal - cashOutTotal - unpaidConsumptionCost;
    const realMargin = totalRevenue > 0 ? (realProfit / totalRevenue) * 100 : 0;

    return { cardFeesTotal, cashOutTotal, unpaidConsumptionCost, realProfit, realMargin };
  }, [filteredSales, filteredCashFlow, filteredConsumptions, estimatedProfit, totalRevenue]);

  const productMapRef = useMemo(() => new Map<string, Product>(products.map(p => [p.id, p])), [products]);

  const resolveItemData = (item: any) => {
    const product = productMapRef.get(item.productId);
    const price = Number(item.price ?? item.unitPrice ?? product?.sellPrice ?? 0);
    return {
      ...item,
      name: item.name || item.productName || product?.name || 'Produto Não Identificado',
      price: price,
      quantity: Number(item.quantity || 1)
    };
  };

  // Cash Flow Evolution
  const cashFlowByDate: Record<string, { date: string, in: number, out: number }> = {};
  
  filteredCashFlow.forEach(cf => {
    const dateKey = cf.date.split('T')[0];
    if (!cashFlowByDate[dateKey]) {
      cashFlowByDate[dateKey] = { date: dateKey, in: 0, out: 0 };
    }
    if (cf.type === 'in') {
      cashFlowByDate[dateKey].in += cf.amount;
    } else {
      cashFlowByDate[dateKey].out += cf.amount;
    }
  });

  const cashFlowChartData = Object.values(cashFlowByDate)
    .sort((a, b) => a.date.localeCompare(b.date))
    .map(item => ({
      ...item,
      dateFormatted: new Date(item.date + 'T12:00:00').toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })
    }));

  const filteredPurchaseHistory = useMemo(() => {
    const allPurchases = products.flatMap(p => (p.purchaseHistory || []).map(h => ({ ...h, productName: p.name })));
    if (!startDate || !endDate) return allPurchases;
    return allPurchases.filter(h => {
      const date = h.date.split('T')[0];
      return date >= startDate && date <= endDate;
    });
  }, [products, startDate, endDate]);

  const handleExportPDF = async () => {
    if (!reportRef.current) return;
    
    try {
      const canvas = await html2canvas(reportRef.current, {
        scale: 2,
        useCORS: true,
        logging: false
      });
      
      const imgWidth = 210; // A4 width in mm
      const pageHeight = 297; // A4 height in mm
      const imgHeight = (canvas.height * imgWidth) / canvas.width;
      let heightLeft = imgHeight;
      let position = 0;
      
      const pdf = new jsPDF('p', 'mm', 'a4');
      const imgData = canvas.toDataURL('image/png');
      
      pdf.addImage(imgData, 'PNG', 0, position, imgWidth, imgHeight);
      heightLeft -= pageHeight;
      
      while (heightLeft >= 0) {
        position = heightLeft - imgHeight;
        pdf.addPage();
        pdf.addImage(imgData, 'PNG', 0, position, imgWidth, imgHeight);
        heightLeft -= pageHeight;
      }
      
      pdf.save('relatorio-mr-bebidas.pdf');
    } catch (error) {
      console.error('Error generating PDF:', error);
      toast.error('Erro ao gerar o PDF. Tente novamente.');
    }
  };

  const periodLabel = (() => {
    if (byRegister) return `Caixa atual — aberto em ${new Date(currentRegister!.openedAt).toLocaleString('pt-BR')}`;
    const fmt = (s: string) => s ? new Date(s + 'T12:00:00').toLocaleDateString('pt-BR') : '';
    if (startDate && endDate && startDate === endDate) return fmt(startDate);
    if (startDate && endDate) return `${fmt(startDate)} até ${fmt(endDate)}`;
    return 'Todo o período';
  })();

  return (
    <div className="space-y-6 animate-in fade-in duration-500 max-w-6xl mx-auto">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h2 className="text-2xl sm:text-3xl font-bold text-gray-900">Relatórios</h2>
          <p className="text-gray-500 text-sm mt-1">Análise de desempenho e métricas do negócio.</p>
        </div>
        <div className="flex flex-col sm:flex-row gap-2 w-full sm:w-auto">
          <Button 
            onClick={() => setShowDetailedSales(true)} 
            variant="outline"
            className="border-gray-200 font-bold rounded-xl shadow-sm h-12 px-6"
          >
            <FileText className="mr-2 h-5 w-5" /> Ver Vendas
          </Button>
          <Button
            onClick={() => printA4Section('reports-lucro-real-print')}
            variant="outline"
            className="border-gray-200 font-bold rounded-xl shadow-sm h-12 px-6"
          >
            <Printer className="mr-2 h-5 w-5" /> Imprimir Lucro Real
          </Button>
          <Button
            onClick={handleExportPDF}
            className="bg-gray-900 hover:bg-gray-800 text-white font-bold rounded-xl shadow-sm h-12 px-6"
          >
            <Download className="mr-2 h-5 w-5" /> Exportar PDF
          </Button>
        </div>
      </div>

      {/* Filters Section */}
      <Card className="border-0 shadow-sm rounded-2xl bg-white p-4">
        <div className="flex flex-col lg:flex-row gap-6 items-start lg:items-center">
          <div className="flex flex-wrap gap-2">
            {currentRegister && (
              <Button
                size="sm"
                variant={period === 'register' ? 'default' : 'outline'}
                className={period === 'register' ? 'bg-mr-red hover:bg-mr-red-dark' : ''}
                onClick={() => setPeriod('register')}
              >
                Caixa Atual
              </Button>
            )}
            <Button
              size="sm"
              variant={period === 'today' ? 'default' : 'outline'}
              className={period === 'today' ? 'bg-mr-red hover:bg-mr-red-dark' : ''}
              onClick={() => setPeriodFilter('today')}
            >
              Hoje
            </Button>
            <Button 
              size="sm" 
              variant={period === 'week' ? 'default' : 'outline'} 
              className={period === 'week' ? 'bg-mr-red hover:bg-mr-red-dark' : ''}
              onClick={() => setPeriodFilter('week')}
            >
              7 Dias
            </Button>
            <Button 
              size="sm" 
              variant={period === 'month' ? 'default' : 'outline'} 
              className={period === 'month' ? 'bg-mr-red hover:bg-mr-red-dark' : ''}
              onClick={() => setPeriodFilter('month')}
            >
              Este Mês
            </Button>
            <Button 
              size="sm" 
              variant={period === 'year' ? 'default' : 'outline'} 
              className={period === 'year' ? 'bg-mr-red hover:bg-mr-red-dark' : ''}
              onClick={() => setPeriodFilter('year')}
            >
              Este Ano
            </Button>
            <Button 
              size="sm" 
              variant={period === 'custom' ? 'default' : 'outline'} 
              className={period === 'custom' ? 'bg-mr-red hover:bg-mr-red-dark' : ''}
              onClick={() => setPeriod('custom')}
            >
              Personalizado
            </Button>
          </div>

          <div className="flex items-center gap-3 w-full lg:w-auto">
            <div className="flex-1 lg:w-40">
              <input 
                type="date" 
                className="w-full h-10 px-3 rounded-lg border border-gray-200 text-sm outline-none focus:ring-2 focus:ring-mr-red/20 focus:border-mr-red"
                value={startDate}
                onChange={(e) => {
                  setStartDate(e.target.value);
                  setPeriod('custom');
                }}
              />
            </div>
            <span className="text-gray-400">até</span>
            <div className="flex-1 lg:w-40">
              <input 
                type="date" 
                className="w-full h-10 px-3 rounded-lg border border-gray-200 text-sm outline-none focus:ring-2 focus:ring-mr-red/20 focus:border-mr-red"
                value={endDate}
                onChange={(e) => {
                  setEndDate(e.target.value);
                  setPeriod('custom');
                }}
              />
            </div>
          </div>
        </div>
      </Card>

      {dataLoading && (
        <div className="py-16 text-center text-gray-400 bg-white rounded-2xl border border-gray-100 shadow-sm">
          <BarChart3 className="w-12 h-12 mx-auto mb-3 opacity-20" />
          <p className="text-lg font-medium">Carregando relatórios...</p>
        </div>
      )}

      <div ref={reportRef} className={`space-y-6 bg-mr-bg p-2 rounded-xl${dataLoading ? ' hidden' : ''}`}>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 }}>
          <Card className="border-0 shadow-sm rounded-2xl bg-gradient-to-br from-blue-50 to-indigo-50 overflow-hidden relative">
            <div className="absolute top-0 right-0 p-4 opacity-10">
              <DollarSign className="w-24 h-24 text-blue-600" />
            </div>
            <CardContent className="p-6 relative z-10">
              <div className="flex items-center gap-3 mb-4">
                <div className="w-10 h-10 rounded-full bg-blue-100 flex items-center justify-center text-blue-600">
                  <DollarSign className="w-5 h-5" />
                </div>
                <h3 className="text-sm font-semibold text-blue-800 uppercase tracking-wider">Faturamento Bruto</h3>
              </div>
              <p className="text-3xl font-bold text-blue-700">{formatCurrency(totalRevenue)}</p>
            </CardContent>
          </Card>
        </motion.div>

        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.2 }}>
          <Card className="border-0 shadow-sm rounded-2xl bg-gradient-to-br from-green-50 to-emerald-50 overflow-hidden relative">
            <div className="absolute top-0 right-0 p-4 opacity-10">
              <TrendingUp className="w-24 h-24 text-green-600" />
            </div>
            <CardContent className="p-6 relative z-10">
              <div className="flex items-center gap-3 mb-4">
                <div className="w-10 h-10 rounded-full bg-green-100 flex items-center justify-center text-green-600">
                  <TrendingUp className="w-5 h-5" />
                </div>
                <h3 className="text-sm font-semibold text-green-800 uppercase tracking-wider">Lucro Bruto (produto)</h3>
              </div>
              <p className="text-3xl font-bold text-green-700">{formatCurrency(estimatedProfit)}</p>
              <p className="text-xs text-green-700/60 mt-1 font-medium">Faturamento − custo dos produtos. Ainda não desconta taxas e despesas.</p>
            </CardContent>
          </Card>
        </motion.div>

        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.3 }}>
          <Card className="border-0 shadow-sm rounded-2xl bg-gradient-to-br from-purple-50 to-fuchsia-50 overflow-hidden relative">
            <div className="absolute top-0 right-0 p-4 opacity-10">
              <Percent className="w-24 h-24 text-purple-600" />
            </div>
            <CardContent className="p-6 relative z-10">
              <div className="flex items-center gap-3 mb-4">
                <div className="w-10 h-10 rounded-full bg-purple-100 flex items-center justify-center text-purple-600">
                  <Percent className="w-5 h-5" />
                </div>
                <h3 className="text-sm font-semibold text-purple-800 uppercase tracking-wider">Margem Bruta</h3>
              </div>
              <p className="text-3xl font-bold text-purple-700">{profitMargin.toFixed(1)}%</p>
            </CardContent>
          </Card>
        </motion.div>
      </div>

      {/* ── Lucro Real: o que sobra de verdade, passo a passo ── */}
      <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.35 }}>
        <Card className="border-0 shadow-lg rounded-2xl bg-gradient-to-br from-gray-900 to-gray-800 overflow-hidden relative">
          <div className="absolute top-0 right-0 p-6 opacity-10">
            <Wallet className="w-32 h-32 text-white" />
          </div>
          <CardContent className="p-6 sm:p-8 relative z-10">
            <div className="flex items-center gap-3 mb-1">
              <div className="w-10 h-10 rounded-full bg-white/10 flex items-center justify-center text-emerald-400">
                <Wallet className="w-5 h-5" />
              </div>
              <h3 className="text-lg font-bold text-white">Lucro Real — o que sobra de verdade</h3>
            </div>
            <p className="text-sm text-gray-400 mb-6 ml-[52px]">
              Do faturamento até o que realmente fica com você, passo a passo.
            </p>

            <div className="space-y-0 max-w-xl">
              <div className="flex items-center justify-between py-2.5 border-b border-white/10">
                <span className="text-sm text-gray-300">Faturamento Bruto (vendas do período)</span>
                <span className="text-sm font-bold text-white tabular-nums">{formatCurrency(totalRevenue)}</span>
              </div>
              <div className="flex items-center justify-between py-2.5 border-b border-white/10">
                <span className="text-sm text-gray-300 flex items-center gap-1.5"><Minus className="w-3.5 h-3.5 text-red-400 shrink-0" /> Custo dos produtos vendidos</span>
                <span className="text-sm font-bold text-red-400 tabular-nums">− {formatCurrency(totalCost)}</span>
              </div>
              <div className="flex items-center justify-between py-2.5 border-b border-white/20 bg-white/5 -mx-2 px-2 rounded-lg">
                <span className="text-sm text-gray-200 font-semibold flex items-center gap-1.5"><Equal className="w-3.5 h-3.5 text-gray-400 shrink-0" /> Lucro Bruto</span>
                <span className="text-sm font-bold text-white tabular-nums">{formatCurrency(estimatedProfit)}</span>
              </div>

              {realProfitData.cardFeesTotal > 0 && (
                <div className="flex items-center justify-between py-2.5 border-b border-white/10">
                  <span className="text-sm text-gray-300 flex items-center gap-1.5"><Minus className="w-3.5 h-3.5 text-red-400 shrink-0" /> Taxas de cartão (repassadas à operadora)</span>
                  <span className="text-sm font-bold text-red-400 tabular-nums">− {formatCurrency(realProfitData.cardFeesTotal)}</span>
                </div>
              )}
              {realProfitData.cashOutTotal > 0 && (
                <div className="flex items-center justify-between py-2.5 border-b border-white/10">
                  <span className="text-sm text-gray-300 flex items-center gap-1.5"><Minus className="w-3.5 h-3.5 text-red-400 shrink-0" /> Devoluções, despesas e retiradas do caixa</span>
                  <span className="text-sm font-bold text-red-400 tabular-nums">− {formatCurrency(realProfitData.cashOutTotal)}</span>
                </div>
              )}
              {realProfitData.unpaidConsumptionCost > 0 && (
                <div className="flex items-center justify-between py-2.5 border-b border-white/10">
                  <span className="text-sm text-gray-300 flex items-center gap-1.5"><Minus className="w-3.5 h-3.5 text-red-400 shrink-0" /> Perdas / consumo interno não pago</span>
                  <span className="text-sm font-bold text-red-400 tabular-nums">− {formatCurrency(realProfitData.unpaidConsumptionCost)}</span>
                </div>
              )}

              <div className="flex items-center justify-between pt-4 mt-1">
                <div>
                  <span className="text-base font-black text-white block">LUCRO LÍQUIDO REAL</span>
                  <span className="text-xs text-emerald-400 font-semibold">{realProfitData.realMargin.toFixed(1)}% de margem sobre o faturamento</span>
                </div>
                <span className={`text-3xl font-black tabular-nums ${realProfitData.realProfit >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                  {formatCurrency(realProfitData.realProfit)}
                </span>
              </div>
            </div>

            <div className="mt-6 pt-4 border-t border-white/10 flex items-start gap-2 max-w-xl">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <p className="text-xs text-gray-400 leading-relaxed">
                Este número já desconta o custo dos produtos, as taxas de cartão e o que saiu do caixa (devoluções, despesas, retiradas). Ele <span className="text-gray-300 font-medium">não inclui despesas fixas fora do caixa</span> — aluguel, salários, contas — que ainda não são registradas no sistema.
              </p>
            </div>
          </CardContent>
        </Card>
      </motion.div>

      {/* Versão A4 para impressão do Lucro Real — preto e branco, sem elementos de tela */}
      <div id="reports-lucro-real-print" className="hidden print:block p-2 bg-white text-black font-sans">
        <div className="text-center mb-6 border-b-2 border-black pb-3">
          <h1 className="text-xl font-black uppercase">{companySettings?.name || 'Geladão Sul'}</h1>
          {companySettings?.address && <p className="text-xs mt-0.5">{companySettings.address}</p>}
          {companySettings?.cnpj && companySettings.cnpj.replace(/\D/g, '') !== '' && <p className="text-xs">CNPJ: {companySettings.cnpj}</p>}
          <p className="text-sm font-bold uppercase mt-2">Relatório de Lucro Real</p>
          <p className="text-xs mt-0.5">Período: {periodLabel}</p>
          <p className="text-[10px] text-gray-600 mt-0.5">Emitido em {new Date().toLocaleString('pt-BR')}</p>
        </div>

        <table className="w-full text-sm border-collapse">
          <tbody>
            <tr className="border-b border-gray-300">
              <td className="py-2">Faturamento Bruto (vendas do período)</td>
              <td className="py-2 text-right font-bold">{formatCurrency(totalRevenue)}</td>
            </tr>
            <tr className="border-b border-gray-300">
              <td className="py-2">(−) Custo dos produtos vendidos</td>
              <td className="py-2 text-right font-bold">− {formatCurrency(totalCost)}</td>
            </tr>
            <tr className="border-b-2 border-black bg-gray-50">
              <td className="py-2 font-bold">= Lucro Bruto</td>
              <td className="py-2 text-right font-bold">{formatCurrency(estimatedProfit)}</td>
            </tr>
            {realProfitData.cardFeesTotal > 0 && (
              <tr className="border-b border-gray-300">
                <td className="py-2">(−) Taxas de cartão (repassadas à operadora)</td>
                <td className="py-2 text-right font-bold">− {formatCurrency(realProfitData.cardFeesTotal)}</td>
              </tr>
            )}
            {realProfitData.cashOutTotal > 0 && (
              <tr className="border-b border-gray-300">
                <td className="py-2">(−) Devoluções, despesas e retiradas do caixa</td>
                <td className="py-2 text-right font-bold">− {formatCurrency(realProfitData.cashOutTotal)}</td>
              </tr>
            )}
            {realProfitData.unpaidConsumptionCost > 0 && (
              <tr className="border-b border-gray-300">
                <td className="py-2">(−) Perdas / consumo interno não pago</td>
                <td className="py-2 text-right font-bold">− {formatCurrency(realProfitData.unpaidConsumptionCost)}</td>
              </tr>
            )}
            <tr className="border-t-2 border-black">
              <td className="pt-3">
                <span className="text-base font-black uppercase">Lucro Líquido Real</span>
                <span className="block text-xs text-gray-600">{realProfitData.realMargin.toFixed(1)}% de margem sobre o faturamento</span>
              </td>
              <td className="pt-3 text-right">
                <span className="text-xl font-black">{formatCurrency(realProfitData.realProfit)}</span>
              </td>
            </tr>
          </tbody>
        </table>

        <p className="text-[10px] text-gray-600 mt-8 pt-3 border-t border-gray-300 leading-relaxed">
          Este número já desconta o custo dos produtos, as taxas de cartão e o que saiu do caixa (devoluções, despesas, retiradas). Não inclui despesas fixas fora do caixa — aluguel, salários, contas — que ainda não são registradas no sistema.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.4 }}>
          <Card className="border-0 shadow-sm rounded-2xl bg-white h-full">
            <CardHeader className="border-b border-gray-100 pb-4">
              <CardTitle className="text-lg flex items-center gap-2 text-gray-800">
                <BarChart3 className="w-5 h-5 text-mr-red" />
                Top 5 Produtos Mais Vendidos
              </CardTitle>
            </CardHeader>
            <CardContent className="p-6">
              <div className="h-[300px] w-full">
                <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                  <BarChart data={topProductsData} layout="vertical" margin={{ top: 5, right: 30, left: 20, bottom: 5 }}>
                    <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#f0f0f0" />
                    <XAxis type="number" tick={{ fill: '#6b7280', fontSize: 12 }} axisLine={false} tickLine={false} />
                    <YAxis dataKey="name" type="category" width={90} tick={{ fill: '#374151', fontSize: 11, fontWeight: 500 }} axisLine={false} tickLine={false} />
                    <Tooltip 
                      cursor={{ fill: '#f9fafb' }}
                      contentStyle={{ borderRadius: '12px', border: 'none', boxShadow: '0 10px 15px -3px rgba(0, 0, 0, 0.1)' }}
                    />
                    <Bar dataKey="quantity" fill="#FFC107" radius={[0, 4, 4, 0]} barSize={24} isAnimationActive={false} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </CardContent>
          </Card>
        </motion.div>

        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.5 }}>
          <Card className="border-0 shadow-sm rounded-2xl bg-white h-full">
            <CardHeader className="border-b border-gray-100 pb-4">
              <CardTitle className="text-lg flex items-center gap-2 text-gray-800">
                <PieChartIcon className="w-5 h-5 text-mr-red" />
                Vendas por Forma de Pagamento
              </CardTitle>
            </CardHeader>
            <CardContent className="p-6">
              <div className="h-[300px] w-full flex items-center justify-center">
                <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                  <PieChart>
                    <Pie
                      data={paymentMethodData}
                      cx="50%"
                      cy="50%"
                      innerRadius={60}
                      outerRadius={100}
                      paddingAngle={5}
                      dataKey="value"
                      stroke="none"
                      isAnimationActive={false}
                    >
                      {paymentMethodData.map((entry, index) => (
                        <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip 
                      formatter={(value: number) => formatCurrency(value)}
                      contentStyle={{ borderRadius: '12px', border: 'none', boxShadow: '0 10px 15px -3px rgba(0, 0, 0, 0.1)' }}
                    />
                    <Legend verticalAlign="bottom" height={36} iconType="circle" wrapperStyle={{ fontSize: '12px', color: '#4b5563' }} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            </CardContent>
          </Card>
        </motion.div>
      </div>

      <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.52 }}>
        <Card className="border-0 shadow-sm rounded-2xl bg-white">
          <CardHeader className="border-b border-gray-100 pb-4 flex flex-row items-center justify-between">
            <CardTitle className="text-lg flex items-center gap-2 text-gray-800">
              <BarChart3 className="w-5 h-5 text-mr-red" />
              Produtos Mais Vendidos
            </CardTitle>
            <span className="text-xs font-semibold text-gray-400">{mostSoldData.length} produtos no período</span>
          </CardHeader>
          <CardContent className="p-0">
            {mostSoldData.length > 0 ? (
              <div className="max-h-[420px] overflow-y-auto custom-scrollbar">
                {/* Cabeçalho (desktop) */}
                <div className="hidden sm:grid grid-cols-[48px_1fr_110px_130px] gap-2 px-5 py-2.5 border-b border-gray-100 bg-gray-50/60 sticky top-0">
                  <span className="text-[10px] font-black text-gray-400 uppercase tracking-wider">#</span>
                  <span className="text-[10px] font-black text-gray-400 uppercase tracking-wider">Produto</span>
                  <span className="text-[10px] font-black text-gray-400 uppercase tracking-wider text-right">Qtd. vendida</span>
                  <span className="text-[10px] font-black text-gray-400 uppercase tracking-wider text-right">Faturamento</span>
                </div>
                <div className="divide-y divide-gray-50">
                  {mostSoldData.map((item, index) => (
                    <div key={index} className="grid grid-cols-[40px_1fr_auto] sm:grid-cols-[48px_1fr_110px_130px] gap-2 items-center px-4 sm:px-5 py-3">
                      <span className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-black shrink-0 ${
                        index === 0 ? 'bg-yellow-400 text-white' :
                        index === 1 ? 'bg-gray-300 text-white' :
                        index === 2 ? 'bg-orange-400 text-white' : 'bg-gray-100 text-gray-500'
                      }`}>{index + 1}</span>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-gray-800 truncate">{item.name}</p>
                        <p className="sm:hidden text-xs text-gray-400 mt-0.5">{formatCurrency(item.revenue)}</p>
                      </div>
                      <span className="text-sm font-black text-gray-900 text-right whitespace-nowrap tabular-nums">
                        {item.quantity.toLocaleString('pt-BR', { maximumFractionDigits: 3 })} <span className="text-[11px] font-medium text-gray-400">un</span>
                      </span>
                      <span className="hidden sm:block text-sm font-bold text-emerald-600 text-right whitespace-nowrap tabular-nums">{formatCurrency(item.revenue)}</span>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center py-12 text-gray-400">
                <BarChart3 className="w-10 h-10 mb-2 opacity-20" />
                <p className="text-sm">Nenhuma venda no período selecionado.</p>
              </div>
            )}
          </CardContent>
        </Card>
      </motion.div>

      <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.55 }}>
        <Card className="border-0 shadow-sm rounded-2xl bg-white">
          <CardHeader className="border-b border-gray-100 pb-4">
            <CardTitle className="text-lg flex items-center gap-2 text-gray-800">
              <Activity className="w-5 h-5 text-mr-red" />
              Evolução do Fluxo de Caixa (Últimos 14 dias)
            </CardTitle>
          </CardHeader>
          <CardContent className="p-6">
            <div className="h-[300px] w-full">
              <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                <LineChart data={cashFlowChartData} margin={{ top: 5, right: 30, left: 20, bottom: 5 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f0f0f0" />
                  <XAxis dataKey="dateFormatted" tick={{ fill: '#6b7280', fontSize: 12 }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fill: '#374151', fontSize: 12 }} axisLine={false} tickLine={false} tickFormatter={(value) => `R$ ${value}`} />
                  <Tooltip 
                    formatter={(value: number) => formatCurrency(value)}
                    contentStyle={{ borderRadius: '12px', border: 'none', boxShadow: '0 10px 15px -3px rgba(0, 0, 0, 0.1)' }}
                  />
                  <Legend verticalAlign="bottom" height={36} iconType="circle" wrapperStyle={{ fontSize: '12px', color: '#4b5563' }} />
                  <Line type="monotone" dataKey="in" name="Entradas" stroke="#28A745" strokeWidth={3} dot={{ r: 4 }} activeDot={{ r: 6 }} isAnimationActive={false} />
                  <Line type="monotone" dataKey="out" name="Saídas" stroke="#DC3545" strokeWidth={3} dot={{ r: 4 }} activeDot={{ r: 6 }} isAnimationActive={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>
      </motion.div>

      <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.6 }}>
        <Card className="border-0 shadow-sm rounded-2xl bg-white">
          <CardHeader className="border-b border-gray-100 pb-4">
            <CardTitle className="text-lg flex items-center gap-2 text-gray-800">
              <TrendingUp className="w-5 h-5 text-mr-red" />
              Lucro Estimado por Produto
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {/* Mobile cards */}
            <div className="sm:hidden divide-y divide-gray-50">
              {productProfitsData.length > 0 ? (
                productProfitsData.map((item, index) => (
                  <div key={index} className="p-4">
                    <p className="font-semibold text-gray-900 text-sm">{item.name}</p>
                    <div className="flex items-center justify-between mt-2 flex-wrap gap-2">
                      <span className="text-xs text-gray-500">{item.quantity} vendidos</span>
                      <span className="text-xs text-gray-600">Fat: {formatCurrency(item.revenue)}</span>
                      <span className="text-xs text-red-500">Custo: {formatCurrency(item.cost)}</span>
                      <span className="text-sm font-bold text-green-600">Lucro: {formatCurrency(item.profit)}</span>
                    </div>
                  </div>
                ))
              ) : (
                <div className="px-6 py-8 text-center text-gray-500 text-sm">Nenhum dado de venda encontrado.</div>
              )}
            </div>
            {/* Desktop table */}
            <div className="hidden sm:block overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="text-xs text-gray-500 uppercase bg-gray-50/50 border-b border-gray-100">
                  <tr>
                    <th className="px-6 py-4 font-medium">Produto</th>
                    <th className="px-6 py-4 font-medium text-center">Qtd. Vendida</th>
                    <th className="px-6 py-4 font-medium text-right">Faturamento</th>
                    <th className="px-6 py-4 font-medium text-right">Custo Estimado</th>
                    <th className="px-6 py-4 font-medium text-right text-green-600">Lucro Estimado</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-50">
                  {productProfitsData.length > 0 ? (
                    productProfitsData.map((item, index) => (
                      <tr key={index} className="hover:bg-gray-50/50 transition-colors">
                        <td className="px-6 py-4 font-medium text-gray-900">{item.name}</td>
                        <td className="px-6 py-4 text-center text-gray-600">{item.quantity}</td>
                        <td className="px-6 py-4 text-right text-gray-600">{formatCurrency(item.revenue)}</td>
                        <td className="px-6 py-4 text-right text-red-600">{formatCurrency(item.cost)}</td>
                        <td className="px-6 py-4 text-right font-bold text-green-600">{formatCurrency(item.profit)}</td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={5} className="px-6 py-8 text-center text-gray-500">
                        Nenhum dado de venda encontrado.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      </motion.div>

      <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.65 }}>
        <Card className="border-0 shadow-sm rounded-2xl bg-white">
          <CardHeader className="border-b border-gray-100 pb-4">
            <CardTitle className="text-lg flex items-center gap-2 text-gray-800">
              <FileText className="w-5 h-5 text-mr-red" />
              Histórico de Compras Recentes
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {/* Mobile cards */}
            <div className="sm:hidden divide-y divide-gray-50">
              {filteredPurchaseHistory.length > 0 ? (
                filteredPurchaseHistory
                  .sort((a, b) => b.date.localeCompare(a.date))
                  .map((record, index) => (
                    <div key={index} className="p-4">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="font-semibold text-gray-900 text-sm">{record.productName}</p>
                          <p className="text-[11px] text-gray-400 mt-0.5">{record.supplier || '—'}</p>
                        </div>
                        <span className="text-[11px] text-gray-500 shrink-0">{new Date(record.date + 'T12:00:00').toLocaleDateString('pt-BR')}</span>
                      </div>
                      <div className="flex items-center gap-3 mt-2 flex-wrap">
                        <span className="text-xs font-bold text-mr-red">
                          {(record as any).purchaseQty || record.quantity} {(record as any).unitType === 'fd' ? 'FD' : (record as any).unitType === 'cx' ? 'CX' : 'UN'}
                          <span className="font-normal text-gray-400"> ({record.quantity} un)</span>
                        </span>
                        <span className="text-xs text-gray-600">Unit: {formatCurrency(record.unitCost)}</span>
                        <span className="text-sm font-bold text-gray-900">Total: {formatCurrency(record.totalValue)}</span>
                      </div>
                    </div>
                  ))
              ) : (
                <div className="px-6 py-8 text-center text-gray-500 text-sm">Nenhum histórico de compra registrado.</div>
              )}
            </div>
            {/* Desktop table */}
            <div className="hidden sm:block overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="text-xs text-gray-500 uppercase bg-gray-50/50 border-b border-gray-100">
                  <tr>
                    <th className="px-6 py-4 font-medium">Data</th>
                    <th className="px-6 py-4 font-medium">Produto</th>
                    <th className="px-6 py-4 font-medium">Fornecedor</th>
                    <th className="px-6 py-4 font-medium text-center">Entrada</th>
                    <th className="px-6 py-4 font-medium text-right">Custo Unit.</th>
                    <th className="px-6 py-4 font-medium text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-50">
                  {filteredPurchaseHistory.length > 0 ? (
                    filteredPurchaseHistory
                      .sort((a, b) => b.date.localeCompare(a.date))
                      .map((record, index) => (
                        <tr key={index} className="hover:bg-gray-50/50 transition-colors text-xs">
                          <td className="px-6 py-3 text-gray-600">{new Date(record.date + 'T12:00:00').toLocaleDateString('pt-BR')}</td>
                          <td className="px-6 py-3 font-semibold text-gray-900">{record.productName}</td>
                          <td className="px-6 py-3 text-gray-500">{record.supplier}</td>
                          <td className="px-6 py-3 text-center">
                            <span className="font-bold text-mr-red-dark">
                              {(record as any).purchaseQty || record.quantity} {(record as any).unitType === 'fd' ? 'FD' : (record as any).unitType === 'cx' ? 'CX' : 'UN'}
                            </span>
                            <span className="text-[10px] text-gray-400 block">({record.quantity} un)</span>
                          </td>
                          <td className="px-6 py-3 text-right font-bold text-mr-red">{formatCurrency(record.unitCost)}</td>
                          <td className="px-6 py-3 text-right text-gray-600">{formatCurrency(record.totalValue)}</td>
                        </tr>
                      ))
                  ) : (
                    <tr>
                      <td colSpan={6} className="px-6 py-8 text-center text-gray-500">
                        Nenhum histórico de compra registrado.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      </motion.div>

      {cancelledSales.length > 0 && (
        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.7 }}>
          <Card className="border-0 shadow-sm rounded-2xl bg-white">
            <CardHeader className="border-b border-gray-100 pb-4">
              <CardTitle className="text-lg flex items-center gap-2 text-gray-800">
                <Ban className="w-5 h-5 text-red-500" />
                Vendas Canceladas
                <span className="ml-2 text-xs font-bold bg-red-100 text-red-600 px-2 py-0.5 rounded-full">{cancelledSales.length}</span>
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              {/* Mobile cards */}
              <div className="sm:hidden divide-y divide-gray-50">
                {cancelledSales.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()).map((sale) => (
                  <div key={sale.id} className="p-4 bg-red-50/30">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-semibold text-gray-700 text-sm">{sale.customerName || 'Consumidor'}</p>
                        <p className="text-xs text-gray-400 mt-0.5">{format(new Date(sale.date), "dd/MM/yy HH:mm", { locale: ptBR })}</p>
                      </div>
                      <span className="font-bold text-red-500 line-through text-sm shrink-0">{formatCurrency(sale.total)}</span>
                    </div>
                    <div className="flex items-center gap-2 mt-2">
                      <span className="text-[10px] font-black uppercase px-2 py-0.5 bg-gray-100 rounded-md text-gray-500">{sale.paymentMethod}</span>
                      <span className="text-xs text-gray-500">{sale.items.length} {sale.items.length === 1 ? 'item' : 'itens'}</span>
                    </div>
                  </div>
                ))}
              </div>
              {/* Desktop table */}
              <div className="hidden sm:block overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="text-xs text-gray-500 uppercase bg-gray-50/50 border-b border-gray-100">
                    <tr>
                      <th className="px-6 py-4 font-medium">Data/Hora</th>
                      <th className="px-6 py-4 font-medium">Cliente</th>
                      <th className="px-6 py-4 font-medium text-center">Itens</th>
                      <th className="px-6 py-4 font-medium text-center">Pagamento</th>
                      <th className="px-6 py-4 font-medium text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-50">
                    {cancelledSales.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()).map((sale) => (
                      <tr key={sale.id} className="bg-red-50/30">
                        <td className="px-6 py-3 text-gray-500 whitespace-nowrap">
                          {format(new Date(sale.date), "dd/MM/yy HH:mm", { locale: ptBR })}
                        </td>
                        <td className="px-6 py-3 text-gray-700">{sale.customerName || 'Consumidor'}</td>
                        <td className="px-6 py-3 text-center text-gray-600">{sale.items.length}</td>
                        <td className="px-6 py-3 text-center">
                          <span className="text-[10px] font-black uppercase px-2 py-1 bg-gray-100 rounded-md text-gray-500">{sale.paymentMethod}</span>
                        </td>
                        <td className="px-6 py-3 text-right font-bold text-red-500 line-through">{formatCurrency(sale.total)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </motion.div>
      )}
      </div>

      <AnimatePresence>
        {showDetailedSales && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/60 z-[150] flex items-end sm:items-center justify-center sm:p-4"
            onClick={(e) => { if (e.target === e.currentTarget) setShowDetailedSales(false); }}
          >
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', damping: 30, stiffness: 300 }}
              className="bg-white rounded-t-3xl sm:rounded-3xl w-full sm:max-w-5xl shadow-2xl flex flex-col max-h-[92vh] sm:max-h-[90vh]"
            >
              <div className="p-4 sm:p-6 border-b border-gray-100 flex items-center justify-between shrink-0 gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="p-2 bg-mr-red/10 rounded-lg shrink-0">
                    <FileText className="w-5 h-5 text-mr-red" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-lg sm:text-2xl font-black text-gray-900 tracking-tight">Vendas Detalhadas</h3>
                    <p className="text-xs sm:text-sm text-gray-500 font-medium hidden sm:block">Lista de todos os itens vendidos no período selecionado</p>
                  </div>
                </div>
                <div className="flex gap-2 shrink-0">
                  <Button
                    variant="outline"
                    onClick={() => window.print()}
                    className="rounded-xl border-gray-200 hidden sm:flex"
                  >
                    <Printer className="w-4 h-4 mr-2" /> Imprimir Lista
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => setShowDetailedSales(false)}
                    className="rounded-full hover:bg-gray-100"
                  >
                    <X className="w-6 h-6" />
                  </Button>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto overflow-x-auto p-0">
                <table className="w-full text-sm text-left border-collapse min-w-[500px]">
                  <thead className="text-xs text-gray-500 uppercase bg-gray-50/50 border-b border-gray-100 sticky top-0 z-10 backdrop-blur-sm">
                    <tr>
                      <th className="px-6 py-4 font-medium">Data/Hora</th>
                      <th className="px-6 py-4 font-medium">Produto</th>
                      <th className="px-6 py-4 font-medium text-center">Qtd</th>
                      <th className="px-6 py-4 font-medium text-right">Unitário</th>
                      <th className="px-6 py-4 font-medium text-right">Total</th>
                      <th className="px-6 py-4 font-medium text-center">Pgto</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-50">
                    {filteredSales.length > 0 ? (
                      filteredSales.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()).map((sale) => (
                        <React.Fragment key={sale.id}>
                          {sale.items.map((rawItem, idx) => {
                            const item = resolveItemData(rawItem);
                            return (
                              <tr key={`${sale.id}-${idx}`} className="hover:bg-gray-50/50 transition-colors">
                                <td className="px-6 py-3 text-gray-500 whitespace-nowrap">
                                  {format(new Date(sale.date), "dd/MM/yy HH:mm", { locale: ptBR })}
                                </td>
                                <td className="px-6 py-3 font-semibold text-gray-900">{item.name}</td>
                                <td className="px-6 py-3 text-center text-gray-600 font-bold">{item.quantity}</td>
                                <td className="px-6 py-3 text-right text-gray-600">{formatCurrency(item.price)}</td>
                                <td className="px-6 py-3 text-right font-bold text-gray-900">{formatCurrency(item.price * item.quantity)}</td>
                                <td className="px-6 py-3 text-center">
                                  <span className="text-[10px] font-black uppercase px-2 py-1 bg-gray-100 rounded-md text-gray-500">
                                    {sale.paymentMethod}
                                  </span>
                                </td>
                              </tr>
                            );
                          })}
                        </React.Fragment>
                      ))
                    ) : (
                      <tr>
                        <td colSpan={6} className="px-6 py-20 text-center text-gray-400">
                           <FileText className="w-16 h-16 mx-auto mb-4 opacity-10" />
                           <p className="text-lg font-bold">Nenhuma venda encontrada no período.</p>
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              <div className="p-4 sm:p-6 border-t border-gray-100 bg-gray-50/50 rounded-b-3xl shrink-0 flex flex-col sm:flex-row justify-between items-stretch sm:items-center gap-3">
                <div className="flex gap-6">
                  <div>
                    <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest">Total do Período</p>
                    <p className="text-xl sm:text-2xl font-black text-mr-red">{formatCurrency(totalRevenue)}</p>
                  </div>
                  <div>
                    <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest">Itens Vendidos</p>
                    <p className="text-xl sm:text-2xl font-black text-gray-700">
                      {filteredSales.reduce((acc, s) => acc + s.items.reduce((ia, i) => ia + i.quantity, 0), 0)}
                    </p>
                  </div>
                </div>
                <Button
                  className="h-12 sm:h-14 rounded-2xl bg-gray-900 hover:bg-black text-white font-black sm:px-10 text-base sm:text-lg"
                  onClick={() => setShowDetailedSales(false)}
                >
                  Fechar
                </Button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
