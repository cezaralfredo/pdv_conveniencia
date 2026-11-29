import { useEffect, useMemo, useState } from 'react';
import { X, Search, ClipboardList, MessageCircle, Download as LoadIcon, Phone, Package, MapPin, CalendarClock } from 'lucide-react';
import { getOrders, getCustomers, loadHistoricalData, Order, Customer } from '@/store/data';
import { useDataSync } from '@/hooks/useDataSync';
import { isOpenOrderStatus } from '@shared/orders.js';
import { dueInfo } from '@shared/paymentDue.js';
import { formatCurrency, matchesSearch } from '@/lib/utils';
import { useOrderShare, getOrderCustomerPhone } from '@/components/OrderShare';

// Gaveta "Pedidos" do PDV: lista os pedidos em aberto para carregar um deles
// no PDV (e finalizar) ou copiar o comprovante e abrir o WhatsApp do cliente,
// sem sair do PDV.

const STATUS_LABEL: Record<string, string> = {
  pending: 'Em aberto', confirming: 'Confirmar', preparing: 'Preparando',
  dispatched: 'Saiu p/ entrega', awaiting_confirmation: 'Aguardando',
};

export const orderDisplayNumber = (order: Order) =>
  order.orderNumber != null && Number(order.orderNumber) > 0 ? String(order.orderNumber) : order.id.slice(-6).toUpperCase();

type Props = {
  open: boolean;
  onClose: () => void;
  onLoad: (order: Order) => void;
  currentOrderId?: string | null;
};

