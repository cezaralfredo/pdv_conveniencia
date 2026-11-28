import React, { useEffect, useState } from 'react';
import { CloudOff, RefreshCw, AlertTriangle, LogIn, X } from 'lucide-react';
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

// Aviso do modo offline do app desktop. No navegador não aparece nada
// (status.enabled = false).
//
// Onde aparece:
//  - telas do painel: na barra do topo (<OfflineStatusTopbar /> no Layout);
//  - PDV (tela cheia, sem barra do topo) e login: fixo no canto inferior
//    esquerdo (<OfflineStatus /> no App), sem cobrir a busca de produtos.
// Só aparece quando a internet cai — e depois, enquanto houver operações
// feitas offline aguardando envio ou recusadas (precisam de atenção).

// Quantas barras do topo estão montadas: com uma na tela, o aviso fixo some.
let topbarSlots = 0;
const slotListeners = new Set<() => void>();
const notifySlots = () => slotListeners.forEach(l => l());

const plural = (n: number, s: string, p: string) => (n === 1 ? s : p);

function useOfflineStatus() {
  const [status, setStatus] = useState<OfflineSyncStatus>(getOfflineSyncStatus());
  useEffect(() => {
    const onStatus = () => setStatus(getOfflineSyncStatus());
    window.addEventListener('offlineStatusChanged', onStatus);
    onStatus();
    return () => window.removeEventListener('offlineStatusChanged', onStatus);
  }, []);
  return status;
}

type Notice = { tone: string; icon: React.ReactNode; text: React.ReactNode; title: string; canSend: boolean };

// O que mostrar agora (null = nada). Online e sem pendências: nada.
function buildNotice(status: OfflineSyncStatus): Notice | null {
  if (!status.enabled) return null;
  if (!status.online) {
    const waiting = status.pending > 0
      ? ` · ${status.pending} aguardando${status.pendingSales > 0 ? ` (${status.pendingSales} ${plural(status.pendingSales, 'venda', 'vendas')}, ${formatCurrency(status.pendingTotal)})` : ''}`
      : '';
    return {
      tone: 'bg-amber-100 text-amber-950 border-amber-300',
      icon: <CloudOff className="w-4 h-4 shrink-0" />,
      text: <><strong>Sem internet</strong> — vendas e caixa ficam guardados neste computador{waiting}</>,
      title: `Sem internet — vendas e caixa ficam guardados neste computador${waiting}`,
      canSend: false,
    };
  }
  if (status.pending > 0 && status.needsLogin) {
    const t = `Entre no sistema para enviar ${status.pending} ${plural(status.pending, 'operação feita', 'operações feitas')} sem internet`;
    return { tone: 'bg-sky-100 text-sky-950 border-sky-300', icon: <LogIn className="w-4 h-4 shrink-0" />, text: t, title: t, canSend: false };
  }
  if (status.pending > 0) {
    const t = `${status.syncing ? 'Enviando' : 'Aguardando envio de'} ${status.pending} ${plural(status.pending, 'operação feita', 'operações feitas')} sem internet`;
    return {
      tone: 'bg-sky-100 text-sky-950 border-sky-300',
      icon: <RefreshCw className={`w-4 h-4 shrink-0 ${status.syncing ? 'animate-spin' : ''}`} />,
      text: t, title: t, canSend: !status.syncing,
    };
  }
  return null;
}

function SendNowButton() {
  return (
    <button type="button" onClick={() => void flushOfflineQueue()} className="ml-1 shrink-0 rounded-full bg-white/70 px-2 py-0.5 text-xs font-extrabold hover:bg-white">
      Enviar agora
    </button>
  );
}

function FailedButton({ count, onClick, compact }: { count: number; onClick: () => void; compact?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={`${count} ${plural(count, 'operação offline foi recusada', 'operações offline foram recusadas')} pelo sistema`}
      className={`pointer-events-auto flex shrink-0 items-center gap-2 border border-red-300 bg-red-100 font-semibold text-red-950 hover:bg-red-50 ${compact ? 'h-8 rounded-full px-3 text-[13px]' : 'rounded-xl px-3 py-2 text-[13px] shadow-lg'}`}
    >
      <AlertTriangle className="w-4 h-4 shrink-0" />
      {compact
        ? <span className="whitespace-nowrap"><strong>{count}</strong> {plural(count, 'recusada', 'recusadas')} — ver</span>
        : <span><strong>{count}</strong> {plural(count, 'operação offline foi recusada', 'operações offline foram recusadas')} pelo sistema — ver</span>}
    </button>
  );
}

