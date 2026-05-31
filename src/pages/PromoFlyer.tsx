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

// ─── Dimensões A4 Paisagem 300 dpi ───────────────────────
const A4_W = 3508;
const A4_H = 2480;

/** Escala valor de design (base 800px) para A4 300dpi */
const p = (n: number) => Math.round(n * (A4_W / 800));

// ─── Tamanhos de fonte por densidade do grid ─────────────
// compact = 2+ linhas de cards; large = 1 linha de cards
const SIZES = {
  compact: {                               // 2+ linhas  →  fontes menores
    discCircle: p(38), discFont: p(8),  discFontSm: p(6),
    nameFontSz: p(12), nameLines: 2 as number,
    oldPrice:   p(7),
    priceInt:   p(30), priceLh: 0.88,
    priceCur:   p(12), priceCent: p(17),
    cada:       p(6),
    gelEmoji:   p(9),  gelFont: p(7),
    gelPad:     `${p(2.5)}px ${p(7)}px`,
  },
  large: {                                 // 1 linha    →  fontes grandes
    discCircle: p(50), discFont: p(11), discFontSm: p(7),
    nameFontSz: p(20), nameLines: 2 as number,
    oldPrice:   p(11),
    priceInt:   p(68), priceLh: 0.88,
    priceCur:   p(18), priceCent: p(30),
    cada:       p(9),
    gelEmoji:   p(12), gelFont: p(9),
    gelPad:     `${p(4)}px ${p(10)}px`,
  },
};

