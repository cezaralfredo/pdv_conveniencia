import React, { useCallback, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { getProducts, type Product } from '@/store/data';
import { useDataSync } from '@/hooks/useDataSync';
import { formatCurrency, saleUnitOf, formatShortDate } from '@/lib/utils';
import { printPriceLabelsA4, LABELS_PER_SHEET, type PriceLabel } from '@/lib/print';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { ArrowLeft, Printer, Search, Tag } from 'lucide-react';
import { toast } from 'sonner';

// Etiquetas de gôndola: folha A4 com 16 etiquetas de 8 × 3,5 cm (nome em
// faixa preta, preço grande, preço por litro e código de barras quando houver).
// Escolhe os produtos e quantas cópias de cada uma.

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
    const q = search.trim().toLowerCase();
    return sellable.filter(p =>
      (!category || p.category === category) &&
      (!onlyPromo || isPromo(p)) &&
      (!q || p.name.toLowerCase().includes(q) || String(p.code ?? '').includes(q) || (p.barcode || '').includes(q))
    );
  }, [sellable, search, category, onlyPromo]);

  const selected = sellable.filter(p => (copies[p.id] || 0) > 0);
  const totalLabels = selected.reduce((s, p) => s + copies[p.id], 0);
  const sheets = Math.ceil(totalLabels / LABELS_PER_SHEET);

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

  const handlePrint = () => {
    if (totalLabels === 0) { toast.warning('Marque pelo menos um produto.'); return; }
    const labels: PriceLabel[] = selected.flatMap(p =>
      Array.from({ length: copies[p.id] }, () => ({ name: p.name, price: labelPrice(p), unit: saleUnitOf(p), isPromo: isPromo(p), promoStart: p.promoStart, promoEnd: p.promoEnd, barcode: p.barcode }))
    );
    printPriceLabelsA4(labels);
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
          return (
            <div key={p.id} className={`flex items-center gap-3 px-3 py-2.5 ${n > 0 ? 'bg-amber-50' : ''}`}>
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
                {isPromo(p) && <p className="text-[10px] font-extrabold text-amber-700">OFERTA{p.promoEnd ? ` até ${formatShortDate(p.promoEnd)}` : ''}</p>}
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
          );
        })}
      </div>

      <div className="sticky bottom-0 z-30 rounded-2xl bg-white border border-stone-200 shadow-[0_-6px_20px_rgba(24,24,27,0.06)] px-4 py-3 flex items-center justify-between gap-3">
        <span className="text-sm font-bold text-zinc-800">
          {totalLabels > 0 ? `${totalLabels} etiqueta(s) · ${sheets} folha(s) A4` : 'Nenhuma etiqueta marcada'}
        </span>
        <Button onClick={handlePrint} disabled={totalLabels === 0} className="h-11 px-5 rounded-[14px] font-extrabold">
          <Printer className="h-[18px] w-[18px] text-amber-400 mr-1.5" /> Imprimir
        </Button>
      </div>
    </div>
  );
}
