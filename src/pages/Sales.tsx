import React, { useState, useEffect, useMemo } from 'react';
import { getSales, saveSales, saveSale, deleteSale, cancelSale, Sale, SaleItem, getCustomers, adjustCustomerCredit, Customer, getCompanySettings, CompanySettings, getProducts, Product, getCurrentUser, adjustProductStock, getCashFlow, saveCashFlow, getCurrentRegister, CashFlow, ProductReturn, saveReturn, loadHistoricalData, isSalesLoaded, loadFullSalesHistory, getSalesWindowDays } from '@/store/data';
import type { User } from '@/store/data';
import { useNavigate } from 'react-router-dom';
import { useDataSync } from '@/hooks/useDataSync';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Search, Receipt, Calendar, User as UserIcon, CreditCard, Eye, Printer, X, Edit2, Trash2, Check, Package, Plus, Minus, ArrowLeftRight, DollarSign, Wallet } from 'lucide-react';
import { formatCurrency, formatProductDisplay, getDisplayQuantity, getDisplayPrice, generateId } from '@/lib/utils';
import { roundCurrency } from '@/lib/weight';
import { printReceipt, printReturnReceipt } from '@/lib/print';
import { motion, AnimatePresence } from 'motion/react';
import { toast } from 'sonner';
const AdminAuthModal = React.lazy(() => import('@/components/AdminAuthModal').then(module => ({ default: module.AdminAuthModal })));

