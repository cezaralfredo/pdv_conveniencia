import { useState } from 'react';
import { createPortal } from 'react-dom';
import html2canvas from 'html2canvas';
import { toPng } from 'html-to-image';
import { toast } from 'sonner';
import { X, AlertCircle, CheckCircle2, Copy, Download, MessageCircle } from 'lucide-react';
import { Order, Customer, CompanySettings, getCompanySettings, getCustomers, getProducts } from '@/store/data';
import { formatCurrency, formatProductDisplay, getDisplayQuantity, getDisplayPrice } from '@/lib/utils';
import { isNativeApp, canShareNatively, shareFileNatively } from '@/lib/nativeShare';
import { getElectronAPI } from '@/lib/electronBridge';
import { parseBottlesInfo } from '@shared/bottles.js';
import { normalizeDueDate, formatDueDate } from '@shared/paymentDue.js';

// Comprovante de pedido + "copiar imagem pro WhatsApp", compartilhado entre a
// tela de Pedidos e o PDV. Antes vivia só dentro de Orders.tsx.

// O html2canvas (usado no botão Compartilhar) às vezes desenha texto/bordas
// na posição errada — o traço de uma borda (ou até o próprio texto) sai
// deslocado, atravessando a linha em vez de ficar embaixo/em cima dela.
// NENHUMA variação de linha fina foi confiável; a única coisa 100% estável
// foi preenchimento de fundo (background-color) cobrindo a altura real do
// bloco. Por isso o comprovante não usa nenhuma borda: divisores de seção são
// uma div vazia com fundo preto, e a lista de itens usa fundo listrado.
function SolidDivider({ spacing = 4 }: { spacing?: number }) {
  return <div style={{ height: '2px', backgroundColor: '#000', margin: `${spacing}px 0` }} />;
}

function base64ToBlob(base64: string, mime: string): Blob {
  const byteChars = atob(base64);
  const byteNumbers = new Array(byteChars.length);
  for (let i = 0; i < byteChars.length; i++) byteNumbers[i] = byteChars.charCodeAt(i);
  return new Blob([new Uint8Array(byteNumbers)], { type: mime });
}

/** Completa os dados de um item de pedido com o cadastro do produto. */
export const resolveOrderItem = (item: any, products: any[]) => {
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
    isBox: item.isBox ?? false,
  };
};

/** Telefone do cliente do pedido (do próprio pedido ou do cadastro). */
export const getOrderCustomerPhone = (order: Order, customers: Customer[]): string | undefined =>
  order.customerPhone
  || customers.find(c => c.id === order.customerId)?.phone
  || customers.find(c => c.name?.toLowerCase() === order.customerName?.toLowerCase())?.phone
  || undefined;

/** Link wa.me para o telefone (BR). Devolve null se o número não parece válido. */
export const whatsAppLink = (phone?: string | null): string | null => {
  let digits = String(phone || '').replace(/\D/g, '');
  if (digits.length === 10 || digits.length === 11) digits = `55${digits}`;
  if (!(digits.startsWith('55') && (digits.length === 12 || digits.length === 13))) return null;
  return `https://wa.me/${digits}`;
};

