import React, { useEffect, useMemo, useRef, useState } from 'react';
import { toPng } from 'html-to-image';
import { toast } from 'sonner';
import { Download, Share2, Search, Upload, ImageOff, RotateCcw } from 'lucide-react';
import { getProducts, getCompanySettings, ensureProductImagesLoaded, Product } from '@/store/data';
import { useDataSync } from '@/hooks/useDataSync';
import { formatCurrency, companyLogoUrl } from '@/lib/utils';
import { fileToDataUrl, processArtImage, imageSize, sameOriginProductImage, splitProductName, ProcessedImage } from '@/lib/artImage';
import { canShareNatively, shareFileNatively } from '@/lib/nativeShare';

// ─── Tema aprovado: story 9:16 "Geladão" ────────────────────────────────────
// Regra do tema: o destaque é sempre a imagem do produto e o preço;
// logo e textos são apoio.

const ART_W = 1080;
const ART_H = 1920;
// Logo do tema (PNG sem fundo) — usada por padrão quando a loja é o Geladão Sul
const THEME_LOGO = '/artes/logo-geladao-sul.png';
const defaultLogo = () => (/gelad/i.test(getCompanySettings().name || '') ? THEME_LOGO : getCompanySettings().logoUrl);

const FONT_HREF = 'https://fonts.googleapis.com/css2?family=Poppins:wght@500;600;800;900&display=swap';

type Layout = 'alto' | 'largo';

type ArtData = {
  kicker: string;      // "CERVEJA"
  title: string;       // "Corona Zero"
  detail: string;      // "Long Neck · 330ml"
  pricePrefix: string; // "SÓ"
  price: string;       // "7,89"
  unitLabel: string;   // "UNIDADE"
  badge: string;       // "GELADA"
  showBadge: boolean;
  footer: string;      // "PEDIU, CHEGOU"
  footerHighlight: string; // "GELADA!"
  footnote: string;
  layout: Layout;
};

type PriceOption = { id: string; label: string; value: number; unitLabel: string; prefix: string };

const toPriceText = (n: number) => n.toFixed(2).replace('.', ',');

const priceOptions = (p: Product): PriceOption[] => {
  const opts: PriceOption[] = [];
  if (p.promoPrice && p.promoPrice > 0) {
    opts.push({ id: 'promo', label: 'Promoção', value: p.promoPrice, unitLabel: 'UNIDADE', prefix: 'SÓ' });
  }
  if (p.sellPrice > 0) {
    opts.push({ id: 'varejo', label: 'Varejo', value: p.sellPrice, unitLabel: p.isWeighted ? 'KG' : 'UNIDADE', prefix: 'SÓ' });
  }
  if (p.wholesalePrice && p.wholesalePrice > 0) {
    const min = p.wholesaleMinQty && p.wholesaleMinQty > 1 ? ` (A PARTIR DE ${p.wholesaleMinQty})` : '';
    opts.push({ id: 'atacado', label: 'Atacado', value: p.wholesalePrice, unitLabel: `UNIDADE${min}`, prefix: 'ATACADO' });
  }
  if (p.boxPrice && p.boxPrice > 0) {
    const tipo = (p.boxType || 'fardo').toUpperCase();
    const qtd = p.boxQuantity ? ` C/ ${p.boxQuantity}` : '';
    opts.push({ id: 'fardo', label: tipo.charAt(0) + tipo.slice(1).toLowerCase(), value: p.boxPrice, unitLabel: `${tipo}${qtd}`, prefix: 'SÓ' });
  }
  return opts;
};

const defaultArt = (): ArtData => ({
  kicker: '',
  title: '',
  detail: '',
  pricePrefix: 'SÓ',
  price: '',
  unitLabel: 'UNIDADE',
  badge: 'GELADA',
  showBadge: true,
  footer: 'PEDIU, CHEGOU',
  footerHighlight: 'GELADA!',
  footnote: 'Imagem meramente ilustrativa',
  layout: 'alto',
});

// ─── A arte em si (1080×1920, posições absolutas) ───────────────────────────

