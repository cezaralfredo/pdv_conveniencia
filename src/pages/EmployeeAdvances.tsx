import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  getEmployees, getEmployeeAdvances, getEmployeeSettlements, ensureEmployeesLoaded, isEmployeesLoaded,
  saveEmployee, createEmployeeAdvance, voidEmployeeAdvance, settleEmployee, finalizeEmployeeAdvance,
  getRegisters, getCurrentRegister, getCompanySettings,
  Employee, EmployeeAdvance, EmployeeSettlement, EmployeeAdvancePaymentMethod,
} from '@/store/data';
import { useDataSync } from '@/hooks/useDataSync';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent } from '@/components/ui/card';
import { AdminAuthModal } from '@/components/AdminAuthModal';
import {
  Plus, Search, Edit, X, HandCoins, Users, Wallet, Receipt, Printer, Ban, CheckCircle2, CalendarCheck, Clock,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { formatCurrency, parseCurrency, formatCurrencyInput, formatPhone, generateId } from '@/lib/utils';
import { printEmployeeAdvanceReceipt } from '@/lib/print';
import { toast } from 'sonner';

const OUTSIDE_REGISTER = '__outside__';
const PAYMENT_METHODS: EmployeeAdvancePaymentMethod[] = ['Dinheiro', 'Pix'];

const toInputMoney = (n?: number | null) => (n ? n.toFixed(2).replace('.', ',') : '');
const fmtDateTime = (iso: string) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });

