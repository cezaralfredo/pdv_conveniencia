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

function ProductCard({ p }: { p: any }) {
  const [imgOk, setImgOk] = useState(true);
  const hasImg = !!(p.imageUrl && imgOk);
  const price = p.promoPrice ?? 0;
  const intPart = Math.floor(price).toString();
  const cents = Math.round((price % 1) * 100).toString().padStart(2, '0');
  const discount = p.sellPrice > 0 && price > 0
    ? Math.round((1 - price / p.sellPrice) * 100)
    : 0;

  return (
    <div style={{
      borderRadius: 10,
      overflow: 'hidden',
      display: 'flex',
      flexDirection: 'column',
      background: 'white',
      boxShadow: '0 2px 10px rgba(0,0,0,0.18)',
      border: '1.5px solid #e5e7eb',
    }}>
      {/* Imagem */}
      <div style={{
        position: 'relative',
        height: 130,
        background: hasImg ? '#f9fafb' : 'linear-gradient(135deg, #dc2626, #b91c1c)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        overflow: 'hidden', flexShrink: 0,
      }}>
        {hasImg ? (
          <img
            src={p.imageUrl}
            alt={p.name}
            crossOrigin="anonymous"
            onError={() => setImgOk(false)}
            style={{ width: '100%', height: '100%', objectFit: 'contain', padding: 6 }}
          />
        ) : (
          <p style={{
            color: 'white', fontSize: 13, fontWeight: 900,
            textAlign: 'center', margin: 0, lineHeight: 1.25,
            padding: '0 10px', textTransform: 'uppercase',
          }}>
            {(p.name as string).split(' ').slice(0, 5).join(' ')}
          </p>
        )}

        {/* Nome em barra vermelha no rodapé da imagem */}
        <div style={{
          position: 'absolute', bottom: 0, left: 0, right: 0,
          background: 'linear-gradient(135deg, #dc2626, #b91c1c)',
          padding: '5px 8px',
        }}>
          <p style={{
            color: 'white', fontSize: 9, fontWeight: 700,
            margin: 0, lineHeight: 1.3, textAlign: 'center',
            overflow: 'hidden', display: '-webkit-box',
            WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' as any,
          }}>
            {p.name}
          </p>
        </div>

        {/* Badge desconto */}
        {discount > 0 && (
          <div style={{
            position: 'absolute', top: 5, right: 5,
            background: '#fbbf24', color: '#111',
            borderRadius: '50%', width: 32, height: 32,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontWeight: 900, fontSize: 9, lineHeight: 1.1, textAlign: 'center',
            boxShadow: '0 2px 6px rgba(0,0,0,0.25)',
          }}>
            -{discount}%
          </div>
        )}
      </div>

      {/* Preço */}
      <div style={{
        padding: '7px 8px 8px',
        background: 'white',
        display: 'flex', flexDirection: 'column', alignItems: 'center',
      }}>
        {p.sellPrice > 0 && (
          <p style={{ fontSize: 8, color: '#9ca3af', margin: '0 0 1px', textDecoration: 'line-through' }}>
            De {formatCurrency(p.sellPrice)}
          </p>
        )}
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 2 }}>
          <span style={{ fontSize: 10, fontWeight: 800, color: '#dc2626', marginTop: 5, lineHeight: 1 }}>R$</span>
          <span style={{ fontSize: 34, fontWeight: 900, color: '#dc2626', lineHeight: 1 }}>{intPart}</span>
          <span style={{ fontSize: 14, fontWeight: 900, color: '#dc2626', marginTop: 3, lineHeight: 1 }}>,{cents}</span>
        </div>
        <p style={{ fontSize: 8, fontWeight: 700, color: '#6b7280', margin: '1px 0 0', letterSpacing: 1.5, textTransform: 'uppercase' }}>
          UND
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
  const [selected, setSelected] = useState<Set<string>>(() => {
    const promos = getProducts().filter(p => p.promoActive && (p.promoPrice ?? 0) > 0);
    return new Set(promos.slice(0, 9).map(p => p.id));
  });

  useDataSync(['productsUpdated', 'settingsUpdated'], useCallback(() => {
    setProducts(getProducts());
    setSettings(getCompanySettings());
    setPreviewUrl(null);
  }, []));

  const allPromo = products.filter(p => p.promoActive && (p.promoPrice ?? 0) > 0);
  const flyerProducts = allPromo.filter(p => selected.has(p.id));
  const cols = flyerProducts.length <= 3 ? flyerProducts.length || 1
    : flyerProducts.length <= 6 ? 3 : 4;

  const toggleSelect = (id: string) => {
    setSelected(prev => {
      const n = new Set(prev);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });
    setPreviewUrl(null);
  };

  const generateImage = async (): Promise<string | null> => {
    if (!flyerRef.current) return null;
    setIsGenerating(true);
    setPreviewUrl(null);
    try {
      await new Promise(r => setTimeout(r, 800));
      const canvas = await html2canvas(flyerRef.current, {
        scale: 2,
        useCORS: true,
        allowTaint: true,
        backgroundColor: '#ffffff',
        logging: false,
        imageTimeout: 8000,
      });
      const url = canvas.toDataURL('image/jpeg', 0.92);
      setPreviewUrl(url);
      return url;
    } catch {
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
          await navigator.share({ files: [file], title: 'Promoções', text });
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

  const today = new Date().toLocaleDateString('pt-BR');

  return (
    <div className="space-y-4 -m-3 sm:-m-4 md:-m-6 p-4 sm:p-5">

      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button onClick={() => navigate('/produtos')} className="flex items-center gap-1 text-sm font-semibold text-gray-500 hover:text-blue-600 transition-colors">
            <ChevronLeft className="h-4 w-4" /> Produtos
          </button>
          <span className="text-gray-300">/</span>
          <h1 className="text-sm font-black text-gray-800">Flyer de Promoções</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => { setPreviewUrl(null); generateImage(); }} disabled={isGenerating} className="gap-1.5">
            <RefreshCw className={`h-3.5 w-3.5 ${isGenerating ? 'animate-spin' : ''}`} />
            {isGenerating ? 'Gerando...' : 'Gerar Imagem'}
          </Button>
          <Button variant="outline" size="sm" onClick={handleDownload} disabled={isGenerating} className="gap-1.5 border-blue-200 text-blue-600 hover:bg-blue-50">
            <Download className="h-3.5 w-3.5" /> Baixar
          </Button>
          <Button size="sm" onClick={handleWhatsApp} disabled={isGenerating} className="gap-1.5 bg-green-500 hover:bg-green-600 text-white">
            <MessageCircle className="h-3.5 w-3.5" /> Compartilhar WhatsApp
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-[1fr_300px] gap-5">

        {/* ── FLYER (capturado pelo html2canvas) ── */}
        <div>
          <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-2">Preview do Flyer</p>
          <div
            ref={flyerRef}
            style={{
              width: '100%',
              background: '#ffffff',
              fontFamily: 'Arial, "Helvetica Neue", Helvetica, sans-serif',
              overflow: 'hidden',
            }}
          >
            {/* ── HEADER ── */}
            <div style={{
              background: 'linear-gradient(135deg, #7f1d1d 0%, #dc2626 60%, #b91c1c 100%)',
              padding: '0',
              position: 'relative',
              overflow: 'hidden',
            }}>
              {/* Círculos decorativos */}
              <div style={{ position: 'absolute', top: -40, right: -40, width: 180, height: 180, borderRadius: '50%', background: 'rgba(255,255,255,0.06)' }} />
              <div style={{ position: 'absolute', bottom: -20, left: '30%', width: 120, height: 120, borderRadius: '50%', background: 'rgba(0,0,0,0.08)' }} />

              {/* Topo: validade + logo + título */}
              <div style={{ display: 'flex', alignItems: 'stretch', position: 'relative' }}>

                {/* Coluna esquerda: validade */}
                <div style={{
                  padding: '14px 16px',
                  display: 'flex', flexDirection: 'column', justifyContent: 'center',
                  minWidth: 130, flexShrink: 0,
                }}>
                  <p style={{ color: 'rgba(255,255,255,0.9)', fontSize: 9, fontWeight: 700, margin: 0, textTransform: 'uppercase', letterSpacing: 0.5 }}>
                    Oferta Válida
                  </p>
                  <p style={{ color: 'white', fontSize: 11, fontWeight: 900, margin: '2px 0', letterSpacing: 0.3 }}>
                    {today}
                  </p>
                  <p style={{ color: 'rgba(255,255,255,0.7)', fontSize: 8, margin: 0, lineHeight: 1.3 }}>
                    Ou enquanto durarem{'\n'}os estoques
                  </p>
                </div>

                {/* Centro: título grande */}
                <div style={{
                  flex: 1,
                  display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
                  padding: '14px 8px',
                }}>
                  <p style={{
                    color: 'rgba(255,255,255,0.85)', fontSize: 11, fontWeight: 800,
                    margin: '0 0 2px', textTransform: 'uppercase', letterSpacing: 2,
                  }}>
                    Preço Baixo
                  </p>
                  <div style={{
                    background: 'rgba(0,0,0,0.25)',
                    borderRadius: 8,
                    padding: '4px 18px',
                    border: '2px solid rgba(255,255,255,0.2)',
                  }}>
                    <p style={{
                      color: 'white', fontSize: 26, fontWeight: 900,
                      margin: 0, letterSpacing: 3, textTransform: 'uppercase',
                      textShadow: '0 2px 8px rgba(0,0,0,0.4)',
                      lineHeight: 1,
                    }}>
                      TODO DIA
                    </p>
                  </div>
                  <p style={{ color: 'rgba(255,255,255,0.6)', fontSize: 8, margin: '4px 0 0', letterSpacing: 1 }}>
                    PROMOÇÕES ESPECIAIS
                  </p>
                </div>

                {/* Coluna direita: logo */}
                <div style={{
                  padding: '14px 16px',
                  display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
                  minWidth: 80, flexShrink: 0,
                }}>
                  {settings?.logoUrl ? (
                    <img
                      src={settings.logoUrl}
                      alt="Logo"
                      crossOrigin="anonymous"
                      style={{ width: 60, height: 60, borderRadius: 12, objectFit: 'cover', border: '3px solid rgba(255,255,255,0.5)', boxShadow: '0 3px 12px rgba(0,0,0,0.4)' }}
                      onError={e => { (e.target as HTMLImageElement).style.display = 'none'; }}
                    />
                  ) : (
                    <div style={{ width: 60, height: 60, borderRadius: 12, background: 'rgba(255,255,255,0.2)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 26 }}>
                      🍺
                    </div>
                  )}
                  <p style={{ color: 'white', fontSize: 9, fontWeight: 800, margin: '4px 0 0', textAlign: 'center', lineHeight: 1.2 }}>
                    {(settings?.name || 'GELADÃO SUL').toUpperCase()}
                  </p>
                </div>
              </div>

              {/* Faixa amarela separadora */}
              <div style={{ height: 6, background: 'linear-gradient(90deg, #fbbf24, #f59e0b, #fbbf24)' }} />
            </div>

            {/* ── GRID DE PRODUTOS ── */}
            <div style={{
              padding: '12px',
              background: '#f3f4f6',
              display: 'grid',
              gridTemplateColumns: `repeat(${Math.min(cols, 4)}, 1fr)`,
              gap: 10,
            }}>
              {flyerProducts.map(p => (
                <React.Fragment key={p.id}>
                  <ProductCard p={p} />
                </React.Fragment>
              ))}
            </div>

            {/* ── FOOTER ── */}
            <div style={{
              background: 'linear-gradient(135deg, #7f1d1d, #dc2626)',
              padding: '10px 16px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
            }}>
              {settings?.phone && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <div style={{ width: 24, height: 24, borderRadius: '50%', background: 'rgba(255,255,255,0.2)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, flexShrink: 0 }}>
                    📞
                  </div>
                  <p style={{ color: 'white', fontSize: 13, fontWeight: 800, margin: 0 }}>
                    {settings.phone}
                  </p>
                </div>
              )}
              {settings?.address && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flex: 1, justifyContent: 'flex-end' }}>
                  <div style={{ width: 24, height: 24, borderRadius: '50%', background: 'rgba(255,255,255,0.2)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, flexShrink: 0 }}>
                    📍
                  </div>
                  <p style={{ color: 'rgba(255,255,255,0.9)', fontSize: 10, fontWeight: 600, margin: 0, textAlign: 'right' }}>
                    {settings.address}
                  </p>
                </div>
              )}
              {!settings?.phone && !settings?.address && (
                <p style={{ color: 'rgba(255,255,255,0.7)', fontSize: 10, margin: 0 }}>
                  Válido hoje · Enquanto durar o estoque
                </p>
              )}
            </div>
          </div>
        </div>

        {/* ── PAINEL DIREITO ── */}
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
              <p className="text-sm font-semibold text-center px-4">Clique em "Gerar Imagem" para criar o JPG</p>
              <Button size="sm" onClick={generateImage} disabled={isGenerating}>
                {isGenerating ? 'Gerando...' : 'Gerar Agora'}
              </Button>
            </div>
          )}

          {/* Lista de seleção */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Selecione os produtos</p>
              <p className="text-[10px] text-blue-600 font-bold">{selected.size} no flyer</p>
            </div>
            <div className="space-y-1.5 max-h-96 overflow-y-auto pr-1">
              {allPromo.map(p => {
                const isChecked = selected.has(p.id);
                return (
                  <div
                    key={p.id}
                    onClick={() => toggleSelect(p.id)}
                    className={`flex items-center gap-2 px-3 py-2 rounded-xl transition-all cursor-pointer hover:bg-gray-100 ${
                      isChecked ? 'bg-red-50 ring-1 ring-red-200' : 'opacity-50'
                    }`}
                  >
                    <div className={`w-5 h-5 rounded-md border-2 flex items-center justify-center shrink-0 transition-colors ${
                      isChecked ? 'bg-red-600 border-red-600' : 'border-gray-300 bg-white'
                    }`}>
                      {isChecked && <Check className="h-3 w-3 text-white" />}
                    </div>
                    {p.imageUrl ? (
                      <img src={p.imageUrl} alt={p.name} className="w-8 h-8 rounded-lg object-contain shrink-0 bg-gray-100 p-0.5" onError={e => { (e.target as HTMLImageElement).style.display = 'none'; }} />
                    ) : (
                      <div className="w-8 h-8 rounded-lg bg-red-100 flex items-center justify-center text-base shrink-0">🥤</div>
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
