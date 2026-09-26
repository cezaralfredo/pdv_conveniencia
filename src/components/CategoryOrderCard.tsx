import React, { useEffect, useRef, useState } from 'react';
import { GripVertical, ChevronUp, ChevronDown } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Category, getCategories, saveCategories } from '@/store/data';

// Ordem dos blocos de categoria no catálogo público (/catalogo).
// Arrastar pela alça (ou usar as setas) e salvar grava `sortOrder` em cada
// categoria; o catálogo mostra os blocos nessa ordem, logo depois de Ofertas.

const byCatalogOrder = (list: Category[]) =>
  [...list].sort((a, b) => {
    const ra = a.sortOrder ?? Number.MAX_SAFE_INTEGER;
    const rb = b.sortOrder ?? Number.MAX_SAFE_INTEGER;
    return ra !== rb ? ra - rb : a.name.localeCompare(b.name, 'pt-BR');
  });

export function CategoryOrderCard({ categories }: { categories: Category[] }) {
  const [order, setOrder] = useState<Category[]>(() => byCatalogOrder(categories));
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dragId, setDragId] = useState<string | null>(null);
  const lastOver = useRef<string | null>(null);

  // Categoria nova/renomeada/excluída em outro lugar: atualiza a lista,
  // a menos que o usuário esteja no meio de uma reordenação não salva
  useEffect(() => {
    if (!dirty) setOrder(byCatalogOrder(categories));
  }, [categories, dirty]);

  const move = (from: number, to: number) => {
    if (from === to || from < 0 || to < 0 || from >= order.length || to >= order.length) return;
    setOrder(prev => {
      const next = [...prev];
      const [item] = next.splice(from, 1);
      next.splice(to, 0, item);
      return next;
    });
    setDirty(true);
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const position = new Map(order.map((c, i) => [c.id, i + 1]));
      const updated = getCategories().map(c => ({ ...c, sortOrder: position.get(c.id) ?? c.sortOrder ?? null }));
      const ok = await saveCategories(updated);
      if (!ok) { toast.error('Não foi possível salvar a ordem. Tente de novo.'); return; }
      setDirty(false);
      toast.success('Ordem do catálogo salva!');
    } catch {
      toast.error('Não foi possível salvar a ordem. Tente de novo.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="rounded-2xl border border-gray-100 bg-white overflow-hidden">
      <div className="p-5 border-b border-gray-100 bg-gray-50/50 flex items-start justify-between gap-3">
        <div>
          <div className="font-black text-gray-800">Ordem no catálogo</div>
          <p className="text-sm text-gray-500 mt-0.5">Arraste para escolher a ordem dos blocos no catálogo. Ofertas aparece sempre em primeiro.</p>
        </div>
        <div className="flex gap-2 shrink-0">
          {dirty && (
            <Button variant="outline" className="h-10 rounded-xl border-gray-200 text-gray-700" disabled={saving}
              onClick={() => { setOrder(byCatalogOrder(categories)); setDirty(false); }}>
              Desfazer
            </Button>
          )}
          <Button className="h-10 rounded-xl bg-mr-red hover:bg-mr-red-dark text-white font-bold" disabled={!dirty || saving} onClick={handleSave}>
            {saving ? 'Salvando...' : 'Salvar ordem'}
          </Button>
        </div>
      </div>
      {order.length === 0 ? (
        <div className="p-8 text-center text-gray-500">Nenhuma categoria cadastrada.</div>
      ) : (
        <ol className="p-3 space-y-1.5">
          {order.map((category, index) => (
            <li
              key={category.id}
              draggable
              onDragStart={(e) => { setDragId(category.id); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', category.id); }}
              onDragOver={(e) => {
                e.preventDefault();
                if (!dragId || dragId === category.id || lastOver.current === category.id) return;
                lastOver.current = category.id;
                move(order.findIndex(c => c.id === dragId), index);
              }}
              onDragLeave={() => { lastOver.current = null; }}
              onDrop={(e) => e.preventDefault()}
              onDragEnd={() => { setDragId(null); lastOver.current = null; }}
              className={`flex items-center gap-3 rounded-xl border px-3 py-2.5 bg-white select-none transition-colors ${dragId === category.id ? 'border-mr-red bg-red-50/40 opacity-70' : 'border-gray-100 hover:border-gray-200'}`}
            >
              <GripVertical className="w-5 h-5 text-gray-400 cursor-grab active:cursor-grabbing shrink-0" aria-hidden="true" />
              <span className="w-7 h-7 rounded-lg bg-gray-100 text-gray-600 text-xs font-black flex items-center justify-center shrink-0">{index + 1}</span>
              <span className="flex-1 min-w-0 font-semibold text-gray-900 truncate">{category.name}</span>
              <button type="button" onClick={() => move(index, index - 1)} disabled={index === 0}
                aria-label={`Subir ${category.name}`} className="p-1.5 rounded-lg text-gray-500 hover:bg-gray-100 disabled:opacity-30">
                <ChevronUp className="w-4 h-4" />
              </button>
              <button type="button" onClick={() => move(index, index + 1)} disabled={index === order.length - 1}
                aria-label={`Descer ${category.name}`} className="p-1.5 rounded-lg text-gray-500 hover:bg-gray-100 disabled:opacity-30">
                <ChevronDown className="w-4 h-4" />
              </button>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
