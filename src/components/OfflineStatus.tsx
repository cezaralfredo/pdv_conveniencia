import React, { useEffect, useState } from 'react';
import { CloudOff, RefreshCw, AlertTriangle, LogIn, X, CheckCircle2 } from 'lucide-react';
import { toast } from 'sonner';
import { getOfflineSyncStatus, retryFailedOfflineSales, flushOfflineQueue, OfflineSyncStatus, OfflineOp, isOfflineSaleOp } from '@/store/data';
import { formatCurrency } from '@/lib/utils';

// Como cada operação da fila aparece na lista de recusadas
const describeOp = (op: OfflineOp): { key: string; when: string; title: string; value?: number; detail: string } => {
  const who = op.operatorName ? `operador: ${op.operatorName}` : '';
  if (isOfflineSaleOp(op)) {
    return {
      key: `sale:${op.sale.id}`,
      when: op.sale.date || op.queuedAt,
      title: `Venda · ${op.sale.paymentMethod || '—'}${op.sale.customerName ? ` · ${op.sale.customerName}` : ''}`,
      value: Number(op.sale.total) || 0,
      detail: [(op.sale.items || []).map((i: any) => `${i.quantity}× ${i.name || i.productName || ''}`).join(', '), who].filter(Boolean).join(' — '),
    };
  }
  switch (op.kind) {
    case 'registerOpen':
      return { key: `ro:${op.register.id}`, when: op.register.openedAt || op.queuedAt, title: 'Abertura de caixa', value: Number(op.register.openingBalance) || 0, detail: who };
    case 'registerClose':
      return { key: `rc:${op.registerId}`, when: op.closedAt || op.queuedAt, title: 'Fechamento de caixa', value: op.countedCash ?? undefined, detail: [`autorizado por ${op.approval?.authorizerName || 'gerente'}`, who].filter(Boolean).join(' — ') };
    case 'cashEntry':
      return { key: `ce:${op.entry.id}`, when: op.entry.date || op.queuedAt, title: `${op.entry.type === 'in' ? 'Entrada' : 'Saída'} de caixa · ${op.entry.description}`, value: Number(op.entry.amount) || 0, detail: who };
    case 'customer':
      return { key: `cu:${op.customer.id}:${op.queuedAt}`, when: op.queuedAt, title: `Cliente · ${op.customer.name || ''}`, detail: who };
  }
};

