import React, { useMemo } from 'react';
import { getProducts, getOrders, Sale, SaleItem, Product } from '@/store/data';
import { formatCurrency } from '@/lib/utils';
import { formatWeightLabel } from '@/lib/weight';

// Detalhe completo de uma venda: itens com faixa de preço (varejo, atacado,
// fardo…), quantidade em fardos + unidades, preço unitário, código, resumo
// (desconto, entrega, taxa, crédito) e pagamento. Usado no histórico do
// cliente e na janela "Detalhes da Venda" da tela Vendas.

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
  const buyPrice = Number(item.buyPriceAtSale ?? product?.buyPrice ?? 0) || 0;
  return { qty, price, tier, tierLabel, qtyLabel, lineTotal: price * qty, cost: buyPrice * qty };
}

type Props = {
  sale: Sale;
  /** Mostra lucro dos produtos (só admin/gerente) */
  showProfit?: boolean;
  /** Esconde o chip "Venda #…" (quando o número já aparece no título) */
  hideSaleChip?: boolean;
  /** Chips extras (cliente, caixa…) */
  extraChips?: React.ReactNode;
  /** Conteúdo depois do pagamento (ex.: quadro da maquininha) */
  children?: React.ReactNode;
};

export function SaleDetailView({ sale, showProfit, hideSaleChip, extraChips, children }: Props) {
  const productsById = useMemo(() => new Map(getProducts().map(p => [p.id, p])), []);
  const presaleId = (sale as any).presaleId as string | undefined;
  const orderNumber = useMemo(
    () => (presaleId ? (getOrders().find((o: any) => o.id === presaleId) as any)?.orderNumber : undefined),
    [presaleId],
  );
  const lines = sale.items.map(item => ({ item, ...itemInfo(item, productsById.get(item.productId)) }));
  const productsTotal = lines.reduce((s, l) => s + l.lineTotal, 0);
  const productsCost = lines.reduce((s, l) => s + l.cost, 0);
  const units = lines.reduce((s, l) => s + (l.item.isWeighted ? 0 : l.qty), 0);
  const discount = Number(sale.discount) || 0;
  const delivery = Number(sale.deliveryFee) || 0;
  const cardFee = Number(sale.cardFee) || 0;
  const usedCredit = Number(sale.usedCredit) || 0;
  const prepaid = Number(sale.prepaidAmount) || 0;
  const profit = productsTotal - productsCost;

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
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1.5">
        {!hideSaleChip && <Chip>Venda <b>#{sale.id.slice(-6).toUpperCase()}</b></Chip>}
        {extraChips}
        {sale.createdBy && <Chip>Vendedor <b>{sale.createdBy}</b></Chip>}
        {orderNumber != null && <Chip>Do pedido <b>#{orderNumber}</b></Chip>}
        {sale.deliveryAddress && <Chip>Entrega <b>{sale.deliveryAddress}</b></Chip>}
        {sale.status === 'cancelled' && <span className="rounded-md bg-red-100 px-2 py-0.5 text-[11px] font-bold text-red-700">Cancelada</span>}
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
        {showProfit && productsCost > 0 && (
          <Row
            label={`Lucro dos produtos (${productsTotal > 0 ? ((profit / productsTotal) * 100).toFixed(1).replace('.', ',') : '0'}%)`}
            value={formatCurrency(profit)}
            className={`font-bold ${profit < 0 ? 'text-red-600' : 'text-emerald-700'}`}
          />
        )}
      </div>

      <div className="space-y-1 text-[12.5px] tabular-nums">
        <p className="text-[10.5px] font-extrabold uppercase tracking-wide text-gray-500">Pagamento</p>
        {prepaid > 0 && (
          <Row
            label={prepaid >= sale.total - 0.009 && methods.length === 1 ? `Pago antes · ${methods[0]} (fora do caixa do dia)` : 'Pago antes'}
            value={formatCurrency(prepaid)}
            className={prepaid >= sale.total - 0.009 ? 'font-semibold text-gray-900' : 'text-gray-500'}
          />
        )}
        {payLines.filter(p => p.value > 0 || (payLines.length === 1 && prepaid <= 0)).map((p, i) => (
          <Row key={i} label={p.label} value={formatCurrency(p.value)} className="font-semibold text-gray-900" />
        ))}
        {received > 0 && change > 0.009 && (
          <Row label={`Recebido ${formatCurrency(received)} · troco`} value={formatCurrency(change)} muted />
        )}
      </div>

      {children}

      {sale.notes && (
        <p className="whitespace-pre-line rounded-lg bg-amber-50 px-3 py-2 text-[12.5px] font-semibold text-amber-800">Obs.: {sale.notes}</p>
      )}
    </div>
  );
}

export function Chip({ children }: { children: React.ReactNode }) {
  return <span className="max-w-full truncate rounded-md border border-gray-200 bg-gray-50 px-2 py-0.5 text-[11px] font-semibold text-gray-500 [&_b]:text-gray-900">{children}</span>;
}

function Row({ label, value, muted, className = '' }: { label: string; value: string; muted?: boolean; className?: string }) {
  return (
    <div className={`flex justify-between gap-3 ${muted ? 'text-gray-500' : ''} ${className}`}>
      <span className="min-w-0">{label}</span><span className="shrink-0">{value}</span>
    </div>
  );
}
