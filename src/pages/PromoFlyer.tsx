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

// ─────────────────────────────────────────────────────────
//  DIMENSÕES A4 PAISAGEM @ 300 DPI  (resolução de impressão)
// ─────────────────────────────────────────────────────────
const A4_W = 3508;
const A4_H = 2480;

/**
 * Converte valor de design (base 800 px) para resolução A4 300 dpi.
 * Todos os tamanhos no JSX do encarte usam esta função.
 */
const p = (n: number) => Math.round(n * (A4_W / 800));

// ─────────────────────────────────────────────────────────
//  CARD DE PRODUTO
// ─────────────────────────────────────────────────────────
function ProductCard({ prod }: { prod: any }) {
  const [imgOk, setImgOk] = useState(true);
  const hasImg   = !!(prod.imageUrl && imgOk);
  const price    = prod.promoPrice ?? 0;
  const intPart  = Math.floor(price).toString();
  const cents    = Math.round((price % 1) * 100).toString().padStart(2, '0');
  const discount = prod.sellPrice > 0 && price > 0
    ? Math.round((1 - price / prod.sellPrice) * 100)
    : 0;

  return (
    <div style={{
      background: '#ffffff',
      borderRadius: p(16),
      boxShadow: `0 ${p(2)}px ${p(14)}px rgba(0,0,0,0.10), 0 ${p(1)}px ${p(4)}px rgba(0,0,0,0.06)`,
      border: `${p(1)}px solid #e5e7eb`,
      display: 'flex',
      flexDirection: 'column',
      position: 'relative',
      overflow: 'hidden',
    }}>

      {/* ── Selo de desconto ── */}
      {discount > 0 && (
        <div style={{
          position: 'absolute', top: p(10), right: p(10), zIndex: 3,
          width: p(48), height: p(48), borderRadius: '50%',
          background: 'linear-gradient(145deg, #fbbf24, #f59e0b)',
          display: 'flex', flexDirection: 'column',
          alignItems: 'center', justifyContent: 'center',
          boxShadow: `0 ${p(2)}px ${p(8)}px rgba(245,158,11,0.55)`,
          border: `${p(2.5)}px solid #fff`,
        }}>
          <span style={{ color: '#7c2d12', fontSize: p(11), fontWeight: 900, lineHeight: 1 }}>-{discount}%</span>
          <span style={{ color: '#92400e', fontSize: p(7),  fontWeight: 800, lineHeight: 1, letterSpacing: p(0.3) }}>OFF</span>
        </div>
      )}

      {/* ── Área de imagem ── */}
      <div style={{
        height: p(160),
        padding: `${p(14)}px ${p(12)}px ${p(8)}px`,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: '#fff',
        flexShrink: 0,
      }}>
        {hasImg ? (
          <img
            src={prod.imageUrl}
            alt={prod.name}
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
            borderRadius: p(10),
            display: 'flex', flexDirection: 'column',
            alignItems: 'center', justifyContent: 'center',
            gap: p(6),
          }}>
            <span style={{ fontSize: p(40) }}>🥤</span>
            <p style={{
              fontSize: p(11), fontWeight: 700, color: '#b91c1c',
              textAlign: 'center', margin: 0, padding: `0 ${p(6)}px`,
              lineHeight: 1.25, textTransform: 'uppercase',
              overflow: 'hidden', display: '-webkit-box',
              WebkitLineClamp: 3, WebkitBoxOrient: 'vertical' as any,
            }}>
              {prod.name}
            </p>
          </div>
        )}
      </div>

      {/* ── Separador vermelho ── */}
      <div style={{
        height: p(3),
        background: 'linear-gradient(90deg, #991b1b, #dc2626, #ef4444, #dc2626, #991b1b)',
        flexShrink: 0,
      }} />

      {/* ── Conteúdo ── */}
      <div style={{
        padding: `${p(10)}px ${p(12)}px ${p(12)}px`,
        display: 'flex',
        flexDirection: 'column',
        flex: 1,
      }}>

        {/* Nome */}
        <p style={{
          fontSize: p(14),
          fontWeight: 700,
          color: '#111827',
          margin: `0 0 ${p(6)}px`,
          lineHeight: 1.3,
          minHeight: p(36),
          overflow: 'hidden',
          display: '-webkit-box',
          WebkitLineClamp: 2,
          WebkitBoxOrient: 'vertical' as any,
        }}>
          {prod.name}
        </p>

        {/* Preço antigo */}
        <p style={{
          fontSize: p(10),
          color: '#9ca3af',
          margin: `0 0 ${p(2)}px`,
          textDecoration: 'line-through',
          lineHeight: 1,
          minHeight: p(13),
        }}>
          {prod.sellPrice > 0 ? `De ${formatCurrency(prod.sellPrice)}` : ''}
        </p>

        {/* Preço atual */}
        <div style={{
          display: 'flex',
          alignItems: 'flex-start',
          lineHeight: 1,
          marginBottom: p(2),
        }}>
          <span style={{
            fontSize: p(14),
            fontWeight: 800,
            color: '#dc2626',
            marginTop: p(10),
            lineHeight: 1,
            marginRight: p(1),
          }}>R$</span>
          <span style={{
            fontSize: p(56),
            fontWeight: 900,
            color: '#dc2626',
            lineHeight: 1,
            letterSpacing: -p(1),
          }}>{intPart}</span>
          <span style={{
            fontSize: p(22),
            fontWeight: 900,
            color: '#dc2626',
            marginTop: p(8),
            lineHeight: 1,
            marginLeft: p(1),
          }}>,{cents}</span>
        </div>

        {/* CADA */}
        <p style={{
          fontSize: p(9),
          fontWeight: 800,
          color: '#6b7280',
          margin: `0 0 ${p(8)}px`,
          letterSpacing: p(2.5),
          textTransform: 'uppercase',
        }}>
          CADA
        </p>

        {/* Selo GELADA */}
        <div style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: p(4),
          background: 'linear-gradient(135deg, #eff6ff, #dbeafe)',
          border: `${p(1.5)}px solid #93c5fd`,
          borderRadius: 9999,
          padding: `${p(4)}px ${p(10)}px`,
          alignSelf: 'flex-start',
          boxShadow: `0 ${p(1)}px ${p(4)}px rgba(59,130,246,0.18)`,
        }}>
          <span style={{ fontSize: p(12), lineHeight: 1 }}>❄️</span>
          <span style={{ fontSize: p(9), fontWeight: 800, color: '#1d4ed8', letterSpacing: p(0.8) }}>GELADA</span>
        </div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────