// Selo do modo offline do app desktop (canto inferior esquerdo, acima da
// barra do PDV). No navegador não aparece nada (status.enabled = false).
export default function OfflineStatus() {
  const [status, setStatus] = useState<OfflineSyncStatus>(getOfflineSyncStatus());
  const [showFailed, setShowFailed] = useState(false);

  useEffect(() => {
    const onStatus = () => setStatus(getOfflineSyncStatus());
    const onSynced = (e: Event) => {
      const { synced, sales, shortages } = (e as CustomEvent).detail || {};
      const others = (Number(synced) || 0) - (Number(sales) || 0);
      const parts = [
        sales > 0 ? `${sales} venda${sales > 1 ? 's' : ''}` : '',
        others > 0 ? `${others} ${others > 1 ? 'operações' : 'operação'} de caixa/cliente` : '',
      ].filter(Boolean).join(' e ');
      toast.success(`Feito sem internet e já enviado ao sistema: ${parts}.`);
      if (shortages?.length) {
        const list = shortages.slice(0, 4).map((s: any) => `${s.productName} (faltou ${s.shortage})`).join(', ');
        toast.warning(`Estoque divergente: vendido offline mais do que havia no sistema — ${list}. Confira o estoque.`, { duration: 12000 });
      }
    };
    window.addEventListener('offlineStatusChanged', onStatus);
    window.addEventListener('offlineSalesSynced', onSynced);
    onStatus();
    return () => {
      window.removeEventListener('offlineStatusChanged', onStatus);
      window.removeEventListener('offlineSalesSynced', onSynced);
    };
  }, []);

  // Quando termina de guardar tudo no computador, avisa por alguns segundos
  const [justReady, setJustReady] = useState(false);
  const wasReady = React.useRef(status.ready);
  useEffect(() => {
    if (status.ready && !wasReady.current) {
      setJustReady(true);
      const t = setTimeout(() => setJustReady(false), 8000);
      wasReady.current = true;
      return () => clearTimeout(t);
    }
    wasReady.current = status.ready;
  }, [status.ready]);

  if (!status.enabled) return null;
  const failedCount = status.failed.length;
  if (status.online && status.pending === 0 && failedCount === 0) {
    if (status.ready && !justReady) return null;
    return (
      <div className="fixed left-3 bottom-[76px] z-[60] pointer-events-none print:hidden" role="status" aria-live="polite">
        <div className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-[13px] font-semibold shadow-lg ${status.ready ? 'bg-emerald-100 text-emerald-950 border-emerald-300' : 'bg-zinc-100 text-zinc-800 border-zinc-300'}`}>
          {status.ready
            ? <><CheckCircle2 className="w-4 h-4 shrink-0" /> Pronto: este computador já funciona sem internet</>
            : <><RefreshCw className="w-4 h-4 shrink-0 animate-spin" /> Preparando para funcionar sem internet…</>}
        </div>
      </div>
    );
  }

  const plural = (n: number, s: string, p: string) => (n === 1 ? s : p);

  let tone = 'bg-amber-100 text-amber-950 border-amber-300';
  let icon = <CloudOff className="w-4 h-4 shrink-0" />;
  let text: React.ReactNode;
  if (!status.online) {
    text = (
      <>
        <strong>Sem internet</strong> — vendas e caixa ficam guardados neste computador
        {status.pending > 0 && <> · <strong>{status.pending}</strong> aguardando
          {status.pendingSales > 0 && <> ({status.pendingSales} {plural(status.pendingSales, 'venda', 'vendas')}, {formatCurrency(status.pendingTotal)})</>}</>}
      </>
    );
  } else if (status.needsLogin && status.pending > 0) {
    tone = 'bg-sky-100 text-sky-950 border-sky-300';
    icon = <LogIn className="w-4 h-4 shrink-0" />;
    text = <>Entre no sistema para enviar <strong>{status.pending}</strong> {plural(status.pending, 'operação feita', 'operações feitas')} sem internet</>;
  } else if (status.pending > 0) {
    tone = 'bg-sky-100 text-sky-950 border-sky-300';
    icon = <RefreshCw className={`w-4 h-4 shrink-0 ${status.syncing ? 'animate-spin' : ''}`} />;
    text = <>{status.syncing ? 'Enviando' : 'Aguardando envio de'} <strong>{status.pending}</strong> {plural(status.pending, 'operação feita', 'operações feitas')} sem internet</>;
  } else {
    text = null;
  }

  return (
    <>
      <div className="fixed left-3 bottom-[76px] z-[60] flex flex-col items-start gap-2 pointer-events-none print:hidden" role="status" aria-live="polite">
        {text && (
          <div className={`pointer-events-auto flex items-center gap-2 max-w-[min(560px,calc(100vw-24px))] rounded-xl border px-3 py-2 text-[13px] font-semibold shadow-lg ${tone}`}>
            {icon}
            <span className="leading-snug">{text}</span>
            {status.online && status.pending > 0 && !status.syncing && !status.needsLogin && (
              <button type="button" onClick={() => void flushOfflineQueue()} className="ml-1 rounded-lg bg-white/70 px-2 py-0.5 text-xs font-extrabold hover:bg-white">
                Enviar agora
              </button>
            )}
          </div>
        )}
        {failedCount > 0 && (
          <button
            type="button"
            onClick={() => setShowFailed(true)}
            className="pointer-events-auto flex items-center gap-2 rounded-xl border border-red-300 bg-red-100 px-3 py-2 text-[13px] font-semibold text-red-950 shadow-lg hover:bg-red-50"
          >
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span><strong>{failedCount}</strong> {plural(failedCount, 'operação offline foi recusada', 'operações offline foram recusadas')} pelo sistema — ver</span>
          </button>
        )}
      </div>

      {showFailed && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4" onClick={() => setShowFailed(false)}>
          <div className="w-full max-w-2xl max-h-[80vh] overflow-hidden rounded-2xl bg-white text-zinc-900 shadow-2xl flex flex-col" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-zinc-200 px-5 py-4">
              <div>
                <h2 className="text-lg font-extrabold">Operações offline recusadas</h2>
                <p className="text-sm text-zinc-600">Feitas sem internet e não aceitas pelo sistema. Continuam guardadas neste computador.</p>
              </div>
              <button type="button" onClick={() => setShowFailed(false)} className="rounded-lg p-2 hover:bg-zinc-100" aria-label="Fechar"><X className="w-5 h-5" /></button>
            </div>
            <div className="overflow-y-auto divide-y divide-zinc-100">
              {status.failed.map(f => {
                const d = describeOp(f);
                return (
                  <div key={d.key} className="px-5 py-3">
                    <div className="flex items-baseline justify-between gap-3">
                      <strong className="text-sm">{new Date(d.when).toLocaleString('pt-BR')} · {d.title}</strong>
                      {d.value != null && <strong className="tabular-nums">{formatCurrency(d.value)}</strong>}
                    </div>
                    {d.detail && <p className="text-xs text-zinc-500 mt-0.5">{d.detail}</p>}
                    <p className="text-xs font-semibold text-red-700 mt-1">Motivo: {f.error}</p>
                  </div>
                );
              })}
            </div>
            <div className="flex justify-end gap-2 border-t border-zinc-200 px-5 py-3">
              <button type="button" onClick={() => setShowFailed(false)} className="rounded-xl px-4 py-2 text-sm font-bold hover:bg-zinc-100">Fechar</button>
              <button
                type="button"
                disabled={!status.online}
                onClick={() => { void retryFailedOfflineSales(); setShowFailed(false); }}
                className="rounded-xl bg-amber-400 px-4 py-2 text-sm font-extrabold text-zinc-950 hover:bg-amber-300 disabled:opacity-50"
              >
                Tentar enviar de novo
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
