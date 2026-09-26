import React, { useState, useMemo, useDeferredValue, useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  getProducts, getCompanySettings, CompanySettings, Product,
  getPurchaseOrders, ensurePurchaseOrdersLoaded, savePurchaseOrderFast, deletePurchaseOrder,
  PurchaseOrder as PurchaseOrderRecord, PurchaseOrderItem,
} from '@/store/data';
import { useDataSync } from '@/hooks/useDataSync';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Search, X, Trash2, Download, History, Save, Pencil } from 'lucide-react';
import html2canvas from 'html2canvas';
import { toPng } from 'html-to-image';
import { getElectronAPI } from '@/lib/electronBridge';
import { toast } from 'sonner';
import { generateId } from '@/lib/utils';

function base64ToBlob(base64: string, mime: string): Blob {
  const byteChars = atob(base64);
  const byteNumbers = new Array(byteChars.length);
  for (let i = 0; i < byteChars.length; i++) byteNumbers[i] = byteChars.charCodeAt(i);
  return new Blob([new Uint8Array(byteNumbers)], { type: mime });
}

function SolidDivider({ spacing = 4 }: { spacing?: number }) {
  return <div style={{ height: '2px', backgroundColor: '#000', margin: `${spacing}px 0` }} />;
}

// Conteúdo capturado como imagem — mesmo padrão do comprovante de pedido
// (Orders.tsx): div isolada, sem depender do layout visível na tela.
function PurchaseOrderReceiptBody({ items, date, companySettings }: { items: PurchaseOrderItem[]; date: Date; companySettings: CompanySettings | null }) {
  return (
    <>
      <div className="text-center mb-2 pb-1">
        <h1 className="font-bold text-[16px] uppercase">{companySettings?.name || 'Distribuidora'}</h1>
        {companySettings?.subtitle && <p className="text-[12px] font-bold uppercase">{companySettings.subtitle}</p>}
      </div>
      <SolidDivider spacing={3} />
      <div className="text-center text-[12px] font-bold uppercase pb-1">
        <p>Pedido de Compra</p>
        <p className="normal-case font-semibold">
          {date.toLocaleDateString('pt-BR')} {date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
        </p>
      </div>
      <SolidDivider spacing={3} />
      <div style={{ fontSize: '12px', fontWeight: 'bold' }}>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 70px', padding: '1px 0 4px', backgroundColor: '#e5e5e5' }}>
          <div style={{ textAlign: 'left' }}>PRODUTO</div>
          <div style={{ textAlign: 'right' }}>QTD</div>
        </div>
        {items.map((item, idx) => (
          <div
            key={item.productId || item.id || idx}
            style={{ display: 'grid', gridTemplateColumns: '1fr 70px', padding: '3px 0', backgroundColor: idx % 2 === 1 ? '#f5f5f5' : 'transparent' }}
          >
            <div style={{ textAlign: 'left', wordBreak: 'break-word' }}>{item.productName}</div>
            <div style={{ textAlign: 'right' }}>{item.quantity}</div>
          </div>
        ))}
      </div>
      <SolidDivider spacing={3} />
      <p style={{ fontSize: '11px', fontWeight: 'bold', textAlign: 'right' }}>Total de itens: {items.length}</p>
    </>
  );
}

export default function PurchaseOrder() {
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [items, setItems] = useState<PurchaseOrderItem[]>([]);
  const [downloading, setDownloading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [downloadingHistoryId, setDownloadingHistoryId] = useState<string | null>(null);
  // Id do pedido em montagem — gerado na primeira vez que Salvar ou Baixar PNG
  // é usado, reaproveitado em salvamentos seguintes pra atualizar o mesmo
  // registro em vez de duplicar. Reseta ao baixar (pedido considerado concluído).
  const [currentOrderId, setCurrentOrderId] = useState<string | null>(null);

  // Fonte dos dados capturados na imagem — desacoplada da lista visível, pra
  // não "piscar" a lista sendo montada quando o usuário baixa de novo um
  // pedido antigo do histórico.
  const [capture, setCapture] = useState<{ items: PurchaseOrderItem[]; date: Date } | null>(null);

  const [history, setHistory] = useState<PurchaseOrderRecord[]>(getPurchaseOrders());
  useEffect(() => { void ensurePurchaseOrdersLoaded(); }, []);
  useDataSync(['purchaseOrdersUpdated'], () => setHistory(getPurchaseOrders()));
  const sortedHistory = useMemo(
    () => [...history].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()),
    [history]
  );

  const filteredProducts = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    if (!q) return [];
    return getProducts()
      .filter(p => p.isActive !== false)
      .filter(p =>
        (p.name || '').toLowerCase().includes(q) ||
        p.barcode?.includes(deferredSearch) ||
        p.code?.toString() === deferredSearch
      )
      .slice(0, 20);
  }, [deferredSearch]);

  const addProduct = (p: Product) => {
    setItems(prev => (prev.some(i => i.productId === p.id) ? prev : [...prev, { productId: p.id, productName: p.name, quantity: 1 }]));
    setSearch('');
  };

  const updateQuantity = (productId: string, quantity: number) => {
    setItems(prev => prev.map(i => (i.productId === productId ? { ...i, quantity } : i)));
  };

  const removeItem = (productId: string) => {
    setItems(prev => prev.filter(i => i.productId !== productId));
  };

  // Renderiza `source` na div escondida, captura como PNG e baixa. Usado tanto
  // pro pedido em montagem quanto pra rebaixar um pedido antigo do histórico.
  const captureAndDownload = async (source: { items: PurchaseOrderItem[]; date: Date }, fileName: string): Promise<boolean> => {
    setCapture(source);
    // Espera o layout assentar e a fonte carregar antes de capturar — mesmo
    // cuidado do comprovante de pedido (Orders.tsx), evita imagem "rasurada".
    await new Promise(resolve => setTimeout(resolve, 50));
    if (document.fonts?.ready) await document.fonts.ready.catch(() => {});
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));

    try {
      const el = document.getElementById('printable-purchase-order');
      if (!el) return false;

      let blob: Blob | null = null;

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
          if (base64) blob = base64ToBlob(base64, 'image/png');
        } catch { /* cai pro html-to-image */ }
      }

      if (!blob) {
        try {
          const dataUrl = await toPng(el, { pixelRatio: 3, backgroundColor: '#ffffff' });
          blob = await (await fetch(dataUrl)).blob();
        } catch { /* cai pro html2canvas */ }
      }

      if (!blob) {
        const canvas = await html2canvas(el, { scale: 3, backgroundColor: '#ffffff', useCORS: true, logging: false });
        blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      }

      if (!blob) {
        toast.error('Erro ao gerar a imagem.');
        return false;
      }

      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      a.click();
      URL.revokeObjectURL(url);
      return true;
    } catch (err) {
      console.error('Erro ao gerar imagem do pedido de compra:', err);
      toast.error('Erro ao gerar a imagem.');
      return false;
    } finally {
      setCapture(null);
    }
  };

  const handleSave = async () => {
    if (items.length === 0) {
      toast.error('Adicione pelo menos um produto.');
      return;
    }
    setSaving(true);
    const id = currentOrderId || generateId();
    setCurrentOrderId(id);
    const ok = await savePurchaseOrderFast({ id, date: new Date().toISOString(), items });
    if (ok) toast.success('Pedido salvo no histórico.');
    else toast.error('Erro ao salvar o pedido.');
    setSaving(false);
  };

  const handleDownload = async () => {
    if (items.length === 0) {
      toast.error('Adicione pelo menos um produto.');
      return;
    }
    setDownloading(true);
    const now = new Date();
    const ok = await captureAndDownload({ items, date: now }, `pedido-compra-${now.toISOString().slice(0, 10)}.png`);
    if (ok) {
      const id = currentOrderId || generateId();
      await savePurchaseOrderFast({ id, date: now.toISOString(), items });
      toast.success('Pedido baixado e salvo no histórico.');
      setItems([]);
      setCurrentOrderId(null);
    }
    setDownloading(false);
  };

  const handleRedownload = async (order: PurchaseOrderRecord) => {
    setDownloadingHistoryId(order.id);
    const date = new Date(order.date);
    await captureAndDownload({ items: order.items, date }, `pedido-compra-${order.date.slice(0, 10)}.png`);
    setDownloadingHistoryId(null);
  };

  // Carrega um pedido salvo de volta pro editor — Salvar/Baixar PNG atualizam
  // o mesmo registro (via currentOrderId) em vez de criar um novo.
  const handleEdit = (order: PurchaseOrderRecord) => {
    setItems(order.items);
    setCurrentOrderId(order.id);
    toast.info('Editando pedido — ajuste os itens acima e clique em Salvar ou Baixar PNG.');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleDelete = async (order: PurchaseOrderRecord) => {
    if (!window.confirm('Tem certeza que deseja excluir este pedido de compra?')) return;
    const ok = await deletePurchaseOrder(order.id);
    if (ok) {
      toast.success('Pedido excluído.');
      if (currentOrderId === order.id) {
        setItems([]);
        setCurrentOrderId(null);
      }
    } else {
      toast.error('Erro ao excluir o pedido.');
    }
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-500">
      <div>
        <h2 className="text-[28px] sm:text-[34px] leading-none font-display font-extrabold text-zinc-900">Pedido de Compra</h2>
        <p className="text-sm font-semibold text-stone-600 mt-1.5">Monte a lista de produtos em falta e baixe como imagem pra mandar pro fornecedor.</p>
      </div>

      <Card className="rounded-[20px] border border-[#e7e5df] bg-white border border-gray-100">
        <CardContent className="p-4">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
            <Input
              placeholder="Buscar produto por nome, código ou código de barras..."
              className="pl-9"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            {search && (
              <button onClick={() => setSearch('')} className="absolute right-3 top-1/2 -translate-y-1/2">
                <X className="w-4 h-4 text-gray-400" />
              </button>
            )}
          </div>
          {filteredProducts.length > 0 && (
            <div className="mt-2 border border-gray-100 rounded-xl divide-y divide-gray-100 max-h-72 overflow-y-auto">
              {filteredProducts.map(p => (
                <button
                  key={p.id}
                  onClick={() => addProduct(p)}
                  className="w-full text-left px-3 py-2 hover:bg-gray-50 flex items-center justify-between text-sm"
                >
                  <span>{p.name}</span>
                  {p.code != null && <span className="text-xs text-gray-400">#{p.code}</span>}
                </button>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Card className="rounded-[20px] border border-[#e7e5df] bg-white border border-gray-100">
        <CardHeader>
          <CardTitle className="text-base flex items-center justify-between">
            <span>Itens do pedido ({items.length})</span>
            <div className="flex gap-2">
              <Button variant="outline" onClick={handleSave} disabled={saving || items.length === 0} size="sm">
                <Save className="w-4 h-4 mr-1.5" />
                Salvar
              </Button>
              <Button onClick={handleDownload} disabled={downloading || items.length === 0} size="sm">
                <Download className="w-4 h-4 mr-1.5" />
                Baixar PNG
              </Button>
            </div>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {items.length === 0 ? (
            <p className="text-sm text-gray-400 text-center py-8">Busque produtos acima pra adicionar à lista.</p>
          ) : (
            <div className="divide-y divide-gray-100">
              {items.map(item => (
                <div key={item.productId} className="flex items-center gap-3 py-2.5">
                  <span className="flex-1 text-sm font-medium text-gray-800">{item.productName}</span>
                  <Input
                    type="number"
                    min={1}
                    value={item.quantity}
                    onChange={(e) => updateQuantity(item.productId!, Math.max(1, Number(e.target.value) || 1))}
                    className="w-20 text-center"
                  />
                  <button onClick={() => removeItem(item.productId!)} className="text-gray-400 hover:text-red-500">
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Card className="rounded-[20px] border border-[#e7e5df] bg-white border border-gray-100">
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <History className="w-4 h-4" />
            Histórico
          </CardTitle>
        </CardHeader>
        <CardContent>
          {sortedHistory.length === 0 ? (
            <p className="text-sm text-gray-400 text-center py-8">Nenhum pedido de compra salvo ainda.</p>
          ) : (
            <div className="divide-y divide-gray-100">
              {sortedHistory.map(order => (
                <div key={order.id} className="flex items-center gap-3 py-3">
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-gray-800">
                      {new Date(order.date).toLocaleDateString('pt-BR')} às {new Date(order.date).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
                    </p>
                    <p className="text-xs text-gray-400">
                      {order.items.length} {order.items.length === 1 ? 'item' : 'itens'}
                      {order.createdBy ? ` · ${order.createdBy}` : ''}
                    </p>
                  </div>
                  <div className="flex gap-2 shrink-0">
                    <Button variant="outline" size="sm" onClick={() => handleEdit(order)}>
                      <Pencil className="w-4 h-4" />
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => handleRedownload(order)}
                      disabled={downloadingHistoryId === order.id}
                    >
                      <Download className="w-4 h-4 mr-1.5" />
                      Baixar PNG
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => handleDelete(order)} className="text-red-500 hover:text-red-600">
                      <Trash2 className="w-4 h-4" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {capture && createPortal(
        <div style={{ position: 'fixed', top: 0, left: 0, width: 0, height: 0, overflow: 'hidden' }}>
          <div id="printable-purchase-order" style={{ width: '320px', background: '#ffffff' }} className="p-3 text-black text-[12px] leading-[1.3]">
            <PurchaseOrderReceiptBody items={capture.items} date={capture.date} companySettings={getCompanySettings()} />
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
