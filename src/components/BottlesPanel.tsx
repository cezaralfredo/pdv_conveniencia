import { useEffect, useState } from 'react';
import { AlertCircle, Wine, StickyNote } from 'lucide-react';
import { ensureBottleLoansLoaded, getCustomerPendingBottles } from '@/store/data';
import { useDataSync } from '@/hooks/useDataSync';
import { formatCurrency } from '@/lib/utils';
import type { BottleLine } from '@shared/bottles.js';

// Painel do PDV para cascos (garrafas retornáveis) + observação da venda.
// Só apresenta: o estado (trazidos, cobrar caução, observações) mora no POS,
// que também usa esses valores no checkout. Contas em shared/bottles.js.
type Props = {
  variant: 'light' | 'dark';
  /** Cascos vendidos, por produto */
  lines: BottleLine[];
  brought: Record<string, number>;
  onBroughtChange: (productId: string, qty: number) => void;
  pendingCount: number;
  depositPending: number;
  chargeDeposit: boolean;
  onChargeDepositChange: (v: boolean) => void;
  /** Venda no fiado: caução não é cobrada */
  depositBlocked: boolean;
  bottleNotes: string;
  onBottleNotesChange: (v: string) => void;
  saleNotes: string;
  onSaleNotesChange: (v: string) => void;
  customerId: string;
  customerName: string;
};

