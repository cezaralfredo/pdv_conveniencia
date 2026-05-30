import React, { useState, useRef, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { getProducts, getCompanySettings } from '@/store/data';
import { useDataSync } from '@/hooks/useDataSync';
import { formatCurrency } from '@/lib/utils';
import { ChevronLeft, Download, MessageCircle, ImageIcon, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
// @ts-ignore
import html2canvas from 'html2canvas';

export default function PromoFlyer() {
  const navigate = useNavigate();
  const flyerRef = useRef<HTMLDivElement>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [products, setProducts] = useState(getProducts());
  const [settings, setSettings] = useState(getCompanySettings());

  useDataSync(['productsUpdated', 'settingsUpdated'], useCallback(() => {
    setProducts(getProducts());
    setSettings(getCompanySettings());
    setPreviewUrl(null);
  }, []));

  const promoProducts = products.filter(p => p.promoActive && (p.promoPrice ?? 0) > 0);

  const generateImage = async (): Promise<string | null> => {
    if (!flyerRef.current) return null;
    setIsGenerating(true);
    try {
      const canvas = await html2canvas(flyerRef.current, {
        scale: 2,
        useCORS: true,
        allowTaint: true,
        backgroundColor: null,
        logging: false,
      });
      const url = canvas.toDataURL('image/png');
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
    a.download = `promocoes-${new Date().toISOString().slice(0, 10)}.png`;
    a.click();
    toast.success('Imagem salva!');
  };

  const handleWhatsApp = async () => {
    // Text fallback — always works
    const lines = promoProducts.slice(0, 10).map(p => {
      const desc = p.sellPrice > 0
        ? `De R$ ${p.sellPrice.toFixed(2).replace('.', ',')} por R$ ${(p.promoPrice ?? 0).toFixed(2).replace('.', ',')}`
        : `R$ ${(p.promoPrice ?? 0).toFixed(2).replace('.', ',')}`;
      return `🔥 *${p.name}*\n${desc}`;
    });

    const text = [
      `🎉 *PROMOÇÕES ${(settings?.name || 'GELADÃO SUL').toUpperCase()}* 🎉`,
      '',
      ...lines,
      '',
      `📞 Entre em contato agora!`,
      settings?.phone ? `WhatsApp: ${settings.phone}` : '',
    ].filter(l => l !== undefined).join('\n');

    // Try Web Share API first (works on mobile to share image)
    if (navigator.share) {
      try {
        const imgUrl = previewUrl || await generateImage();
        if (imgUrl) {
          const blob = await fetch(imgUrl).then(r => r.blob());
          const file = new File([blob], 'promocoes.png', { type: 'image/png' });
          await navigator.share({ files: [file], title: `Promoções ${settings?.name}`, text });
          return;
        }
      } catch {
        // fallback to link share
      }
    }

    // Fallback: open WhatsApp Web with text
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank');
  };

  if (promoProducts.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] gap-4">
        <div className="text-6xl">🎉</div>
        <h2 className="text-xl font-black text-gray-700">Nenhuma promoção ativa</h2>
        <p className="text-gray-400 text-sm text-center max-w-xs">
          Ative promoções nos produtos para gerar o flyer. Vá em Produtos → edite um produto → ative a Promoção.
        </p>
        <Button variant="outline" onClick={() => navigate('/produtos')}>
          <ChevronLeft className="h-4 w-4 mr-1" /> Ir para Produtos
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <button
            onClick={() => navigate('/produtos')}
            className="flex items-center gap-1 text-sm font-semibold text-gray-500 hover:text-blue-600 transition-colors"
          >
            <ChevronLeft className="h-4 w-4" /> Produtos
          </button>
          <span className="text-gray-300">/</span>
          <h1 className="text-sm font-black text-gray-800">Flyer de Promoções</h1>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            onClick={() => { setPreviewUrl(null); generateImage(); }}
            disabled={isGenerating}
            className="h-9 gap-1.5 text-sm"
          >
            <RefreshCw className={`h-4 w-4 ${isGenerating ? 'animate-spin' : ''}`} />
            {isGenerating ? 'Gerando...' : 'Gerar Imagem'}
          </Button>
          <Button
            variant="outline"
            onClick={handleDownload}
            disabled={isGenerating}
            className="h-9 gap-1.5 text-sm border-blue-200 text-blue-600 hover:bg-blue-50"
          >
            <Download className="h-4 w-4" />
            Baixar PNG
          </Button>
          <Button
            onClick={handleWhatsApp}
            disabled={isGenerating}
            className="h-9 gap-1.5 text-sm bg-green-500 hover:bg-green-600 text-white"
          >
            <MessageCircle className="h-4 w-4" />
            Compartilhar WhatsApp
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Flyer Preview (capturado pelo html2canvas) */}
        <div>
          <p className="text-xs font-bold text-gray-400 uppercase tracking-wider mb-2">Preview do Flyer</p>
          <div
            ref={flyerRef}
            className="w-full rounded-2xl overflow-hidden shadow-lg"
            style={{ fontFamily: 'system-ui, sans-serif', background: '#111827' }}
          >
            {/* Header do flyer */}
            <div style={{ background: 'linear-gradient(135deg, #dc2626, #7f1d1d)', padding: '28px 24px 20px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 12 }}>
                {settings?.logoUrl ? (
                  <img
                    src={settings.logoUrl}
                    alt="Logo"
                    crossOrigin="anonymous"
                    style={{ width: 56, height: 56, borderRadius: 12, objectFit: 'cover', border: '2px solid rgba(255,255,255,0.3)' }}
                  />
                ) : (
                  <div style={{ width: 56, height: 56, borderRadius: 12, background: 'rgba(255,255,255,0.2)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 28 }}>
                    🍺
                  </div>
                )}
                <div>
                  <p style={{ color: 'white', fontSize: 22, fontWeight: 900, margin: 0, lineHeight: 1.1 }}>
                    {settings?.name || 'GELADÃO SUL'}
                  </p>
                  <p style={{ color: 'rgba(255,255,255,0.7)', fontSize: 12, margin: 0, fontWeight: 600 }}>
                    {settings?.subtitle || 'Distribuidora de Bebidas'}
                  </p>
                </div>
              </div>
              <div style={{ background: 'rgba(255,255,255,0.15)', borderRadius: 10, padding: '8px 16px', display: 'inline-block' }}>
                <p style={{ color: 'white', fontSize: 18, fontWeight: 900, margin: 0, letterSpacing: 2 }}>
                  🔥 PROMOÇÕES DO DIA
                </p>
              </div>
            </div>

            {/* Grid de produtos */}
            <div style={{ padding: '16px', display: 'grid', gridTemplateColumns: promoProducts.length === 1 ? '1fr' : 'repeat(2, 1fr)', gap: 12 }}>
              {promoProducts.slice(0, 8).map(p => {
                const discount = p.sellPrice > 0
                  ? Math.round((1 - (p.promoPrice ?? 0) / p.sellPrice) * 100)
                  : 0;
                return (
                  <div
                    key={p.id}
                    style={{
                      background: 'white',
                      borderRadius: 14,
                      overflow: 'hidden',
                      display: 'flex',
                      flexDirection: 'column',
                    }}
                  >
                    {/* Imagem do produto */}
                    <div style={{ position: 'relative', height: 120, background: '#f3f4f6', overflow: 'hidden' }}>
                      {p.imageUrl ? (
                        <img
                          src={p.imageUrl}
                          alt={p.name}
                          crossOrigin="anonymous"
                          style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                        />
                      ) : (
                        <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 40 }}>
                          🥤
                        </div>
                      )}
                      {discount > 0 && (
                        <div style={{
                          position: 'absolute', top: 8, right: 8,
                          background: '#dc2626', color: 'white',
                          borderRadius: 20, padding: '3px 8px',
                          fontSize: 12, fontWeight: 900,
                        }}>
                          -{discount}%
                        </div>
                      )}
                    </div>
                    {/* Info */}
                    <div style={{ padding: '10px 12px 12px', flex: 1, display: 'flex', flexDirection: 'column', gap: 4 }}>
                      <p style={{ fontSize: 12, fontWeight: 700, color: '#111', margin: 0, lineHeight: 1.3 }}>
                        {p.name.length > 30 ? p.name.slice(0, 30) + '...' : p.name}
                      </p>
                      {p.sellPrice > 0 && (
                        <p style={{ fontSize: 11, color: '#9ca3af', margin: 0, textDecoration: 'line-through' }}>
                          De {formatCurrency(p.sellPrice)}
                        </p>
                      )}
                      <p style={{ fontSize: 20, fontWeight: 900, color: '#dc2626', margin: 0 }}>
                        {formatCurrency(p.promoPrice ?? 0)}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Footer */}
            <div style={{ background: '#1f2937', padding: '14px 24px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div>
                {settings?.phone && (
                  <p style={{ color: 'white', fontSize: 13, fontWeight: 700, margin: 0 }}>
                    📞 {settings.phone}
                  </p>
                )}
                <p style={{ color: 'rgba(255,255,255,0.5)', fontSize: 11, margin: 0 }}>
                  Válido hoje · Enquanto durar o estoque
                </p>
              </div>
              <p style={{ color: '#fbbf24', fontSize: 12, fontWeight: 900, margin: 0 }}>
                {promoProducts.length} produto{promoProducts.length > 1 ? 's' : ''} em oferta
              </p>
            </div>
          </div>
        </div>

        {/* Painel direito */}
        <div className="space-y-4">
          {/* Preview da imagem gerada */}
          {previewUrl ? (
            <div>
              <p className="text-xs font-bold text-gray-400 uppercase tracking-wider mb-2">Imagem Gerada</p>
              <img src={previewUrl} alt="Flyer" className="w-full rounded-2xl shadow-lg border border-gray-200" />
            </div>
          ) : (
            <div className="rounded-2xl border-2 border-dashed border-gray-200 flex flex-col items-center justify-center py-16 gap-3 text-gray-400">
              <ImageIcon className="h-10 w-10" />
              <p className="text-sm font-semibold">Clique em "Gerar Imagem" para criar o PNG</p>
              <Button size="sm" onClick={generateImage} disabled={isGenerating} className="mt-1">
                {isGenerating ? 'Gerando...' : 'Gerar Agora'}
              </Button>
            </div>
          )}

          {/* Lista de produtos em promoção */}
          <div>
            <p className="text-xs font-bold text-gray-400 uppercase tracking-wider mb-2">
              {promoProducts.length} produto{promoProducts.length > 1 ? 's' : ''} em promoção
              {promoProducts.length > 8 && <span className="text-amber-500 ml-2">(exibindo 8 no flyer)</span>}
            </p>
            <div className="space-y-2 max-h-72 overflow-y-auto">
              {promoProducts.map((p, i) => (
                <div key={p.id} className={`flex items-center justify-between px-3 py-2 rounded-xl text-sm ${i >= 8 ? 'opacity-40' : 'bg-gray-50'}`}>
                  <div className="flex items-center gap-2 flex-1 min-w-0">
                    {i >= 8 && <span className="text-[10px] bg-amber-100 text-amber-600 px-1.5 py-0.5 rounded font-bold shrink-0">fora</span>}
                    <span className="font-semibold text-gray-800 truncate">{p.name}</span>
                  </div>
                  <div className="text-right shrink-0 ml-3">
                    {p.sellPrice > 0 && (
                      <p className="text-[10px] text-gray-400 line-through">{formatCurrency(p.sellPrice)}</p>
                    )}
                    <p className="font-black text-red-600">{formatCurrency(p.promoPrice ?? 0)}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
