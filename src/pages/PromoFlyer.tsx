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

// ─────────────────────────────────────────────
//  CARD DE PRODUTO
// ─────────────────────────────────────────────
function ProductCard({ p }: { p: any }) {
  const [imgOk, setImgOk] = useState(true);
  const hasImg = !!(p.imageUrl && imgOk);

  const price   = p.promoPrice ?? 0;
  const intPart = Math.floor(price).toString();
  const cents   = Math.round((price % 1) * 100).toString().padStart(2, '0');
  const discount = p.sellPrice > 0 && price > 0
    ? Math.round((1 - price / p.sellPrice) * 100)
    : 0;

  return (
    <div style={{
      background: '#ffffff',
      borderRadius: 16,
      boxShadow: '0 3px 14px rgba(0,0,0,0.10), 0 1px 4px rgba(0,0,0,0.06)',
      border: '1px solid #e5e7eb',
      display: 'flex',
      flexDirection: 'column',
      position: 'relative',
      overflow: 'hidden',
    }}>

      {/* ── Selo de desconto ── */}
      {discount > 0 && (
        <div style={{
          position: 'absolute', top: 10, right: 10, zIndex: 3,
          width: 48, height: 48, borderRadius: '50%',
          background: 'linear-gradient(145deg, #fbbf24, #f59e0b)',
          display: 'flex', flexDirection: 'column',
          alignItems: 'center', justifyContent: 'center',
          boxShadow: '0 2px 8px rgba(245,158,11,0.55)',
          border: '2.5px solid #fff',
        }}>
          <span style={{ color: '#7c2d12', fontSize: 11, fontWeight: 900, lineHeight: 1 }}>-{discount}%</span>
          <span style={{ color: '#92400e', fontSize: 7,  fontWeight: 800, lineHeight: 1, letterSpacing: 0.3 }}>OFF</span>
        </div>
      )}

      {/* ── Área de imagem ── */}
      <div style={{
        height: 160,
        padding: '14px 12px 8px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: '#fff',
        flexShrink: 0,
      }}>
        {hasImg ? (
          <img
            src={p.imageUrl}
            alt={p.name}
            crossOrigin="anonymous"
            onError={() => setImgOk(false)}
            style={{
              width: '100%',
              height: '100%',
              objectFit: 'contain',
              objectPosition: 'center',
              display: 'block',
            }}
          />
        ) : (
          <div style={{
            width: '100%', height: '100%',
            background: 'linear-gradient(145deg, #fef2f2, #fee2e2)',
            borderRadius: 10,
            display: 'flex', flexDirection: 'column',
            alignItems: 'center', justifyContent: 'center',
            gap: 6,
          }}>
            <span style={{ fontSize: 40 }}>🥤</span>
            <p style={{
              fontSize: 11, fontWeight: 700, color: '#b91c1c',
              textAlign: 'center', margin: 0, padding: '0 8px',
              lineHeight: 1.25, textTransform: 'uppercase',
              overflow: 'hidden', display: '-webkit-box',
              WebkitLineClamp: 3, WebkitBoxOrient: 'vertical' as any,
            }}>
              {p.name}
            </p>
          </div>
        )}
      </div>

      {/* ── Separador vermelho ── */}
      <div style={{
        height: 3,
        background: 'linear-gradient(90deg, #991b1b, #dc2626, #ef4444, #dc2626, #991b1b)',
        flexShrink: 0,
      }} />

      {/* ── Conteúdo ── */}
      <div style={{
        padding: '10px 12px 12px',
        display: 'flex',
        flexDirection: 'column',
        flex: 1,
      }}>

        {/* Nome do produto */}
        <p style={{
          fontSize: 14,
          fontWeight: 700,
          color: '#111827',
          margin: '0 0 6px',
          lineHeight: 1.3,
          minHeight: 36,
          overflow: 'hidden',
          display: '-webkit-box',
          WebkitLineClamp: 2,
          WebkitBoxOrient: 'vertical' as any,
        }}>
          {p.name}
        </p>

        {/* Preço antigo */}
        <p style={{
          fontSize: 10,
          color: '#9ca3af',
          margin: '0 0 2px',
          textDecoration: 'line-through',
          lineHeight: 1,
          minHeight: 13,
        }}>
          {p.sellPrice > 0 ? `De ${formatCurrency(p.sellPrice)}` : ''}
        </p>

        {/* Preço atual — formato grande */}
        <div style={{
          display: 'flex',
          alignItems: 'flex-start',
          lineHeight: 1,
          marginBottom: 2,
        }}>
          <span style={{
            fontSize: 14,
            fontWeight: 800,
            color: '#dc2626',
            marginTop: 10,
            lineHeight: 1,
            marginRight: 1,
          }}>R$</span>
          <span style={{
            fontSize: 56,
            fontWeight: 900,
            color: '#dc2626',
            lineHeight: 1,
            letterSpacing: '-1px',
          }}>{intPart}</span>
          <span style={{
            fontSize: 22,
            fontWeight: 900,
            color: '#dc2626',
            marginTop: 8,
            lineHeight: 1,
            marginLeft: 1,
          }}>,{cents}</span>
        </div>

        {/* CADA */}
        <p style={{
          fontSize: 9,
          fontWeight: 800,
          color: '#6b7280',
          margin: '0 0 8px',
          letterSpacing: 2.5,
          textTransform: 'uppercase',
        }}>
          CADA
        </p>

        {/* Selo ❄ GELADA */}
        <div style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 4,
          background: 'linear-gradient(135deg, #eff6ff, #dbeafe)',
          border: '1.5px solid #93c5fd',
          borderRadius: 100,
          padding: '4px 10px',
          alignSelf: 'flex-start',
          boxShadow: '0 1px 4px rgba(59,130,246,0.18)',
        }}>
          <span style={{ fontSize: 12, lineHeight: 1 }}>❄️</span>
          <span style={{ fontSize: 9, fontWeight: 800, color: '#1d4ed8', letterSpacing: 1 }}>GELADA</span>
        </div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────