// Conteúdo do comprovante, compartilhado entre o bloco de impressão (window.print)
// e a cópia renderizada via portal para captura em imagem (compartilhar no WhatsApp).
export function OrderReceiptBody({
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
          const phone = getOrderCustomerPhone(order, customers);
          return phone ? <p>Tel: {phone}</p> : null;
        })()}
        {order.customerAddress && <p className="break-words">End: {order.customerAddress}</p>}
        {(() => {
          const due = normalizeDueDate(order.paymentDueDate);
          return due ? <p>Pagar em: {formatDueDate(due)}</p> : null;
        })()}
        {order.source && <p>Origem: {order.source.toUpperCase()}</p>}
      </div>

      {/* Div/grid em vez de <table> (mais previsível pro html2canvas do que
          border-collapse). Cabeçalho com fundo cinza e itens em zebra —
          ver comentário de SolidDivider sobre por que não há linhas. */}
      <SolidDivider spacing={2} />
      <div style={{ fontSize: '11px', fontWeight: 'bold' }}>
        <div style={{ display: 'grid', gridTemplateColumns: '9% 34% 13% 20% 24%', padding: '1px 0 4px', backgroundColor: '#e5e5e5' }}>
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
              style={{ display: 'grid', gridTemplateColumns: '9% 34% 13% 20% 24%', alignItems: 'center', padding: '1px 0 4px', backgroundColor: idx % 2 === 1 ? '#f0f0f0' : 'transparent' }}
            >
              <div style={{ textAlign: 'left', paddingRight: '2px', wordBreak: 'break-all' }}>{item.code || '---'}</div>
              <div style={{ textAlign: 'left', padding: '0 2px', wordBreak: 'break-word', textTransform: 'uppercase' }}>{formatProductDisplay(item.name, item.unit, item.boxQuantity)}</div>
              <div style={{ textAlign: 'center', padding: '0 2px' }}>{getDisplayQuantity(item.quantity, item.boxQuantity, item.isBox)}</div>
              <div style={{ textAlign: 'right', padding: '0 2px', whiteSpace: 'nowrap' }}>R$ {getDisplayPrice(item.price, item.quantity, item.boxQuantity, item.isBox).toFixed(2).replace('.', ',')}</div>
              <div style={{ textAlign: 'right', paddingLeft: '2px', fontWeight: 900, whiteSpace: 'nowrap' }}>R$ {(item.price * item.quantity).toFixed(2).replace('.', ',')}</div>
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

      {/* Cascos combinados ao salvar o pedido. A caução não faz parte do
          TOTAL PEDIDO: é devolvida quando o cliente traz os cascos. */}
      {(() => {
        const bottles = parseBottlesInfo(order.bottlesInfo);
        if (!bottles) return null;
        return (
          <>
            <SolidDivider spacing={3} />
            <div className="text-[11px] font-bold">
              <div className="flex justify-between">
                <span>CASCOS PENDENTES:</span>
                <span>{bottles.pendingCount}</span>
              </div>
              {bottles.lines.length > 1 && bottles.lines.map(l => (
                <div key={l.productId} className="flex justify-between" style={{ paddingLeft: '8px' }}>
                  <span className="uppercase break-words" style={{ paddingRight: '4px' }}>{l.productName}</span>
                  <span>{l.pending}</span>
                </div>
              ))}
              {bottles.depositTotal > 0 && (
                <>
                  <div className="flex justify-between">
                    <span>CAUÇÃO (devolvível):</span>
                    <span>{formatCurrency(bottles.depositTotal)}</span>
                  </div>
                  <div className="flex justify-between font-black text-[12px]">
                    <span>TOTAL COM CAUÇÃO:</span>
                    <span>{formatCurrency(order.total + bottles.depositTotal)}</span>
                  </div>
                </>
              )}
              {bottles.notes && <p className="whitespace-pre-wrap break-words">CASCOS OBS: {bottles.notes}</p>}
            </div>
          </>
        );
      })()}

      {order.notes && order.notes.trim() && (
        <>
          <SolidDivider spacing={3} />
          <p className="text-[11px] font-bold whitespace-pre-wrap break-words">OBS: {order.notes.trim()}</p>
        </>
      )}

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

type SharePreview = {
  order: Order;
  displayNumber: string;
  customerLabel: string;
  whatsApp: string | null;
  blob: Blob;
  url: string;
  fileName: string;
  copied: boolean;
  native?: boolean;
};

type ShareSnapshot = {
  order: Order;
  displayNumber: string;
  companySettings: CompanySettings | null;
  customers: Customer[];
  products: any[];
};

/**
 * "Copiar imagem" do comprovante do pedido. Devolve a ação, o rótulo do botão
 * e `shareUi` — a janela de conferência + o comprovante escondido usado na
 * captura. Quem usa o hook precisa renderizar `shareUi` uma vez na página.
 */
