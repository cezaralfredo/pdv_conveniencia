import React, { useState, useEffect, useMemo, useRef } from 'react';
import { getCashFlow, createManualCashEntry, CashFlow, getRegisters, saveRegisters, CashRegister, getCurrentRegister, getSales, Sale, getProducts, Product, getCompanySettings, CompanySettings, getCurrentUser, isManagerialRole as checkManagerialRole, getOrders, apiFetch, loadHistoricalData, isCashFlowDataLoaded, isSalesLoaded, voidCashFlowEntry } from '@/store/data';
import { useDataSync } from '@/hooks/useDataSync';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Plus, Minus, DollarSign, TrendingUp, TrendingDown, Clock, ArrowRightLeft, Lock, Unlock, AlertCircle, Printer, CheckCircle2, X, FileText, Trash2, CreditCard, Ban, ChevronDown, Eye, Users } from 'lucide-react';
import { format } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { motion, AnimatePresence } from 'motion/react';
import { formatCurrency, parseCurrency, formatCurrencyInput, generateId, filterSalesForRegister } from '@/lib/utils';
import { printReceipt } from '@/lib/print';
import { AdminAuthModal } from '@/components/AdminAuthModal';
import { toast } from 'sonner';

// #region debug-point cashier-refresh-slow
const reportCashierRefreshDebug = (hypothesisId: 'A' | 'B' | 'C' | 'D' | 'E', msg: string, data: Record<string, unknown> = {}) => {
  if (typeof window === 'undefined' || typeof fetch === 'undefined') return;
  const hostname = window.location.hostname;
  const isLocalDebugHost = hostname === 'localhost' || hostname === '127.0.0.1';
  if (!isLocalDebugHost) return;
  fetch('http://127.0.0.1:7777/event', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sessionId: 'cashier-refresh-slow',
      runId: 'pre-fix-frontend',
      hypothesisId,
      location: 'src/pages/Cashier.tsx',
      msg: `[DEBUG] ${msg}`,
      data,
      ts: Date.now(),
    }),
  }).catch(() => {});
};
// #endregion


