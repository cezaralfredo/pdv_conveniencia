import React, { useState, useRef, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { getProducts, getCompanySettings } from '@/store/data';
import { useDataSync } from '@/hooks/useDataSync';
import { formatCurrency } from '@/lib/utils';
import { ChevronLeft, Download, MessageCircle, RefreshCw, Check } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
// @ts-ignore
import html2canvas from 'html2canvas';

const PRODUCT_COLORS = [
  '#dc2626', '#d97706', '#059669', '#2563eb', '#7c3aed', '#db2777',
];

function ProductCard({ p, index }: { p: any; index: number }) {
  const [imgOk, setImgOk] = useState(true);
  const accent = PRODUCT_COLORS[index % PRODUCT_COLORS.length];
  const discount = p.sellPrice > 0 && (p.promoPrice ?? 0) > 0
    ? Math.round((1 - (p.promoPrice ?? 0) / p.sellPrice) * 100)
    : 0;

  return (
    <div style={{
      background: 'white',
      borderRadius: 16,
      overflow: 'hidden',
      display: 'flex',
      flexDirection: 'column',
      boxShadow: '0 2px 12px rgba(0,0,0,0.15)',
    }}>
      {/* Imagem */}
      <div style={{ position: 'relative', height: 160, background: '#f3f4f6', overflow: 'hidden', flexShrink: 0 }}>
        {p.imageUrl && imgOk ? (
          <img
            src={p.imageUrl}
            alt={p.name}
            crossOrigin="anonymous"
            onError={() => setImgOk(false)}
            style={{ width: '100%', height: '100%', objectFit: 'cover' }}
          />
        ) : (
          <div style={{
            width: '100%', height: '100%',
            background: `linear-gradient(135deg, ${accent}22, ${accent}44)`,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            flexDirection: 'column', gap: 4,
          }}>
            <span style={{ fontSize: 48 }}>🥤</span>
          </div>
        )}
        {/* Badge desconto */}
        {discount > 0 && (
          <div style={{
            position: 'absolute', top: 10, right: 10,
            background: accent, color: 'white',
            borderRadius: '50%', width: 46, height: 46,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            flexDirection: 'column', fontWeight: 900, fontSize: 13,
            boxShadow: '0 2px 8px rgba(0,0,0,0.3)',
          }}>
            <span style={{ fontSize: 10, lineHeight: 1 }}>-</span>
            <span style={{ lineHeight: 1 }}>{discount}%</span>
          </div>
        )}
      </div>

      {/* Conteúdo */}
      <div style={{ padding: '12px 14px 14px', flex: 1, display: 'flex', flexDirection: 'column', gap: 4 }}>
        <p style={{
          fontSize: 13, fontWeight: 700, color: '#111827', margin: 0,
          lineHeight: 1.35, overflow: 'hidden',
          display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' as any,
        }}>
          {p.name}
        </p>
        {p.sellPrice > 0 && (
          <p style={{ fontSize: 12, color: '#9ca3af', margin: 0, textDecoration: 'line-through' }}>
            De {formatCurrency(p.sellPrice)}
          </p>
        )}
        <p style={{ fontSize: 22, fontWeight: 900, color: accent, margin: 0, lineHeight: 1 }}>
          {formatCurrency(p.promoPrice ?? 0)}
        </p>
      </div>
    </div>
  );
}

export default function PromoFlyer() {
  const navigate = useNavigate();
  const flyerRef = useRef<HTMLDivElement>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [products, setProducts] = useState(getProducts());
  const [settings, setSettings] = useState(getCompanySettings());
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [selectionMode, setSelectionMode] = useState(false);

  useDataSync(['productsUpdated', 'settingsUpdated'], useCallback(() => {
    setProducts(getProducts());
    setSettings(getCompanySettings());
    setPreviewUrl(null);
  }, []));

  const allPromo = products.filter(p => p.promoActive && (p.promoPrice ?? 0) > 0);
  const flyerProducts = selectionMode && selected.size > 0
    ? allPromo.filter(p => selected.has(p.id))
    : allPromo.slice(0, 8);

  const cols = flyerProducts.length <= 2 ? 1 : flyerProducts.length <= 4 ? 2 : flyerProducts.length <= 6 ? 3 : 4;

  const toggleSelect = (id: string) => {
    setSelected(prev => {
      const n = new Set(prev);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });
  };

  const generateImage = async (): Promise<string | null> => {
    if (!flyerRef.current) return null;
    setIsGenerating(true);
    setPreviewUrl(null);
    try {
      // Wait for images to load
      await new Promise(r => setTimeout(r, 800));
      const canvas = await html2canvas(flyerRef.current, {
        scale: 2,
        useCORS: true,
        allowTaint: true,
        backgroundColor: '#111827',
        logging: false,
        imageTimeout: 8000,
      });
      const url = canvas.toDataURL('image/jpeg', 0.92);
      setPreviewUrl(url);
      return url;
    } catch (e) {
      toast.error('Erro ao gerar imagem. Tente novamente.');
      return null;
    } finally {
      setIsGenerating(false);
    }
  };

  const handleDownload = async () => {
    const url = previewUrl || await generateImage();
    if (!url) return;
    const a = document.createElement('a');
    a.href = url;
    a.download = `promocoes-${new Date().toISOString().slice(0, 10)}.jpg`;
    a.click();
    toast.success('Imagem salva!');
  };

  const handleWhatsApp = async () => {
    const lines = flyerProducts.map(p => {
      const from = p.sellPrice > 0 ? ` (de ${formatCurrency(p.sellPrice)})` : '';
      return `🔥 *${p.name}* — ${formatCurrency(p.promoPrice ?? 0)}${from}`;
    });
    const text = [
      `🎉 *PROMOÇÕES ${(settings?.name || 'GELADÃO SUL').toUpperCase()}* 🎉`,
      '',
      ...lines,
      '',
      `📞 ${settings?.phone || 'Entre em contato!'}`,
      '⚡ Válido hoje · Enquanto durar o estoque',
    ].join('\n');

    if (navigator.share) {
      try {
        const imgUrl = previewUrl || await generateImage();
        if (imgUrl) {
          const blob = await fetch(imgUrl).then(r => r.blob());
          const file = new File([blob], 'promocoes.jpg', { type: 'image/jpeg' });
          await navigator.share({ files: [file], title: `Promoções`, text });
          return;
        }
      } catch { /* fallback */ }
    }
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank');
  };

  if (allPromo.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] gap-4">
        <div className="text-6xl">🎉</div>
        <h2 className="text-xl font-black text-gray-700">Nenhuma promoção ativa</h2>
        <p className="text-gray-400 text-sm text-center max-w-xs">
          Ative promoções nos produtos para gerar o flyer. Vá em Produtos → edite um produto → campo Promoção → clique em ATIVAR.
        </p>
        <Button variant="outline" onClick={() => navigate('/produtos')}>
          <ChevronLeft className="h-4 w-4 mr-1" /> Ir para Produtos
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-4 -m-3 sm:-m-4 md:-m-6 p-4 sm:p-5">

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button onClick={() => navigate('/produtos')} className="flex items-center gap-1 text-sm font-semibold text-gray-500 hover:text-blue-600 transition-colors">
            <ChevronLeft className="h-4 w-4" /> Produtos
          </button>
          <span className="text-gray-300">/</span>
          <h1 className="text-sm font-black text-gray-800">Flyer de Promoções</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => { setSelectionMode(v => !v); setSelected(new Set()); }} className={selectionMode ? 'border-blue-400 text-blue-600 bg-blue-50' : ''}>
            {selectionMode ? 'Cancelar Seleção' : 'Selecionar Produtos'}
          </Button>
          <Button variant="outline" size="sm" onClick={() => { setPreviewUrl(null); generateImage(); }} disabled={isGenerating} className="gap-1.5">
            <RefreshCw className={`h-3.5 w-3.5 ${isGenerating ? 'animate-spin' : ''}`} />
            {isGenerating ? 'Gerando...' : 'Gerar Imagem'}
          </Button>
          <Button variant="outline" size="sm" onClick={handleDownload} disabled={isGenerating} className="gap-1.5 border-blue-200 text-blue-600 hover:bg-blue-50">
            <Download className="h-3.5 w-3.5" />
            Baixar
          </Button>
          <Button size="sm" onClick={handleWhatsApp} disabled={isGenerating} className="gap-1.5 bg-green-500 hover:bg-green-600 text-white">
            <MessageCircle className="h-3.5 w-3.5" />
            Compartilhar WhatsApp
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-[1fr_320px] gap-5">

        {/* FLYER (capturado pelo html2canvas) */}
        <div>
          <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-2">Preview do Flyer</p>
          <div
            ref={flyerRef}
            style={{
              width: '100%',
              background: '#111827',
              borderRadius: 20,
              overflow: 'hidden',
              fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
            }}
          >
            {/* Header */}
            <div style={{
              background: 'linear-gradient(135deg, #991b1b 0%, #dc2626 50%, #b91c1c 100%)',
              padding: '24px 28px 20px',
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 16 }}>
                {settings?.logoUrl ? (
                  <img
                    src={settings.logoUrl}
                    alt="Logo"
                    crossOrigin="anonymous"
                    style={{ width: 60, height: 60, borderRadius: 14, objectFit: 'cover', border: '3px solid rgba(255,255,255,0.4)', flexShrink: 0 }}
                    onError={e => { (e.target as HTMLImageElement).style.display = 'none'; }}
                  />
                ) : (
                  <div style={{ width: 60, height: 60, borderRadius: 14, background: 'rgba(255,255,255,0.2)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 30, flexShrink: 0 }}>
                    🍺
                  </div>
                )}
                <div style={{ flex: 1 }}>
                  <p style={{ color: 'white', fontSize: 24, fontWeight: 900, margin: 0, lineHeight: 1.1, letterSpacing: '-0.5px' }}>
                    {settings?.name || 'GELADÃO SUL'}
                  </p>
                  <p style={{ color: 'rgba(255,255,255,0.65)', fontSize: 13, margin: '3px 0 0', fontWeight: 500 }}>
                    {settings?.subtitle || 'Distribuidora de Bebidas'}
                  </p>
                </div>
              </div>

              {/* Banner PROMOÇÕES */}
              <div style={{
                background: 'rgba(0,0,0,0.3)',
                borderRadius: 12,
                padding: '10px 18px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}>
                <p style={{ color: 'white', fontSize: 20, fontWeight: 900, margin: 0, letterSpacing: 1 }}>
                  🔥 PROMOÇÕES DO DIA
                </p>
                <p style={{ color: 'rgba(255,255,255,0.7)', fontSize: 13, margin: 0, fontWeight: 600 }}>
                  {flyerProducts.length} produto{flyerProducts.length !== 1 ? 's' : ''}
                </p>
              </div>
            </div>

            {/* Grid de produtos */}
            <div style={{
              padding: '16px',
              display: 'grid',
              gridTemplateColumns: `repeat(${Math.min(cols, 4)}, 1fr)`,
              gap: 12,
            }}>
              {flyerProducts.map((p, i) => (
                <ProductCard key={p.id} p={p} index={i} />
              ))}
            </div>

            {/* Footer */}
            <div style={{
              background: '#0f172a',
              padding: '14px 28px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                {settings?.phone && (
                  <p style={{ color: 'white', fontSize: 14, fontWeight: 700, margin: 0 }}>
                    📞 {settings.phone}
                  </p>
                )}
                <p style={{ color: '#6b7280', fontSize: 12, margin: 0 }}>
                  Válido hoje · Enquanto durar o estoque
                </p>
              </div>
              {settings?.address && (
                <p style={{ color: '#6b7280', fontSize: 11, margin: 0, textAlign: 'right', maxWidth: 200 }}>
                  📍 {settings.address}
                </p>
              )}
            </div>
          </div>
        </div>

        {/* Painel direito */}
        <div className="space-y-4">

          {/* Imagem gerada */}
          {previewUrl ? (
            <div>
              <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-2">Imagem Gerada</p>
              <img src={previewUrl} alt="Flyer gerado" className="w-full rounded-2xl shadow-lg border border-gray-200" />
              <div className="flex gap-2 mt-2">
                <Button size="sm" onClick={handleDownload} className="flex-1 gap-1.5 bg-blue-600 hover:bg-blue-700 text-white">
                  <Download className="h-3.5 w-3.5" /> Baixar
                </Button>
                <Button size="sm" onClick={handleWhatsApp} className="flex-1 gap-1.5 bg-green-500 hover:bg-green-600 text-white">
                  <MessageCircle className="h-3.5 w-3.5" /> WhatsApp
                </Button>
              </div>
            </div>
          ) : (
            <div className="rounded-2xl border-2 border-dashed border-gray-200 flex flex-col items-center justify-center py-10 gap-3 text-gray-400">
              <p className="text-sm font-semibold text-center px-4">Clique em "Gerar Imagem" para criar o PNG/JPG</p>
              <Button size="sm" onClick={generateImage} disabled={isGenerating}>
                {isGenerating ? 'Gerando...' : 'Gerar Agora'}
              </Button>
            </div>
          )}

          {/* Lista de produtos */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">
                {allPromo.length} promoções ativas
                {allPromo.length > 8 && !selectionMode && (
                  <span className="text-amber-500 ml-1">(8 no flyer)</span>
                )}
              </p>
              {selectionMode && (
                <p className="text-[10px] text-blue-600 font-bold">
                  {selected.size} selecionado{selected.size !== 1 ? 's' : ''}
                </p>
              )}
            </div>
            <div className="space-y-1.5 max-h-80 overflow-y-auto pr-1">
              {allPromo.map((p, i) => {
                const inFlyer = !selectionMode
                  ? i < 8
                  : selected.has(p.id);
                const isChecked = selectionMode && selected.has(p.id);
                return (
                  <div
                    key={p.id}
                    onClick={() => selectionMode && toggleSelect(p.id)}
                    className={`flex items-center gap-2 px-3 py-2 rounded-xl transition-all ${
                      selectionMode ? 'cursor-pointer hover:bg-gray-100' : ''
                    } ${inFlyer ? 'bg-gray-50' : 'opacity-40'}`}
                  >
                    {selectionMode && (
                      <div className={`w-5 h-5 rounded-md border-2 flex items-center justify-center shrink-0 transition-colors ${
                        isChecked ? 'bg-blue-600 border-blue-600' : 'border-gray-300 bg-white'
                      }`}>
                        {isChecked && <Check className="h-3 w-3 text-white" />}
                      </div>
                    )}
                    {p.imageUrl ? (
                      <img src={p.imageUrl} alt={p.name} className="w-8 h-8 rounded-lg object-cover shrink-0 bg-gray-100" onError={e => { (e.target as HTMLImageElement).style.display = 'none'; }} />
                    ) : (
                      <div className="w-8 h-8 rounded-lg bg-gray-100 flex items-center justify-center text-lg shrink-0">🥤</div>
                    )}
                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-semibold text-gray-800 truncate">{p.name}</p>
                      {p.sellPrice > 0 && (
                        <p className="text-[10px] text-gray-400 line-through">{formatCurrency(p.sellPrice)}</p>
                      )}
                    </div>
                    <p className="text-sm font-black text-red-600 shrink-0">{formatCurrency(p.promoPrice ?? 0)}</p>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