const SALES_PAGE_SIZE = 50;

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
  const [pendingAuthAction, setPendingAuthAction] = useState<{type: 'edit' | 'delete' | 'return' | 'pdv-trade', sale: Sale} | null>(null);
  const navigate = useNavigate();
  const [editSearch, setEditSearch] = useState('');
  const [showEditResults, setShowEditResults] = useState(false);
  const [currentRegister, setCurrentRegister] = useState(getCurrentRegister());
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
  const [selectedDate, setSelectedDate] = useState<string>('');

  // Return/exchange modal state
  const [returnSale, setReturnSale] = useState<Sale | null>(null);
  const [returnStep, setReturnStep] = useState<1 | 2 | 3>(1);
  const [returnSelections, setReturnSelections] = useState<Record<number, { selected: boolean; qty: number; reason: string }>>({});
  const [returnResolution, setReturnResolution] = useState<'refund' | 'credit' | 'exchange' | null>(null);
  const [returnRefundMethod, setReturnRefundMethod] = useState<'Pix' | 'Dinheiro' | 'Cartão'>('Dinheiro');
  const [returnExchangeItems, setReturnExchangeItems] = useState<SaleItem[]>([]);
  const [returnExchangeSearch, setReturnExchangeSearch] = useState('');
  const [returnShowExchangeResults, setReturnShowExchangeResults] = useState(false);

  useEffect(() => {
    void loadHistoricalData(['sales']).finally(() => setDataLoading(false));
    setSales(getSales().sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()));
    setCustomers(getCustomers());
    setProducts(getProducts());
    setCompanySettings(getCompanySettings());
    setCurrentUser(getCurrentUser());
    setCurrentRegister(getCurrentRegister());
  }, []);

  const syncEvents = useMemo(() => ['salesUpdated', 'customersUpdated', 'settingsUpdated', 'productsUpdated', 'cashRegisterUpdated'], []);
  useDataSync(syncEvents, () => {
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
      const result = await cancelSale(sale.id);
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
    if (!returnSale || !returnResolution) return;

    type SelEntry = { selected: boolean; qty: number; reason: string };
    const selectedList = (Object.entries(returnSelections) as [string, SelEntry][])
      .filter(([, sel]) => sel.selected)
      .map(([idx, sel]) => {
        const item = resolveItemData(returnSale.items[parseInt(idx)]);
        return { item, qty: sel.qty, reason: sel.reason };
      });

    if (selectedList.length === 0) return;

    const returnedTotal = selectedList.reduce((sum, si) => sum + si.item.price * si.qty, 0);
    const exchangeTotal = returnExchangeItems.reduce((sum, i) => sum + i.price * i.quantity, 0);
    const balance = returnedTotal - exchangeTotal;

    // 1. Restore stock for returned items — ajuste atômico por delta no
    // servidor (nunca escreve um valor absoluto calculado no cache local).
    const returnProductIds = new Set([
      ...selectedList.map(si => si.item.productId).filter(Boolean),
      ...returnExchangeItems.map(ei => ei.productId).filter(Boolean),
    ]);
    const stockChanges = Array.from(returnProductIds).map(productId => {
      const toReturn = selectedList.filter(si => si.item.productId === productId).reduce((s, si) => s + si.qty, 0);
      const toDeduct = returnExchangeItems.filter(ei => ei.productId === productId).reduce((s, ei) => s + ei.quantity, 0);
      return { productId: productId as string, delta: toReturn - toDeduct, type: 'return' as const, referenceId: returnSale.id };
    }).filter(c => c.delta !== 0);

    if (stockChanges.length > 0) {
      const stockResult = await adjustProductStock(stockChanges, getCurrentRegister()?.id);
      if (!stockResult.ok) {
        toast.error(stockResult.error || 'Erro ao ajustar estoque da devolução.');
        return;
      }
      setProducts(getProducts());
    }

    // 2. Cash flow
    if (returnResolution !== 'credit') {
      const activeRegister = getCurrentRegister();
      if (activeRegister) {
        const cashFlow = getCashFlow();
        const entries: CashFlow[] = [];
        if (returnResolution === 'refund') {
          entries.push({
            id: generateId(),
            type: 'out',
            amount: returnedTotal,
            description: `Devolução Venda #${returnSale.id.slice(-6)} (${returnRefundMethod})`,
            date: new Date().toISOString(),
            registerId: activeRegister.id,
          });
        } else if (returnResolution === 'exchange' && balance !== 0) {
          entries.push({
            id: generateId(),
            type: balance > 0 ? 'out' : 'in',
            amount: Math.abs(balance),
            description: `Troca Venda #${returnSale.id.slice(-6)} - ${balance > 0 ? 'diferença devolvida' : 'diferença cobrada'}`,
            date: new Date().toISOString(),
            registerId: activeRegister.id,
          });
        }
        if (entries.length > 0) await saveCashFlow([...entries, ...cashFlow]);
      }
    }

    // 3. Save return record
    const returnRecord: ProductReturn = {
      id: generateId(),
      date: new Date().toISOString(),
      originalSaleId: returnSale.id,
      customerId: returnSale.customerId,
      customerName: returnSale.customerName || getCustomerName(returnSale),
      returnItems: selectedList.map(si => ({
        productId: si.item.productId,
        name: si.item.name,
        quantity: si.qty,
        price: si.item.price,
        reason: si.reason || undefined,
      })),
      exchangeItems: returnExchangeItems,
      returnedTotal,
      exchangeTotal,
      balance,
      resolution: returnResolution,
      refundMethod: returnResolution === 'refund' ? returnRefundMethod : undefined,
      registerId: getCurrentRegister()?.id,
    };
    // Aborta o restante do fluxo (crédito, impressão) se a devolução não foi
    // realmente salva — antes, uma falha aqui era engolida silenciosamente:
    // o recibo saía impresso e o cliente era creditado mesmo sem nenhum
    // registro da devolução no banco.
    const returnSaved = await saveReturn(returnRecord);
    if (!returnSaved) {
      toast.error('Erro ao salvar a devolução. Verifique sua conexão e tente novamente.');
      return;
    }

    // 3b. Increment customer credit when resolution is 'credit' — delta
    // atômico no servidor, nunca cálculo absoluto a partir do cache local.
    if (returnResolution === 'credit' && returnSale?.customerId) {
      const creditResult = await adjustCustomerCredit(returnSale.customerId, returnedTotal);
      if (!creditResult.ok) {
        toast.error(creditResult.error || 'Devolução salva, mas houve erro ao creditar o cliente.');
      }
      setCustomers(getCustomers());
    }

    // 4. Print
    const settings = getCompanySettings();
    printReturnReceipt({
      companyName: settings.name || 'GELADÃO SUL',
      returnId: returnRecord.id.slice(-8),
      date: new Date().toLocaleDateString('pt-BR') + ' ' + new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }),
      originalSaleId: returnSale.id,
      customerName: returnRecord.customerName,
      returnItems: returnRecord.returnItems,
      exchangeItems: returnExchangeItems.map(i => ({ name: i.name, quantity: i.quantity, price: i.price })),
      returnedTotal,
      exchangeTotal,
      balance,
      resolution: returnResolution,
      refundMethod: returnRefundMethod,
    });

    // 5. Reset
    setReturnSale(null);
    setReturnStep(1);
    setReturnSelections({});
    setReturnResolution(null);
    setReturnRefundMethod('Dinheiro');
    setReturnExchangeItems([]);
  };

  const filteredSales = useMemo(() => sales.filter(sale => {
    if (selectedDate) {
      const saleDate = toLocalDateStr(new Date(sale.date));
      if (saleDate !== selectedDate) return false;
    }
    const customerName = getCustomerName(sale).toLowerCase();
    const searchLower = search.toLowerCase();
    return (
      !searchLower ||
      customerName.includes(searchLower) ||
      sale.paymentMethod.toLowerCase().includes(searchLower) ||
      new Date(sale.date).toLocaleDateString('pt-BR').includes(searchLower) ||
      sale.items.some(rawItem => {
        const item = resolveItemData(rawItem);
        return (item.name || '').toLowerCase().includes(searchLower) || String(item.code ?? '').includes(searchLower);
      })
    );
  }), [sales, selectedDate, search, products]);

  useEffect(() => {
    setVisibleCount(SALES_PAGE_SIZE);
  }, [search, selectedDate, sales.length]);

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

  return (
    <div className="space-y-6 animate-in fade-in duration-500 pb-safe">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h2 className="text-3xl font-bold text-mr-red flex items-center gap-3">
            <Receipt className="w-8 h-8" />
            Vendas Realizadas
          </h2>
          <p className="text-gray-500 text-sm mt-1">Historico completo de todas as vendas do sistema.</p>
        </div>
      </div>

      {!dataLoading && salesWindowDays > 0 && salesWindowDays < 90 && (
        <div className="flex items-center justify-between rounded-xl border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-800">
          <span>Mostrando os últimos {salesWindowDays} dias. Vendas mais antigas não estão incluídas.</span>
          <Button
            variant="outline"
            size="sm"
            disabled={loadingFull}
            onClick={async () => {
              setLoadingFull(true);
              await loadFullSalesHistory();
              setSalesWindowDays(getSalesWindowDays());
              setLoadingFull(false);
            }}
            className="border-amber-300 text-amber-800 hover:bg-amber-100 h-7 text-xs ml-4 shrink-0"
          >
            {loadingFull ? 'Carregando...' : 'Ver 90 dias'}
          </Button>
        </div>
      )}

      <Card className="border-0 shadow-sm rounded-2xl overflow-hidden bg-white">
        <div className="p-4 border-b border-gray-100 bg-gray-50/50">
          <div className="flex flex-col sm:flex-row gap-3 items-start sm:items-center">
            <div className="relative w-full sm:flex-1 sm:max-w-md">
              <Search className="absolute left-4 top-1/2 -translate-y-1/2 h-5 w-5 text-gray-400" />
              <Input
                placeholder="Buscar por cliente, produto ou pagamento..."
                className="pl-12 h-12 rounded-xl border-gray-200 bg-white shadow-sm focus-visible:ring-mr-red"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <button
                onClick={() => setSelectedDate(todayStr())}
                className={`h-12 px-4 rounded-xl border font-semibold text-sm transition-all ${selectedDate === todayStr() ? 'bg-mr-red border-mr-red text-white' : 'bg-white border-gray-200 text-gray-600 hover:border-mr-red hover:text-mr-red'}`}
              >
                Hoje
              </button>
              <button
                onClick={() => { const d = new Date(); d.setDate(d.getDate() - 1); setSelectedDate(toLocalDateStr(d)); }}
                className={`h-12 px-4 rounded-xl border font-semibold text-sm transition-all ${selectedDate === (() => { const d = new Date(); d.setDate(d.getDate() - 1); return toLocalDateStr(d); })() ? 'bg-mr-red border-mr-red text-white' : 'bg-white border-gray-200 text-gray-600 hover:border-mr-red hover:text-mr-red'}`}
              >
                Ontem
              </button>
              <input
                type="date"
                value={selectedDate}
                onChange={e => setSelectedDate(e.target.value)}
                className="h-12 px-3 rounded-xl border border-gray-200 bg-white text-sm text-gray-700 shadow-sm focus:outline-none focus:ring-2 focus:ring-mr-red"
              />
              {selectedDate && (
                <button
                  onClick={() => setSelectedDate('')}
                  className="h-12 px-3 rounded-xl border border-gray-200 bg-white text-gray-500 hover:text-mr-red hover:border-mr-red text-sm font-semibold transition-all"
                  title="Ver todos"
                >
                  Todos
                </button>
              )}
            </div>
            <div className="text-sm text-gray-500 sm:ml-auto">
              Mostrando {visibleSales.length} de {filteredSales.length} vendas
            </div>
          </div>
        </div>
        
        {/* Mobile cards */}
        <div className="sm:hidden divide-y divide-gray-100">
          {visibleSales.map((sale, index) => (
            <motion.div key={sale.id} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: index * 0.04 }} className="p-4 space-y-2">
              <div className="flex items-start justify-between">
                <div>
                  <p className="font-semibold text-gray-900">{getCustomerName(sale)}</p>
                  <p className="text-xs text-gray-500 mt-0.5">{new Date(sale.date).toLocaleString('pt-BR')}</p>
                </div>
                <span className="font-bold text-mr-red text-base">{formatCurrency(sale.total)}</span>
              </div>
              <div className="flex flex-wrap gap-1">
                {sale.items.map((rawItem, idx) => { const item = resolveItemData(rawItem); return <span key={idx} className="text-xs bg-gray-100 text-gray-700 px-2 py-0.5 rounded-full">{item.quantity}x {item.name}</span>; })}
              </div>
              <div className="flex items-center justify-between pt-1">
                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-gray-100 text-gray-800">{sale.paymentMethod}</span>
                <div className="flex gap-1.5">
                  <Button variant="outline" size="icon" className="h-8 w-8 text-blue-600 hover:bg-blue-50 border-blue-200" onClick={() => setSelectedSale(sale)}><Eye className="h-4 w-4" /></Button>
                  <Button variant="outline" size="icon" className="h-8 w-8 text-gray-600 hover:bg-gray-100 border-gray-200" onClick={() => { setPrintSale(sale); setTimeout(() => { printReceipt('printable-receipt'); setTimeout(() => setPrintSale(null), 1000); }, 200); }}><Printer className="h-4 w-4" /></Button>
                  <Button variant="outline" size="icon" className="h-8 w-8 text-amber-600 hover:bg-amber-50 border-amber-200" onClick={() => { const d = JSON.parse(JSON.stringify(sale)); setPendingAuthAction({ type: 'edit', sale: d }); }}><Edit2 className="h-4 w-4" /></Button>
                  <Button variant="outline" size="icon" className="h-8 w-8 text-green-600 hover:bg-green-50 border-green-200" onClick={() => setPendingAuthAction({ type: 'pdv-trade', sale })} title="Abrir no PDV para Troca"><ArrowLeftRight className="h-4 w-4" /></Button>
                  <Button variant="outline" size="icon" className="h-8 w-8 text-red-600 hover:bg-red-50 border-red-200" onClick={() => setPendingAuthAction({ type: 'delete', sale })}><Trash2 className="h-4 w-4" /></Button>
                </div>
              </div>
            </motion.div>
          ))}
          {dataLoading && filteredSales.length === 0 && <div className="py-16 text-center text-gray-400"><p>Carregando vendas...</p></div>}
          {!dataLoading && filteredSales.length === 0 && <div className="py-16 text-center text-gray-400"><p>Nenhuma venda encontrada.</p></div>}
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
          <table className="w-full text-sm text-left">
            <thead className="text-xs text-gray-500 uppercase bg-gray-50/80 border-b border-gray-100">
              <tr>
                <th className="px-6 py-4 font-semibold">Data/Hora</th>
                <th className="px-6 py-4 font-semibold">Cliente</th>
                <th className="px-6 py-4 font-semibold">Itens</th>
                <th className="px-6 py-4 font-semibold">Pagamento</th>
                <th className="px-6 py-4 font-semibold text-right">Total</th>
                <th className="px-6 py-4 font-semibold text-center">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50">
              {visibleSales.map((sale, index) => (
                <motion.tr
                  key={sale.id}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: index * 0.05 }}
                  className={`transition-colors ${sale.status === 'cancelled' ? 'bg-red-50/40 opacity-70' : 'hover:bg-gray-50/50'}`}
                >
                  <td className="px-6 py-4">
                    <div className="flex items-center gap-2 text-gray-600">
                      <Calendar className="w-4 h-4" />
                      <span>{new Date(sale.date).toLocaleString('pt-BR')}</span>
                    </div>
                  </td>
                  <td className="px-6 py-4">
                    <div className="flex items-center gap-2">
                      <UserIcon className="w-4 h-4 text-gray-400" />
                      <span className="font-medium text-gray-900">{getCustomerName(sale)}</span>
                    </div>
                  </td>
                  <td className="px-6 py-4">
                    <div className="flex flex-col gap-1">
                      {sale.items.map((rawItem, idx) => {
                        const item = resolveItemData(rawItem);
                        return (
                          <div key={idx} className="text-gray-600 text-xs">
                            {item.quantity}x {formatProductDisplay(item.name, item.unit, item.boxQuantity)}
                          </div>
                        );
                      })}
                      {sale.deliveryFee ? (
                        <div className="text-gray-500 text-xs mt-1 pt-1 border-t border-gray-100">
                          Taxa de Entrega: {formatCurrency(sale.deliveryFee)}
                        </div>
                      ) : null}
                    </div>
                  </td>
                  <td className="px-6 py-4">
                    <div className="flex items-center gap-2 flex-wrap">
                      {sale.status === 'cancelled' ? (
                        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold bg-red-100 text-red-700 border border-red-200">
                          CANCELADA
                        </span>
                      ) : (
                        <>
                          <CreditCard className="w-4 h-4 text-gray-400" />
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-gray-100 text-gray-800">
                            {sale.paymentMethod}
                          </span>
                        </>
                      )}
                    </div>
                  </td>
                  <td className="px-6 py-4 text-right">
                    <span className={`font-bold ${sale.status === 'cancelled' ? 'text-red-400 line-through' : 'text-mr-red'}`}>{formatCurrency(sale.total)}</span>
                  </td>
                  <td className="px-6 py-4 text-center">
                    <div className="flex items-center justify-center gap-2">
                      <Button
                        variant="outline"
                        size="icon"
                        className="h-8 w-8 text-blue-600 hover:text-blue-700 hover:bg-blue-50 border-blue-200"
                        onClick={() => setSelectedSale(sale)}
                        title="Ver Venda"
                      >
                        <Eye className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="outline"
                        size="icon"
                        className="h-8 w-8 text-gray-600 hover:text-gray-900 hover:bg-gray-100 border-gray-200"
                        onClick={() => {
                          setPrintSale(sale);
                          setTimeout(() => { printReceipt('printable-receipt'); setTimeout(() => setPrintSale(null), 1000); }, 200);
                        }}
                        title="Imprimir Recibo"
                      >
                        <Printer className="h-4 w-4" />
                      </Button>
                      {sale.status !== 'cancelled' && (<>
                      <Button
                        variant="outline"
                        size="icon"
                        className="h-8 w-8 text-amber-600 hover:text-amber-700 hover:bg-amber-50 border-amber-200"
                        onClick={() => {
                          const deepCopy = JSON.parse(JSON.stringify(sale));
                          setPendingAuthAction({ type: 'edit', sale: deepCopy });
                        }}
                        title="Editar Itens"
                      >
                        <Edit2 className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="outline"
                        size="icon"
                        className="h-8 w-8 text-green-600 hover:text-green-700 hover:bg-green-50 border-green-200"
                        onClick={() => setPendingAuthAction({ type: 'pdv-trade', sale })}
                        title="Abrir no PDV para Troca"
                      >
                        <ArrowLeftRight className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="outline"
                        size="icon"
                        className="h-8 w-8 text-red-600 hover:text-red-700 hover:bg-red-50 border-red-200"
                        onClick={() => {
                          setPendingAuthAction({ type: 'delete', sale });
                        }}
                        title="Cancelar Venda"
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                      </>)}
                    </div>
                  </td>
                </motion.tr>
              ))}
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
                    <Receipt className="w-12 h-12 mx-auto mb-3 text-mr-red opacity-50" />
                    <p className="text-lg">Nenhuma venda encontrada.</p>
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
      </Card>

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
                        <span className="text-purple-600 font-semibold">Taxa {selectedSale.paymentMethod}</span>
                        <span className="text-purple-600 font-bold">+{formatCurrency((selectedSale as any).cardFee)}</span>
                      </div>
                    ) : null}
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
                <span className="w-[15%]">CÓD</span>
                <span className="w-[38%]">DESCRIÇÃO</span>
                <span className="w-[12%] text-center">QT</span>
                <span className="w-[15%] text-right">UN</span>
                <span className="w-[20%] text-right">TOTAL</span>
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
                    <span className="w-[15%] break-all pr-1">{item.code ?? '---'}</span>
                    <span className="w-[38%] uppercase break-words pr-1">{formatProductDisplay(item.name, item.unit, item.boxQuantity)}</span>
                    <span className="w-[12%] text-center">{getDisplayQuantity(item.quantity, item.boxQuantity, item.isBox)}</span>
                    <span className="w-[15%] text-right">{getDisplayPrice(Number(item.price), item.quantity, item.boxQuantity, item.isBox).toFixed(2)}</span>
                    <span className="w-[20%] text-right font-black">{(Number(item.price) * item.quantity).toFixed(2)}</span>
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
              <div className="flex justify-between font-black text-[14px] mt-1">
                <span>TOTAL GERAL:</span>
                <span>{formatCurrency(receiptSale.total)}</span>
              </div>

              <div className="mt-1 pt-1 border-t border-dashed border-black text-[11px] font-bold">
                {receiptSale.splitAmount1 != null && receiptSale.splitAmount2 != null ? (() => {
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

            <div className="flex justify-center mt-3">
              <div style={{ transform: 'rotate(-22deg)', border: '3px solid black', borderRadius: '4px', padding: '2px 10px', display: 'inline-block', opacity: 0.75 }}>
                <div style={{ fontSize: '26px', fontWeight: '900', letterSpacing: '6px', lineHeight: 1.1 }}>PAGO</div>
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
              if (e.target === e.currentTarget) {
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
                <button onClick={() => { setShowEditModal(false); setEditingSale(null); setEditSearch(''); }} className="text-gray-400 hover:text-gray-600">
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
                        .filter(p => p.name.toLowerCase().includes(editSearch.toLowerCase()) || p.code?.toString() === editSearch)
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
                  onClick={() => { setShowEditModal(false); setEditingSale(null); }}
                >
                  Cancelar
                </Button>
                <Button 
                  className="flex-1 h-12 bg-mr-red hover:bg-mr-red-dark text-white" 
                  onClick={async () => {
                    if (!editingSale || !originalSale) return;

                    // 1. Ajuste atômico de estoque por delta — devolve as quantidades
                    // originais e desconta as novas, somadas por produto, aplicadas
                    // sobre o estoque real do banco (não sobre o cache local).
                    const editDeltaMap = new Map<string, number>();
                    originalSale.items.forEach(item => {
                      if (!item.productId) return;
                      editDeltaMap.set(item.productId, (editDeltaMap.get(item.productId) || 0) + Number(item.quantity));
                    });
                    editingSale.items.forEach(item => {
                      if (!item.productId) return;
                      editDeltaMap.set(item.productId, (editDeltaMap.get(item.productId) || 0) - Number(item.quantity));
                    });
                    const editStockChanges = Array.from(editDeltaMap.entries())
                      .filter(([, delta]) => delta !== 0)
                      .map(([productId, delta]) => ({ productId, delta, type: 'edit_sale' as const, referenceId: editingSale.id }));

                    if (editStockChanges.length > 0) {
                      const stockResult = await adjustProductStock(editStockChanges, getCurrentRegister()?.id);
                      if (!stockResult.ok) {
                        toast.error(stockResult.error || 'Erro ao ajustar estoque da venda.');
                        return;
                      }
                      setProducts(getProducts());
                    }

                    // 2. Handle Cash Flow difference
                    const difference = editingSale.total - originalSale.total;
                    if (difference !== 0 && editingSale.paymentMethod !== 'Pagar Depois') {
                      const activeRegister = getCurrentRegister();
                      if (activeRegister) {
                        const cashFlow = getCashFlow();
                        const entry: CashFlow = {
                          id: generateId(),
                          type: difference > 0 ? 'in' : 'out',
                          amount: Math.abs(difference),
                          description: `Ajuste Venda ${editingSale.id.slice(-6)} (${difference > 0 ? 'Adição' : 'Troca/Remoção'})`,
                          date: new Date().toISOString(),
                          registerId: activeRegister.id
                        };
                        await saveCashFlow([entry, ...cashFlow]);
                      }
                    }

                    // 3. Se a venda editada não tiver mais itens, vamos excluí-la completamente
                    if (editingSale.items.length === 0) {
                      const success = await deleteSale(editingSale.id);
                      if (success) {
                        setSales(prev => prev.filter(s => s.id !== editingSale.id));
                        toast.success("Venda estornada (removida) com sucesso!");
                      } else {
                        toast.error("Erro ao excluir venda no servidor. Verifique sua conexão.");
                        return; // Não fecha o modal para o usuário tentar novamente
                      }
                    } else {
                      setSales(prev => prev.map(s => s.id === editingSale.id ? editingSale : s));
                      // await the saveSale operation so we know it finished syncing
                      await saveSale(editingSale);
                    }

                    setShowEditModal(false);
                    setEditingSale(null);
                    setOriginalSale(null);
                  }}
                >
                  <Check className="h-4 w-4 mr-2" />
                  Salvar Alterações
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
            onClick={e => { if (e.target === e.currentTarget) setReturnSale(null); }}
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
                <button onClick={() => setReturnSale(null)} className="text-gray-400 hover:text-gray-600"><X className="w-6 h-6" /></button>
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
                                .filter(p => p.name.toLowerCase().includes(returnExchangeSearch.toLowerCase()))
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
                    <Button variant="outline" className="flex-1" onClick={() => setReturnStep(2)}>← Voltar</Button>
                    <Button className="flex-1 bg-mr-red hover:bg-mr-red-dark text-white" onClick={handleConfirmReturn}>
                      <Printer className="w-4 h-4 mr-2" />
                      Confirmar e Imprimir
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
        onSuccess={() => {
          if (!pendingAuthAction) return;
          if (pendingAuthAction.type === 'edit') {
            setEditingSale(pendingAuthAction.sale);
            setOriginalSale(JSON.parse(JSON.stringify(pendingAuthAction.sale)));
            setShowEditModal(true);
          } else if (pendingAuthAction.type === 'delete') {
            handleDeleteSale(pendingAuthAction.sale);
          } else if (pendingAuthAction.type === 'return') {
            openReturnModal(pendingAuthAction.sale);
          } else if (pendingAuthAction.type === 'pdv-trade') {
            navigate('/painel/pdv', { state: { tradeFromSale: pendingAuthAction.sale } });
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