export default function Cashier() {
  const [cashFlow, setCashFlow] = useState<CashFlow[]>([]);
  const [registers, setRegisters] = useState<CashRegister[]>([]);
  const [currentRegister, setCurrentRegister] = useState<CashRegister | null>(null);
  const [sales, setSales] = useState<Sale[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [companySettings, setCompanySettings] = useState<CompanySettings | null>(null);
  
  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState('');
  const [type, setType] = useState<'in' | 'out'>('in');
  // cashType: 'cash' = dinheiro físico (afeta gaveta), 'pix'/'debit'/'credit' = digital (não afeta gaveta)
  const [entryCashType, setEntryCashType] = useState<'cash' | 'pix' | 'debit' | 'credit' | 'other'>('cash');
  
  const [openingBalance, setOpeningBalance] = useState('');
  const [isClosing, setIsClosing] = useState(false);
  const [isSubmittingClose, setIsSubmittingClose] = useState(false);
  const [showPrintMenu, setShowPrintMenu] = useState(false);
  const [showSalesList, setShowSalesList] = useState(false);
  const [printingSale, setPrintingSale] = useState<Sale | null>(null);
  const [showClosedReceipt, setShowClosedReceipt] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [lastClosedData, setLastClosedData] = useState<any>(null);
  const [lastClosedSales, setLastClosedSales] = useState<Sale[]>([]);
  const [pendingManagerAuth, setPendingManagerAuth] = useState(false);
  const [registerPendingClosure, setRegisterPendingClosure] = useState<CashRegister | null>(null);
  const [pendingClearHistoryAuth, setPendingClearHistoryAuth] = useState(false);
  const [pendingCashEntryAuth, setPendingCashEntryAuth] = useState(false);
  const [viewingRegister, setViewingRegister] = useState<CashRegister | null>(null);
  const isClosingRef = useRef(false); // prevents sync from re-opening after close
  // Contagem física de dinheiro informada pelo operador no fechamento
  const [countedCash, setCountedCash] = useState<string>('');
  const [dataLoading, setDataLoading] = useState(() => !isCashFlowDataLoaded());

  const hydrateCashierStateFromStore = () => {
    setCashFlow(getCashFlow());
    setRegisters(getRegisters());
    setCurrentRegister(getCurrentRegister());
    setSales(getSales());
    setProducts(getProducts());
    setCompanySettings(getCompanySettings());
  };

  useEffect(() => {
    const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    void reportCashierRefreshDebug('A', 'cashier bootstrap start', {
      cashflowLoaded: isCashFlowDataLoaded(),
      salesLoaded: isSalesLoaded(),
      currentRegisterId: getCurrentRegister()?.id || null,
    });
    void loadHistoricalData(['cashflow'])
      .then(() => {
        hydrateCashierStateFromStore();
        void reportCashierRefreshDebug('B', 'cashier bootstrap finished', {
          durationMs: Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt),
          cashflowCount: getCashFlow().length,
          registersCount: getRegisters().length,
          salesCount: getSales().length,
          ordersCount: getOrders().length,
        });
      })
      .catch((error) => {
        hydrateCashierStateFromStore();
        void reportCashierRefreshDebug('E', 'cashier bootstrap failed', {
          durationMs: Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt),
          message: error instanceof Error ? error.message : String(error),
          cashflowCount: getCashFlow().length,
          registersCount: getRegisters().length,
        });
      })
      .finally(() => setDataLoading(false));
    hydrateCashierStateFromStore();
  }, []);

  const ensureCashierSalesLoaded = async () => {
    if (isSalesLoaded()) return;
    setDataLoading(true);
    try {
      await loadHistoricalData(['sales', 'orders']);
    } finally {
      hydrateCashierStateFromStore();
      setDataLoading(false);
    }
  };

  useEffect(() => {
    if (!showSalesList) return;
    void ensureCashierSalesLoaded();
  }, [showSalesList]);

  const currentUser = getCurrentUser();
  const isManagerialUser = checkManagerialRole(currentUser?.roleId || '');

  const visibleClosedRegisters = useMemo(() =>
    registers
      .filter(r => r.status === 'closed')
      .filter(r => {
        if (isManagerialUser) return true;
        if (!r.operatorId) return true;
        return r.operatorId === currentUser?.id;
      })
      .sort((a, b) => new Date(b.openedAt).getTime() - new Date(a.openedAt).getTime()),
    [registers, isManagerialUser, currentUser?.id]
  );

  const otherOpenRegisters = useMemo(() =>
    isManagerialUser
      ? registers.filter(r => r.status === 'open' && r.id !== (getCurrentRegister()?.id))
      : [],
    [registers, isManagerialUser]
  );

  const syncEvents = useMemo(() => ['cashflowUpdated', 'registersUpdated', 'salesUpdated', 'productsUpdated', 'settingsUpdated', 'rolesUpdated'], []);
  useDataSync(syncEvents, () => {
    const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    setCashFlow(getCashFlow());
    setRegisters(getRegisters());
    // Don't re-open the register if we just closed it and the save is still propagating
    if (!isClosingRef.current) {
      setCurrentRegister(getCurrentRegister());
    }
    setSales(getSales());
    setProducts(getProducts());
    setCompanySettings(getCompanySettings());
    void reportCashierRefreshDebug('C', 'cashier sync callback', {
      durationMs: Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt),
      cashflowCount: getCashFlow().length,
      registersCount: getRegisters().length,
      salesCount: getSales().length,
    });
  });
  
  const resolveItemData = (item: any) => {
    const product = products.find(p => p.id === item.productId);
    const price = Number(item.price ?? item.unitPrice ?? product?.sellPrice ?? 0);
    return {
      ...item,
      id: item.id || `${item.productId}-${price}`,
      name: item.name || item.productName || product?.name || 'Produto Não Identificado',
      code: item.code ?? product?.code,
      price: price,
      quantity: Number(item.quantity || 1),
      unit: item.unit || product?.unit,
      boxQuantity: item.boxQuantity || product?.boxQuantity,
      isWholesale: item.isWholesale ?? (price !== product?.sellPrice),
      isBox: item.isBox ?? (item.boxQuantity > 1 && item.quantity % item.boxQuantity === 0 && price !== product?.sellPrice)
    };
  };

  const handleOpenRegister = (e: React.FormEvent) => {
    e.preventDefault();
    // Guard: impede dupla abertura (clique duplo ou abas simultâneas)
    if (currentRegister) return;
    const alreadyOpen = registers.find(r => r.status === 'open' && r.operatorId === currentUser?.id);
    if (alreadyOpen) {
      toast.error('Já existe um caixa aberto para este operador.');
      return;
    }
    const newRegister: CashRegister = {
      id: generateId(),
      openedAt: new Date().toISOString(),
      openingBalance: parseCurrency(openingBalance) || 0,
      status: 'open',
      operatorId: currentUser?.id,
      operatorName: currentUser?.name || currentUser?.username,
    };

    const newRegisters = [...registers, newRegister];
    setRegisters(newRegisters);
    saveRegisters(newRegisters);
    setCurrentRegister(newRegister);
    setOpeningBalance('');
  };

  const requestCloseRegister = (register: CashRegister | null) => {
    if (!register) return;
    setRegisterPendingClosure(register);
    setPendingManagerAuth(true);
  };

  const handleConfirmClose = () => {
    requestCloseRegister(currentRegister);
  };

  const handleClearHistory = () => {
    if (!window.confirm('Tem certeza que deseja excluir TODOS os caixas finalizados? O caixa aberto no momento NÃO será fechado nem excluído.')) {
      return;
    }
    setPendingClearHistoryAuth(true);
  };

  const executeClearHistory = async () => {
    const closedRegisters = isManagerialUser
      ? registers.filter(r => r.status === 'closed')
      : registers.filter(r => r.status === 'closed' && (r.operatorId === currentUser?.id || !r.operatorId));
    const openRegisters = registers.filter(r => !closedRegisters.some(d => d.id === r.id));

    try {
      // Apagar no banco primeiro — só atualiza UI se tudo der certo
      await Promise.all(closedRegisters.map(r =>
        apiFetch(`/api/cashRegister/${r.id}`, { method: 'DELETE' })
      ));
      setRegisters(openRegisters);
      setShowHistory(false);
      saveRegisters(openRegisters);
    } catch (e) {
      console.error('Erro ao excluir caixas fechados', e);
      toast.error('Erro ao limpar histórico. Tente novamente.');
    }
  };

  // Regra compartilhada com o Dashboard (filterSalesForRegister em lib/utils)
  // — precisa ser a MESMA nos dois lugares, senão "Vendas Hoje" e o total do
  // caixa divergem quando há venda sem registerId gravado (troca de turno).
  const getSalesForRegister = (register: CashRegister | null): Sale[] =>
    filterSalesForRegister(sales, register);

  const affectsCashDrawer = (item: { paymentMethod?: string | null }) => {
    const pm = String(item.paymentMethod || '').trim();
    return pm === '' || pm === 'Dinheiro' || pm === 'Outros';
  };

  const handleCloseRegister = async (targetRegister: CashRegister | null = registerPendingClosure || currentRegister) => {
    if (!targetRegister || isClosingRef.current) return;
    isClosingRef.current = true; // bloquear antes de qualquer await para evitar dupla chamada
    setIsSubmittingClose(true);
    await ensureCashierSalesLoaded();

    const targetAllSales = getSalesForRegister(targetRegister);
    const capturedSales = targetAllSales.filter(s => (s as any).status !== 'cancelled');
    const targetFlow = cashFlow.filter(item => item.registerId === targetRegister.id);
    const targetManualIn = targetFlow
      .filter(i => i.type === 'in' && !i.description.startsWith('Venda ') && !(i as any).orderId && !i.description.startsWith('Troca -') && !i.description.startsWith('Ajuste Venda'))
      .reduce((acc, curr) => acc + curr.amount, 0);
    const targetOut = targetFlow
      .filter(i => i.type === 'out'
        && !i.description.startsWith('Estorno Venda')
        && !i.description.startsWith('Troca -'))
      .reduce((acc, curr) => acc + curr.amount, 0);
    const targetCashOut = targetFlow
      .filter(i => i.type === 'out'
        && affectsCashDrawer(i)
        && !i.description.startsWith('Estorno Venda')
        && !i.description.startsWith('Troca -'))
      .reduce((acc, curr) => acc + curr.amount, 0);
    const targetFin = calculateFinancials(capturedSales, targetFlow);
    const targetExpectedDinheiro = (targetRegister.openingBalance || 0) + (targetFin.dinheiro + targetManualIn) - targetCashOut;
    const countedCashValue = targetRegister.id === currentRegister?.id
      ? (parseCurrency(countedCash) || targetExpectedDinheiro)
      : targetExpectedDinheiro;
    const capturedRegister = targetRegister;

    try {
      const response = await apiFetch(`/api/cashRegister/${capturedRegister.id}/close`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          countedCash: countedCashValue,
          closedBy: currentUser?.username || currentUser?.name || 'desconhecido',
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        if (response.status === 409) {
          toast.error('Este caixa já foi fechado ou não está mais aberto.');
          setIsClosing(false);
          // Atualiza o estado local com os registros frescos do servidor
          try {
            const freshRes = await apiFetch('/api/cashRegister');
            if (freshRes.ok) {
              const freshRegisters: CashRegister[] = await freshRes.json();
              saveRegisters(freshRegisters);
              hydrateCashierStateFromStore();
            }
          } catch {}
        } else {
          toast.error(data?.error || 'Erro ao fechar o caixa. Tente novamente.');
        }
        return;
      }

      const closedRegister = data.register || {
        ...capturedRegister,
        status: 'closed',
        closedAt: data?.closingSnapshot?.closedAt || new Date().toISOString(),
        closingSnapshot: data?.closingSnapshot,
      };
      const nextRegisters = registers.map(r => r.id === closedRegister.id ? closedRegister : r);
      setRegisters(nextRegisters);
      saveRegisters(nextRegisters);

      const snap = data.closingSnapshot;
      const byPM = snap?.byPaymentMethod ?? {};
      const receiptData = {
        openedAt: capturedRegister.openedAt,
        closedAt: snap?.closedAt ?? new Date().toISOString(),
        operatorName: capturedRegister.operatorName || null,
        openingBalance: snap?.openingBalance ?? 0,
        totalInCash: snap?.expectedCash ?? 0,
        totalPix: byPM.pix ?? 0,
        totalCard: byPM.cartaoTotal ?? 0,
        totalDebito: byPM.debito ?? 0,
        totalCredito: byPM.credito ?? 0,
        totalParcelado: byPM.parcelado ?? 0,
        totalCardFees: snap?.totalCardFees ?? 0,
        totalPagarDepois: byPM.pagarDepois ?? 0,
        totalVarejo: snap?.totalVarejo ?? 0,
        totalAtacado: snap?.totalAtacado ?? 0,
        totalFardo: 0,
        profitVarejo: snap?.profitVarejo ?? 0,
        profitAtacado: snap?.profitAtacado ?? 0,
        profitFardo: 0,
        totalIn: snap?.totalIn ?? 0,
        totalOut: snap?.totalOut ?? 0,
        netTotal: snap?.netTotal ?? 0,
      };

      setLastClosedData(receiptData);
      setLastClosedSales(capturedSales);

      // Fechar o caixa NÃO mexe em pedidos pendentes — eles continuam na
      // fila de Pedidos para serem retomados por qualquer operador depois.
      // Antes, isso apagava automaticamente todo pedido pendente do
      // operador (mesmo pedidos de semanas atrás, sem relação com este
      // caixa) só por compartilhar o operatorId, causando perda de pedidos
      // reais de clientes sem nenhuma ação explícita do usuário.

      if (currentRegister?.id === closedRegister.id) {
        setCurrentRegister(null);
      }
      setIsClosing(false);
      setViewingRegister(prev => prev?.id === closedRegister.id ? null : prev);
      setRegisterPendingClosure(null);
      setShowClosedReceipt(true);

      setTimeout(() => {
        printReceipt('cashier-closure-receipt');
        setTimeout(() => { printReceipt('cashier-sales-report'); }, 1000);
      }, 500);
    } catch (err: any) {
      toast.error(err?.message || 'Erro ao fechar o caixa. Verifique a conexão e tente novamente.');
    } finally {
      setRegisterPendingClosure(null);
      isClosingRef.current = false;
      setIsSubmittingClose(false);
    }
  };

  const handleAddEntry = (e: React.FormEvent) => {
    e.preventDefault();
    if (!description || !amount || !currentRegister) return;
    // Entrada/saída manual de caixa (reforço, retirada, sangria) é uma
    // operação sensível — exige senha gerencial/admin, assim como fechar
    // caixa e zerar histórico. Antes disso, qualquer operador registrava
    // lançamentos manuais sem nenhuma confirmação.
    setPendingCashEntryAuth(true);
  };

  const executeAddEntry = async (managerApprovalToken?: string) => {
    if (!description || !amount || !currentRegister) return;

    const _pmMap: Record<string, string> = { cash: 'Dinheiro', pix: 'Pix', debit: 'Débito', credit: 'Crédito', other: 'Outros' };
    const newEntry: CashFlow = {
      id: generateId(),
      type,
      amount: parseCurrency(amount),
      description,
      date: new Date().toISOString(),
      registerId: currentRegister.id,
      paymentMethod: _pmMap[entryCashType] ?? 'Dinheiro',
    } as CashFlow;

    // Servidor confere a aprovação do gerente e grava (/api/cashFlow/manual) —
    // só entra na tela depois de confirmado.
    const result = await createManualCashEntry(newEntry, managerApprovalToken);
    if (!result.ok) {
      toast.error(result.error || 'Não foi possível registrar o lançamento.');
      return;
    }
    setCashFlow(getCashFlow());
    setDescription('');
    setAmount('');
    setEntryCashType('cash');
  };

  const productMap = useMemo(() => new Map(products.map(p => [p.id, p])), [products]);

  const salesByRegisterId = useMemo(() => {
    const m = new Map<string, Sale[]>();
    for (const s of sales) {
      const rid = (s as any).registerId;
      if (!rid) continue;
      const arr = m.get(rid);
      if (arr) arr.push(s); else m.set(rid, [s]);
    }
    return m;
  }, [sales]);

  // Filter sales for the current register (by registerId, fallback to date + operatorId)
  const allCurrentRegisterSales = useMemo(() => getSalesForRegister(currentRegister), [sales, currentRegister]);
  const cancelledRegisterSales = useMemo(() => allCurrentRegisterSales.filter(s => (s as any).status === 'cancelled'), [allCurrentRegisterSales]);
  const currentRegisterSales = useMemo(() => allCurrentRegisterSales.filter(s => (s as any).status !== 'cancelled'), [allCurrentRegisterSales]);

  // Only show flow for the current open register
  const currentFlow = useMemo(() => cashFlow.filter(item =>
    currentRegister && item.registerId === currentRegister.id
  ), [cashFlow, currentRegister]);

  // IDs de entradas de venda que correspondem a vendas canceladas (cruzamento por valor + forma de pagamento)
  const cancelledFlowIds = useMemo(() => {
    const result = new Set<string>();
    if (cancelledRegisterSales.length === 0) return result;
    const counts = new Map<string, number>();
    for (const s of cancelledRegisterSales) {
      const key = `${s.total}-${s.paymentMethod ?? ''}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const vendaFlows = currentFlow
      .filter(f => f.type === 'in' && f.description.startsWith('Venda'))
      .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
    for (const flow of vendaFlows) {
      const key = `${flow.amount}-${flow.paymentMethod ?? ''}`;
      const n = counts.get(key) ?? 0;
      if (n > 0) {
        result.add(flow.id);
        counts.set(key, n - 1);
      }
    }
    return result;
  }, [currentFlow, cancelledRegisterSales]);

  // Manual cashFlow entries (not auto-generated sale entries, not order payments)
  // --- Start Helper for Calculation ---
  const calculateFinancials = (salesList: any[], flowsList: any[]) => {
    let pix = 0; let cartao = 0; let debito = 0; let credito = 0; let parcelado = 0; let dinheiro = 0; let pagarDepois = 0; let cardFees = 0;
    
    // Order Payments in Flows — usa TODOS os lançamentos (inclusive
    // estornados) pro detalhamento por forma de pagamento: o dinheiro/pix
    // foi recebido de verdade e continua na gaveta, mesmo que o lançamento
    // tenha sido estornado depois (pra não duplicar no total geral — ver
    // orderPaymentsTotal abaixo, que exclui os estornados).
    const orderFlows = flowsList.filter(f => f.type === 'in' && (f as any).orderId);
    orderFlows.forEach(i => {
      const pm = (i as any).paymentMethod;
      const amt = Number(i.amount) || 0;
      if (pm === 'Pix') pix += amt;
      else if (pm === 'Débito') { cartao += amt; debito += amt; }
      else if (pm === 'Crédito') { cartao += amt; credito += amt; }
      else if (pm === 'Crédito Parcelado') { cartao += amt; parcelado += amt; }
      else if (pm === 'Cartão') { cartao += amt; }
      else if (pm === 'Pagar Depois') { pagarDepois += amt; } 
      else dinheiro += amt; 
    });

    // Sales Payments
    // A taxa de cartão (repassada ao cliente) NÃO entra no caixa: ela vai para a
    // operadora do cartão. Cada forma de cartão conta o valor da venda (líquido),
    // subtraindo a taxa da parte no cartão. Ex.: cobrado 50,40 no débito, taxa
    // 0,45 → caixa conta 49,95.
    const isCardM = (m: string) => m === 'Débito' || m === 'Crédito' || m === 'Crédito Parcelado' || m === 'Cartão';
    salesList.forEach(s => {
      const pm = (s as any).paymentMethod;
      const total = Number(s.total) || 0;
      const fee = Number((s as any).cardFee) || 0;
      cardFees += fee;

      if (pm.includes(' + ')) {
        // Pagamento dividido: distribuir pelos valores reais de cada método,
        // descontando a taxa proporcionalmente das partes no cartão
        const methods = pm.split(' + ');
        const amounts = [Number((s as any).splitAmount1) || 0, Number((s as any).splitAmount2) || 0];
        const cardCharged = methods.reduce((acc, m, i) => isCardM(m) ? acc + amounts[i] : acc, 0);
        methods.forEach((method, i) => {
          let amt = amounts[i];
          if (isCardM(method) && cardCharged > 0) amt = amt - fee * (amt / cardCharged); // líquido, sem taxa
          if (method === 'Pix') pix += amt;
          else if (method === 'Débito') { cartao += amt; debito += amt; }
          else if (method === 'Crédito') { cartao += amt; credito += amt; }
          else if (method === 'Crédito Parcelado') { cartao += amt; parcelado += amt; }
          else if (method === 'Cartão') { cartao += amt; }
          else if (method === 'Pagar Depois') { pagarDepois += amt; }
          else dinheiro += amt;
        });
      } else {
        const net = total - fee; // valor da venda sem a taxa do cartão
        if (pm === 'Pix') pix += total;
        else if (pm === 'Débito') { cartao += net; debito += net; }
        else if (pm === 'Crédito') { cartao += net; credito += net; }
        else if (pm === 'Crédito Parcelado') { cartao += net; parcelado += net; }
        else if (pm === 'Cartão') { cartao += net; }
        else if (pm === 'Pagar Depois') { pagarDepois += total; }
        else dinheiro += total;
      }
    });

    // orderPaymentsTotal exclui os estornados — esse valor entra no Total
    // Geral do caixa (junto com salesIn), e a venda que confirmou o pedido já
    // carrega esse valor no próprio total (ver checkout.routes.js); contar de
    // novo aqui duplicaria.
    const orderPaymentsTotal = orderFlows.filter(f => !(f as any).voided).reduce((a, b) => a + Number(b.amount || 0), 0);
    return { pix, cartao, debito, credito, parcelado, dinheiro, pagarDepois, cardFees, orderPaymentsTotal };
  };
  // --- End Helper ---

  const {
    orderPaymentFlow, manualFlowIn, totalOut, totalCashOut, currentFin,
    totalPagarDepois, salesIn, totalIn, totalPix, totalCartao, totalDebito,
    totalCredito, totalParcelado, totalCardFees, totalDinheiroIn,
    expectedDinheiro, balance, expectedTotal,
    totalVarejo, profitVarejo, totalAtacado, profitAtacado, totalFardo, profitFardo,
  } = useMemo(() => {
    const orderPaymentFlow = currentFlow.filter(i => i.type === 'in' && (i as any).orderId);
    const manualFlowItems = currentFlow
      .filter(i => i.type === 'in' && !i.voided && !(i as any).reversalOf && !i.description.startsWith('Venda ') && !(i as any).orderId && !i.description.startsWith('Troca -') && !i.description.startsWith('Ajuste Venda'));
    const manualFlowIn = manualFlowItems.reduce((acc, curr) => acc + curr.amount, 0);
    const manualCashIn = manualFlowItems.filter(i => affectsCashDrawer(i)).reduce((acc, curr) => acc + curr.amount, 0);
    const totalOut = currentFlow
      .filter(i => i.type === 'out'
        && !i.voided
        && !i.description.startsWith('Estorno Venda')
        && !i.description.startsWith('Troca -'))
      .reduce((acc, curr) => acc + curr.amount, 0);
    const totalCashOut = currentFlow
      .filter(i => i.type === 'out'
        && !i.voided
        && affectsCashDrawer(i)
        && !i.description.startsWith('Estorno Venda')
        && !i.description.startsWith('Troca -'))
      .reduce((acc, curr) => acc + curr.amount, 0);

    const currentFin = calculateFinancials(currentRegisterSales, currentFlow);
    const totalPagarDepois = currentFin.pagarDepois;
    // Entradas do caixa excluem a taxa de cartão (vai para a operadora, não é receita da loja)
    const salesIn = currentRegisterSales.reduce((acc, s) => acc + s.total - (Number((s as any).cardFee) || 0), 0) - totalPagarDepois;
    const totalIn = salesIn + manualFlowIn + currentFin.orderPaymentsTotal;
    const totalDinheiroIn = currentFin.dinheiro + manualCashIn;
    const expectedDinheiro = (currentRegister?.openingBalance || 0) + totalDinheiroIn - totalCashOut;
    const balance = totalIn - totalOut;
    const expectedTotal = (currentRegister?.openingBalance || 0) + balance;

    let totalVarejo = 0, profitVarejo = 0, totalAtacado = 0, profitAtacado = 0, totalFardo = 0, profitFardo = 0;
    currentRegisterSales.forEach(sale => {
      sale.items.forEach(rawItem => {
        const item = { ...rawItem, price: Number(rawItem.price || (rawItem as any).unitPrice || 0), quantity: Number(rawItem.quantity || 0) };
        const product = productMap.get(item.productId);
        const itemRevenue = item.price * item.quantity;
        const itemCost = ((rawItem as any).buyPriceAtSale ?? (product?.buyPrice || 0)) * item.quantity;
        const itemProfit = itemRevenue - itemCost;
        if (!!(item as any).isBox) { totalFardo += itemRevenue; profitFardo += itemProfit; }
        else if (!!(item as any).isWholesale || !!(item as any).isAtacarejo) { totalAtacado += itemRevenue; profitAtacado += itemProfit; }
        else { totalVarejo += itemRevenue; profitVarejo += itemProfit; }
      });
    });

    return {
      orderPaymentFlow, manualFlowIn, totalOut, totalCashOut, currentFin,
      totalPagarDepois, salesIn, totalIn,
      totalPix: currentFin.pix, totalCartao: currentFin.cartao, totalDebito: currentFin.debito,
      totalCredito: currentFin.credito, totalParcelado: currentFin.parcelado, totalCardFees: currentFin.cardFees,
      totalDinheiroIn, expectedDinheiro, balance, expectedTotal,
      totalVarejo, profitVarejo, totalAtacado, profitAtacado, totalFardo, profitFardo,
    };
  }, [currentFlow, currentRegisterSales, currentRegister, productMap]);

  const handlePrintClosedRegister = (register: any, type: 'summary' | 'sales' | 'both' = 'summary') => {
    const registerSales = sales.filter(s => {
      if ((s as any).status === 'cancelled') return false;
      if ((s as any).registerId) return (s as any).registerId === register.id;
      return new Date(s.date).getTime() >= new Date(register.openedAt).getTime();
    });
    setLastClosedSales(registerSales);

    // Usa closingSnapshot salvo quando disponível — garante que a reimpressão
    // seja idêntica ao comprovante original de fechamento
    const snap = register.closingSnapshot;
    if (snap) {
      setLastClosedData({
        openedAt: register.openedAt,
        closedAt: register.closedAt || new Date().toISOString(),
        operatorName: register.operatorName || null,
        openingBalance: snap.openingBalance ?? register.openingBalance,
        totalInCash: snap.expectedCash ?? register.totalInCash ?? 0,
        totalPix: snap.byPaymentMethod?.pix ?? register.totalPix ?? 0,
        totalCard: snap.byPaymentMethod?.cartaoTotal ?? register.totalCard ?? 0,
        totalDebito: snap.byPaymentMethod?.debito ?? register.totalDebito ?? 0,
        totalCredito: snap.byPaymentMethod?.credito ?? register.totalCredito ?? 0,
        totalParcelado: snap.byPaymentMethod?.parcelado ?? register.totalParcelado ?? 0,
        totalCardFees: snap.totalCardFees ?? register.totalCardFees ?? 0,
        totalPagarDepois: snap.byPaymentMethod?.pagarDepois ?? 0,
        totalVarejo: snap.totalVarejo ?? register.totalVarejo ?? 0,
        totalAtacado: snap.totalAtacado ?? register.totalAtacado ?? 0,
        totalFardo: snap.totalFardo ?? 0,
        profitVarejo: snap.profitVarejo ?? register.profitVarejo ?? 0,
        profitAtacado: snap.profitAtacado ?? register.profitAtacado ?? 0,
        profitFardo: snap.profitFardo ?? 0,
        totalIn: snap.totalIn ?? register.totalIn ?? 0,
        totalOut: snap.totalOut ?? register.totalOut ?? 0,
      });
    } else {
      // Fallback para caixas antigos sem closingSnapshot
      const manualIn = cashFlow
        .filter(cf => cf.registerId === register.id && cf.type === 'in' && !cf.description.startsWith('Venda ') && !cf.description.startsWith('Troca -') && !cf.description.startsWith('Ajuste Venda') && !(cf as any).orderId)
        .reduce((acc, cf) => acc + cf.amount, 0);
      const tOut = cashFlow
        .filter(cf => cf.registerId === register.id && cf.type === 'out'
          && !cf.description.startsWith('Estorno Venda')
          && !cf.description.startsWith('Troca -'))
        .reduce((acc, cf) => acc + cf.amount, 0);
      const tCashOut = cashFlow
        .filter(cf => cf.registerId === register.id && cf.type === 'out'
          && affectsCashDrawer(cf)
          && !cf.description.startsWith('Estorno Venda')
          && !cf.description.startsWith('Troca -'))
        .reduce((acc, cf) => acc + cf.amount, 0);

      const fFin = calculateFinancials(
        registerSales,
        cashFlow.filter(cf => cf.registerId === register.id)
      );

      const tInCash = (register.openingBalance || 0) + fFin.dinheiro + manualIn - tCashOut;

      let tVarejo = 0, pVarejo = 0, tAtacado = 0, pAtacado = 0, tFardo = 0, pFardo = 0;
      registerSales.forEach(sale => {
        sale.items.forEach(rawItem => {
          const item = { ...rawItem, price: Number(rawItem.price || (rawItem as any).unitPrice || 0), quantity: Number(rawItem.quantity || 0) };
          const product = products.find(p => p.id === item.productId);
          const rev = item.price * item.quantity;
          const cost = ((rawItem as any).buyPriceAtSale ?? (product?.buyPrice || 0)) * item.quantity;
          const prof = rev - cost;
          if (!!(item as any).isBox) { tFardo += rev; pFardo += prof; }
          else if (item.isWholesale || (item as any).isAtacarejo) { tAtacado += rev; pAtacado += prof; }
          else { tVarejo += rev; pVarejo += prof; }
        });
      });

      setLastClosedData({
        openedAt: register.openedAt,
        closedAt: register.closedAt || new Date().toISOString(),
        operatorName: register.operatorName || null,
        openingBalance: register.openingBalance,
        totalInCash: tInCash,
        totalPix: fFin.pix,
        totalCard: fFin.cartao,
        totalDebito: fFin.debito,
        totalCredito: fFin.credito,
        totalParcelado: fFin.parcelado,
        totalCardFees: fFin.cardFees,
        totalPagarDepois: fFin.pagarDepois,
        totalVarejo: tVarejo,
        totalAtacado: tAtacado,
        totalFardo: tFardo,
        profitVarejo: pVarejo,
        profitAtacado: pAtacado,
        profitFardo: pFardo,
        totalIn: registerSales.reduce((acc, s) => acc + s.total - (Number((s as any).cardFee) || 0), 0) - fFin.pagarDepois + manualIn + fFin.orderPaymentsTotal,
        totalOut: tOut,
      });
    }

    // Handle selective printing
    setTimeout(() => {
      if (type === 'summary' || type === 'both') {
        printReceipt('cashier-closure-receipt');
      }
      
      if (type === 'both') {
        setTimeout(() => printReceipt('cashier-sales-report'), 1000);
      } else if (type === 'sales') {
        printReceipt('cashier-sales-report');
      }
    }, 500);
  };

  if (!currentRegister) {
    return (
      <div className="space-y-8 animate-in fade-in duration-500 pb-20">
        <div className="flex flex-col items-center justify-center bg-white rounded-3xl border border-gray-100 shadow-xl p-6 sm:p-12 text-center max-w-lg mx-auto relative overflow-hidden">
          <div className="absolute top-4 right-4">
            <Button 
              variant="ghost" 
              size="sm" 
              onClick={() => setShowHistory(true)}
              className="text-gray-400 hover:text-mr-red font-bold flex items-center gap-2"
            >
              <Clock className="w-4 h-4" /> Histórico
            </Button>
          </div>
          <div className="w-20 h-20 bg-gray-50 rounded-3xl flex items-center justify-center mb-6 shadow-inner">
            <Lock className="w-10 h-10 text-gray-400" />
          </div>
          <h2 className="text-3xl font-black text-gray-900 mb-2 tracking-tight">Caixa Fechado</h2>
          <p className="text-gray-500 mb-8 leading-relaxed">Abra o caixa para começar a registrar vendas e movimentações.</p>
          
          <div className="w-full space-y-4">
            <div className="text-left">
              <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest ml-1 mb-1 block">Troco Inicial (R$)</label>
              <Input
                type="text"
                inputMode="numeric"
                className="h-16 text-center text-2xl font-black rounded-2xl border-2 border-gray-100 focus:border-mr-red focus:ring-4 focus:ring-mr-red/10 transition-all"
                value={openingBalance}
                onChange={(e) => setOpeningBalance(formatCurrencyInput(e.target.value))}
                placeholder="0,00"
              />
            </div>
            <Button 
              onClick={handleOpenRegister}
              className="w-full h-16 text-lg font-black rounded-2xl bg-green-600 hover:bg-green-700 text-white shadow-lg shadow-green-600/20 transition-all active:scale-[0.98]"
            >
              <Plus className="w-6 h-6 mr-2" /> Abrir Caixa
            </Button>
          </div>
        </div>

        {/* Outros caixas abertos — visível apenas para gerentes/admins */}
        {isManagerialUser && (() => {
          const currentUser = getCurrentUser();
          const otherOpen = registers.filter(
            r => r.status === 'open' && r.operatorId && r.operatorId !== currentUser?.id
          );
          if (otherOpen.length === 0) return null;
          return (
            <div className="max-w-lg mx-auto w-full">
              <div className="flex items-center gap-2 mb-3">
                <Users className="w-4 h-4 text-gray-400" />
                <p className="text-xs font-bold text-gray-500 uppercase tracking-wider">
                  Outros Caixas Abertos ({otherOpen.length})
                </p>
              </div>
              <div className="space-y-3">
                {otherOpen.map(reg => {
                  const regSales = (salesByRegisterId.get(reg.id) ?? [])
                    .filter(s => (s as any).status !== 'cancelled' && (s as any).paymentMethod !== 'Pagar Depois');
                  const totalVendas = regSales.reduce((a, s) => a + s.total - (Number((s as any).cardFee) || 0), 0);
                  const qtdVendas = regSales.length;
                  return (
                    <button
                      key={reg.id}
                      type="button"
                      onClick={() => setViewingRegister(reg)}
                      className="w-full flex items-center justify-between bg-white rounded-2xl border border-gray-100 shadow-sm p-4 hover:border-blue-200 hover:shadow-md transition-all text-left"
                    >
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-xl bg-green-100 flex items-center justify-center shrink-0">
                          <Unlock className="w-5 h-5 text-green-600" />
                        </div>
                        <div>
                          <p className="text-sm font-bold text-gray-900">
                            {reg.operatorName || 'Operador'}
                          </p>
                          <p className="text-xs text-gray-400">
                            Aberto {format(new Date(reg.openedAt), "dd/MM 'às' HH:mm", { locale: ptBR })}
                          </p>
                        </div>
                      </div>
                      <div className="text-right">
                        <p className="text-sm font-black text-green-700">{formatCurrency(totalVendas)}</p>
                        <p className="text-xs text-gray-400">{qtdVendas} venda{qtdVendas !== 1 ? 's' : ''}</p>
                      </div>
                      <Eye className="w-4 h-4 text-gray-300 ml-3 shrink-0" />
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })()}

        {/* Common Modals and Receipts */}
        {renderReceiptAndModals()}
      </div>
    );
  }

  return (
    <div className="space-y-4 sm:space-y-6 animate-in fade-in duration-500 max-w-5xl mx-auto">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
        <div>
          <h2 className="text-2xl sm:text-3xl font-bold text-gray-900">Caixa Aberto</h2>
          <p className="text-gray-500 text-xs sm:text-sm mt-1">
            Aberto em {format(new Date(currentRegister.openedAt), "dd/MM/yyyy 'às' HH:mm", { locale: ptBR })}
            {currentRegister.operatorName && (
              <> · <span className="font-semibold">{currentRegister.operatorName}</span></>
            )}
          </p>
        </div>
        <div className="flex gap-2 w-full sm:w-auto flex-wrap sm:flex-nowrap">
          <Button
            onClick={() => setShowHistory(true)}
            variant="outline"
            className="font-bold rounded-xl border-gray-200 h-11 px-4 flex-1 sm:flex-none text-sm"
          >
            <Clock className="mr-1.5 h-4 w-4" /> Histórico
          </Button>
          <Button
            onClick={() => handlePrintClosedRegister(currentRegister, 'summary')}
            variant="outline"
            className="font-bold rounded-xl border-gray-200 h-11 px-4 flex-1 sm:flex-none text-sm"
          >
            <FileText className="mr-1.5 h-4 w-4" /> Resumo do caixa
          </Button>
          <Button
            onClick={() => handlePrintClosedRegister(currentRegister, 'sales')}
            variant="outline"
            className="font-bold rounded-xl border-gray-200 h-11 px-4 flex-1 sm:flex-none text-sm"
          >
            <FileText className="mr-1.5 h-4 w-4 text-blue-500" /> Lista de vendas
          </Button>
          <Button
            onClick={() => handlePrintClosedRegister(currentRegister, 'both')}
            variant="outline"
            className="font-bold rounded-xl border-gray-200 h-11 px-4 flex-1 sm:flex-none text-sm"
          >
            <Printer className="mr-1.5 h-4 w-4" /> Resumo + Vendas
          </Button>
          <Button
            onClick={() => setIsClosing(true)}
            variant="destructive"
            className="font-bold rounded-xl shadow-sm h-11 px-4 flex-1 sm:flex-none text-sm"
          >
            <Lock className="mr-1.5 h-4 w-4" /> Fechar Caixa
          </Button>
        </div>
      </div>

      {otherOpenRegisters.length > 0 && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50/60 p-3 sm:p-4">
          <p className="text-xs font-black text-amber-700 uppercase tracking-wider mb-2.5 flex items-center gap-1.5">
            <Unlock className="w-3.5 h-3.5" /> Outros Caixas Abertos
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {otherOpenRegisters.map(reg => {
              // Usa cashflow (sempre carregado) — não depende de sales para evitar mostrar R$ 0,00
              const regFlow = cashFlow.filter(i => i.registerId === reg.id);
              const regFlowIn = regFlow.filter(i => i.type === 'in' && !i.voided).reduce((acc, i) => acc + i.amount, 0);
              const regOut = regFlow.filter(i => i.type === 'out' && !i.description.startsWith('Estorno Venda')).reduce((acc, i) => acc + i.amount, 0);
              return (
                <button
                  key={reg.id}
                  onClick={() => setViewingRegister(reg)}
                  className="bg-white rounded-xl border border-amber-100 p-3 flex items-center gap-3 shadow-sm hover:border-amber-300 hover:shadow-md transition-all w-full text-left"
                >
                  <div className="w-9 h-9 rounded-lg bg-amber-100 flex items-center justify-center shrink-0">
                    <span className="text-base font-black text-amber-700">{(reg.operatorName || '?')[0].toUpperCase()}</span>
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-bold text-gray-800 truncate">{reg.operatorName || 'Operador'}</p>
                    <p className="text-[10px] text-gray-400">Aberto às {format(new Date(reg.openedAt), 'HH:mm')} · toque para detalhes</p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-sm font-black text-green-700">{formatCurrency(regFlowIn)}</p>
                    {regOut > 0 && <p className="text-[10px] text-red-500">-{formatCurrency(regOut)}</p>}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <AnimatePresence>
        {isClosing && (
          <motion.div 
            initial={{ opacity: 0, height: 0 }} 
            animate={{ opacity: 1, height: 'auto' }} 
            exit={{ opacity: 0, height: 0 }}
            className="overflow-hidden"
          >
            <Card className="border-2 border-red-100 shadow-md rounded-2xl bg-red-50/50 mb-4 sm:mb-6">
              <CardContent className="p-3 sm:p-6">
                {/* Header */}
                <div className="flex items-center gap-3 mb-4">
                  <div className="w-9 h-9 sm:w-12 sm:h-12 rounded-full bg-red-100 flex items-center justify-center shrink-0">
                    <AlertCircle className="w-5 h-5 sm:w-6 sm:h-6 text-red-600" />
                  </div>
                  <div>
                    <h3 className="text-base sm:text-lg font-bold text-red-900">Confirmação de Fechamento</h3>
                    <p className="text-xs sm:text-sm text-red-700">Confira os valores antes de fechar o caixa.</p>
                  </div>
                </div>

                {/* Cards financeiros */}
                {expectedDinheiro < 0 && (
                  <div className="flex items-center gap-2 bg-red-100 border border-red-300 rounded-xl px-3 py-2 mb-3 text-xs text-red-700 font-semibold">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    Saldo em dinheiro negativo ({formatCurrency(expectedDinheiro)}). Verifique as saídas manuais.
                  </div>
                )}
                <div className="grid grid-cols-2 md:grid-cols-5 gap-2 md:gap-3 mb-4">
                  <div className="bg-amber-50 p-2 sm:p-4 rounded-xl border border-amber-200">
                    <p className="text-[10px] text-amber-700 uppercase font-bold leading-tight">Troco Inicial</p>
                    <p className="text-sm sm:text-lg font-bold text-amber-800 mt-1">{formatCurrency(currentRegister?.openingBalance || 0)}</p>
                  </div>
                  <div className={`bg-white p-2 sm:p-4 rounded-xl border ${expectedDinheiro < 0 ? 'border-red-400 bg-red-50' : 'border-red-100'}`}>
                    <p className="text-[10px] text-gray-500 uppercase font-bold leading-tight">Dinheiro</p>
                    <p className={`text-sm sm:text-lg font-bold mt-1 ${expectedDinheiro < 0 ? 'text-red-600' : 'text-gray-900'}`}>{formatCurrency(expectedDinheiro)}</p>
                  </div>
                  <div className="bg-white p-2 sm:p-4 rounded-xl border border-red-100">
                    <p className="text-[10px] text-gray-500 uppercase font-bold leading-tight">Pix</p>
                    <p className="text-sm sm:text-lg font-bold text-blue-600 mt-1">{formatCurrency(totalPix)}</p>
                  </div>
                  <div className="bg-white p-2 sm:p-4 rounded-xl border border-red-100">
                    <p className="text-[10px] text-gray-500 uppercase font-bold leading-tight">Cartão</p>
                    <p className="text-sm sm:text-lg font-bold text-purple-600 mt-1">{formatCurrency(totalCartao)}</p>
                    {(totalDebito > 0 || totalCredito > 0 || totalParcelado > 0) && (
                      <div className="mt-1.5 pt-1.5 border-t border-purple-100 space-y-0.5">
                        {totalDebito > 0 && <div className="flex justify-between text-[9px]"><span className="text-purple-400">Débito</span><span className="font-bold text-purple-600">{formatCurrency(totalDebito)}</span></div>}
                        {totalCredito > 0 && <div className="flex justify-between text-[9px]"><span className="text-purple-400">Crédito</span><span className="font-bold text-purple-600">{formatCurrency(totalCredito)}</span></div>}
                        {totalParcelado > 0 && <div className="flex justify-between text-[9px]"><span className="text-purple-400">Parcelado</span><span className="font-bold text-purple-600">{formatCurrency(totalParcelado)}</span></div>}
                        {totalCardFees > 0 && <div className="flex justify-between text-[9px] pt-0.5 border-t border-orange-200"><span className="text-orange-500 font-bold">Taxa</span><span className="font-bold text-orange-600">{formatCurrency(totalCardFees)}</span></div>}
                      </div>
                    )}
                  </div>
                  <div className="col-span-2 md:col-span-1 bg-red-600 p-2 md:p-4 rounded-xl text-white shadow-md">
                    <p className="text-[10px] text-red-100 uppercase font-bold leading-tight">Total Geral</p>
                    <p className="text-base sm:text-xl font-bold mt-1">{formatCurrency(expectedTotal)}</p>
                    {totalPagarDepois > 0 && <p className="text-[9px] text-red-200 mt-1">+ {formatCurrency(totalPagarDepois)} pagar depois</p>}
                  </div>
                </div>

                {/* Análise de vendas */}
                <div className="mb-4">
                  <h4 className="text-[10px] font-bold text-gray-500 uppercase tracking-wider mb-2">Análise de Vendas</h4>
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      { label: 'Varejo', sublabel: 'Unidade + fardo preço varejo', total: totalVarejo, profit: profitVarejo, color: 'text-gray-800', border: 'border-gray-200' },
                      { label: 'Atacado', sublabel: 'Atacarejo + fardo preço atacado', total: totalAtacado, profit: profitAtacado, color: 'text-blue-800', border: 'border-blue-200' },
                    ].map(cat => (
                      <div key={cat.label} className={`bg-white p-3 sm:p-4 rounded-xl border ${cat.border} shadow-sm`}>
                        <div className="mb-2 border-b pb-1.5">
                          <p className={`text-xs sm:text-sm font-bold uppercase ${cat.color}`}>{cat.label}</p>
                          <p className="text-[9px] text-gray-400 mt-0.5">{cat.sublabel}</p>
                        </div>
                        <div className="space-y-1">
                          <div className="flex justify-between items-center">
                            <span className="text-[9px] sm:text-xs text-gray-400">Venda</span>
                            <span className="text-[10px] sm:text-sm font-black text-gray-900">{formatCurrency(cat.total)}</span>
                          </div>
                          <div className="flex justify-between items-center">
                            <span className="text-[9px] sm:text-xs text-gray-400">Lucro</span>
                            <span className="text-[10px] sm:text-sm font-black text-green-600">{formatCurrency(cat.profit)}</span>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Botões — empilhados no mobile */}
                <div className="flex flex-col-reverse sm:flex-row gap-2 sm:gap-3 sm:justify-end">
                  <Button variant="outline" onClick={() => setIsClosing(false)} className="h-12 px-6 rounded-xl border-red-200 text-red-700 hover:bg-red-100">
                    Cancelar
                  </Button>
                  <Button onClick={handleConfirmClose} disabled={isSubmittingClose} className="h-12 px-6 sm:px-8 rounded-xl bg-red-600 hover:bg-red-700 text-white font-bold shadow-md shadow-red-600/20 disabled:opacity-60 disabled:cursor-not-allowed">
                    {isSubmittingClose ? 'Fechando...' : 'Confirmar Fechamento'}
                  </Button>
                </div>
              </CardContent>
            </Card>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 sm:gap-4">
        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 }}>
          <Card className="border-0 shadow-sm rounded-2xl bg-gradient-to-br from-green-50 to-emerald-50 overflow-hidden">
            <CardContent className="p-3 sm:p-6">
              <div className="flex items-center gap-2 mb-2 sm:mb-4">
                <div className="w-7 h-7 sm:w-10 sm:h-10 rounded-full bg-green-100 flex items-center justify-center text-green-600 shrink-0">
                  <TrendingUp className="w-4 h-4 sm:w-5 sm:h-5" />
                </div>
                <h3 className="text-[10px] sm:text-sm font-semibold text-green-800 uppercase tracking-wider leading-tight">Entradas</h3>
              </div>
              <p className="text-lg sm:text-3xl font-bold text-green-700">{formatCurrency(totalIn)}</p>
            </CardContent>
          </Card>
        </motion.div>

        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.2 }}>
          <Card className="border-0 shadow-sm rounded-2xl bg-gradient-to-br from-red-50 to-rose-50 overflow-hidden">
            <CardContent className="p-3 sm:p-6">
              <div className="flex items-center gap-2 mb-2 sm:mb-4">
                <div className="w-7 h-7 sm:w-10 sm:h-10 rounded-full bg-red-100 flex items-center justify-center text-red-600 shrink-0">
                  <TrendingDown className="w-4 h-4 sm:w-5 sm:h-5" />
                </div>
                <h3 className="text-[10px] sm:text-sm font-semibold text-red-800 uppercase tracking-wider leading-tight">Saídas</h3>
              </div>
              <p className="text-lg sm:text-3xl font-bold text-red-700">{formatCurrency(totalOut)}</p>
            </CardContent>
          </Card>
        </motion.div>

        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.3 }}>
          <Card className={`border-0 shadow-sm rounded-2xl overflow-hidden ${expectedTotal >= 0 ? 'bg-gradient-to-br from-blue-50 to-indigo-50' : 'bg-gradient-to-br from-orange-50 to-red-50'}`}>
            <CardContent className="p-3 sm:p-6">
              <div className="flex items-center gap-2 mb-2 sm:mb-4">
                <div className={`w-7 h-7 sm:w-10 sm:h-10 rounded-full flex items-center justify-center shrink-0 ${expectedTotal >= 0 ? 'bg-blue-100 text-blue-600' : 'bg-orange-100 text-orange-600'}`}>
                  <DollarSign className="w-4 h-4 sm:w-5 sm:h-5" />
                </div>
                <h3 className={`text-[10px] sm:text-sm font-semibold uppercase tracking-wider leading-tight ${expectedTotal >= 0 ? 'text-blue-800' : 'text-orange-800'}`}>Total Caixa</h3>
              </div>
              <p className={`text-lg sm:text-3xl font-bold ${expectedTotal >= 0 ? 'text-blue-700' : 'text-orange-700'}`}>{formatCurrency(expectedTotal)}</p>
              <p className={`text-[9px] sm:text-xs mt-1 ${expectedTotal >= 0 ? 'text-blue-600/70' : 'text-orange-600/70'}`}>Troco: {formatCurrency(currentRegister.openingBalance)}</p>
            </CardContent>
          </Card>
        </motion.div>
      </div>

      {/* Aviso saldo negativo */}
      {expectedDinheiro < 0 && (
        <div className="flex items-start gap-3 bg-red-50 border border-red-200 rounded-2xl px-4 py-3 text-sm text-red-700">
          <AlertCircle className="w-5 h-5 shrink-0 mt-0.5 text-red-500" />
          <div>
            <p className="font-bold">Saldo em dinheiro negativo: {formatCurrency(expectedDinheiro)}</p>
            <p className="text-xs text-red-600 mt-0.5">As saídas registradas superam as entradas em dinheiro. Verifique as movimentações manuais.</p>
          </div>
        </div>
      )}

      {/* Formas de Pagamento */}
      {(totalPix > 0 || totalCartao > 0 || totalDinheiroIn > 0 || totalPagarDepois > 0) && (
        <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.35 }}>
          <Card className="border-0 shadow-sm rounded-2xl bg-white">
            <CardContent className="p-4 sm:p-5">
              <p className="text-[10px] font-black uppercase tracking-wider text-gray-400 mb-3 flex items-center gap-1.5">
                <ArrowRightLeft className="w-3 h-3" /> Formas de Pagamento
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-3">
                {/* Dinheiro */}
                <div className="bg-gray-50 rounded-xl p-3 border border-gray-100">
                  <p className="text-[10px] text-gray-500 uppercase font-bold">Dinheiro / Outros</p>
                  <p className="text-base font-black text-gray-900 mt-1">{formatCurrency(totalDinheiroIn)}</p>
                </div>
                {/* Pix */}
                {totalPix > 0 && (
                  <div className="bg-blue-50 rounded-xl p-3 border border-blue-100">
                    <p className="text-[10px] text-blue-600 uppercase font-bold">Pix</p>
                    <p className="text-base font-black text-blue-700 mt-1">{formatCurrency(totalPix)}</p>
                  </div>
                )}
                {/* Cartão */}
                {totalCartao > 0 && (
                  <div className="bg-purple-50 rounded-xl p-3 border border-purple-100">
                    <p className="text-[10px] text-purple-600 uppercase font-bold">Cartão</p>
                    <p className="text-base font-black text-purple-700 mt-1">{formatCurrency(totalCartao)}</p>
                    {(totalDebito > 0 || totalCredito > 0 || totalParcelado > 0) && (
                      <div className="mt-2 pt-2 border-t border-purple-200 space-y-1">
                        {totalDebito > 0 && (
                          <div className="flex justify-between items-center">
                            <span className="text-[10px] text-purple-500">Débito</span>
                            <span className="text-[10px] font-bold text-purple-700">{formatCurrency(totalDebito)}</span>
                          </div>
                        )}
                        {totalCredito > 0 && (
                          <div className="flex justify-between items-center">
                            <span className="text-[10px] text-purple-500">Crédito</span>
                            <span className="text-[10px] font-bold text-purple-700">{formatCurrency(totalCredito)}</span>
                          </div>
                        )}
                        {totalParcelado > 0 && (
                          <div className="flex justify-between items-center">
                            <span className="text-[10px] text-purple-500">Parcelado</span>
                            <span className="text-[10px] font-bold text-purple-700">{formatCurrency(totalParcelado)}</span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
                {/* Pagar Depois */}
                {totalPagarDepois > 0 && (
                  <div className="bg-orange-50 rounded-xl p-3 border border-orange-200">
                    <p className="text-[10px] text-orange-600 uppercase font-bold">Pagar Depois</p>
                    <p className="text-base font-black text-orange-700 mt-1">{formatCurrency(totalPagarDepois)}</p>
                    <p className="text-[9px] text-orange-500 mt-0.5">a receber</p>
                  </div>
                )}
                {/* Taxa Cartão */}
                {totalCardFees > 0 && (
                  <div className="bg-orange-50 rounded-xl p-3 border border-orange-200">
                    <p className="text-[10px] text-orange-600 uppercase font-bold flex items-center gap-1">
                      <CreditCard className="w-3 h-3" /> Taxa Cartão
                    </p>
                    <p className="text-base font-black text-orange-700 mt-1">{formatCurrency(totalCardFees)}</p>
                    <p className="text-[9px] text-orange-500 mt-0.5">cobrada do cliente</p>
                  </div>
                )}
              </div>
            </CardContent>
          </Card>
        </motion.div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-6">
        <div className="lg:col-span-1">
          <Card className="border-0 shadow-sm rounded-2xl bg-white lg:sticky lg:top-24">
            <CardHeader className="border-b border-gray-100 pb-3 sm:pb-4 px-4 sm:px-6 pt-4 sm:pt-6">
              <CardTitle className="text-base sm:text-lg flex items-center gap-2">
                <ArrowRightLeft className="w-4 h-4 sm:w-5 sm:h-5 text-mr-red" />
                Novo Lançamento
              </CardTitle>
            </CardHeader>
            <CardContent className="p-4 sm:p-6">
              <form onSubmit={handleAddEntry} className="space-y-5">
                <div className="grid grid-cols-2 gap-2">
                  <Button 
                    type="button" 
                    variant={type === 'in' ? 'default' : 'outline'}
                    className={`h-12 rounded-xl border-2 ${type === 'in' ? 'bg-green-500 hover:bg-green-600 text-white border-green-500 shadow-md shadow-green-500/20' : 'border-gray-200 text-gray-600 hover:bg-gray-50'}`}
                    onClick={() => setType('in')}
                  >
                    <Plus className="w-4 h-4 mr-2" /> Entrada
                  </Button>
                  <Button 
                    type="button" 
                    variant={type === 'out' ? 'default' : 'outline'}
                    className={`h-12 rounded-xl border-2 ${type === 'out' ? 'bg-red-500 hover:bg-red-600 text-white border-red-500 shadow-md shadow-red-500/20' : 'border-gray-200 text-gray-600 hover:bg-gray-50'}`}
                    onClick={() => setType('out')}
                  >
                    <Minus className="w-4 h-4 mr-2" /> Saída
                  </Button>
                </div>
                <div className="space-y-2">
                  <label className="text-sm font-semibold text-gray-700">Forma de pagamento</label>
                  <div className="grid grid-cols-3 gap-2">
                    {([
                      { key: 'cash',   label: 'Dinheiro' },
                      { key: 'pix',    label: 'PIX' },
                      { key: 'debit',  label: 'Débito' },
                      { key: 'credit', label: 'Crédito' },
                      { key: 'other',  label: 'Outros' },
                    ] as const).map(opt => (
                      <Button
                        key={opt.key}
                        type="button"
                        variant={entryCashType === opt.key ? 'default' : 'outline'}
                        className={`h-9 rounded-xl text-xs font-medium ${entryCashType === opt.key ? 'bg-mr-red text-white border-mr-red hover:bg-mr-red-dark' : 'border-gray-200 text-gray-600 hover:bg-gray-50'}`}
                        onClick={() => setEntryCashType(opt.key)}
                      >
                        {opt.label}
                      </Button>
                    ))}
                  </div>
                </div>
                <div className="space-y-2">
                  <label className="text-sm font-semibold text-gray-700">Descrição</label>
                  <Input
                    required
                    placeholder="Ex: Pagamento Fornecedor"
                    value={description}
                    onChange={e => setDescription(e.target.value)}
                    className="h-12 rounded-xl bg-gray-50 border-gray-200 focus:bg-white focus:ring-mr-red focus:border-mr-red transition-colors"
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-sm font-semibold text-gray-700">Valor (R$)</label>
                  <Input 
                    type="text" 
                    inputMode="numeric"
                    required 
                    placeholder="0,00" 
                    value={amount} 
                    onChange={e => setAmount(formatCurrencyInput(e.target.value))}
                    className="h-12 rounded-xl bg-gray-50 border-gray-200 focus:bg-white focus:ring-mr-red focus:border-mr-red transition-colors text-lg font-semibold"
                  />
                </div>
                <Button type="submit" className="w-full h-12 rounded-xl bg-mr-red hover:bg-mr-red-dark text-white font-bold shadow-md shadow-gray-900/20 mt-2">
                  Registrar Lançamento
                </Button>
              </form>
            </CardContent>
          </Card>
        </div>

        <div className="lg:col-span-2">
          <Card className="border-0 shadow-sm rounded-2xl bg-white h-full">
            <CardHeader className="border-b border-gray-100 pb-4 flex flex-row items-center justify-between">
              <CardTitle className="text-lg flex items-center gap-2">
                <Clock className="w-5 h-5 text-gray-400" />
                Movimentações do Caixa
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              {currentFlow.length > 0 ? (
                <div className="divide-y divide-gray-50">
                  {currentFlow.map((item, index) => {
                    const isCancelledSale = cancelledFlowIds.has(item.id);
                    const isVoided = !!(item as any).voided;
                    const isReversal = !!(item as any).reversalOf;
                    const isManual = !item.description.startsWith('Venda ') && !(item as any).orderId && !item.description.startsWith('Troca -') && !item.description.startsWith('Ajuste Venda') && !item.description.startsWith('Estorno Venda') && !isReversal;
                    return (
                    <motion.div
                      key={item.id}
                      initial={{ opacity: 0, x: -10 }}
                      animate={{ opacity: 1, x: 0 }}
                      transition={{ delay: index * 0.05 }}
                      className={`flex items-center justify-between p-4 hover:bg-gray-50/50 transition-colors ${isCancelledSale || isVoided ? 'bg-red-50/40' : ''}`}
                    >
                      <div className="flex items-center gap-4 min-w-0 flex-1">
                        <div className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${isCancelledSale || isVoided ? 'bg-red-100 text-red-300' : item.type === 'in' ? 'bg-green-100 text-green-600' : 'bg-red-100 text-red-600'}`}>
                          {item.type === 'in' ? <Plus className="w-5 h-5" /> : <Minus className="w-5 h-5" />}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <p className={`font-semibold ${isCancelledSale || isVoided ? 'text-gray-400 line-through' : 'text-gray-900'}`}>{item.description}</p>
                            {isCancelledSale && <span className="text-[10px] font-bold px-1.5 py-0.5 bg-red-100 text-red-600 rounded uppercase tracking-wide">Cancelada</span>}
                            {isVoided && <span className="text-[10px] font-bold px-1.5 py-0.5 bg-orange-100 text-orange-600 rounded uppercase tracking-wide">Estornado</span>}
                            {isReversal && <span className="text-[10px] font-bold px-1.5 py-0.5 bg-blue-100 text-blue-600 rounded uppercase tracking-wide">Estorno</span>}
                            {(item as any).paymentMethod && !isVoided && !isCancelledSale && (
                              <span className="text-[10px] px-1.5 py-0.5 bg-gray-100 text-gray-500 rounded">{(item as any).paymentMethod}</span>
                            )}
                          </div>
                          <div className="flex items-center gap-3 mt-0.5">
                            <p className="text-xs text-gray-400">{format(new Date(item.date), 'HH:mm')}</p>
                            {isManual && !isVoided && (
                              <button
                                onClick={async () => {
                                  if (!confirm(`Estornar "${item.description}" de ${formatCurrency(item.amount)}?`)) return;
                                  const result = await voidCashFlowEntry(item.id, 'Estorno manual pelo operador');
                                  if (!result.ok) alert(result.error || 'Erro ao estornar');
                                }}
                                className="text-[11px] text-orange-600 hover:text-orange-800 underline transition-colors"
                              >
                                Estornar
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                      <span className={`font-bold text-lg shrink-0 ml-2 ${isCancelledSale || isVoided ? 'text-gray-400 line-through' : item.type === 'in' ? 'text-green-600' : 'text-red-600'}`}>
                        {item.type === 'in' ? '+' : '-'} {formatCurrency(item.amount)}
                      </span>
                    </motion.div>
                    );
                  })}
                </div>
              ) : (
                <div className="p-12 text-center text-gray-400 flex flex-col items-center justify-center h-full">
                  <Clock className="w-12 h-12 mb-3 opacity-20" />
                  <p className="text-lg">Nenhum movimento registrado neste caixa.</p>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
      {/* Vendas Canceladas */}
      {cancelledRegisterSales.length > 0 && (
        <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }}>
          <Card className="border-0 shadow-sm rounded-2xl bg-white">
            <CardHeader className="border-b border-red-100 pb-4 flex flex-row items-center justify-between px-4 sm:px-6 pt-4 sm:pt-6">
              <CardTitle className="text-base sm:text-lg flex items-center gap-2 text-red-700">
                <Ban className="w-4 h-4 sm:w-5 sm:h-5" />
                Vendas Canceladas
                <span className="text-xs font-bold bg-red-100 text-red-600 px-2 py-0.5 rounded-full">{cancelledRegisterSales.length}</span>
              </CardTitle>
              <span className="text-sm font-bold text-red-500 line-through">
                {formatCurrency(cancelledRegisterSales.reduce((a, s) => a + s.total, 0))}
              </span>
            </CardHeader>
            <CardContent className="p-0">
              <div className="divide-y divide-red-50">
                {cancelledRegisterSales
                  .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
                  .map(sale => (
                    <div key={sale.id} className="flex items-center justify-between p-4 bg-red-50/30">
                      <div className="flex items-center gap-3">
                        <div className="w-9 h-9 rounded-full bg-red-100 flex items-center justify-center shrink-0">
                          <Ban className="w-4 h-4 text-red-500" />
                        </div>
                        <div>
                          <p className="font-semibold text-gray-700 text-sm">
                            {(sale as any).customerName || 'Cliente Padrão'}
                          </p>
                          <p className="text-xs text-gray-400">
                            {format(new Date(sale.date), 'HH:mm')} · {(sale as any).paymentMethod || '-'}
                            {sale.items?.length ? ` · ${sale.items.length} item${sale.items.length > 1 ? 'ns' : ''}` : ''}
                          </p>
                        </div>
                      </div>
                      <span className="font-bold text-red-400 line-through text-sm">{formatCurrency(sale.total)}</span>
                    </div>
                  ))}
              </div>
            </CardContent>
          </Card>
        </motion.div>
      )}

      {/* Recebimentos de Pedidos */}
      {orderPaymentFlow.length > 0 && (
        <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }}>
          <Card className="border-0 shadow-sm rounded-2xl bg-white">
            <CardHeader className="border-b border-green-100 pb-4 flex flex-row items-center justify-between px-4 sm:px-6 pt-4 sm:pt-6">
              <CardTitle className="text-base sm:text-lg flex items-center gap-2 text-green-700">
                <DollarSign className="w-4 h-4 sm:w-5 sm:h-5" />
                Recebimentos de Pedidos
                <span className="text-xs font-bold bg-green-100 text-green-600 px-2 py-0.5 rounded-full">{orderPaymentFlow.length}</span>
              </CardTitle>
              <span className="text-sm font-bold text-green-600">
                {formatCurrency(currentFin.orderPaymentsTotal)}
              </span>
            </CardHeader>
            <CardContent className="p-0">
              <div className="divide-y divide-green-50">
                {orderPaymentFlow
                  .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
                  .map(entry => (
                    <div key={entry.id} className="flex items-center justify-between p-4 bg-green-50/20">
                      <div className="flex items-center gap-3">
                        <div className="w-9 h-9 rounded-full bg-green-100 flex items-center justify-center shrink-0">
                          <DollarSign className="w-4 h-4 text-green-600" />
                        </div>
                        <div>
                          <p className="font-semibold text-gray-800 text-sm">{entry.description}</p>
                          <p className="text-xs text-gray-400">
                            {format(new Date(entry.date), 'HH:mm')} · {(entry as any).paymentMethod || '-'}
                          </p>
                        </div>
                      </div>
                      <span className="font-bold text-green-600 text-sm">+{formatCurrency(entry.amount)}</span>
                    </div>
                  ))}
              </div>
            </CardContent>
          </Card>
        </motion.div>
      )}

      {/* Vendas do caixa com impressão individual */}
      <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }}>
        <Card className="border-0 shadow-sm rounded-2xl bg-white">
          <CardHeader className="border-b border-gray-100 pb-4 px-4 sm:px-6 pt-4 sm:pt-6">
            <button
              onClick={() => setShowSalesList(v => !v)}
              className="flex items-center justify-between w-full"
            >
              <CardTitle className="text-base sm:text-lg flex items-center gap-2 text-gray-700">
                <FileText className="w-4 h-4 sm:w-5 sm:h-5" />
                Vendas do Caixa
                <span className="text-xs font-bold bg-gray-100 text-gray-600 px-2 py-0.5 rounded-full">{currentRegisterSales.length}</span>
              </CardTitle>
              <ChevronDown className={`w-4 h-4 text-gray-400 transition-transform ${showSalesList ? 'rotate-180' : ''}`} />
            </button>
          </CardHeader>
          {showSalesList && (
            <CardContent className="p-0">
              <div className="divide-y divide-gray-50">
                {currentRegisterSales.length === 0 ? (
                  <p className="text-sm text-gray-400 text-center py-6">Nenhuma venda neste caixa.</p>
                ) : (
                  [...currentRegisterSales].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()).map(sale => (
                    <div key={sale.id} className="flex items-center justify-between px-4 py-3 hover:bg-gray-50/50">
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-xs text-gray-400">{new Date(sale.date).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span>
                          <span className="text-xs font-medium text-gray-600 truncate">{sale.customerName || 'Cliente Padrão'}</span>
                          <span className="text-xs px-1.5 py-0.5 rounded-full bg-gray-100 text-gray-500">{sale.paymentMethod}</span>
                        </div>
                        <p className="text-xs text-gray-400 mt-0.5 truncate">
                          {sale.items?.slice(0, 3).map((i: any) => `${i.quantity}x ${i.productName || i.name}`).join(' · ')}
                          {(sale.items?.length || 0) > 3 ? ` +${sale.items.length - 3}` : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-3 ml-3 shrink-0">
                        <span className="font-bold text-gray-900 text-sm">{formatCurrency(sale.total)}</span>
                        <button
                          onClick={() => {
                            setPrintingSale(sale);
                            setTimeout(() => printReceipt('cashier-individual-receipt'), 150);
                          }}
                          className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-400 hover:text-gray-700 transition-colors"
                          title="Imprimir comprovante"
                        >
                          <Printer className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </CardContent>
          )}
        </Card>
      </motion.div>

      {/* Common Modals and Receipts */}
      {renderReceiptAndModals()}

      {/* Recibo individual de venda (oculto, para impressão) */}
      {printingSale && (
        <div id="cashier-individual-receipt" className="hidden print:block p-1 bg-white text-black font-sans text-[12px] w-full mx-auto leading-[1.3]">
          <div className="text-center mb-1 text-[10px] font-bold uppercase border-b border-black pb-1">
            <p>Documento Auxiliar de Venda (DAV)</p>
            <p>Nao e Documento Fiscal</p>
          </div>
          <div className="text-center mb-1">
            <h1 className="font-bold text-[16px] uppercase">{companySettings?.name || 'MR BEBIDAS'}</h1>
            {companySettings?.subtitle && <p className="text-[12px] font-bold uppercase">{companySettings.subtitle}</p>}
            {companySettings?.address && <p className="uppercase text-[12px] font-bold">{companySettings.address}</p>}
            {companySettings?.cnpj && companySettings.cnpj.replace(/\D/g, '') !== '' && <p className="text-[12px] font-bold">CNPJ: {companySettings.cnpj}</p>}
            {companySettings?.phone && <p className="text-[12px] font-bold">WhatsApp: {companySettings.phone}</p>}
          </div>
          <div className="border-t border-dashed border-black my-1 pt-1 text-[11px] font-bold space-y-0.5">
            <div className="flex justify-between"><span>DATA:</span><span>{new Date(printingSale.date).toLocaleString('pt-BR')}</span></div>
            {(printingSale.customerName) && <div className="flex justify-between"><span>CLIENTE:</span><span>{printingSale.customerName}</span></div>}
          </div>
          <div className="border-t border-dashed border-black my-1">
            <p className="text-[10px] font-bold text-center py-0.5">ITENS</p>
            {printingSale.items?.map((item: any, i: number) => (
              <div key={i} className="flex justify-between text-[11px] font-bold">
                <span className="flex-1 truncate">{item.quantity}x {item.productName || item.name}</span>
                <span className="ml-2 shrink-0">{formatCurrency((item.price || item.unitPrice || 0) * item.quantity)}</span>
              </div>
            ))}
          </div>
          <div className="border-t border-black pt-1 space-y-0.5 text-[11px] font-bold">
            {(printingSale.discount || 0) > 0 && <div className="flex justify-between"><span>DESCONTO:</span><span>- {formatCurrency(printingSale.discount || 0)}</span></div>}
            {(printingSale.deliveryFee || 0) > 0 && <div className="flex justify-between"><span>ENTREGA:</span><span>{formatCurrency(printingSale.deliveryFee || 0)}</span></div>}
            <div className="flex justify-between text-[13px]"><span>TOTAL:</span><span>{formatCurrency(printingSale.total)}</span></div>
            <div className="flex justify-between"><span>PAGAMENTO:</span><span>{printingSale.paymentMethod}</span></div>
            {(printingSale.amountReceived || 0) > 0 && (
              <>
                <div className="flex justify-between"><span>RECEBIDO:</span><span>{formatCurrency(printingSale.amountReceived || 0)}</span></div>
                <div className="flex justify-between"><span>TROCO:</span><span>{formatCurrency((printingSale.amountReceived || 0) - printingSale.total)}</span></div>
              </>
            )}
          </div>
          <p className="text-center text-[10px] font-bold mt-2 border-t border-dashed border-black pt-1">Obrigado pela preferência!</p>
        </div>
      )}
    </div>
  );

  // Define a helper to render common modals to avoid duplication
  function renderReceiptAndModals() {
    return (
      <>
        {/* Cashier Closure Receipt (Hidden) */}
        <div id="cashier-closure-receipt" className="hidden print:block p-2 bg-white text-black font-sans font-bold text-[12px] w-full mx-auto leading-[1.4]">
          {lastClosedData && (
            <>
              <div className="text-center mb-2 border-b border-black pb-2">
                <h1 className="font-bold text-[16px] uppercase">{companySettings?.name || 'MR BEBIDAS'}</h1>
                {companySettings?.subtitle && <p className="text-[12px] font-bold uppercase">{companySettings.subtitle}</p>}
                {companySettings?.address && <p className="text-[11px] font-bold uppercase">{companySettings.address}</p>}
                {companySettings?.cnpj && companySettings.cnpj.replace(/\D/g, '') !== '' && (
                  <p className="text-[11px] font-bold">CNPJ: {companySettings.cnpj}</p>
                )}
                {companySettings?.phone && <p className="text-[11px] font-bold">WhatsApp: {companySettings.phone}</p>}
                <p className="text-[13px] uppercase font-black mt-1">FECHAMENTO DE CAIXA</p>
              </div>

              <div className="space-y-1 mb-3 text-[12px] font-bold">
                {lastClosedData.operatorName && (
                  <div className="flex justify-between">
                    <span>OPERADOR:</span>
                    <span>{String(lastClosedData.operatorName).toUpperCase()}</span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span>ABERTURA:</span>
                  <span>{new Date(lastClosedData.openedAt).toLocaleString('pt-BR')}</span>
                </div>
                <div className="flex justify-between">
                  <span>FECHAMENTO:</span>
                  <span>{new Date(lastClosedData.closedAt).toLocaleString('pt-BR')}</span>
                </div>
              </div>

              <div className="border-t border-black pt-2 mb-3">
                <h2 className="text-center font-black mb-1 border-b border-dashed border-black pb-1">SITUAÇÃO FINANCEIRA</h2>
                <div className="space-y-1 text-[12px] font-bold">
                  <div className="flex justify-between">
                    <span>TROCO INICIAL:</span>
                    <span>{formatCurrency(lastClosedData.openingBalance)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>DINHEIRO (GAVETA):</span>
                    <span>{formatCurrency(lastClosedData.totalInCash)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>PIX TOTAL:</span>
                    <span>{formatCurrency(lastClosedData.totalPix)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>CARTÃO TOTAL:</span>
                    <span>{formatCurrency(lastClosedData.totalCard)}</span>
                  </div>
                  {lastClosedData.totalDebito > 0 && (
                    <div className="flex justify-between pl-3 text-[11px]">
                      <span>- Débito:</span>
                      <span>{formatCurrency(lastClosedData.totalDebito)}</span>
                    </div>
                  )}
                  {lastClosedData.totalCredito > 0 && (
                    <div className="flex justify-between pl-3 text-[11px]">
                      <span>- Crédito:</span>
                      <span>{formatCurrency(lastClosedData.totalCredito)}</span>
                    </div>
                  )}
                  {(lastClosedData as any).totalParcelado > 0 && (
                    <div className="flex justify-between pl-3 text-[11px]">
                      <span>- Parcelado:</span>
                      <span>{formatCurrency((lastClosedData as any).totalParcelado)}</span>
                    </div>
                  )}
                  {lastClosedData.totalCardFees > 0 && (
                    <div className="flex justify-between pl-3 text-[11px] font-bold">
                      <span>- Taxa Cartão:</span>
                      <span>{formatCurrency(lastClosedData.totalCardFees)}</span>
                    </div>
                  )}
                  {(lastClosedData as any).totalPagarDepois > 0 && (
                    <div className="flex justify-between text-[11px] font-bold">
                      <span>FIADO (A RECEBER):</span>
                      <span>{formatCurrency((lastClosedData as any).totalPagarDepois)}</span>
                    </div>
                  )}
                  <div className="flex justify-between font-black border-t border-black pt-1 mt-1 text-[14px]">
                    <span>TOTAL GERAL:</span>
                    <span>{formatCurrency(lastClosedData.totalInCash + lastClosedData.totalPix + lastClosedData.totalCard)}</span>
                  </div>
                </div>
              </div>

              <div className="border-t border-black pt-2 mb-3">
                <h2 className="text-center font-black mb-1 border-b border-dashed border-black pb-1">ANÁLISE DE VENDAS</h2>
                <div className="space-y-1 text-[12px] font-bold">
                  <div className="flex justify-between">
                    <div>
                      <div className="font-bold">VAREJO</div>
                      <div className="text-[10px]">(unit + fardo varejo)</div>
                    </div>
                    <span className="text-right">{formatCurrency(lastClosedData.totalVarejo)}<br/><span className="text-[10px]">L: {formatCurrency(lastClosedData.profitVarejo)}</span></span>
                  </div>
                  <div className="flex justify-between">
                    <div>
                      <div className="font-bold">ATACADO</div>
                      <div className="text-[10px]">(atacarejo + fardo atac.)</div>
                    </div>
                    <span className="text-right">{formatCurrency(lastClosedData.totalAtacado)}<br/><span className="text-[10px]">L: {formatCurrency(lastClosedData.profitAtacado)}</span></span>
                  </div>
                </div>
              </div>

              <div className="border-t border-black pt-2 mb-3">
                <h2 className="text-center font-black mb-1 border-b border-dashed border-black pb-1">ENTRADAS E SAÍDAS</h2>
                <div className="space-y-1 text-[12px] font-bold">
                  <div className="flex justify-between">
                    <span>TOTAL ENTRADAS:</span>
                    <span>+ {formatCurrency(lastClosedData.totalIn)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>TOTAL SAÍDAS:</span>
                    <span>- {formatCurrency(lastClosedData.totalOut)}</span>
                  </div>
                </div>
              </div>

              <div className="text-center mt-6 pt-4 border-t border-black">
                <div className="w-48 h-px bg-black mx-auto mb-1"></div>
                <p className="text-[10px] uppercase font-bold">Assinatura do Responsável</p>
              </div>
            </>
          )}
        </div>

        {/* Detailed Sales Report (Hidden) */}
        <div id="cashier-sales-report" className="hidden print:block p-2 bg-white text-black font-sans font-bold w-full mx-auto leading-[1.3]">
          {lastClosedData && (
            <>
              <div className="text-center mb-2 border-b border-black pb-2">
                <h1 className="font-bold text-[16px] uppercase">{companySettings?.name || 'MR BEBIDAS'}</h1>
                {companySettings?.subtitle && <p className="text-[12px] font-bold uppercase">{companySettings.subtitle}</p>}
                {companySettings?.address && <p className="text-[11px] font-bold uppercase">{companySettings.address}</p>}
                {companySettings?.cnpj && companySettings.cnpj.replace(/\D/g, '') !== '' && (
                  <p className="text-[11px] font-bold">CNPJ: {companySettings.cnpj}</p>
                )}
                {companySettings?.phone && <p className="text-[11px] font-bold">WhatsApp: {companySettings.phone}</p>}
                <p className="text-[13px] uppercase font-black mt-1">RELATÓRIO DE VENDAS</p>
                <p className="text-[10px] uppercase font-bold">CAIXA: {new Date(lastClosedData.openedAt).toLocaleDateString('pt-BR')} - {new Date(lastClosedData.closedAt).toLocaleTimeString('pt-BR')}</p>
              </div>

              <table className="w-full border-collapse text-[11px] leading-[1.25]">
                <thead>
                  <tr className="border-b border-black font-black uppercase">
                    <th className="text-left py-0.5 w-10">HORA</th>
                    <th className="text-left py-0.5">PRODUTO</th>
                    <th className="text-left py-0.5 w-12">PAGTO</th>
                    <th className="text-right py-0.5 w-7">QTD</th>
                    <th className="text-right py-0.5 w-14">VALOR</th>
                    <th className="text-right py-0.5 w-14">TOTAL</th>
                  </tr>
                </thead>
                <tbody>
                  {lastClosedSales.map(sale => (
                    sale.items.map((rawItem, idx) => {
                      const item = resolveItemData(rawItem);
                      return (
                        <tr key={`${sale.id}-${idx}`} className="border-b border-dotted border-black last:border-solid font-bold">
                          <td className="py-0.5 align-top">{new Date(sale.date).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</td>
                          <td className="py-0.5 align-top">{item.name}</td>
                          <td className="py-0.5 align-top">{sale.paymentMethod || '-'}</td>
                          <td className="py-0.5 text-right align-top">{item.quantity}</td>
                          <td className="py-0.5 text-right align-top">{formatCurrency(item.price).replace('R$', '')}</td>
                          <td className="py-0.5 text-right align-top font-black">{formatCurrency(item.price * item.quantity).replace('R$', '')}</td>
                        </tr>
                      );
                    })
                  ))}
                </tbody>
              </table>

              <div className="mt-3 border-t border-black pt-1">
                <div className="flex justify-between font-black text-[14px]">
                  <span>TOTAL DE VENDAS:</span>
                  <span>{formatCurrency(lastClosedSales.reduce((acc, sale) => acc + sale.total, 0))}</span>
                </div>
                <div className="flex justify-between text-[11px] mt-0.5 font-bold">
                  <span>Qtd. Transações:</span>
                  <span>{lastClosedSales.length}</span>
                </div>
              </div>
            </>
          )}
        </div>

        {/* Success Modal after closing */}
        <AnimatePresence>
          {showClosedReceipt && (
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 bg-black/60 z-[200] flex items-center justify-center p-4"
            >
              <motion.div 
                initial={{ scale: 0.95, y: 20 }}
                animate={{ scale: 1, y: 0 }}
                exit={{ scale: 0.95, y: 20 }}
                className="bg-white rounded-2xl p-8 w-full max-w-sm shadow-2xl text-center"
              >
                <div className="w-20 h-20 bg-green-100 rounded-full flex items-center justify-center mx-auto mb-6">
                  <CheckCircle2 className="w-10 h-10 text-green-600" />
                </div>
                <h3 className="text-2xl font-bold text-gray-900 mb-2">Caixa Fechado!</h3>
                <p className="text-gray-600 mb-8">O resumo do fechamento foi enviado para a impressora térmica.</p>
                <div className="space-y-3">
                  <Button 
                    className="w-full h-12 bg-gray-900 hover:bg-gray-800 text-white font-bold" 
                    onClick={() => printReceipt('cashier-closure-receipt')}
                  >
                    <Printer className="w-4 h-4 mr-2" />
                    Imprimir Resumo
                  </Button>
                  <Button 
                    className="w-full h-12 bg-blue-600 hover:bg-blue-700 text-white font-bold" 
                    onClick={() => printReceipt('cashier-sales-report')}
                  >
                    <FileText className="w-4 h-4 mr-2" />
                    Imprimir Vendas
                  </Button>
                  <Button 
                    variant="outline"
                    className="w-full h-12 font-bold" 
                    onClick={() => setShowClosedReceipt(false)}
                  >
                    Fechar Janela
                  </Button>
                </div>
              </motion.div>
            </motion.div>
          )}

          {showHistory && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 bg-black/60 z-[150] flex items-end sm:items-center justify-center sm:p-4"
              onClick={(e) => { if (e.target === e.currentTarget) setShowHistory(false); }}
            >
              <motion.div
                initial={{ y: '100%' }}
                animate={{ y: 0 }}
                exit={{ y: '100%' }}
                transition={{ type: 'spring', damping: 25, stiffness: 200 }}
                className="bg-white rounded-t-3xl sm:rounded-3xl w-full sm:max-w-4xl shadow-2xl flex flex-col max-h-[92vh] sm:max-h-[90vh]"
              >
                <div className="p-4 sm:p-6 border-b border-gray-100 flex items-center justify-between shrink-0">
                  <div className="flex items-center gap-3">
                    <div className="p-1.5 sm:p-2 bg-mr-red/10 rounded-lg">
                      <Clock className="w-5 h-5 sm:w-6 sm:h-6 text-mr-red" />
                    </div>
                    <div>
                      <h3 className="text-lg sm:text-2xl font-black text-gray-900 tracking-tight">Histórico de Caixas</h3>
                      <p className="text-xs sm:text-sm text-gray-500 font-medium hidden sm:block">Todos os caixas finalizados</p>
                    </div>
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => setShowHistory(false)}
                    className="rounded-full hover:bg-gray-100"
                  >
                    <X className="w-5 h-5 sm:w-6 sm:h-6" />
                  </Button>
                </div>

                <div className="flex-1 overflow-y-auto p-3 sm:p-6">
                  <div className="grid grid-cols-1 gap-3">
                    {dataLoading && (
                      <div className="text-center py-8 text-gray-400">Carregando histórico...</div>
                    )}
                    {!dataLoading && visibleClosedRegisters.map(reg => (
                      <div key={reg.id} className="bg-gray-50 p-3 sm:p-5 rounded-2xl border border-gray-100 shadow-sm flex flex-col gap-3">
                        <div className="flex items-center gap-3">
                          <div className="w-10 h-10 sm:w-14 sm:h-14 bg-white rounded-xl flex items-center justify-center text-gray-400 shrink-0 shadow-sm">
                            <Clock className="w-5 h-5 sm:w-7 sm:h-7" />
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className="text-xs font-black text-gray-400 uppercase tracking-wider">Período</p>
                            <p className="text-sm sm:text-base font-bold text-gray-800 truncate">
                              {format(new Date(reg.openedAt), "dd/MM/yy HH:mm")} → {reg.closedAt ? format(new Date(reg.closedAt), "HH:mm") : '---'}
                            </p>
                            {isManagerialUser && reg.operatorName && (
                              <p className="text-xs text-gray-400 mt-0.5">
                                Operador: <span className="font-semibold text-gray-600">{reg.operatorName}</span>
                              </p>
                            )}
                            <div className="flex gap-4 mt-1">
                              <div className="flex items-center gap-1">
                                <span className="text-[10px] text-gray-400">Saldo:</span>
                                <span className="text-xs font-black text-gray-900">{formatCurrency(reg.closingBalance || 0)}</span>
                              </div>
                              <div className="flex items-center gap-1">
                                <span className="text-[10px] text-gray-400">Troco:</span>
                                <span className="text-xs font-bold text-gray-600">{formatCurrency(reg.openingBalance)}</span>
                              </div>
                            </div>
                          </div>
                        </div>
                        <div className="flex gap-2">
                          <Button
                            variant="outline"
                            className="flex-1 h-10 rounded-xl border-gray-200 font-bold hover:border-mr-red hover:text-mr-red text-xs"
                            onClick={() => handlePrintClosedRegister(reg, 'summary')}
                          >
                            <Printer className="w-3.5 h-3.5 mr-1.5" /> Resumo
                          </Button>
                          <Button
                            variant="outline"
                            className="flex-1 h-10 rounded-xl border-gray-200 font-bold hover:border-blue-600 hover:text-blue-600 text-xs"
                            onClick={() => handlePrintClosedRegister(reg, 'sales')}
                          >
                            <FileText className="w-3.5 h-3.5 mr-1.5" /> Vendas
                          </Button>
                        </div>
                      </div>
                    ))}
                    {visibleClosedRegisters.length === 0 && (
                      <div className="text-center py-16 bg-gray-50/50 rounded-3xl border-2 border-dashed border-gray-200 text-gray-400">
                        <Clock className="w-12 h-12 mx-auto mb-3 opacity-20" />
                        <p className="text-base font-bold">Nenhum caixa finalizado.</p>
                      </div>
                    )}
                  </div>
                </div>
                <div className="p-4 sm:p-6 border-t border-gray-100 bg-gray-50/50 rounded-b-3xl shrink-0">
                  <Button
                    className="w-full h-12 sm:h-14 rounded-2xl bg-gray-900 hover:bg-black text-white font-black"
                    onClick={() => setShowHistory(false)}
                  >
                    Fechar
                  </Button>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

        <AdminAuthModal
        isOpen={pendingManagerAuth}
        onClose={() => setPendingManagerAuth(false)}
        onSuccess={() => {
          setPendingManagerAuth(false);
          handleCloseRegister(registerPendingClosure || currentRegister);
        }}
        title="Fechar Caixa"
        message="Para fechar o caixa, informe a senha gerencial ou a senha de um administrador/gerente."
        actionLabel="Fechar Caixa"
        actionDetails={`Fechamento do caixa aberto em ${registerPendingClosure ? new Date(registerPendingClosure.openedAt).toLocaleString('pt-BR') : (currentRegister ? new Date(currentRegister.openedAt).toLocaleString('pt-BR') : 'registro atual')}${registerPendingClosure?.operatorName ? ` · ${registerPendingClosure.operatorName}` : ''}`}
        actionLocation="Caixa"
      />

      {/* Modal: detalhes de caixa de outro operador */}
      <AnimatePresence>
        {viewingRegister && (() => {
          const vr = viewingRegister;
          const vrSalesAll = sales.filter(s => (s as any).registerId === vr.id);
          const vrSales = vrSalesAll.filter(s => (s as any).status !== 'cancelled');
          const vrCancelled = vrSalesAll.filter(s => (s as any).status === 'cancelled');
          const vrFlow = cashFlow.filter(i => i.registerId === vr.id);
          const vrManualIn = vrFlow.filter(i => i.type === 'in' && !i.description.startsWith('Venda ') && !i.description.startsWith('Troca -') && !i.description.startsWith('Ajuste Venda') && !(i as any).orderId).reduce((a, i) => a + i.amount, 0);
          const vrOrderIn = vrFlow.filter(i => i.type === 'in' && (i as any).orderId).reduce((a, i) => a + i.amount, 0);
          const vrOut = vrFlow.filter(i => i.type === 'out' && !i.description.startsWith('Estorno Venda')).reduce((a, i) => a + i.amount, 0);
          const vrCashOut = vrFlow.filter(i => i.type === 'out' && affectsCashDrawer(i) && !i.description.startsWith('Estorno Venda') && !i.description.startsWith('Troca -')).reduce((a, i) => a + i.amount, 0);
          const vrSalesTotal = vrSales.reduce((a, s) => a + s.total, 0);
          const vrTotalIn = vrSalesTotal + vrManualIn + vrOrderIn;
          const vrTotal = vrTotalIn - vrOut + vr.openingBalance;
          const isCardPm = (pm: string) => ['Cartão','Débito','Crédito','Crédito Parcelado'].includes(pm);
          const vrPix = vrSales.filter(s => (s as any).paymentMethod === 'Pix').reduce((a, s) => a + s.total, 0);
          const vrCard = vrSales.filter(s => isCardPm((s as any).paymentMethod || '')).reduce((a, s) => a + s.total, 0);
          const vrDebito = vrSales.filter(s => (s as any).paymentMethod === 'Débito').reduce((a, s) => a + s.total, 0);
          const vrCredito = vrSales.filter(s => (s as any).paymentMethod === 'Crédito').reduce((a, s) => a + s.total, 0);
          const vrParcelado = vrSales.filter(s => (s as any).paymentMethod === 'Crédito Parcelado').reduce((a, s) => a + s.total, 0);
          const vrCardFees = vrSales.reduce((a, s) => a + ((s as any).cardFee || 0), 0);
          const vrDinheiro = vrSales.filter(s => !['Pix','Pagar Depois'].includes((s as any).paymentMethod || '') && !isCardPm((s as any).paymentMethod || '')).reduce((a, s) => a + s.total, 0) + vrManualIn + vrOrderIn - vrCashOut;
          const vrManualFlow = vrFlow.filter(i => !i.description.startsWith('Venda ') && !i.description.startsWith('Estorno Venda')).sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
          return (
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              className="fixed inset-0 bg-black/60 z-[200] flex items-end sm:items-center justify-center sm:p-4"
              onClick={e => { if (e.target === e.currentTarget) setViewingRegister(null); }}
            >
              <motion.div initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '100%' }}
                transition={{ type: 'spring', damping: 25, stiffness: 200 }}
                className="bg-white rounded-t-3xl sm:rounded-3xl w-full sm:max-w-2xl shadow-2xl flex flex-col max-h-[92vh] sm:max-h-[88vh]"
              >
                {/* Header */}
                <div className="p-4 sm:p-6 border-b border-gray-100 flex items-center justify-between shrink-0">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-amber-100 flex items-center justify-center shrink-0">
                      <span className="text-lg font-black text-amber-700">{(vr.operatorName || '?')[0].toUpperCase()}</span>
                    </div>
                    <div>
                      <h3 className="text-lg font-black text-gray-900">{vr.operatorName || 'Operador'}</h3>
                      <p className="text-xs text-gray-400">Aberto em {format(new Date(vr.openedAt), "dd/MM/yyyy 'às' HH:mm", { locale: ptBR })}</p>
                    </div>
                  </div>
                  <Button variant="ghost" size="icon" onClick={() => setViewingRegister(null)} className="rounded-full hover:bg-gray-100">
                    <X className="w-5 h-5" />
                  </Button>
                </div>

                <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <Button
                      variant="outline"
                      className="rounded-xl border-gray-200 font-bold"
                      onClick={() => handlePrintClosedRegister(vr, 'summary')}
                    >
                      <Printer className="w-4 h-4 mr-2" /> Resumo
                    </Button>
                    <Button
                      variant="outline"
                      className="rounded-xl border-gray-200 font-bold text-blue-700 hover:text-blue-800"
                      onClick={() => handlePrintClosedRegister(vr, 'sales')}
                    >
                      <FileText className="w-4 h-4 mr-2" /> Vendas
                    </Button>
                    <Button
                      className="rounded-xl bg-red-600 hover:bg-red-700 text-white font-bold"
                      onClick={() => requestCloseRegister(vr)}
                    >
                      <Lock className="w-4 h-4 mr-2" /> Fechar Caixa
                    </Button>
                  </div>

                  {/* Totais */}
                  <div className="grid grid-cols-3 gap-2">
                    <div className="bg-green-50 rounded-2xl p-3 border border-green-100 text-center">
                      <p className="text-[10px] font-black text-green-700 uppercase">Entradas</p>
                      <p className="text-base font-black text-green-700 mt-1">{formatCurrency(vrTotalIn)}</p>
                    </div>
                    <div className="bg-red-50 rounded-2xl p-3 border border-red-100 text-center">
                      <p className="text-[10px] font-black text-red-700 uppercase">Saídas</p>
                      <p className="text-base font-black text-red-700 mt-1">{formatCurrency(vrOut)}</p>
                    </div>
                    <div className="bg-blue-50 rounded-2xl p-3 border border-blue-100 text-center">
                      <p className="text-[10px] font-black text-blue-700 uppercase">Total Caixa</p>
                      <p className="text-base font-black text-blue-700 mt-1">{formatCurrency(vrTotal)}</p>
                      <p className="text-[9px] text-blue-400">Troco: {formatCurrency(vr.openingBalance)}</p>
                    </div>
                  </div>

                  {/* Formas de pagamento */}
                  {(vrPix > 0 || vrCard > 0 || vrDinheiro > 0) && (
                    <div>
                      <p className="text-[10px] font-black text-gray-400 uppercase tracking-wider mb-2">Formas de Pagamento</p>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        {vrDinheiro > 0 && (
                          <div className="bg-gray-50 rounded-xl p-3 border border-gray-100">
                            <p className="text-[10px] text-gray-500 uppercase font-bold">Dinheiro</p>
                            <p className="text-sm font-black text-gray-900 mt-1">{formatCurrency(vrDinheiro)}</p>
                          </div>
                        )}
                        {vrPix > 0 && (
                          <div className="bg-blue-50 rounded-xl p-3 border border-blue-100">
                            <p className="text-[10px] text-blue-600 uppercase font-bold">Pix</p>
                            <p className="text-sm font-black text-blue-700 mt-1">{formatCurrency(vrPix)}</p>
                          </div>
                        )}
                        {vrCard > 0 && (
                          <div className="bg-purple-50 rounded-xl p-3 border border-purple-100">
                            <p className="text-[10px] text-purple-600 uppercase font-bold">Cartão</p>
                            <p className="text-sm font-black text-purple-700 mt-1">{formatCurrency(vrCard)}</p>
                            {(vrDebito > 0 || vrCredito > 0 || vrParcelado > 0) && (
                              <div className="mt-1.5 pt-1.5 border-t border-purple-200 space-y-0.5">
                                {vrDebito > 0 && <div className="flex justify-between text-[9px]"><span className="text-purple-400">Débito</span><span className="font-bold text-purple-600">{formatCurrency(vrDebito)}</span></div>}
                                {vrCredito > 0 && <div className="flex justify-between text-[9px]"><span className="text-purple-400">Crédito</span><span className="font-bold text-purple-600">{formatCurrency(vrCredito)}</span></div>}
                                {vrParcelado > 0 && <div className="flex justify-between text-[9px]"><span className="text-purple-400">Parcelado</span><span className="font-bold text-purple-600">{formatCurrency(vrParcelado)}</span></div>}
                              </div>
                            )}
                          </div>
                        )}
                        {vrCardFees > 0 && (
                          <div className="bg-orange-50 rounded-xl p-3 border border-orange-200">
                            <p className="text-[10px] text-orange-600 uppercase font-bold">Taxa Cartão</p>
                            <p className="text-sm font-black text-orange-700 mt-1">{formatCurrency(vrCardFees)}</p>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Vendas */}
                  {vrSales.length > 0 && (
                    <div>
                      <p className="text-[10px] font-black text-gray-400 uppercase tracking-wider mb-2">
                        Vendas <span className="bg-gray-100 text-gray-600 px-1.5 py-0.5 rounded-full text-[9px]">{vrSales.length}</span>
                      </p>
                      <div className="divide-y divide-gray-100 rounded-2xl border border-gray-100 overflow-hidden bg-white">
                        {vrSales.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()).slice(0, 20).map(sale => (
                          <div key={sale.id} className="flex items-center justify-between px-4 py-3">
                            <div>
                              <p className="text-sm font-semibold text-gray-800">{(sale as any).customerName || 'Cliente'}</p>
                              <p className="text-[10px] text-gray-400">{format(new Date(sale.date), 'HH:mm')} · {(sale as any).paymentMethod || '-'}</p>
                            </div>
                            <span className="font-bold text-gray-900 text-sm">{formatCurrency(sale.total)}</span>
                          </div>
                        ))}
                        {vrSales.length > 20 && (
                          <div className="px-4 py-2 text-center text-xs text-gray-400">+{vrSales.length - 20} vendas anteriores</div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Movimentações manuais */}
                  {vrManualFlow.length > 0 && (
                    <div>
                      <p className="text-[10px] font-black text-gray-400 uppercase tracking-wider mb-2">Movimentações</p>
                      <div className="divide-y divide-gray-100 rounded-2xl border border-gray-100 overflow-hidden bg-white">
                        {vrManualFlow.map(item => (
                          <div key={item.id} className="flex items-center justify-between px-4 py-3">
                            <div className="flex items-center gap-3">
                              <div className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 ${item.type === 'in' ? 'bg-green-100 text-green-600' : 'bg-red-100 text-red-600'}`}>
                                {item.type === 'in' ? <Plus className="w-3.5 h-3.5" /> : <Minus className="w-3.5 h-3.5" />}
                              </div>
                              <div>
                                <p className="text-sm text-gray-800">{item.description}</p>
                                <p className="text-[10px] text-gray-400">{format(new Date(item.date), 'HH:mm')}</p>
                              </div>
                            </div>
                            <span className={`font-bold text-sm ${item.type === 'in' ? 'text-green-600' : 'text-red-600'}`}>
                              {item.type === 'in' ? '+' : '-'}{formatCurrency(item.amount)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Vendas canceladas */}
                  {vrCancelled.length > 0 && (
                    <div>
                      <p className="text-[10px] font-black text-red-400 uppercase tracking-wider mb-2">
                        Canceladas <span className="bg-red-100 text-red-600 px-1.5 py-0.5 rounded-full text-[9px]">{vrCancelled.length}</span>
                      </p>
                      <div className="divide-y divide-red-50 rounded-2xl border border-red-100 overflow-hidden bg-red-50/30">
                        {vrCancelled.map(sale => (
                          <div key={sale.id} className="flex items-center justify-between px-4 py-3">
                            <div>
                              <p className="text-sm font-semibold text-red-700 line-through">{(sale as any).customerName || 'Cliente'}</p>
                              <p className="text-[10px] text-red-400">{format(new Date(sale.date), 'HH:mm')}</p>
                            </div>
                            <span className="font-bold text-red-400 line-through text-sm">{formatCurrency(sale.total)}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {vrSales.length === 0 && vrManualFlow.length === 0 && (
                    <div className="text-center py-10 text-gray-400">
                      <Clock className="w-10 h-10 mx-auto mb-2 opacity-20" />
                      <p className="text-sm">Nenhuma movimentação registrada.</p>
                    </div>
                  )}
                </div>
              </motion.div>
            </motion.div>
          );
        })()}
      </AnimatePresence>

      <AdminAuthModal
        isOpen={pendingClearHistoryAuth}
        onClose={() => setPendingClearHistoryAuth(false)}
        onSuccess={() => {
          setPendingClearHistoryAuth(false);
          executeClearHistory();
        }}
        title="Zerar Histórico de Caixas"
        message="Para excluir TODOS os caixas finalizados, informe a senha gerencial ou a senha de um administrador/gerente."
        actionLabel="Zerar Histórico"
        actionDetails="Exclusão de todos os caixas finalizados (o caixa aberto não será afetado)"
        actionLocation="Caixa"
      />

      <AdminAuthModal
        isOpen={pendingCashEntryAuth}
        onClose={() => setPendingCashEntryAuth(false)}
        onSuccess={async (auth) => {
          setPendingCashEntryAuth(false);
          await executeAddEntry(auth.approvalToken);
        }}
        title={type === 'in' ? 'Entrada de Caixa' : 'Saída de Caixa (Retirada/Sangria)'}
        message="Para registrar um lançamento manual no caixa, informe a senha gerencial ou a senha de um administrador/gerente."
        actionLabel={type === 'in' ? 'Entrada de Caixa' : 'Saída de Caixa'}
        actionDetails={`${description} — ${formatCurrency(parseCurrency(amount || '0'))}`}
        actionLocation="Caixa"
      />
      </>
    );
  }
}
