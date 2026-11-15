import React, { useState, useEffect, useMemo, useRef } from 'react';
import { getCashFlow, createManualCashEntry, CashFlow, getRegisters, saveRegisters, CashRegister, getCurrentRegister, getSales, Sale, getProducts, Product, getCompanySettings, CompanySettings, getCurrentUser, isManagerialRole as checkManagerialRole, getOrders, apiFetch, loadHistoricalData, isCashFlowDataLoaded, isSalesLoaded, voidCashFlowEntry, isWorkingOffline, queueOfflineRegisterOpen, queueOfflineRegisterClose, offlineApprovalPayload, OfflineApproval, getSaleCardFeeInfo } from '@/store/data';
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
import { Donut } from './dashboardCharts';
import './Cashier.css';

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

// ── Peças dos comprovantes térmicos (80 mm) de fechamento e relatório ──
// Faixa preta com texto branco: o navegador/impressora só imprime o fundo
// com print-color-adjust: exact.
const PRINT_EXACT: React.CSSProperties = { WebkitPrintColorAdjust: 'exact', printColorAdjust: 'exact' };
const fmtDateTime = (iso: string) =>
  new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });

function RcptHeader({ company, title, subtitle }: { company: CompanySettings | null; title: string; subtitle?: string }) {
  return (
    <div className="text-center">
      <p className="text-[17px] font-black uppercase leading-tight">{company?.name || 'MR BEBIDAS'}</p>
      {company?.subtitle && <p className="text-[11px] font-bold">{company.subtitle}</p>}
      {company?.address && <p className="text-[10px] font-bold uppercase">{company.address}</p>}
      {company?.cnpj && company.cnpj.replace(/\D/g, '') !== '' && <p className="text-[10px] font-bold">CNPJ: {company.cnpj}</p>}
      {company?.phone && <p className="text-[10px] font-bold">WhatsApp: {company.phone}</p>}
      <div className="mt-2 bg-black py-1 text-white" style={PRINT_EXACT}>
        <p className="text-[14px] font-black uppercase tracking-wider">{title}</p>
      </div>
      {subtitle && <p className="mt-1 text-[11px] font-bold">{subtitle}</p>}
    </div>
  );
}

function RcptSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mt-3">
      <div className="mb-1 flex items-center gap-1.5">
        <span className="text-[11px] font-black uppercase tracking-wider">{title}</span>
        <span className="h-px flex-1 bg-black" />
      </div>
      <div className="space-y-[2px]">{children}</div>
    </div>
  );
}

