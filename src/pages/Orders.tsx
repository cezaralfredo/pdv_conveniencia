import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { getOrders, saveOrders, saveOrderFast, cancelPresale, Order, OrderPayment, getCustomers, Customer, getProducts, getCurrentUser, addCashFlowEntry, getCurrentRegister, loadHistoricalData, isOrdersLoaded, submitCheckout, buildPaymentCashFlowEntries, adjustCustomerCredit, Sale, fetchCancelledOrders, isManagerialRole, type CancelledOrder } from '@/store/data';
import { useDataSync } from '@/hooks/useDataSync';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card } from '@/components/ui/card';
import { useNavigate } from 'react-router-dom';
import {
  Search, ShoppingBag, CheckCircle2, X, Clock, Trash2, Edit, AlertCircle,
  Zap, Globe, Truck, ChefHat, Printer, DollarSign, CreditCard, Share2, Eye, Phone, Package, Copy, Download, Image as ImageIcon
} from 'lucide-react';
import { formatCurrency, formatProductDisplay, getDisplayQuantity, getDisplayPrice, parseCurrency, formatCurrencyInput, matchesSearch } from '@/lib/utils';
import { roundCurrency } from '@/lib/weight';
import { motion, AnimatePresence } from 'motion/react';
const AdminAuthModal = React.lazy(() => import('@/components/AdminAuthModal').then(module => ({ default: module.AdminAuthModal })));
import { acknowledgeIFoodOrder } from '@/services/integrations/ifood';
import { printReceipt } from '@/lib/print';
import html2canvas from 'html2canvas';
import { toPng } from 'html-to-image';
import { isNativeApp, canShareNatively, shareFileNatively } from '@/lib/nativeShare';
import { getElectronAPI } from '@/lib/electronBridge';
import { getCompanySettings, CompanySettings } from '@/store/data';
import { toast } from 'sonner';

// Definida uma única vez — usada em todo o componente
const isPending = (status: string) =>
  ['pending', 'confirming', 'preparing', 'dispatched', 'awaiting_confirmation'].includes(status);

// O html2canvas (usado no botão Compartilhar) às vezes desenha texto/bordas
// na posição errada — o traço de uma borda (ou até o próprio texto) sai
// deslocado, atravessando a linha em vez de ficar embaixo/em cima dela.
// Testado exaustivamente (dashed, solid, anexado, em <div> separado,
// <img>/SVG, e até desenhando a linha manualmente no canvas com
// getBoundingClientRect() real do navegador): NENHUMA variação de linha
// fina foi confiável — o comportamento varia até entre execuções
// idênticas (divergência do motor de renderização do html2canvas,
// agravada em ambientes com Chromium diferente do usado em teste). A
// única coisa que se mostrou 100% estável foi preenchimento de fundo
// (background-color) cobrindo a altura real do bloco — mesmo que o
// html2canvas erre a altura por alguns pixels, um preenchimento não cria
// uma linha visível cortando texto. Por isso o comprovante não usa mais
// nenhuma borda: divisores de seção são uma div vazia com fundo preto, e
// a lista de itens usa fundo listrado (zebra) em vez de linha por item.
function SolidDivider({ spacing = 4 }: { spacing?: number }) {
  return <div style={{ height: '2px', backgroundColor: '#000', margin: `${spacing}px 0` }} />;
}

function base64ToBlob(base64: string, mime: string): Blob {
  const byteChars = atob(base64);
  const byteNumbers = new Array(byteChars.length);
  for (let i = 0; i < byteChars.length; i++) byteNumbers[i] = byteChars.charCodeAt(i);
  return new Blob([new Uint8Array(byteNumbers)], { type: mime });
}

