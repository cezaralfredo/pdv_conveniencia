import React, { useState, useEffect, useMemo } from 'react';
import {
  getReceivables, saveReceivableFast, deleteReceivable, receivePayment,
  getCustomers, Customer, loadHistoricalData, Receivable, ReceivableCategory,
} from '@/store/data';
import { useDataSync } from '@/hooks/useDataSync';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent } from '@/components/ui/card';
import {
  Plus, Search, Edit, Trash2, TrendingUp, X, Calendar,
  CheckCircle2, AlertTriangle, Clock, Wallet,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { formatCurrency, parseCurrency, formatCurrencyInput, generateId } from '@/lib/utils';
import { toast } from 'sonner';

const CATEGORY_LABELS: Record<ReceivableCategory, string> = {
  venda_prazo: 'Venda a Prazo', emprestimo: 'Empréstimo', servico: 'Serviço', outro: 'Outro',
};
const CATEGORY_OPTIONS = Object.entries(CATEGORY_LABELS) as [ReceivableCategory, string][];
const RECEIVE_METHODS = ['Pix', 'Dinheiro', 'Cartão'] as const;

type StatusFilter = 'all' | 'pending' | 'overdue' | 'received';

function isOverdue(r: Receivable): boolean {
  if (r.status !== 'pending') return false;
  return new Date(r.dueDate) < new Date(new Date().toDateString());
}

export default function ReceivablesPage() {
  const [receivables, setReceivables] = useState<Receivable[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('pending');
  const [isEditing, setIsEditing] = useState(false);
  const [current, setCurrent] = useState<Partial<Receivable>>({});
  const [descInput, setDescInput] = useState('');
  const [customerIdInput, setCustomerIdInput] = useState('');
  const [customerNameInput, setCustomerNameInput] = useState('');
  const [categoryInput, setCategoryInput] = useState<ReceivableCategory>('outro');
  const [amountInput, setAmountInput] = useState('');
  const [dueDateInput, setDueDateInput] = useState('');
  const [notesInput, setNotesInput] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [receivingId, setReceivingId] = useState<string | null>(null);
  const [receiveAmountInput, setReceiveAmountInput] = useState('');
  const [receiveMethod, setReceiveMethod] = useState<typeof RECEIVE_METHODS[number]>('Pix');
  const [deleteTarget, setDeleteTarget] = useState<Receivable | null>(null);

  useEffect(() => {
    void loadHistoricalData(['finance']);
    setReceivables(getReceivables());
    setCustomers(getCustomers());
  }, []);

  useDataSync(['receivablesUpdated', 'customersUpdated'], () => {
    setReceivables(getReceivables());
    setCustomers(getCustomers());
  });

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return receivables
      .filter(r => {
        if (statusFilter === 'pending') return r.status === 'pending' && !isOverdue(r);
        if (statusFilter === 'overdue') return isOverdue(r);
        if (statusFilter === 'received') return r.status === 'received';
        return true;
      })
      .filter(r =>
        !term ||
        r.description.toLowerCase().includes(term) ||
        (r.customerName || '').toLowerCase().includes(term)
      )
      .sort((a, b) => new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime());
  }, [receivables, search, statusFilter]);

  const summary = useMemo(() => {
    const pending = receivables.filter(r => r.status === 'pending');
    const overdue = pending.filter(isOverdue);
    const startOfMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
    const receivedThisMonth = receivables.filter(r => r.status === 'received' && r.receivedAt && new Date(r.receivedAt) >= startOfMonth);
    return {
      totalPending: pending.reduce((s, r) => s + r.amount, 0),
      totalOverdue: overdue.reduce((s, r) => s + r.amount, 0),
      countOverdue: overdue.length,
      totalReceivedMonth: receivedThisMonth.reduce((s, r) => s + (r.receivedAmount ?? r.amount), 0),
    };
  }, [receivables]);

  const openNew = () => {
    setCurrent({});
    setDescInput(''); setCustomerIdInput(''); setCustomerNameInput(''); setCategoryInput('outro');
    setAmountInput(''); setDueDateInput(new Date().toISOString().slice(0, 10)); setNotesInput('');
    setIsEditing(true);
  };

  const openEdit = (r: Receivable) => {
    setCurrent(r);
    setDescInput(r.description); setCustomerIdInput(r.customerId || ''); setCustomerNameInput(r.customerName || '');
    setCategoryInput(r.category || 'outro');
    setAmountInput(r.amount.toFixed(2).replace('.', ',')); setDueDateInput(r.dueDate.slice(0, 10)); setNotesInput(r.notes || '');
    setIsEditing(true);
  };

  const handleSave = async () => {
    if (!descInput.trim()) { toast.warning('Informe a descrição.'); return; }
    const amount = parseCurrency(amountInput);
    if (amount <= 0) { toast.warning('Informe um valor válido.'); return; }
    if (!dueDateInput) { toast.warning('Informe a data de vencimento.'); return; }

    setIsSaving(true);
    try {
      const linkedCustomer = customers.find(c => c.id === customerIdInput);
      const receivable: Receivable = {
        id: current.id || generateId(),
        description: descInput.trim(),
        customerId: customerIdInput || undefined,
        customerName: linkedCustomer?.name || customerNameInput.trim() || undefined,
        category: categoryInput,
        amount,
        dueDate: new Date(dueDateInput).toISOString(),
        status: current.status || 'pending',
        notes: notesInput.trim() || undefined,
      };
      const ok = await saveReceivableFast(receivable);
      if (!ok) { toast.error('Erro ao salvar. Tente novamente.'); return; }
      setReceivables(getReceivables());
      toast.success(current.id ? 'Conta atualizada!' : 'Conta cadastrada!');
      setIsEditing(false);
    } finally {
      setIsSaving(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    const ok = await deleteReceivable(deleteTarget.id);
    setReceivables(getReceivables());
    if (ok) toast.success('Conta excluída.');
    else toast.error('Erro ao excluir.');
    setDeleteTarget(null);
  };

  const openReceive = (r: Receivable) => {
    setReceivingId(r.id);
    setReceiveAmountInput(r.amount.toFixed(2).replace('.', ','));
    setReceiveMethod('Pix');
  };

  const confirmReceive = async () => {
    if (!receivingId) return;
    const amount = parseCurrency(receiveAmountInput);
    const result = await receivePayment(receivingId, amount > 0 ? amount : undefined, receiveMethod);
    if (result.ok) {
      setReceivables(getReceivables());
      toast.success('Recebimento registrado! Lançamento criado no Caixa.');
      setReceivingId(null);
    } else {
      toast.error(result.error || 'Erro ao registrar recebimento.');
    }
  };

  const receivingItem = receivables.find(r => r.id === receivingId) || null;

  return (
    <div className="space-y-6 animate-in fade-in duration-500">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h2 className="text-3xl font-bold text-gray-900 flex items-center gap-3">
            <TrendingUp className="w-8 h-8 text-emerald-500" />
            Contas a Receber
          </h2>
          <p className="text-gray-500 text-sm mt-1">Valores a receber de clientes e outras fontes.</p>
        </div>
        <Button onClick={openNew} className="bg-mr-yellow hover:bg-mr-yellow-dark text-mr-red-dark font-bold rounded-xl shadow-sm w-full sm:w-auto h-12 px-6">
          <Plus className="mr-2 h-5 w-5" /> Nova Conta
        </Button>
      </div>

      {/* Summary cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card className="border-0 shadow-sm rounded-2xl bg-white">
          <CardContent className="p-5 flex items-center justify-between">
            <div>
              <p className="text-xs font-bold text-gray-400 uppercase tracking-wide">Total a Receber</p>
              <p className="text-2xl font-black text-gray-900 mt-1">{formatCurrency(summary.totalPending)}</p>
            </div>
            <div className="w-11 h-11 rounded-xl bg-amber-100 flex items-center justify-center shrink-0">
              <Clock className="w-5 h-5 text-amber-600" />
            </div>
          </CardContent>
        </Card>
        <Card className="border-0 shadow-sm rounded-2xl bg-white">
          <CardContent className="p-5 flex items-center justify-between">
            <div>
              <p className="text-xs font-bold text-gray-400 uppercase tracking-wide">Vencido {summary.countOverdue > 0 ? `(${summary.countOverdue})` : ''}</p>
              <p className="text-2xl font-black text-red-600 mt-1">{formatCurrency(summary.totalOverdue)}</p>
            </div>
            <div className="w-11 h-11 rounded-xl bg-red-100 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-5 h-5 text-red-600" />
            </div>
          </CardContent>
        </Card>
        <Card className="border-0 shadow-sm rounded-2xl bg-white">
          <CardContent className="p-5 flex items-center justify-between">
            <div>
              <p className="text-xs font-bold text-gray-400 uppercase tracking-wide">Recebido este mês</p>
              <p className="text-2xl font-black text-emerald-600 mt-1">{formatCurrency(summary.totalReceivedMonth)}</p>
            </div>
            <div className="w-11 h-11 rounded-xl bg-emerald-100 flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-5 h-5 text-emerald-600" />
            </div>
          </CardContent>
        </Card>
      </div>

      <Card className="border-0 shadow-sm rounded-2xl overflow-hidden bg-white">
        <div className="p-4 border-b border-gray-100 bg-gray-50/50 flex flex-col sm:flex-row gap-3 items-start sm:items-center">
          <div className="relative w-full sm:flex-1 sm:max-w-md">
            <Search className="absolute left-4 top-1/2 -translate-y-1/2 h-5 w-5 text-gray-400" />
            <Input placeholder="Buscar por descrição ou cliente..." className="pl-12 h-11 rounded-xl border-gray-200 bg-white" value={search} onChange={e => setSearch(e.target.value)} />
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {([
              { key: 'pending' as StatusFilter, label: 'Pendentes' },
              { key: 'overdue' as StatusFilter, label: 'Vencidas' },
              { key: 'received' as StatusFilter, label: 'Recebidas' },
              { key: 'all' as StatusFilter, label: 'Todas' },
            ]).map(({ key, label }) => (
              <button
                key={key}
                onClick={() => setStatusFilter(key)}
                className={`h-10 px-4 rounded-xl border font-semibold text-sm transition-all ${statusFilter === key ? 'bg-mr-red border-mr-red text-white' : 'bg-white border-gray-200 text-gray-600 hover:border-mr-red hover:text-mr-red'}`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="text-xs text-gray-500 uppercase bg-gray-50/50 border-b border-gray-100">
              <tr>
                <th className="px-6 py-3 font-semibold">Vencimento</th>
                <th className="px-6 py-3 font-semibold">Descrição</th>
                <th className="px-6 py-3 font-semibold">Categoria</th>
                <th className="px-6 py-3 font-semibold text-right">Valor</th>
                <th className="px-6 py-3 font-semibold text-center">Status</th>
                <th className="px-6 py-3 font-semibold text-center">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filtered.length === 0 ? (
                <tr><td colSpan={6} className="px-6 py-16 text-center text-gray-400">
                  <TrendingUp className="w-10 h-10 mx-auto mb-3 text-gray-200" />
                  Nenhuma conta encontrada.
                </td></tr>
              ) : filtered.map(r => {
                const overdue = isOverdue(r);
                return (
                  <tr key={r.id} className="hover:bg-gray-50/50 transition-colors">
                    <td className="px-6 py-4 whitespace-nowrap text-gray-700 font-medium">
                      {new Date(r.dueDate).toLocaleDateString('pt-BR')}
                    </td>
                    <td className="px-6 py-4">
                      <p className="font-semibold text-gray-900">{r.description}</p>
                      {r.customerName && <p className="text-xs text-gray-400">{r.customerName}</p>}
                    </td>
                    <td className="px-6 py-4 text-gray-500">{CATEGORY_LABELS[r.category || 'outro']}</td>
                    <td className="px-6 py-4 text-right font-bold text-gray-900">{formatCurrency(r.amount)}</td>
                    <td className="px-6 py-4 text-center">
                      {r.status === 'received' ? (
                        <span className="inline-flex items-center gap-1 text-[10px] font-black uppercase px-2 py-1 rounded-full bg-emerald-100 text-emerald-700">
                          <CheckCircle2 className="w-3 h-3" /> Recebido
                        </span>
                      ) : overdue ? (
                        <span className="inline-flex items-center gap-1 text-[10px] font-black uppercase px-2 py-1 rounded-full bg-red-100 text-red-700">
                          <AlertTriangle className="w-3 h-3" /> Vencida
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[10px] font-black uppercase px-2 py-1 rounded-full bg-amber-100 text-amber-700">
                          <Clock className="w-3 h-3" /> Pendente
                        </span>
                      )}
                    </td>
                    <td className="px-6 py-4">
                      <div className="flex items-center justify-center gap-1">
                        {r.status === 'pending' && (
                          <Button size="sm" onClick={() => openReceive(r)} className="h-8 px-3 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg">
                            <Wallet className="w-3.5 h-3.5 mr-1.5" /> Receber
                          </Button>
                        )}
                        <button onClick={() => openEdit(r)} className="p-2 rounded-lg text-gray-400 hover:text-mr-red hover:bg-mr-red/5 transition-colors" title="Editar">
                          <Edit className="w-4 h-4" />
                        </button>
                        <button onClick={() => setDeleteTarget(r)} className="p-2 rounded-lg text-gray-400 hover:text-red-500 hover:bg-red-50 transition-colors" title="Excluir">
                          <Trash2 className="w-4 h-4" />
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

      {/* Create/Edit modal */}
      <AnimatePresence>
        {isEditing && (
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4"
            onClick={e => { if (e.target === e.currentTarget) setIsEditing(false); }}
          >
            <motion.div initial={{ scale: 0.95, y: 20 }} animate={{ scale: 1, y: 0 }} exit={{ scale: 0.95, y: 20 }} className="bg-white rounded-2xl p-6 w-full max-w-lg shadow-2xl max-h-[90vh] overflow-y-auto">
              <div className="flex justify-between items-center mb-5">
                <h3 className="text-xl font-bold text-gray-900">{current.id ? 'Editar Conta' : 'Nova Conta a Receber'}</h3>
                <button onClick={() => setIsEditing(false)} className="text-gray-400 hover:text-gray-600"><X className="w-6 h-6" /></button>
              </div>
              <div className="space-y-4">
                <div>
                  <label className="block text-sm font-semibold text-gray-600 mb-1.5">Descrição *</label>
                  <Input value={descInput} onChange={e => setDescInput(e.target.value)} placeholder="Ex: Venda a prazo — pedido #123" className="h-11 rounded-xl border-gray-200" />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-sm font-semibold text-gray-600 mb-1.5">Cliente cadastrado</label>
                    <select value={customerIdInput} onChange={e => setCustomerIdInput(e.target.value)} className="w-full h-11 px-3 rounded-xl border border-gray-200 text-sm bg-white">
                      <option value="">— Nenhum —</option>
                      {customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-gray-600 mb-1.5">Ou nome livre</label>
                    <Input value={customerNameInput} onChange={e => setCustomerNameInput(e.target.value)} placeholder="Opcional" disabled={!!customerIdInput} className="h-11 rounded-xl border-gray-200 disabled:opacity-50" />
                  </div>
                </div>
                <div>
                  <label className="block text-sm font-semibold text-gray-600 mb-1.5">Categoria</label>
                  <select value={categoryInput} onChange={e => setCategoryInput(e.target.value as ReceivableCategory)} className="w-full h-11 px-3 rounded-xl border border-gray-200 text-sm bg-white">
                    {CATEGORY_OPTIONS.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-sm font-semibold text-gray-600 mb-1.5">Valor *</label>
                    <div className="relative">
                      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-gray-400 font-bold pointer-events-none">R$</span>
                      <Input value={amountInput} onChange={e => setAmountInput(formatCurrencyInput(e.target.value))} placeholder="0,00" className="h-11 pl-9 rounded-xl font-mono border-gray-200" />
                    </div>
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-gray-600 mb-1.5">Vencimento *</label>
                    <div className="relative">
                      <Calendar className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 pointer-events-none" />
                      <Input type="date" value={dueDateInput} onChange={e => setDueDateInput(e.target.value)} className="h-11 pl-9 rounded-xl border-gray-200" />
                    </div>
                  </div>
                </div>
                <div>
                  <label className="block text-sm font-semibold text-gray-600 mb-1.5">Observações</label>
                  <textarea value={notesInput} onChange={e => setNotesInput(e.target.value)} rows={2} placeholder="Opcional" className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm resize-none" />
                </div>
              </div>
              <div className="flex gap-3 mt-6">
                <Button variant="outline" className="flex-1 h-12 rounded-xl" onClick={() => setIsEditing(false)}>Cancelar</Button>
                <Button disabled={isSaving} className="flex-1 h-12 rounded-xl bg-mr-red hover:bg-mr-red-dark text-white" onClick={handleSave}>
                  {isSaving ? 'Salvando...' : 'Salvar'}
                </Button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Receive modal */}
      <AnimatePresence>
        {receivingItem && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4">
            <motion.div initial={{ scale: 0.95, y: 20 }} animate={{ scale: 1, y: 0 }} exit={{ scale: 0.95, y: 20 }} className="bg-white rounded-2xl p-6 w-full max-w-sm shadow-2xl">
              <div className="w-16 h-16 bg-emerald-100 rounded-full flex items-center justify-center mx-auto mb-4">
                <Wallet className="w-8 h-8 text-emerald-600" />
              </div>
              <h3 className="text-xl font-bold text-gray-900 text-center mb-1">Receber Pagamento</h3>
              <p className="text-sm text-gray-500 text-center mb-5">{receivingItem.description}</p>
              <label className="block text-sm font-semibold text-gray-600 mb-1.5">Valor recebido</label>
              <div className="relative mb-4">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-gray-400 font-bold pointer-events-none">R$</span>
                <Input value={receiveAmountInput} onChange={e => setReceiveAmountInput(formatCurrencyInput(e.target.value))} className="h-12 pl-9 rounded-xl font-mono text-lg font-bold border-gray-200" />
              </div>
              <label className="block text-sm font-semibold text-gray-600 mb-1.5">Forma de recebimento</label>
              <div className="grid grid-cols-3 gap-2 mb-2">
                {RECEIVE_METHODS.map(m => (
                  <button
                    key={m}
                    onClick={() => setReceiveMethod(m)}
                    className={`h-10 rounded-xl text-sm font-bold border-2 transition-colors ${receiveMethod === m ? 'bg-emerald-600 border-emerald-600 text-white' : 'border-gray-200 text-gray-600 hover:border-emerald-300'}`}
                  >
                    {m}
                  </button>
                ))}
              </div>
              <p className="text-xs text-gray-400 mb-5">Isso cria automaticamente uma entrada no Caixa.</p>
              <div className="flex gap-3">
                <Button variant="outline" className="flex-1 h-12 rounded-xl" onClick={() => setReceivingId(null)}>Cancelar</Button>
                <Button className="flex-1 h-12 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white" onClick={confirmReceive}>Confirmar</Button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Delete confirm */}
      <AnimatePresence>
        {deleteTarget && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4">
            <motion.div initial={{ scale: 0.95, y: 20 }} animate={{ scale: 1, y: 0 }} exit={{ scale: 0.95, y: 20 }} className="bg-white rounded-2xl p-6 w-full max-w-sm shadow-2xl text-center">
              <div className="w-16 h-16 bg-red-100 rounded-full flex items-center justify-center mx-auto mb-4">
                <Trash2 className="w-8 h-8 text-red-600" />
              </div>
              <h3 className="text-xl font-bold text-gray-900 mb-2">Excluir Conta</h3>
              <p className="text-gray-500 mb-6">Tem certeza que deseja excluir "{deleteTarget.description}"?</p>
              <div className="flex gap-3">
                <Button variant="outline" className="flex-1 h-12 rounded-xl" onClick={() => setDeleteTarget(null)}>Cancelar</Button>
                <Button className="flex-1 h-12 rounded-xl bg-red-600 hover:bg-red-700 text-white" onClick={confirmDelete}>Excluir</Button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