export function useOrderShare() {
  const [snapshot, setSnapshot] = useState<ShareSnapshot | null>(null);
  const [sharingOrderId, setSharingOrderId] = useState<string | null>(null);
  const [sharePreview, setSharePreview] = useState<SharePreview | null>(null);

  // Gera a imagem PNG do comprovante (mesmo layout da impressão).
  const renderShareImage = async (snap: ShareSnapshot): Promise<Blob | null> => {
    setSnapshot(snap);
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

      // No Electron, tenta a captura nativa (Chromium real) primeiro —
      // fidelidade visual total. No navegador e no Capacitor essa API não
      // existe, então cai direto pro html-to-image.
      const electronAPI = getElectronAPI();
      if (electronAPI?.captureReceiptPng) {
        try {
          const styleTexts: string[] = [];
          for (const sheet of Array.from(document.styleSheets)) {
            try {
              styleTexts.push(Array.from((sheet as CSSStyleSheet).cssRules).map(r => r.cssText).join('\n'));
            } catch { /* stylesheet cross-origin, ignora */ }
          }
          const base64 = await electronAPI.captureReceiptPng(el.outerHTML, styleTexts.join('\n'));
          if (base64) blob = base64ToBlob(base64, 'image/png');
        } catch (err) {
          if (import.meta.env.DEV) console.warn('[share] captura nativa falhou, caindo para html-to-image:', err);
        }
      }

      // html-to-image usa <foreignObject> de SVG pro próprio navegador
      // desenhar o DOM — elimina uma divergência de ~7px que o html2canvas
      // introduzia de forma consistente.
      if (!blob) {
        try {
          const dataUrl = await toPng(el, { pixelRatio: 3, backgroundColor: '#ffffff', width: 320 });
          blob = await (await fetch(dataUrl)).blob();
        } catch (err) {
          if (import.meta.env.DEV) console.warn('[share] html-to-image falhou, caindo para html2canvas:', err);
        }
      }

      // Último recurso: html2canvas.
      if (!blob) {
        const canvas = await html2canvas(el, {
          scale: 3, width: 320, windowWidth: 320, backgroundColor: '#ffffff', useCORS: true, logging: false,
        });
        blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      }
      return blob;
    } finally {
      setSnapshot(null);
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

  const handleShare = async (order: Order, displayNumber?: string) => {
    if (sharingOrderId) return;
    setSharingOrderId(order.id);
    const customers = getCustomers();
    const num = displayNumber || (order.orderNumber != null && Number(order.orderNumber) > 0 ? String(order.orderNumber) : order.id.slice(-6).toUpperCase());
    const snap: ShareSnapshot = {
      order, displayNumber: num,
      companySettings: getCompanySettings(), customers, products: getProducts(),
    };
    const customerLabel = order.customerName || customers.find(c => c.id === order.customerId)?.name || 'Cliente Padrão';
    const whatsApp = whatsAppLink(getOrderCustomerPhone(order, customers));
    const fileName = `pedido-${num}.png`;
    const base = { order, displayNumber: num, customerLabel, whatsApp, fileName };
    try {
      const blobPromise = renderShareImage(snap);

      // App Android (Capacitor): menu de compartilhar nativo.
      if (isNativeApp()) {
        const blob = await blobPromise;
        if (!blob) { toast.error('Erro ao gerar imagem do comprovante.'); return; }
        if (canShareNatively()) {
          await shareFileNatively(blob, fileName, 'Comprovante de Pedido');
          return;
        }
        // APK antigo, sem os plugins: mostra a imagem e pede pra atualizar
        setSharePreview({ ...base, blob, url: URL.createObjectURL(blob), copied: false, native: true });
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
        setSharePreview({ ...base, blob, url: URL.createObjectURL(blob), copied: false });
        return;
      }

      // Computador: copia na hora e mostra a imagem pra conferir
      const copiedPromise = copyImageToClipboard(blobPromise);
      const blob = await blobPromise;
      if (!blob) { toast.error('Erro ao gerar imagem do comprovante.'); return; }
      const copied = await copiedPromise;
      setSharePreview({ ...base, blob, url: URL.createObjectURL(blob), copied });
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

  const openWhatsApp = () => {
    if (!sharePreview?.whatsApp) return;
    window.open(sharePreview.whatsApp, '_blank', 'noopener');
  };

  const shareUi = (
    <>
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
                  #{sharePreview.displayNumber} · {sharePreview.customerLabel}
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
                {sharePreview.whatsApp
                  ? 'Imagem copiada — abra o WhatsApp do cliente e cole (Ctrl+V).'
                  : 'Imagem copiada — abra a conversa no WhatsApp e cole (Ctrl+V).'}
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
              <div className="flex flex-col gap-2 border-t border-[#f0eee9] px-5 py-3.5">
                {sharePreview.whatsApp && (
                  <button
                    type="button"
                    onClick={openWhatsApp}
                    className="h-12 w-full rounded-xl bg-[#25D366] text-sm font-extrabold text-white hover:brightness-95 inline-flex items-center justify-center gap-2"
                  >
                    <MessageCircle className="h-5 w-5" /> Abrir WhatsApp do cliente
                  </button>
                )}
                <div className="flex gap-2">
                  <button type="button" onClick={downloadSharePreview} className="h-11 flex-1 rounded-xl bg-[#f4f3ef] text-sm font-extrabold text-zinc-800 hover:bg-[#e7e5df] inline-flex items-center justify-center gap-1.5">
                    <Download className="h-4 w-4" /> Baixar
                  </button>
                  <button type="button" onClick={recopySharePreview} className="h-11 flex-[1.4] rounded-xl bg-zinc-900 text-sm font-extrabold text-stone-50 hover:bg-zinc-800 inline-flex items-center justify-center gap-1.5">
                    <Copy className="h-4 w-4 text-amber-400" /> {sharePreview.copied ? 'Copiar de novo' : 'Copiar imagem'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Comprovante escondido usado na captura. O wrapper 0x0 com overflow
          hidden esconde da tela sem deslocar pra fora da viewport (o
          html-to-image não captura elementos com left/top muito negativo). */}
      {snapshot && createPortal(
        <div style={{ position: 'fixed', top: 0, left: 0, width: '320px', height: 0, overflow: 'hidden', pointerEvents: 'none' }}>
          <div
            id="printable-order-receipt-share"
            style={{ width: '320px', minWidth: '320px', background: '#ffffff', fontFamily: 'Arial, Helvetica, sans-serif' }}
            className="p-1 text-black text-[12px] leading-[1.3]"
          >
            <OrderReceiptBody
              order={snapshot.order}
              companySettings={snapshot.companySettings}
              customers={snapshot.customers}
              resolveItemData={item => resolveOrderItem(item, snapshot.products)}
              displayNumber={snapshot.displayNumber}
            />
          </div>
        </div>,
        document.body
      )}
    </>
  );

  return { handleShare, sharingOrderId, shareButtonLabel, shareUi };
}