export function BottlesPanel(p: Props) {
  const dark = p.variant === 'dark';
  const [, setTick] = useState(0);
  useEffect(() => { void ensureBottleLoansLoaded(); }, []);
  useDataSync(['bottleLoansUpdated'], () => setTick(t => t + 1));

  const customerPending = p.customerId || p.customerName.trim()
    ? getCustomerPendingBottles(p.customerId || null, p.customerName)
    : 0;
  const totalBottles = p.lines.reduce((s, l) => s + l.quantity, 0);
  // Recolhido por padrão: a maioria dos clientes traz os cascos. Abre sozinho
  // quando já há pendência (ex.: pedido carregado de volta no PDV).
  const [leftBottles, setLeftBottles] = useState(p.pendingCount > 0);
  useEffect(() => { if (p.pendingCount > 0) setLeftBottles(true); }, [p.pendingCount]);
  const toggleLeftBottles = (on: boolean) => {
    setLeftBottles(on);
    for (const l of p.lines) p.onBroughtChange(l.productId, on ? 0 : l.quantity);
  };
  const hasDeposit = p.lines.some(l => l.depositPerUnit > 0);

  const card = dark
    ? 'rounded-xl border border-blue-700 bg-blue-950 px-3 py-2.5 text-blue-100'
    : 'rounded-2xl border border-stone-200 bg-white p-3 shadow-2xs text-stone-800';
  const muted = dark ? 'text-blue-300' : 'text-stone-500';
  const input = dark
    ? 'h-8 rounded-lg border border-blue-700 bg-white px-2 text-sm text-stone-900'
    : 'h-9 rounded-xl border border-stone-300 bg-white px-2 text-sm text-stone-900';

  return (
    <div className="space-y-2">
      {customerPending > 0 && (
        <div className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-bold ${dark ? 'border-amber-400 bg-amber-500/15 text-amber-200' : 'border-amber-300 bg-amber-50 text-amber-800'}`}>
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{p.customerName.trim() || 'Cliente'} está com {customerPending} casco{customerPending === 1 ? '' : 's'} pendente{customerPending === 1 ? '' : 's'}</span>
        </div>
      )}

      {p.lines.length > 0 && (
        <div className={card}>
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Wine className={`w-4 h-4 ${dark ? 'text-amber-300' : 'text-amber-600'}`} />
              <span className="text-xs font-black uppercase tracking-wider">Cascos</span>
            </div>
            <label className="flex items-center gap-2 text-xs font-bold cursor-pointer">
              <span className={muted}>{totalBottles} na venda · deixou cascos?</span>
              <input type="checkbox" checked={leftBottles} onChange={e => toggleLeftBottles(e.target.checked)} className="h-4 w-4 accent-amber-500" aria-label="Cliente deixou cascos pendentes" />
            </label>
          </div>

          {leftBottles && (<>
          <div className="mt-2 space-y-1.5">
            {p.lines.map(line => {
              const raw = p.brought[line.productId];
              const brought = raw == null ? line.quantity : Math.min(line.quantity, Math.max(0, raw));
              const pending = line.quantity - brought;
              return (
                <div key={line.productId} className="flex items-center gap-2 text-xs">
                  <div className="min-w-0 flex-1">
                    <p className="font-bold truncate">{line.productName}</p>
                    <p className={muted}>
                      {line.quantity} vendido{line.quantity === 1 ? '' : 's'}
                      {pending > 0 && <span className={`font-bold ${dark ? 'text-amber-300' : 'text-amber-700'}`}> · {pending} pendente{pending === 1 ? '' : 's'}</span>}
                    </p>
                  </div>
                  <label className={`shrink-0 text-[10px] font-bold uppercase ${muted}`}>Trouxe</label>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={line.quantity}
                    value={brought}
                    onFocus={e => e.target.select()}
                    onChange={e => {
                      const n = Math.floor(Number(e.target.value) || 0);
                      p.onBroughtChange(line.productId, Math.min(line.quantity, Math.max(0, n)));
                    }}
                    className={`${input} w-16 text-center font-bold tabular-nums`}
                    aria-label={`Cascos trazidos de ${line.productName}`}
                  />
                </div>
              );
            })}
          </div>

          {p.pendingCount > 0 && (
            <div className={`mt-2 pt-2 border-t ${dark ? 'border-blue-800' : 'border-stone-200'} space-y-2`}>
              {hasDeposit && (
                <label className="flex items-center justify-between gap-2 text-xs font-bold cursor-pointer">
                  <span className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={p.chargeDeposit && !p.depositBlocked}
                      disabled={p.depositBlocked}
                      onChange={e => p.onChargeDepositChange(e.target.checked)}
                      className="h-4 w-4 accent-amber-500"
                    />
                    Cobrar caução
                  </span>
                  <span className={`tabular-nums ${p.chargeDeposit && !p.depositBlocked ? (dark ? 'text-amber-300' : 'text-amber-700') : muted}`}>
                    {p.pendingCount} casco{p.pendingCount === 1 ? '' : 's'} · +{formatCurrency(p.depositPending)}
                  </span>
                </label>
              )}
              {hasDeposit && p.depositBlocked && (
                <p className={`text-[11px] ${muted}`}>Venda no fiado: a caução não é cobrada.</p>
              )}
              {!p.customerId && !p.customerName.trim() && (
                <p className={`text-[11px] font-bold ${dark ? 'text-red-300' : 'text-red-600'}`}>Informe o cliente: os cascos ficam no nome dele.</p>
              )}
              <input
                type="text"
                value={p.bottleNotes}
                onChange={e => p.onBottleNotesChange(e.target.value)}
                placeholder="Obs. dos cascos (ex.: devolve sábado)"
                maxLength={300}
                className={`${input} w-full`}
              />
            </div>
          )}
          </>)}
        </div>
      )}

      <div className={card}>
        <label className="flex items-center gap-2 text-xs font-black uppercase tracking-wider">
          <StickyNote className={`w-4 h-4 ${muted}`} />
          Observação
        </label>
        <textarea
          value={p.saleNotes}
          onChange={e => p.onSaleNotesChange(e.target.value)}
          placeholder="Aparece no comprovante e no pedido"
          maxLength={1000}
          rows={2}
          className={`mt-1.5 w-full resize-none rounded-lg border px-2 py-1.5 text-sm text-stone-900 bg-white ${dark ? 'border-blue-700' : 'border-stone-300'}`}
        />
      </div>
    </div>
  );
}