export function PosOrdersDrawer({ open, onClose, onLoad, currentOrderId }: Props) {
  const [orders, setOrders] = useState<Order[]>(() => getOrders().filter(o => isOpenOrderStatus(o.status)));
  const [customers, setCustomers] = useState<Customer[]>(() => getCustomers());
  const [search, setSearch] = useState('');
  const { handleShare, sharingOrderId, shareButtonLabel, shareUi } = useOrderShare();

  useEffect(() => {
    if (!open) return;
    void loadHistoricalData(['orders']);
    setOrders(getOrders().filter(o => isOpenOrderStatus(o.status)));
    setCustomers(getCustomers());
  }, [open]);

  const syncEvents = useMemo(() => ['ordersUpdated', 'customersUpdated'], []);
  useDataSync(syncEvents, () => {
    setOrders(getOrders().filter(o => isOpenOrderStatus(o.status)));
    setCustomers(getCustomers());
  });

  // Esc fecha a gaveta (quando a janela do comprovante não está aberta)
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('[aria-label="Imagem do comprovante"]')) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const customerMap = useMemo(() => new Map(customers.map(c => [c.id, c])), [customers]);

  const list = useMemo(() => {
    const q = search.trim();
    const digits = q.replace(/\D/g, '');
    return orders
      .filter(o => {
        if (!q) return true;
        const name = o.customerName || customerMap.get(o.customerId || '')?.name || '';
        const num = orderDisplayNumber(o);
        const phone = (getOrderCustomerPhone(o, customers) || '').replace(/\D/g, '');
        return matchesSearch(name, q) || num.includes(q.replace('#', '')) || (digits.length >= 3 && phone.includes(digits));
      })
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  }, [orders, search, customerMap, customers]);

  if (!open) return <>{shareUi}</>;

  return (
    <>
      <div className="fixed inset-0 z-[90] flex justify-end bg-black/40 backdrop-blur-[2px]" onClick={onClose} role="dialog" aria-modal="true" aria-label="Pedidos em aberto">
        <div
          className="h-full w-full max-w-[460px] flex flex-col shadow-2xl"
          style={{ background: 'var(--gs-bg, #f5f5f7)', color: 'var(--gs-ink, #1d1d1f)' }}
          onClick={e => e.stopPropagation()}
        >
          <div className="flex items-center justify-between gap-3 px-5 pt-5 pb-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <ClipboardList className="w-5 h-5 shrink-0" style={{ color: 'var(--gs-accent-ink, #c26a00)' }} />
              <div className="min-w-0">
                <h2 className="text-lg font-bold leading-tight">Pedidos em aberto</h2>
                <p className="text-xs font-semibold" style={{ color: 'var(--gs-ink-2, #6e6e73)' }}>
                  {orders.length} {orders.length === 1 ? 'pedido' : 'pedidos'} · carregue para finalizar ou envie no WhatsApp
                </p>
              </div>
            </div>
            <button type="button" onClick={onClose} aria-label="Fechar" className="h-9 w-9 shrink-0 rounded-xl flex items-center justify-center hover:opacity-80" style={{ background: 'var(--gs-fill-2, #e8e8ed)' }}>
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="px-5 pb-3">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4" style={{ color: 'var(--gs-ink-3, #86868b)' }} />
              <input
                id="pos-orders-search"
                autoFocus
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="Buscar por cliente, número ou telefone"
                className="w-full h-11 pl-9 pr-3 rounded-xl text-sm font-semibold outline-none focus:ring-2"
                style={{ background: 'var(--gs-card, #fff)', border: '1px solid var(--gs-hair-strong, rgba(0,0,0,.14))', color: 'inherit' }}
              />
            </div>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto px-5 pb-5 space-y-2.5">
            {list.length === 0 ? (
              <div className="py-16 text-center text-sm font-semibold" style={{ color: 'var(--gs-ink-3, #86868b)' }}>
                <ClipboardList className="w-10 h-10 mx-auto mb-2 opacity-30" />
                {orders.length === 0 ? 'Nenhum pedido em aberto.' : 'Nenhum pedido encontrado.'}
              </div>
            ) : list.map(order => {
              const num = orderDisplayNumber(order);
              const name = order.customerName || customerMap.get(order.customerId || '')?.name || 'Cliente Padrão';
              const phone = getOrderCustomerPhone(order, customers);
              const paid = (order.payments || []).reduce((s, p) => s + (p.amount || 0), 0);
              const isCurrent = currentOrderId === order.id;
              return (
                <div
                  key={order.id}
                  className="rounded-2xl p-3.5 space-y-2.5"
                  style={{
                    background: 'var(--gs-card, #fff)',
                    border: isCurrent ? '2px solid var(--gs-accent, #ff9500)' : '1px solid var(--gs-hair-strong, rgba(0,0,0,.14))',
                  }}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="px-1.5 py-0.5 rounded-md text-[11px] font-black bg-zinc-900 text-white">#{num}</span>
                        <span className="text-[11px] font-semibold" style={{ color: 'var(--gs-ink-2, #6e6e73)' }}>
                          {new Date(order.date).toLocaleDateString('pt-BR')} · {new Date(order.date).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
                        </span>
                        <span className="text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded-md" style={{ background: 'var(--gs-fill, #f2f2f4)', color: 'var(--gs-ink-2, #6e6e73)' }}>
                          {STATUS_LABEL[order.status] || order.status}
                        </span>
                        {isCurrent && <span className="text-[10px] font-black uppercase" style={{ color: 'var(--gs-accent-ink, #c26a00)' }}>No PDV agora</span>}
                        {(() => {
                          const due = order.total - paid > 0.005 ? dueInfo(order.paymentDueDate) : null;
                          if (!due) return null;
                          const late = due.status === 'late';
                          return (
                            <span className={`inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded-md ${late ? 'bg-red-100 text-red-700' : due.status === 'today' ? 'bg-amber-100 text-amber-800' : 'bg-sky-100 text-sky-800'}`}>
                              <CalendarClock className="w-3 h-3" />{due.label}
                            </span>
                          );
                        })()}
                      </div>
                      <p className="mt-1 font-bold truncate">{name}</p>
                      <p className="text-xs font-semibold flex items-center gap-2 flex-wrap" style={{ color: 'var(--gs-ink-2, #6e6e73)' }}>
                        {phone && <span className="inline-flex items-center gap-1"><Phone className="w-3 h-3" />{phone}</span>}
                        <span className="inline-flex items-center gap-1"><Package className="w-3 h-3" />{order.items.length} {order.items.length === 1 ? 'item' : 'itens'}</span>
                      </p>
                      {order.customerAddress && (
                        <p className="text-xs font-semibold flex items-center gap-1 truncate" style={{ color: 'var(--gs-ink-3, #86868b)' }}>
                          <MapPin className="w-3 h-3 shrink-0" /><span className="truncate">{order.customerAddress}</span>
                        </p>
                      )}
                    </div>
                    <div className="text-right shrink-0">
                      <p className="text-lg font-black tabular-nums leading-tight">{formatCurrency(order.total)}</p>
                      {paid > 0 && (
                        <p className="text-[11px] font-bold text-emerald-600 tabular-nums">Pago {formatCurrency(paid)}</p>
                      )}
                    </div>
                  </div>

                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => onLoad(order)}
                      className="flex-1 h-10 rounded-xl text-sm font-bold inline-flex items-center justify-center gap-1.5 text-white hover:brightness-110"
                      style={{ background: 'var(--gs-ink, #1d1d1f)', color: 'var(--gs-card, #fff)' }}
                    >
                      <LoadIcon className="w-4 h-4" /> {isCurrent ? 'Recarregar' : 'Carregar no PDV'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleShare(order, num)}
                      disabled={sharingOrderId === order.id}
                      title={`${shareButtonLabel} do pedido para o WhatsApp`}
                      className="h-10 px-3.5 rounded-xl text-sm font-bold inline-flex items-center justify-center gap-1.5 text-white bg-[#25D366] hover:bg-[#1ebe5b] disabled:opacity-60"
                    >
                      <MessageCircle className="w-4 h-4" /> {sharingOrderId === order.id ? 'Gerando…' : 'WhatsApp'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
      {shareUi}
    </>
  );
}
