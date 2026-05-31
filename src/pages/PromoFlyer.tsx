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

const ACCENTS = ['#ef4444','#f59e0b','#10b981','#3b82f6','#8b5cf6','#ec4899'];

function ProductCard({ p, index }: { p: any; index: number }) {
  const [imgOk, setImgOk] = useState(true);
  const accent = ACCENTS[index % ACCENTS.length];
  const discount = p.sellPrice > 0 && (p.promoPrice ?? 0) > 0
    ? Math.round((1 - (p.promoPrice ?? 0) / p.sellPrice) * 100)
    : 0;
  const hasImg = !!(p.imageUrl && imgOk);
  const shortName = (p.name as string).split(' ').slice(0, 4).join(' ');

  return (
    <div style={{
      borderRadius: 12,
      overflow: 'hidden',
      position: 'relative',
      background: hasImg ? '#000' : `linear-gradient(145deg, ${accent}ee, ${accent}99)`,
      boxShadow: '0 4px 20px rgba(0,0,0,0.55)',
      display: 'flex', flexDirection: 'column',
    }}>
      {/* Imagem ou placeholder */}
      <div style={{ height: 158, position: 'relative', overflow: 'hidden', flexShrink: 0 }}>
        {hasImg ? (
          <img
            src={p.imageUrl}
            alt={p.name}
            crossOrigin="anonymous"
            onError={() => setImgOk(false)}
            style={{ width: '100%', height: '100%', objectFit: 'cover', opacity: 0.9 }}
          />
        ) : (
          <div style={{
            width: '100%', height: '100%',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            padding: '16px 12px',
          }}>
            <p style={{
              color: 'rgba(255,255,255,0.95)', fontSize: 17, fontWeight: 900,
              textAlign: 'center', margin: 0, lineHeight: 1.25,
              textTransform: 'uppercase', letterSpacing: 0.3,
            }}>
              {shortName}
            </p>
          </div>
        )}

        {/* Badge desconto */}
        {discount > 0 && (
          <div style={{
            position: 'absolute', top: 8, right: 8,
            background: '#dc2626', color: 'white',
            borderRadius: 7, padding: '4px 8px',
            fontWeight: 900, fontSize: 12, lineHeight: 1.1,
            boxShadow: '0 2px 8px rgba(0,0,0,0.5)',
            border: '1.5px solid rgba(255,255,255,0.3)',
          }}>
            -{discount}%
          </div>
        )}
      </div>

      {/* Info */}
      <div style={{
        background: '#16181f',
        borderTop: `3px solid ${accent}`,
        padding: '9px 11px 11px',
        flex: 1, display: 'flex', flexDirection: 'column', gap: 2,
      }}>
        <p style={{
          fontSize: 11, fontWeight: 700, color: 'rgba(255,255,255,0.88)',
          margin: 0, lineHeight: 1.3,
          overflow: 'hidden', display: '-webkit-box',
          WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' as any,
        }}>
          {p.name}
        </p>
        {p.sellPrice > 0 && (
          <p style={{ fontSize: 10, color: 'rgba(255,255,255,0.35)', margin: 0, textDecoration: 'line-through' }}>
            De {formatCurrency(p.sellPrice)}
          </p>
        )}
        <p style={{
          fontSize: 22, fontWeight: 900, color: '#fbbf24',
          margin: 0, lineHeight: 1, letterSpacing: '-0.3px',
        }}>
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
              background: '#0d1117',
              borderRadius: 20,
              overflow: 'hidden',
              fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
            }}
          >
            {/* Header */}
            <div style={{
              background: 'linear-gradient(135deg, #7f1d1d 0%, #dc2626 45%, #b91c1c 100%)',
              padding: '20px 24px 0',
              position: 'relative',
              overflow: 'hidden',
            }}>
              {/* Decoração geométrica */}
              <div style={{
                position: 'absolute', top: -30, right: -30,
                width: 160, height: 160,
                borderRadius: '50%',
                background: 'rgba(255,255,255,0.07)',
              }} />
              <div style={{
                position: 'absolute', top: 20, right: 50,
                width: 80, height: 80,
                borderRadius: '50%',
                background: 'rgba(255,255,255,0.05)',
              }} />

              <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 18, position: 'relative' }}>
                {settings?.logoUrl ? (
                  <img
                    src={settings.logoUrl}
                    alt="Logo"
                    crossOrigin="anonymous"
                    style={{ width: 64, height: 64, borderRadius: 16, objectFit: 'cover', border: '3px solid rgba(255,255,255,0.5)', flexShrink: 0, boxShadow: '0 4px 16px rgba(0,0,0,0.4)' }}
                    onError={e => { (e.target as HTMLImageElement).style.display = 'none'; }}
                  />
                ) : (
                  <div style={{ width: 64, height: 64, borderRadius: 16, background: 'rgba(255,255,255,0.15)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 32, flexShrink: 0 }}>
                    🍺
                  </div>
                )}
                <div style={{ flex: 1 }}>
                  <p style={{ color: 'white', fontSize: 26, fontWeight: 900, margin: 0, lineHeight: 1.05, letterSpacing: '-0.5px', textShadow: '0 2px 8px rgba(0,0,0,0.3)' }}>
                    {settings?.name || 'GELADÃO SUL'}
                  </p>
                  <p style={{ color: 'rgba(255,255,255,0.7)', fontSize: 13, margin: '4px 0 0', fontWeight: 500 }}>
                    {settings?.subtitle || 'Distribuidora de Bebidas'}
                  </p>
                </div>
              </div>

              {/* Banner PROMOÇÕES */}
              <div style={{
                background: 'rgba(0,0,0,0.35)',
                borderRadius: '12px 12px 0 0',
                padding: '12px 20px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                position: 'relative',
              }}>
                <p style={{ color: 'white', fontSize: 22, fontWeight: 900, margin: 0, letterSpacing: 1.5, textTransform: 'uppercase' }}>
                  🔥 Promoções do Dia
                </p>
                <div style={{
                  background: '#fbbf24', color: '#111', borderRadius: 20,
                  padding: '3px 12px', fontWeight: 800, fontSize: 12,
                }}>
                  {flyerProducts.length} {flyerProducts.length !== 1 ? 'produtos' : 'produto'}
                </div>
              </div>
            </div>

            {/* Grid de produtos */}
            <div style={{
              padding: '14px',
              display: 'grid',
              gridTemplateColumns: `repeat(${Math.min(cols, 4)}, 1fr)`,
              gap: 10,
            }}>
              {flyerProducts.map((p, i) => (
                <ProductCard key={p.id} p={p} index={i} />
              ))}
            </div>

            {/* Footer */}
            <div style={{
              background: '#090d13',
              padding: '14px 24px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              borderTop: '1px solid rgba(255,255,255,0.06)',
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
