import React, { useState, useRef, useCallback, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { getProducts, getCompanySettings } from '@/store/data';
import { useDataSync } from '@/hooks/useDataSync';
import { formatCurrency } from '@/lib/utils';
import { ChevronLeft, Download, MessageCircle, RefreshCw, Check } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
// @ts-ignore
import html2canvas from 'html2canvas';

// ─── Dimensões: portrait 2160×3200 (1080×1600 @ 2×) ────
const FLY_W = 2160;
const FLY_H = 3200;
const COLS  = 5;

/** Escala valor de design (base 1080px) para px reais */
const p = (n: number) => Math.round(n * 2);

// ── CARD DE PRODUTO — fundo branco ───────────────────────
function ProductCard({ prod, compact }: { prod: any; compact: boolean }) {
  const [imgOk, setImgOk] = useState(true);
  const price   = prod.promoPrice ?? 0;
  const intPart = Math.floor(price).toString();
  const cents   = Math.round((price % 1) * 100).toString().padStart(2, '0');

  const ns  = compact ? p(12) : p(15);
  const ps  = compact ? p(34) : p(42);
  const cs  = compact ? p(13) : p(16);
  const dos = compact ? p(9)  : p(11);
  const pos = compact ? p(8)  : p(10);

  return (
    <div style={{
      background: '#ffffff',
      borderRadius: p(8),
      border: `${p(1.5)}px solid #e5e7eb`,
      borderTop: `${p(4)}px solid #fbbf24`,
      display: 'flex', flexDirection: 'column',
      height: '100%', overflow: 'hidden',
    }}>
      {/* Badges */}
      <div style={{
        display: 'flex', alignItems: 'center', gap: p(4),
        padding: `${p(3)}px ${p(5)}px`, flexShrink: 0, background: '#ffffff',
      }}>
        {prod.code != null && (
          <span style={{
            background: '#111111', color: '#ffffff',
            fontSize: p(7.5), fontWeight: 900, lineHeight: 1,
            padding: `${p(2)}px ${p(5)}px`, borderRadius: p(20),
            letterSpacing: p(0.2), flexShrink: 0,
          }}>#{prod.code}</span>
        )}
        <span style={{
          background: '#dc2626', color: '#ffffff',
          fontSize: p(7.5), fontWeight: 900, lineHeight: 1,
          padding: `${p(2)}px ${p(6)}px`, borderRadius: p(20),
          letterSpacing: p(0.5), flexShrink: 0,
        }}>PROMOÇÃO</span>
      </div>

      {/* Imagem */}
      <div style={{
        flex: '0 0 40%',
        background: '#ffffff',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        padding: `${p(4)}px ${p(6)}px`,
        overflow: 'hidden', minHeight: 0,
        borderBottom: `${p(1)}px solid #f3f4f6`,
      }}>
        {prod.imageUrl && imgOk ? (
          <img
            src={prod.imageUrl} alt={prod.name}
            crossOrigin="anonymous"
            onError={() => setImgOk(false)}
            style={{ maxWidth: '90%', maxHeight: '90%', objectFit: 'contain' }}
          />
        ) : (
          <span style={{ fontSize: compact ? p(22) : p(28), lineHeight: 1 }}>🥤</span>
        )}
      </div>

      {/* Info */}
      <div style={{
        flex: 1, padding: `${p(5)}px ${p(6)}px ${p(6)}px`,
        display: 'flex', flexDirection: 'column', justifyContent: 'space-between',
        minHeight: 0, overflow: 'hidden',
        background: '#ffffff',
      }}>
        <p style={{
          color: '#111111', fontSize: ns, fontWeight: 800,
          margin: `0 0 ${p(4)}px`, lineHeight: 1.2,
          overflow: 'hidden', display: '-webkit-box',
          WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' as any,
          textTransform: 'uppercase',
        }}>{prod.name}</p>

        <div>
          <p style={{
            color: '#dc2626', fontSize: dos, fontWeight: 700,
            margin: `0 0 ${p(1)}px`, lineHeight: 1,
          }}>
            {prod.sellPrice > 0 ? `DE: R$ ${prod.sellPrice.toFixed(2).replace('.', ',')}` : ' '}
          </p>
          <p style={{ color: '#6b7280', fontSize: pos, fontWeight: 700, margin: `0 0 ${p(1)}px`, lineHeight: 1 }}>
            POR:
          </p>
          <div style={{ display: 'flex', alignItems: 'flex-start', lineHeight: 1, gap: p(1) }}>
            <span style={{ color: '#111111', fontSize: cs, fontWeight: 900, marginTop: p(2), lineHeight: 1 }}>R$</span>
            <span style={{ color: '#111111', fontSize: ps, fontWeight: 900, lineHeight: 0.88, letterSpacing: -p(0.2) }}>{intPart}</span>
            <span style={{ color: '#111111', fontSize: cs, fontWeight: 900, marginTop: p(2), lineHeight: 1 }}>,{cents}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

// ── PÁGINA PRINCIPAL ─────────────────────────────────────
export default function PromoFlyer() {
  const navigate = useNavigate();
  const wrapperRef  = useRef<HTMLDivElement>(null);
  const flyerRef    = useRef<HTMLDivElement>(null);
  const scaleRef    = useRef(0.22);

  const [scale,        setScale]        = useState(0.22);
  const [isGenerating, setIsGenerating] = useState(false);
  const [previewUrl,   setPreviewUrl]   = useState<string | null>(null);
  const [products,     setProducts]     = useState(getProducts());
  const [settings,     setSettings]     = useState(getCompanySettings());
  const [selected,     setSelected]     = useState<Set<string>>(() => {
    const promos = getProducts().filter(pr => pr.promoActive && (pr.promoPrice ?? 0) > 0);
    return new Set(promos.slice(0, 10).map(pr => pr.id));
  });

  useEffect(() => {
    if (!wrapperRef.current) return;
    const update = () => {
      if (!wrapperRef.current) return;
      const s = wrapperRef.current.offsetWidth / FLY_W;
      scaleRef.current = s;
      setScale(s);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(wrapperRef.current);
    return () => ro.disconnect();
  }, []);

  useDataSync(['productsUpdated', 'settingsUpdated'], useCallback(() => {
    setProducts(getProducts());
    setSettings(getCompanySettings());
    setPreviewUrl(null);
  }, []));

  const allPromo      = products.filter(pr => pr.promoActive && (pr.promoPrice ?? 0) > 0);
  const flyerProducts = allPromo.filter(pr => selected.has(pr.id));
  const numRows       = Math.max(1, Math.ceil(flyerProducts.length / COLS));
  const compact       = numRows >= 2;
  const emptyCells    = flyerProducts.length % COLS !== 0 && flyerProducts.length > 0
    ? COLS - (flyerProducts.length % COLS) : 0;

  const toggleSelect = (id: string) => {
    setSelected(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });
    setPreviewUrl(null);
  };

  const generateImage = async (): Promise<string | null> => {
    if (!flyerRef.current) return null;
    setIsGenerating(true);
    setPreviewUrl(null);
    const el = flyerRef.current;
    el.style.transform = 'none';
    try {
      await new Promise(r => setTimeout(r, 900));
      const canvas = await html2canvas(el, {
        width: FLY_W, height: FLY_H, scale: 1,
        windowWidth: FLY_W, windowHeight: FLY_H,
        useCORS: true, allowTaint: true,
        backgroundColor: '#0a0a0a',
        imageTimeout: 15000, logging: false,
      });
      const url = canvas.toDataURL('image/jpeg', 0.95);
      setPreviewUrl(url);
      return url;
    } catch {
      toast.error('Erro ao gerar imagem. Tente novamente.');
      return null;
    } finally {
      el.style.transform = `scale(${scaleRef.current})`;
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
    toast.success('Encarte salvo!');
  };

  const handleWhatsApp = async () => {
    const lines = flyerProducts.map(pr => {
      const from = pr.sellPrice > 0 ? ` (de ${formatCurrency(pr.sellPrice)})` : '';
      return `🔥 *${pr.name}* — ${formatCurrency(pr.promoPrice ?? 0)}${from}`;
    });
    const text = [
      `🎉 *PROMOÇÕES ${(settings?.name || 'GELADÃO SUL').toUpperCase()}* 🎉`,
      '', ...lines, '',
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
          Ative promoções nos produtos para gerar o encarte.
        </p>
        <Button variant="outline" onClick={() => navigate('/produtos')}>
          <ChevronLeft className="h-4 w-4 mr-1" /> Ir para Produtos
        </Button>
      </div>
    );
  }

  const phone     = settings?.phone    || '(85) 98865-6900';
  const storeName = (settings?.name    || 'Geladão Sul').toUpperCase();
  const tagline   = (settings?.subtitle || 'PEDIU, CHEGOU GELADA!').toUpperCase();

  return (
    <div className="space-y-4 -m-3 sm:-m-4 md:-m-6 p-4 sm:p-5">

      {/* Toolbar */}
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

        {/* ══ PREVIEW ══ */}
        <div>
          <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-2">
            Preview · Portrait 1080×1600 — {flyerProducts.length} produto{flyerProducts.length !== 1 ? 's' : ''} · {numRows} linha{numRows !== 1 ? 's' : ''}
          </p>

          <div ref={wrapperRef} style={{ width: '100%' }}>
            <div style={{
              width: '100%',
              height: Math.round(FLY_H * scale),
              position: 'relative', overflow: 'hidden',
              borderRadius: 10,
              boxShadow: '0 4px 32px rgba(0,0,0,0.5)',
            }}>

              {/* ════ ENCARTE REAL 2160×3200 ════ */}
              <div
                ref={flyerRef}
                style={{
                  width: FLY_W, height: FLY_H,
                  transform: `scale(${scale})`,
                  transformOrigin: 'top left',
                  position: 'absolute', top: 0, left: 0,
                  display: 'flex', flexDirection: 'column',
                  background: '#0a0a0a',
                  fontFamily: '"Arial Black", "Arial", "Helvetica Neue", Helvetica, sans-serif',
                  overflow: 'hidden',
                }}
              >

                {/* ── BLOCO 1 — Identidade ── */}
                <div style={{
                  flexShrink: 0, background: '#0a0a0a',
                  display: 'flex', alignItems: 'stretch',
                  borderBottom: `${p(2)}px solid #1f1f1f`,
                  position: 'relative', overflow: 'hidden',
                }}>
                  <div style={{
                    position: 'absolute', inset: 0, pointerEvents: 'none',
                    background: 'radial-gradient(ellipse at 60% 50%, rgba(255,255,255,0.04) 0%, transparent 70%)',
                  }} />

                  {/* Logo + nome */}
                  <div style={{
                    padding: `${p(18)}px ${p(22)}px`,
                    display: 'flex', flexDirection: 'column',
                    alignItems: 'center', justifyContent: 'center',
                    gap: p(8), flexShrink: 0, minWidth: p(210),
                    borderRight: `${p(1)}px solid rgba(255,255,255,0.07)`,
                  }}>
                    <div style={{
                      padding: p(4),
                      background: 'linear-gradient(135deg, #dc2626 0%, #7f1d1d 50%, #dc2626 100%)',
                      borderRadius: p(12),
                      display: 'inline-flex',
                      boxShadow: `0 ${p(3)}px ${p(12)}px rgba(220,38,38,0.4)`,
                    }}>
                      {settings?.logoUrl ? (
                        <img
                          src={settings.logoUrl} alt="Logo"
                          crossOrigin="anonymous"
                          style={{ width: p(90), height: p(90), objectFit: 'contain', borderRadius: p(8) }}
                          onError={e => { (e.target as HTMLImageElement).style.display = 'none'; }}
                        />
                      ) : (
                        <div style={{ width: p(90), height: p(90), borderRadius: p(8), background: '#1f0000', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: p(46) }}>🍺</div>
                      )}
                    </div>
                    <div style={{ textAlign: 'center' }}>
                      <p style={{ color: '#ffffff', fontSize: p(14), fontWeight: 900, margin: 0, lineHeight: 1, letterSpacing: p(0.5), textTransform: 'uppercase' }}>{storeName}</p>
                      <p style={{ color: '#fbbf24', fontSize: p(9), fontWeight: 800, margin: `${p(3)}px 0 0`, lineHeight: 1, letterSpacing: p(0.3) }}>{tagline}</p>
                    </div>
                  </div>

                  {/* Feature bullets */}
                  <div style={{
                    flex: 1, display: 'flex', flexDirection: 'column',
                    justifyContent: 'center', gap: p(10),
                    padding: `${p(18)}px ${p(20)}px`,
                  }}>
                    {[
                      { icon: '💰', t1: 'PREÇOS BAIXOS', t2: 'TODO DIA!' },
                      { icon: '❄️', t1: 'BEBIDAS SEMPRE', t2: 'GELADAS!' },
                      { icon: '🛒', t1: 'COMPRE ONLINE', t2: 'OU NA LOJA!' },
                    ].map((f, i) => (
                      <div key={i} style={{
                        display: 'flex', alignItems: 'center', gap: p(10),
                        background: 'rgba(255,255,255,0.04)',
                        borderRadius: p(6), padding: `${p(7)}px ${p(12)}px`,
                        border: `${p(1)}px solid rgba(251,191,36,0.15)`,
                      }}>
                        <span style={{ fontSize: p(18), lineHeight: 1, flexShrink: 0 }}>{f.icon}</span>
                        <div>
                          <p style={{ color: '#ffffff', fontSize: p(11), fontWeight: 900, margin: 0, lineHeight: 1.15, textTransform: 'uppercase' }}>{f.t1}</p>
                          <p style={{ color: '#fbbf24', fontSize: p(11), fontWeight: 900, margin: 0, lineHeight: 1.15, textTransform: 'uppercase' }}>{f.t2}</p>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Badge logo decorativo */}
                  <div style={{
                    flexShrink: 0, padding: `${p(18)}px ${p(22)}px`,
                    display: 'flex', flexDirection: 'column',
                    alignItems: 'center', justifyContent: 'center',
                    borderLeft: `${p(1)}px solid rgba(255,255,255,0.07)`,
                    minWidth: p(200),
                  }}>
                    <div style={{
                      width: p(160), height: p(160),
                      background: 'linear-gradient(160deg, #1a1a1a 0%, #0a0a0a 100%)',
                      border: `${p(3)}px solid #fbbf24`,
                      borderRadius: p(16),
                      display: 'flex', flexDirection: 'column',
                      alignItems: 'center', justifyContent: 'center',
                      position: 'relative', overflow: 'hidden',
                      boxShadow: `0 0 ${p(20)}px rgba(251,191,36,0.2)`,
                    }}>
                      <div style={{
                        position: 'absolute', top: 0, left: 0, right: 0, height: p(6),
                        background: 'linear-gradient(90deg, #dc2626, #fbbf24, #dc2626)',
                      }} />
                      <p style={{ color: '#ffffff', fontSize: p(22), fontWeight: 900, margin: 0, lineHeight: 1, letterSpacing: p(0.5) }}>GELADÃO</p>
                      <p style={{ color: '#fbbf24', fontSize: p(30), fontWeight: 900, margin: `${p(2)}px 0 0`, lineHeight: 1, letterSpacing: p(1) }}>SUL</p>
                      <div style={{ width: p(80), height: p(3), background: '#dc2626', margin: `${p(6)}px 0 ${p(4)}px`, borderRadius: p(2) }} />
                      <p style={{ color: 'rgba(255,255,255,0.5)', fontSize: p(7), fontWeight: 700, margin: 0, letterSpacing: p(1), textTransform: 'uppercase' }}>BEBIDAS</p>
                    </div>
                  </div>
                </div>

                {/* ── BLOCO 2 — Banner PROMOÇÕES ── */}
                <div style={{
                  flexShrink: 0, background: '#0a0a0a',
                  display: 'flex', flexDirection: 'column',
                  alignItems: 'center', justifyContent: 'center',
                  padding: `${p(14)}px ${p(20)}px ${p(12)}px`,
                  position: 'relative', overflow: 'hidden',
                  borderBottom: `${p(3)}px solid #fbbf24`,
                }}>
                  {/* halo decorativo */}
                  <div style={{
                    position: 'absolute', left: p(60), right: p(60),
                    top: '50%', transform: 'translateY(-50%)',
                    height: p(70),
                    background: 'linear-gradient(90deg, transparent 0%, rgba(251,191,36,0.15) 20%, rgba(251,191,36,0.22) 50%, rgba(251,191,36,0.15) 80%, transparent 100%)',
                    filter: `blur(${p(10)}px)`,
                    borderRadius: p(50),
                    pointerEvents: 'none',
                  }} />

                  <p style={{
                    color: '#fbbf24', fontSize: p(72), fontWeight: 900,
                    margin: 0, lineHeight: 0.9,
                    letterSpacing: p(2), textTransform: 'uppercase',
                    textShadow: `${p(3)}px ${p(3)}px 0 rgba(0,0,0,0.5), 0 0 ${p(30)}px rgba(251,191,36,0.25)`,
                    position: 'relative',
                  }}>PROMOÇÕES</p>

                  <div style={{
                    background: '#dc2626',
                    padding: `${p(6)}px ${p(36)}px`, marginTop: p(10),
                    position: 'relative',
                    boxShadow: `${p(3)}px ${p(3)}px 0 rgba(0,0,0,0.4)`,
                  }}>
                    <p style={{
                      color: '#ffffff', fontSize: p(28), fontWeight: 900,
                      margin: 0, letterSpacing: p(6), lineHeight: 1,
                      textShadow: `${p(1)}px ${p(1)}px 0 rgba(0,0,0,0.3)`,
                    }}>APROVEITE!</p>
                  </div>
                </div>

                {/* ── GRID ── */}
                <div style={{
                  flex: 1, padding: p(9),
                  display: 'grid',
                  gridTemplateColumns: `repeat(${COLS}, 1fr)`,
                  gridTemplateRows: `repeat(${numRows}, 1fr)`,
                  gap: p(7),
                  alignItems: 'stretch', minHeight: 0,
                  background: '#0a0a0a',
                }}>
                  {flyerProducts.map(prod => (
                    <React.Fragment key={prod.id}>
                      <ProductCard prod={prod} compact={compact} />
                    </React.Fragment>
                  ))}
                  {Array.from({ length: emptyCells }).map((_, i) => (
                    <div key={`ph-${i}`} style={{ visibility: 'hidden' }} />
                  ))}
                </div>

                {/* ── RODAPÉ ── */}
                <div style={{ flexShrink: 0, background: '#0a0a0a', borderTop: `${p(3)}px solid #fbbf24` }}>

                  <div style={{ display: 'flex', alignItems: 'stretch' }}>

                    {/* WhatsApp */}
                    <div style={{
                      flex: 1.2, display: 'flex', alignItems: 'center', gap: p(12),
                      padding: `${p(12)}px ${p(16)}px`,
                      borderRight: `${p(1)}px solid rgba(255,255,255,0.07)`,
                    }}>
                      <div style={{
                        width: p(46), height: p(46), borderRadius: '50%', flexShrink: 0,
                        background: '#25d366', display: 'flex', alignItems: 'center', justifyContent: 'center',
                        fontSize: p(26), boxShadow: `0 ${p(2)}px ${p(10)}px rgba(37,211,102,0.4)`,
                      }}>📱</div>
                      <div>
                        <p style={{ color: 'rgba(255,255,255,0.45)', fontSize: p(7.5), fontWeight: 700, margin: 0, textTransform: 'uppercase', letterSpacing: p(1) }}>
                          Faça seu pedido pelo
                        </p>
                        <p style={{ color: '#25d366', fontSize: p(10.5), fontWeight: 900, margin: `${p(1)}px 0`, lineHeight: 1.1, textTransform: 'uppercase' }}>
                          WHATSAPP
                        </p>
                        <p style={{ color: '#ffffff', fontSize: p(14), fontWeight: 900, margin: 0, lineHeight: 1, letterSpacing: p(0.3) }}>
                          {phone}
                        </p>
                      </div>
                    </div>

                    {/* 3 ícones */}
                    <div style={{
                      flex: 1.5, display: 'flex', alignItems: 'center', justifyContent: 'space-around',
                      padding: `${p(10)}px ${p(12)}px`, gap: p(6),
                      borderRight: `${p(1)}px solid rgba(255,255,255,0.07)`,
                    }}>
                      {[
                        { icon: '❄️', t1: 'BEBIDAS SEMPRE', t2: 'GELADAS!' },
                        { icon: '🛒', t1: 'COMPRE ONLINE', t2: 'OU NA LOJA!' },
                        { icon: '🔒', t1: 'COMPRA SEGURA', t2: 'E CONFIÁVEL!' },
                      ].map((f, i) => (
                        <div key={i} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: p(4), flex: 1 }}>
                          <div style={{
                            width: p(34), height: p(34), borderRadius: '50%',
                            background: '#1a1a1a', border: `${p(2)}px solid #fbbf24`,
                            display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: p(18),
                          }}>{f.icon}</div>
                          <div style={{ textAlign: 'center' }}>
                            <p style={{ color: '#ffffff', fontSize: p(7), fontWeight: 800, margin: 0, lineHeight: 1.2, textTransform: 'uppercase' }}>{f.t1}</p>
                            <p style={{ color: '#fbbf24', fontSize: p(7), fontWeight: 800, margin: 0, lineHeight: 1.2, textTransform: 'uppercase' }}>{f.t2}</p>
                          </div>
                        </div>
                      ))}
                    </div>

                    {/* Entrega — vermelho */}
                    <div style={{
                      flexShrink: 0, background: '#dc2626',
                      display: 'flex', flexDirection: 'column',
                      alignItems: 'center', justifyContent: 'center',
                      gap: p(4), padding: `${p(12)}px ${p(18)}px`,
                      minWidth: p(170),
                    }}>
                      <span style={{ fontSize: p(32), lineHeight: 1 }}>🏍️</span>
                      <div style={{ textAlign: 'center' }}>
                        <p style={{ color: '#ffffff', fontSize: p(10), fontWeight: 900, margin: 0, lineHeight: 1.2, textTransform: 'uppercase' }}>ENTREGA</p>
                        <p style={{ color: '#ffffff', fontSize: p(10), fontWeight: 900, margin: 0, lineHeight: 1.2, textTransform: 'uppercase' }}>RÁPIDA E</p>
                        <p style={{ color: '#fbbf24', fontSize: p(10), fontWeight: 900, margin: 0, lineHeight: 1.2, textTransform: 'uppercase' }}>GELADA!</p>
                      </div>
                    </div>
                  </div>

                  {/* Disclaimer */}
                  <div style={{ padding: `${p(5)}px ${p(14)}px ${p(6)}px`, borderTop: `${p(1)}px solid rgba(255,255,255,0.05)` }}>
                    <p style={{ color: 'rgba(255,255,255,0.25)', fontSize: p(5.5), margin: 0, textAlign: 'center', lineHeight: 1.4 }}>
                      *Ofertas válidas enquanto durarem os estoques. Imagens meramente ilustrativas. Beba com moderação. Proibida a venda de bebidas alcoólicas para menores de 18 anos.
                    </p>
                  </div>
                </div>

              </div>{/* fim flyerRef */}
            </div>
          </div>{/* fim wrapperRef */}
        </div>

        {/* ── PAINEL DIREITO ── */}
        <div className="space-y-4">

          {previewUrl ? (
            <div>
              <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-2">JPG Gerado</p>
              <img src={previewUrl} alt="Encarte" className="w-full rounded-2xl shadow-lg border border-gray-200" />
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
              <p className="text-sm font-semibold text-center px-4">Gera JPG portrait (2160×3200 px)</p>
              <Button size="sm" onClick={generateImage} disabled={isGenerating}>
                {isGenerating ? 'Gerando...' : 'Gerar Agora'}
              </Button>
            </div>
          )}

          {/* Seleção de produtos */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Produtos no Encarte</p>
              <p className="text-[10px] text-red-600 font-bold">{flyerProducts.length} selecionados</p>
            </div>
            {emptyCells > 0 && (
              <p className="text-[10px] text-amber-500 font-semibold mb-2 bg-amber-50 rounded-lg px-2 py-1">
                💡 Selecione múltiplos de {COLS} para preencher todas as colunas (5, 10, 15…).
              </p>
            )}
            <div className="space-y-1.5 max-h-[520px] overflow-y-auto pr-1">
              {allPromo.map(prod => {
                const isChecked = selected.has(prod.id);
                return (
                  <div
                    key={prod.id}
                    onClick={() => toggleSelect(prod.id)}
                    className={`flex items-center gap-2 px-3 py-2 rounded-xl transition-all cursor-pointer select-none ${
                      isChecked ? 'bg-red-50 ring-1 ring-red-200 hover:bg-red-100' : 'opacity-45 hover:opacity-70 hover:bg-gray-50'
                    }`}
                  >
                    <div className={`w-5 h-5 rounded-md border-2 flex items-center justify-center shrink-0 transition-colors ${isChecked ? 'bg-red-600 border-red-600' : 'border-gray-300 bg-white'}`}>
                      {isChecked && <Check className="h-3 w-3 text-white" />}
                    </div>
                    {prod.imageUrl ? (
                      <img src={prod.imageUrl} alt={prod.name} className="w-9 h-9 rounded-lg shrink-0 bg-gray-50" style={{ objectFit: 'contain', padding: 2 }}
                        onError={e => { (e.target as HTMLImageElement).style.display = 'none'; }} />
                    ) : (
                      <div className="w-9 h-9 rounded-lg bg-red-50 flex items-center justify-center text-lg shrink-0">🥤</div>
                    )}
                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-semibold text-gray-800 truncate">{prod.name}</p>
                      {prod.sellPrice > 0 && <p className="text-[10px] text-gray-400 line-through">{formatCurrency(prod.sellPrice)}</p>}
                    </div>
                    <p className="text-sm font-black text-red-600 shrink-0 tabular-nums">{formatCurrency(prod.promoPrice ?? 0)}</p>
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