//  PÁGINA PRINCIPAL
// ─────────────────────────────────────────────
export default function PromoFlyer() {
  const navigate = useNavigate();
  const flyerRef  = useRef<HTMLDivElement>(null);

  const [isGenerating, setIsGenerating] = useState(false);
  const [previewUrl,   setPreviewUrl]   = useState<string | null>(null);
  const [products,     setProducts]     = useState(getProducts());
  const [settings,     setSettings]     = useState(getCompanySettings());
  const [selected,     setSelected]     = useState<Set<string>>(() => {
    const promos = getProducts().filter(p => p.promoActive && (p.promoPrice ?? 0) > 0);
    return new Set(promos.slice(0, 8).map(p => p.id));
  });

  useDataSync(['productsUpdated', 'settingsUpdated'], useCallback(() => {
    setProducts(getProducts());
    setSettings(getCompanySettings());
    setPreviewUrl(null);
  }, []));

  const allPromo      = products.filter(p => p.promoActive && (p.promoPrice ?? 0) > 0);
  const flyerProducts = allPromo.filter(p => selected.has(p.id));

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
      await new Promise(r => setTimeout(r, 900));
      const canvas = await html2canvas(flyerRef.current, {
        scale: 2,
        useCORS: true,
        allowTaint: true,
        backgroundColor: '#ffffff',
        logging: false,
        imageTimeout: 10000,
      });
      const url = canvas.toDataURL('image/jpeg', 0.94);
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
    a.download = `encarte-${new Date().toISOString().slice(0, 10)}.jpg`;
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
      `📞 ${settings?.phone || '(85) 98865-6900'}`,
      '⚡ Válido hoje · Enquanto durar o estoque',
    ].join('\n');

    if (navigator.share) {
      try {
        const imgUrl = previewUrl || await generateImage();
        if (imgUrl) {
          const blob = await fetch(imgUrl).then(r => r.blob());
          const file = new File([blob], 'encarte.jpg', { type: 'image/jpeg' });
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
          Ative promoções nos produtos para gerar o encarte. Vá em Produtos → edite um produto → Promoção → ATIVAR.
        </p>
        <Button variant="outline" onClick={() => navigate('/produtos')}>
          <ChevronLeft className="h-4 w-4 mr-1" /> Ir para Produtos
        </Button>
      </div>
    );
  }

  const phone    = settings?.phone    || '(85) 98865-6900';
  const address  = settings?.address  || 'Rua Firmo Ananias Cardoso, 269';
  const today    = new Date().toLocaleDateString('pt-BR');

  return (
    <div className="space-y-4 -m-3 sm:-m-4 md:-m-6 p-4 sm:p-5">

      {/* ── Toolbar ── */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button onClick={() => navigate('/produtos')} className="flex items-center gap-1 text-sm font-semibold text-gray-500 hover:text-blue-600 transition-colors">
            <ChevronLeft className="h-4 w-4" /> Produtos
          </button>
          <span className="text-gray-300">/</span>
          <h1 className="text-sm font-black text-gray-800">Encarte de Promoções</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => { setPreviewUrl(null); generateImage(); }} disabled={isGenerating} className="gap-1.5">
            <RefreshCw className={`h-3.5 w-3.5 ${isGenerating ? 'animate-spin' : ''}`} />
            {isGenerating ? 'Gerando...' : 'Gerar Imagem'}
          </Button>
          <Button variant="outline" size="sm" onClick={handleDownload} disabled={isGenerating} className="gap-1.5 border-blue-200 text-blue-600 hover:bg-blue-50">
            <Download className="h-3.5 w-3.5" /> Baixar JPG
          </Button>
          <Button size="sm" onClick={handleWhatsApp} disabled={isGenerating} className="gap-1.5 bg-green-500 hover:bg-green-600 text-white">
            <MessageCircle className="h-3.5 w-3.5" /> WhatsApp
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-[1fr_290px] gap-5 items-start">

        {/* ══════════════════════════════════════
            ENCARTE  (capturado pelo html2canvas)
            ══════════════════════════════════════ */}
        <div>
          <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-2">Preview do Encarte</p>

          {/* Scroll horizontal em telas pequenas para preservar a grade */}
          <div style={{ overflowX: 'auto' }}>
            <div
              ref={flyerRef}
              style={{
                minWidth: 820,
                background: '#f1f5f9',
                fontFamily: '"Arial", "Helvetica Neue", Helvetica, sans-serif',
              }}
            >

              {/* ── CABEÇALHO ── */}
              <div style={{
                background: 'linear-gradient(135deg, #7f1d1d 0%, #b91c1c 35%, #dc2626 65%, #b91c1c 100%)',
                padding: '0',
                position: 'relative',
                overflow: 'hidden',
              }}>
                {/* Círculos decorativos */}
                <div style={{ position: 'absolute', top: -50, right: -50, width: 200, height: 200, borderRadius: '50%', background: 'rgba(255,255,255,0.05)', pointerEvents: 'none' }} />
                <div style={{ position: 'absolute', bottom: -30, left: '40%', width: 140, height: 140, borderRadius: '50%', background: 'rgba(0,0,0,0.06)', pointerEvents: 'none' }} />
                <div style={{ position: 'absolute', top: 10, left: '20%', width: 80, height: 80, borderRadius: '50%', background: 'rgba(255,255,255,0.04)', pointerEvents: 'none' }} />

                <div style={{ display: 'flex', alignItems: 'center', padding: '16px 24px', gap: 0, position: 'relative', zIndex: 1 }}>

                  {/* Coluna esquerda: validade */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 130, flexShrink: 0 }}>
                    <p style={{ color: 'rgba(255,255,255,0.65)', fontSize: 9, fontWeight: 600, margin: 0, textTransform: 'uppercase', letterSpacing: 1.2 }}>
                      Oferta Válida
                    </p>
                    <p style={{ color: '#fbbf24', fontSize: 13, fontWeight: 900, margin: 0, letterSpacing: 0.5 }}>
                      {today}
                    </p>
                    <p style={{ color: 'rgba(255,255,255,0.55)', fontSize: 8, margin: 0, lineHeight: 1.4 }}>
                      Ou enquanto durarem os estoques
                    </p>
                  </div>

                  {/* Centro: título do encarte */}
                  <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 0, padding: '0 16px' }}>
                    <p style={{
                      color: 'rgba(255,255,255,0.8)',
                      fontSize: 11,
                      fontWeight: 700,
                      margin: '0 0 2px',
                      textTransform: 'uppercase',
                      letterSpacing: 4,
                    }}>
                      OFERTAS DA SEMANA
                    </p>
                    <p style={{
                      color: '#ffffff',
                      fontSize: 32,
                      fontWeight: 900,
                      margin: 0,
                      letterSpacing: 1,
                      textTransform: 'uppercase',
                      lineHeight: 1,
                      textShadow: '0 2px 16px rgba(0,0,0,0.35)',
                    }}>
                      PREÇO BAIXO
                    </p>
                    <p style={{
                      color: '#fbbf24',
                      fontSize: 24,
                      fontWeight: 900,
                      margin: '1px 0 0',
                      letterSpacing: 5,
                      textTransform: 'uppercase',
                      textShadow: '0 2px 10px rgba(0,0,0,0.3)',
                    }}>
                      TODO DIA
                    </p>
                  </div>

                  {/* Coluna direita: logo */}
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, minWidth: 100, flexShrink: 0 }}>
                    {settings?.logoUrl ? (
                      <img
                        src={settings.logoUrl}
                        alt="Logo"
                        crossOrigin="anonymous"
                        style={{
                          width: 72, height: 72,
                          objectFit: 'contain',
                          objectPosition: 'center',
                          borderRadius: 14,
                          border: '3px solid rgba(255,255,255,0.45)',
                          boxShadow: '0 4px 16px rgba(0,0,0,0.35)',
                          background: 'rgba(255,255,255,0.08)',
                        }}
                        onError={e => { (e.target as HTMLImageElement).style.display = 'none'; }}
                      />
                    ) : (
                      <div style={{ width: 72, height: 72, borderRadius: 14, background: 'rgba(255,255,255,0.15)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 30, border: '3px solid rgba(255,255,255,0.3)' }}>
                        🍺
                      </div>
                    )}
                    <p style={{ color: 'white', fontSize: 9, fontWeight: 800, margin: 0, textAlign: 'center', letterSpacing: 0.5, lineHeight: 1.2 }}>
                      {(settings?.name || 'GELADÃO SUL').toUpperCase()}
                    </p>
                  </div>
                </div>

                {/* Faixa dourada */}
                <div style={{ height: 5, background: 'linear-gradient(90deg, #92400e, #fbbf24, #fde68a, #fbbf24, #92400e)' }} />
              </div>

              {/* ── GRID DE PRODUTOS ── */}
              <div style={{
                padding: '14px',
                background: '#f1f5f9',
                display: 'grid',
                gridTemplateColumns: 'repeat(4, 1fr)',
                gap: 12,
                alignItems: 'stretch',
              }}>
                {flyerProducts.map(p => (
                  <React.Fragment key={p.id}>
                    <ProductCard p={p} />
                  </React.Fragment>
                ))}

                {/* Preenche colunas vazias no último row para manter grid uniforme */}
                {flyerProducts.length % 4 !== 0 &&
                  Array.from({ length: 4 - (flyerProducts.length % 4) }).map((_, i) => (
                    <div key={`empty-${i}`} style={{ visibility: 'hidden' }} />
                  ))
                }
              </div>

              {/* ── RODAPÉ ── */}
              <div style={{
                background: 'linear-gradient(135deg, #7f1d1d 0%, #b91c1c 40%, #dc2626 100%)',
                padding: '12px 24px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                borderTop: '4px solid #fbbf24',
              }}>

                {/* WhatsApp */}
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                  <div style={{ width: 32, height: 32, borderRadius: '50%', background: '#25d366', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 16, flexShrink: 0, boxShadow: '0 2px 6px rgba(0,0,0,0.25)' }}>
                    📱
                  </div>
                  <div>
                    <p style={{ color: 'rgba(255,255,255,0.6)', fontSize: 8, fontWeight: 600, margin: 0, textTransform: 'uppercase', letterSpacing: 1 }}>WhatsApp</p>
                    <p style={{ color: '#ffffff', fontSize: 14, fontWeight: 800, margin: 0 }}>{phone}</p>
                  </div>
                </div>

                {/* Separador */}
                <div style={{ width: 1, height: 36, background: 'rgba(255,255,255,0.2)', flexShrink: 0 }} />

                {/* Instagram */}
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                  <div style={{ width: 32, height: 32, borderRadius: '50%', background: 'linear-gradient(135deg, #f43f5e, #a855f7, #3b82f6)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 16, flexShrink: 0, boxShadow: '0 2px 6px rgba(0,0,0,0.25)' }}>
                    📸
                  </div>
                  <div>
                    <p style={{ color: 'rgba(255,255,255,0.6)', fontSize: 8, fontWeight: 600, margin: 0, textTransform: 'uppercase', letterSpacing: 1 }}>Instagram</p>
                    <p style={{ color: '#ffffff', fontSize: 12, fontWeight: 700, margin: 0 }}>@geladaosulsapiranga</p>
                  </div>
                </div>

                {/* Separador */}
                <div style={{ width: 1, height: 36, background: 'rgba(255,255,255,0.2)', flexShrink: 0 }} />

                {/* Endereço */}
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 1, justifyContent: 'flex-end' }}>
                  <div style={{ width: 32, height: 32, borderRadius: '50%', background: 'rgba(255,255,255,0.15)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 16, flexShrink: 0 }}>
                    📍
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <p style={{ color: 'rgba(255,255,255,0.6)', fontSize: 8, fontWeight: 600, margin: 0, textTransform: 'uppercase', letterSpacing: 1 }}>Endereço</p>
                    <p style={{ color: '#ffffff', fontSize: 11, fontWeight: 700, margin: 0 }}>{address}</p>
                    <p style={{ color: 'rgba(255,255,255,0.75)', fontSize: 10, margin: 0 }}>Sapiranga-Coité</p>
                  </div>
                </div>
              </div>

            </div>
          </div>
        </div>

        {/* ── PAINEL DIREITO ── */}
        <div className="space-y-4">

          {/* Imagem gerada */}
          {previewUrl ? (
            <div>
              <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-2">Imagem Gerada</p>
              <img src={previewUrl} alt="Encarte gerado" className="w-full rounded-2xl shadow-lg border border-gray-200" />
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

          {/* Seleção de produtos */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Produtos no Encarte</p>
              <p className="text-[10px] text-red-600 font-bold">{flyerProducts.length} selecionados</p>
            </div>
            {flyerProducts.length % 4 !== 0 && flyerProducts.length > 0 && (
              <p className="text-[10px] text-amber-500 font-semibold mb-2 bg-amber-50 rounded-lg px-2 py-1">
                💡 Selecione múltiplos de 4 para evitar espaços vazios na última linha.
              </p>
            )}
            <div className="space-y-1.5 max-h-[480px] overflow-y-auto pr-1">
              {allPromo.map(p => {
                const isChecked = selected.has(p.id);
                return (
                  <div
                    key={p.id}
                    onClick={() => toggleSelect(p.id)}
                    className={`flex items-center gap-2 px-3 py-2 rounded-xl transition-all cursor-pointer select-none ${
                      isChecked
                        ? 'bg-red-50 ring-1 ring-red-200 hover:bg-red-100'
                        : 'opacity-45 hover:opacity-70 hover:bg-gray-50'
                    }`}
                  >
                    <div className={`w-5 h-5 rounded-md border-2 flex items-center justify-center shrink-0 transition-colors ${
                      isChecked ? 'bg-red-600 border-red-600' : 'border-gray-300 bg-white'
                    }`}>
                      {isChecked && <Check className="h-3 w-3 text-white" />}
                    </div>
                    {p.imageUrl ? (
                      <img
                        src={p.imageUrl}
                        alt={p.name}
                        className="w-9 h-9 rounded-lg shrink-0 bg-gray-50"
                        style={{ objectFit: 'contain', objectPosition: 'center', padding: 2 }}
                        onError={e => { (e.target as HTMLImageElement).style.display = 'none'; }}
                      />
                    ) : (
                      <div className="w-9 h-9 rounded-lg bg-red-50 flex items-center justify-center text-lg shrink-0">🥤</div>
                    )}
                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-semibold text-gray-800 truncate">{p.name}</p>
                      {p.sellPrice > 0 && (
                        <p className="text-[10px] text-gray-400 line-through">{formatCurrency(p.sellPrice)}</p>
                      )}
                    </div>
                    <p className="text-sm font-black text-red-600 shrink-0 tabular-nums">{formatCurrency(p.promoPrice ?? 0)}</p>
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