function Modal({ open, onClose, children, maxWidth = 'max-w-lg' }: { open: boolean; onClose: () => void; children: React.ReactNode; maxWidth?: string }) {
  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
          className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4"
          onClick={e => { if (e.target === e.currentTarget) onClose(); }}
        >
          <motion.div initial={{ scale: 0.95, y: 20 }} animate={{ scale: 1, y: 0 }} exit={{ scale: 0.95, y: 20 }}
            className={`bg-white rounded-2xl p-6 w-full ${maxWidth} shadow-2xl max-h-[90vh] overflow-y-auto`}>
            {children}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function ModalHeader({ title, subtitle, onClose }: { title: string; subtitle?: string; onClose: () => void }) {
  return (
    <div className="flex justify-between items-start mb-5">
      <div>
        <h3 className="text-xl font-bold text-gray-900">{title}</h3>
        {subtitle && <p className="text-sm text-gray-500 mt-0.5">{subtitle}</p>}
      </div>
      <button onClick={onClose} className="text-gray-400 hover:text-gray-600"><X className="w-6 h-6" /></button>
    </div>
  );
}

function StatusBadge({ status }: { status: EmployeeAdvance['status'] }) {
  if (status === 'open') return <span className="inline-flex items-center gap-1 text-[10px] font-black uppercase px-2 py-1 rounded-full bg-amber-100 text-amber-700"><Clock className="w-3 h-3" /> Em aberto</span>;
  if (status === 'settled') return <span className="inline-flex items-center gap-1 text-[10px] font-black uppercase px-2 py-1 rounded-full bg-emerald-100 text-emerald-700"><CheckCircle2 className="w-3 h-3" /> Descontado</span>;
  if (status === 'repaid') return <span className="inline-flex items-center gap-1 text-[10px] font-black uppercase px-2 py-1 rounded-full bg-blue-100 text-blue-700"><CheckCircle2 className="w-3 h-3" /> Pago pelo funcionário</span>;
  return <span className="inline-flex items-center gap-1 text-[10px] font-black uppercase px-2 py-1 rounded-full bg-gray-100 text-gray-500"><Ban className="w-3 h-3" /> Anulado</span>;
}

export default function EmployeeAdvances() {
  const [employees, setEmployees] = useState<Employee[]>(getEmployees());
  const [advances, setAdvances] = useState<EmployeeAdvance[]>(getEmployeeAdvances());
  const [settlements, setSettlements] = useState<EmployeeSettlement[]>(getEmployeeSettlements());
  const [registers, setRegisters] = useState(getRegisters());
  const [loading, setLoading] = useState(() => !isEmployeesLoaded());
  const [search, setSearch] = useState('');
  const [showInactive, setShowInactive] = useState(false);

  // Funcionário (criar/editar)
  const [employeeForm, setEmployeeForm] = useState<Partial<Employee> | null>(null);
  const [salaryInput, setSalaryInput] = useState('');
  const [isSavingEmployee, setIsSavingEmployee] = useState(false);

  // Novo vale
  const [advanceOpen, setAdvanceOpen] = useState(false);
  const [advEmployeeId, setAdvEmployeeId] = useState('');
  const [advAmount, setAdvAmount] = useState('');
  const [advMethod, setAdvMethod] = useState<EmployeeAdvancePaymentMethod>('Dinheiro');
  const [advRegisterId, setAdvRegisterId] = useState(OUTSIDE_REGISTER);
  const [advNotes, setAdvNotes] = useState('');
  const [advPrint, setAdvPrint] = useState(true);
  const [advAuthOpen, setAdvAuthOpen] = useState(false);
  const [isSavingAdvance, setIsSavingAdvance] = useState(false);
  // Gerado UMA vez por tentativa (não por clique) — o servidor usa como chave
  // de idempotência, então um duplo clique/retry não gera dois vales.
  const advanceIdRef = useRef<string | null>(null);

  // Extrato / anulação
  const [statementEmployeeId, setStatementEmployeeId] = useState<string | null>(null);
  const [voidTarget, setVoidTarget] = useState<EmployeeAdvance | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [voidAuthOpen, setVoidAuthOpen] = useState(false);

  // Finalizar um vale (descontado do salário ou pago pelo funcionário)
  const [finalizeTarget, setFinalizeTarget] = useState<EmployeeAdvance | null>(null);
  const [finMode, setFinMode] = useState<'deducted' | 'repaid'>('deducted');
  const [finMethod, setFinMethod] = useState<EmployeeAdvancePaymentMethod>('Dinheiro');
  const [finRegisterId, setFinRegisterId] = useState(OUTSIDE_REGISTER);
  const [isFinalizing, setIsFinalizing] = useState(false);

  // Fechamento de período
  const [settleEmployeeId, setSettleEmployeeId] = useState<string | null>(null);
  const [settleGross, setSettleGross] = useState('');
  const [settleCreatePayable, setSettleCreatePayable] = useState(true);
  const [settleDueDate, setSettleDueDate] = useState('');
  const [isSettling, setIsSettling] = useState(false);
  const settleIdRef = useRef<string | null>(null);

  const refresh = () => {
    setEmployees(getEmployees());
    setAdvances(getEmployeeAdvances());
    setSettlements(getEmployeeSettlements());
    setRegisters(getRegisters());
  };

  useEffect(() => {
    void ensureEmployeesLoaded().finally(() => { setLoading(false); refresh(); });
  }, []);

  useDataSync(['employeesUpdated', 'registersUpdated'], refresh);

  const employeeById = useMemo(() => new Map(employees.map(e => [e.id, e])), [employees]);

  const openBalanceByEmployee = useMemo(() => {
    const m = new Map<string, { total: number; count: number }>();
    for (const a of advances) {
      if (a.status !== 'open') continue;
      const cur = m.get(a.employeeId) || { total: 0, count: 0 };
      m.set(a.employeeId, { total: cur.total + a.amount, count: cur.count + 1 });
    }
    return m;
  }, [advances]);

  const summary = useMemo(() => {
    const startOfMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
    const open = advances.filter(a => a.status === 'open');
    const month = advances.filter(a => a.status !== 'voided' && new Date(a.date) >= startOfMonth);
    return {
      openTotal: open.reduce((s, a) => s + a.amount, 0),
      monthTotal: month.reduce((s, a) => s + a.amount, 0),
      monthCount: month.length,
      activeEmployees: employees.filter(e => e.active).length,
    };
  }, [advances, employees]);

  const filteredEmployees = useMemo(() => {
    const term = search.trim().toLowerCase();
    return employees
      .filter(e => showInactive || e.active)
      .filter(e => !term || e.name.toLowerCase().includes(term) || (e.jobTitle || '').toLowerCase().includes(term));
  }, [employees, search, showInactive]);

  const openRegisters = useMemo(() => registers.filter(r => r.status === 'open'), [registers]);

  // ── Funcionário ──
  const openEmployeeForm = (e?: Employee) => {
    setEmployeeForm(e ? { ...e } : { active: true });
    setSalaryInput(toInputMoney(e?.baseSalary));
  };

  const handleSaveEmployee = async () => {
    if (!employeeForm?.name?.trim()) { toast.warning('Informe o nome do funcionário.'); return; }
    setIsSavingEmployee(true);
    try {
      const salary = parseCurrency(salaryInput);
      const result = await saveEmployee({
        ...(employeeForm.id ? { id: employeeForm.id } : {}),
        name: employeeForm.name.trim(),
        phone: employeeForm.phone?.trim() || null,
        jobTitle: employeeForm.jobTitle?.trim() || null,
        baseSalary: salary > 0 ? salary : null,
        active: employeeForm.active !== false,
      });
      if (!result.ok) { toast.error(result.error || 'Erro ao salvar funcionário.'); return; }
      toast.success(employeeForm.id ? 'Funcionário atualizado!' : 'Funcionário cadastrado!');
      setEmployeeForm(null);
      refresh();
    } finally {
      setIsSavingEmployee(false);
    }
  };

  // ── Novo vale ──
  const openAdvance = (employeeId = '') => {
    advanceIdRef.current = null;
    setAdvEmployeeId(employeeId);
    setAdvAmount('');
    setAdvMethod('Dinheiro');
    setAdvRegisterId(getCurrentRegister()?.id || OUTSIDE_REGISTER);
    setAdvNotes('');
    setAdvPrint(true);
    setAdvanceOpen(true);
  };

  const requestAdvance = () => {
    if (!advEmployeeId) { toast.warning('Selecione o funcionário.'); return; }
    if (parseCurrency(advAmount) <= 0) { toast.warning('Informe o valor do vale.'); return; }
    setAdvAuthOpen(true);
  };

  const executeAdvance = async (authorizedBy?: string) => {
    if (isSavingAdvance) return;
    setIsSavingAdvance(true);
    try {
      if (!advanceIdRef.current) advanceIdRef.current = generateId();
      const employee = employeeById.get(advEmployeeId);
      const result = await createEmployeeAdvance({
        id: advanceIdRef.current,
        employeeId: advEmployeeId,
        amount: parseCurrency(advAmount),
        paymentMethod: advMethod,
        notes: advNotes.trim() || undefined,
        registerId: advRegisterId === OUTSIDE_REGISTER ? null : advRegisterId,
        authorizedBy,
      });
      if (!result.ok || !result.advance) { toast.error(result.error || 'Erro ao registrar vale.'); return; }
      toast.success(advRegisterId === OUTSIDE_REGISTER ? 'Vale registrado!' : 'Vale registrado e saída lançada no caixa!');
      refresh();
      advanceIdRef.current = null;
      setAdvanceOpen(false);
      if (advPrint && employee) {
        const openBalance = getEmployeeAdvances()
          .filter(a => a.employeeId === employee.id && a.status === 'open')
          .reduce((s, a) => s + a.amount, 0);
        // Imprime depois que a janela do vale fechou (a caixa de impressão
        // do navegador segura a página enquanto está aberta)
        const advance = result.advance;
        setTimeout(() => printAdvance(advance, employee, openBalance), 200);
      }
    } finally {
      setIsSavingAdvance(false);
    }
  };

  const printAdvance = (advance: EmployeeAdvance, employee: Employee, openBalance: number) => {
    printEmployeeAdvanceReceipt({
      companyName: getCompanySettings().name || 'GELADÃO SUL',
      advanceId: advance.id.slice(-8).toUpperCase(),
      date: fmtDateTime(advance.date),
      employeeName: employee.name,
      amount: advance.amount,
      paymentMethod: advance.paymentMethod,
      notes: advance.notes,
      authorizedBy: advance.authorizedBy,
      openBalance,
    });
  };

  // ── Anular ──
  const requestVoid = () => {
    if (!voidReason.trim()) { toast.warning('Informe o motivo da anulação.'); return; }
    setVoidAuthOpen(true);
  };

  const executeVoid = async () => {
    if (!voidTarget) return;
    const result = await voidEmployeeAdvance(voidTarget.id, voidReason.trim());
    if (!result.ok) { toast.error(result.error || 'Erro ao anular vale.'); return; }
    toast.success('Vale anulado e saída de caixa estornada.');
    setVoidTarget(null);
    setVoidReason('');
    refresh();
  };

  // ── Finalizar vale ──
  const openFinalize = (a: EmployeeAdvance) => {
    setFinalizeTarget(a);
    setFinMode('deducted');
    setFinMethod('Dinheiro');
    setFinRegisterId(getCurrentRegister()?.id || OUTSIDE_REGISTER);
  };

  const executeFinalize = async () => {
    if (!finalizeTarget || isFinalizing) return;
    setIsFinalizing(true);
    try {
      const result = await finalizeEmployeeAdvance(finalizeTarget.id, finMode === 'deducted'
        ? { mode: 'deducted' }
        : { mode: 'repaid', paymentMethod: finMethod, registerId: finRegisterId === OUTSIDE_REGISTER ? null : finRegisterId });
      if (!result.ok) { toast.error(result.error || 'Erro ao finalizar vale.'); return; }
      toast.success(finMode === 'deducted'
        ? 'Vale finalizado: descontado do salário.'
        : finRegisterId === OUTSIDE_REGISTER ? 'Vale finalizado: pago pelo funcionário.' : 'Vale finalizado e entrada lançada no caixa!');
      setFinalizeTarget(null);
      refresh();
    } finally {
      setIsFinalizing(false);
    }
  };

  // ── Fechamento ──
  const openSettle = (employee: Employee) => {
    settleIdRef.current = null;
    setSettleEmployeeId(employee.id);
    setSettleGross(toInputMoney(employee.baseSalary));
    setSettleCreatePayable(!!employee.baseSalary);
    setSettleDueDate(new Date().toISOString().slice(0, 10));
  };

  const settleEmployeeObj = settleEmployeeId ? employeeById.get(settleEmployeeId) : undefined;
  const settleOpen = settleEmployeeId ? openBalanceByEmployee.get(settleEmployeeId) || { total: 0, count: 0 } : { total: 0, count: 0 };
  const settleGrossValue = parseCurrency(settleGross);
  const settleNet = settleGrossValue > 0 ? settleGrossValue - settleOpen.total : null;

  const executeSettle = async () => {
    if (!settleEmployeeId || isSettling) return;
    if (settleCreatePayable && settleGrossValue <= 0) { toast.warning('Informe o salário bruto para gerar a conta a pagar.'); return; }
    if (settleOpen.count === 0 && !settleCreatePayable) { toast.warning('Nenhum vale em aberto para fechar.'); return; }
    setIsSettling(true);
    try {
      if (!settleIdRef.current) settleIdRef.current = generateId();
      const result = await settleEmployee(settleEmployeeId, {
        id: settleIdRef.current,
        grossSalary: settleGrossValue > 0 ? settleGrossValue : null,
        createPayable: settleCreatePayable,
        dueDate: settleDueDate ? new Date(`${settleDueDate}T12:00:00`).toISOString() : undefined,
      });
      if (!result.ok) { toast.error(result.error || 'Erro ao fechar período.'); return; }
      toast.success(result.payable
        ? `Período fechado. Conta a pagar de ${formatCurrency(result.payable.amount)} gerada.`
        : 'Período fechado. Vales marcados como descontados.');
      settleIdRef.current = null;
      setSettleEmployeeId(null);
      refresh();
    } finally {
      setIsSettling(false);
    }
  };

  const statementEmployee = statementEmployeeId ? employeeById.get(statementEmployeeId) : undefined;
  const statementAdvances = useMemo(
    () => advances.filter(a => a.employeeId === statementEmployeeId).sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()),
    [advances, statementEmployeeId]
  );
  const statementSettlements = useMemo(
    () => settlements.filter(s => s.employeeId === statementEmployeeId),
    [settlements, statementEmployeeId]
  );
  const advEmployee = advEmployeeId ? employeeById.get(advEmployeeId) : undefined;

  return (
    <div className="space-y-6 animate-in fade-in duration-500">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h2 className="text-[28px] sm:text-[34px] leading-none font-display font-extrabold text-zinc-900 flex items-center gap-3">
            Vales de Funcionários
          </h2>
          <p className="text-sm font-semibold text-stone-600 mt-1.5">Adiantamentos salariais, extrato por funcionário e desconto no pagamento.</p>
        </div>
        <div className="flex gap-2 w-full sm:w-auto">
          <Button variant="outline" onClick={() => openEmployeeForm()} className="h-12 px-5 rounded-xl flex-1 sm:flex-none">
            <Users className="mr-2 h-5 w-5" /> Novo Funcionário
          </Button>
          <Button onClick={() => openAdvance()} disabled={summary.activeEmployees === 0}
            className="font-extrabold h-12 px-6 flex-1 sm:flex-none">
            <Plus className="mr-2 h-5 w-5" /> Novo Vale
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card className="rounded-[20px] border border-[#e7e5df] bg-white">
          <CardContent className="p-5 flex items-center justify-between">
            <div>
              <p className="text-xs font-bold text-gray-400 uppercase tracking-wide">Vales em aberto</p>
              <p className="text-2xl font-black text-amber-600 mt-1">{formatCurrency(summary.openTotal)}</p>
            </div>
            <div className="w-11 h-11 rounded-xl bg-amber-100 flex items-center justify-center shrink-0"><Clock className="w-5 h-5 text-amber-600" /></div>
          </CardContent>
        </Card>
        <Card className="rounded-[20px] border border-[#e7e5df] bg-white">
          <CardContent className="p-5 flex items-center justify-between">
            <div>
              <p className="text-xs font-bold text-gray-400 uppercase tracking-wide">Vales neste mês ({summary.monthCount})</p>
              <p className="text-2xl font-black text-gray-900 mt-1">{formatCurrency(summary.monthTotal)}</p>
            </div>
            <div className="w-11 h-11 rounded-xl bg-blue-100 flex items-center justify-center shrink-0"><Wallet className="w-5 h-5 text-blue-600" /></div>
          </CardContent>
        </Card>
        <Card className="rounded-[20px] border border-[#e7e5df] bg-white">
          <CardContent className="p-5 flex items-center justify-between">
            <div>
              <p className="text-xs font-bold text-gray-400 uppercase tracking-wide">Funcionários ativos</p>
              <p className="text-2xl font-black text-gray-900 mt-1">{summary.activeEmployees}</p>
            </div>
            <div className="w-11 h-11 rounded-xl bg-emerald-100 flex items-center justify-center shrink-0"><Users className="w-5 h-5 text-emerald-600" /></div>
          </CardContent>
        </Card>
      </div>

      <Card className="rounded-[20px] border border-[#e7e5df] overflow-hidden bg-white">
        <div className="p-4 border-b border-gray-100 bg-gray-50/50 flex flex-col sm:flex-row gap-3 items-start sm:items-center">
          <div className="relative w-full sm:flex-1 sm:max-w-md">
            <Search className="absolute left-4 top-1/2 -translate-y-1/2 h-5 w-5 text-gray-400" />
            <Input placeholder="Buscar funcionário..." className="pl-12 h-11 rounded-xl border-gray-200 bg-white" value={search} onChange={e => setSearch(e.target.value)} />
          </div>
          <label className="flex items-center gap-2 text-sm text-gray-600 cursor-pointer select-none">
            <input type="checkbox" checked={showInactive} onChange={e => setShowInactive(e.target.checked)} className="w-4 h-4 accent-mr-red" />
            Mostrar desativados
          </label>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="text-xs text-gray-500 uppercase bg-gray-50/50 border-b border-gray-100">
              <tr>
                <th className="px-6 py-3 font-semibold">Funcionário</th>
                <th className="px-6 py-3 font-semibold text-right">Salário base</th>
                <th className="px-6 py-3 font-semibold text-right">Vales em aberto</th>
                <th className="px-6 py-3 font-semibold text-center">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {loading && employees.length === 0 ? (
                <tr><td colSpan={4} className="px-6 py-16 text-center text-gray-400">Carregando...</td></tr>
              ) : filteredEmployees.length === 0 ? (
                <tr><td colSpan={4} className="px-6 py-16 text-center text-gray-400">
                  <Users className="w-10 h-10 mx-auto mb-3 text-gray-200" />
                  {employees.length === 0 ? 'Cadastre o primeiro funcionário para registrar vales.' : 'Nenhum funcionário encontrado.'}
                </td></tr>
              ) : filteredEmployees.map(emp => {
                const open = openBalanceByEmployee.get(emp.id);
                return (
                  <tr key={emp.id} className={`transition-colors ${emp.active ? 'hover:bg-gray-50/50' : 'bg-gray-50/60 opacity-60'}`}>
                    <td className="px-6 py-4">
                      <p className="font-semibold text-gray-900">{emp.name}{!emp.active && <span className="ml-2 text-[10px] font-black uppercase text-gray-400">desativado</span>}</p>
                      <p className="text-xs text-gray-400">{[emp.jobTitle, emp.phone].filter(Boolean).join(' · ') || '—'}</p>
                    </td>
                    <td className="px-6 py-4 text-right text-gray-600">{emp.baseSalary ? formatCurrency(emp.baseSalary) : '—'}</td>
                    <td className="px-6 py-4 text-right">
                      {open ? (
                        <button type="button" onClick={() => setStatementEmployeeId(emp.id)} className="text-right group" title="Ver e finalizar os vales">
                          <p className="font-bold text-amber-600">{formatCurrency(open.total)}</p>
                          <p className="text-[11px] font-semibold text-gray-500 group-hover:text-zinc-900 group-hover:underline">{open.count} vale(s) · finalizar</p>
                        </button>
                      ) : <span className="text-gray-300">—</span>}
                    </td>
                    <td className="px-6 py-4">
                      <div className="flex items-center justify-center gap-1 flex-wrap">
                        {emp.active && (
                          <Button size="sm" onClick={() => openAdvance(emp.id)} className="h-8 px-3 bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold rounded-lg">
                            <HandCoins className="w-3.5 h-3.5 mr-1.5" /> Vale
                          </Button>
                        )}
                        <Button size="sm" variant="outline" onClick={() => setStatementEmployeeId(emp.id)} className="h-8 px-3 text-xs rounded-lg">
                          <Receipt className="w-3.5 h-3.5 mr-1.5" /> Extrato
                        </Button>
                        <Button size="sm" variant="outline" onClick={() => openSettle(emp)} className="h-8 px-3 text-xs rounded-lg">
                          <CalendarCheck className="w-3.5 h-3.5 mr-1.5" /> Fechar
                        </Button>
                        <button onClick={() => openEmployeeForm(emp)} className="p-2 rounded-lg text-gray-400 hover:text-mr-red hover:bg-mr-red/5 transition-colors" title="Editar funcionário">
                          <Edit className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Cadastro/edição de funcionário */}
      <Modal open={!!employeeForm} onClose={() => setEmployeeForm(null)}>
        <ModalHeader title={employeeForm?.id ? 'Editar Funcionário' : 'Novo Funcionário'} onClose={() => setEmployeeForm(null)} />
        {employeeForm && (
          <div className="space-y-4">
            <div>
              <label className="block text-sm font-semibold text-gray-600 mb-1.5">Nome *</label>
              <Input value={employeeForm.name || ''} onChange={e => setEmployeeForm({ ...employeeForm, name: e.target.value })} placeholder="Nome completo" className="h-11 rounded-xl border-gray-200" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-sm font-semibold text-gray-600 mb-1.5">Função</label>
                <Input value={employeeForm.jobTitle || ''} onChange={e => setEmployeeForm({ ...employeeForm, jobTitle: e.target.value })} placeholder="Ex: Entregador" className="h-11 rounded-xl border-gray-200" />
              </div>
              <div>
                <label className="block text-sm font-semibold text-gray-600 mb-1.5">Telefone</label>
                <Input inputMode="tel" maxLength={15} value={employeeForm.phone || ''} onChange={e => setEmployeeForm({ ...employeeForm, phone: formatPhone(e.target.value) })} placeholder="(00) 00000-0000" className="h-11 rounded-xl border-gray-200" />
              </div>
            </div>
            <div>
              <label className="block text-sm font-semibold text-gray-600 mb-1.5">Salário base</label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-gray-400 font-bold pointer-events-none">R$</span>
                <Input inputMode="numeric" value={salaryInput} onChange={e => setSalaryInput(formatCurrencyInput(e.target.value))} placeholder="Opcional" className="h-11 pl-9 rounded-xl font-mono border-gray-200" />
              </div>
              <p className="text-[11px] text-gray-400 mt-1">Usado como sugestão no fechamento do período.</p>
            </div>
            {employeeForm.id && (
              <label className="flex items-center gap-2 text-sm text-gray-700 cursor-pointer select-none">
                <input type="checkbox" checked={employeeForm.active !== false} onChange={e => setEmployeeForm({ ...employeeForm, active: e.target.checked })} className="w-4 h-4 accent-mr-red" />
                Funcionário ativo
              </label>
            )}
            <div className="flex gap-3 pt-2">
              <Button variant="outline" className="flex-1 h-12 rounded-xl" onClick={() => setEmployeeForm(null)}>Cancelar</Button>
              <Button disabled={isSavingEmployee} className="flex-1 h-12 rounded-xl bg-mr-red hover:bg-mr-red-dark text-white" onClick={handleSaveEmployee}>
                {isSavingEmployee ? 'Salvando...' : 'Salvar'}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Novo vale */}
      <Modal open={advanceOpen} onClose={() => { if (!isSavingAdvance) setAdvanceOpen(false); }}>
        <ModalHeader title="Novo Vale" subtitle="Adiantamento salarial" onClose={() => { if (!isSavingAdvance) setAdvanceOpen(false); }} />
        <div className="space-y-4">
          <div>
            <label className="block text-sm font-semibold text-gray-600 mb-1.5">Funcionário *</label>
            <select value={advEmployeeId} onChange={e => setAdvEmployeeId(e.target.value)} className="w-full h-11 px-3 rounded-xl border border-gray-200 text-sm bg-white">
              <option value="">Selecione...</option>
              {employees.filter(e => e.active).map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
            </select>
            {advEmployee && openBalanceByEmployee.get(advEmployee.id) && (
              <p className="text-[11px] text-amber-600 mt-1 font-semibold">
                Já tem {formatCurrency(openBalanceByEmployee.get(advEmployee.id)!.total)} em vales em aberto.
              </p>
            )}
          </div>
          <div>
            <label className="block text-sm font-semibold text-gray-600 mb-1.5">Valor *</label>
            <div className="relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-gray-400 font-bold pointer-events-none">R$</span>
              <Input inputMode="numeric" autoFocus value={advAmount} onChange={e => setAdvAmount(formatCurrencyInput(e.target.value))} placeholder="0,00" className="h-12 pl-9 rounded-xl font-mono text-lg font-bold border-gray-200" />
            </div>
          </div>
          <div>
            <label className="block text-sm font-semibold text-gray-600 mb-1.5">Forma</label>
            <div className="grid grid-cols-2 gap-2">
              {PAYMENT_METHODS.map(m => (
                <button key={m} type="button" onClick={() => setAdvMethod(m)}
                  className={`h-10 rounded-xl border text-sm font-semibold transition-all ${advMethod === m ? 'bg-mr-red border-mr-red text-white' : 'bg-white border-gray-200 text-gray-600 hover:border-mr-red'}`}>
                  {m}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label className="block text-sm font-semibold text-gray-600 mb-1.5">Sai de qual caixa?</label>
            <select value={advRegisterId} onChange={e => setAdvRegisterId(e.target.value)} className="w-full h-11 px-3 rounded-xl border border-gray-200 text-sm bg-white">
              {openRegisters.map(r => (
                <option key={r.id} value={r.id}>Caixa aberto — {r.operatorName || 'operador'} ({fmtDateTime(r.openedAt)})</option>
              ))}
              <option value={OUTSIDE_REGISTER}>Fora do caixa (pago por fora)</option>
            </select>
            <p className="text-[11px] text-gray-400 mt-1">
              {advRegisterId === OUTSIDE_REGISTER
                ? 'Não mexe em nenhum caixa, mas conta como saída nos relatórios.'
                : advMethod === 'Dinheiro'
                  ? 'Sai da gaveta desse caixa — entra no fechamento dele.'
                  : 'Registrado nesse caixa como saída em Pix (não mexe na gaveta).'}
            </p>
          </div>
          <div>
            <label className="block text-sm font-semibold text-gray-600 mb-1.5">Observação</label>
            <Input value={advNotes} onChange={e => setAdvNotes(e.target.value)} placeholder="Opcional" maxLength={500} className="h-11 rounded-xl border-gray-200" />
          </div>
          <label className="flex items-center gap-2 text-sm text-gray-700 cursor-pointer select-none">
            <input type="checkbox" checked={advPrint} onChange={e => setAdvPrint(e.target.checked)} className="w-4 h-4 accent-mr-red" />
            <Printer className="w-4 h-4 text-gray-400" /> Imprimir comprovante para assinatura
          </label>
          <div className="flex gap-3 pt-2">
            <Button variant="outline" className="flex-1 h-12 rounded-xl" disabled={isSavingAdvance} onClick={() => setAdvanceOpen(false)}>Cancelar</Button>
            <Button disabled={isSavingAdvance} className="flex-1 h-12 rounded-xl bg-amber-500 hover:bg-amber-600 text-white font-bold" onClick={requestAdvance}>
              {isSavingAdvance ? 'Registrando...' : 'Registrar Vale'}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Extrato */}
      <Modal open={!!statementEmployee} onClose={() => setStatementEmployeeId(null)} maxWidth="max-w-2xl">
        {statementEmployee && (
          <>
            <ModalHeader
              title={`Extrato — ${statementEmployee.name}`}
              subtitle={`Em aberto: ${formatCurrency(openBalanceByEmployee.get(statementEmployee.id)?.total || 0)}`}
              onClose={() => setStatementEmployeeId(null)}
            />
            <div className="space-y-2">
              {statementAdvances.length === 0 && <p className="text-center text-gray-400 py-8">Nenhum vale registrado.</p>}
              {statementAdvances.map(a => (
                <div key={a.id} className={`rounded-xl border p-3 flex items-center justify-between gap-3 ${a.status === 'voided' ? 'bg-gray-50 border-gray-100' : 'border-gray-200'}`}>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className={`font-bold ${a.status === 'voided' ? 'text-gray-400 line-through' : 'text-gray-900'}`}>{formatCurrency(a.amount)}</span>
                      <StatusBadge status={a.status} />
                    </div>
                    <p className="text-xs text-gray-500 mt-0.5">
                      {fmtDateTime(a.date)} · {a.paymentMethod} · {a.registerId ? 'caixa' : 'fora do caixa'}
                      {a.createdBy ? ` · por ${a.createdBy}` : ''}
                    </p>
                    {a.notes && <p className="text-xs text-gray-400">{a.notes}</p>}
                    {a.status === 'voided' && a.voidedReason && <p className="text-xs text-red-400">Anulado: {a.voidedReason}</p>}
                    {a.finalizedAt && (
                      <p className="text-xs font-semibold text-stone-500">
                        Finalizado em {fmtDateTime(a.finalizedAt)}
                        {a.status === 'repaid' && a.repaidMethod ? ` · pago em ${a.repaidMethod}` : ''}
                        {a.finalizedBy ? ` · por ${a.finalizedBy}` : ''}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {a.status === 'open' && (
                      <button onClick={() => openFinalize(a)}
                        className="h-9 px-3 rounded-[10px] bg-zinc-900 text-stone-50 text-[13px] font-extrabold hover:bg-zinc-800 inline-flex items-center gap-1.5">
                        <CheckCircle2 className="w-4 h-4 text-amber-400" /> Finalizar
                      </button>
                    )}
                    {a.status !== 'voided' && (
                      <button onClick={() => printAdvance(a, statementEmployee, openBalanceByEmployee.get(statementEmployee.id)?.total || 0)}
                        className="p-2 rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-100" title="Reimprimir comprovante">
                        <Printer className="w-4 h-4" />
                      </button>
                    )}
                    {a.status === 'open' && (
                      <button onClick={() => { setVoidTarget(a); setVoidReason(''); }}
                        className="p-2 rounded-lg text-gray-400 hover:text-red-600 hover:bg-red-50" title="Anular vale">
                        <Ban className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
            {statementSettlements.length > 0 && (
              <div className="mt-6">
                <h4 className="text-sm font-bold text-gray-700 mb-2">Fechamentos</h4>
                <div className="space-y-2">
                  {statementSettlements.map(s => (
                    <div key={s.id} className="rounded-xl bg-emerald-50/60 border border-emerald-100 p-3 text-xs text-gray-600">
                      <p className="font-semibold text-gray-800">{fmtDateTime(s.createdAt)} — {s.advanceCount} vale(s), {formatCurrency(s.totalAdvances)} descontados</p>
                      {s.grossSalary != null && (
                        <p>Salário bruto {formatCurrency(s.grossSalary)} → líquido {formatCurrency(s.netAmount ?? 0)}{s.payableId ? ' (conta a pagar gerada)' : ''}</p>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </Modal>

      {/* Finalizar vale */}
      <Modal open={!!finalizeTarget} onClose={() => { if (!isFinalizing) setFinalizeTarget(null); }} maxWidth="max-w-md">
        {finalizeTarget && (
          <>
            <ModalHeader
              title="Finalizar vale"
              subtitle={`${formatCurrency(finalizeTarget.amount)} — ${employeeById.get(finalizeTarget.employeeId)?.name || ''} · ${fmtDateTime(finalizeTarget.date)}`}
              onClose={() => { if (!isFinalizing) setFinalizeTarget(null); }}
            />
            <div role="radiogroup" aria-label="Como o vale foi acertado" className="space-y-2 mb-4">
              {([
                { mode: 'deducted' as const, title: 'Descontado do salário', desc: 'O valor foi (ou será) abatido do pagamento do funcionário. Não mexe no caixa.' },
                { mode: 'repaid' as const, title: 'Funcionário pagou', desc: 'O funcionário devolveu o dinheiro. Entra como entrada no caixa escolhido.' },
              ]).map(opt => (
                <button
                  key={opt.mode}
                  type="button"
                  role="radio"
                  aria-checked={finMode === opt.mode}
                  onClick={() => setFinMode(opt.mode)}
                  className={`w-full text-left rounded-xl border-2 p-3 transition-colors ${finMode === opt.mode ? 'border-zinc-900 bg-[#f4f3ef]' : 'border-[#e7e5df] hover:bg-[#faf9f6]'}`}
                >
                  <span className="flex items-center gap-2 text-sm font-extrabold text-zinc-900">
                    <span className={`h-4 w-4 rounded-full border-2 ${finMode === opt.mode ? 'border-zinc-900 bg-zinc-900 ring-2 ring-inset ring-white' : 'border-stone-400'}`} />
                    {opt.title}
                  </span>
                  <span className="mt-0.5 block pl-6 text-xs font-semibold text-stone-600">{opt.desc}</span>
                </button>
              ))}
            </div>

            {finMode === 'repaid' && (
              <div className="space-y-3 mb-4">
                <div>
                  <p className="text-xs font-extrabold text-zinc-700 mb-1.5">Como pagou</p>
                  <div role="group" aria-label="Forma de pagamento" className="grid grid-cols-2 gap-1 rounded-xl bg-[#f4f3ef] p-1">
                    {PAYMENT_METHODS.map(m => (
                      <button key={m} type="button" aria-pressed={finMethod === m} onClick={() => setFinMethod(m)}
                        className={`h-10 rounded-[10px] text-sm font-extrabold transition-colors ${finMethod === m ? 'bg-zinc-900 text-stone-50' : 'text-zinc-700 hover:bg-white'}`}>
                        {m}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label htmlFor="fin-register" className="text-xs font-extrabold text-zinc-700 mb-1.5 block">Entrar em qual caixa</label>
                  <select
                    id="fin-register"
                    value={finRegisterId}
                    onChange={e => setFinRegisterId(e.target.value)}
                    className="w-full h-11 px-3 rounded-xl border border-[#d6d3cc] bg-white text-sm font-bold text-zinc-900 focus:outline-none focus:border-zinc-900"
                  >
                    {openRegisters.map(r => (
                      <option key={r.id} value={r.id}>Caixa de {r.operatorName || 'operador'} (aberto {fmtDateTime(r.openedAt)})</option>
                    ))}
                    <option value={OUTSIDE_REGISTER}>Fora do caixa</option>
                  </select>
                </div>
              </div>
            )}

            <div className="flex gap-3">
              <Button variant="outline" className="flex-1 h-12" disabled={isFinalizing} onClick={() => setFinalizeTarget(null)}>Voltar</Button>
              <Button className="flex-1 h-12 font-extrabold" disabled={isFinalizing} onClick={executeFinalize}>
                {isFinalizing ? 'Finalizando...' : 'Finalizar vale'}
              </Button>
            </div>
          </>
        )}
      </Modal>

      {/* Anular vale */}
      <Modal open={!!voidTarget} onClose={() => setVoidTarget(null)} maxWidth="max-w-sm">
        {voidTarget && (
          <>
            <ModalHeader title="Anular Vale" subtitle={`${formatCurrency(voidTarget.amount)} — ${employeeById.get(voidTarget.employeeId)?.name || ''}`} onClose={() => setVoidTarget(null)} />
            <p className="text-xs text-gray-500 mb-3">O vale fica registrado como anulado e a saída de caixa é estornada (nada é apagado).</p>
            <Input autoFocus value={voidReason} onChange={e => setVoidReason(e.target.value)} placeholder="Motivo (obrigatório)" maxLength={500} className="h-11 rounded-xl border-gray-200 mb-4" />
            <div className="flex gap-3">
              <Button variant="outline" className="flex-1 h-12 rounded-xl" onClick={() => setVoidTarget(null)}>Voltar</Button>
              <Button className="flex-1 h-12 rounded-xl bg-red-600 hover:bg-red-700 text-white" onClick={requestVoid}>Anular</Button>
            </div>
          </>
        )}
      </Modal>

      {/* Fechar período */}
      <Modal open={!!settleEmployeeObj} onClose={() => { if (!isSettling) setSettleEmployeeId(null); }} maxWidth="max-w-md">
        {settleEmployeeObj && (
          <>
            <ModalHeader title="Fechar Período" subtitle={settleEmployeeObj.name} onClose={() => { if (!isSettling) setSettleEmployeeId(null); }} />
            <div className="rounded-xl bg-amber-50 border border-amber-100 p-4 mb-4">
              <p className="text-xs font-bold text-amber-700 uppercase">Vales em aberto</p>
              <p className="text-2xl font-black text-amber-700">{formatCurrency(settleOpen.total)}</p>
              <p className="text-xs text-amber-700/70">{settleOpen.count} vale(s) serão marcados como descontados.</p>
            </div>
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-semibold text-gray-600 mb-1.5">Salário bruto do período</label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-gray-400 font-bold pointer-events-none">R$</span>
                  <Input inputMode="numeric" value={settleGross} onChange={e => setSettleGross(formatCurrencyInput(e.target.value))} placeholder="0,00" className="h-11 pl-9 rounded-xl font-mono border-gray-200" />
                </div>
              </div>
              {settleNet != null && (
                <div className="flex items-center justify-between rounded-xl bg-gray-50 px-4 py-3">
                  <span className="text-sm text-gray-600">Líquido a pagar</span>
                  <span className={`text-lg font-black ${settleNet < 0 ? 'text-red-600' : 'text-emerald-600'}`}>{formatCurrency(settleNet)}</span>
                </div>
              )}
              {settleNet != null && settleNet < 0 && (
                <p className="text-xs text-red-500">Os vales passam do salário — nenhuma conta a pagar será gerada.</p>
              )}
              <label className="flex items-center gap-2 text-sm text-gray-700 cursor-pointer select-none">
                <input type="checkbox" checked={settleCreatePayable} onChange={e => setSettleCreatePayable(e.target.checked)} className="w-4 h-4 accent-mr-red" />
                Gerar Conta a Pagar do salário líquido
              </label>
              {settleCreatePayable && (
                <div>
                  <label className="block text-sm font-semibold text-gray-600 mb-1.5">Vencimento</label>
                  <Input type="date" value={settleDueDate} onChange={e => setSettleDueDate(e.target.value)} className="h-11 rounded-xl border-gray-200" />
                </div>
              )}
              <div className="flex gap-3 pt-2">
                <Button variant="outline" className="flex-1 h-12 rounded-xl" disabled={isSettling} onClick={() => setSettleEmployeeId(null)}>Cancelar</Button>
                <Button disabled={isSettling} className="flex-1 h-12 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold" onClick={executeSettle}>
                  {isSettling ? 'Fechando...' : 'Confirmar Fechamento'}
                </Button>
              </div>
            </div>
          </>
        )}
      </Modal>

      <AdminAuthModal
        isOpen={advAuthOpen}
        onClose={() => setAdvAuthOpen(false)}
        onSuccess={async (auth) => {
          setAdvAuthOpen(false);
          await executeAdvance(auth.authorizerName);
        }}
        title="Autorizar Vale"
        message="Vale é uma saída de dinheiro — informe a senha gerencial ou de um administrador/gerente."
        actionLabel="Vale de Funcionário"
        actionDetails={`${advEmployee?.name || ''} — ${formatCurrency(parseCurrency(advAmount || '0'))}`}
        actionLocation="Vales"
      />
      <AdminAuthModal
        isOpen={voidAuthOpen}
        onClose={() => setVoidAuthOpen(false)}
        onSuccess={async () => {
          setVoidAuthOpen(false);
          await executeVoid();
        }}
        title="Anular Vale"
        message="Anular um vale estorna a saída de caixa — informe a senha gerencial ou de um administrador/gerente."
        actionLabel="Anular Vale de Funcionário"
        actionDetails={voidTarget ? `${employeeById.get(voidTarget.employeeId)?.name || ''} — ${formatCurrency(voidTarget.amount)} — ${voidReason}` : ''}
        actionLocation="Vales"
      />
    </div>
  );
}