const SnowIcon = () => (
  <svg aria-hidden="true" width="46" height="46" viewBox="0 0 24 24" fill="none" stroke="#1E78DB" strokeWidth="2.2" strokeLinecap="round">
    <path d="M12 2v20M3.3 7l17.4 10M20.7 7 3.3 17M9.5 3.5 12 5.5l2.5-2M9.5 20.5 12 18.5l2.5 2" />
  </svg>
);

const StoryArt = React.forwardRef<HTMLDivElement, { data: ArtData; productImg?: ProcessedImage; logoImg?: string }>(
  ({ data, productImg, logoImg }, ref) => {
    const tall = data.layout === 'alto';
    // Área reservada ao produto. A foto é AMPLIADA/reduzida para preencher essa
    // área (sem isso cada produto saía no tamanho original do arquivo: 245px
    // num, 794px noutro). Garrafas e latas ficam todas com a mesma altura.
    const box = tall ? { left: 100, top: 335, width: 440, height: 1085 } : { left: 60, top: 340, width: 960, height: 700 };
    let prodW = box.width, prodH = box.height;
    if (productImg && productImg.width > 0 && productImg.height > 0) {
      const k = Math.min(box.width / productImg.width, box.height / productImg.height);
      prodW = Math.round(productImg.width * k);
      prodH = Math.round(productImg.height * k);
    }
    const priceLen = data.price.replace(/\D/g, '').length;
    const priceSize = priceLen <= 3 ? 196 : priceLen === 4 ? 160 : 132;
    const titleSize = data.title.length <= 12 ? 96 : data.title.length <= 18 ? 80 : 64;

    return (
      <div
        ref={ref}
        style={{
          width: ART_W, height: ART_H, position: 'relative', overflow: 'hidden',
          fontFamily: 'Poppins, system-ui, sans-serif',
          background: 'linear-gradient(180deg, #0D5BC0 0%, #0A3F8C 55%, #072A5E 100%)',
        }}
      >
        {/* Luz atrás do produto */}
        <div style={{ position: 'absolute', left: tall ? -30 : 120, top: tall ? 480 : 360, width: 840, height: 840, borderRadius: '50%', background: '#1E78DB', opacity: 0.55 }} />
        <div style={{ position: 'absolute', left: tall ? 80 : 230, top: tall ? 590 : 470, width: 620, height: 620, borderRadius: '50%', background: '#3B95EC', opacity: 0.5 }} />

        {/* Logo — tamanho médio, sem competir com o produto */}
        {logoImg && (
          <div style={{ position: 'absolute', left: 300, top: 50, width: 480, height: 260, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <img src={logoImg} alt="" style={{ maxWidth: '100%', maxHeight: '100%', display: 'block' }} />
          </div>
        )}

        {/* Produto */}
        {productImg && (
          <div
            style={{
              position: 'absolute', display: 'flex', alignItems: 'flex-end', justifyContent: 'center',
              ...box,
            }}
          >
            <img
              src={productImg.dataUrl}
              alt=""
              style={{ width: prodW, height: prodH, objectFit: 'contain', display: 'block', filter: 'drop-shadow(0 34px 36px rgba(0,0,0,0.4))' }}
            />
          </div>
        )}

        {/* Selo */}
        {data.showBadge && data.badge && (
          <div
            style={{
              position: 'absolute', ...(tall ? { left: 560, top: 560 } : { right: 70, top: 330 }),
              transform: 'rotate(6deg)', display: 'flex', alignItems: 'center', gap: 14,
              background: '#FFFFFF', padding: '16px 34px 16px 26px', borderRadius: 999,
              boxShadow: '0 14px 28px rgba(0,0,0,0.25)',
            }}
          >
            <SnowIcon />
            <span style={{ fontSize: 52, fontWeight: 900, lineHeight: 1, color: '#0A3F8C', letterSpacing: 2, textTransform: 'uppercase' }}>{data.badge}</span>
          </div>
        )}

        {/* Preço — destaque */}
        {data.price && (
          <div
            style={{
              position: 'absolute', right: 24, top: tall ? 860 : 990, transform: 'rotate(-4deg)',
              background: '#FFC20E', borderRadius: 40, padding: '30px 38px 34px',
              boxShadow: '0 24px 44px rgba(0,0,0,0.35)',
              display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, maxWidth: 640,
            }}
          >
            {data.pricePrefix && (
              <span style={{ fontSize: 38, fontWeight: 800, color: '#0A3F8C', letterSpacing: 4, textTransform: 'uppercase' }}>{data.pricePrefix}</span>
            )}
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
              <span style={{ fontSize: 72, fontWeight: 800, lineHeight: 1, color: '#C8102E', marginTop: 30 }}>R$</span>
              <span style={{ fontSize: priceSize, fontWeight: 900, lineHeight: 0.95, color: '#C8102E', letterSpacing: -5 }}>{data.price}</span>
            </div>
            {data.unitLabel && (
              <span style={{ fontSize: 34, fontWeight: 800, lineHeight: 1.1, color: '#FFFFFF', background: '#111111', padding: '12px 30px', borderRadius: 999, letterSpacing: 3, textAlign: 'center', textTransform: 'uppercase' }}>{data.unitLabel}</span>
            )}
          </div>
        )}

        {/* Nome do produto — apoio */}
        <div style={{ position: 'absolute', left: 40, right: 40, top: 1455, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, textAlign: 'center' }}>
          {data.kicker && <span style={{ fontSize: 32, fontWeight: 600, color: '#FFC20E', letterSpacing: 10, textTransform: 'uppercase' }}>{data.kicker}</span>}
          <span style={{ fontSize: titleSize, fontWeight: 900, lineHeight: 1.05, color: '#FFFFFF', letterSpacing: -2 }}>{data.title}</span>
          {data.detail && <span style={{ marginTop: 10, fontSize: 38, fontWeight: 500, color: '#CFE4FF' }}>{data.detail}</span>}
        </div>

        {/* Rodapé */}
        <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 150, background: '#111111', borderTop: '8px solid #FFC20E', boxSizing: 'border-box', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
          <span style={{ fontSize: 46, fontWeight: 900, color: '#FFFFFF', letterSpacing: 1, textTransform: 'uppercase' }}>
            {data.footer} <span style={{ color: '#FFC20E' }}>{data.footerHighlight}</span>
          </span>
          {data.footnote && <span style={{ fontSize: 20, fontWeight: 500, color: '#9A9A9A' }}>{data.footnote}</span>}
        </div>
      </div>
    );
  },
);
StoryArt.displayName = 'StoryArt';

// ─── Página ─────────────────────────────────────────────────────────────────

const Field = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <label className="block">
    <span className="block text-[11px] font-bold text-gray-500 uppercase mb-1">{label}</span>
    {children}
  </label>
);

const inputCls = 'w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-mr-red/30 focus:border-mr-red';

export default function ArtGenerator() {
  const [products, setProducts] = useState<Product[]>(() => getProducts());
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [data, setData] = useState<ArtData>(defaultArt);

  // Fontes das imagens (originais) e versões processadas (sem fundo, recortadas)
  const [productSrc, setProductSrc] = useState<string | undefined>();
  const [productUploaded, setProductUploaded] = useState(false);
  const [logoSrc, setLogoSrc] = useState<string | undefined>(defaultLogo);
  const [removeProductBg, setRemoveProductBg] = useState(true);
  const [bgStrength, setBgStrength] = useState(20);
  const [removeLogoBg, setRemoveLogoBg] = useState(false);
  const [productImg, setProductImg] = useState<ProcessedImage | undefined>();
  const [logoImg, setLogoImg] = useState<ProcessedImage | undefined>();
  const [exporting, setExporting] = useState(false);

  const artRef = useRef<HTMLDivElement>(null);
  const previewBoxRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.3);

  useDataSync(['productsUpdated'], () => setProducts(getProducts()));
  const logoUploaded = useRef(false);
  useDataSync(['settingsUpdated', 'companySettingsUpdated'], () => {
    // Logo enviada manualmente nesta tela tem prioridade sobre a das Configurações
    if (!logoUploaded.current) setLogoSrc(defaultLogo());
  });

  useEffect(() => { void ensureProductImagesLoaded(); }, []);

  // A logo não vem no sync leve — busca direto se ainda não estiver em memória
  useEffect(() => {
    if (logoSrc) return;
    let alive = true;
    fetch(companyLogoUrl())
      .then(r => (r.ok ? r.json() : null))
      .then(d => { if (alive && d?.logoUrl && !logoUploaded.current) setLogoSrc(d.logoUrl); })
      .catch(() => {});
    return () => { alive = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Fonte Poppins do tema (uma vez)
  useEffect(() => {
    if (document.querySelector(`link[href="${FONT_HREF}"]`)) return;
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = FONT_HREF;
    document.head.appendChild(link);
  }, []);

  // Escala do preview para caber na tela
  useEffect(() => {
    const el = previewBoxRef.current;
    if (!el) return;
    const update = () => {
      const byW = el.clientWidth / ART_W;
      const byH = (window.innerHeight * 0.78) / ART_H;
      setScale(Math.max(0.15, Math.min(byW, byH)));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    window.addEventListener('resize', update);
    return () => { ro.disconnect(); window.removeEventListener('resize', update); };
  }, []);

  // Processa imagem do produto
  useEffect(() => {
    let alive = true;
    if (!productSrc) { setProductImg(undefined); return; }
    const t = setTimeout(() => {
      processArtImage(productSrc, { removeBackground: removeProductBg, strength: bgStrength })
        .then(r => { if (alive) setProductImg(r); })
        .catch(async () => {
          // Foto de outro site sem permissão de edição: mostra como está
          const size = await imageSize(productSrc).catch(() => ({ width: 0, height: 0 }));
          if (alive) setProductImg({ dataUrl: productSrc, ...size, unprocessed: true });
        });
    }, 120);
    return () => { alive = false; clearTimeout(t); };
  }, [productSrc, removeProductBg, bgStrength]);

  // Processa logo
  useEffect(() => {
    let alive = true;
    if (!logoSrc) { setLogoImg(undefined); return; }
    processArtImage(logoSrc, { removeBackground: removeLogoBg, strength: 20 })
      .then(r => { if (alive) setLogoImg(r); })
      .catch(() => { if (alive) setLogoImg({ dataUrl: logoSrc, width: 0, height: 0 }); });
    return () => { alive = false; };
  }, [logoSrc, removeLogoBg]);

  // Escolhe layout automaticamente pelo formato da imagem do produto
  useEffect(() => {
    if (!productImg || !productImg.width) return;
    const ratio = productImg.width / productImg.height;
    setData(d => ({ ...d, layout: ratio > 0.62 ? 'largo' : 'alto' }));
  }, [productImg]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = products.filter(p => p.isActive !== false);
    if (!q) return list.slice(0, 60);
    return list
      .filter(p =>
        p.name.toLowerCase().includes(q) ||
        String(p.code ?? '').includes(q) ||
        (p.barcode ?? '').includes(q))
      .slice(0, 60);
  }, [products, query]);

  const selected = useMemo(() => products.find(p => p.id === selectedId), [products, selectedId]);
  const options = useMemo(() => (selected ? priceOptions(selected) : []), [selected]);

  const selectProduct = (p: Product) => {
    setSelectedId(p.id);
    const { title, detail } = splitProductName(p.name);
    const opts = priceOptions(p);
    const first = (p.promoActive && opts.find(o => o.id === 'promo')) || opts.find(o => o.id === 'varejo') || opts[0];
    setData(d => ({
      ...d,
      kicker: (p.category || '').toUpperCase(),
      title,
      detail,
      price: first ? toPriceText(first.value) : '',
      unitLabel: first?.unitLabel ?? 'UNIDADE',
      pricePrefix: first?.prefix ?? 'SÓ',
    }));
    setProductUploaded(false);
    if (!p.imageUrl) { setProductSrc(undefined); return; }
    // Links externos passam pelo servidor (mesma origem) para poder editar e exportar
    if (/^https?:\/\//i.test(p.imageUrl)) void sameOriginProductImage(p.id, p.imageUrl).then(setProductSrc);
    else setProductSrc(p.imageUrl);
  };

  const selectProductImageOnly = (p: Product) => {
    setProductUploaded(false);
    if (!p.imageUrl) return;
    if (/^https?:\/\//i.test(p.imageUrl)) void sameOriginProductImage(p.id, p.imageUrl).then(setProductSrc);
    else setProductSrc(p.imageUrl);
  };

  const set = <K extends keyof ArtData>(k: K, v: ArtData[K]) => setData(d => ({ ...d, [k]: v }));

  const onUploadProduct = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    setProductUploaded(true);
    setProductSrc(await fileToDataUrl(f));
  };
  const onUploadLogo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    logoUploaded.current = true;
    setRemoveLogoBg(true);
    setLogoSrc(await fileToDataUrl(f));
  };

  const fileName = () =>
    `story-${(data.title || 'produto').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}.png`;

  const renderPng = async () => {
    if (!artRef.current) throw new Error('Arte não encontrada');
    try { await document.fonts.ready; } catch { /* ignore */ }
    return toPng(artRef.current, { width: ART_W, height: ART_H, pixelRatio: 1, cacheBust: true });
  };

  const download = async () => {
    setExporting(true);
    try {
      const url = await renderPng();
      // No app Android o <a download> não baixa nada — usa o compartilhar nativo
      if (canShareNatively()) {
        const blob = await (await fetch(url)).blob();
        await shareFileNatively(blob, fileName(), data.title || 'Arte');
        return;
      }
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName();
      a.click();
      toast.success('Arte baixada');
    } catch (err) {
      console.error(err);
      toast.error('Não foi possível gerar a imagem');
    } finally {
      setExporting(false);
    }
  };

  const canShare = canShareNatively() || (typeof navigator !== 'undefined' && typeof navigator.share === 'function');
  const share = async () => {
    setExporting(true);
    try {
      const url = await renderPng();
      const blob = await (await fetch(url)).blob();
      // App Android: menu de compartilhar nativo (WhatsApp, Instagram…)
      if (await shareFileNatively(blob, fileName(), data.title || 'Arte')) return;
      const file = new File([blob], fileName(), { type: 'image/png' });
      if (navigator.canShare && !navigator.canShare({ files: [file] })) {
        toast.error('Este aparelho não permite compartilhar imagens — use Baixar');
        return;
      }
      await navigator.share({ files: [file], title: data.title });
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError') {
        console.error(err);
        toast.error('Não foi possível compartilhar');
      }
    } finally {
      setExporting(false);
    }
  };

  const lowRes = productImg && productImg.height > 0 && productImg.height < 600;

  return (
    <div className="space-y-6 animate-in fade-in duration-500">
      <div className="flex flex-wrap justify-between items-end gap-4">
        <div>
          <h2 className="text-3xl font-bold text-gray-900">Artes</h2>
          <p className="text-gray-500 text-sm mt-1">Story 9:16 com o tema Geladão: escolha o produto, ajuste e baixe o PNG.</p>
        </div>
        <div className="flex gap-2">
          {canShare && (
            <button onClick={share} disabled={exporting || !data.title} className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-bold border border-gray-200 bg-white text-gray-700 hover:bg-gray-50 disabled:opacity-50">
              <Share2 size={16} /> Compartilhar
            </button>
          )}
          <button onClick={download} disabled={exporting || !data.title} className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-bold bg-mr-red text-white hover:opacity-90 disabled:opacity-50">
            <Download size={16} /> {exporting ? 'Gerando…' : 'Baixar PNG'}
          </button>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,420px)_minmax(0,1fr)]">
        {/* Painel de edição */}
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4 space-y-3">
            <div className="relative">
              <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
              <input
                value={query}
                onChange={e => setQuery(e.target.value)}
                placeholder="Buscar produto por nome, código ou barras"
                className={`${inputCls} pl-9`}
              />
            </div>
            <div className="max-h-64 overflow-y-auto -mx-1 px-1 space-y-1">
              {filtered.map(p => (
                <button
                  key={p.id}
                  onClick={() => selectProduct(p)}
                  className={`w-full flex items-center gap-3 p-2 rounded-xl text-left border transition-colors ${
                    p.id === selectedId ? 'border-mr-red bg-red-50/50' : 'border-transparent hover:bg-gray-50'
                  }`}
                >
                  {p.imageUrl
                    ? <img src={p.imageUrl} alt="" className="w-10 h-10 object-contain rounded-lg bg-gray-50 shrink-0" />
                    : <div className="w-10 h-10 rounded-lg bg-gray-100 flex items-center justify-center shrink-0"><ImageOff size={16} className="text-gray-400" /></div>}
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold text-gray-800 truncate">{p.name}</div>
                    <div className="text-xs text-gray-500">{formatCurrency(p.promoActive && p.promoPrice ? p.promoPrice : p.sellPrice)}</div>
                  </div>
                </button>
              ))}
              {filtered.length === 0 && <p className="text-sm text-gray-400 p-2">Nenhum produto encontrado.</p>}
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4 space-y-3">
            <h3 className="text-sm font-black text-gray-800">Textos</h3>
            <Field label="Categoria (acima do nome)"><input className={inputCls} value={data.kicker} onChange={e => set('kicker', e.target.value)} /></Field>
            <Field label="Nome do produto"><input className={inputCls} value={data.title} onChange={e => set('title', e.target.value)} /></Field>
            <Field label="Descrição (embalagem, volume)"><input className={inputCls} value={data.detail} onChange={e => set('detail', e.target.value)} /></Field>
          </div>

          <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4 space-y-3">
            <h3 className="text-sm font-black text-gray-800">Preço</h3>
            {options.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {options.map(o => (
                  <button
                    key={o.id}
                    onClick={() => setData(d => ({ ...d, price: toPriceText(o.value), unitLabel: o.unitLabel, pricePrefix: o.prefix }))}
                    className="px-3 py-1.5 rounded-lg text-xs font-bold border border-gray-200 hover:border-mr-red/40 hover:bg-red-50/40"
                  >
                    {o.label} · {formatCurrency(o.value)}
                  </button>
                ))}
              </div>
            )}
            <div className="grid grid-cols-3 gap-2">
              <Field label="Chamada"><input className={inputCls} value={data.pricePrefix} onChange={e => set('pricePrefix', e.target.value)} /></Field>
              <div className="col-span-2"><Field label="Preço (R$)"><input className={inputCls} inputMode="decimal" value={data.price} onChange={e => set('price', e.target.value)} placeholder="7,89" /></Field></div>
            </div>
            <Field label="Unidade"><input className={inputCls} value={data.unitLabel} onChange={e => set('unitLabel', e.target.value)} /></Field>
          </div>

          <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4 space-y-3">
            <h3 className="text-sm font-black text-gray-800">Imagens</h3>
            <div className="flex flex-wrap items-center gap-2">
              {/* relative: o input sr-only (absolute) fica preso no botão — sem isso ele
                  se posicionava no <main overflow-hidden> do layout e, ao receber foco,
                  rolava o <main> e a tela "travava" deslocada */}
              <label className="relative inline-flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-bold border border-gray-200 cursor-pointer hover:bg-gray-50">
                <Upload size={14} /> Foto do produto
                <input type="file" accept="image/*" className="sr-only" onChange={onUploadProduct} />
              </label>
              {selected?.imageUrl && productUploaded && (
                <button onClick={() => selectProductImageOnly(selected)} className="inline-flex items-center gap-1 px-3 py-2 rounded-xl text-xs font-bold text-gray-600 hover:bg-gray-50">
                  <RotateCcw size={14} /> Usar foto do cadastro
                </button>
              )}
            </div>
            <label className="flex items-center gap-2 text-sm text-gray-700">
              <input type="checkbox" checked={removeProductBg} onChange={e => setRemoveProductBg(e.target.checked)} />
              Remover fundo da foto
            </label>
            {removeProductBg && (
              <label className="block">
                <span className="flex justify-between text-[11px] font-bold text-gray-500 uppercase mb-1">
                  <span>Intensidade da remoção</span><span>{bgStrength}</span>
                </span>
                <input type="range" min={0} max={100} value={bgStrength} onChange={e => setBgStrength(Number(e.target.value))} className="w-full accent-red-600" />
                <span className="block text-[11px] text-gray-400">Sobrou fundo ou sombra? Aumente. Comeu parte do produto? Diminua.</span>
              </label>
            )}
            {productImg?.bgKept && (
              <p className="text-xs text-amber-700 bg-amber-50 rounded-lg p-2">
                Produto claro em fundo claro: o fundo foi mantido para não apagar o produto. Para recortar, envie a foto em PNG sem fundo.
              </p>
            )}
            {productImg?.unprocessed && (
              <p className="text-xs text-amber-700 bg-amber-50 rounded-lg p-2">
                Não foi possível tratar esta foto (vem de outro site). Envie a foto pelo botão acima para remover o fundo.
              </p>
            )}
            {lowRes && (
              <p className="text-xs text-amber-700 bg-amber-50 rounded-lg p-2">
                A foto do cadastro é pequena ({productImg!.height}px de altura) e pode sair borrada. Envie uma foto maior acima — de preferência fundo branco ou PNG sem fundo.
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              {/* relative: o input sr-only (absolute) fica preso no botão — sem isso ele
                  se posicionava no <main overflow-hidden> do layout e, ao receber foco,
                  rolava o <main> e a tela "travava" deslocada */}
              <label className="relative inline-flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-bold border border-gray-200 cursor-pointer hover:bg-gray-50">
                <Upload size={14} /> Trocar logo
                <input type="file" accept="image/*" className="sr-only" onChange={onUploadLogo} />
              </label>
              {logoUploaded.current && (
                <button onClick={() => { logoUploaded.current = false; setRemoveLogoBg(false); setLogoSrc(defaultLogo()); }} className="inline-flex items-center gap-1 px-3 py-2 rounded-xl text-xs font-bold text-gray-600 hover:bg-gray-50">
                  <RotateCcw size={14} /> Logo padrão
                </button>
              )}
              <label className="flex items-center gap-2 text-sm text-gray-700">
                <input type="checkbox" checked={removeLogoBg} onChange={e => setRemoveLogoBg(e.target.checked)} />
                Remover fundo do logo
              </label>
            </div>
            <Field label="Posição do produto">
              <div className="flex gap-2">
                {(['alto', 'largo'] as Layout[]).map(l => (
                  <button
                    key={l}
                    onClick={() => set('layout', l)}
                    className={`flex-1 px-3 py-2 rounded-xl text-xs font-bold border ${data.layout === l ? 'bg-mr-red text-white border-mr-red' : 'border-gray-200 text-gray-600 hover:bg-gray-50'}`}
                  >
                    {l === 'alto' ? 'Garrafa / lata (em pé)' : 'Fardo / caixa (deitado)'}
                  </button>
                ))}
              </div>
            </Field>
          </div>

          <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4 space-y-3">
            <h3 className="text-sm font-black text-gray-800">Selo e rodapé</h3>
            <div className="flex items-end gap-2">
              <div className="flex-1"><Field label="Selo"><input className={inputCls} value={data.badge} onChange={e => set('badge', e.target.value)} /></Field></div>
              <label className="flex items-center gap-2 text-sm text-gray-700 pb-2">
                <input type="checkbox" checked={data.showBadge} onChange={e => set('showBadge', e.target.checked)} /> Mostrar
              </label>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Field label="Rodapé"><input className={inputCls} value={data.footer} onChange={e => set('footer', e.target.value)} /></Field>
              <Field label="Destaque amarelo"><input className={inputCls} value={data.footerHighlight} onChange={e => set('footerHighlight', e.target.value)} /></Field>
            </div>
            <Field label="Observação"><input className={inputCls} value={data.footnote} onChange={e => set('footnote', e.target.value)} /></Field>
          </div>
        </div>

        {/* Preview */}
        <div ref={previewBoxRef} className="min-w-0">
          <div className="lg:sticky lg:top-4 flex justify-center">
            <div
              className="rounded-2xl overflow-hidden shadow-lg bg-gray-200"
              style={{ width: ART_W * scale, height: ART_H * scale }}
            >
              <div style={{ width: ART_W, height: ART_H, transform: `scale(${scale})`, transformOrigin: 'top left' }}>
                <StoryArt ref={artRef} data={data} productImg={productImg} logoImg={logoImg?.dataUrl} />
              </div>
            </div>
          </div>
          {!selected && (
            <p className="text-center text-sm text-gray-500 mt-3">Escolha um produto na lista para começar.</p>
          )}
        </div>
      </div>
    </div>
  );
}
