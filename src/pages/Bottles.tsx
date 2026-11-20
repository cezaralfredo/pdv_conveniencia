import { useEffect, useMemo, useState } from 'react';
import { Search, Wine, Wallet, CheckCircle2, X, Users } from 'lucide-react';
import { ensureBottleLoansLoaded, getOpenBottleLoans, returnBottleLoan, keepBottleLoan, type BottleLoan } from '@/store/data';
import { useDataSync } from '@/hooks/useDataSync';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent } from '@/components/ui/card';
import { formatCurrency, matchesSearch } from '@/lib/utils';
import { loanPending, refundFor } from '@shared/bottles.js';
import { toast } from 'sonner';

const REFUND_METHODS = ['Dinheiro', 'Pix'] as const;

type CustomerGroup = { key: string; name: string; loans: BottleLoan[]; pending: number; deposit: number };

/** Caução ainda "em aberto" de um registro: proporcional ao que falta devolver. */
const openDeposit = (l: BottleLoan) => refundFor(l, loanPending(l));

export default function Bottles() {
  const [loans, setLoans] = useState<BottleLoan[]>(() => getOpenBottleLoans());
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [returning, setReturning] = useState<BottleLoan | null>(null);
  const [returnQty, setReturnQty] = useState('');
  const [refundMethod, setRefundMethod] = useState<string>('Dinheiro');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void ensureBottleLoansLoaded(true).finally(() => { setLoans(getOpenBottleLoans()); setLoading(false); });
  }, []);
  useDataSync(['bottleLoansUpdated'], () => setLoans(getOpenBottleLoans()));

  const groups = useMemo<CustomerGroup[]>(() => {
    const raw = search.trim();
    const map = new Map<string, CustomerGroup>();
    for (const l of loans) {
      if (l.status !== 'open' || loanPending(l) <= 0) continue;
      const name = l.customerName || 'Sem nome';
      if (raw && !matchesSearch([name, l.productName, l.notes || ''], raw)) continue;
      const key = l.customerId || `nome:${name.trim().toLowerCase()}`;
      const g = map.get(key) || { key, name, loans: [], pending: 0, deposit: 0 };
      g.loans.push(l);
      g.pending += loanPending(l);
      g.deposit += openDeposit(l);
      map.set(key, g);
    }
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  }, [loans, search]);

  const totals = useMemo(() => loans.reduce(
    (acc, l) => (l.status === 'open' ? { bottles: acc.bottles + loanPending(l), deposit: acc.deposit + openDeposit(l) } : acc),
    { bottles: 0, deposit: 0 }
  ), [loans]);
  const customersCount = useMemo(
    () => new Set(loans.filter(l => l.status === 'open' && loanPending(l) > 0).map(l => l.customerId || l.customerName || '')).size,
    [loans]
  );

  const openReturn = (loan: BottleLoan) => {
    setReturning(loan);
    setReturnQty(String(loanPending(loan)));
    setRefundMethod('Dinheiro');
  };

  const qtyNum = Math.floor(Number(returnQty) || 0);
  const refundPreview = returning ? refundFor(returning, qtyNum) : 0;

  const confirmReturn = async () => {
    if (!returning || busy) return;
    const pending = loanPending(returning);
    if (qtyNum <= 0 || qtyNum > pending) { toast.error(`Informe de 1 a ${pending} casco(s).`); return; }
    setBusy(true);
    const r = await returnBottleLoan(returning.id, qtyNum, refundMethod);
    setBusy(false);
    if (!r.ok) { toast.error(r.error || 'Erro ao registrar devolução'); return; }
    toast.success(refundPreview > 0
      ? `Cascos recebidos. Devolva ${formatCurrency(refundPreview)} de caução (${refundMethod}).`
      : 'Cascos recebidos.');
    setReturning(null);
  };

  const keep = async (loan: BottleLoan) => {
    const pending = loanPending(loan);
    const msg = `${loan.customerName || 'Cliente'} vai ficar com ${pending} casco(s) de ${loan.productName}?`
      + (openDeposit(loan) > 0 ? ` A caução de ${formatCurrency(openDeposit(loan))} fica com a loja.` : '');
    if (!window.confirm(msg)) return;
    const r = await keepBottleLoan(loan.id);
    if (!r.ok) toast.error(r.error || 'Erro ao encerrar cascos');
    else toast.success('Cascos encerrados.');
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-500">
      <div>
        <h2 className="text-[28px] sm:text-[34px] leading-none font-display font-extrabold text-zinc-900">Cascos</h2>
        <p className="text-sm font-semibold text-stone-600 mt-1.5">Garrafas retornáveis que os clientes levaram e ainda não devolveram.</p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card className="rounded-[20px] border border-[#e7e5df] bg-white">
          <CardContent className="p-5 flex items-center justify-between">
            <div>
              <p className="text-xs font-bold text-gray-400 uppercase tracking-wide">Cascos na rua</p>
              <p className="text-2xl font-black text-amber-600 mt-1">{totals.bottles}</p>
            </div>
            <div className="w-11 h-11 rounded-xl bg-amber-100 flex items-center justify-center shrink-0"><Wine className="w-5 h-5 text-amber-600" /></div>
          </CardContent>
        </Card>
        <Card className="rounded-[20px] border border-[#e7e5df] bg-white">
          <CardContent className="p-5 flex items-center justify-between">
            <div>
              <p className="text-xs font-bold text-gray-400 uppercase tracking-wide">Caução em aberto</p>
              <p className="text-2xl font-black text-gray-900 mt-1">{formatCurrency(totals.deposit)}</p>
            </div>
            <div className="w-11 h-11 rounded-xl bg-blue-100 flex items-center justify-center shrink-0"><Wallet className="w-5 h-5 text-blue-600" /></div>
          </CardContent>
        </Card>
        <Card className="rounded-[20px] border border-[#e7e5df] bg-white">
          <CardContent className="p-5 flex items-center justify-between">
            <div>
              <p className="text-xs font-bold text-gray-400 uppercase tracking-wide">Clientes com cascos</p>
              <p className="text-2xl font-black text-gray-900 mt-1">{customersCount}</p>
            </div>
            <div className="w-11 h-11 rounded-xl bg-emerald-100 flex items-center justify-center shrink-0"><Users className="w-5 h-5 text-emerald-600" /></div>
          </CardContent>
        </Card>
      </div>

      <Card className="rounded-[20px] border border-[#e7e5df] overflow-hidden bg-white">
        <div className="p-4 border-b border-gray-100 bg-gray-50/50">
          <div className="relative w-full sm:max-w-md">
            <Search className="absolute left-4 top-1/2 -translate-y-1/2 h-5 w-5 text-gray-400" />
            <Input placeholder="Buscar cliente ou produto..." className="pl-12 h-11 rounded-xl border-gray-200 bg-white" value={search} onChange={e => setSearch(e.target.value)} />
          </div>
        </div>

        {groups.length === 0 ? (
          <p className="p-10 text-center text-sm font-semibold text-stone-500">
            {loading ? 'Carregando...' : search.trim() ? 'Nenhum resultado para a busca.' : 'Nenhum casco pendente.'}
          </p>
        ) : (
          <div className="divide-y divide-gray-100">
            {groups.map(g => (
              <div key={g.key} className="p-4 sm:px-6">
                <div className="flex items-baseline justify-between gap-3 flex-wrap">
                  <p className="text-base font-extrabold text-zinc-900">{g.name}</p>
                  <p className="text-sm font-bold text-stone-600">
                    {g.pending} casco{g.pending === 1 ? '' : 's'}
                    {g.deposit > 0 && <> · caução {formatCurrency(g.deposit)}</>}
                  </p>
                </div>
                <div className="mt-2 space-y-2">
                  {g.loans.map(l => {
                    const pending = loanPending(l);
                    return (
                      <div key={l.id} className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4 rounded-xl border border-gray-100 bg-gray-50/60 px-3 py-2.5">
                        <div className="min-w-0 flex-1 text-sm">
                          <p className="font-bold text-zinc-900">
                            {pending}× {l.productName}
                            {l.returnedQty > 0 && <span className="ml-1 text-xs font-semibold text-stone-500">({l.returnedQty} de {l.quantity} já devolvidos)</span>}
                          </p>
                          <p className="text-xs font-semibold text-stone-500">
                            {new Date(l.createdAt).toLocaleDateString('pt-BR')}
                            {' · '}
                            {l.depositTotal > 0
                              ? `caução paga ${formatCurrency(l.depositTotal)}${l.depositPaymentMethod ? ` (${l.depositPaymentMethod})` : ''}`
                              : 'sem caução'}
                            {l.notes ? ` · ${l.notes}` : ''}
                          </p>
                        </div>
                        <div className="flex gap-2 shrink-0">
                          <Button size="sm" onClick={() => openReturn(l)} className="rounded-lg font-bold">
                            <CheckCircle2 className="w-4 h-4 mr-1" /> Recebi os cascos
                          </Button>
                          <Button size="sm" variant="outline" onClick={() => keep(l)} className="rounded-lg font-bold">
                            Cliente ficou com os cascos
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {returning && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => !busy && setReturning(null)}>
          <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-2xl space-y-4" onClick={e => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-lg font-extrabold text-zinc-900">Recebi os cascos</h3>
                <p className="text-sm font-semibold text-stone-500">{returning.customerName || 'Cliente'} · {returning.productName}</p>
              </div>
              <button onClick={() => setReturning(null)} className="p-1 rounded-lg hover:bg-gray-100 text-gray-500" aria-label="Fechar"><X className="w-4 h-4" /></button>
            </div>
            <div>
              <label className="text-xs font-bold text-stone-600 uppercase">Quantos cascos trouxe (de {loanPending(returning)})</label>
              <Input type="number" inputMode="numeric" min={1} max={loanPending(returning)} value={returnQty}
                onChange={e => setReturnQty(e.target.value)} onFocus={e => e.target.select()} className="mt-1 h-11 text-lg font-bold tabular-nums" />
            </div>
            {refundPreview > 0 && (
              <div className="space-y-2">
                <p className="text-sm font-bold text-zinc-900">Devolver caução: {formatCurrency(refundPreview)}</p>
                <div className="flex gap-2">
                  {REFUND_METHODS.map(m => (
                    <button key={m} type="button" onClick={() => setRefundMethod(m)}
                      className={`flex-1 h-10 rounded-xl border text-sm font-bold ${refundMethod === m ? 'border-amber-500 bg-amber-50 text-amber-800' : 'border-gray-200 text-gray-600'}`}>
                      {m}
                    </button>
                  ))}
                </div>
                <p className="text-xs font-semibold text-stone-500">Sai do seu caixa aberto como "Devolução de caução".</p>
              </div>
            )}
            <Button onClick={confirmReturn} disabled={busy} className="w-full h-11 font-extrabold">
              {busy ? 'Salvando...' : 'Confirmar'}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