function FailedModal({ status, onClose }: { status: OfflineSyncStatus; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4" onClick={onClose}>
      <div className="w-full max-w-2xl max-h-[80vh] overflow-hidden rounded-2xl bg-white text-zinc-900 shadow-2xl flex flex-col" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-zinc-200 px-5 py-4">
          <div>
            <h2 className="text-lg font-extrabold">Operações offline recusadas</h2>
            <p className="text-sm text-zinc-600">Feitas sem internet e não aceitas pelo sistema. Continuam guardadas neste computador.</p>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-2 hover:bg-zinc-100" aria-label="Fechar"><X className="w-5 h-5" /></button>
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
          <button type="button" onClick={onClose} className="rounded-xl px-4 py-2 text-sm font-bold hover:bg-zinc-100">Fechar</button>
          <button
            type="button"
            disabled={!status.online}
            onClick={() => { void retryFailedOfflineSales(); onClose(); }}
            className="rounded-xl bg-amber-400 px-4 py-2 text-sm font-extrabold text-zinc-950 hover:bg-amber-300 disabled:opacity-50"
          >
            Tentar enviar de novo
          </button>
        </div>
      </div>
    </div>
  );
}

/** Aviso na barra do topo do painel (Layout). */
export function OfflineStatusTopbar() {
  const status = useOfflineStatus();
  const [showFailed, setShowFailed] = useState(false);

  useEffect(() => {
    topbarSlots++;
    notifySlots();
    return () => { topbarSlots--; notifySlots(); };
  }, []);

  const notice = buildNotice(status);
  const failedCount = status.failed.length;
  if (!notice && failedCount === 0) return null;

  return (
    <>
      <div className="flex min-w-0 items-center gap-2 print:hidden" role="status" aria-live="polite">
        {notice && (
          <div title={notice.title} className={`flex h-8 min-w-0 items-center gap-2 rounded-full border px-3 text-[13px] font-semibold ${notice.tone}`}>
            {notice.icon}
            <span className="truncate">{notice.text}</span>
            {notice.canSend && <SendNowButton />}
          </div>
        )}
        {failedCount > 0 && <FailedButton compact count={failedCount} onClick={() => setShowFailed(true)} />}
      </div>
      {showFailed && <FailedModal status={status} onClose={() => setShowFailed(false)} />}
    </>
  );
}

/**
 * Montado uma vez no App: avisa quando as operações offline sobem e mostra o
 * aviso fixo (canto inferior esquerdo) nas telas SEM barra do topo (PDV, login).
 */
export default function OfflineStatus() {
  const status = useOfflineStatus();
  const [showFailed, setShowFailed] = useState(false);
  const [hasTopbar, setHasTopbar] = useState(topbarSlots > 0);

  useEffect(() => {
    const onSlots = () => setHasTopbar(topbarSlots > 0);
    slotListeners.add(onSlots);
    onSlots();
    return () => { slotListeners.delete(onSlots); };
  }, []);

  useEffect(() => {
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
    window.addEventListener('offlineSalesSynced', onSynced);
    return () => window.removeEventListener('offlineSalesSynced', onSynced);
  }, []);

  if (hasTopbar) return null;
  const notice = buildNotice(status);
  const failedCount = status.failed.length;
  if (!notice && failedCount === 0) return null;

  return (
    <>
      <div className="fixed left-3 bottom-[76px] z-[60] flex flex-col items-start gap-2 pointer-events-none print:hidden" role="status" aria-live="polite">
        {notice && (
          <div className={`pointer-events-auto flex items-center gap-2 max-w-[min(560px,calc(100vw-24px))] rounded-xl border px-3 py-2 text-[13px] font-semibold shadow-lg ${notice.tone}`}>
            {notice.icon}
            <span className="leading-snug">{notice.text}</span>
            {notice.canSend && <SendNowButton />}
          </div>
        )}
        {failedCount > 0 && <FailedButton count={failedCount} onClick={() => setShowFailed(true)} />}
      </div>
      {showFailed && <FailedModal status={status} onClose={() => setShowFailed(false)} />}
    </>
  );
}
