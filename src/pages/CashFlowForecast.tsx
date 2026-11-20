import { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  getCashFlow, getPayables, getReceivables, loadHistoricalData,
  CashFlow, Payable, Receivable,
} from '@/store/data';
import { useDataSync } from '@/hooks/useDataSync';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Activity, Wallet, TrendingDown, TrendingUp, ArrowRight, CalendarClock } from 'lucide-react';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell } from 'recharts';
import { formatCurrency } from '@/lib/utils';
import { isActiveFlow, isBottleDepositFlow } from '@shared/registerTotals.js';

const DAYS_BACK = 14;
const DAYS_FORWARD = 30;

export default function CashFlowForecast() {
  const navigate = useNavigate();
  const [cashflow, setCashflow] = useState<CashFlow[]>([]);
  const [payables, setPayables] = useState<Payable[]>([]);
  const [receivables, setReceivables] = useState<Receivable[]>([]);

  useEffect(() => {
    void loadHistoricalData(['cashflow', 'finance']);
    setCashflow(getCashFlow());
    setPayables(getPayables());
    setReceivables(getReceivables());
  }, []);

  useDataSync(['cashflowUpdated', 'payablesUpdated', 'receivablesUpdated'], () => {
    setCashflow(getCashFlow());
    setPayables(getPayables());
    setReceivables(getReceivables());
  });

  // Saldo líquido histórico (entradas − saídas, não estornadas)
  const historicalBalance = useMemo(() => {
    return cashflow
      .filter(cf => isActiveFlow(cf as any) && !isBottleDepositFlow(cf as any))
      .reduce((s, cf) => s + (cf.type === 'in' ? cf.amount : -cf.amount), 0);
  }, [cashflow]);

  const pendingPayables = useMemo(() => payables.filter(p => p.status === 'pending'), [payables]);
  const pendingReceivables = useMemo(() => receivables.filter(r => r.status === 'pending'), [receivables]);

  const totalToPay = useMemo(() => pendingPayables.reduce((s, p) => s + p.amount, 0), [pendingPayables]);
  const totalToReceive = useMemo(() => pendingReceivables.reduce((s, r) => s + r.amount, 0), [pendingReceivables]);
  const projectedBalance = historicalBalance + totalToReceive - totalToPay;

  // Gráfico: fluxo líquido diário dos últimos DAYS_BACK dias
  const dailyChart = useMemo(() => {
    const days: { date: string; label: string; net: number }[] = [];
    for (let i = DAYS_BACK - 1; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const key = d.toISOString().slice(0, 10);
      days.push({ date: key, label: d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }), net: 0 });
    }
    const dayIndex = new Map(days.map((d, i) => [d.date, i]));
    for (const cf of cashflow) {
      if (!isActiveFlow(cf as any) || isBottleDepositFlow(cf as any)) continue;
      const key = new Date(cf.date).toISOString().slice(0, 10);
      const idx = dayIndex.get(key);
      if (idx == null) continue;
      days[idx].net += cf.type === 'in' ? cf.amount : -cf.amount;
    }
    return days;
  }, [cashflow]);

  // Próximos vencimentos: payables + receivables pendentes nos próximos DAYS_FORWARD dias (+ vencidos)
  const upcoming = useMemo(() => {
    const limit = new Date();
    limit.setDate(limit.getDate() + DAYS_FORWARD);
    type Row = { id: string; date: string; description: string; amount: number; kind: 'pay' | 'receive'; overdue: boolean };
    const today = new Date(new Date().toDateString());
    const rows: Row[] = [
      ...pendingPayables
        .filter(p => new Date(p.dueDate) <= limit)
        .map(p => ({ id: p.id, date: p.dueDate, description: p.description, amount: p.amount, kind: 'pay' as const, overdue: new Date(p.dueDate) < today })),
      ...pendingReceivables
        .filter(r => new Date(r.dueDate) <= limit)
        .map(r => ({ id: r.id, date: r.dueDate, description: r.description, amount: r.amount, kind: 'receive' as const, overdue: new Date(r.dueDate) < today })),
    ];
    return rows.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
  }, [pendingPayables, pendingReceivables]);

  return (
    <div className="space-y-6 animate-in fade-in duration-500">
      <div>
        <h2 className="text-[28px] sm:text-[34px] leading-none font-display font-extrabold text-zinc-900 flex items-center gap-3">
          Fluxo de Caixa
        </h2>
        <p className="text-sm font-semibold text-stone-600 mt-1.5">O que já aconteceu no caixa e o que ainda está por vir.</p>
      </div>

      {/* Summary cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="rounded-[20px] border border-[#e7e5df] bg-white">
          <CardContent className="p-5">
            <div className="flex items-center justify-between mb-1">
              <p className="text-xs font-bold text-gray-400 uppercase tracking-wide">Saldo do Caixa</p>
              <Wallet className="w-4 h-4 text-blue-500" />
            </div>
            <p className={`text-2xl font-black ${historicalBalance >= 0 ? 'text-gray-900' : 'text-red-600'}`}>{formatCurrency(historicalBalance)}</p>
            <p className="text-[11px] text-gray-400 mt-0.5">Entradas − saídas registradas</p>
          </CardContent>
        </Card>
        <Card className="rounded-[20px] border border-[#e7e5df] bg-white">
          <CardContent className="p-5">
            <div className="flex items-center justify-between mb-1">
              <p className="text-xs font-bold text-gray-400 uppercase tracking-wide">A Receber</p>
              <TrendingUp className="w-4 h-4 text-emerald-500" />
            </div>
            <p className="text-2xl font-black text-emerald-600">{formatCurrency(totalToReceive)}</p>
            <p className="text-[11px] text-gray-400 mt-0.5">{pendingReceivables.length} conta(s) pendente(s)</p>
          </CardContent>
        </Card>
        <Card className="rounded-[20px] border border-[#e7e5df] bg-white">
          <CardContent className="p-5">
            <div className="flex items-center justify-between mb-1">
              <p className="text-xs font-bold text-gray-400 uppercase tracking-wide">A Pagar</p>
              <TrendingDown className="w-4 h-4 text-red-500" />
            </div>
            <p className="text-2xl font-black text-red-600">{formatCurrency(totalToPay)}</p>
            <p className="text-[11px] text-gray-400 mt-0.5">{pendingPayables.length} conta(s) pendente(s)</p>
          </CardContent>
        </Card>
        <Card className="rounded-[20px] border border-[#e7e5df] bg-gray-900">
          <CardContent className="p-5">
            <div className="flex items-center justify-between mb-1">
              <p className="text-xs font-bold text-white/50 uppercase tracking-wide">Saldo Projetado</p>
              <Activity className="w-4 h-4 text-white/50" />
            </div>
            <p className={`text-2xl font-black ${projectedBalance >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>{formatCurrency(projectedBalance)}</p>
            <p className="text-[11px] text-white/40 mt-0.5">Saldo + a receber − a pagar</p>
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Gráfico de fluxo diário */}
        <Card className="rounded-[20px] border border-[#e7e5df] bg-white">
          <CardHeader className="border-b border-gray-100 pb-4">
            <CardTitle className="text-lg flex items-center gap-2 text-gray-800">
              <Activity className="w-5 h-5 text-mr-red" />
              Fluxo Líquido Diário (últimos {DAYS_BACK} dias)
            </CardTitle>
          </CardHeader>
          <CardContent className="p-4">
            <ResponsiveContainer width="100%" height={260}>
              <BarChart data={dailyChart}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f0f0f0" />
                <XAxis dataKey="label" tick={{ fontSize: 11 }} interval="preserveStartEnd" />
                <YAxis tick={{ fontSize: 11 }} tickFormatter={v => formatCurrency(v).replace('R$', '')} width={60} />
                <Tooltip formatter={(v: number) => formatCurrency(v)} />
                <Bar dataKey="net" radius={[4, 4, 0, 0]}>
                  {dailyChart.map((d, i) => (
                    <Cell key={i} fill={d.net >= 0 ? '#10b981' : '#ef4444'} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>

        {/* Próximos vencimentos */}
        <Card className="rounded-[20px] border border-[#e7e5df] bg-white">
          <CardHeader className="border-b border-gray-100 pb-4">
            <CardTitle className="text-lg flex items-center gap-2 text-gray-800">
              <CalendarClock className="w-5 h-5 text-mr-red" />
              Próximos Vencimentos ({DAYS_FORWARD} dias)
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0 max-h-[320px] overflow-y-auto">
            {upcoming.length === 0 ? (
              <div className="p-8 text-center text-gray-400">
                <CalendarClock className="w-10 h-10 mx-auto mb-3 text-gray-200" />
                Nada vencendo nos próximos {DAYS_FORWARD} dias.
              </div>
            ) : (
              <div className="divide-y divide-gray-100">
                {upcoming.map(row => (
                  <button
                    key={`${row.kind}-${row.id}`}
                    onClick={() => navigate(row.kind === 'pay' ? '/painel/contas-pagar' : '/painel/contas-receber')}
                    className="w-full flex items-center justify-between px-5 py-3 hover:bg-gray-50/70 transition-colors text-left"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${row.kind === 'pay' ? 'bg-red-100' : 'bg-emerald-100'}`}>
                        {row.kind === 'pay' ? <TrendingDown className="w-4 h-4 text-red-600" /> : <TrendingUp className="w-4 h-4 text-emerald-600" />}
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-gray-900 truncate">{row.description}</p>
                        <p className={`text-xs ${row.overdue ? 'text-red-500 font-bold' : 'text-gray-400'}`}>
                          {row.overdue ? 'Vencida em ' : ''}{new Date(row.date).toLocaleDateString('pt-BR')}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className={`text-sm font-bold ${row.kind === 'pay' ? 'text-red-600' : 'text-emerald-600'}`}>
                        {row.kind === 'pay' ? '−' : '+'}{formatCurrency(row.amount)}
                      </span>
                      <ArrowRight className="w-4 h-4 text-gray-300" />
                    </div>
                  </button>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