// ─────────────────────────────────────────────────────────
//  CARD DE PRODUTO
// ─────────────────────────────────────────────────────────
function ProductCard({ prod, compact }: { prod: any; compact: boolean }) {
  const [imgOk, setImgOk] = useState(true);
  const hasImg   = !!(prod.imageUrl && imgOk);
  const price    = prod.promoPrice ?? 0;
  const intPart  = Math.floor(price).toString();
  const cents    = Math.round((price % 1) * 100).toString().padStart(2, '0');
  const discount = prod.sellPrice > 0 && price > 0
    ? Math.round((1 - price / prod.sellPrice) * 100)
    : 0;

  const S = compact ? SIZES.compact : SIZES.large;

  return (
    // Card: overflow hidden SOMENTE aqui, nunca nos filhos
    <div style={{
      background: '#ffffff',
      borderRadius: p(14),
      boxShadow: `0 ${p(2)}px ${p(12)}px rgba(0,0,0,0.11), 0 ${p(1)}px ${p(3)}px rgba(0,0,0,0.06)`,
      border: `${p(1)}px solid #e5e7eb`,
      display: 'flex',
      flexDirection: 'column',
      height: '100%',          // preenche a célula do grid
      overflow: 'hidden',      // único lugar com overflow hidden
      position: 'relative',
    }}>

      {/* ── Selo de desconto (absoluto, não afeta layout) ── */}
      {discount > 0 && (
        <div style={{
          position: 'absolute', top: p(8), right: p(8), zIndex: 4,
          width: S.discCircle, height: S.discCircle, borderRadius: '50%',
          background: 'linear-gradient(145deg, #fbbf24, #f59e0b)',
          display: 'flex', flexDirection: 'column',
          alignItems: 'center', justifyContent: 'center',
          boxShadow: `0 ${p(2)}px ${p(6)}px rgba(245,158,11,0.55)`,
          border: `${p(2)}px solid #fff`,
        }}>
          <span style={{ color: '#7c2d12', fontSize: S.discFont, fontWeight: 900, lineHeight: 1 }}>-{discount}%</span>
          <span style={{ color: '#92400e', fontSize: S.discFontSm, fontWeight: 800, lineHeight: 1 }}>OFF</span>
        </div>
      )}

      {/* ════ ÁREA DE IMAGEM: 40% da altura do card ════ */}
      <div style={{
        flex: '0 0 40%',          // exatamente 40%, sem encolher/crescer
        padding: `${p(10)}px ${p(8)}px`,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: '#fff',
        overflow: 'hidden',
        minHeight: 0,
      }}>
        {hasImg ? (
          <img
            src={prod.imageUrl}
            alt={prod.name}
            crossOrigin="anonymous"
            onError={() => setImgOk(false)}
            style={{
              maxWidth: '82%',
              maxHeight: '82%',
              objectFit: 'contain',
              objectPosition: 'center',
              display: 'block',
            }}
          />
        ) : (
          <div style={{
            width: '82%', height: '82%',
            background: '#f9fafb',
            borderRadius: p(8),
            display: 'flex', flexDirection: 'column',
            alignItems: 'center', justifyContent: 'center',
            gap: p(3), border: `${p(1)}px solid #e5e7eb`,
          }}>
            <span style={{ fontSize: compact ? p(26) : p(36), lineHeight: 1 }}>🥤</span>
            <p style={{
              fontSize: compact ? p(8) : p(11), fontWeight: 700, color: '#9ca3af',
              textAlign: 'center', margin: 0, padding: `0 ${p(3)}px`,
              lineHeight: 1.2, textTransform: 'uppercase',
              overflow: 'hidden', display: '-webkit-box',
              WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' as any,
            }}>
              {prod.name}
            </p>
          </div>
        )}
      </div>

      {/* ── Separador vermelho (flex-shrink:0 para não ser comprimido) ── */}
      <div style={{
        flexShrink: 0,
        height: p(2),
        background: 'linear-gradient(90deg, #991b1b, #dc2626, #ef4444, #dc2626, #991b1b)',
      }} />

      {/* ════ ÁREA DE INFO: flex:1 = ocupa o restante (≈60%) ════ */}
      <div style={{
        flex: 1,               // ocupa tudo após imagem (40%) + separador (2px)
        minHeight: 0,          // essencial: permite flex:1 respeitar o limite do card
        padding: `${p(10)}px ${p(13)}px ${p(11)}px`,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        overflow: 'hidden',
      }}>

        {/* ── Nome + preço antigo ── */}
        <div>
          <p style={{
            fontSize: S.nameFontSz,
            fontWeight: 800,
            color: '#111827',
            margin: `0 0 ${p(3)}px`,
            lineHeight: 1.18,
            overflow: 'hidden',
            display: '-webkit-box',
            WebkitLineClamp: S.nameLines,
            WebkitBoxOrient: 'vertical' as any,
          }}>
            {prod.name}
          </p>
          <p style={{
            fontSize: S.oldPrice,
            color: '#9ca3af',
            margin: 0,
            textDecoration: 'line-through',
            lineHeight: 1,
            minHeight: S.oldPrice,
          }}>
            {prod.sellPrice > 0 ? `De ${formatCurrency(prod.sellPrice)}` : ''}
          </p>
        </div>

        {/* ── Preço atual ── */}
        <div style={{ display: 'flex', alignItems: 'flex-start', lineHeight: 1 }}>
          <span style={{
            fontSize: S.priceCur, fontWeight: 800, color: '#dc2626',
            marginTop: p(5), lineHeight: 1, marginRight: p(1), flexShrink: 0,
          }}>R$</span>
          <span style={{
            fontSize: S.priceInt, fontWeight: 900, color: '#dc2626',
            lineHeight: S.priceLh, letterSpacing: -p(0.5), flexShrink: 0,
          }}>{intPart}</span>
          <span style={{
            fontSize: S.priceCent, fontWeight: 900, color: '#dc2626',
            marginTop: p(4), lineHeight: 1, flexShrink: 0,
          }}>,{cents}</span>
        </div>

        {/* ── CADA + GELADA ── */}
        <div>
          <p style={{
            fontSize: S.cada,
            fontWeight: 800,
            color: '#6b7280',
            margin: `0 0 ${p(4)}px`,
            letterSpacing: p(1.5),
            textTransform: 'uppercase',
          }}>
            CADA
          </p>

          {/* Selo ❄ GELADA */}
          <div style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: p(3),
            background: 'linear-gradient(135deg, #eff6ff, #dbeafe)',
            border: `${p(1.5)}px solid #93c5fd`,
            borderRadius: 9999,
            padding: S.gelPad,
            boxShadow: `0 ${p(1)}px ${p(3)}px rgba(59,130,246,0.18)`,
          }}>
            <span style={{ fontSize: S.gelEmoji, lineHeight: 1 }}>❄️</span>
            <span style={{ fontSize: S.gelFont, fontWeight: 800, color: '#1d4ed8', letterSpacing: p(0.5) }}>GELADA</span>
          </div>
        </div>

      </div>{/* fim info area */}
    </div>
  );
}

