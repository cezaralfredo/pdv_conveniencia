import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ShoppingBag, ChevronDown, Calendar, Receipt, AlertCircle, Loader2, Wine } from 'lucide-react';
import { fetchCustomerHistory, getSales, getProducts, Sale, SaleItem, Product, Receivable, ensureBottleLoansLoaded, getCustomerPendingBottles } from '@/store/data';
import { useDataSync } from '@/hooks/useDataSync';
import { formatCurrency } from '@/lib/utils';
import { formatWeightLabel } from '@/lib/weight';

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
                {open && <SaleDetail sale={sale} />}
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

// ── Detalhe de uma compra ────────────────────────────────────────────────

const TIER_STYLE = {
  fardo: 'bg-amber-100 text-amber-800',
  atacado: 'bg-emerald-100 text-emerald-800',
  atacarejo: 'bg-teal-100 text-teal-800',
  varejo: 'bg-blue-100 text-blue-800',
} as const;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const boxWord = (boxType?: string) => {
  const t = (boxType || '').toLowerCase();
  if (t.startsWith('caix')) return ['caixa', 'caixas'] as const;
  if (t.startsWith('ma')) return ['maço', 'maços'] as const;
  if (t.startsWith('pac')) return ['pacote', 'pacotes'] as const;
  return ['fardo', 'fardos'] as const;
};

function itemInfo(item: SaleItem, product?: Product) {
  const qty = Number(item.quantity) || 0;
  const price = Number(item.price ?? (item as any).unitPrice) || 0;
  const boxQty = Number(item.boxQuantity || product?.boxQuantity) || 0;
  const tier: keyof typeof TIER_STYLE = item.isBox ? 'fardo' : item.isAtacarejo ? 'atacarejo' : item.isWholesale ? 'atacado' : 'varejo';
  const tierLabel = item.isBox ? (boxWord(product?.boxType)[0].replace(/^./, c => c.toUpperCase())) : tier === 'atacarejo' ? 'Atacarejo' : tier === 'atacado' ? 'Atacado' : 'Varejo';

  let qtyLabel: string;
  if (item.isWeighted) {
    qtyLabel = formatWeightLabel(item.weightGrams, item.quantity);
  } else if (item.isBox && boxQty > 1) {
    const [one, many] = boxWord(product?.boxType);
    const full = Math.floor(qty / boxQty);
    const rest = Math.round((qty - full * boxQty) * 1000) / 1000;
    qtyLabel = `${plural(full, one, many)} de ${boxQty}${rest > 0 ? ` + ${rest} un` : ''} (${qty} un)`;
  } else {
    qtyLabel = `${qty} un`;
  }
  return { qty, price, tier, tierLabel, qtyLabel, lineTotal: price * qty };
}

