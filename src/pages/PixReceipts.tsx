import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  fetchPixNotifications, fetchPixDevices, createPixDevice, revokePixDevice,
  getCashFlow, loadHistoricalData, PixNotification, PixDevice, CashFlow,
} from '@/store/data';
import { useDataSync } from '@/hooks/useDataSync';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { formatCurrency } from '@/lib/utils';
import { isPixListenerAvailable, pixListener, PixListenerStatus } from '@/lib/pixListener';
import { CheckCircle2, AlertCircle, Smartphone, RefreshCw, QrCode, Eye, EyeOff } from 'lucide-react';
import { toast } from 'sonner';

const toLocalDateStr = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

// Lançamento de Pix no caixa (venda, pedido, conta a receber…)
const isPixEntry = (cf: CashFlow) =>
  cf.type === 'in' && !cf.voided && !cf.reversalOf
  && (cf.cashType === 'pix' || /pix/i.test(cf.paymentMethod || ''));

const MATCH_WINDOW_MS = 60 * 60 * 1000;

export default function PixReceipts() {
  const [day, setDay] = useState(() => toLocalDateStr(new Date()));
  const [rows, setRows] = useState<PixNotification[]>([]);
  const [showAll, setShowAll] = useState(false);
  const [loading, setLoading] = useState(true);
  const [cashFlow, setCashFlow] = useState<CashFlow[]>(() => getCashFlow());
  const [devices, setDevices] = useState<PixDevice[]>([]);
  const [status, setStatus] = useState<PixListenerStatus | null>(null);
  const [activating, setActivating] = useState(false);
  const inApp = isPixListenerAvailable();

  const load = useCallback(async () => {
    const start = new Date(`${day}T00:00:00`);
    const end = new Date(`${day}T23:59:59.999`);
    const [list, devs] = await Promise.all([
      fetchPixNotifications({ start: start.toISOString(), end: end.toISOString(), all: showAll }),
      fetchPixDevices(),
    ]);
    setRows(list);
    setDevices(devs);
    setLoading(false);
  }, [day, showAll]);

  const refreshStatus = useCallback(async () => {
    if (!inApp) return;
    try { setStatus(await pixListener.status()); } catch { /* app antigo */ }
  }, [inApp]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    void loadHistoricalData(['cashflow']).then(() => setCashFlow(getCashFlow()));
    void refreshStatus();
    // Voltou das configurações do Android: atualiza o status da permissão
    const onFocus = () => void refreshStatus();
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => { window.removeEventListener('focus', onFocus); document.removeEventListener('visibilitychange', onFocus); };
  }, [refreshStatus]);
  useDataSync(['pixNotificationsUpdated'], () => void load());
  useDataSync(['cashflowUpdated'], () => setCashFlow(getCashFlow()));

  const received = useMemo(() => rows.filter(r => r.kind === 'received'), [rows]);

  // Cada Pix recebido × lançamento de Pix no caixa: mesmo valor, até 1 h de
  // diferença, o mais próximo no tempo; um lançamento só casa com um Pix.
  const matches = useMemo(() => {
    const pool = cashFlow.filter(isPixEntry);
    const used = new Set<string>();
    const out = new Map<string, CashFlow>();
    const ordered = [...received].sort((a, b) => new Date(a.postedAt).getTime() - new Date(b.postedAt).getTime());
    for (const r of ordered) {
      if (r.amount == null) continue;
      const t = new Date(r.postedAt).getTime();
      let best: CashFlow | null = null;
      let bestDiff = Infinity;
      for (const cf of pool) {
        if (used.has(cf.id) || Math.abs(cf.amount - r.amount) > 0.009) continue;
        const diff = Math.abs(new Date(cf.date).getTime() - t);
        if (diff <= MATCH_WINDOW_MS && diff < bestDiff) { best = cf; bestDiff = diff; }
      }
      if (best) { used.add(best.id); out.set(r.id, best); }
    }
    return out;
  }, [received, cashFlow]);

  const total = received.reduce((s, r) => s + (r.amount || 0), 0);
  const notFound = received.filter(r => !matches.has(r.id));

  const activateThisPhone = async () => {
    setActivating(true);
    try {
      const name = `Celular ${new Date().toLocaleDateString('pt-BR')}`;
      const r = await createPixDevice(name);
      if (!r.ok || !r.token) { toast.error(r.error || 'Não foi possível ativar.'); return; }
      await pixListener.configure({ apiBase: window.location.origin, token: r.token });
      toast.success('Celular ativado! Os próximos Pix do Itaú aparecem aqui.');
      await refreshStatus();
      void load();
    } catch (err: any) {
      toast.error(err?.message || 'Erro ao ativar o celular.');
    } finally {
      setActivating(false);
    }
  };

  const isToday = day === toLocalDateStr(new Date());

  return (
    <div className="space-y-5 animate-in fade-in duration-500 max-w-5xl mx-auto">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-end gap-3">
        <div className="space-y-1">
          <h1 className="text-[28px] sm:text-[34px] leading-none font-extrabold text-zinc-900">Pix Recebidos</h1>
          <p className="text-sm font-semibold text-stone-600">Lidos das notificações do app do Itaú no celular da loja.</p>
        </div>
        <div className="flex items-center gap-2">
          <input type="date" value={day} onChange={e => setDay(e.target.value)} aria-label="Dia"
            className="h-10 px-3 rounded-xl border border-[#d6d3cc] bg-white text-sm font-bold text-zinc-900" />
          <Button variant="outline" className="h-10 px-3" onClick={() => { setLoading(true); void load(); }} aria-label="Atualizar">
            <RefreshCw className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {/* Resumo */}
      <section className="grid grid-cols-2 sm:grid-cols-3 gap-3">
        <div className="col-span-2 sm:col-span-1 rounded-[20px] bg-zinc-900 text-stone-50 px-5 py-4 flex flex-col gap-2">
          <span className="text-[11px] font-extrabold tracking-wider uppercase text-zinc-400">Recebido em Pix · {isToday ? 'hoje' : day.split('-').reverse().join('/')}</span>
          <span className="font-display text-[32px] leading-none font-extrabold tabular-nums text-amber-400">{formatCurrency(total)}</span>
          <span className="text-xs font-bold text-zinc-400">{received.length} {received.length === 1 ? 'Pix' : 'Pix'}</span>
        </div>
        <div className="rounded-[20px] bg-white border border-[#e7e5df] px-4 sm:px-5 py-4 flex flex-col gap-2">
          <span className="text-[11px] font-extrabold tracking-wider uppercase text-stone-600">Batem com o caixa</span>
          <span className="font-display text-[26px] leading-none font-extrabold tabular-nums text-green-700">{received.length - notFound.length}</span>
        </div>
        <div className="rounded-[20px] bg-white border border-[#e7e5df] px-4 sm:px-5 py-4 flex flex-col gap-2">
          <span className="text-[11px] font-extrabold tracking-wider uppercase text-stone-600">Sem lançamento</span>
          <span className={`font-display text-[26px] leading-none font-extrabold tabular-nums ${notFound.length ? 'text-red-700' : 'text-zinc-900'}`}>{notFound.length}</span>
        </div>
      </section>

      {/* Lista */}
      <Card className="rounded-[22px] overflow-hidden">
        <div className="px-4 sm:px-5 py-3.5 border-b border-[#f0eee9] flex items-center justify-between gap-2">
          <h2 className="font-display text-[19px] font-extrabold text-zinc-900">Recebimentos</h2>
          <button type="button" onClick={() => setShowAll(v => !v)}
            className="inline-flex items-center gap-1.5 text-xs font-extrabold text-stone-600 hover:text-zinc-900">
            {showAll ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            {showAll ? 'Só Pix recebidos' : 'Ver todas as notificações lidas'}
          </button>
        </div>
        {loading ? (
          <p className="py-12 text-center text-sm font-bold text-zinc-400">Carregando...</p>
        ) : rows.length === 0 ? (
          <div className="py-12 text-center">
            <QrCode className="w-10 h-10 mx-auto mb-2 text-zinc-300" />
            <p className="text-base font-extrabold text-zinc-600">Nenhum Pix lido neste dia.</p>
            <p className="text-sm font-semibold text-zinc-500">{devices.length === 0 ? 'Ative o celular da loja abaixo.' : 'Os Pix aparecem aqui assim que a notificação chegar no celular.'}</p>
          </div>
        ) : (
          <div className="divide-y divide-[#f0eee9]">
            {rows.map(r => {
              const m = matches.get(r.id);
              const isReceived = r.kind === 'received';
              return (
                <div key={r.id} className="px-4 sm:px-5 py-3 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[15px] font-extrabold tabular-nums text-zinc-900">{hhmm(r.postedAt)}</span>
                      <span className="text-sm font-bold text-zinc-800 truncate">{isReceived ? (r.payerName || 'Pagador não identificado') : (r.title || 'Notificação')}</span>
                    </div>
                    {isReceived ? (
                      m ? (
                        <p className="mt-0.5 flex items-center gap-1 text-xs font-bold text-green-700">
                          <CheckCircle2 className="h-3.5 w-3.5" /> No caixa: {m.description} · {hhmm(m.date)}
                        </p>
                      ) : (
                        <p className="mt-0.5 flex items-center gap-1 text-xs font-bold text-red-700">
                          <AlertCircle className="h-3.5 w-3.5" /> Não encontrado no caixa
                        </p>
                      )
                    ) : (
                      <p className="mt-0.5 text-xs font-semibold text-stone-500 break-words">{r.text}</p>
                    )}
                  </div>
                  <span className={`shrink-0 text-[15px] font-extrabold tabular-nums ${isReceived ? 'text-zinc-900' : 'text-zinc-400'}`}>
                    {r.amount != null ? formatCurrency(r.amount) : '—'}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {/* Celular que lê as notificações */}
      <Card className="rounded-[22px] p-4 sm:p-5 space-y-3">
        <div className="flex items-center gap-2">
          <Smartphone className="h-5 w-5 text-stone-500" />
          <h2 className="font-display text-[19px] font-extrabold text-zinc-900">Celular da loja</h2>
        </div>
        {inApp ? (
          <div className="space-y-2">
            <p className="text-sm font-semibold text-stone-600">Este celular precisa ter o app do Itaú com as notificações de Pix ligadas.</p>
            <div className="flex flex-wrap gap-2">
              <Button variant={status?.permissionGranted ? 'outline' : 'default'} className="h-11"
                onClick={() => void pixListener.openPermissionSettings()}>
                {status?.permissionGranted ? '✓ Acesso às notificações liberado' : '1. Liberar acesso às notificações'}
              </Button>
              <Button className="h-11" disabled={activating || !status?.permissionGranted} onClick={activateThisPhone}>
                {status?.configured ? 'Reativar este celular' : activating ? 'Ativando...' : '2. Ativar este celular'}
              </Button>
            </div>
            {status && (
              <p className="text-xs font-semibold text-stone-500">
                {status.configured ? 'Ativo' : 'Não ativado'} · {status.pending} aguardando envio
              </p>
            )}
            {status?.lastCaptured && (
              <p className="text-xs font-semibold text-stone-500 break-words">Última notificação lida: {(() => { try { const j = JSON.parse(status.lastCaptured); return `${j.title} — ${j.text}`; } catch { return status.lastCaptured; } })()}</p>
            )}
          </div>
        ) : (
          <p className="text-sm font-semibold text-stone-600">
            Para ativar, abra esta tela no <strong>app Geladão Sul</strong> (versão 1.0.5 ou mais nova) no celular que tem o app do Itaú.
          </p>
        )}
        {devices.length > 0 && (
          <div className="pt-2 border-t border-[#f0eee9] space-y-1.5">
            {devices.map(d => (
              <div key={d.id} className="flex items-center justify-between gap-2 text-sm">
                <span className="font-bold text-zinc-800">{d.name} <span className="font-semibold text-stone-500">· {d.lastSeenAt ? `último envio ${new Date(d.lastSeenAt).toLocaleString('pt-BR')}` : 'ainda não enviou'}</span></span>
                <button type="button" className="text-xs font-extrabold text-red-700 hover:underline"
                  onClick={async () => { if (window.confirm('Desativar este celular? Ele para de mandar os Pix.')) { await revokePixDevice(d.id); void load(); } }}>
                  Desativar
                </button>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