function RcptRow({ label, value, strong = false, sub = false }: { label: React.ReactNode; value: React.ReactNode; strong?: boolean; sub?: boolean }) {
  return (
    <div className={`flex items-baseline justify-between gap-2 ${strong ? 'text-[14px] font-black' : sub ? 'pl-3 text-[11px] font-bold' : 'text-[12px] font-bold'}`}>
      <span className="shrink-0">{label}</span>
      {/* pontilhado entre rótulo e valor, como nota de papel */}
      {!strong && <span className="mb-[3px] flex-1 border-b border-dotted border-black/50" />}
      <span className="shrink-0 text-right tabular-nums">{value}</span>
    </div>
  );
}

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
  // Filtro da lista de movimentações (visual nov/2026)
  const [flowFilter, setFlowFilter] = useState<'all' | 'sales' | 'manual'>('all');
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

  const handleOpenRegister = async (e: React.FormEvent) => {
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

    // Sem internet (app desktop): o caixa abre neste computador e sobe na fila,
    // antes das vendas feitas nele
    if (isWorkingOffline()) {
      const r = await queueOfflineRegisterOpen(newRegister);
      if (!r.ok) { toast.error(r.error || 'Não foi possível abrir o caixa.'); return; }
      setRegisters(getRegisters());
      setCurrentRegister(newRegister);
      setOpeningBalance('');
      toast.warning('Sem internet: caixa aberto neste computador. Ele será enviado ao sistema quando a conexão voltar.', { duration: 6000 });
      return;
    }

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

  const handleCloseRegister = async (
    targetRegister: CashRegister | null = registerPendingClosure || currentRegister,
    offlineApproval?: OfflineApproval,
  ) => {
    if (!targetRegister || isClosingRef.current) return;
    isClosingRef.current = true; // bloquear antes de qualquer await para evitar dupla chamada
    setIsSubmittingClose(true);

    // Sem internet (app desktop): fecha neste computador. O comprovante sai com
    // os dados que este computador tem; o fechamento oficial é recalculado pelo
    // servidor quando a fila (vendas + fechamento) subir.
    if (offlineApproval) {
      try {
        await closeRegisterOffline(targetRegister, offlineApproval);
      } finally {
        setRegisterPendingClosure(null);
        isClosingRef.current = false;
        setIsSubmittingClose(false);
      }
      return;
    }

    await ensureCashierSalesLoaded();

    const targetAllSales = getSalesForRegister(targetRegister);
    const capturedSales = targetAllSales.filter(s => (s as any).status !== 'cancelled');
    const targetFlow = cashFlow.filter(item => item.registerId === targetRegister.id);
    const targetManualIn = targetFlow
      .filter(i => i.type === 'in' && !i.voided && !(i as any).reversalOf && !i.description.startsWith('Venda ') && !(i as any).orderId && !i.description.startsWith('Troca -') && !i.description.startsWith('Ajuste Venda'))
      .reduce((acc, curr) => acc + curr.amount, 0);
    const targetManualCashIn = targetFlow
      .filter(i => i.type === 'in' && affectsCashDrawer(i) && !i.voided && !(i as any).reversalOf && !i.description.startsWith('Venda ') && !(i as any).orderId && !i.description.startsWith('Troca -') && !i.description.startsWith('Ajuste Venda'))
      .reduce((acc, curr) => acc + curr.amount, 0);
    const targetOut = targetFlow
      .filter(i => i.type === 'out'
        && !i.voided
        && !(i as any).reversalOf
        && !i.description.startsWith('Estorno Venda')
        && !i.description.startsWith('Troca -'))
      .reduce((acc, curr) => acc + curr.amount, 0);
    const targetCashOut = targetFlow
      .filter(i => i.type === 'out'
        && affectsCashDrawer(i)
        && !i.voided
        && !(i as any).reversalOf
        && !i.description.startsWith('Estorno Venda')
        && !i.description.startsWith('Troca -'))
      .reduce((acc, curr) => acc + curr.amount, 0);
    const targetFin = calculateFinancials(capturedSales, targetFlow);
    const targetExpectedDinheiro = Math.round(((targetRegister.openingBalance || 0) + targetFin.dinheiro + targetManualCashIn - targetCashOut) * 100) / 100;
    // Valor contado pelo operador (pode ser 0 — antes o "|| esperado" trocava
    // 0 pelo esperado). Vazio = não contou (fechamento de outro caixa pelo gerente).
    const countedCashValue = targetRegister.id === currentRegister?.id && countedCash.trim() !== ''
      ? Math.round(parseCurrency(countedCash) * 100) / 100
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
        countedCash: snap?.countedCash ?? null,
        cashDifference: snap?.cashDifference ?? null,
        closedBy: snap?.closedBy ?? null,
        // Conferência da gaveta: vendas em dinheiro e saídas que tiram dinheiro dela
        cashSales: byPM.dinheiro ?? targetFin.dinheiro ?? 0,
        cashOut: targetCashOut,
        // Sinais/pagamentos parciais de pedido recebidos neste caixa (já somados nas formas acima)
        orderPayments: targetFin.orderPaymentsTotal ?? 0,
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

  const closeRegisterOffline = async (target: CashRegister, approval: OfflineApproval) => {
    const regSales = getSalesForRegister(target).filter(s => (s as any).status !== 'cancelled');
    const regFlow = cashFlow.filter(i => i.registerId === target.id);
    const notSaleIn = (i: CashFlow) => !i.voided && !(i as any).reversalOf && !i.description.startsWith('Venda ')
      && !(i as any).orderId && !i.description.startsWith('Troca -') && !i.description.startsWith('Ajuste Venda');
    const manualCashIn = regFlow.filter(i => i.type === 'in' && affectsCashDrawer(i) && notSaleIn(i)).reduce((a, c) => a + c.amount, 0);
    const cashOut = regFlow
      .filter(i => i.type === 'out' && affectsCashDrawer(i) && !i.voided && !(i as any).reversalOf
        && !i.description.startsWith('Estorno Venda') && !i.description.startsWith('Troca -'))
      .reduce((a, c) => a + c.amount, 0);
    const fin = calculateFinancials(regSales, regFlow);
    const expected = Math.round(((target.openingBalance || 0) + fin.dinheiro + manualCashIn - cashOut) * 100) / 100;
    const counted = target.id === currentRegister?.id && countedCash.trim() !== ''
      ? Math.round(parseCurrency(countedCash) * 100) / 100
      : null;

    const r = await queueOfflineRegisterClose({
      registerId: target.id,
      countedCash: counted,
      closedBy: currentUser?.username || currentUser?.name || 'desconhecido',
      approval,
    });
    if (!r.ok) {
      toast.error(r.error || 'Não foi possível fechar o caixa.');
      return;
    }

    const closedLocal = {
      ...target,
      status: 'closed',
      closedAt: r.closedAt,
      countedCash: counted ?? expected,
      cashDifference: Math.round(((counted ?? expected) - expected) * 100) / 100,
    } as CashRegister;
    setRegisters(getRegisters());
    if (currentRegister?.id === target.id) setCurrentRegister(null);
    setIsClosing(false);
    setViewingRegister(prev => (prev?.id === target.id ? null : prev));
    setCountedCash('');
    // Comprovante calculado com os dados deste computador (sem closingSnapshot)
    handlePrintClosedRegister(closedLocal, 'both');
    setShowClosedReceipt(true);
    toast.warning('Sem internet: caixa fechado neste computador (comprovante provisório). O fechamento oficial sai quando a conexão voltar e tudo for enviado.', { duration: 9000 });
  };

  // Id do lançamento manual gerado ANTES da senha do gerente: a autorização
  // sem internet fica presa a este id e valor (ver offlineApprovalPayload)
  const pendingEntryIdRef = useRef<string | null>(null);

  const handleAddEntry = (e: React.FormEvent) => {
    e.preventDefault();
    if (!description || !amount || !currentRegister) return;
    pendingEntryIdRef.current = generateId();
    // Entrada/saída manual de caixa (reforço, retirada, sangria) é uma
    // operação sensível — exige senha gerencial/admin, assim como fechar
    // caixa e zerar histórico. Antes disso, qualquer operador registrava
    // lançamentos manuais sem nenhuma confirmação.
    setPendingCashEntryAuth(true);
  };

  const executeAddEntry = async (managerApprovalToken?: string, offlineApproval?: OfflineApproval) => {
    if (!description || !amount || !currentRegister) return;

    const _pmMap: Record<string, string> = { cash: 'Dinheiro', pix: 'Pix', debit: 'Débito', credit: 'Crédito', other: 'Outros' };
    const newEntry: CashFlow = {
      id: pendingEntryIdRef.current || generateId(),
      type,
      amount: parseCurrency(amount),
      description,
      date: new Date().toISOString(),
      registerId: currentRegister.id,
      paymentMethod: _pmMap[entryCashType] ?? 'Dinheiro',
    } as CashFlow;

    // Servidor confere a aprovação do gerente e grava (/api/cashFlow/manual) —
    // só entra na tela depois de confirmado.
    const result = await createManualCashEntry(newEntry, managerApprovalToken, offlineApproval);
    if (!result.ok) {
      toast.error(result.error || 'Não foi possível registrar o lançamento.');
      return;
    }
    pendingEntryIdRef.current = null;
    if (result.offline) {
      toast.warning('Sem internet: lançamento guardado neste computador. Ele será enviado quando a conexão voltar.', { duration: 6000 });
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
    
    // Order Payments in Flows — apenas lançamentos ativos (não estornados e não reversões)
    const orderFlows = flowsList.filter(f => f.type === 'in' && (f as any).orderId && !(f as any).voided && !(f as any).reversalOf);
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

      if (pm && pm.includes(' + ')) {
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
        // Sinal de pedido já entrou no caixa/forma em que foi pago (lançamento
        // com orderId): a venda só conta o restante
        const due = total - (Number((s as any).prepaidAmount) || 0);
        const net = due - fee; // valor da venda sem a taxa do cartão
        if (pm === 'Pix') pix += due;
        else if (pm === 'Débito') { cartao += net; debito += net; }
        else if (pm === 'Crédito') { cartao += net; credito += net; }
        else if (pm === 'Crédito Parcelado') { cartao += net; parcelado += net; }
        else if (pm === 'Cartão') { cartao += net; }
        else if (pm === 'Pagar Depois') { pagarDepois += due; }
        else dinheiro += due;
      }
    });

    const orderPaymentsTotal = orderFlows.reduce((a, b) => a + Number(b.amount || 0), 0);
    return {
      pix: Math.round(pix * 100) / 100,
      cartao: Math.round(cartao * 100) / 100,
      debito: Math.round(debito * 100) / 100,
      credito: Math.round(credito * 100) / 100,
      parcelado: Math.round(parcelado * 100) / 100,
      dinheiro: Math.round(dinheiro * 100) / 100,
      pagarDepois: Math.round(pagarDepois * 100) / 100,
      cardFees: Math.round(cardFees * 100) / 100,
      orderPaymentsTotal: Math.round(orderPaymentsTotal * 100) / 100,
    };
  };
  // --- End Helper ---

  const {
    orderPaymentFlow, manualFlowIn, totalOut, totalCashOut, currentFin,
    totalPagarDepois, salesIn, totalIn, totalPix, totalCartao, totalDebito,
    totalCredito, totalParcelado, totalCardFees, totalDinheiroIn,
    expectedDinheiro, balance, expectedTotal,
    totalVarejo, profitVarejo, totalAtacado, profitAtacado, totalFardo, profitFardo,
    totalMachineCardFees, totalNetFromCardMachine,
  } = useMemo(() => {
    const orderPaymentFlow = currentFlow.filter(i => i.type === 'in' && (i as any).orderId && !i.voided && !(i as any).reversalOf);
    const manualFlowItems = currentFlow
      .filter(i => i.type === 'in' && !i.voided && !(i as any).reversalOf && !i.description.startsWith('Venda ') && !(i as any).orderId && !i.description.startsWith('Troca -') && !i.description.startsWith('Ajuste Venda'));
    const manualFlowIn = Math.round(manualFlowItems.reduce((acc, curr) => acc + curr.amount, 0) * 100) / 100;
    const manualCashIn = Math.round(manualFlowItems.filter(i => affectsCashDrawer(i)).reduce((acc, curr) => acc + curr.amount, 0) * 100) / 100;
    const totalOut = Math.round(currentFlow
      .filter(i => i.type === 'out'
        && !i.voided
        && !(i as any).reversalOf
        && !i.description.startsWith('Estorno Venda')
        && !i.description.startsWith('Troca -'))
      .reduce((acc, curr) => acc + curr.amount, 0) * 100) / 100;
    const totalCashOut = Math.round(currentFlow
      .filter(i => i.type === 'out'
        && !i.voided
        && !(i as any).reversalOf
        && affectsCashDrawer(i)
        && !i.description.startsWith('Estorno Venda')
        && !i.description.startsWith('Troca -'))
      .reduce((acc, curr) => acc + curr.amount, 0) * 100) / 100;

    const currentFin = calculateFinancials(currentRegisterSales, currentFlow);
    const totalPagarDepois = currentFin.pagarDepois;
    // Entradas do caixa excluem a taxa de cartão (vai para a operadora, não é receita da loja)
    const salesIn = Math.round((currentRegisterSales.reduce((acc, s) => acc + s.total - (Number((s as any).cardFee) || 0) - (Number((s as any).prepaidAmount) || 0), 0) - totalPagarDepois) * 100) / 100;
    const totalIn = Math.round((salesIn + manualFlowIn + currentFin.orderPaymentsTotal) * 100) / 100;
    const totalDinheiroIn = Math.round((currentFin.dinheiro + manualCashIn) * 100) / 100;
    const expectedDinheiro = Math.round(((currentRegister?.openingBalance || 0) + totalDinheiroIn - totalCashOut) * 100) / 100;
    const balance = Math.round((totalIn - totalOut) * 100) / 100;
    const expectedTotal = Math.round(((currentRegister?.openingBalance || 0) + balance) * 100) / 100;

    let totalVarejo = 0, profitVarejo = 0, totalAtacado = 0, profitAtacado = 0, totalFardo = 0, profitFardo = 0;
    let totalMachineCardFees = 0, totalNetFromCardMachine = 0;
    currentRegisterSales.forEach(sale => {
      const feeInfo = getSaleCardFeeInfo(sale, companySettings);
      if (feeInfo.hasCard) {
        totalMachineCardFees += feeInfo.machineFee;
        totalNetFromCardMachine += feeInfo.netFromMachine;
      }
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

    totalMachineCardFees = Math.round(totalMachineCardFees * 100) / 100;
    totalNetFromCardMachine = Math.round(totalNetFromCardMachine * 100) / 100;

    return {
      orderPaymentFlow, manualFlowIn, totalOut, totalCashOut, currentFin,
      totalPagarDepois, salesIn, totalIn,
      totalPix: currentFin.pix, totalCartao: currentFin.cartao, totalDebito: currentFin.debito,
      totalCredito: currentFin.credito, totalParcelado: currentFin.parcelado, totalCardFees: currentFin.cardFees,
      totalDinheiroIn, expectedDinheiro, balance, expectedTotal,
      totalVarejo, profitVarejo, totalAtacado, profitAtacado, totalFardo, profitFardo,
      totalMachineCardFees, totalNetFromCardMachine,
    };
  }, [currentFlow, currentRegisterSales, currentRegister, productMap, companySettings]);

  const handlePrintClosedRegister = (register: any, type: 'summary' | 'sales' | 'both' = 'summary') => {
    const registerSales = sales.filter(s => {
      if ((s as any).status === 'cancelled') return false;
      if ((s as any).registerId) return (s as any).registerId === register.id;
      return new Date(s.date).getTime() >= new Date(register.openedAt).getTime();
    });
    setLastClosedSales(registerSales);

    // Saídas que tiram dinheiro da gaveta (sangria, pagamento em dinheiro…),
    // pra conta "troco + vendas em dinheiro + outras entradas − saídas"
    const registerCashOut = cashFlow
      .filter(cf => cf.registerId === register.id && cf.type === 'out'
        && !(cf as any).voided
        && affectsCashDrawer(cf)
        && !cf.description.startsWith('Estorno Venda')
        && !cf.description.startsWith('Troca -'))
      .reduce((acc, cf) => acc + cf.amount, 0);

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
        countedCash: snap.countedCash ?? register.countedCash ?? null,
        cashDifference: snap.cashDifference ?? register.cashDifference ?? null,
        closedBy: snap.closedBy ?? null,
        cashSales: snap.byPaymentMethod?.dinheiro ?? 0,
        cashOut: registerCashOut,
        orderPayments: cashFlow
          .filter(cf => cf.registerId === register.id && cf.type === 'in' && (cf as any).orderId && !cf.voided && !(cf as any).reversalOf)
          .reduce((acc, cf) => acc + (Number(cf.amount) || 0), 0),
      });
    } else {
      // Fallback para caixas antigos sem closingSnapshot
      const manualIn = cashFlow
        .filter(cf => cf.registerId === register.id && cf.type === 'in' && !cf.voided && !(cf as any).reversalOf && !cf.description.startsWith('Venda ') && !cf.description.startsWith('Troca -') && !cf.description.startsWith('Ajuste Venda') && !(cf as any).orderId)
        .reduce((acc, cf) => acc + cf.amount, 0);
      const manualCashIn = cashFlow
        .filter(cf => cf.registerId === register.id && cf.type === 'in' && affectsCashDrawer(cf) && !cf.voided && !(cf as any).reversalOf && !cf.description.startsWith('Venda ') && !cf.description.startsWith('Troca -') && !cf.description.startsWith('Ajuste Venda') && !(cf as any).orderId)
        .reduce((acc, cf) => acc + cf.amount, 0);
      const tOut = cashFlow
        .filter(cf => cf.registerId === register.id && cf.type === 'out'
          && !cf.voided
          && !(cf as any).reversalOf
          && !cf.description.startsWith('Estorno Venda')
          && !cf.description.startsWith('Troca -'))
        .reduce((acc, cf) => acc + cf.amount, 0);
      const tCashOut = cashFlow
        .filter(cf => cf.registerId === register.id && cf.type === 'out'
          && affectsCashDrawer(cf)
          && !cf.voided
          && !(cf as any).reversalOf
          && !cf.description.startsWith('Estorno Venda')
          && !cf.description.startsWith('Troca -'))
        .reduce((acc, cf) => acc + cf.amount, 0);

      const fFin = calculateFinancials(
        registerSales,
        cashFlow.filter(cf => cf.registerId === register.id)
      );

      const tInCash = Math.round(((register.openingBalance || 0) + fFin.dinheiro + manualCashIn - tCashOut) * 100) / 100;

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
        totalIn: registerSales.reduce((acc, s) => acc + s.total - (Number((s as any).cardFee) || 0) - (Number((s as any).prepaidAmount) || 0), 0) - fFin.pagarDepois + manualIn + fFin.orderPaymentsTotal,
        totalOut: tOut,
        countedCash: register.status === 'closed' ? (register.countedCash ?? null) : null,
        cashDifference: register.status === 'closed' ? (register.cashDifference ?? null) : null,
        cashSales: fFin.dinheiro,
        cashOut: tCashOut,
        orderPayments: fFin.orderPaymentsTotal,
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
        <div className="flex flex-col items-center justify-center bg-white rounded-[24px] border border-[#e7e5df] p-6 sm:p-10 text-center max-w-lg mx-auto relative overflow-hidden">
          <div className="absolute top-4 right-4">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setShowHistory(true)}
              className="text-stone-600 font-extrabold"
            >
              <Clock className="w-4 h-4" /> Histórico
            </Button>
          </div>
          <div className="w-16 h-16 bg-[#f4f3ef] rounded-2xl flex items-center justify-center mb-5">
            <Lock className="w-7 h-7 text-stone-500" />
          </div>
          <h1 className="text-[30px] leading-none font-extrabold text-zinc-900 mb-2">Caixa fechado</h1>
          <p className="text-sm font-semibold text-stone-600 mb-7">Abra o caixa para começar a registrar vendas e movimentações.</p>

          <div className="w-full space-y-3">
            <div className="text-left">
              <label className="text-xs font-extrabold text-zinc-700 mb-1.5 block">Troco inicial (R$)</label>
              <Input
                type="text"
                inputMode="numeric"
                aria-label="Troco inicial em reais"
                className="h-16 text-center text-[26px] font-extrabold tabular-nums rounded-2xl"
                value={openingBalance}
                onChange={(e) => setOpeningBalance(formatCurrencyInput(e.target.value))}
                placeholder="0,00"
              />
            </div>
            <Button
              onClick={handleOpenRegister}
              className="w-full h-14 text-base font-extrabold rounded-2xl"
            >
              <Unlock className="w-5 h-5 text-amber-400" /> Abrir caixa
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
                <Users className="w-4 h-4 text-stone-500" />
                <p className="text-[11px] font-extrabold text-stone-600 uppercase tracking-wider">
                  Outros caixas abertos ({otherOpen.length})
                </p>
              </div>
              <div className="space-y-3">
                {otherOpen.map(reg => {
                  const regSales = (salesByRegisterId.get(reg.id) ?? [])
                    .filter(s => (s as any).status !== 'cancelled' && (s as any).paymentMethod !== 'Pagar Depois');
                  const totalVendas = regSales.reduce((a, s) => a + s.total - (Number((s as any).cardFee) || 0) - (Number((s as any).prepaidAmount) || 0), 0);
                  const qtdVendas = regSales.length;
                  return (
                    <button
                      key={reg.id}
                      type="button"
                      onClick={() => setViewingRegister(reg)}
                      className="w-full flex items-center justify-between bg-white rounded-[18px] border border-[#e7e5df] p-4 hover:border-[#d6d3cc] transition-colors text-left"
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
    <div className="cx-page animate-in fade-in duration-500">
      <div className="cx-head">
        <div>
          <div className="cx-title">
            <h1>Caixa</h1>
            <span className="cx-open"><i /> Aberto</span>
          </div>
          <p className="cx-sub">
            Desde {format(new Date(currentRegister.openedAt), "dd/MM 'às' HH:mm", { locale: ptBR })}
            {currentRegister.operatorName && (
              <> · <b>{currentRegister.operatorName}</b></>
            )}
          </p>
        </div>
        <div className="cx-actions">
          <button type="button" className="cx-btn" onClick={() => setShowHistory(true)}>
            <Clock /> Histórico
          </button>
          <button type="button" className="cx-btn" onClick={() => handlePrintClosedRegister(currentRegister, 'summary')}>
            <FileText /> Resumo
          </button>
          <button type="button" className="cx-btn" onClick={() => handlePrintClosedRegister(currentRegister, 'sales')}>
            <FileText /> Lista de vendas
          </button>
          <button type="button" className="cx-btn" onClick={() => handlePrintClosedRegister(currentRegister, 'both')}>
            <Printer /> Resumo + vendas
          </button>
          <button type="button" className="cx-btn is-danger" onClick={() => { setCountedCash(''); setIsClosing(true); }}>
            <Lock /> Fechar caixa
          </button>
        </div>
      </div>

      {otherOpenRegisters.length > 0 && (
        <section className="gs-card cx-others">
          <p className="cx-others-title"><Unlock className="w-4 h-4" /> Outros caixas abertos</p>
          <div className="cx-others-grid">
            {otherOpenRegisters.map(reg => {
              // Usa cashflow (sempre carregado) — não depende de sales para evitar mostrar R$ 0,00
              const regFlow = cashFlow.filter(i => i.registerId === reg.id);
              const regFlowIn = regFlow.filter(i => i.type === 'in' && !i.voided).reduce((acc, i) => acc + i.amount, 0);
              const regOut = regFlow.filter(i => i.type === 'out' && !i.description.startsWith('Estorno Venda')).reduce((acc, i) => acc + i.amount, 0);
              return (
                <button key={reg.id} type="button" onClick={() => setViewingRegister(reg)} className="cx-other">
                  <span className="cx-av">{(reg.operatorName || '?')[0].toUpperCase()}</span>
                  <span className="min-w-0">
                    <b className="truncate">{reg.operatorName || 'Operador'}</b>
                    <small>Aberto às {format(new Date(reg.openedAt), 'HH:mm')} · ver detalhes</small>
                  </span>
                  <span className="cx-other-val">
                    {formatCurrency(regFlowIn)}
                    {regOut > 0 && <small>−{formatCurrency(regOut)}</small>}
                  </span>
                </button>
              );
            })}
          </div>
        </section>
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
                    <p className="text-[10px] text-gray-500 uppercase font-bold leading-tight">Gaveta (esperado)</p>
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
                        {totalMachineCardFees > 0 && (
                          <div className="pt-0.5 border-t border-emerald-200 space-y-0.5">
                            <div className="flex justify-between text-[9px]"><span className="text-red-500 font-bold">Taxa Ton</span><span className="font-bold text-red-600">−{formatCurrency(totalMachineCardFees)}</span></div>
                            <div className="flex justify-between text-[9px]"><span className="text-emerald-700 font-black">Recebe máq.</span><span className="font-black text-emerald-700">{formatCurrency(totalNetFromCardMachine)}</span></div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="col-span-2 md:col-span-1 bg-zinc-900 p-2 md:p-4 rounded-xl text-stone-50">
                    <p className="text-[10px] text-zinc-400 uppercase font-extrabold leading-tight">Total geral</p>
                    <p className="font-display text-base sm:text-xl font-extrabold tabular-nums text-amber-400 mt-1">{formatCurrency(expectedTotal)}</p>
                    {totalPagarDepois > 0 && <p className="text-[10px] font-semibold text-zinc-400 mt-1">+ {formatCurrency(totalPagarDepois)} pagar depois</p>}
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

                {/* Contagem da gaveta — sem ela o comprovante não confirma se o caixa fechou certo */}
                {(() => {
                  const typed = countedCash.trim() !== '';
                  const counted = parseCurrency(countedCash) || 0;
                  const diff = counted - expectedDinheiro;
                  const ok = Math.abs(diff) < 0.005;
                  return (
                    <div className="mb-4 rounded-2xl border border-[#e7e5df] bg-white p-3 sm:p-4">
                      <label htmlFor="counted-cash" className="text-xs font-extrabold text-zinc-700">Dinheiro contado na gaveta</label>
                      <div className="mt-1.5 flex flex-col gap-2 sm:flex-row sm:items-center">
                        <Input
                          id="counted-cash"
                          type="text"
                          inputMode="numeric"
                          placeholder="0,00"
                          value={countedCash}
                          onChange={e => setCountedCash(formatCurrencyInput(e.target.value))}
                          className="h-12 text-lg font-extrabold tabular-nums sm:max-w-[200px]"
                        />
                        <div className="flex-1 text-[13px] font-bold text-stone-600">
                          Esperado na gaveta: <span className="text-zinc-900 tabular-nums">{formatCurrency(expectedDinheiro)}</span>
                          {typed && (
                            <span className={`ml-2 inline-flex rounded-md px-2 py-0.5 text-xs font-extrabold ${ok ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'}`}>
                              {ok ? 'Caixa confere' : `${diff > 0 ? 'Sobra' : 'Falta'} ${formatCurrency(Math.abs(diff))}`}
                            </span>
                          )}
                        </div>
                      </div>
                      {!typed && <p className="mt-1.5 text-[11px] font-semibold text-stone-500">Conte o dinheiro da gaveta e digite o valor para fechar.</p>}
                    </div>
                  );
                })()}

                {/* Botões — empilhados no mobile */}
                <div className="flex flex-col-reverse sm:flex-row gap-2 sm:gap-3 sm:justify-end">
                  <Button variant="outline" onClick={() => setIsClosing(false)} className="h-12 px-6 rounded-xl border-red-200 text-red-700 hover:bg-red-100">
                    Cancelar
                  </Button>
                  <Button onClick={handleConfirmClose} disabled={isSubmittingClose || countedCash.trim() === ''} className="h-12 px-6 sm:px-8 rounded-xl bg-red-600 hover:bg-red-700 text-white font-bold shadow-md shadow-red-600/20 disabled:opacity-60 disabled:cursor-not-allowed">
                    {isSubmittingClose ? 'Fechando...' : 'Confirmar Fechamento'}
                  </Button>
                </div>
              </CardContent>
            </Card>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Resumo: total, gaveta, entradas/saídas e formas de pagamento */}
      {(() => {
        const [int, cents] = formatCurrency(expectedTotal).split(',');
        const methods = ([
          { key: 'Dinheiro', label: 'Dinheiro / outros', value: totalDinheiroIn, color: '#34c759' },
          { key: 'Pix', label: 'Pix', value: totalPix, color: '#30b0c7' },
          { key: 'Cartão', label: 'Cartão', value: totalCartao, color: '#af52de' },
          { key: 'Fiado', label: 'Pagar depois', value: totalPagarDepois, color: '#ff9500' },
        ]).filter(m => m.value >= 0.005);
        const methodsTotal = methods.reduce((s, m) => s + m.value, 0);
        return (
          <section className="gs-card cx-hero" aria-label="Resumo do caixa">
            <div className="cx-hero-left">
              <span className="cx-label">Total no caixa</span>
              <span className={`cx-big ${expectedTotal < 0 ? 'is-neg' : ''}`}>{int}<span className="cx-cents">,{cents}</span></span>
              <span className="cx-hero-note">Tudo que entrou (dinheiro, Pix e cartão) menos as saídas, com o troco inicial</span>
              <div className="cx-facts">
                <div className="cx-fact is-cash">
                  <span>Dinheiro na gaveta</span>
                  <b>{formatCurrency(expectedDinheiro)}</b>
                </div>
                <div className="cx-fact is-in">
                  <span>Entradas</span>
                  <b>{formatCurrency(totalIn)}</b>
                </div>
                <div className="cx-fact is-out">
                  <span>Saídas</span>
                  <b>{formatCurrency(totalOut)}</b>
                </div>
              </div>
            </div>
            <div className="cx-hero-right">
              <span className="cx-label">Formas de pagamento</span>
              {methods.length > 0 && methodsTotal > 0 ? (
                <div className="cx-methods">
                  <Donut
                    parts={methods.map(m => ({ value: m.value, color: m.color }))}
                    center={formatCurrency(methodsTotal).replace('R$', '').trim()}
                    caption="Recebido"
                  />
                  <div className="cx-legend">
                    {methods.map(m => (
                      <React.Fragment key={m.key}>
                        <div className="cx-lg">
                          <i style={{ background: m.color }} />
                          <span>{m.label}</span>
                          <em>{Math.round((m.value / methodsTotal) * 100)}%</em>
                          <b>{formatCurrency(m.value)}</b>
                        </div>
                        {m.key === 'Cartão' && (totalDebito > 0 || totalCredito > 0 || totalParcelado > 0) && (
                          <div className="cx-lg-sub">
                            {totalDebito > 0 && <span>Débito <b>{formatCurrency(totalDebito)}</b></span>}
                            {totalCredito > 0 && <span>Crédito <b>{formatCurrency(totalCredito)}</b></span>}
                            {totalParcelado > 0 && <span>Parcelado <b>{formatCurrency(totalParcelado)}</b></span>}
                          </div>
                        )}
                      </React.Fragment>
                    ))}
                  </div>
                </div>
              ) : (
                <p className="cx-empty-methods">Nenhum recebimento neste caixa ainda</p>
              )}
              <div className="cx-chips">
                <span className="cx-chip">Troco inicial <b>{formatCurrency(currentRegister.openingBalance)}</b></span>
                {totalMachineCardFees > 0 && (
                  <>
                    <span className="cx-chip">Taxa Ton <b>−{formatCurrency(totalMachineCardFees)}</b></span>
                    <span className="cx-chip" style={{ background: '#ecfdf5', borderColor: '#a7f3d0', color: '#065f46' }}>
                      Recebe da máquina (líquido) <b style={{ color: '#047857' }}>{formatCurrency(totalNetFromCardMachine)}</b>
                    </span>
                  </>
                )}
                {totalPagarDepois > 0 && <span className="cx-chip is-warn">A receber (pagar depois) <b>{formatCurrency(totalPagarDepois)}</b></span>}
              </div>
            </div>
          </section>
        );
      })()}

      {/* Aviso saldo negativo */}
      {expectedDinheiro < 0 && (
        <div className="cx-alert">
          <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
          <div>
            <b>Saldo em dinheiro negativo: {formatCurrency(expectedDinheiro)}</b>
            <p>As saídas registradas superam as entradas em dinheiro. Verifique as movimentações manuais.</p>
          </div>
        </div>
      )}

      <div className="cx-body">
        <section className="gs-card cx-new">
          <div className="cx-card-head"><h2>Novo lançamento</h2></div>
          <form onSubmit={handleAddEntry} className="cx-form">
            <div role="group" aria-label="Tipo de lançamento" className="cx-seg is-type">
              <button type="button" className="is-in" aria-pressed={type === 'in'} onClick={() => setType('in')}>
                <Plus className="w-4 h-4" /> Entrada
              </button>
              <button type="button" className="is-out" aria-pressed={type === 'out'} onClick={() => setType('out')}>
                <Minus className="w-4 h-4" /> Saída
              </button>
            </div>
            <div>
              <label className="cx-form-label">Forma de pagamento</label>
              <div className="cx-seg is-wrap" role="group" aria-label="Forma de pagamento">
                {([
                  { key: 'cash',   label: 'Dinheiro' },
                  { key: 'pix',    label: 'Pix' },
                  { key: 'debit',  label: 'Débito' },
                  { key: 'credit', label: 'Crédito' },
                  { key: 'other',  label: 'Outros' },
                ] as const).map(opt => (
                  <button
                    key={opt.key}
                    type="button"
                    aria-pressed={entryCashType === opt.key}
                    onClick={() => setEntryCashType(opt.key)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label className="cx-form-label">Descrição</label>
              <Input
                required
                placeholder="Ex: Pagamento fornecedor"
                value={description}
                onChange={e => setDescription(e.target.value)}
                className="h-11"
              />
            </div>
            <div>
              <label className="cx-form-label">Valor (R$)</label>
              <Input
                type="text"
                inputMode="numeric"
                required
                placeholder="0,00"
                value={amount}
                onChange={e => setAmount(formatCurrencyInput(e.target.value))}
                className="h-12 text-lg font-semibold tabular-nums"
              />
            </div>
            <button type="submit" className={`cx-submit ${type === 'in' ? 'is-in' : 'is-out'}`}>
              {type === 'in' ? 'Registrar entrada' : 'Registrar saída'}
            </button>
          </form>
        </section>

        {(() => {
          const isSaleFlow = (item: CashFlow) => item.description.startsWith('Venda ') || !!(item as any).orderId
            || item.description.startsWith('Troca -') || item.description.startsWith('Ajuste Venda') || item.description.startsWith('Estorno Venda');
          const shown = currentFlow.filter(item =>
            flowFilter === 'all' ? true : flowFilter === 'sales' ? isSaleFlow(item) : !isSaleFlow(item));
          return (
            <section className="gs-card overflow-hidden">
              <div className="cx-card-head">
                <h2>Movimentações <span className="cx-count">{currentFlow.length > 0 ? `· ${currentFlow.length}` : ''}</span></h2>
                {currentFlow.length > 0 && (
                  <div className="cx-seg is-filter" role="group" aria-label="Filtrar movimentações">
                    <button type="button" aria-pressed={flowFilter === 'all'} onClick={() => setFlowFilter('all')}>Todas</button>
                    <button type="button" aria-pressed={flowFilter === 'sales'} onClick={() => setFlowFilter('sales')}>Vendas</button>
                    <button type="button" aria-pressed={flowFilter === 'manual'} onClick={() => setFlowFilter('manual')}>Manuais</button>
                  </div>
                )}
              </div>
              {shown.length > 0 ? (
                <div className="cx-flow">
                  {shown.map(item => {
                    const isCancelledSale = cancelledFlowIds.has(item.id);
                    const isVoided = !!(item as any).voided;
                    const isReversal = !!(item as any).reversalOf;
                    const isManual = !item.description.startsWith('Venda ') && !(item as any).orderId && !item.description.startsWith('Troca -') && !item.description.startsWith('Ajuste Venda') && !item.description.startsWith('Estorno Venda') && !isReversal;
                    const off = isCancelledSale || isVoided;
                    return (
                      <div key={item.id} className="cx-row">
                        <time>{format(new Date(item.date), 'HH:mm')}</time>
                        <span className={`cx-dot ${off ? 'is-off' : item.type === 'out' ? 'is-out' : ''}`} />
                        <div className="cx-desc">
                          <p className={off ? 'is-off' : ''}>{item.description}</p>
                          {isCancelledSale && <span className="cx-tag is-red">Cancelada</span>}
                          {isVoided && <span className="cx-tag is-orange">Estornado</span>}
                          {isReversal && <span className="cx-tag is-blue">Estorno</span>}
                          {(item as any).paymentMethod && !off && (
                            <span className="cx-tag">{(item as any).paymentMethod}</span>
                          )}
                          {isManual && !isVoided && (
                            <button
                              type="button"
                              className="cx-undo"
                              onClick={async () => {
                                if (!confirm(`Estornar "${item.description}" de ${formatCurrency(item.amount)}?`)) return;
                                const result = await voidCashFlowEntry(item.id, 'Estorno manual pelo operador');
                                if (!result.ok) alert(result.error || 'Erro ao estornar');
                              }}
                            >
                              Estornar
                            </button>
                          )}
                        </div>
                        <span className={`cx-amt ${off ? 'is-off' : item.type === 'out' ? 'is-out' : ''}`}>
                          {item.type === 'in' ? '+' : '−'} {formatCurrency(item.amount)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="cx-empty">
                  {currentFlow.length === 0 ? 'Nenhum movimento registrado neste caixa.' : 'Nada nesse filtro.'}
                </div>
              )}
            </section>
          );
        })()}
      </div>
      {/* Vendas Canceladas */}
      {cancelledRegisterSales.length > 0 && (
        <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }}>
          <Card className="cx-panel">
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
          <Card className="cx-panel">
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
        <Card className="cx-panel">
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
        {/* Comprovante de fechamento de caixa (80 mm, só na impressão) */}
        <div id="cashier-closure-receipt" className="hidden print:block w-full mx-auto bg-white px-1 font-sans text-black leading-[1.35]">
          {lastClosedData && (() => {
            const d = lastClosedData;
            const salesTotal = lastClosedSales.reduce((acc, s) => acc + (Number(s.total) || 0), 0);
            const salesCount = lastClosedSales.length;
            const itemsCount = lastClosedSales.reduce((acc, s) => acc + (s.items || []).reduce((a, i) => a + (Number(i.quantity) || 0), 0), 0);
            const diff = d.cashDifference == null ? null : Number(d.cashDifference);
            // Conferência da gaveta: troco + vendas em dinheiro + outras entradas − saídas = esperado.
            // "Outras entradas" sai da diferença, então a conta sempre fecha com o esperado salvo.
            const opening = Number(d.openingBalance) || 0;
            const cashSales = Number(d.cashSales) || 0;
            const cashOut = Number(d.cashOut) || 0;
            const expected = Number(d.totalInCash) || 0;
            const otherCashIn = Math.max(0, expected - opening - cashSales + cashOut);
            const confere = diff != null && Math.abs(diff) < 0.005;
            // Resumo: o que não é item (entrega, taxa de cartão, desconto) fecha a conta com o total
            const itemsTotal = (Number(d.totalVarejo) || 0) + (Number(d.totalAtacado) || 0) + (Number(d.totalFardo) || 0);
            const salesExtras = Math.round((salesTotal - itemsTotal) * 100) / 100;
            // Formas de pagamento: o que entrou no caixa (vendas + pagamentos de pedidos)
            const received = Math.round((cashSales + (Number(d.totalPix) || 0) + (Number(d.totalCard) || 0)) * 100) / 100;
            const orderPayments = Math.round((Number(d.orderPayments) || 0) * 100) / 100;
            return (
              <>
                <RcptHeader company={companySettings} title="Fechamento de caixa" />

                <div className="mt-2 space-y-[2px]">
                  {d.operatorName && <RcptRow label="Operador" value={String(d.operatorName).toUpperCase()} />}
                  <RcptRow label="Abertura" value={fmtDateTime(d.openedAt)} />
                  <RcptRow label="Fechamento" value={fmtDateTime(d.closedAt)} />
                  {d.closedBy && <RcptRow label="Fechado por" value={String(d.closedBy)} />}
                </div>

                <RcptSection title="1. Resumo de vendas">
                  <RcptRow label="Varejo" value={formatCurrency(d.totalVarejo)} />
                  <RcptRow label="Atacado" value={formatCurrency(d.totalAtacado)} />
                  {(Number(d.totalFardo) || 0) > 0.004 && <RcptRow label="Fardo / Caixa" value={formatCurrency(d.totalFardo)} />}
                  {/* O total da venda também tem entrega, taxa de cartão e desconto —
                      sem esta linha, Varejo + Atacado + Fardo não fechava com o total. */}
                  {Math.abs(salesExtras) > 0.009 && (
                    <RcptRow label="Entregas, taxas e descontos" value={`${salesExtras < 0 ? '− ' : ''}${formatCurrency(Math.abs(salesExtras))}`} />
                  )}
                  <RcptRow label={<span className="font-black">Total vendido</span>} value={<span className="font-black">{formatCurrency(salesTotal)}</span>} />
                  <p className="text-[10px] font-bold">
                    {salesCount} {salesCount === 1 ? 'venda' : 'vendas'} · {itemsCount.toLocaleString('pt-BR')} {itemsCount === 1 ? 'item' : 'itens'}
                    {salesCount > 0 ? ` · ticket médio ${formatCurrency(salesTotal / salesCount)}` : ''}
                  </p>
                </RcptSection>

                <RcptSection title="2. Como os clientes pagaram">
                  <RcptRow label="Dinheiro" value={formatCurrency(cashSales)} />
                  <RcptRow label="Pix" value={formatCurrency(d.totalPix)} />
                  <RcptRow label="Cartão" value={formatCurrency(d.totalCard)} />
                  {d.totalDebito > 0 && <RcptRow sub label="Débito" value={formatCurrency(d.totalDebito)} />}
                  {d.totalCredito > 0 && <RcptRow sub label="Crédito" value={formatCurrency(d.totalCredito)} />}
                  {d.totalParcelado > 0 && <RcptRow sub label="Parcelado" value={formatCurrency(d.totalParcelado)} />}
                  {d.totalCardFees > 0 && <RcptRow sub label="Taxa de cartão cobrada" value={formatCurrency(d.totalCardFees)} />}
                  <div className="border-t border-black pt-0.5 mt-0.5">
                    <RcptRow label={<span className="font-black">Total recebido</span>} value={<span className="font-black">{formatCurrency(received)}</span>} />
                  </div>
                  {/* Sinal/pagamento parcial de pedido entra no caixa na hora, mas
                      só vira venda quando o pedido é finalizado — por isso o
                      recebido pode passar do "Total vendido". */}
                  {orderPayments > 0.009 && (
                    <RcptRow sub label="inclui pagamentos de pedidos" value={formatCurrency(orderPayments)} />
                  )}
                  {d.totalPagarDepois > 0 && <RcptRow label="Fiado (a receber)" value={formatCurrency(d.totalPagarDepois)} />}
                </RcptSection>

                <RcptSection title="3. Conferência da gaveta">
                  <RcptRow label="Troco inicial" value={formatCurrency(opening)} />
                  <RcptRow label="+ Recebido em dinheiro" value={formatCurrency(cashSales)} />
                  <RcptRow label="+ Outras entradas" value={formatCurrency(otherCashIn)} />
                  <RcptRow label="− Sangrias / saídas" value={formatCurrency(cashOut)} />
                  <div className="border-t border-black pt-0.5">
                    <RcptRow label={<span className="font-black">= Esperado na gaveta</span>} value={<span className="font-black">{formatCurrency(expected)}</span>} />
                  </div>
                </RcptSection>

                <RcptSection title="4. Fechamento">
                  {d.countedCash != null ? (
                    <>
                      <RcptRow label="Contado pelo operador" value={formatCurrency(d.countedCash)} />
                      <RcptRow
                        label="Diferença"
                        value={confere ? formatCurrency(0) : `${(diff ?? 0) > 0 ? 'Sobra +' : 'Falta −'} ${formatCurrency(Math.abs(diff ?? 0))}`}
                      />
                      <div className={`mt-1.5 py-1 text-center text-[13px] font-black uppercase tracking-wider ${confere ? 'border-2 border-black' : 'bg-black text-white'}`} style={PRINT_EXACT}>
                        {confere ? '✓ Caixa confere' : '⚠ Conferir diferença'}
                      </div>
                    </>
                  ) : (
                    <p className="text-[11px] font-bold">Caixa ainda aberto — contagem da gaveta não registrada.</p>
                  )}
                </RcptSection>

                {/* Resultado: o total vendido de novo, no fim, e o lucro real.
                    Taxa de cartão vai pra operadora (não é receita da loja);
                    custo = receita dos itens − lucro dos itens (custo da venda).
                    Desconto na venda já sai do total, então entra no lucro. */}
                {(() => {
                  const itemsRevenue = (Number(d.totalVarejo) || 0) + (Number(d.totalAtacado) || 0) + (Number(d.totalFardo) || 0);
                  const itemsProfit = (Number(d.profitVarejo) || 0) + (Number(d.profitAtacado) || 0) + (Number(d.profitFardo) || 0);
                  const cost = Math.max(0, itemsRevenue - itemsProfit);
                  const cardFees = Number(d.totalCardFees) || 0;
                  const netSales = salesTotal - cardFees;
                  const realProfit = netSales - cost;
                  const margin = netSales > 0 ? (realProfit / netSales) * 100 : 0;
                  return (
                    <RcptSection title="5. Resultado do caixa">
                      <RcptRow label={<span className="font-black">Total vendido</span>} value={<span className="font-black">{formatCurrency(salesTotal)}</span>} />
                      {cardFees > 0 && <RcptRow label="− Taxa de cartão" value={formatCurrency(cardFees)} />}
                      <RcptRow label="− Custo dos produtos" value={formatCurrency(cost)} />
                      <div className="mt-1 border-2 border-black px-1.5 py-1">
                        <RcptRow
                          label={<span className="text-[13px] font-black uppercase">Lucro real</span>}
                          value={<span className="text-[13px] font-black">{formatCurrency(realProfit)}</span>}
                        />
                        <p className="text-right text-[10px] font-bold">margem {margin.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%</p>
                      </div>
                    </RcptSection>
                  );
                })()}

                <div className="mt-8 grid grid-cols-2 gap-4 text-center">
                  <div>
                    <div className="h-px bg-black" />
                    <p className="mt-1 text-[9px] font-bold uppercase">Operador</p>
                  </div>
                  <div>
                    <div className="h-px bg-black" />
                    <p className="mt-1 text-[9px] font-bold uppercase">Conferido por</p>
                  </div>
                </div>
                <p className="mt-3 text-center text-[9px] font-bold">Impresso em {new Date().toLocaleString('pt-BR')}</p>
              </>
            );
          })()}
        </div>

        {/* Relatório de vendas do caixa (80 mm, só na impressão) — uma venda
            por bloco, com os itens dentro, em vez de uma tabela de 6 colunas
            que não cabia na bobina. */}
        <div id="cashier-sales-report" className="hidden print:block w-full mx-auto bg-white px-1 font-sans text-black leading-[1.3]">
          {lastClosedData && (() => {
            const d = lastClosedData;
            const sorted = [...lastClosedSales].sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
            const total = sorted.reduce((acc, s) => acc + (Number(s.total) || 0), 0);
            const itemsCount = sorted.reduce((acc, s) => acc + (s.items || []).reduce((a, i) => a + (Number(i.quantity) || 0), 0), 0);
            const byMethod = new Map<string, { count: number; total: number }>();
            for (const s of sorted) {
              const key = s.paymentMethod || 'Não informado';
              const cur = byMethod.get(key) || { count: 0, total: 0 };
              byMethod.set(key, { count: cur.count + 1, total: cur.total + (Number(s.total) || 0) });
            }
            const money = (v: number) => formatCurrency(v).replace('R$', '').trim();
            return (
              <>
                <RcptHeader
                  company={companySettings}
                  title="Relatório de vendas"
                  subtitle={`Caixa ${fmtDateTime(d.openedAt)} até ${fmtDateTime(d.closedAt)}${d.operatorName ? ` · ${String(d.operatorName).toUpperCase()}` : ''}`}
                />

                <div className="mt-2">
                  {sorted.length === 0 && <p className="py-3 text-center text-[11px] font-bold">Nenhuma venda neste caixa.</p>}
                  {sorted.map((sale, n) => (
                    <div key={sale.id} className="border-b border-dashed border-black py-1.5">
                      <div className="flex items-baseline justify-between gap-2 text-[12px] font-black">
                        <span>#{n + 1} · {new Date(sale.date).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span>
                        <span className="tabular-nums">{formatCurrency(sale.total)}</span>
                      </div>
                      <p className="text-[10px] font-bold uppercase">
                        {sale.paymentMethod || 'Não informado'}
                        {sale.customerName && !/cliente padr/i.test(sale.customerName) ? ` · ${sale.customerName}` : ''}
                      </p>
                      <div className="mt-0.5 space-y-[1px]">
                        {(sale.items || []).map((rawItem, idx) => {
                          const item = resolveItemData(rawItem);
                          return (
                            <div key={idx} className="flex items-start justify-between gap-2 text-[11px] font-bold">
                              <span className="min-w-0 flex-1">{Number(item.quantity).toLocaleString('pt-BR')}x {item.name}</span>
                              <span className="shrink-0 tabular-nums">{money(item.price * item.quantity)}</span>
                            </div>
                          );
                        })}
                        {Number((sale as any).discount) > 0 && (
                          <div className="flex justify-between text-[10px] font-bold"><span>Desconto</span><span className="tabular-nums">− {money(Number((sale as any).discount))}</span></div>
                        )}
                        {Number(sale.deliveryFee) > 0 && (
                          <div className="flex justify-between text-[10px] font-bold"><span>Entrega</span><span className="tabular-nums">{money(Number(sale.deliveryFee))}</span></div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                <RcptSection title="Por forma de pagamento">
                  {[...byMethod.entries()].map(([method, v]) => (
                    <RcptRow key={method} label={`${method} (${v.count})`} value={formatCurrency(v.total)} />
                  ))}
                </RcptSection>

                <div className="mt-3 border-y-2 border-black py-1.5">
                  <RcptRow strong label="TOTAL DE VENDAS" value={formatCurrency(total)} />
                  <p className="text-[10px] font-bold">{sorted.length} {sorted.length === 1 ? 'venda' : 'vendas'} · {itemsCount.toLocaleString('pt-BR')} {itemsCount === 1 ? 'item' : 'itens'}</p>
                </div>
                <p className="mt-3 text-center text-[9px] font-bold">Impresso em {new Date().toLocaleString('pt-BR')}</p>
              </>
            );
          })()}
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
        onSuccess={(auth) => {
          setPendingManagerAuth(false);
          handleCloseRegister(registerPendingClosure || currentRegister, auth.offlineApproval);
        }}
        offlinePayload={() => offlineApprovalPayload.registerClose({ registerId: (registerPendingClosure || currentRegister)?.id || '' })}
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
          const vrManualIn = vrFlow.filter(i => i.type === 'in' && !i.voided && !(i as any).reversalOf && !i.description.startsWith('Venda ') && !i.description.startsWith('Troca -') && !i.description.startsWith('Ajuste Venda') && !(i as any).orderId).reduce((a, i) => a + i.amount, 0);
          const vrManualCashIn = vrFlow.filter(i => i.type === 'in' && affectsCashDrawer(i) && !i.voided && !(i as any).reversalOf && !i.description.startsWith('Venda ') && !i.description.startsWith('Troca -') && !i.description.startsWith('Ajuste Venda') && !(i as any).orderId).reduce((a, i) => a + i.amount, 0);
          const vrOut = vrFlow.filter(i => i.type === 'out' && !i.voided && !(i as any).reversalOf && !i.description.startsWith('Estorno Venda') && !i.description.startsWith('Troca -')).reduce((a, i) => a + i.amount, 0);
          const vrCashOut = vrFlow.filter(i => i.type === 'out' && affectsCashDrawer(i) && !i.voided && !(i as any).reversalOf && !i.description.startsWith('Estorno Venda') && !i.description.startsWith('Troca -')).reduce((a, i) => a + i.amount, 0);

          const vrFin = calculateFinancials(vrSales, vrFlow);
          const vrSalesIn = Math.round((vrSales.reduce((a, s) => a + (Number(s.total) || 0) - (Number((s as any).cardFee) || 0) - (Number((s as any).prepaidAmount) || 0), 0) - vrFin.pagarDepois) * 100) / 100;
          const vrTotalIn = Math.round((vrSalesIn + vrManualIn + vrFin.orderPaymentsTotal) * 100) / 100;
          const vrTotal = Math.round(((vr.openingBalance || 0) + vrTotalIn - vrOut) * 100) / 100;
          const vrPix = vrFin.pix;
          const vrCard = vrFin.cartao;
          const vrDebito = vrFin.debito;
          const vrCredito = vrFin.credito;
          const vrParcelado = vrFin.parcelado;
          const vrCardFees = vrFin.cardFees;
          const vrDinheiro = Math.round(((vr.openingBalance || 0) + vrFin.dinheiro + vrManualCashIn - vrCashOut) * 100) / 100;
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
                          <div className="bg-indigo-50 rounded-xl p-3 border border-indigo-100">
                            <p className="text-[10px] text-indigo-600 uppercase font-bold">Cartão</p>
                            <p className="text-sm font-black text-indigo-700 mt-1">{formatCurrency(vrCard)}</p>
                            {(vrDebito > 0 || vrCredito > 0 || vrParcelado > 0) && (
                              <div className="mt-1.5 pt-1.5 border-t border-indigo-200 space-y-0.5">
                                {vrDebito > 0 && <div className="flex justify-between text-[9px]"><span className="text-indigo-400">Débito</span><span className="font-bold text-indigo-600">{formatCurrency(vrDebito)}</span></div>}
                                {vrCredito > 0 && <div className="flex justify-between text-[9px]"><span className="text-indigo-400">Crédito</span><span className="font-bold text-indigo-600">{formatCurrency(vrCredito)}</span></div>}
                                {vrParcelado > 0 && <div className="flex justify-between text-[9px]"><span className="text-indigo-400">Parcelado</span><span className="font-bold text-indigo-600">{formatCurrency(vrParcelado)}</span></div>}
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
          await executeAddEntry(auth.approvalToken, auth.offlineApproval);
        }}
        offlinePayload={() => offlineApprovalPayload.cashEntry({
          id: pendingEntryIdRef.current || '',
          type,
          amount: parseCurrency(amount || '0'),
          registerId: currentRegister?.id || '',
        })}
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
