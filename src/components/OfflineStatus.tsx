import React, { useEffect, useState } from 'react';
import { CloudOff, RefreshCw, AlertTriangle, LogIn, X } from 'lucide-react';
import { toast } from 'sonner';
import { getOfflineSyncStatus, retryFailedOfflineSales, flushOfflineQueue, OfflineSyncStatus } from '@/store/data';
import { formatCurrency } from '@/lib/utils';

// Selo do modo offline do app desktop (canto inferior esquerdo, acima da
// barra do PDV). No navegador não aparece nada (status.enabled = false).
export default function OfflineStatus() {
  const [status, setStatus] = useState<OfflineSyncStatus>(getOfflineSyncStatus());
  const [showFailed, setShowFailed] = useState(false);

  useEffect(() => {
    const onStatus = () => setStatus(getOfflineSyncStatus());
    const onSynced = (e: Event) => {
      const { synced, shortages } = (e as CustomEvent).detail || {};
      toast.success(`${synced} venda${synced > 1 ? 's' : ''} feita${synced > 1 ? 's' : ''} sem internet ${synced > 1 ? 'foram enviadas' : 'foi enviada'} ao sistema.`);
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

  if (!status.enabled) return null;
  const failedCount = status.failed.length;
  if (status.online && status.pending === 0 && failedCount === 0) return null;

  const plural = (n: number, s: string, p: string) => (n === 1 ? s : p);

  let tone = 'bg-amber-100 text-amber-950 border-amber-300';
  let icon = <CloudOff className="w-4 h-4 shrink-0" />;
  let text: React.ReactNode;
  if (!status.online) {
    text = (
      <>
        <strong>Sem internet</strong> — vendas ficam guardadas neste computador
        {status.pending > 0 && <> · <strong>{status.pending}</strong> {plural(status.pending, 'aguardando', 'aguardando')} ({formatCurrency(status.pendingTotal)})</>}
      </>
    );
  } else if (status.needsLogin && status.pending > 0) {
    tone = 'bg-sky-100 text-sky-950 border-sky-300';
    icon = <LogIn className="w-4 h-4 shrink-0" />;
    text = <>Entre no sistema para enviar <strong>{status.pending}</strong> {plural(status.pending, 'venda feita', 'vendas feitas')} sem internet</>;
  } else if (status.pending > 0) {
    tone = 'bg-sky-100 text-sky-950 border-sky-300';
    icon = <RefreshCw className={`w-4 h-4 shrink-0 ${status.syncing ? 'animate-spin' : ''}`} />;
    text = <>{status.syncing ? 'Enviando' : 'Aguardando envio de'} <strong>{status.pending}</strong> {plural(status.pending, 'venda feita', 'vendas feitas')} sem internet</>;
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
            <span><strong>{failedCount}</strong> {plural(failedCount, 'venda offline foi recusada', 'vendas offline foram recusadas')} pelo sistema — ver</span>
          </button>
        )}
      </div>

      {showFailed && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4" onClick={() => setShowFailed(false)}>
          <div className="w-full max-w-2xl max-h-[80vh] overflow-hidden rounded-2xl bg-white text-zinc-900 shadow-2xl flex flex-col" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-zinc-200 px-5 py-4">
              <div>
                <h2 className="text-lg font-extrabold">Vendas offline recusadas</h2>
                <p className="text-sm text-zinc-600">Feitas sem internet e não aceitas pelo sistema. Continuam guardadas neste computador.</p>
              </div>
              <button type="button" onClick={() => setShowFailed(false)} className="rounded-lg p-2 hover:bg-zinc-100" aria-label="Fechar"><X className="w-5 h-5" /></button>
            </div>
            <div className="overflow-y-auto divide-y divide-zinc-100">
              {status.failed.map(f => (
                <div key={f.sale.id} className="px-5 py-3">
                  <div className="flex items-baseline justify-between gap-3">
                    <strong className="text-sm">
                      {new Date(f.sale.date || f.queuedAt).toLocaleString('pt-BR')} · {f.sale.paymentMethod || '—'}
                      {f.sale.customerName ? ` · ${f.sale.customerName}` : ''}
                    </strong>
                    <strong className="tabular-nums">{formatCurrency(Number(f.sale.total) || 0)}</strong>
                  </div>
                  <p className="text-xs text-zinc-500 mt-0.5">
                    {(f.sale.items || []).map((i: any) => `${i.quantity}× ${i.name || i.productName || ''}`).join(', ')}
                    {f.operatorName ? ` — operador: ${f.operatorName}` : ''}
                  </p>
                  <p className="text-xs font-semibold text-red-700 mt-1">Motivo: {f.error}</p>
                </div>
              ))}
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
