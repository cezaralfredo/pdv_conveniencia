import React, { useMemo, useState } from 'react';
import { X, FileText, Loader2, Check } from 'lucide-react';
import { toast } from 'sonner';
import { Product, getCompanySettings } from '@/store/data';
import { matchesSearch } from '@/lib/utils';
import { openCountSheetPdf, type CountSheetSection } from '@/lib/countSheetPdf';

// Escolha do que entra na folha de contagem (A4): categorias + filtro
// opcional pelo nome (ex.: "lata", "long neck"). Kits ficam de fora — não
// têm estoque próprio.

type Props = { products: Product[]; onClose: () => void };

const SEM_CATEGORIA = 'Sem categoria';

export function CountSheetModal({ products, onClose }: Props) {
  const countable = useMemo(
    () => products.filter(p => !p.isKit && p.isActive !== false),
    [products]
  );

  const categories = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of countable) {
      const c = (p.category || '').trim() || SEM_CATEGORIA;
      m.set(c, (m.get(c) || 0) + 1);
    }
    return Array.from(m.entries()).sort((a, b) => a[0].localeCompare(b[0], 'pt-BR', { sensitivity: 'base' }));
  }, [countable]);

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [nameFilter, setNameFilter] = useState('');
  const [pageBreak, setPageBreak] = useState(true);
  const [showSystem, setShowSystem] = useState(false);
  const [columns, setColumns] = useState<'gelada' | 'quantidade'>('gelada');
  const [generating, setGenerating] = useState(false);

  const toggle = (c: string) => setSelected(prev => {
    const next = new Set(prev);
    if (next.has(c)) next.delete(c); else next.add(c);
    return next;
  });

  const sections: CountSheetSection[] = useMemo(() => {
    const filter = nameFilter.trim();
    const byCat = new Map<string, Product[]>();
    for (const p of countable) {
      const c = (p.category || '').trim() || SEM_CATEGORIA;
      if (!selected.has(c)) continue;
      if (filter && !matchesSearch(p.name, filter)) continue;
      const arr = byCat.get(c);
      if (arr) arr.push(p); else byCat.set(c, [p]);
    }
    return Array.from(byCat.entries())
      .sort((a, b) => a[0].localeCompare(b[0], 'pt-BR', { sensitivity: 'base' }))
      .map(([cat, items]) => ({
        title: filter ? `${cat} — ${filter}` : cat,
        items: items
          .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' }))
          .map(p => ({
            name: p.name,
            code: p.code ?? p.barcode ?? null,
            boxQuantity: p.boxQuantity,
            boxType: p.boxType,
            systemStock: showSystem
              ? (p.isWeighted ? `${Number(p.stock || 0).toFixed(3).replace('.', ',')} kg` : `${p.stock ?? 0} un`)
              : null,
          })),
      }));
  }, [countable, selected, nameFilter, showSystem]);

  const totalItems = sections.reduce((s, sec) => s + sec.items.length, 0);

  const generate = async () => {
    if (totalItems === 0 || generating) return;
    setGenerating(true);
    try {
      const date = new Date().toISOString().slice(0, 10);
      const slug = sections.length === 1
        ? sections[0].title.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9]+/g, '-').toLowerCase().replace(/^-|-$/g, '')
        : 'varios-grupos';
      await openCountSheetPdf(
        sections,
        { companyName: getCompanySettings()?.name, pageBreakPerSection: pageBreak, showSystemStock: showSystem, columns },
        `contagem-${slug}-${date}.pdf`
      );
    } catch (err) {
      console.error('Erro ao gerar folha de contagem:', err);
      toast.error('Não foi possível gerar a folha de contagem.');
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm" onClick={onClose} role="dialog" aria-modal="true" aria-label="Folha de contagem">
      <div className="w-full max-w-2xl max-h-[92vh] flex flex-col overflow-hidden rounded-[22px] bg-white shadow-2xl" onClick={e => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3 border-b border-gray-100 px-5 py-4">
          <div className="min-w-0">
            <h2 className="text-xl font-extrabold text-zinc-900 flex items-center gap-2">
              <FileText className="w-5 h-5 text-mr-red" /> Folha de contagem
            </h2>
            <p className="text-sm font-semibold text-stone-600 mt-0.5">
              Folha A4 com os produtos e espaço em branco para anotar a quantidade contada.
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Fechar" className="h-9 w-9 shrink-0 rounded-xl bg-gray-100 text-gray-700 hover:bg-gray-200 flex items-center justify-center">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-5">
          <div>
            <div className="flex items-center justify-between gap-2 mb-2">
              <p className="text-xs font-extrabold text-zinc-700">1. Escolha as categorias</p>
              <div className="flex gap-2 text-xs font-bold">
                <button type="button" className="text-blue-700 hover:underline" onClick={() => setSelected(new Set(categories.map(c => c[0])))}>Todas</button>
                <span className="text-gray-300">|</span>
                <button type="button" className="text-blue-700 hover:underline" onClick={() => setSelected(new Set())}>Nenhuma</button>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {categories.map(([cat, count]) => {
                const on = selected.has(cat);
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => toggle(cat)}
                    aria-pressed={on}
                    className={`inline-flex items-center gap-1.5 h-9 px-3 rounded-xl border text-sm font-bold transition-colors ${on
                      ? 'border-mr-red bg-mr-red text-white'
                      : 'border-gray-200 bg-white text-gray-700 hover:border-gray-300'}`}
                  >
                    {on && <Check className="w-3.5 h-3.5" />}
                    {cat}
                    <span className={`text-[11px] font-black px-1.5 rounded-md ${on ? 'bg-white/25' : 'bg-gray-100 text-gray-500'}`}>{count}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label htmlFor="count-sheet-filter" className="text-xs font-extrabold text-zinc-700">2. Filtrar pelo nome (opcional)</label>
            <input
              id="count-sheet-filter"
              value={nameFilter}
              onChange={e => setNameFilter(e.target.value)}
              placeholder='Ex.: "lata", "long neck", "600ml"'
              className="mt-2 w-full h-11 px-3 rounded-xl border border-gray-200 text-sm font-semibold outline-none focus:border-mr-red focus:ring-2 focus:ring-red-100"
            />
            <p className="text-[11px] text-gray-500 mt-1">Use para separar dentro da categoria. Ex.: Cervejas + "lata" lista só as cervejas em lata.</p>
          </div>

          <div>
            <p className="text-xs font-extrabold text-zinc-700 mb-2">3. Colunas para anotar</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {([
                { id: 'gelada', label: 'Gelada + Natural + Total', desc: 'O que está na geladeira, o que está no estoque e a soma dos dois.' },
                { id: 'quantidade', label: 'Só quantidade', desc: 'Uma coluna. Bom para bebidas quentes e outros itens.' },
              ] as const).map(opt => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setColumns(opt.id)}
                  aria-pressed={columns === opt.id}
                  className={`text-left rounded-xl border-2 px-3 py-2.5 transition-colors ${columns === opt.id ? 'border-mr-red bg-red-50' : 'border-gray-200 hover:border-gray-300'}`}
                >
                  <span className="block text-sm font-extrabold text-zinc-900">{opt.label}</span>
                  <span className="block text-[11px] font-semibold text-gray-500 mt-0.5">{opt.desc}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <p className="text-xs font-extrabold text-zinc-700">4. Opções</p>
            <label className="flex items-center gap-2 text-sm font-semibold text-gray-700 cursor-pointer">
              <input type="checkbox" checked={pageBreak} onChange={e => setPageBreak(e.target.checked)} className="w-4 h-4 accent-red-600" />
              Cada categoria em uma folha separada
            </label>
            <label className="flex items-center gap-2 text-sm font-semibold text-gray-700 cursor-pointer">
              <input type="checkbox" checked={showSystem} onChange={e => setShowSystem(e.target.checked)} className="w-4 h-4 accent-red-600" />
              Mostrar o estoque do sistema na folha
            </label>
            <p className="text-[11px] text-gray-500 pl-6">Desligado, quem conta não vê o número do sistema e anota só o que encontrar.</p>
          </div>

          {totalItems > 0 && (
            <div className="rounded-xl border border-gray-200 bg-gray-50 p-3">
              <p className="text-xs font-extrabold text-zinc-700 mb-1.5">Vai entrar na folha</p>
              <ul className="space-y-1 text-sm text-gray-700">
                {sections.map(s => (
                  <li key={s.title} className="flex justify-between gap-3">
                    <span className="min-w-0 truncate font-semibold">{s.title}</span>
                    <span className="shrink-0 tabular-nums text-gray-500">{s.items.length} produto(s)</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-gray-100 px-5 py-3.5">
          <p className="text-sm font-semibold text-gray-600">
            {totalItems > 0 ? <><b className="text-zinc-900">{totalItems}</b> produto(s)</> : 'Escolha ao menos uma categoria'}
          </p>
          <button
            type="button"
            onClick={generate}
            disabled={totalItems === 0 || generating}
            className="h-11 px-5 rounded-xl bg-zinc-900 text-white text-sm font-extrabold inline-flex items-center gap-2 hover:bg-zinc-800 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {generating ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileText className="w-4 h-4" />}
            Gerar folha (PDF)
          </button>
        </div>
      </div>
    </div>
  );
}