//  PÁGINA PRINCIPAL
// ─────────────────────────────────────────────────────────
export default function PromoFlyer() {
  const navigate = useNavigate();

  // Refs
  const wrapperRef  = useRef<HTMLDivElement>(null);  // mede largura disponível
  const flyerRef    = useRef<HTMLDivElement>(null);  // elemento real (3508×2480)
  const scaleRef    = useRef(0.22);                  // escala atual (para restaurar após export)

  // State
  const [scale,        setScale]       = useState(0.22);
  const [isGenerating, setIsGenerating] = useState(false);
  const [previewUrl,   setPreviewUrl]  = useState<string | null>(null);
  const [products,     setProducts]    = useState(getProducts());
  const [settings,     setSettings]    = useState(getCompanySettings());
  const [selected,     setSelected]    = useState<Set<string>>(() => {
    const promos = getProducts().filter(p => p.promoActive && (p.promoPrice ?? 0) > 0);
    return new Set(promos.slice(0, 8).map(p => p.id));
  });

  // Atualiza escala de preview quando a largura do container muda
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
  // Preenche até múltiplo de 4 para grid uniforme
  const emptyCells    = flyerProducts.length > 0 && flyerProducts.length % 4 !== 0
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

  // ── Exportação ──────────────────────────────────────────
  const generateImage = async (): Promise<string | null> => {
    if (!flyerRef.current) return null;
    setIsGenerating(true);
    setPreviewUrl(null);

    const el = flyerRef.current;

    // Remove transform: scale para que html2canvas capture as dimensões reais
    el.style.transform = 'none';

    try {
      // Aguarda imagens carregarem
      await new Promise(r => setTimeout(r, 1000));

      const canvas = await html2canvas(el, {
        width:       A4_W,
        height:      A4_H,
        scale:       1,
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
      // Restaura transform de preview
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

        {/* ══════════════════════════════════════════════════
            PREVIEW DO ENCARTE
            O elemento flyerRef tem SEMPRE 3508×2480 px.
            A escala visual é aplicada via transform: scale().
            ══════════════════════════════════════════════════ */}
        <div>
          <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-2">
            Preview · A4 Paisagem 300 dpi ({A4_W}×{A4_H} px)
          </p>

          {/* Container de medição (define a largura disponível) */}
          <div ref={wrapperRef} style={{ width: '100%' }}>
            {/* Espaçador de altura proporcional + clip */}
            <div style={{
              width: '100%',
              height: Math.round(A4_H * scale),
              position: 'relative',
              overflow: 'hidden',
              borderRadius: 12,
              boxShadow: '0 4px 32px rgba(0,0,0,0.18)',
            }}>
              {/* ─── ENCARTE REAL (3508×2480) ─── */}
              <div
                ref={flyerRef}
                style={{
                  width:  A4_W,
                  height: A4_H,
                  transform: `scale(${scale})`,
                  transformOrigin: 'top left',
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  background: '#ffffff',
                  fontFamily: '"Arial", "Helvetica Neue", Helvetica, sans-serif',
                  overflow: 'hidden',
                }}
              >

                {/* ── CABEÇALHO ── */}
                <div style={{
                  background: 'linear-gradient(135deg, #7f1d1d 0%, #b91c1c 35%, #dc2626 65%, #b91c1c 100%)',
                  padding: `${p(16)}px ${p(24)}px`,
                  position: 'relative',
                  overflow: 'hidden',
                  flexShrink: 0,
                }}>
                  {/* Círculos decorativos */}
                  <div style={{ position:'absolute', top:p(-50), right:p(-50), width:p(200), height:p(200), borderRadius:'50%', background:'rgba(255,255,255,0.05)', pointerEvents:'none' }} />
                  <div style={{ position:'absolute', bottom:p(-30), left:'38%', width:p(140), height:p(140), borderRadius:'50%', background:'rgba(0,0,0,0.06)', pointerEvents:'none' }} />
                  <div style={{ position:'absolute', top:p(10), left:'18%', width:p(80), height:p(80), borderRadius:'50%', background:'rgba(255,255,255,0.04)', pointerEvents:'none' }} />

                  <div style={{ display:'flex', alignItems:'center', position:'relative', zIndex:1, gap:0 }}>

                    {/* Esquerda: validade */}
                    <div style={{ display:'flex', flexDirection:'column', gap:p(3), minWidth:p(150), flexShrink:0 }}>
                      <p style={{ color:'rgba(255,255,255,0.6)', fontSize:p(9), fontWeight:600, margin:0, textTransform:'uppercase', letterSpacing:p(1.2) }}>
                        Oferta Válida
                      </p>
                      <p style={{ color:'#fbbf24', fontSize:p(13), fontWeight:900, margin:0 }}>
                        {today}
                      </p>
                      <p style={{ color:'rgba(255,255,255,0.5)', fontSize:p(8), margin:0, lineHeight:1.45 }}>
                        Ou enquanto durarem{'\n'}os estoques
                      </p>
                    </div>

                    {/* Centro: título */}
                    <div style={{ flex:1, display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center', padding:`0 ${p(16)}px` }}>
                      <p style={{ color:'rgba(255,255,255,0.75)', fontSize:p(11), fontWeight:700, margin:`0 0 ${p(2)}px`, textTransform:'uppercase', letterSpacing:p(4) }}>
                        OFERTAS DA SEMANA
                      </p>
                      <p style={{ color:'#ffffff', fontSize:p(32), fontWeight:900, margin:0, letterSpacing:p(1), textTransform:'uppercase', lineHeight:1, textShadow:`0 ${p(2)}px ${p(16)}px rgba(0,0,0,0.35)` }}>
                        PREÇO BAIXO
                      </p>
                      <p style={{ color:'#fbbf24', fontSize:p(24), fontWeight:900, margin:`${p(1)}px 0 0`, letterSpacing:p(5), textTransform:'uppercase', textShadow:`0 ${p(2)}px ${p(10)}px rgba(0,0,0,0.3)` }}>
                        TODO DIA
                      </p>
                    </div>

                    {/* Direita: logo */}
                    <div style={{ display:'flex', flexDirection:'column', alignItems:'center', gap:p(4), minWidth:p(110), flexShrink:0 }}>
                      {settings?.logoUrl ? (
                        <img
                          src={settings.logoUrl}
                          alt="Logo"
                          crossOrigin="anonymous"
                          style={{
                            width: p(72), height: p(72),
                            objectFit: 'contain',
                            objectPosition: 'center',
                            borderRadius: p(14),
                            border: `${p(3)}px solid rgba(255,255,255,0.45)`,
                            boxShadow: `0 ${p(4)}px ${p(16)}px rgba(0,0,0,0.35)`,
                            background: 'rgba(255,255,255,0.1)',
                          }}
                          onError={e => { (e.target as HTMLImageElement).style.display = 'none'; }}
                        />
                      ) : (
                        <div style={{ width:p(72), height:p(72), borderRadius:p(14), background:'rgba(255,255,255,0.15)', display:'flex', alignItems:'center', justifyContent:'center', fontSize:p(30), border:`${p(3)}px solid rgba(255,255,255,0.3)` }}>
                          🍺
                        </div>
                      )}
                      <p style={{ color:'white', fontSize:p(9), fontWeight:800, margin:0, textAlign:'center', letterSpacing:p(0.5), lineHeight:1.2 }}>
                        {(settings?.name || 'GELADÃO SUL').toUpperCase()}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Faixa dourada */}
                <div style={{ height:p(5), background:'linear-gradient(90deg, #92400e, #fbbf24, #fde68a, #fbbf24, #92400e)', flexShrink:0 }} />

                {/* ── GRID DE PRODUTOS ── */}
                <div style={{
                  padding: p(14),
                  background: '#f1f5f9',
                  display: 'grid',
                  gridTemplateColumns: 'repeat(4, 1fr)',
                  gap: p(12),
                  alignItems: 'stretch',
                  flex: 1,
                }}>
                  {flyerProducts.map(prod => (
                    <React.Fragment key={prod.id}>
                      <ProductCard prod={prod} />
                    </React.Fragment>
                  ))}
                  {/* Células invisíveis para completar a última linha */}
                  {Array.from({ length: emptyCells }).map((_, i) => (
                    <div key={`ph-${i}`} style={{ visibility: 'hidden' }} />
                  ))}
                </div>

                {/* ── RODAPÉ ── */}
                <div style={{
                  background: 'linear-gradient(135deg, #7f1d1d 0%, #b91c1c 40%, #dc2626 100%)',
                  padding: `${p(12)}px ${p(24)}px`,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: p(12),
                  borderTop: `${p(4)}px solid #fbbf24`,
                  flexShrink: 0,
                }}>

                  {/* WhatsApp */}
                  <div style={{ display:'flex', alignItems:'center', gap:p(8), flexShrink:0 }}>
                    <div style={{ width:p(32), height:p(32), borderRadius:'50%', background:'#25d366', display:'flex', alignItems:'center', justifyContent:'center', fontSize:p(16), flexShrink:0, boxShadow:`0 ${p(2)}px ${p(6)}px rgba(0,0,0,0.25)` }}>
                      📱
                    </div>
                    <div>
                      <p style={{ color:'rgba(255,255,255,0.6)', fontSize:p(8), fontWeight:600, margin:0, textTransform:'uppercase', letterSpacing:p(1) }}>WhatsApp</p>
                      <p style={{ color:'#ffffff', fontSize:p(14), fontWeight:800, margin:0 }}>{phone}</p>
                    </div>
                  </div>

                  <div style={{ width:p(1), height:p(36), background:'rgba(255,255,255,0.2)', flexShrink:0 }} />

                  {/* Instagram */}
                  <div style={{ display:'flex', alignItems:'center', gap:p(8), flexShrink:0 }}>
                    <div style={{ width:p(32), height:p(32), borderRadius:'50%', background:'linear-gradient(135deg, #f43f5e, #a855f7, #3b82f6)', display:'flex', alignItems:'center', justifyContent:'center', fontSize:p(16), flexShrink:0, boxShadow:`0 ${p(2)}px ${p(6)}px rgba(0,0,0,0.25)` }}>
                      📸
                    </div>
                    <div>
                      <p style={{ color:'rgba(255,255,255,0.6)', fontSize:p(8), fontWeight:600, margin:0, textTransform:'uppercase', letterSpacing:p(1) }}>Instagram</p>
                      <p style={{ color:'#ffffff', fontSize:p(12), fontWeight:700, margin:0 }}>@geladaosulsapiranga</p>
                    </div>
                  </div>

                  <div style={{ width:p(1), height:p(36), background:'rgba(255,255,255,0.2)', flexShrink:0 }} />

                  {/* Endereço */}
                  <div style={{ display:'flex', alignItems:'center', gap:p(8), flex:1, justifyContent:'flex-end' }}>
                    <div style={{ width:p(32), height:p(32), borderRadius:'50%', background:'rgba(255,255,255,0.15)', display:'flex', alignItems:'center', justifyContent:'center', fontSize:p(16), flexShrink:0 }}>
                      📍
                    </div>
                    <div style={{ textAlign:'right' }}>
                      <p style={{ color:'rgba(255,255,255,0.6)', fontSize:p(8), fontWeight:600, margin:0, textTransform:'uppercase', letterSpacing:p(1) }}>Endereço</p>
                      <p style={{ color:'#ffffff', fontSize:p(11), fontWeight:700, margin:0 }}>{address}</p>
                      <p style={{ color:'rgba(255,255,255,0.75)', fontSize:p(10), margin:0 }}>Sapiranga-Coité</p>
                    </div>
                  </div>

                </div>
              </div>{/* fim flyerRef */}
            </div>
          </div>
        </div>

        {/* ── PAINEL DIREITO ── */}
        <div className="space-y-4">

          {/* Imagem gerada */}
          {previewUrl ? (
            <div>
              <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-2">JPG Gerado · A4 300 dpi</p>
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
              <p className="text-sm font-semibold text-center px-4">Gera JPG A4 paisagem em alta qualidade (3508×2480 px)</p>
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
            {flyerProducts.length % 4 !== 0 && flyerProducts.length > 0 && (
              <p className="text-[10px] text-amber-500 font-semibold mb-2 bg-amber-50 rounded-lg px-2 py-1">
                💡 Selecione múltiplos de 4 para grid sem espaços vazios.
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
                    {prod.imageUrl ? (
                      <img
                        src={prod.imageUrl}
                        alt={prod.name}
                        className="w-9 h-9 rounded-lg shrink-0 bg-gray-50"
                        style={{ objectFit: 'contain', objectPosition: 'center', padding: 2 }}
                        onError={e => { (e.target as HTMLImageElement).style.display = 'none'; }}
                      />
                    ) : (
                      <div className="w-9 h-9 rounded-lg bg-red-50 flex items-center justify-center text-lg shrink-0">🥤</div>
                    )}
                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-semibold text-gray-800 truncate">{prod.name}</p>
                      {prod.sellPrice > 0 && (
                        <p className="text-[10px] text-gray-400 line-through">{formatCurrency(prod.sellPrice)}</p>
                      )}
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