function SaleDetail({ sale }: { sale: Sale }) {
  const navigate = useNavigate();
  const productsById = useMemo(() => new Map(getProducts().map(p => [p.id, p])), []);
  const lines = sale.items.map(item => ({ item, ...itemInfo(item, productsById.get(item.productId)) }));
  const productsTotal = lines.reduce((s, l) => s + l.lineTotal, 0);
  const units = lines.reduce((s, l) => s + (l.item.isWeighted ? 0 : l.qty), 0);
  const discount = Number(sale.discount) || 0;
  const delivery = Number(sale.deliveryFee) || 0;
  const cardFee = Number(sale.cardFee) || 0;
  const usedCredit = Number(sale.usedCredit) || 0;
  const prepaid = Number(sale.prepaidAmount) || 0;

  // Pagamento: dividido mostra cada parte; dinheiro com valor recebido mostra o troco
  const methods = String(sale.paymentMethod || '').split(' + ').filter(Boolean);
  const payLines: { label: string; value: number }[] = [];
  if (methods.length === 2 && (sale.splitAmount1 != null || sale.splitAmount2 != null)) {
    payLines.push({ label: methods[0], value: Number(sale.splitAmount1) || 0 });
    payLines.push({ label: methods[1], value: Number(sale.splitAmount2) || 0 });
  } else if (methods.length > 0) {
    payLines.push({ label: methods.join(' + '), value: Math.max(0, sale.total - prepaid) });
  }
  const received = Number(sale.amountReceived) || 0;
  const change = methods.length === 1 && methods[0] === 'Dinheiro' && received > 0 ? received - Math.max(0, sale.total - prepaid) : 0;

  return (
    <div className="border-t border-gray-100 px-3 py-3 space-y-3">
      <div className="flex flex-wrap gap-1.5">
        <Chip>Venda <b>#{sale.id.slice(-6).toUpperCase()}</b></Chip>
        {sale.createdBy && <Chip>Vendedor <b>{sale.createdBy}</b></Chip>}
        {sale.deliveryAddress && <Chip>Entrega <b>{sale.deliveryAddress}</b></Chip>}
      </div>

      <div className="divide-y divide-dashed divide-gray-200">
        {lines.map(({ item, price, tier, tierLabel, qtyLabel, lineTotal }, idx) => (
          <div key={idx} className="py-2 first:pt-0">
            <div className="flex justify-between gap-3">
              <span className="min-w-0 text-[13px] font-bold text-gray-900">{item.name}</span>
              <span className="shrink-0 text-[13px] font-extrabold text-gray-900 tabular-nums">{formatCurrency(lineTotal)}</span>
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11.5px] text-gray-500 tabular-nums">
              <span className={`rounded px-1.5 text-[10px] font-extrabold uppercase tracking-wide ${TIER_STYLE[tier]}`}>{tierLabel}</span>
              <span>{qtyLabel}</span>
              <span>· {formatCurrency(price)} / {item.isWeighted ? 'kg' : 'un'}</span>
              {item.code != null && <span>· Cód. {item.code}</span>}
            </div>
          </div>
        ))}
      </div>

      <div className="rounded-lg bg-gray-50 px-3 py-2 space-y-1 text-[12.5px] tabular-nums">
        <Row label={units > 0 ? `Produtos (${units} un)` : 'Produtos'} value={formatCurrency(productsTotal)} muted />
        {discount > 0 && <Row label="Desconto" value={`− ${formatCurrency(discount)}`} className="text-emerald-700 font-semibold" />}
        {delivery > 0 && <Row label="Entrega" value={`+ ${formatCurrency(delivery)}`} muted />}
        {cardFee > 0 && <Row label="Taxa do cartão" value={`+ ${formatCurrency(cardFee)}`} muted />}
        {usedCredit > 0 && <Row label="Crédito do cliente usado" value={`− ${formatCurrency(usedCredit)}`} muted />}
        <Row label="Total" value={formatCurrency(sale.total)} className="border-t border-gray-200 pt-1.5 mt-1 text-[14px] font-black text-gray-900" />
      </div>

      <div className="space-y-1 text-[12.5px] tabular-nums">
        <p className="text-[10.5px] font-extrabold uppercase tracking-wide text-gray-500">Pagamento</p>
        {prepaid > 0 && <Row label="Pago antes" value={formatCurrency(prepaid)} muted />}
        {payLines.filter(p => p.value > 0 || payLines.length === 1).map((p, i) => (
          <Row key={i} label={p.label} value={formatCurrency(p.value)} className="font-semibold text-gray-900" />
        ))}
        {received > 0 && change > 0.009 && (
          <Row label={`Recebido ${formatCurrency(received)} · troco`} value={formatCurrency(change)} muted />
        )}
      </div>

      {sale.notes && (
        <p className="whitespace-pre-line rounded-lg bg-amber-50 px-3 py-2 text-[12.5px] font-semibold text-amber-800">Obs.: {sale.notes}</p>
      )}

      <button
        type="button"
        onClick={() => navigate('/painel/vendas', { state: { openSale: sale } })}
        className="w-full h-9 rounded-lg bg-gray-900 text-white text-[13px] font-bold hover:bg-gray-800 transition-colors"
        title="Abre a venda na tela Vendas (de lá dá para imprimir, editar ou devolver)"
      >
        Abrir em Vendas (imprimir, editar)
      </button>
    </div>
  );
}

function Chip({ children }: { children: React.ReactNode }) {
  return <span className="max-w-full truncate rounded-md border border-gray-200 bg-gray-50 px-2 py-0.5 text-[11px] font-semibold text-gray-500 [&_b]:text-gray-900">{children}</span>;
}

function Row({ label, value, muted, className = '' }: { label: string; value: string; muted?: boolean; className?: string }) {
  return (
    <div className={`flex justify-between gap-3 ${muted ? 'text-gray-500' : ''} ${className}`}>
      <span className="min-w-0">{label}</span><span className="shrink-0">{value}</span>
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
