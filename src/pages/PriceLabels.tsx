import React, { useCallback, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { getProducts, setPromoDates, type Product } from '@/store/data';
import { useDataSync } from '@/hooks/useDataSync';
import { formatCurrency, saleUnitOf, formatShortDate, matchesSearch } from '@/lib/utils';
import { storeDay } from '@shared/dates.js';
import { printPriceLabelsA4, LABELS_PER_SHEET, LABEL_THEMES, type PriceLabel, type LabelTheme } from '@/lib/print';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { ArrowLeft, Printer, Search, Tag, Pencil, Loader2, FileDown, Check } from 'lucide-react';
import { toast } from 'sonner';

// Etiquetas de gôndola: folha A4 com 16 etiquetas de 8 × 3,5 cm (nome em
// faixa preta, preço grande, unidade, validade da oferta e código de barras
// quando houver). Escolhe os produtos e quantas cópias de cada uma, e dá pra
// definir a validade das ofertas aqui mesmo (em lote ou produto a produto).

// Última cor escolhida fica salva neste navegador
const THEME_KEY = 'priceLabels.theme';
const PROMO_ONLY_KEY = 'priceLabels.colorPromoOnly';
const readPref = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
const writePref = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* sem storage */ } };

const isPromo = (p: Product) => !!(p.promoActive && p.promoPrice && p.promoPrice > 0);
const labelPrice = (p: Product) => (isPromo(p) ? p.promoPrice! : p.sellPrice);