// ─────────────────────────────────────────────────────────
//  PÁGINA PRINCIPAL
// ─────────────────────────────────────────────────────────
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
    const promos = getProducts().filter(p => p.promoActive && (p.promoPrice ?? 0) > 0);
    return new Set(promos.slice(0, 8).map(p => p.id));
  });

  // Escala de preview via ResizeObserver
  useEffect(() => {
    if (!wrapperRef.current) return;
    const update = () => {
      if (!wrapperRef.current) return;
      const s = wrapperRef.current.offsetWidth / A4_W;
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

  const allPromo      = products.filter(p => p.promoActive && (p.promoPrice ?? 0) > 0);
  const flyerProducts = allPromo.filter(p => selected.has(p.id));
  const numRows       = Math.max(1, Math.ceil(flyerProducts.length / 4));
  const compact       = numRows >= 2;
  const emptyCells    = flyerProducts.length % 4 !== 0 && flyerProducts.length > 0
    ? 4 - (flyerProducts.length % 4)
    : 0;

  const toggleSelect = (id: string) => {
    setSelected(prev => {
      const n = new Set(prev);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });
    setPreviewUrl(null);
  };

  // ── Exportação A4 ───────────────────────────────────────
  const generateImage = async (): Promise<string | null> => {
    if (!flyerRef.current) return null;
    setIsGenerating(true);
    setPreviewUrl(null);

    const el = flyerRef.current;
    el.style.transform = 'none'; // remove scale para captura real

    try {
      await new Promise(r => setTimeout(r, 1000));
      const canvas = await html2canvas(el, {
        width:        A4_W,
        height:       A4_H,
        scale:        1,
        windowWidth:  A4_W,
        windowHeight: A4_H,
        useCORS:        true,
        allowTaint:     true,
        backgroundColor: '#ffffff',
        imageTimeout:   15000,
        logging:        false,
      });
      const url = canvas.toDataURL('image/jpeg', 0.94);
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
    toast.success('Imagem A4 salva!');
  };

  const handleWhatsApp = async () => {
    const lines = flyerProducts.map(prod => {
      const from = prod.sellPrice > 0 ? ` (de ${formatCurrency(prod.sellPrice)})` : '';
      return `🔥 *${prod.name}* — ${formatCurrency(prod.promoPrice ?? 0)}${from}`;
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

  const phone   = settings?.phone   || '(85) 98865-6900';
  const address = settings?.address || 'Rua Firmo Ananias Cardoso, 269';
  const today   = new Date().toLocaleDateString('pt-BR');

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
            {isGenerating ? 'Gerando A4...' : 'Gerar Imagem'}
          </Button>
          <Button variant="outline" size="sm" onClick={handleDownload} disabled={isGenerating} className="gap-1.5 border-blue-200 text-blue-600 hover:bg-blue-50">
            <Download className="h-3.5 w-3.5" /> Baixar JPG A4
          </Button>
          <Button size="sm" onClick={handleWhatsApp} disabled={isGenerating} className="gap-1.5 bg-green-500 hover:bg-green-600 text-white">
            <MessageCircle className="h-3.5 w-3.5" /> WhatsApp
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-[1fr_290px] gap-5 items-start">

        {/* ══ PREVIEW DO ENCARTE ══ */}
        <div>
          <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-2">
            Preview · A4 Paisagem 300 dpi — {flyerProducts.length} produto{flyerProducts.length !== 1 ? 's' : ''} · {numRows} linha{numRows !== 1 ? 's' : ''}
          </p>

          {/* Div de medição (define largura disponível) */}
          <div ref={wrapperRef} style={{ width: '100%' }}>
            {/* Espaçador de altura proporcional + clip */}
            <div style={{
              width: '100%',
              height: Math.round(A4_H * scale),
              position: 'relative',
              overflow: 'hidden',
              borderRadius: 10,
              boxShadow: '0 4px 32px rgba(0,0,0,0.18)',
            }}>

              {/* ════ ENCARTE REAL 3508×2480 ════ */}
              <div
                ref={flyerRef}
                style={{
                  width:  A4_W,
                  height: A4_H,
                  transform: `scale(${scale})`,
                  transformOrigin: 'top left',
                  position: 'absolute',
                  top: 0, left: 0,

                  // Flyer é flex-column: header + stripe + grid(flex:1) + footer
                  display: 'flex',
                  flexDirection: 'column',
                  background: '#f1f5f9',
                  fontFamily: '"Arial", "Helvetica Neue", Helvetica, sans-serif',
                  overflow: 'hidden',
                }}
              >

                {/* ── CABEÇALHO (flex-shrink: 0) ── */}
                <div style={{
                  flexShrink: 0,
                  background: 'linear-gradient(135deg, #7f1d1d 0%, #b91c1c 35%, #dc2626 65%, #b91c1c 100%)',
                  padding: `${p(12)}px ${p(20)}px`,
                  position: 'relative',
                  overflow: 'hidden',
                }}>
                  {/* Decorações */}
                  <div style={{ position:'absolute', top:p(-40), right:p(-40), width:p(180), height:p(180), borderRadius:'50%', background:'rgba(255,255,255,0.05)', pointerEvents:'none' }} />
                  <div style={{ position:'absolute', bottom:p(-25), left:'38%', width:p(120), height:p(120), borderRadius:'50%', background:'rgba(0,0,0,0.06)', pointerEvents:'none' }} />

                  <div style={{ display:'flex', alignItems:'center', gap:p(16), position:'relative', zIndex:1 }}>

                    {/* Validade */}
                    <div style={{ flexShrink:0, minWidth:p(140) }}>
                      <p style={{ color:'rgba(255,255,255,0.6)', fontSize:p(8), fontWeight:600, margin:0, textTransform:'uppercase', letterSpacing:p(1) }}>Oferta Válida</p>
                      <p style={{ color:'#fbbf24', fontSize:p(12), fontWeight:900, margin:`${p(2)}px 0` }}>{today}</p>
                      <p style={{ color:'rgba(255,255,255,0.5)', fontSize:p(7.5), margin:0, lineHeight:1.4 }}>Ou enquanto durarem os estoques</p>
                    </div>

                    {/* Título central */}
                    <div style={{ flex:1, textAlign:'center' }}>
                      <p style={{ color:'rgba(255,255,255,0.75)', fontSize:p(10), fontWeight:700, margin:`0 0 ${p(2)}px`, textTransform:'uppercase', letterSpacing:p(3.5) }}>OFERTAS DA SEMANA</p>
                      <p style={{ color:'#ffffff', fontSize:p(28), fontWeight:900, margin:0, textTransform:'uppercase', lineHeight:1, textShadow:`0 ${p(2)}px ${p(14)}px rgba(0,0,0,0.35)`, letterSpacing:p(1) }}>PREÇO BAIXO</p>
                      <p style={{ color:'#fbbf24', fontSize:p(21), fontWeight:900, margin:`${p(1)}px 0 0`, textTransform:'uppercase', letterSpacing:p(4.5), textShadow:`0 ${p(2)}px ${p(8)}px rgba(0,0,0,0.3)` }}>TODO DIA</p>
                    </div>

                    {/* Logo */}
                    <div style={{ flexShrink:0, display:'flex', flexDirection:'column', alignItems:'center', gap:p(4), minWidth:p(95) }}>
                      {settings?.logoUrl ? (
                        <img
                          src={settings.logoUrl}
                          alt="Logo"
                          crossOrigin="anonymous"
                          style={{ width:p(64), height:p(64), objectFit:'contain', objectPosition:'center', borderRadius:p(12), border:`${p(2.5)}px solid rgba(255,255,255,0.45)`, boxShadow:`0 ${p(3)}px ${p(14)}px rgba(0,0,0,0.35)`, background:'rgba(255,255,255,0.1)' }}
                          onError={e => { (e.target as HTMLImageElement).style.display = 'none'; }}
                        />
                      ) : (
                        <div style={{ width:p(64), height:p(64), borderRadius:p(12), background:'rgba(255,255,255,0.15)', display:'flex', alignItems:'center', justifyContent:'center', fontSize:p(28), border:`${p(2.5)}px solid rgba(255,255,255,0.3)` }}>🍺</div>
                      )}
                      <p style={{ color:'white', fontSize:p(8), fontWeight:800, margin:0, textAlign:'center', lineHeight:1.2 }}>
                        {(settings?.name || 'GELADÃO SUL').toUpperCase()}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Faixa dourada */}
                <div style={{ flexShrink:0, height:p(4.5), background:'linear-gradient(90deg, #92400e, #fbbf24, #fde68a, #fbbf24, #92400e)' }} />

                {/* ── GRID DE PRODUTOS (flex:1 → ocupa toda a altura restante) ── */}
                <div style={{
                  flex: 1,               // preenche o espaço entre header e footer
                  padding: p(10),
                  display: 'grid',
                  gridTemplateColumns: 'repeat(4, 1fr)',
                  gridTemplateRows: `repeat(${numRows}, 1fr)`,   // distribui altura uniformemente
                  gap: p(9),
                  alignItems: 'stretch',
                  minHeight: 0,          // necessário para flex:1 funcionar em colunas
                }}>
                  {flyerProducts.map(prod => (
                    <React.Fragment key={prod.id}>
                      <ProductCard prod={prod} compact={compact} />
                    </React.Fragment>
                  ))}
                  {/* Células invisíveis para completar última linha */}
                  {Array.from({ length: emptyCells }).map((_, i) => (
                    <div key={`ph-${i}`} style={{ visibility: 'hidden' }} />
                  ))}
                </div>

                {/* ── RODAPÉ (flex-shrink: 0) ── */}
                <div style={{
                  flexShrink: 0,
                  background: 'linear-gradient(135deg, #7f1d1d 0%, #b91c1c 40%, #dc2626 100%)',
                  padding: `${p(10)}px ${p(20)}px`,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: p(10),
                  borderTop: `${p(3.5)}px solid #fbbf24`,
                }}>

                  {[
                    { icon: '📱', bg: '#25d366', label: 'WhatsApp',  text: phone,                   sub: null },
                    { icon: '📸', bg: 'linear-gradient(135deg,#f43f5e,#a855f7,#3b82f6)', label: 'Instagram', text: '@geladaosulsapiranga', sub: null },
                    { icon: '📍', bg: 'rgba(255,255,255,0.15)', label: 'Endereço', text: address, sub: 'Sapiranga-Coité' },
                  ].map((item, idx) => (
                    <React.Fragment key={idx}>
                      <div style={{ display:'flex', alignItems:'center', gap:p(7), flexShrink: idx === 2 ? 1 : 0 }}>
                        <div style={{ width:p(28), height:p(28), borderRadius:'50%', background:item.bg, display:'flex', alignItems:'center', justifyContent:'center', fontSize:p(14), flexShrink:0, boxShadow:`0 ${p(2)}px ${p(5)}px rgba(0,0,0,0.25)` }}>{item.icon}</div>
                        <div>
                          <p style={{ color:'rgba(255,255,255,0.6)', fontSize:p(7), fontWeight:600, margin:0, textTransform:'uppercase', letterSpacing:p(0.8) }}>{item.label}</p>
                          <p style={{ color:'#ffffff', fontSize:p(11), fontWeight:800, margin:0, lineHeight:1.2 }}>{item.text}</p>
                          {item.sub && <p style={{ color:'rgba(255,255,255,0.7)', fontSize:p(9), margin:0 }}>{item.sub}</p>}
                        </div>
                      </div>
                      {idx < 2 && <div style={{ width:p(1), height:p(30), background:'rgba(255,255,255,0.2)', flexShrink:0 }} />}
                    </React.Fragment>
                  ))}

                </div>

              </div>{/* fim flyerRef */}
            </div>
          </div>{/* fim wrapperRef */}
        </div>

        {/* ── PAINEL DIREITO ── */}
        <div className="space-y-4">

          {previewUrl ? (
            <div>
              <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-2">JPG Gerado · A4 300 dpi</p>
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
              <p className="text-sm font-semibold text-center px-4">Gera JPG A4 paisagem (3508×2480 px)</p>
              <Button size="sm" onClick={generateImage} disabled={isGenerating}>
                {isGenerating ? 'Gerando...' : 'Gerar Agora'}
              </Button>
            </div>
          )}

          {/* Seleção */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Produtos no Encarte</p>
              <p className="text-[10px] text-red-600 font-bold">{flyerProducts.length} selecionados</p>
            </div>
            {emptyCells > 0 && (
              <p className="text-[10px] text-amber-500 font-semibold mb-2 bg-amber-50 rounded-lg px-2 py-1">
                💡 Selecione múltiplos de 4 para preencher todas as colunas.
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
                      <img src={prod.imageUrl} alt={prod.name} className="w-9 h-9 rounded-lg shrink-0 bg-gray-50" style={{ objectFit:'contain', padding:2 }} onError={e => { (e.target as HTMLImageElement).style.display='none'; }} />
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