// Conteúdo do comprovante, compartilhado entre o bloco de impressão (window.print)
// e a cópia renderizada via portal para captura em imagem (compartilhar no WhatsApp).
function OrderReceiptBody({
  order,
  companySettings,
  customers,
  resolveItemData,
  displayNumber,
}: {
  order: Order;
  companySettings: CompanySettings | null;
  customers: Customer[];
  resolveItemData: (item: any) => any;
  displayNumber?: string;
}) {
  const receiptNum = displayNumber || (order.orderNumber != null && Number(order.orderNumber) > 0 ? String(order.orderNumber) : order.id.slice(-8).toUpperCase());
  return (
    <>
      <div className="text-center text-[10px] font-bold uppercase pb-1">
        <p>Comprovante de Pedido</p>
        <p>Nao e Documento Fiscal</p>
      </div>
      <SolidDivider spacing={3} />

      <div className="text-center mb-2 pb-1">
        <h1 className="font-bold text-[16px] uppercase">{companySettings?.name || 'Distribuidora'}</h1>
        {companySettings?.subtitle && <p className="text-[12px] font-bold uppercase">{companySettings.subtitle}</p>}
        <p className="uppercase text-[12px] font-bold">{companySettings?.address || ''}</p>
        {companySettings?.cnpj && companySettings.cnpj.replace(/\D/g, '') !== '' && (
          <p className="text-[12px] font-bold">CNPJ: {companySettings.cnpj}</p>
        )}
        <p className="text-[12px] font-bold">WhatsApp: {companySettings?.phone || ''}</p>
      </div>

      <SolidDivider spacing={3} />
      <div className="pt-1 pb-1 text-[11px] font-bold">
        <p>No: {receiptNum}</p>
        <p>Data: {new Date(order.date).toLocaleDateString('pt-BR')} {new Date(order.date).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</p>
        <p className="break-words">Cli: {(order.customerName || customers.find(c => c.id === order.customerId)?.name || 'Cliente Padrão').toUpperCase()}</p>
        {(() => {
          const phone = order.customerPhone
            || customers.find(c => c.id === order.customerId)?.phone
            || customers.find(c => c.name?.toLowerCase() === order.customerName?.toLowerCase())?.phone;
          return phone ? <p>Tel: {phone}</p> : null;
        })()}
        {order.customerAddress && <p className="break-words">End: {order.customerAddress}</p>}
        {order.source && <p>Origem: {order.source.toUpperCase()}</p>}
      </div>

      {/* Div/grid em vez de <table> (mais previsível pro html2canvas do que
          border-collapse). Cabeçalho com fundo cinza e itens em zebra —
          ver comentário de SolidDivider sobre por que não há linhas. */}
      <SolidDivider spacing={2} />
      <div style={{ fontSize: '11px', fontWeight: 'bold' }}>
        <div style={{ display: 'grid', gridTemplateColumns: '10% 38% 14% 18% 20%', padding: '1px 0 4px', backgroundColor: '#e5e5e5' }}>
          <div style={{ textAlign: 'left' }}>CÓD</div>
          <div style={{ textAlign: 'left' }}>DESCRIÇÃO</div>
          <div style={{ textAlign: 'center' }}>QT</div>
          <div style={{ textAlign: 'right' }}>UNID</div>
          <div style={{ textAlign: 'right' }}>TOTAL</div>
        </div>
        {order.items.map((rawItem, idx) => {
          const item = resolveItemData(rawItem);
          return (
            <div
              key={idx}
              style={{ display: 'grid', gridTemplateColumns: '10% 38% 14% 18% 20%', alignItems: 'center', padding: '1px 0 4px', backgroundColor: idx % 2 === 1 ? '#f0f0f0' : 'transparent' }}
            >
              <div style={{ textAlign: 'left', paddingRight: '2px', wordBreak: 'break-all' }}>{item.code || '---'}</div>
              <div style={{ textAlign: 'left', padding: '0 2px', wordBreak: 'break-word', textTransform: 'uppercase' }}>{formatProductDisplay(item.name, item.unit, item.boxQuantity)}</div>
              <div style={{ textAlign: 'center', padding: '0 2px' }}>{getDisplayQuantity(item.quantity, item.boxQuantity, item.isBox)}</div>
              <div style={{ textAlign: 'right', padding: '0 2px' }}>{getDisplayPrice(item.price, item.quantity, item.boxQuantity, item.isBox).toFixed(2).replace('.', ',')}</div>
              <div style={{ textAlign: 'right', paddingLeft: '2px', fontWeight: 900 }}>{(item.price * item.quantity).toFixed(2).replace('.', ',')}</div>
            </div>
          );
        })}
      </div>
      <SolidDivider spacing={4} />

      <div className="pt-1">
        {order.deliveryFee ? (
          <div className="flex justify-between text-[11px] font-bold">
            <span>TAXA ENTREGA:</span>
            <span>{formatCurrency(order.deliveryFee)}</span>
          </div>
        ) : null}
        {Number(order.discount) > 0 ? (
          <div className="flex justify-between text-[11px] font-bold">
            <span>DESCONTO:</span>
            <span>- {formatCurrency(Number(order.discount))}</span>
          </div>
        ) : null}
        {(order.cardFee || 0) > 0 ? (
          <div className="flex justify-between text-[11px] font-bold">
            <span>TAXA CARTÃO:</span>
            <span>{formatCurrency(order.cardFee!)}</span>
          </div>
        ) : null}
        {order.paymentMethod ? (
          <div className="flex justify-between text-[11px] font-bold">
            <span>PAGAMENTO:</span>
            <span className="uppercase">{order.paymentMethod}</span>
          </div>
        ) : null}
        {Number(order.usedCredit) > 0 ? (
          <>
            <div className="flex justify-between text-[11px] font-bold">
              <span>SUBTOTAL:</span>
              <span>{formatCurrency(order.total + Number(order.usedCredit))}</span>
            </div>
            <div className="flex justify-between text-[11px] font-bold">
              <span>CRÉDITO DO CLIENTE:</span>
              <span>- {formatCurrency(Number(order.usedCredit))}</span>
            </div>
          </>
        ) : null}
        <div className="flex justify-between font-black text-[14px] mt-1">
          <span>{Number(order.usedCredit) > 0 ? 'TOTAL A PAGAR:' : 'TOTAL PEDIDO:'}</span>
          <span>{formatCurrency(order.total)}</span>
        </div>
        {(() => {
          const payments = order.payments || [];
          const paidSoFar = payments.reduce((s, p) => s + (p.amount || 0), 0);
          const hasPayments = payments.length > 0;
          const isSplit = order.splitAmount1 != null && order.splitAmount2 != null;
          const hasCashReceived = order.amountReceived != null && !isSplit;

          if (!hasPayments && !isSplit && !hasCashReceived) return null;

          const dueAtPreFinalizacao = Math.max(0, order.total - paidSoFar);
          const remaining = Math.max(0, order.total - paidSoFar - (isSplit ? (order.splitAmount1! + order.splitAmount2!) : (hasCashReceived ? Math.min(order.amountReceived!, dueAtPreFinalizacao) : 0)));

          return (
            <>
              <SolidDivider spacing={4} />
              <div className="text-[11px] font-bold">
                {/* Pagamentos parciais já recebidos (via botão "Receber") */}
                {payments.map((p, idx) => (
                  <div key={p.id || idx} className="flex justify-between">
                    <span>PAGO ({(p.paymentMethod || 'PARCIAL').toUpperCase()}):</span>
                    <span>{formatCurrency(p.amount)}</span>
                  </div>
                ))}

                {/* Pagamento em 2 formas (quando pré-finalizado) */}
                {isSplit && (() => {
                  const parts = (order.paymentMethod || '').split(' + ');
                  return (
                    <>
                      <div className="flex justify-between">
                        <span>PAGO ({(parts[0] || '').toUpperCase()}):</span>
                        <span>{formatCurrency(order.splitAmount1!)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span>PAGO ({(parts[1] || '').toUpperCase()}):</span>
                        <span>{formatCurrency(order.splitAmount2!)}</span>
                      </div>
                    </>
                  );
                })()}

                {/* Pagamento em dinheiro com troco (quando pré-finalizado) */}
                {hasCashReceived && (
                  <>
                    <div className="flex justify-between">
                      <span>PAGO ({(order.paymentMethod || 'DINHEIRO').toUpperCase()}):</span>
                      <span>{formatCurrency(order.amountReceived!)}</span>
                    </div>
                    {order.amountReceived! > dueAtPreFinalizacao && (
                      <div className="flex justify-between font-black">
                        <span>TROCO:</span>
                        <span>{formatCurrency(order.amountReceived! - dueAtPreFinalizacao)}</span>
                      </div>
                    )}
                  </>
                )}

                {/* Linha de saldo restante ou Quitado */}
                <SolidDivider spacing={3} />
                <div className="flex justify-between font-black text-[12px]">
                  <span>{remaining <= 0.009 ? 'STATUS:' : 'RESTANTE A PAGAR:'}</span>
                  <span>{remaining <= 0.009 ? 'QUITADO' : formatCurrency(remaining)}</span>
                </div>
              </div>
            </>
          );
        })()}
      </div>

      {order.status === 'awaiting_confirmation' && (
        <div className="flex justify-center mt-3">
          <div style={{ transform: 'rotate(-22deg)', border: '3px solid black', borderRadius: '4px', padding: '2px 10px', display: 'inline-block', opacity: 0.75 }}>
            <div style={{ fontSize: '16px', fontWeight: '900', letterSpacing: '2px', lineHeight: 1.1 }}>AGUARDANDO CONFIRMAÇÃO</div>
          </div>
        </div>
      )}

      <SolidDivider spacing={10} />
      <div className="text-center pt-2 text-[12px] font-black">
        <p>Obrigado pela preferência!</p>
      </div>
    </>
  );
}

const SOURCE_LABEL: Record<string, string> = { catalog: 'Catálogo', atacado: 'Atacado', ifood: 'iFood', ze: 'Zé Delivery', pos: 'PDV', local: 'PDV' };

// Aba "Cancelados": pedidos cancelados nos últimos N dias, com quem cancelou
// e quando. Só leitura (o cancelamento já devolveu o estoque reservado).
function CancelledOrdersList({ search }: { search: string }) {
  const [days, setDays] = useState(7);
  const [rows, setRows] = useState<CancelledOrder[] | null>(null);
  const [error, setError] = useState(false);

  const load = useCallback(async () => {
    const data = await fetchCancelledOrders(days);
    if (data) { setRows(data); setError(false); } else setError(true);
  }, [days]);

  useEffect(() => { setRows(null); void load(); }, [load]);
  // Cancelou um pedido em outra tela/terminal: atualiza
  useDataSync(useMemo(() => ['ordersUpdated'], []), () => { void load(); });

  const raw = search.trim();
  const lc = raw.toLowerCase();
  const list = (rows || []).filter(o => {
    const num = o.orderNumber ? String(o.orderNumber) : '';
    return (
      !raw ||
      matchesSearch([o.customerName, o.cancelledBy], raw) ||
      o.id.toLowerCase().includes(lc) ||
      num.includes(lc) ||
      `#${num}`.includes(lc)
    );
  });
  const total = list.reduce((s, o) => s + (Number(o.total) || 0), 0);
  const fmt = (d: string) => new Date(d).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const dayBtn = (active: boolean) =>
    `h-9 px-3.5 rounded-[9px] text-[13px] font-extrabold transition-colors ${active ? 'bg-zinc-900 text-stone-50' : 'text-zinc-700 hover:bg-white'}`;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="group" aria-label="Período" className="flex items-center gap-1 rounded-xl bg-[#f4f3ef] p-1">
          {[1, 7, 30, 90].map(d => (
            <button key={d} type="button" onClick={() => setDays(d)} className={dayBtn(days === d)}>
              {d === 1 ? 'Hoje' : `${d} dias`}
            </button>
          ))}
        </div>
        {rows && (
          <span className="text-[13px] font-bold text-zinc-600">
            {list.length} {list.length === 1 ? 'pedido cancelado' : 'pedidos cancelados'} · {formatCurrency(total)}
          </span>
        )}
      </div>

      {error ? (
        <p className="py-10 text-center text-sm font-bold text-red-700">Não foi possível carregar os cancelados. Tente de novo.</p>
      ) : !rows ? (
        <p className="py-10 text-center text-sm font-bold text-zinc-500">Carregando...</p>
      ) : list.length === 0 ? (
        <div className="py-12 text-center">
          <X className="mx-auto mb-3 h-10 w-10 text-zinc-300" />
          <p className="text-base font-extrabold text-zinc-700">Nenhum pedido cancelado no período</p>
        </div>
      ) : (
        list.map(o => (
          <div key={o.id} className="rounded-[18px] border border-red-100 bg-red-50/40 p-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0 flex-1">
                <div className="mb-1 flex flex-wrap items-center gap-2">
                  <span className="rounded-md bg-white px-1.5 py-0.5 text-xs font-extrabold tabular-nums text-zinc-600">#{o.orderNumber || o.id.slice(-6)}</span>
                  <span className="rounded-md bg-red-100 px-2 py-0.5 text-[11px] font-extrabold uppercase text-red-800">Cancelado</span>
                  {o.source && SOURCE_LABEL[o.source] && (
                    <span className="rounded-md bg-white px-2 py-0.5 text-[11px] font-extrabold text-zinc-600">{SOURCE_LABEL[o.source]}</span>
                  )}
                </div>
                <h3 className="truncate text-lg font-extrabold text-zinc-900">{o.customerName || 'Cliente Padrão'}</h3>
                <p className="text-xs font-semibold text-zinc-600">
                  Feito em {fmt(o.date)} · <b className="text-red-800">cancelado em {fmt(o.cancelledAt)}{o.cancelledBy ? ` por ${o.cancelledBy}` : ''}</b>
                </p>
                <div className="mt-2 flex flex-wrap gap-1">
                  {(o.items || []).map((it: any, i: number) => (
                    <span key={i} className="rounded-md bg-white px-2 py-0.5 text-xs font-semibold text-zinc-700">
                      {Number(it.quantity)}× {it.name || it.productName}
                    </span>
                  ))}
                </div>
              </div>
              <span className="font-display text-[22px] font-extrabold tabular-nums text-red-700 line-through decoration-2">{formatCurrency(Number(o.total) || 0)}</span>
            </div>
          </div>
        ))
      )}
    </div>
  );
}

export default function Orders() {
  const [tab, setTab] = useState<'open' | 'cancelled'>('open');
  // Aba "Cancelados" só para administrador e gerente (o servidor também barra)
  const canSeeCancelled = isManagerialRole(getCurrentUser()?.roleId || '');
  const navigate = useNavigate();
  const [orders, setOrders] = useState<Order[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [search, setSearch] = useState('');
  const [orderToCancel, setOrderToCancel] = useState<string | null>(null);
  const [isCancelling, setIsCancelling] = useState(false);
  const [viewingOrder, setViewingOrder] = useState<Order | null>(null);
  const [alertMessage, setAlertMessage] = useState('');
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [products, setProducts] = useState<any[]>([]);
  const [companySettings, setCompanySettings] = useState<CompanySettings | null>(null);
  const [printingOrder, setPrintingOrder] = useState<Order | null>(null);
  const [sharingOrder, setSharingOrder] = useState<Order | null>(null);
  const [sharingOrderId, setSharingOrderId] = useState<string | null>(null);
  // Imagem do comprovante gerada pelo "Compartilhar": mostrada numa janela
  // pra conferir, já copiada pra colar no WhatsApp.
  const [sharePreview, setSharePreview] = useState<{ order: Order; blob: Blob; url: string; fileName: string; copied: boolean; native?: boolean } | null>(null);
  const [paymentOrderId, setPaymentOrderId] = useState<string | null>(null);
  const [paymentAmount, setPaymentAmount] = useState('');
  const [receivingPayment, setReceivingPayment] = useState(false);
  const receivingPaymentRef = useRef(false);
  const [paymentMethod, setPaymentMethod] = useState<string>('Dinheiro');
  const [confirmingOrderId, setConfirmingOrderId] = useState<string | null>(null);
  const [dataLoading, setDataLoading] = useState(() => !isOrdersLoaded());

  useEffect(() => {
    void loadHistoricalData(['orders'])
      .then(() => {
        setDataLoading(false);
      })
      .catch((error) => {
        setDataLoading(false);
      });
    setOrders(getOrders().filter(o => isPending(o.status)));
    setCustomers(getCustomers());
    setProducts(getProducts());
    setCompanySettings(getCompanySettings());
  }, []);

  const syncEvents = useMemo(() => ['ordersUpdated', 'customersUpdated', 'productsUpdated', 'settingsUpdated', 'companySettingsUpdated'], []);
  useDataSync(syncEvents, () => {
    setOrders(getOrders().filter(o => isPending(o.status)));
    setCustomers(getCustomers());
    setProducts(getProducts());
    setCompanySettings(getCompanySettings());
  });

  const resolveItemData = (item: any) => {
    const product = products.find(p => p.id === item.productId);
    const price = Number(item.price ?? item.unitPrice ?? product?.sellPrice ?? 0);
    return {
      ...item,
      name: item.name || item.productName || product?.name || 'Produto Não Identificado',
      code: item.code ?? product?.code,
      price: price,
      quantity: Number(item.quantity || 1),
      unit: item.unit || product?.unit,
      boxQuantity: item.boxQuantity || product?.boxQuantity,
      isWholesale: item.isWholesale ?? (price !== product?.sellPrice),
      isBox: item.isBox ?? false
    };
  };

  const customerMap = useMemo(() => new Map(customers.map(c => [c.id, c])), [customers]);

  const orderNumberMap = useMemo(() => {
    const all = [...orders].sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
    const map = new Map<string, string>();
    let fallbackCounter = 1;
    for (const o of all) {
      if (o.orderNumber != null && Number(o.orderNumber) > 0) {
        map.set(o.id, String(o.orderNumber));
        fallbackCounter = Math.max(fallbackCounter, Number(o.orderNumber) + 1);
      } else {
        map.set(o.id, String(fallbackCounter));
        fallbackCounter++;
      }
    }
    return map;
  }, [orders]);

  const getOrderNumber = useCallback((order: Order | null | undefined): string => {
    if (!order) return '';
    if (order.orderNumber != null && Number(order.orderNumber) > 0) {
      return String(order.orderNumber);
    }
    if (order.id && orderNumberMap.has(order.id)) {
      return orderNumberMap.get(order.id)!;
    }
    return order.id ? order.id.slice(-6).toUpperCase() : '1';
  }, [orderNumberMap]);

  const filteredOrders = useMemo(() => {
    const lc = search.toLowerCase().trim();
    return orders
      .filter(order => {
        const customer = customerMap.get(order.customerId || '');
        const customerName = order.customerName ? order.customerName.toLowerCase() : (customer ? (customer.name || '').toLowerCase() : '');
        const orderId = (order.id || '').toLowerCase();
        const num = getOrderNumber(order);
        return customerName.includes(lc) || orderId.includes(lc) || num.includes(lc) || `#${num}`.includes(lc);
      })
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  }, [orders, customerMap, search, getOrderNumber]);

  const handleCancelOrder = (id: string) => {
    const user = getCurrentUser();
    const isRestricted = user?.roleId !== 'admin' && user?.roleId !== 'gerente';

    setOrderToCancel(id);
    
    if (isRestricted) {
      setShowAuthModal(true);
    }
  };

  const confirmCancelOrder = async () => {
    // F9 (auditoria de estoque): cancelamento agora é uma chamada atômica
    // única no servidor (checagem de status + devolução de estoque, kits
    // expandidos nos componentes reais, tudo na mesma transação) — ver
    // POST /api/presales/:id/cancel. Substitui as duas chamadas separadas
    // (ajustar estoque + salvar pedido) que não protegiam contra duas
    // tentativas de cancelamento simultâneas da mesma ordem.
    if (!orderToCancel || isCancelling) return;
    const idToCancel = orderToCancel;
    setOrderToCancel(null);
    setIsCancelling(true);

    try {
      const result = await cancelPresale(idToCancel);
      if (!result.ok) {
        toast.error(result.error || 'Erro ao cancelar pedido. Verifique a conexão e tente novamente.');
        return;
      }

      setOrders(prev => prev.filter(o => isPending(o.status) && o.id !== idToCancel));
    } finally {
      setIsCancelling(false);
    }
  };

  const handlePrint = (order: Order) => {
    setPrintingOrder(order);
    setTimeout(() => {
      printReceipt('printable-order-receipt');
    }, 100);
  };

  // Gera a imagem PNG do comprovante (mesmo layout da impressão).
  const renderShareImage = async (order: Order): Promise<Blob | null> => {
    // Configurações da empresa podem ter mudado desde que a página montou
    // (esta tela não escutava o evento de atualização) — busca na hora.
    setCompanySettings(getCompanySettings());
    setSharingOrder(order);
    // Espera o layout assentar e a fonte Inter (carregada via Google Fonts
    // com display=swap) trocar antes de capturar — sem isso o html2canvas
    // às vezes captura no meio da troca de fonte e "rasura" as linhas.
    await new Promise(resolve => setTimeout(resolve, 50));
    if (document.fonts?.ready) await document.fonts.ready.catch(() => {});
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));

    try {
      const el = document.getElementById('printable-order-receipt-share');
      if (!el) return null;

      let blob: Blob | null = null;

      // No Electron, tenta a captura nativa (Chromium real via BrowserWindow
      // oculta + capturePage) primeiro — fidelidade visual total, sem as
      // divergências de métrica de texto do html2canvas documentadas nesta
      // investigação. É o MESMO html/styles do elemento, só muda como a
      // imagem é gerada. No navegador e no Capacitor essa API não existe
      // (getElectronAPI() retorna null ali), então cai direto pro html2canvas.
      const electronAPI = getElectronAPI();
      if (electronAPI?.captureReceiptPng) {
        try {
          const styleTexts: string[] = [];
          for (const sheet of Array.from(document.styleSheets)) {
            try {
              const rules = Array.from((sheet as CSSStyleSheet).cssRules).map(r => r.cssText).join('\n');
              styleTexts.push(rules);
            } catch { /* stylesheet cross-origin, ignora */ }
          }
          const base64 = await electronAPI.captureReceiptPng(el.outerHTML, styleTexts.join('\n'));
          if (base64) {
            blob = base64ToBlob(base64, 'image/png');
            if (import.meta.env.DEV) console.log('[handleShare] comprovante gerado via captura nativa do Electron');
          } else if (import.meta.env.DEV) {
            console.warn('[handleShare] captura nativa retornou vazio, caindo para html2canvas');
          }
        } catch (err) {
          if (import.meta.env.DEV) console.warn('[handleShare] captura nativa falhou, caindo para html2canvas:', err);
        }
      }

      // No navegador e no Capacitor (sem API do Electron), html-to-image é o
      // método principal — usa <foreignObject> de SVG pra pedir pro próprio
      // motor de renderização do navegador desenhar o DOM, em vez de
      // reimplementar o layout/texto do zero como o html2canvas faz. Medido
      // nesta investigação: elimina uma divergência de ~7px (linha de texto
      // desenhada mais abaixo do que deveria) que o html2canvas introduzia
      // de forma consistente e que nenhum ajuste de CSS conseguia corrigir.
      if (!blob) {
        try {
          const dataUrl = await toPng(el, { pixelRatio: 3, backgroundColor: '#ffffff', width: 320 });
          blob = await (await fetch(dataUrl)).blob();
          if (import.meta.env.DEV) console.log('[handleShare] comprovante gerado via html-to-image');
        } catch (err) {
          if (import.meta.env.DEV) console.warn('[handleShare] html-to-image falhou, caindo para html2canvas:', err);
        }
      }

      // Último recurso: html2canvas, caso html-to-image também falhe por
      // algum motivo (ex: navegador muito antigo sem suporte a foreignObject).
      if (!blob) {
        const canvas = await html2canvas(el, {
          scale: 3,
          width: 320,
          windowWidth: 320,
          backgroundColor: '#ffffff',
          useCORS: true,
          logging: false,
        });
        blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      }
      return blob;
    } finally {
      setSharingOrder(null);
    }
  };

  // Copia a imagem pra área de transferência (colar direto no WhatsApp com
  // Ctrl+V). Recebe a Promise do blob: o ClipboardItem aceita uma Promise e
  // assim a cópia começa ainda dentro do clique — se esperasse a imagem
  // ficar pronta, o navegador podia recusar por não ser mais "ação do usuário".
  const copyImageToClipboard = async (blob: Blob | Promise<Blob | null>): Promise<boolean> => {
    if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') return false;
    try {
      const png = Promise.resolve(blob).then(b => {
        if (!b) throw new Error('sem imagem');
        return b.type === 'image/png' ? b : new Blob([b], { type: 'image/png' });
      });
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
      return true;
    } catch {
      return false;
    }
  };

  const handleShare = async (order: Order) => {
    if (sharingOrderId) return;
    setSharingOrderId(order.id);
    const fileName = `pedido-${getOrderNumber(order)}.png`;
    try {
      const blobPromise = renderShareImage(order);

      // App Android (Capacitor): no WebView do app não há navigator.share,
      // a cópia de imagem não funciona e o download não baixa. Usa o menu de
      // compartilhar nativo (plugins Share + Filesystem, APK 1.0.4+).
      if (isNativeApp()) {
        const blob = await blobPromise;
        if (!blob) { toast.error('Erro ao gerar imagem do comprovante.'); return; }
        if (canShareNatively()) {
          await shareFileNatively(blob, fileName, 'Comprovante de Pedido');
          return;
        }
        // APK antigo, sem os plugins: mostra a imagem e pede pra atualizar
        setSharePreview({ order, blob, url: URL.createObjectURL(blob), fileName, copied: false, native: true });
        return;
      }

      // Navegador do celular: menu de compartilhar do próprio navegador
      const isTouch = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;
      if (isTouch && navigator.share) {
        const blob = await blobPromise;
        if (!blob) { toast.error('Erro ao gerar imagem do comprovante.'); return; }
        const file = new File([blob], fileName, { type: 'image/png' });
        if (navigator.canShare?.({ files: [file] })) {
          try {
            await navigator.share({ files: [file], title: 'Comprovante de Pedido' });
          } catch (err: any) {
            if (err?.name !== 'AbortError') toast.error('Erro ao compartilhar o comprovante.');
          }
          return;
        }
        setSharePreview({ order, blob, url: URL.createObjectURL(blob), fileName, copied: false });
        return;
      }

      // Computador: copia na hora e mostra a imagem pra conferir
      const copiedPromise = copyImageToClipboard(blobPromise);
      const blob = await blobPromise;
      if (!blob) { toast.error('Erro ao gerar imagem do comprovante.'); return; }
      const copied = await copiedPromise;
      setSharePreview({ order, blob, url: URL.createObjectURL(blob), fileName, copied });
    } catch (err) {
      console.error('Erro ao gerar comprovante para compartilhar:', err);
      toast.error('Erro ao gerar comprovante para compartilhar.');
    } finally {
      setSharingOrderId(null);
    }
  };

  // No celular (app ou navegador) abre o menu de compartilhar; no computador copia
  const shareButtonLabel = isNativeApp() || (typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches && !!navigator.share)
    ? 'Enviar imagem'
    : 'Copiar imagem';

  const closeSharePreview = () => {
    setSharePreview(prev => {
      if (prev) URL.revokeObjectURL(prev.url);
      return null;
    });
  };

  const downloadSharePreview = () => {
    if (!sharePreview) return;
    const a = document.createElement('a');
    a.href = sharePreview.url;
    a.download = sharePreview.fileName;
    a.click();
  };

  const recopySharePreview = async () => {
    if (!sharePreview) return;
    const ok = await copyImageToClipboard(sharePreview.blob);
    setSharePreview(prev => (prev ? { ...prev, copied: ok } : prev));
    if (ok) toast.success('Imagem copiada. Cole no WhatsApp com Ctrl+V.');
    else toast.error('O navegador não deixou copiar. Use Baixar e anexe no WhatsApp.');
  };

  const openPaymentModal = (order: Order) => {
    const paidSoFar = (order.payments || []).reduce((s, p) => s + p.amount, 0);
    const remaining = order.total - paidSoFar;
    setPaymentAmount(formatCurrencyInput(String(remaining.toFixed(2))));
    setPaymentMethod('Dinheiro');
    setPaymentOrderId(order.id);
  };

  const handleConfirmPayment = async () => {
    // Trava síncrona contra clique repetido (o pedido #415 chegou a receber
    // 3x o próprio valor em 40 segundos)
    if (!paymentOrderId || receivingPaymentRef.current) return;
    let amount = parseCurrency(paymentAmount);
    if (amount <= 0) return;

    const allOrders = getOrders();
    const order = allOrders.find(o => o.id === paymentOrderId);
    if (!order) return;

    const currentRegister = getCurrentRegister();
    // Sem caixa aberto o dinheiro entrava sem caixa e ficava fora do fechamento
    if (!currentRegister) {
      toast.error('Abra o caixa antes de receber pagamento.');
      return;
    }

    // Nunca recebe mais do que falta. Em dinheiro, o excedente é troco: lança
    // só o que fica e avisa quanto devolver.
    const paidSoFar = (order.payments || []).reduce((s, p) => s + (p.amount || 0), 0);
    const remaining = roundCurrency(order.total - paidSoFar);
    if (remaining <= 0.004) {
      toast.error('Este pedido já está totalmente pago.');
      return;
    }
    let change = 0;
    if (amount > remaining + 0.004) {
      if (paymentMethod !== 'Dinheiro') {
        toast.error(`Valor maior que o saldo a receber (${formatCurrency(remaining)}).`);
        return;
      }
      change = roundCurrency(amount - remaining);
      amount = remaining;
    }

    const newPayment: OrderPayment = {
      id: crypto.randomUUID(),
      date: new Date().toISOString(),
      amount,
      paymentMethod,
      registerId: currentRegister?.id,
    };

    const changedOrder = { ...order, payments: [...(order.payments || []), newPayment] };
    const orderNum = `#${getOrderNumber(changedOrder)}`;
    const newEntry = {
      id: crypto.randomUUID(),
      type: 'in' as const,
      amount,
      description: `Pagamento Parcial Pedido ${orderNum}`,
      date: new Date().toISOString(),
      registerId: currentRegister.id,
      paymentMethod,
      orderId: order.id,
    };

    receivingPaymentRef.current = true;
    setReceivingPayment(true);
    try {
      // 1º o dinheiro no caixa (é o que vale); só depois marca no pedido.
      // Antes nada era esperado: se a conexão falhasse, a tela mostrava
      // "recebido" sem nada gravado — e o operador recebia de novo.
      const flowOk = await addCashFlowEntry(newEntry);
      if (!flowOk) {
        toast.error('Não foi possível registrar o recebimento. Verifique a conexão e tente de novo.');
        return;
      }
      const orderOk = await saveOrderFast(changedOrder);
      if (!orderOk) {
        toast.warning('Recebimento lançado no caixa, mas o pedido não atualizou. Recarregue a página antes de receber de novo.', { duration: 10000 });
      }
      setOrders(getOrders().filter(o => isPending(o.status)));
      setPaymentOrderId(null);
      setPaymentAmount('');
      if (change > 0) toast.success(`Recebido ${formatCurrency(amount)}. Troco: ${formatCurrency(change)}`, { duration: 8000 });
      else toast.success(`Recebido ${formatCurrency(amount)}`);
    } finally {
      receivingPaymentRef.current = false;
      setReceivingPayment(false);
    }
  };

  // Confirma um pedido pré-finalizado no PDV (troco/maquininha pendente):
  // monta a Sale a partir dos dados de pagamento já gravados no pedido e
  // chama o mesmo endpoint atômico do checkout do PDV — o estoque NÃO é
  // debitado de novo (já foi baixado quando o pedido foi pré-finalizado).
  const confirmPreFinalizedOrder = async (order: Order) => {
    if (confirmingOrderId) return;
    const currentRegister = getCurrentRegister();
    if (!currentRegister) {
      toast.error('Abra o caixa antes de confirmar o pagamento.');
      return;
    }
    setConfirmingOrderId(order.id);
    try {
      // `order.total` é o valor CHEIO do pedido (mesma convenção de Sale.total
      // — bate com os itens). Se o pedido já tinha pagamento parcial recebido
      // antes da pré-finalização (via "Receber"), só o que falta é que entra
      // no caixa agora — senão o valor já recebido seria cobrado de novo.
      const alreadyPaid = (order.payments || []).reduce((s, p) => s + (p.amount || 0), 0);
      const amountDueNow = roundCurrency(order.total - alreadyPaid);

      const sale: Sale = {
        id: order.id,
        date: new Date().toISOString(),
        items: order.items,
        total: order.total,
        paymentMethod: order.paymentMethod as Sale['paymentMethod'],
        deliveryFee: order.deliveryFee,
        discount: order.discount,
        cardFee: order.cardFee,
        usedCredit: order.usedCredit,
        splitAmount1: order.splitAmount1,
        splitAmount2: order.splitAmount2,
        registerId: currentRegister.id,
        customerId: order.customerId,
        customerName: order.customerName,
        deliveryAddress: order.customerAddress,
        presaleId: order.id,
      } as any;

      const cashFlowEntries = buildPaymentCashFlowEntries({
        paymentMethod: order.paymentMethod || '',
        total: amountDueNow,
        cardFee: order.cardFee,
        splitAmount1: order.splitAmount1,
        splitAmount2: order.splitAmount2,
        registerId: currentRegister.id,
        companySettings,
        descriptionPrefix: 'Venda',
      });

      const result = await submitCheckout(sale, [], cashFlowEntries);
      if (!result.ok) {
        toast.error(result.error || 'Erro ao confirmar pagamento do pedido.');
        return;
      }

      // A venda leva o valor CHEIO do pedido (linha 542) — o /api/checkout
      // estorna atomicamente, na mesma transação, qualquer pagamento parcial
      // já recebido antes (via "Receber"), já que o valor dele passa a estar
      // embutido nesse total. Sem isso, contava duas vezes no caixa.

      if (order.customerId) {
        const troco = order.paymentMethod !== 'Pagar Depois' && (order.amountReceived || 0) > amountDueNow
          ? (order.amountReceived || 0) - amountDueNow
          : 0;
        if (order.changeAsCredit && troco > 0) {
          const creditResult = await adjustCustomerCredit(order.customerId, troco, order.id);
          if (!creditResult.ok) toast.error(creditResult.error || 'Erro ao creditar troco ao cliente.');
        }
      }

      setOrders(prev => prev.filter(o => o.id !== order.id));
      toast.success('Pedido confirmado! Venda lançada no caixa.');
    } finally {
      setConfirmingOrderId(null);
    }
  };

  // Desfaz uma pré-finalização feita por engano: volta o pedido para 'pending'
  // e apaga os dados de pagamento (troco/maquininha). Os itens e o estoque já
  // baixado NÃO são mexidos — só o pagamento é removido.
  const clearOrderPayment = async (order: Order) => {
    const cleared = {
      ...order,
      status: 'pending',
      paymentMethod: null,
      cardFee: 0,
      amountReceived: null,
      splitAmount1: null,
      splitAmount2: null,
      usedCredit: null,
      changeAsCredit: false,
    } as any as Order;

    const saved = await saveOrderFast(cleared);
    if (!saved) {
      toast.error('Erro ao limpar pagamento do pedido.');
      return;
    }
    setOrders(prev => prev.map(o => o.id === order.id ? cleared : o));
    toast.success('Pagamento removido — pedido voltou para pendente.');
  };

  // Botões de ação do cartão: secundários neutros, Cancelar em vermelho
  // suave e a ação principal (Finalizar/Confirmar/Despachar) em grafite.
  const orderBtn = 'flex-1 lg:flex-none h-8 sm:h-9 px-2.5 sm:px-3 rounded-xl bg-[#f4f3ef] text-zinc-800 text-xs lg:text-[13px] font-extrabold inline-flex items-center justify-center gap-1.5 hover:bg-[#e7e5df] transition-colors disabled:opacity-50 whitespace-nowrap';
  const orderMainBtn = 'flex-1 lg:flex-none h-8 sm:h-9 px-3.5 sm:px-4 rounded-xl bg-zinc-900 text-stone-50 text-xs lg:text-[13px] font-extrabold inline-flex items-center justify-center gap-1.5 hover:bg-zinc-800 transition-colors disabled:opacity-50 whitespace-nowrap';

  return (
    <div className="space-y-4">
      <div className="flex justify-between items-end gap-3">
        <div className="space-y-0.5">
          <h1 className="text-[26px] sm:text-[34px] leading-none font-extrabold text-zinc-900">Pedidos</h1>
          <p className="text-xs sm:text-sm font-semibold text-stone-600">
            {!dataLoading && filteredOrders.length > 0
              ? `${filteredOrders.length} ${filteredOrders.length === 1 ? 'pedido em aberto' : 'pedidos em aberto'} · finalize, receba ou despache`
              : 'Pedidos salvos no PDV e recebidos do iFood, Zé e catálogo.'}
          </p>
        </div>
      </div>

      <Card className="rounded-[20px] overflow-hidden">
        <div className="px-3 sm:px-5 py-2.5 sm:py-3 border-b border-[#f0eee9]">
          <div className="flex flex-col md:flex-row gap-2.5 justify-between items-start md:items-center">
            <div role="tablist" aria-label="Pedidos" className="flex items-center gap-1 rounded-xl bg-[#f4f3ef] p-1">
              <button
                type="button" role="tab" aria-selected={tab === 'open'} onClick={() => setTab('open')}
                className={`h-8 sm:h-9 px-3 sm:px-4 rounded-[9px] text-xs sm:text-[13px] font-extrabold inline-flex items-center gap-1.5 sm:gap-2 transition-colors ${tab === 'open' ? 'bg-zinc-900 text-stone-50' : 'text-zinc-700 hover:bg-white'}`}
              >
                <Clock className="w-3.5 h-3.5 text-amber-500" /> Em aberto
                {filteredOrders.length > 0 && <span className="rounded-md bg-amber-500 px-1.5 text-[10px] sm:text-[11px] text-zinc-900">{filteredOrders.length}</span>}
              </button>
              {canSeeCancelled && (
                <button
                  type="button" role="tab" aria-selected={tab === 'cancelled'} onClick={() => setTab('cancelled')}
                  className={`h-8 sm:h-9 px-3 sm:px-4 rounded-[9px] text-xs sm:text-[13px] font-extrabold inline-flex items-center gap-1.5 sm:gap-2 transition-colors ${tab === 'cancelled' ? 'bg-zinc-900 text-stone-50' : 'text-zinc-700 hover:bg-white'}`}
                >
                  <X className="w-3.5 h-3.5 text-red-500" /> Cancelados
                </button>
              )}
            </div>
            <div className="relative w-full md:w-80">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-stone-500" />
              <Input
                aria-label="Buscar pedidos"
                placeholder="Buscar por cliente ou número"
                className="pl-10 h-9 sm:h-10 text-xs sm:text-sm border-transparent bg-[#f4f3ef] focus-visible:bg-white"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
          </div>
        </div>
        <div className="p-3 sm:p-4">
          {tab === 'cancelled' && canSeeCancelled ? (
            <CancelledOrdersList search={search} />
          ) : dataLoading ? (
            <div className="text-center py-12 text-zinc-500">
              <p className="text-base font-bold">Carregando pedidos...</p>
            </div>
          ) : filteredOrders.length === 0 ? (
            <div className="text-center py-12">
              <ShoppingBag className="w-12 h-12 mx-auto mb-3 text-zinc-300" />
              <p className="text-base font-extrabold text-zinc-700">Nenhum pedido em aberto</p>
              <p className="text-sm font-semibold text-zinc-500">Os pedidos salvos no PDV aparecerão aqui.</p>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredOrders.map(order => {
                const customer = customerMap.get(order.customerId || '');
                const displayName = order.customerName || (customer ? customer.name : 'Cliente Padrão');
                return (
                  <div key={order.id} className="bg-white border border-[#e7e5df] rounded-[18px] p-4 flex flex-col gap-3 hover:border-[#d6d3cc] transition-colors">
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-1">
                        <span className="text-xs font-extrabold tabular-nums text-zinc-600 bg-[#f4f3ef] px-1.5 py-0.5 rounded-md">#{getOrderNumber(order)}</span>
                        <span className="text-xs font-semibold text-zinc-500 tabular-nums">
                          {new Date(order.date).toLocaleDateString('pt-BR')} {new Date(order.date).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </span>
                      </div>
                      <h3 className="font-extrabold text-zinc-900 text-lg truncate">{displayName}</h3>
                      <div className="flex flex-wrap gap-x-4 gap-y-1 mt-1 items-center">
                        {/* Selo de origem: só para as origens conhecidas — antes
                            qualquer outra (ex.: 'atacado') caía em "Zé Delivery" */}
                        {(order.source === 'ifood' || order.source === 'catalog' || order.source === 'ze' || order.source === 'atacado') && (
                          <div className={`flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-tighter shadow-sm border ${
                            order.source === 'ifood' ? 'bg-red-50 text-red-600 border-red-100' :
                            order.source === 'catalog' ? 'bg-blue-50 text-blue-600 border-blue-100' :
                            order.source === 'atacado' ? 'bg-stone-100 text-zinc-700 border-stone-200' :
                            'bg-yellow-50 text-yellow-700 border-yellow-200'
                          }`}>
                            {order.source === 'ifood' ? (
                              <><div className="w-3 h-3 rounded-sm bg-red-600 flex items-center justify-center text-white text-[6px]">iF</div> iFood</>
                            ) : order.source === 'catalog' ? (
                              <><div className="w-3 h-3 rounded-full bg-blue-500 flex items-center justify-center text-white text-[6px]">🌐</div> Pedido Online</>
                            ) : order.source === 'atacado' ? (
                              <>Catálogo atacado</>
                            ) : (
                              <><div className="w-3 h-3 rounded-sm bg-yellow-400 flex items-center justify-center text-black text-[6px]">Zé</div> Zé Delivery</>
                            )}
                          </div>
                        )}
                        {order.status !== 'pending' && (
                          <div className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase flex items-center gap-1 ${
                            order.status === 'awaiting_confirmation' ? 'bg-amber-50 text-amber-700' :
                            order.status === 'confirming' ? 'bg-blue-50 text-blue-600' :
                            order.status === 'preparing' ? 'bg-orange-50 text-orange-600' :
                            'bg-indigo-50 text-indigo-600'
                          }`}>
                            {order.status === 'awaiting_confirmation' || order.status === 'confirming' ? <Clock className="w-3 h-3" /> :
                             order.status === 'preparing' ? <ChefHat className="w-3 h-3" /> :
                             <Truck className="w-3 h-3" />}
                            {order.status === 'awaiting_confirmation' ? 'Aguardando Confirmação' :
                             order.status === 'confirming' ? 'Confirmando' :
                             order.status === 'preparing' ? 'Preparando' :
                             'Despachado'}
                          </div>
                        )}
                        {order.customerPhone && (
                          <p className="text-xs font-semibold text-zinc-500 flex items-center gap-1">
                            <Phone className="w-3.5 h-3.5" /> {order.customerPhone}
                          </p>
                        )}
                        <p className="text-xs font-semibold text-zinc-500 flex items-center gap-1">
                          <Package className="w-3.5 h-3.5" /> {order.items.length} {order.items.length === 1 ? 'item' : 'itens'}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-col items-start lg:items-end justify-center px-0 lg:px-4 border-l-0 lg:border-l border-[#f0eee9]">
                      <span className="font-display text-[26px] leading-none font-extrabold tabular-nums text-zinc-900">{formatCurrency(order.total)}</span>
                      {(() => {
                        const paidSoFar = (order.payments || []).reduce((s, p) => s + p.amount, 0);
                        const remaining = order.total - paidSoFar;
                        if (paidSoFar > 0) return (
                          <div className="flex flex-col items-start lg:items-end gap-0.5 mt-1.5">
                            <span className="text-[11px] text-green-700 font-extrabold">Pago: {formatCurrency(paidSoFar)}</span>
                            {remaining > 0.009 && <span className="text-[11px] text-orange-700 font-extrabold">Restante: {formatCurrency(remaining)}</span>}
                            {remaining <= 0.009 && <span className="text-[11px] text-green-800 font-extrabold uppercase">Quitado</span>}
                          </div>
                        );
                        return <span className="text-[11px] uppercase tracking-wider font-extrabold text-stone-500 mt-1.5">Total do pedido</span>;
                      })()}
                    </div>
                  </div>

                    <div className="flex flex-wrap gap-1.5 lg:justify-end pt-3 lg:pt-0 border-t lg:border-t-0 border-[#f0eee9]">
                      <button type="button" className={orderBtn} onClick={() => openPaymentModal(order)}>
                        <DollarSign className="w-4 h-4 text-green-700" />
                        Receber
                      </button>
                      <button type="button" className={orderBtn} onClick={() => setViewingOrder(order)}>
                        <Eye className="w-4 h-4" />
                        Ver
                      </button>
                      <button type="button" className={orderBtn} onClick={() => handlePrint(order)}>
                        <Printer className="w-4 h-4" />
                        Imprimir
                      </button>
                      <button
                        type="button"
                        className={orderBtn}
                        disabled={sharingOrderId === order.id}
                        onClick={() => handleShare(order)}
                      >
                        <ImageIcon className="w-4 h-4" />
                        {sharingOrderId === order.id ? 'Gerando...' : shareButtonLabel}
                      </button>
                      <button type="button" className={orderBtn} onClick={() => navigate('/painel/pdv', { state: { editOrder: order } })}>
                        <Edit className="w-4 h-4" />
                        Editar
                      </button>
                      <button
                        type="button"
                        className="flex-1 lg:flex-none h-10 px-3.5 rounded-xl bg-red-50 text-red-700 text-[13px] font-extrabold inline-flex items-center justify-center gap-1.5 hover:bg-red-100 transition-colors"
                        onClick={() => handleCancelOrder(order.id)}
                      >
                        <Trash2 className="w-4 h-4" />
                        Cancelar
                      </button>
                      {order.status === 'confirming' && (
                        <button
                          type="button"
                          className={orderMainBtn}
                          onClick={() => {
                            saveOrderFast({ ...order, status: 'preparing' });
                            if (order.source === 'ifood') acknowledgeIFoodOrder(order.id, 'CONFIRM');
                          }}
                        >
                          <CheckCircle2 className="w-4 h-4 text-amber-400" />
                          Confirmar
                        </button>
                      )}
                      {order.status === 'preparing' && (
                        <button
                          type="button"
                          className={orderMainBtn}
                          onClick={() => {
                            saveOrderFast({ ...order, status: 'dispatched' });
                            if (order.source === 'ifood') acknowledgeIFoodOrder(order.id, 'DISPATCH');
                          }}
                        >
                          <Truck className="w-4 h-4 text-amber-400" />
                          Despachar
                        </button>
                      )}
                      {(order.status === 'pending' || order.status === 'dispatched') && (
                        <button
                          type="button"
                          className={orderMainBtn}
                          onClick={() => navigate('/painel/pdv', { state: { editOrder: order } })}
                        >
                          <CheckCircle2 className="w-4 h-4 text-amber-400" />
                          {order.status === 'dispatched' ? 'Entregue' : 'Finalizar'}
                        </button>
                      )}
                      {order.status === 'awaiting_confirmation' && (
                        <button
                          type="button"
                          className={orderMainBtn}
                          disabled={confirmingOrderId === order.id}
                          onClick={() => confirmPreFinalizedOrder(order)}
                        >
                          <CheckCircle2 className="w-4 h-4 text-amber-400" />
                          {confirmingOrderId === order.id ? 'Confirmando...' : 'Confirmar'}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </Card>

      {/* Partial Payment Modal */}
      <AnimatePresence>
        {paymentOrderId && (() => {
          const order = orders.find(o => o.id === paymentOrderId);
          if (!order) return null;
          const paidSoFar = (order.payments || []).reduce((s, p) => s + p.amount, 0);
          const remaining = order.total - paidSoFar;
          return (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 bg-black/60 z-[150] flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
              onClick={(e) => { if (e.target === e.currentTarget) setPaymentOrderId(null); }}
            >
              <motion.div
                initial={{ scale: 0.95, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={{ scale: 0.95, opacity: 0 }}
                className="bg-white rounded-2xl shadow-2xl w-full max-w-md p-4 sm:p-6 max-h-[92vh] flex flex-col my-auto"
              >
                <div className="flex items-center justify-between shrink-0 mb-3 sm:mb-4">
                  <div className="flex items-center gap-2">
                    <CreditCard className="w-5 h-5 text-green-600" />
                    <h3 className="text-base sm:text-lg font-black text-gray-900">Receber Pagamento</h3>
                  </div>
                  <button onClick={() => setPaymentOrderId(null)} className="p-1 -mr-1 rounded-lg text-gray-400 hover:text-gray-600 hover:bg-gray-100 transition-colors">
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <div className="flex-1 min-h-0 overflow-y-auto pr-1 space-y-3">
                  <div className="bg-gray-50 rounded-xl p-3 text-sm space-y-1">
                    <div className="flex justify-between">
                      <span className="text-gray-500">Pedido</span>
                      <span className="font-bold">#{getOrderNumber(order)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-gray-500">Cliente</span>
                      <span className="font-bold">{order.customerName || 'Consumidor'}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-gray-500">Total do Pedido</span>
                      <span className="font-bold">{formatCurrency(order.total)}</span>
                    </div>
                    {paidSoFar > 0 && (
                      <div className="flex justify-between text-green-600">
                        <span>Já pago</span>
                        <span className="font-bold">{formatCurrency(paidSoFar)}</span>
                      </div>
                    )}
                    <div className="flex justify-between text-orange-600 border-t border-gray-200 pt-1 mt-1">
                      <span className="font-bold">Saldo a receber</span>
                      <span className="font-black">{formatCurrency(remaining)}</span>
                    </div>
                  </div>

                  {(order.payments || []).length > 0 && (
                    <div>
                      <p className="text-xs font-bold text-gray-500 uppercase mb-2">Histórico de Pagamentos</p>
                      <div className="space-y-1">
                        {(order.payments || []).map(p => (
                          <div key={p.id} className="flex justify-between text-xs bg-green-50 rounded-lg px-3 py-1.5">
                            <span className="text-gray-500">{new Date(p.date).toLocaleDateString('pt-BR')} {new Date(p.date).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} — {p.paymentMethod}</span>
                            <span className="font-bold text-green-700">{formatCurrency(p.amount)}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="space-y-3">
                    <div>
                      <label className="text-xs font-bold text-gray-600 uppercase mb-1 block">Valor a receber agora</label>
                      <input
                        type="text"
                        inputMode="numeric"
                        className="w-full h-11 text-lg font-bold text-center border-2 border-gray-200 rounded-xl focus:outline-none focus:border-green-400"
                        value={paymentAmount}
                        onChange={e => setPaymentAmount(formatCurrencyInput(e.target.value))}
                      />
                    </div>
                    <div>
                      <label className="text-xs font-bold text-gray-600 uppercase mb-1 block">Forma de Pagamento</label>
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                        {['Dinheiro', 'Pix', 'Débito', 'Crédito', 'Cartão', 'Pagar Depois'].map(m => (
                          <button
                            key={m}
                            onClick={() => setPaymentMethod(m)}
                            className={`h-9 rounded-xl text-xs sm:text-sm font-bold border-2 transition-colors ${paymentMethod === m ? 'bg-green-600 border-green-600 text-white' : 'border-gray-200 text-gray-600 hover:border-green-300'}`}
                          >
                            {m}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="shrink-0 pt-3 mt-2 border-t border-gray-100">
                  <Button
                    className="w-full h-11 bg-green-600 hover:bg-green-700 text-white font-bold rounded-xl text-base"
                    onClick={handleConfirmPayment}
                    disabled={receivingPayment}
                  >
                    <CheckCircle2 className="w-5 h-5 mr-2" />
                    {receivingPayment ? 'Registrando…' : `Confirmar Recebimento — ${paymentAmount}`}
                  </Button>
                </div>
              </motion.div>
            </motion.div>
          );
        })()}
      </AnimatePresence>

      {/* View Order Modal */}
      <AnimatePresence>
        {viewingOrder && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
            onClick={(e) => {
              if (e.target === e.currentTarget) setViewingOrder(null);
            }}
          >
            <motion.div 
              initial={{ scale: 0.95, y: 20 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.95, y: 20 }}
              className="bg-white rounded-2xl p-4 sm:p-6 w-full max-w-lg shadow-2xl max-h-[92vh] flex flex-col my-auto"
            >
              <div className="flex justify-between items-start shrink-0 mb-3 sm:mb-4">
                <div>
                  <h3 className="text-lg sm:text-xl font-bold text-gray-900">Detalhes do Pedido</h3>
                  <p className="text-xs sm:text-sm text-gray-500 font-mono">#{getOrderNumber(viewingOrder)}</p>
                </div>
                <button 
                  onClick={() => setViewingOrder(null)} 
                  className="p-1 -mr-1 rounded-lg text-gray-400 hover:text-gray-600 hover:bg-gray-100 transition-colors"
                >
                  <X className="w-5 h-5 sm:w-6 sm:h-6" />
                </button>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto pr-1 space-y-3 sm:space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 sm:gap-3">
                  <div className="bg-gray-50 p-2.5 sm:p-3 rounded-xl border border-gray-100">
                    <p className="text-[10px] uppercase font-bold text-gray-400 mb-0.5">Cliente</p>
                    <p className="font-bold text-sm sm:text-base text-gray-900 leading-tight">
                      {viewingOrder.customerName || (customers.find(c => c.id === viewingOrder.customerId)?.name || 'Cliente Padrão')}
                    </p>
                    {viewingOrder.customerPhone && <p className="text-xs text-gray-500 mt-0.5">{viewingOrder.customerPhone}</p>}
                  </div>
                  <div className="bg-gray-50 p-2.5 sm:p-3 rounded-xl border border-gray-100">
                    <p className="text-[10px] uppercase font-bold text-gray-400 mb-0.5">Data/Hora</p>
                    <p className="font-bold text-sm sm:text-base text-gray-900 leading-tight">
                      {new Date(viewingOrder.date).toLocaleDateString('pt-BR')} {new Date(viewingOrder.date).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
                    </p>
                  </div>
                </div>

                {viewingOrder.customerAddress && (
                  <div className="bg-gray-50 p-2.5 sm:p-3 rounded-xl border border-gray-100">
                    <p className="text-[10px] uppercase font-bold text-gray-400 mb-0.5">Endereço de Entrega</p>
                    <p className="text-xs sm:text-sm text-gray-700 leading-relaxed">{viewingOrder.customerAddress}</p>
                  </div>
                )}

                <div className="border rounded-xl overflow-hidden">
                  <div className="bg-gray-50 px-3 sm:px-4 py-2 border-b text-[10px] font-bold text-gray-500 uppercase flex justify-between">
                    <span>Item</span>
                    <span>Subtotal</span>
                  </div>
                  <div className="max-h-36 sm:max-h-48 overflow-y-auto divide-y">
                    {viewingOrder.items.map((rawItem, idx) => {
                      const item = resolveItemData(rawItem);
                      return (
                        <div key={idx} className="px-3 sm:px-4 py-2.5 flex justify-between items-center">
                          <div>
                            <p className="text-xs sm:text-sm font-semibold text-gray-900">{formatProductDisplay(item.name, item.unit, item.boxQuantity)}</p>
                            <p className="text-[11px] sm:text-xs text-gray-500">{getDisplayQuantity(item.quantity, item.boxQuantity, item.isBox)} x {formatCurrency(item.price)}</p>
                          </div>
                          <span className="font-bold text-xs sm:text-sm text-gray-900">{formatCurrency(item.price * item.quantity)}</span>
                        </div>
                      );
                    })}
                  </div>
                  <div className="bg-gray-50 p-3 sm:p-4 space-y-1.5 sm:space-y-2 border-t text-xs sm:text-sm">
                    {viewingOrder.deliveryFee ? (
                      <div className="flex justify-between text-gray-600">
                        <span>Taxa de Entrega</span>
                        <span>{formatCurrency(viewingOrder.deliveryFee)}</span>
                      </div>
                    ) : null}
                    {(viewingOrder.cardFee || 0) > 0 ? (
                      <div className="flex justify-between text-gray-600">
                        <span>Taxa do Cartão{viewingOrder.paymentMethod ? ` (${viewingOrder.paymentMethod})` : ''}</span>
                        <span>{formatCurrency(viewingOrder.cardFee!)}</span>
                      </div>
                    ) : viewingOrder.paymentMethod ? (
                      <div className="flex justify-between text-gray-600">
                        <span>Pagamento</span>
                        <span>{viewingOrder.paymentMethod}</span>
                      </div>
                    ) : null}
                    <div className="flex justify-between items-center pt-2 border-t border-gray-200">
                      <span className="font-bold text-gray-900">Total do Pedido</span>
                      <span className="text-lg sm:text-xl font-black text-mr-red">{formatCurrency(viewingOrder.total)}</span>
                    </div>

                    {(() => {
                      const payments = viewingOrder.payments || [];
                      const paidSoFar = payments.reduce((s, p) => s + (p.amount || 0), 0);
                      const isSplit = viewingOrder.splitAmount1 != null && viewingOrder.splitAmount2 != null;
                      const hasCashReceived = viewingOrder.amountReceived != null && !isSplit;
                      const hasPaymentsOrPre = payments.length > 0 || isSplit || hasCashReceived;
                      if (!hasPaymentsOrPre) return null;

                      const dueAtPreFinalizacao = Math.max(0, viewingOrder.total - paidSoFar);
                      const remaining = Math.max(0, viewingOrder.total - paidSoFar - (isSplit ? (viewingOrder.splitAmount1! + viewingOrder.splitAmount2!) : (hasCashReceived ? Math.min(viewingOrder.amountReceived!, dueAtPreFinalizacao) : 0)));

                      return (
                        <div className="pt-2 border-t border-gray-200 space-y-2">
                          {payments.length > 0 && (
                            <div className="space-y-1">
                              <p className="text-xs font-bold text-gray-500 uppercase">Pagamentos Recebidos</p>
                              {payments.map((p, idx) => (
                                <div key={p.id || idx} className="flex justify-between text-sm text-green-700 font-semibold">
                                  <span>Pago ({p.paymentMethod || 'Valor'})</span>
                                  <span>{formatCurrency(p.amount)}</span>
                                </div>
                              ))}
                            </div>
                          )}

                          {isSplit ? (() => {
                            const parts = (viewingOrder.paymentMethod || '').split(' + ');
                            return (
                              <div className="space-y-1">
                                <div className="flex justify-between text-sm text-gray-600">
                                  <span>Pago ({parts[0] || '?'})</span>
                                  <span>{formatCurrency(viewingOrder.splitAmount1!)}</span>
                                </div>
                                <div className="flex justify-between text-sm text-gray-600">
                                  <span>Pago ({parts[1] || '?'})</span>
                                  <span>{formatCurrency(viewingOrder.splitAmount2!)}</span>
                                </div>
                              </div>
                            );
                          })() : hasCashReceived ? (
                            <div className="space-y-1">
                              <div className="flex justify-between text-sm text-gray-600">
                                <span>Valor Recebido</span>
                                <span>{formatCurrency(viewingOrder.amountReceived!)}</span>
                              </div>
                              {viewingOrder.amountReceived! > dueAtPreFinalizacao && (
                                <div className="flex justify-between text-sm font-bold text-amber-600">
                                  <span>Troco a devolver</span>
                                  <span>{formatCurrency(viewingOrder.amountReceived! - dueAtPreFinalizacao)}</span>
                                </div>
                              )}
                            </div>
                          ) : null}

                          <div className="flex justify-between text-sm font-black pt-1 border-t border-gray-200">
                            <span className={remaining <= 0.009 ? 'text-green-800' : 'text-orange-700'}>
                              {remaining <= 0.009 ? 'Status' : 'Saldo Restante a Pagar'}
                            </span>
                            <span className={remaining <= 0.009 ? 'text-green-800 uppercase' : 'text-orange-700'}>
                              {remaining <= 0.009 ? 'Quitado' : formatCurrency(remaining)}
                            </span>
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                </div>
              </div>

              <div className="shrink-0 pt-3 mt-2 border-t border-gray-100 space-y-2">
                {viewingOrder.status === 'awaiting_confirmation' ? (
                  <Button
                    className="w-full h-10 sm:h-11 rounded-xl bg-amber-600 hover:bg-amber-700 text-white"
                    disabled={confirmingOrderId === viewingOrder.id}
                    onClick={() => {
                      const order = viewingOrder;
                      setViewingOrder(null);
                      confirmPreFinalizedOrder(order);
                    }}
                  >
                    <CheckCircle2 className="w-4 h-4 mr-2" />
                    Confirmar Pagamento
                  </Button>
                ) : (
                  <Button
                    className="w-full h-10 sm:h-11 rounded-xl bg-green-600 hover:bg-green-700 text-white"
                    onClick={() => {
                      setViewingOrder(null);
                      navigate('/painel/pdv', { state: { editOrder: viewingOrder } });
                    }}
                  >
                    <CheckCircle2 className="w-4 h-4 mr-2" />
                    Finalizar no PDV
                  </Button>
                )}
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    className="flex-1 h-10 sm:h-11 rounded-xl text-xs sm:text-sm"
                    onClick={() => setViewingOrder(null)}
                  >
                    Fechar
                  </Button>
                  <Button
                    variant="outline"
                    className="flex-1 h-10 sm:h-11 rounded-xl text-xs sm:text-sm text-gray-600"
                    onClick={() => handlePrint(viewingOrder)}
                  >
                    <Printer className="w-4 h-4 mr-1.5 sm:mr-2" />
                    Imprimir
                  </Button>
                  <Button
                    variant="outline"
                    className="flex-1 h-10 sm:h-11 rounded-xl text-xs sm:text-sm text-gray-600"
                    disabled={sharingOrderId === viewingOrder.id}
                    onClick={() => handleShare(viewingOrder)}
                  >
                    <ImageIcon className="w-4 h-4 mr-1.5 sm:mr-2" />
                    {sharingOrderId === viewingOrder.id ? 'Gerando...' : shareButtonLabel}
                  </Button>
                </div>
                {viewingOrder.status === 'awaiting_confirmation' && (
                  <button
                    className="w-full text-center text-xs font-semibold text-gray-400 hover:text-red-500 underline underline-offset-2 pt-1"
                    onClick={() => {
                      const order = viewingOrder;
                      setViewingOrder(null);
                      clearOrderPayment(order);
                    }}
                  >
                    Limpar pagamento e voltar pedido para pendente
                  </button>
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>


      {/* Alert Modal */}
      <AnimatePresence>
        {alertMessage && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/60 z-[100] flex items-center justify-center p-4"
          >
            <motion.div 
              initial={{ scale: 0.95, y: 20 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.95, y: 20 }}
              className="bg-white rounded-2xl p-6 w-full max-w-sm shadow-2xl text-center"
            >
              <div className="w-16 h-16 bg-blue-100 rounded-full flex items-center justify-center mx-auto mb-4">
                <AlertCircle className="w-8 h-8 text-blue-600" />
              </div>
              <h3 className="text-xl font-bold text-gray-900 mb-2">Aviso</h3>
              <p className="text-gray-600 mb-6">{alertMessage}</p>
              <Button className="w-full h-12 text-lg rounded-xl" onClick={() => setAlertMessage('')}>
                Entendi
              </Button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Cancel Confirmation Modal */}
      <AnimatePresence>
        {orderToCancel && !showAuthModal && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/60 z-[100] flex items-center justify-center p-4"
          >
            <motion.div 
              initial={{ scale: 0.95, y: 20 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.95, y: 20 }}
              className="bg-white rounded-2xl p-6 w-full max-w-sm shadow-2xl text-center"
            >
              <div className="w-16 h-16 bg-red-100 rounded-full flex items-center justify-center mx-auto mb-4">
                <Trash2 className="w-8 h-8 text-red-600" />
              </div>
              <h3 className="text-xl font-bold text-gray-900 mb-2">Cancelar Pedido</h3>
              <p className="text-gray-600 mb-6">Tem certeza que deseja cancelar este pedido? Esta ação não pode ser desfeita.</p>
              <div className="flex gap-3">
                <Button variant="outline" className="flex-1 h-12" onClick={() => setOrderToCancel(null)}>
                  Voltar
                </Button>
                <Button className="flex-1 h-12 bg-red-600 hover:bg-red-700 text-white" onClick={confirmCancelOrder} disabled={isCancelling}>
                  {isCancelling ? 'Cancelando...' : 'Cancelar Pedido'}
                </Button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <React.Suspense fallback={null}>
        <AdminAuthModal 
          isOpen={showAuthModal}
          onClose={() => {
            setShowAuthModal(false);
            setOrderToCancel(null);
          }}
          onSuccess={() => {
            confirmCancelOrder();
            setShowAuthModal(false);
          }}
          message="Vendedores não podem cancelar pedidos sem autorização."
          actionLabel="Cancelar Pedido"
          actionDetails={orderToCancel ? `Cancelamento do pedido #${getOrderNumber(orders.find(o => o.id === orderToCancel) || { id: orderToCancel } as any)}` : 'Cancelamento de pedido'} 
          actionLocation="Pedidos"
        />
      </React.Suspense>

      {/* Hidden Printable Order Receipt */}
      <div
        id="printable-order-receipt"
        className="hidden print:block p-1 bg-white text-black font-sans text-[12px] w-full mx-auto leading-[1.3]"
      >
        {printingOrder && (
          <OrderReceiptBody
            order={printingOrder}
            companySettings={companySettings}
            customers={customers}
            resolveItemData={resolveItemData}
            displayNumber={getOrderNumber(printingOrder)}
          />
        )}
      </div>

      {/* Cópia fora da árvore de layout (portal em document.body), usada só
          para a captura de imagem do "Compartilhar" — o layout principal tem
          containers com overflow/relative que recortavam o comprovante.
          O wrapper externo (0x0, overflow hidden) esconde o conteúdo da tela
          sem usar position:absolute com offset extremo — o html-to-image não
          consegue capturar elementos deslocados pra fora da viewport com
          left/top muito negativo (sai em branco), mas captura normalmente um
          elemento dentro de um ancestral 0x0 com overflow:hidden. */}
      {/* Pré-visualização do comprovante do "Copiar imagem" */}
      {sharePreview && (
        <div
          className="fixed inset-0 z-[120] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
          onClick={closeSharePreview}
          role="dialog"
          aria-modal="true"
          aria-label="Imagem do comprovante"
        >
          <div className="flex max-h-[92vh] w-full max-w-md flex-col overflow-hidden rounded-[22px] bg-white" onClick={e => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-3 border-b border-[#f0eee9] px-5 py-4">
              <div className="min-w-0">
                <h2 className="font-display text-[19px] font-extrabold text-zinc-900">Comprovante do pedido</h2>
                <p className="truncate text-[13px] font-semibold text-stone-600">
                  #{getOrderNumber(sharePreview.order)} · {sharePreview.order.customerName || customerMap.get(sharePreview.order.customerId || '')?.name || 'Cliente Padrão'}
                </p>
              </div>
              <button type="button" onClick={closeSharePreview} aria-label="Fechar" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-[#f4f3ef] text-zinc-700 hover:bg-[#e7e5df]">
                <X className="h-4 w-4" />
              </button>
            </div>
            {sharePreview.native ? (
              <div className="mx-5 mt-4 flex items-start gap-2 rounded-xl bg-amber-50 px-3 py-2.5 text-[13px] font-bold text-amber-900">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>Esta versão do app não consegue enviar a imagem. Atualize o app (feche e abra de novo para aparecer a atualização) — enquanto isso, tire um print desta tela.</span>
              </div>
            ) : sharePreview.copied ? (
              <div className="mx-5 mt-4 flex items-center gap-2 rounded-xl bg-green-50 px-3 py-2.5 text-[13px] font-extrabold text-green-800">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                Imagem copiada — abra a conversa no WhatsApp e cole (Ctrl+V).
              </div>
            ) : (
              <div className="mx-5 mt-4 flex items-center gap-2 rounded-xl bg-amber-50 px-3 py-2.5 text-[13px] font-bold text-amber-900">
                <AlertCircle className="h-4 w-4 shrink-0" />
                Não deu pra copiar sozinho. Clique em Copiar imagem ou baixe o arquivo.
              </div>
            )}
            <div className="min-h-0 flex-1 overflow-y-auto bg-[#f4f3ef] mx-5 my-4 rounded-2xl p-3">
              <img src={sharePreview.url} alt="Comprovante do pedido" className="mx-auto w-full max-w-[320px] rounded-lg bg-white shadow-sm" />
            </div>
            {sharePreview.native ? (
              <div className="flex gap-2 border-t border-[#f0eee9] px-5 py-3.5">
                <button type="button" onClick={closeSharePreview} className="h-11 flex-1 rounded-xl bg-zinc-900 text-sm font-extrabold text-stone-50">Fechar</button>
              </div>
            ) : (
            <div className="flex gap-2 border-t border-[#f0eee9] px-5 py-3.5">
              <button type="button" onClick={downloadSharePreview} className="h-11 flex-1 rounded-xl bg-[#f4f3ef] text-sm font-extrabold text-zinc-800 hover:bg-[#e7e5df] inline-flex items-center justify-center gap-1.5">
                <Download className="h-4 w-4" /> Baixar
              </button>
              <button type="button" onClick={recopySharePreview} className="h-11 flex-[1.4] rounded-xl bg-zinc-900 text-sm font-extrabold text-stone-50 hover:bg-zinc-800 inline-flex items-center justify-center gap-1.5">
                <Copy className="h-4 w-4 text-amber-400" /> {sharePreview.copied ? 'Copiar de novo' : 'Copiar imagem'}
              </button>
            </div>
            )}
          </div>
        </div>
      )}

      {sharingOrder && createPortal(
        <div style={{ position: 'fixed', top: 0, left: 0, width: '320px', height: 0, overflow: 'hidden', pointerEvents: 'none' }}>
          <div
            id="printable-order-receipt-share"
            style={{ width: '320px', minWidth: '320px', background: '#ffffff', fontFamily: 'Arial, Helvetica, sans-serif' }}
            className="p-1 text-black text-[12px] leading-[1.3]"
          >
            <OrderReceiptBody
              order={sharingOrder}
              companySettings={companySettings}
              customers={customers}
              resolveItemData={resolveItemData}
              displayNumber={getOrderNumber(sharingOrder)}
            />
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
