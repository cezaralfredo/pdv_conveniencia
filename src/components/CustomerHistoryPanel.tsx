import { useEffect, useMemo, useState } from 'react';
import { ShoppingBag, ChevronDown, Calendar, Receipt, AlertCircle, Loader2, Wine } from 'lucide-react';
import { fetchCustomerHistory, getSales, Sale, Receivable, ensureBottleLoansLoaded, getCustomerPendingBottles } from '@/store/data';
import { useDataSync } from '@/hooks/useDataSync';
import { formatCurrency } from '@/lib/utils';

// Histórico de compras de um cliente: resumo, contas a receber em aberto e a
// lista de vendas (clique para ver os itens). Busca o histórico COMPLETO no
// servidor; sem internet, mostra só as vendas já carregadas neste aparelho.

type Props = {
  customerId: string;
  customerName?: string;
};

const PAGE = 15;

const fmtDate = (iso: string) => {
  const d = new Date(iso);
  return `${d.toLocaleDateString('pt-BR')} ${d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
};

export function CustomerHistoryPanel({ customerId, customerName }: Props) {
  const [loading, setLoading] = useState(true);
  const [isPartial, setIsPartial] = useState(false);
  const [sales, setSales] = useState<Sale[]>([]);
  const [receivables, setReceivables] = useState<Receivable[]>([]);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [visible, setVisible] = useState(PAGE);
  // Cascos (garrafas retornáveis) que o cliente ainda não devolveu
  const [pendingBottles, setPendingBottles] = useState(() => getCustomerPendingBottles(customerId, customerName));
  useEffect(() => {
    setPendingBottles(getCustomerPendingBottles(customerId, customerName));
    void ensureBottleLoansLoaded();
  }, [customerId, customerName]);
  useDataSync(['bottleLoansUpdated'], () => setPendingBottles(getCustomerPendingBottles(customerId, customerName)));

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setExpandedId(null);
    setVisible(PAGE);
    fetchCustomerHistory(customerId).then(data => {
      if (cancelled) return;
      if (data) {
        setSales(data.sales);
        setReceivables(data.receivables);
        setIsPartial(false);
      } else {
        // Sem internet/erro: usa o que já está em memória (últimos dias).
        const name = (customerName || '').trim().toLowerCase();
        setSales(getSales().filter(s =>
          s.customerId === customerId ||
          (!s.customerId && name && (s.customerName || '').trim().toLowerCase() === name)
        ));
        setReceivables([]);
        setIsPartial(true);
      }
      setLoading(false);
    });
    return () => { cancelled = true; };
  }, [customerId, customerName]);

  const validSales = useMemo(
    () => sales
      .filter(s => (s as any).status !== 'cancelled')
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()),
    [sales]
  );

  const summary = useMemo(() => {
    const totalSpent = validSales.reduce((s, x) => s + (Number(x.total) || 0), 0);
    const count = validSales.length;
    return {
      count,
      totalSpent,
      avg: count > 0 ? totalSpent / count : 0,
      last: validSales[0]?.date,
      first: validSales[count - 1]?.date,
      openReceivables: receivables.reduce((s, r) => s + (Number(r.amount) || 0), 0),
    };
  }, [validSales, receivables]);

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 py-12 text-sm font-semibold text-gray-500">
        <Loader2 className="w-4 h-4 animate-spin" /> Carregando compras do cliente…
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {isPartial && (
        <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          Sem conexão com o servidor: mostrando só as vendas recentes guardadas neste aparelho.
        </div>
      )}

      {/* Resumo */}
      <div className="grid grid-cols-2 gap-2">
        <Stat label="Compras" value={String(summary.count)} />
        <Stat label="Total gasto" value={formatCurrency(summary.totalSpent)} />
        <Stat label="Média por compra" value={formatCurrency(summary.avg)} />
        <Stat
          label="Última compra"
          value={summary.last ? new Date(summary.last).toLocaleDateString('pt-BR') : '—'}
          hint={summary.first && summary.count > 1 ? `Cliente desde ${new Date(summary.first).toLocaleDateString('pt-BR')}` : undefined}
        />
      </div>

      {pendingBottles > 0 && (
        <div className="flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-sm font-bold text-amber-800">
          <Wine className="w-4 h-4 shrink-0" />
          {pendingBottles} casco{pendingBottles === 1 ? '' : 's'} pendente{pendingBottles === 1 ? '' : 's'}
        </div>
      )}

      {/* Contas a receber em aberto */}
      {receivables.length > 0 && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-3 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-extrabold uppercase tracking-wide text-red-700">A receber (em aberto)</span>
            <span className="text-base font-black text-red-700 tabular-nums">{formatCurrency(summary.openReceivables)}</span>
          </div>
          <ul className="space-y-1">
            {receivables.map(r => (
              <li key={r.id} className="flex justify-between gap-3 text-xs text-red-800">
                <span className="min-w-0 truncate">{r.description}</span>
                <span className="shrink-0 tabular-nums">
                  {formatCurrency(r.amount)} · vence {new Date(r.dueDate).toLocaleDateString('pt-BR')}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Lista de compras */}
      {validSales.length === 0 ? (
        <div className="py-10 text-center text-gray-400">
          <ShoppingBag className="w-10 h-10 mx-auto mb-2 opacity-30" />
          <p className="text-sm font-semibold">Nenhuma compra registrada para este cliente.</p>
        </div>
      ) : (
        <div className="space-y-2">
          {validSales.slice(0, visible).map(sale => {
            const open = expandedId === sale.id;
            const byNameOnly = !sale.customerId;
            return (
              <div key={sale.id} className="rounded-xl border border-gray-200 bg-white overflow-hidden">
                <button
                  type="button"
                  onClick={() => setExpandedId(open ? null : sale.id)}
                  aria-expanded={open}
                  className="w-full flex items-center gap-3 px-3 py-2.5 text-left hover:bg-gray-50 transition-colors"
                >
                  <Calendar className="w-4 h-4 text-gray-400 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-bold text-gray-900 tabular-nums">{fmtDate(sale.date)}</p>
                    <p className="text-[11px] font-semibold text-gray-500 truncate">
                      {sale.items.length} {sale.items.length === 1 ? 'item' : 'itens'} · {sale.paymentMethod}
                      {byNameOnly && <span className="ml-1 text-amber-700" title="Venda sem vínculo com o cadastro, encontrada pelo nome do cliente">· pelo nome</span>}
                    </p>
                  </div>
                  <span className={`text-sm font-black tabular-nums shrink-0 ${sale.paymentMethod === 'Pagar Depois' ? 'text-orange-600' : 'text-gray-900'}`}>
                    {formatCurrency(sale.total)}
                  </span>
                  <ChevronDown className={`w-4 h-4 text-gray-400 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
                </button>
                {open && (
                  <div className="border-t border-gray-100 bg-gray-50 px-3 py-2.5 space-y-1.5">
                    {sale.items.map((item, idx) => (
                      <div key={idx} className="flex justify-between gap-3 text-xs">
                        <span className="min-w-0 text-gray-700">{item.quantity}x {item.name}</span>
                        <span className="shrink-0 font-semibold text-gray-900 tabular-nums">{formatCurrency(item.price * item.quantity)}</span>
                      </div>
                    ))}
                    {(Number(sale.discount) || 0) > 0 && (
                      <div className="flex justify-between text-xs text-emerald-700 font-semibold">
                        <span>Desconto</span><span className="tabular-nums">−{formatCurrency(Number(sale.discount))}</span>
                      </div>
                    )}
                    {(Number(sale.deliveryFee) || 0) > 0 && (
                      <div className="flex justify-between text-xs text-gray-600">
                        <span>Entrega</span><span className="tabular-nums">+{formatCurrency(Number(sale.deliveryFee))}</span>
                      </div>
                    )}
                    {(Number(sale.cardFee) || 0) > 0 && (
                      <div className="flex justify-between text-xs text-gray-600">
                        <span>Taxa do cartão</span><span className="tabular-nums">+{formatCurrency(Number(sale.cardFee))}</span>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
          {validSales.length > visible && (
            <button
              type="button"
              onClick={() => setVisible(v => v + PAGE)}
              className="w-full flex items-center justify-center gap-2 h-10 rounded-xl border border-gray-200 text-sm font-bold text-gray-700 hover:bg-gray-50"
            >
              <Receipt className="w-4 h-4" />
              Mostrar mais ({validSales.length - visible} restantes)
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-xl border border-gray-200 bg-white px-3 py-2.5 min-w-0">
      <p className="text-[11px] font-bold text-gray-500">{label}</p>
      <p className="text-lg font-black text-gray-900 tabular-nums truncate">{value}</p>
      {hint && <p className="text-[10px] font-semibold text-gray-400 truncate">{hint}</p>}
    </div>
  );
}