export default function PriceLabels() {
  const navigate = useNavigate();
  const [products, setProducts] = useState<Product[]>(() => getProducts());
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [onlyPromo, setOnlyPromo] = useState(false);
  // productId → cópias
  const [copies, setCopies] = useState<Record<string, number>>({});
  // Validade em lote (ofertas marcadas)
  const [bulkStart, setBulkStart] = useState(() => storeDay());
  const [bulkEnd, setBulkEnd] = useState('');
  // Validade de um produto (editor aberto na linha)
  const [editing, setEditing] = useState<{ id: string; start: string; end: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [theme, setTheme] = useState<LabelTheme>(() => {
    const saved = readPref(THEME_KEY);
    return LABEL_THEMES.some(t => t.id === saved) ? saved as LabelTheme : 'preto';
  });
  // true = cor escolhida só nas ofertas; os outros saem no preto
  const [colorPromoOnly, setColorPromoOnly] = useState(() => readPref(PROMO_ONLY_KEY) === '1');
  const [makingPdf, setMakingPdf] = useState(false);
  const chooseTheme = (t: LabelTheme) => { setTheme(t); writePref(THEME_KEY, t); };
  const togglePromoOnly = () => setColorPromoOnly(v => { writePref(PROMO_ONLY_KEY, v ? '0' : '1'); return !v; });

  const syncEvents = useMemo(() => ['productsUpdated'], []);
  useDataSync(syncEvents, useCallback(() => setProducts(getProducts()), []));

  const sellable = useMemo(
    () => products.filter(p => p.isActive !== false && labelPrice(p) > 0).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')),
    [products]
  );
  const categories = useMemo(
    () => [...new Set(sellable.map(p => p.category).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR')),
    [sellable]
  );
  const filtered = useMemo(() => {
    const raw = search.trim();
    return sellable.filter(p =>
      (!category || p.category === category) &&
      (!onlyPromo || isPromo(p)) &&
      (!raw || matchesSearch([p.name, p.category], raw) || String(p.code ?? '').includes(raw) || (p.barcode || '').includes(raw))
    );
  }, [sellable, search, category, onlyPromo]);

  const selected = sellable.filter(p => (copies[p.id] || 0) > 0);
  const totalLabels = selected.reduce((s, p) => s + copies[p.id], 0);
  const sheets = Math.ceil(totalLabels / LABELS_PER_SHEET);
  const selectedPromos = selected.filter(isPromo);
  // "Cerveja lata (19), Energetico (4)" — o que vai sair na impressão
  const selectedByCategory = useMemo(() => {
    const counts = new Map<string, number>();
    selected.forEach(p => {
      const c = p.category || 'Sem categoria';
      counts.set(c, (counts.get(c) || 0) + copies[p.id]);
    });
    return [...counts].map(([c, n]) => `${c} (${n})`).join(', ');
  }, [selected, copies]);

  const saveDates = async (ids: string[], start: string, end: string) => {
    if (start && end && start > end) { toast.warning('A data inicial é depois da final.'); return false; }
    setSaving(true);
    const result = await setPromoDates(ids, start, end);
    setSaving(false);
    if (!result.ok) { toast.error(result.error || 'Não foi possível salvar a validade.'); return false; }
    const today = storeDay();
    toast.success(
      start && start > today
        ? `Oferta agendada em ${result.count} produto(s): liga em ${formatShortDate(start)}.`
        : `Validade salva em ${result.count} oferta(s).`
    );
    return true;
  };

  const applyBulk = async () => {
    if (!bulkEnd) { toast.warning('Escolha até quando a oferta vale.'); return; }
    await saveDates(selectedPromos.map(p => p.id), bulkStart, bulkEnd);
  };

  const setCopy = (id: string, n: number) =>
    setCopies(c => {
      const next = { ...c };
      if (n > 0) next[id] = Math.min(Math.floor(n), 99); else delete next[id];
      return next;
    });

  const selectAllFiltered = () => setCopies(c => {
    const next = { ...c };
    filtered.forEach(p => { if (!next[p.id]) next[p.id] = 1; });
    return next;
  });

  const buildLabels = (): PriceLabel[] => selected.flatMap(p =>
    Array.from({ length: copies[p.id] }, () => ({
      name: p.name, price: labelPrice(p), unit: saleUnitOf(p), isPromo: isPromo(p),
      promoStart: p.promoStart, promoEnd: p.promoEnd, barcode: p.barcode,
      theme: colorPromoOnly && !isPromo(p) ? 'preto' : theme,
    }))
  );

  // Depois de imprimir/baixar, a seleção é limpa — senão as etiquetas já
  // impressas (ex.: cerveja lata) entravam junto na próxima categoria.
  // "Desfazer" no aviso devolve a seleção pra reimprimir.
  const clearAfterOutput = (what: string) => {
    const previous = copies;
    setCopies({});
    toast.success(`${what} Seleção limpa.`, {
      action: { label: 'Desfazer', onClick: () => setCopies(previous) },
      duration: 8000,
    });
  };

  const handlePrint = () => {
    if (totalLabels === 0) { toast.warning('Marque pelo menos um produto.'); return; }
    printPriceLabelsA4(buildLabels());
    clearAfterOutput(`${totalLabels} etiqueta(s) enviada(s) para impressão.`);
  };

  const handlePdf = async () => {
    if (totalLabels === 0) { toast.warning('Marque pelo menos um produto.'); return; }
    setMakingPdf(true);
    try {
      const { downloadPriceLabelsPdf } = await import('@/lib/labelsPdf');
      await downloadPriceLabelsPdf(buildLabels(), `etiquetas-${storeDay()}.pdf`);
      clearAfterOutput(`PDF com ${totalLabels} etiqueta(s) gerado.`);
    } catch (err) {
      console.error('PDF das etiquetas:', err);
      toast.error('Não foi possível gerar o PDF.');
    } finally {
      setMakingPdf(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => navigate('/painel/produtos')}
          aria-label="Voltar para Produtos"
          className="h-10 w-10 flex items-center justify-center rounded-xl bg-white border border-stone-200 text-zinc-700 hover:bg-stone-50"
        >
          <ArrowLeft className="h-5 w-5" />
        </button>
        <div className="min-w-0">
          <h1 className="text-[28px] sm:text-[34px] leading-none font-extrabold text-zinc-900">Etiquetas de preço</h1>
          <p className="text-sm font-semibold text-stone-600 mt-1">Folha A4 · {LABELS_PER_SHEET} etiquetas de 8 × 3,5 cm</p>
        </div>
      </div>

      <div className="flex flex-col sm:flex-row gap-2">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-stone-400" />
          <Input value={search} onChange={e => setSearch(e.target.value)} placeholder="Buscar por nome ou código" className="h-11 pl-9 rounded-xl bg-white" />
        </div>
        <select
          value={category}
          onChange={e => setCategory(e.target.value)}
          aria-label="Categoria"
          className="h-11 rounded-xl border border-stone-200 bg-white px-3 text-sm font-semibold text-zinc-800"
        >
          <option value="">Todas as categorias</option>
          {categories.map(c => <option key={c} value={c}>{c}</option>)}
        </select>
        <button
          type="button"
          aria-pressed={onlyPromo}
          onClick={() => setOnlyPromo(v => !v)}
          className={`h-11 px-4 rounded-xl text-sm font-extrabold flex items-center justify-center gap-2 border ${onlyPromo ? 'bg-zinc-900 text-white border-zinc-900' : 'bg-white text-zinc-800 border-stone-200'}`}
        >
          <Tag className="h-4 w-4" /> Só ofertas
        </button>
      </div>

      <div className="rounded-2xl bg-white border border-stone-200 px-4 py-3 flex flex-col lg:flex-row lg:items-center gap-3">
        <span className="text-sm font-extrabold text-zinc-900 shrink-0">Cor da etiqueta</span>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Cor da etiqueta">
          {LABEL_THEMES.map(t => (
            <button
              key={t.id}
              type="button"
              role="radio"
              aria-checked={theme === t.id}
              onClick={() => chooseTheme(t.id)}
              className={`flex items-center gap-2 h-11 pl-1.5 pr-3 rounded-xl border-2 text-[13px] font-extrabold transition-colors ${theme === t.id ? 'border-zinc-900 bg-stone-50' : 'border-stone-200 bg-white hover:bg-stone-50'}`}
            >
              {/* Miniatura: faixa + fundo + preço */}
              <span className="w-10 h-7 rounded-md overflow-hidden border border-stone-300 flex flex-col shrink-0" style={{ background: t.colors.bg }} aria-hidden="true">
                <span className="h-2.5" style={{ background: t.colors.band }} />
                <span className="flex-1 flex items-center justify-center text-[9px] font-black leading-none" style={{ color: t.colors.price }}>R$</span>
              </span>
              {t.name}
              {theme === t.id && <Check className="h-4 w-4" />}
            </button>
          ))}
        </div>
        <label className="flex items-center gap-2 text-[13px] font-bold text-zinc-800 lg:ml-auto cursor-pointer">
          <input type="checkbox" checked={colorPromoOnly} onChange={togglePromoOnly} className="h-4 w-4 accent-zinc-900" />
          Colorido só nas ofertas
        </label>
      </div>

      {selectedPromos.length > 0 && (
        <div className="rounded-2xl bg-zinc-900 text-stone-50 px-4 py-3.5 flex flex-col lg:flex-row lg:items-center gap-3">
          <div className="min-w-0">
            <p className="text-sm font-extrabold">Validade das ofertas marcadas</p>
            <p className="text-xs font-semibold text-stone-400">
              {selectedPromos.length} produto(s) marcado(s) em oferta — os outros não mudam
            </p>
          </div>
          <div className="flex items-center gap-2 flex-wrap lg:ml-auto">
            <span className="text-xs font-bold text-stone-300">de</span>
            <Input type="date" value={bulkStart} max={bulkEnd || undefined} onChange={e => setBulkStart(e.target.value)} aria-label="Início da oferta" className="h-10 w-[150px] bg-white text-zinc-900 font-bold" />
            <span className="text-xs font-bold text-stone-300">até</span>
            <Input type="date" value={bulkEnd} min={bulkStart || undefined} onChange={e => setBulkEnd(e.target.value)} aria-label="Fim da oferta" className="h-10 w-[150px] bg-white text-zinc-900 font-bold" />
            <button
              type="button"
              onClick={applyBulk}
              disabled={saving}
              className="h-10 px-4 rounded-xl bg-amber-500 text-zinc-900 text-sm font-extrabold hover:bg-amber-400 disabled:opacity-60 flex items-center gap-1.5"
            >
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              Aplicar {selectedPromos.length === 1 ? 'na oferta' : `nas ${selectedPromos.length} ofertas`}
            </button>
          </div>
        </div>
      )}

      <div className="flex items-center justify-between gap-2 text-sm">
        <span className="font-semibold text-stone-600">{filtered.length} produto(s)</span>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={selectAllFiltered} disabled={filtered.length === 0}>Marcar todos da lista</Button>
          <Button variant="outline" size="sm" onClick={() => setCopies({})} disabled={totalLabels === 0}>Limpar</Button>
        </div>
      </div>

      <div className="rounded-2xl bg-white border border-stone-200 divide-y divide-stone-100 overflow-hidden">
        {filtered.length === 0 && <p className="p-6 text-center text-sm text-stone-500">Nenhum produto encontrado.</p>}
        {filtered.map(p => {
          const n = copies[p.id] || 0;
          const isEditing = editing?.id === p.id;
          return (
            <React.Fragment key={p.id}>
            <div className={`flex items-center gap-3 px-3 py-2.5 ${n > 0 ? 'bg-amber-50' : ''}`}>
              <input
                type="checkbox"
                checked={n > 0}
                onChange={e => setCopy(p.id, e.target.checked ? 1 : 0)}
                aria-label={`Imprimir etiqueta de ${p.name}`}
                className="h-5 w-5 accent-zinc-900 shrink-0"
              />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-bold text-zinc-900 truncate">{p.name}</p>
                <p className="text-xs text-stone-500">
                  {p.category || 'Sem categoria'}{p.barcode ? ` · ${p.barcode}` : ''}
                </p>
              </div>
              <div className="text-right shrink-0">
                <p className="text-sm font-extrabold text-zinc-900">{formatCurrency(labelPrice(p))}</p>
                {isPromo(p) && (
                  <button
                    type="button"
                    onClick={() => setEditing(isEditing ? null : { id: p.id, start: p.promoStart || storeDay(), end: p.promoEnd || '' })}
                    title="Editar a validade desta oferta"
                    className={`mt-0.5 inline-flex items-center gap-1 rounded-lg border border-dashed px-1.5 py-0.5 text-[10px] font-extrabold ${p.promoEnd ? 'border-amber-500 text-amber-700' : 'border-stone-300 text-stone-500'} hover:bg-white`}
                  >
                    OFERTA · {p.promoEnd
                      ? `${p.promoStart ? `${formatShortDate(p.promoStart)} ` : ''}até ${formatShortDate(p.promoEnd)}`
                      : 'sem validade'}
                    <Pencil className="h-2.5 w-2.5" />
                  </button>
                )}
              </div>
              <Input
                type="number"
                min={0}
                max={99}
                value={n || ''}
                placeholder="0"
                onChange={e => setCopy(p.id, Number(e.target.value) || 0)}
                aria-label={`Cópias de ${p.name}`}
                className="h-9 w-16 text-center rounded-lg shrink-0"
              />
            </div>
            {isEditing && editing && (
              <div className="mx-3 mb-3 sm:ml-11 rounded-2xl border-2 border-zinc-900 bg-white p-3 flex flex-wrap items-center gap-2">
                <span className="text-xs font-extrabold text-zinc-900 truncate max-w-full">{p.name} — oferta válida</span>
                <span className="text-xs font-semibold text-stone-600">de</span>
                <Input type="date" value={editing.start} max={editing.end || undefined} onChange={e => setEditing({ ...editing, start: e.target.value })} aria-label="Início da oferta" className="h-10 w-[150px]" />
                <span className="text-xs font-semibold text-stone-600">até</span>
                <Input type="date" value={editing.end} min={editing.start || undefined} onChange={e => setEditing({ ...editing, end: e.target.value })} aria-label="Fim da oferta" className="h-10 w-[150px]" />
                <Button
                  size="sm"
                  disabled={saving}
                  // "até" vazio tira a validade (início junto)
                  onClick={async () => { if (await saveDates([p.id], editing.end ? editing.start : '', editing.end)) setEditing(null); }}
                  className="h-10 px-4 rounded-xl font-extrabold"
                >
                  {saving && <Loader2 className="h-4 w-4 animate-spin mr-1" />}Salvar
                </Button>
                <Button size="sm" variant="outline" onClick={() => setEditing(null)} className="h-10 px-4 rounded-xl">Cancelar</Button>
                <p className="w-full text-[11px] font-semibold text-stone-500">
                  Salva no cadastro do produto: sai na etiqueta e a oferta desliga sozinha depois da data final. Deixe "até" vazio para tirar a validade.
                </p>
              </div>
            )}
            </React.Fragment>
          );
        })}
      </div>

      <div className="sticky bottom-0 z-30 rounded-2xl bg-white border border-stone-200 shadow-[0_-6px_20px_rgba(24,24,27,0.06)] px-4 py-3 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-bold text-zinc-800">
            {totalLabels > 0 ? `${totalLabels} etiqueta(s) · ${sheets} folha(s) A4` : 'Nenhuma etiqueta marcada'}
          </p>
          {totalLabels > 0 && (
            <p className="text-xs font-semibold text-stone-500 truncate" title={selectedByCategory}>
              {selectedByCategory}
              <button type="button" onClick={() => setCopies({})} className="ml-2 font-extrabold text-zinc-700 underline hover:text-red-600">Limpar</button>
            </p>
          )}
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={handlePdf} disabled={totalLabels === 0 || makingPdf} className="h-11 px-4 rounded-[14px] font-extrabold bg-white">
            {makingPdf ? <Loader2 className="h-[18px] w-[18px] animate-spin mr-1.5" /> : <FileDown className="h-[18px] w-[18px] mr-1.5" />}
            <span className="hidden sm:inline">Baixar PDF</span><span className="sm:hidden">PDF</span>
          </Button>
          <Button onClick={handlePrint} disabled={totalLabels === 0} className="h-11 px-5 rounded-[14px] font-extrabold">
            <Printer className="h-[18px] w-[18px] text-amber-400 mr-1.5" /> Imprimir
          </Button>
        </div>
      </div>
    </div>
  );
}
