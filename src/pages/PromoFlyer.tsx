import React, { useState, useRef, useCallback, useLayoutEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { getProducts, getCompanySettings } from '@/store/data';
import { useDataSync } from '@/hooks/useDataSync';
import { formatCurrency } from '@/lib/utils';
import { ChevronLeft, Download, MessageCircle, RefreshCw, Check } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
// @ts-ignore
import html2canvas from 'html2canvas';

// Dimensoes: portrait 2160x3200 (1080x1600 @ 2x)
const FLY_W = 2160;
const FLY_H = 3200;
const COLS  = 5;
const p = (n: number) => Math.round(n * 2);

// Alturas fixas aproximadas dos blocos de cabecalho e rodape (px na resolucao 2160x3200)
const HEADER_H = 594; // bloco1 (~321) + bloco2 (~273)
const FOOTER_H = 156; // borda + conteudo + disclaimer

// Trunca em JS (nunca depende de -webkit-line-clamp, que o html2canvas
// renderiza de forma inconsistente — cortava letras no meio da linha em vez
// de truncar limpo). maxLines aproxima quantos caracteres cabem no espaço
// disponivel dado o tamanho de fonte e a largura util do card.
function truncateName(name: string, usableW: number, fontSize: number, maxLines: number): string {
  const upper = (name || '').toUpperCase().trim();
  const avgCharW = fontSize * 0.60; // aproximacao para Arial Black maiusculo em negrito
  const maxChars = Math.max(6, Math.floor((usableW / avgCharW) * maxLines));
  if (upper.length <= maxChars) return upper;
  return upper.slice(0, maxChars - 1).trimEnd() + '…';
}

// CARD — todos os tamanhos proporcionais a altura real do card
function ProductCard({ prod, cardH, cardW }: { prod: any; cardH: number; cardW: number }) {
  const [imgOk, setImgOk] = useState(true);
  const price   = prod.promoPrice ?? 0;
  const intPart = Math.floor(price).toString();
  const cents   = Math.round((price % 1) * 100).toString().padStart(2, '0');

  const bH  = Math.round(cardH * 0.062);               // badge row
  const imgH = Math.round(cardH * 0.52);               // area da imagem
  const ns  = Math.max(18, Math.round(cardH * 0.027)); // nome
  const ps  = Math.max(44, Math.round(cardH * 0.115)); // preco inteiro (grande)
  const cs  = Math.max(14, Math.round(cardH * 0.036)); // R$ e centavos
  const dos = Math.max(12, Math.round(cardH * 0.016)); // DE:
  const pos = Math.max(10, Math.round(cardH * 0.013)); // POR:
  const cas = Math.max( 9, Math.round(cardH * 0.011)); // CADA
  const pad = Math.round(cardH * 0.024);               // padding info vertical

  const nameUsableW  = cardW * 0.86;
  const displayName  = truncateName(prod.name, nameUsableW, ns, 2);
  const placeholderNs = Math.round(imgH * 0.075);
  const placeholderName = truncateName(prod.name, cardW * 0.72, placeholderNs, 2);
  const nameBoxH = Math.round(ns * 1.24 * 2); // altura fixa = 2 linhas, nunca espreme o preco embaixo

  return (
    <div style={{
      background: '#ffffff',
      borderRadius: p(7),
      border: `${p(1.5)}px solid #e5e7eb`,
      borderTop: `${p(4)}px solid #fbbf24`,
      display: 'flex', flexDirection: 'column',
      height: '100%', overflow: 'hidden',
    }}>
      {/* Badges */}
      <div style={{
        height: bH, flexShrink: 0,
        display: 'flex', alignItems: 'center', gap: Math.round(bH * 0.22),
        padding: `0 ${Math.round(bH * 0.28)}px`,
      }}>
        {prod.code != null && (
          <span style={{
            background: '#111', color: '#fff',
            fontSize: Math.round(bH * 0.38), fontWeight: 900, lineHeight: 1,
            padding: `${Math.round(bH * 0.14)}px ${Math.round(bH * 0.24)}px`,
            borderRadius: p(20), flexShrink: 0,
          }}>#{prod.code}</span>
        )}
        <span style={{
          background: '#dc2626', color: '#fff',
          fontSize: Math.round(bH * 0.38), fontWeight: 900, lineHeight: 1,
          padding: `${Math.round(bH * 0.14)}px ${Math.round(bH * 0.30)}px`,
          borderRadius: p(20), flexShrink: 0,
        }}>PROMO&#199;&#195;O</span>
      </div>

      {/* Imagem */}
      <div style={{
        height: imgH, flexShrink: 0, background: '#fff',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        padding: `${Math.round(imgH * 0.05)}px ${p(8)}px`, overflow: 'hidden',
        borderTop: `${p(1)}px solid #f3f4f6`,
        borderBottom: `${p(1)}px solid #f3f4f6`,
      }}>
        {prod.imageUrl && imgOk ? (
          <img src={prod.imageUrl} alt={prod.name} crossOrigin="anonymous"
            onError={() => setImgOk(false)}
            style={{ maxWidth: '90%', maxHeight: '90%', objectFit: 'contain' }} />
        ) : (
          <div style={{
            width: '78%', height: '78%',
            background: 'linear-gradient(135deg, #fef3c7 0%, #fde68a 100%)',
            borderRadius: p(10),
            display: 'flex', flexDirection: 'column',
            alignItems: 'center', justifyContent: 'center', gap: Math.round(imgH * 0.05),
          }}>
            <span style={{ fontSize: Math.round(imgH * 0.16), lineHeight: 1 }}>&#127866;</span>
            <p style={{
              color: '#92400e', fontSize: placeholderNs, fontWeight: 800,
              margin: 0, textAlign: 'center', lineHeight: 1.24, textTransform: 'uppercase',
              padding: `0 ${Math.round(imgH * 0.08)}px`,
              height: Math.round(placeholderNs * 1.24 * 2), overflow: 'hidden',
            }}>{placeholderName}</p>
          </div>
        )}
      </div>

      {/* Info */}
      <div style={{
        flex: 1, padding: `${pad}px ${Math.round(pad * 1.1)}px`,
        display: 'flex', flexDirection: 'column',
        minHeight: 0, overflow: 'hidden',
      }}>
        {/* Nome: altura fixa (2 linhas) — nunca disputa espaço com o preço,
            e o texto já vem truncado em JS (nunca corta letra no meio). */}
        <div style={{ height: nameBoxH, overflow: 'hidden', flexShrink: 0 }}>
          <p style={{
            color: '#111', fontSize: ns, fontWeight: 800, margin: 0, lineHeight: 1.24,
            textTransform: 'uppercase',
          }}>{displayName}</p>
        </div>

        <div style={{ marginTop: 'auto' }}>
          <p style={{ color: '#dc2626', fontSize: dos, fontWeight: 700, margin: `0 0 ${Math.round(cardH * 0.005)}px`, lineHeight: 1, textDecoration: prod.sellPrice > 0 ? 'line-through' : 'none' }}>
            {prod.sellPrice > 0 ? `DE: R$ ${prod.sellPrice.toFixed(2).replace('.', ',')}` : ' '}
          </p>
          <p style={{ color: '#6b7280', fontSize: pos, fontWeight: 700, margin: `0 0 ${Math.round(cardH * 0.004)}px`, lineHeight: 1 }}>POR:</p>
          <div style={{ display: 'flex', alignItems: 'baseline' }}>
            <span style={{ color: '#111', fontSize: cs, fontWeight: 900, lineHeight: 1 }}>R$</span>
            <span style={{ color: '#111', fontSize: ps, fontWeight: 900, lineHeight: 1, letterSpacing: '-0.01em', margin: `0 ${p(2)}px` }}>{intPart}</span>
            <span style={{ color: '#111', fontSize: cs, fontWeight: 900, lineHeight: 1 }}>,{cents}</span>
          </div>
          <p style={{ color: '#9ca3af', fontSize: cas, fontWeight: 700, margin: `${Math.round(cardH * 0.006)}px 0 0`, lineHeight: 1 }}>CADA</p>
        </div>
      </div>
    </div>
  );
}

// PAGINA
export default function PromoFlyer() {
  const navigate = useNavigate();
  const wrapperRef  = useRef<HTMLDivElement>(null);
  const flyerRef    = useRef<HTMLDivElement>(null);
  const scaleRef    = useRef(1);

  const [scale,        setScale]        = useState(0);
  const [isGenerating, setIsGenerating] = useState(false);
  const [previewUrl,   setPreviewUrl]   = useState<string | null>(null);
  const [products,     setProducts]     = useState(getProducts());
  const [settings,     setSettings]     = useState(getCompanySettings());
  // null = auto-seleciona os primeiros 10; Set = selecao explicita do usuario
  const [selected, setSelected]         = useState<Set<string> | null>(null);

  // Scale pelo menor entre: caber na largura OU 70% da altura visivel
  useLayoutEffect(() => {
    if (!wrapperRef.current) return;
    const update = () => {
      if (!wrapperRef.current) return;
      const w  = wrapperRef.current.offsetWidth;
      const mh = Math.round(window.innerHeight * 0.70);
      const s  = Math.min(w / FLY_W, mh / FLY_H);
      scaleRef.current = s;
      setScale(s);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(wrapperRef.current);
    window.addEventListener('resize', update);
    return () => { ro.disconnect(); window.removeEventListener('resize', update); };
  }, []);

  useDataSync(['productsUpdated', 'settingsUpdated'], useCallback(() => {
    setProducts(getProducts());
    setSettings(getCompanySettings());
    setPreviewUrl(null);
  }, []));

  const allPromo      = products.filter(pr => pr.promoActive && (pr.promoPrice ?? 0) > 0);
  const activeSelection = selected ?? new Set(allPromo.slice(0, 10).map(pr => pr.id));
  const flyerProducts   = allPromo.filter(pr => activeSelection.has(pr.id));
  const numRows         = Math.max(1, Math.ceil(flyerProducts.length / COLS));
  const emptyCells      = flyerProducts.length % COLS !== 0 && flyerProducts.length > 0
    ? COLS - (flyerProducts.length % COLS) : 0;

  // Altura real de cada card (proporcional ao espaco disponivel)
  const GRID_PAD = p(9);
  const GRID_GAP = p(7);
  const availForGrid = FLY_H - HEADER_H - FOOTER_H;
  const cardH = Math.max(400, Math.floor(
    (availForGrid - 2 * GRID_PAD - Math.max(0, numRows - 1) * GRID_GAP) / numRows
  ));
  const cardW = Math.floor(
    (FLY_W - 2 * GRID_PAD - (COLS - 1) * GRID_GAP) / COLS
  );

  const toggleSelect = (id: string) => {
    setSelected(prev => {
      const base = prev ?? new Set(allPromo.slice(0, 10).map(pr => pr.id));
      const n = new Set(base);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });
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
    a.href = url; a.download = `encarte-${new Date().toISOString().slice(0, 10)}.jpg`; a.click();
    toast.success('Encarte salvo!');
  };

  const handleWhatsApp = async () => {
    const lines = flyerProducts.map(pr => {
      const from = pr.sellPrice > 0 ? ` (de ${formatCurrency(pr.sellPrice)})` : '';
      return `🔥 *${pr.name}* — ${formatCurrency(pr.promoPrice ?? 0)}${from}`;
    });
    const text = [`🎉 *PROMOÇÕES ${(settings?.name || 'GELADÃO SUL').toUpperCase()}* 🎉`, '', ...lines, '',
      `📞 ${settings?.phone || '(85) 98865-6900'}`, '⚡ Válido hoje · Enquanto durar o estoque'].join('\n');
    if (navigator.share) {
      try {
        const imgUrl = previewUrl || await generateImage();
        if (imgUrl) {
          const blob = await fetch(imgUrl).then(r => r.blob());
          await navigator.share({ files: [new File([blob], 'encarte.jpg', { type: 'image/jpeg' })], title: 'Promoções', text });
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
        <p className="text-gray-400 text-sm text-center max-w-xs">Ative promoções nos produtos para gerar o encarte.</p>
        <Button variant="outline" onClick={() => navigate('/produtos')}><ChevronLeft className="h-4 w-4 mr-1" /> Ir para Produtos</Button>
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

        {/* PREVIEW */}
        <div className="min-w-0 overflow-hidden">
          <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-2">
            Preview &middot; Portrait 1080&times;1600 &mdash; {flyerProducts.length} produto{flyerProducts.length !== 1 ? 's' : ''} &middot; {numRows} linha{numRows !== 1 ? 's' : ''}
          </p>
          <div ref={wrapperRef} style={{ width: '100%', overflow: 'hidden' }}>
            <div style={{
              width: '100%',
              height: scale > 0 ? Math.round(FLY_H * scale) : 0,
              position: 'relative', overflow: 'hidden',
              borderRadius: scale > 0 ? 10 : 0,
              boxShadow: scale > 0 ? '0 4px 32px rgba(0,0,0,0.45)' : 'none',
            }}>
              {/* ENCARTE REAL 2160x3200 */}
              <div
                ref={flyerRef}
                style={{
                  width: FLY_W, height: FLY_H,
                  transform: `scale(${scale})`,
                  transformOrigin: 'top left',
                  position: 'absolute', top: 0, left: 0,
                  display: 'flex', flexDirection: 'column',
                  background: '#0a0a0a',
                  fontFamily: '"Arial Black", Arial, "Helvetica Neue", Helvetica, sans-serif',
                  overflow: 'hidden',
                }}
              >

                {/* CABECALHO BLOCO 1 */}
                <div style={{
                  flexShrink: 0, background: '#0a0a0a',
                  display: 'flex', alignItems: 'stretch',
                  borderBottom: `${p(2)}px solid #1a1a1a`,
                  position: 'relative', overflow: 'hidden',
                }}>
                  <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none',
                    background: 'radial-gradient(ellipse at 65% 50%, rgba(255,255,255,0.03) 0%, transparent 65%)' }} />

                  {/* Logo + nome */}
                  <div style={{
                    padding: `${p(16)}px ${p(20)}px`,
                    display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
                    gap: p(8), flexShrink: 0, minWidth: p(200),
                    borderRight: `${p(1)}px solid rgba(255,255,255,0.06)`,
                  }}>
                    <div style={{
                      padding: p(5),
                      background: 'linear-gradient(135deg, #dc2626 0%, #7f1d1d 50%, #dc2626 100%)',
                      borderRadius: p(14),
                      boxShadow: `0 ${p(4)}px ${p(14)}px rgba(220,38,38,0.45)`,
                    }}>
                      {settings?.logoUrl ? (
                        <img src={settings.logoUrl} alt="Logo" crossOrigin="anonymous"
                          style={{ width: p(86), height: p(86), objectFit: 'contain', borderRadius: p(8) }}
                          onError={e => { (e.target as HTMLImageElement).style.display = 'none'; }} />
                      ) : (
                        <div style={{ width: p(86), height: p(86), borderRadius: p(8), background: '#1f0000',
                          display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: p(44) }}>&#127866;</div>
                      )}
                    </div>
                    <div style={{ textAlign: 'center' }}>
                      <p style={{ color: '#fff', fontSize: p(13), fontWeight: 900, margin: 0, lineHeight: 1, textTransform: 'uppercase', letterSpacing: p(0.4) }}>{storeName}</p>
                      <p style={{ color: '#fbbf24', fontSize: p(8.5), fontWeight: 800, margin: `${p(3)}px 0 0`, lineHeight: 1, letterSpacing: p(0.3) }}>{tagline}</p>
                    </div>
                  </div>

                  {/* Feature bullets */}
                  <div style={{
                    flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: p(9),
                    padding: `${p(16)}px ${p(18)}px`,
                  }}>
                    {[
                      { icon: '&#128176;', t1: 'PREÇOS BAIXOS', t2: 'TODO DIA!' },
                      { icon: '&#10052;&#65039;', t1: 'BEBIDAS SEMPRE', t2: 'GELADAS!' },
                      { icon: '&#128722;', t1: 'COMPRE ONLINE', t2: 'OU NA LOJA!' },
                    ].map((f, i) => (
                      <div key={i} style={{
                        display: 'flex', alignItems: 'center', gap: p(9),
                        background: 'rgba(255,255,255,0.04)', borderRadius: p(6),
                        padding: `${p(7)}px ${p(11)}px`,
                        border: `${p(1)}px solid rgba(251,191,36,0.15)`,
                      }}>
                        <span style={{ fontSize: p(17), lineHeight: 1, flexShrink: 0 }} dangerouslySetInnerHTML={{ __html: f.icon }} />
                        <div>
                          <p style={{ color: '#fff', fontSize: p(10.5), fontWeight: 900, margin: 0, lineHeight: 1.15, textTransform: 'uppercase' }}>{f.t1}</p>
                          <p style={{ color: '#fbbf24', fontSize: p(10.5), fontWeight: 900, margin: 0, lineHeight: 1.15, textTransform: 'uppercase' }}>{f.t2}</p>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Badge decorativo */}
                  <div style={{
                    flexShrink: 0, padding: `${p(14)}px ${p(18)}px`,
                    display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
                    borderLeft: `${p(1)}px solid rgba(255,255,255,0.06)`,
                    minWidth: p(190),
                    background: 'radial-gradient(ellipse at center, #1a0000 0%, #0a0a0a 100%)',
                    gap: p(6),
                  }}>
                    <div style={{ fontSize: p(52), lineHeight: 1, textAlign: 'center' }}>&#127866;&#127866;</div>
                    <div style={{ fontSize: p(52), lineHeight: 1, textAlign: 'center', marginTop: -p(8) }}>&#129514;</div>
                    <div style={{
                      background: 'linear-gradient(135deg, #dc2626, #7f1d1d)',
                      borderRadius: p(6), padding: `${p(4)}px ${p(12)}px`,
                      border: `${p(2)}px solid #fbbf24`,
                      boxShadow: `0 0 ${p(10)}px rgba(220,38,38,0.4)`,
                    }}>
                      <p style={{ color: '#fff', fontSize: p(10), fontWeight: 900, margin: 0, lineHeight: 1, textTransform: 'uppercase', letterSpacing: p(0.3) }}>GELAD&#195;O SUL</p>
                      <p style={{ color: '#fbbf24', fontSize: p(7), fontWeight: 700, margin: `${p(2)}px 0 0`, lineHeight: 1, textAlign: 'center' }}>PEDIU, CHEGOU GELADA!</p>
                    </div>
                  </div>
                </div>

                {/* CABECALHO BLOCO 2 — Banner PROMOCOES */}
                <div style={{
                  flexShrink: 0, background: '#0a0a0a',
                  display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
                  padding: `${p(12)}px ${p(20)}px ${p(10)}px`,
                  position: 'relative', overflow: 'hidden',
                  borderBottom: `${p(3)}px solid #fbbf24`,
                }}>
                  <div style={{
                    position: 'absolute', left: p(80), right: p(80), top: '50%',
                    transform: 'translateY(-50%)',
                    height: p(64),
                    background: 'linear-gradient(90deg, transparent, rgba(251,191,36,0.18) 30%, rgba(251,191,36,0.26) 50%, rgba(251,191,36,0.18) 70%, transparent)',
                    filter: `blur(${p(12)}px)`, borderRadius: p(50), pointerEvents: 'none',
                  }} />
                  <p style={{
                    color: '#fbbf24', fontSize: p(80), fontWeight: 900, margin: 0, lineHeight: 0.88,
                    letterSpacing: p(1.5), textTransform: 'uppercase', position: 'relative',
                    textShadow: `${p(3)}px ${p(3)}px 0 rgba(0,0,0,0.6), 0 0 ${p(28)}px rgba(251,191,36,0.22)`,
                  }}>PROMO&#199;&#213;ES</p>
                  <div style={{
                    background: '#dc2626', marginTop: p(8),
                    padding: `${p(5)}px ${p(34)}px`,
                    boxShadow: `${p(3)}px ${p(3)}px 0 rgba(0,0,0,0.45)`,
                  }}>
                    <p style={{
                      color: '#fff', fontSize: p(26), fontWeight: 900, margin: 0,
                      letterSpacing: p(6), lineHeight: 1,
                      textShadow: `${p(1)}px ${p(1)}px 0 rgba(0,0,0,0.3)`,
                    }}>APROVEITE!</p>
                  </div>
                </div>

                {/* GRID */}
                <div style={{
                  flex: 1, padding: GRID_PAD,
                  display: 'grid',
                  gridTemplateColumns: `repeat(${COLS}, 1fr)`,
                  gridTemplateRows: `repeat(${numRows}, 1fr)`,
                  gap: GRID_GAP,
                  background: '#0a0a0a',
                  alignItems: 'stretch', minHeight: 0,
                }}>
                  {flyerProducts.map(prod => (
                    <React.Fragment key={prod.id}>
                      <ProductCard prod={prod} cardH={cardH} cardW={cardW} />
                    </React.Fragment>
                  ))}
                  {Array.from({ length: emptyCells }).map((_, i) => (
                    <div key={`ph-${i}`} style={{ visibility: 'hidden' }} />
                  ))}
                </div>

                {/* RODAPE */}
                <div style={{ flexShrink: 0, background: '#0a0a0a', borderTop: `${p(3)}px solid #fbbf24` }}>
                  <div style={{ display: 'flex', alignItems: 'stretch' }}>

                    {/* WhatsApp */}
                    <div style={{
                      flex: 1.2, display: 'flex', alignItems: 'center', gap: p(11),
                      padding: `${p(11)}px ${p(14)}px`,
                      borderRight: `${p(1)}px solid rgba(255,255,255,0.06)`,
                    }}>
                      <div style={{
                        width: p(44), height: p(44), borderRadius: '50%', flexShrink: 0,
                        background: '#25d366', display: 'flex', alignItems: 'center', justifyContent: 'center',
                        fontSize: p(24), boxShadow: `0 ${p(2)}px ${p(10)}px rgba(37,211,102,0.4)`,
                      }}>&#128241;</div>
                      <div>
                        <p style={{ color: 'rgba(255,255,255,0.4)', fontSize: p(7), fontWeight: 700, margin: 0, textTransform: 'uppercase', letterSpacing: p(1) }}>Fa&#231;a seu pedido pelo</p>
                        <p style={{ color: '#25d366', fontSize: p(10), fontWeight: 900, margin: `${p(1)}px 0`, lineHeight: 1.1, textTransform: 'uppercase' }}>WHATSAPP</p>
                        <p style={{ color: '#fff', fontSize: p(13.5), fontWeight: 900, margin: 0, lineHeight: 1, letterSpacing: p(0.2) }}>{phone}</p>
                      </div>
                    </div>

                    {/* 3 icones */}
                    <div style={{
                      flex: 1.5, display: 'flex', alignItems: 'center', justifyContent: 'space-around',
                      padding: `${p(9)}px ${p(10)}px`, gap: p(5),
                      borderRight: `${p(1)}px solid rgba(255,255,255,0.06)`,
                    }}>
                      {[
                        { icon: '&#10052;&#65039;', t1: 'BEBIDAS SEMPRE', t2: 'GELADAS!' },
                        { icon: '&#128722;', t1: 'COMPRE ONLINE', t2: 'OU NA LOJA!' },
                        { icon: '&#128274;', t1: 'COMPRA SEGURA', t2: 'E CONFIÁVEL!' },
                      ].map((f, i) => (
                        <div key={i} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: p(4), flex: 1 }}>
                          <div style={{
                            width: p(32), height: p(32), borderRadius: '50%',
                            background: '#1a1a1a', border: `${p(2)}px solid #fbbf24`,
                            display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: p(17),
                          }} dangerouslySetInnerHTML={{ __html: f.icon }} />
                          <div style={{ textAlign: 'center' }}>
                            <p style={{ color: '#fff', fontSize: p(6.5), fontWeight: 800, margin: 0, lineHeight: 1.2, textTransform: 'uppercase' }}>{f.t1}</p>
                            <p style={{ color: '#fbbf24', fontSize: p(6.5), fontWeight: 800, margin: 0, lineHeight: 1.2, textTransform: 'uppercase' }}>{f.t2}</p>
                          </div>
                        </div>
                      ))}
                    </div>

                    {/* Entrega */}
                    <div style={{
                      flexShrink: 0, background: '#dc2626',
                      display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
                      gap: p(3), padding: `${p(10)}px ${p(16)}px`,
                      minWidth: p(160),
                    }}>
                      <span style={{ fontSize: p(30), lineHeight: 1 }}>&#128693;&#65039;</span>
                      <div style={{ textAlign: 'center' }}>
                        <p style={{ color: '#fff', fontSize: p(9.5), fontWeight: 900, margin: 0, lineHeight: 1.2, textTransform: 'uppercase' }}>ENTREGA</p>
                        <p style={{ color: '#fff', fontSize: p(9.5), fontWeight: 900, margin: 0, lineHeight: 1.2, textTransform: 'uppercase' }}>R&#193;PIDA E</p>
                        <p style={{ color: '#fbbf24', fontSize: p(9.5), fontWeight: 900, margin: 0, lineHeight: 1.2, textTransform: 'uppercase' }}>GELADA!</p>
                      </div>
                    </div>
                  </div>

                  {/* Disclaimer */}
                  <div style={{ padding: `${p(4)}px ${p(14)}px ${p(5)}px`, borderTop: `${p(1)}px solid rgba(255,255,255,0.05)` }}>
                    <p style={{ color: 'rgba(255,255,255,0.22)', fontSize: p(5.5), margin: 0, textAlign: 'center', lineHeight: 1.4 }}>
                      *Ofertas v&#225;lidas enquanto durarem os estoques. Imagens meramente ilustrativas. Beba com modera&#231;&#227;o. Proibida a venda de bebidas alco&#243;licas para menores de 18 anos.
                    </p>
                  </div>
                </div>

              </div>{/* fim flyerRef */}
            </div>
          </div>{/* fim wrapperRef */}
        </div>

        {/* PAINEL DIREITO */}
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
              <p className="text-sm font-semibold text-center px-4">Gera JPG portrait (2160&#xD7;3200 px)</p>
              <Button size="sm" onClick={generateImage} disabled={isGenerating}>
                {isGenerating ? 'Gerando...' : 'Gerar Agora'}
              </Button>
            </div>
          )}

          {/* Selecao */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Produtos no Encarte</p>
              <p className="text-[10px] text-red-600 font-bold">{flyerProducts.length} selecionados</p>
            </div>
            {emptyCells > 0 && (
              <p className="text-[10px] text-amber-500 font-semibold mb-2 bg-amber-50 rounded-lg px-2 py-1">
                &#128161; Selecione m&#250;ltiplos de {COLS} (5, 10, 15&#8230;) para preencher todas as colunas.
              </p>
            )}
            <div className="space-y-1.5 max-h-[520px] overflow-y-auto pr-1">
              {allPromo.map(prod => {
                const isChecked = activeSelection.has(prod.id);
                return (
                  <div key={prod.id} onClick={() => toggleSelect(prod.id)}
                    className={`flex items-center gap-2 px-3 py-2 rounded-xl transition-all cursor-pointer select-none ${
                      isChecked ? 'bg-red-50 ring-1 ring-red-200 hover:bg-red-100' : 'opacity-45 hover:opacity-70 hover:bg-gray-50'
                    }`}>
                    <div className={`w-5 h-5 rounded-md border-2 flex items-center justify-center shrink-0 transition-colors ${isChecked ? 'bg-red-600 border-red-600' : 'border-gray-300 bg-white'}`}>
                      {isChecked && <Check className="h-3 w-3 text-white" />}
                    </div>
                    {prod.imageUrl ? (
                      <img src={prod.imageUrl} alt={prod.name} className="w-9 h-9 rounded-lg shrink-0 bg-gray-50"
                        style={{ objectFit: 'contain', padding: 2 }}
                        onError={e => { (e.target as HTMLImageElement).style.display = 'none'; }} />
                    ) : (
                      <div className="w-9 h-9 rounded-lg bg-red-50 flex items-center justify-center text-lg shrink-0">&#127870;</div>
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
