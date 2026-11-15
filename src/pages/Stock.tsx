import React, { useState, useMemo, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { getProducts, adjustProductStock, getCurrentUser, getRoles, getCurrentRegister, Product } from '@/store/data';
import { formatCurrency, formatStockDisplay } from '@/lib/utils';
import { useDataSync } from '@/hooks/useDataSync';
import { toast } from 'sonner';
import { X, FileText } from 'lucide-react';
import { CountSheetModal } from '@/components/CountSheetModal';

const getProductColor = (name: string) => {
  const palette = ['#e11d48','#7c3aed','#0284c7','#059669','#d97706','#db2777','#4f46e5','#0891b2'];
  let h = 0;
  for (let i = 0; i < name.length; i++) h = name.charCodeAt(i) + ((h << 5) - h);
  return palette[Math.abs(h) % palette.length];
};

const getProductInitials = (name: string) => {
  const words = name.trim().split(/\s+/);
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
};

export default function Stock() {
  const navigate = useNavigate();
  const [products, setProducts] = useState<Product[]>([]);

  useDataSync(['productsUpdated'], () => setProducts(getProducts()));
  useEffect(() => { setProducts(getProducts()); }, []);

  const lowStockProducts = useMemo(() => {
    return products
      .filter(p => !p.isKit && p.stock <= 10)
      .sort((a, b) => a.stock - b.stock);
  }, [products]);

  // Clicar num produto abre esse modal pra corrigir o estoque na hora, sem
  // precisar ir em Recebimento/editar produto. Ajuste sempre por delta
  // (nunca grava o valor absoluto direto), pro servidor aplicar em cima do
  // estoque real no banco, não do cache local — evita reverter uma baixa
  // por venda concorrente em outro terminal enquanto o modal tava aberto.
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [stockInput, setStockInput] = useState('');
  const [isSavingStock, setIsSavingStock] = useState(false);
  const [isCountSheetOpen, setIsCountSheetOpen] = useState(false);

  const openStockModal = (product: Product) => {
    const user = getCurrentUser();
    if (user) {
      const roles = getRoles();
      const role = roles.find(r => r.id === user.roleId);
      if (role && !role.permissions.includes('editar_produto') && role.id !== 'admin' && role.id !== 'gerente') {
        toast.error('Você não tem permissão para ajustar estoque. Peça a um gerente.');
        return;
      }
    }
    setEditingProduct(product);
    setStockInput(String(product.stock));
  };

  const closeStockModal = () => {
    if (isSavingStock) return;
    setEditingProduct(null);
    setStockInput('');
  };

  const handleSaveStock = async () => {
    if (!editingProduct || isSavingStock) return;
    const newValue = parseFloat(stockInput.replace(',', '.'));
    if (!Number.isFinite(newValue) || newValue < 0) {
      toast.error('Digite uma quantidade válida.');
      return;
    }
    const delta = newValue - editingProduct.stock;
    if (delta === 0) { closeStockModal(); return; }

    setIsSavingStock(true);
    try {
      const result = await adjustProductStock(
        [{ productId: editingProduct.id, delta, type: 'manual_adjustment', reason: 'Ajuste manual de estoque (tela Estoque)' }],
        getCurrentRegister()?.id,
      );
      if (!result.ok) {
        toast.error(result.error || 'Erro ao ajustar estoque.');
        return;
      }
      setProducts(getProducts());
      toast.success('Estoque atualizado!');
      setEditingProduct(null);
      setStockInput('');
    } finally {
      setIsSavingStock(false);
    }
  };

  const tabs = [
    { label: 'Produtos',   path: '/painel/produtos' },
    { label: 'Categorias', path: '/painel/produtos?tab=categorias' },
    { label: 'Unidades',   path: '/painel/produtos?tab=unidades' },
    { label: 'Estoque',    path: '/painel/estoque' },
  ];

  return (
    <div className="space-y-6 animate-in fade-in duration-500">

      {/* Cabeçalho — mesmo padrão de Produtos */}
      <div className="flex justify-between items-center gap-4">
        <div>
          <h2 className="text-[28px] sm:text-[34px] leading-none font-display font-extrabold text-zinc-900">Estoque</h2>
          <p className="text-sm font-semibold text-stone-600 mt-1.5">Produtos com estoque baixo ou zerado.</p>
        </div>
        <button
          type="button"
          onClick={() => setIsCountSheetOpen(true)}
          className="shrink-0 h-11 px-4 rounded-xl bg-zinc-900 text-white text-sm font-extrabold inline-flex items-center gap-2 hover:bg-zinc-800"
        >
          <FileText className="w-4 h-4" /> Folha de contagem
        </button>
      </div>
      {isCountSheetOpen && <CountSheetModal products={products} onClose={() => setIsCountSheetOpen(false)} />}

      {/* Card principal */}
      <div className="rounded-[20px] border border-[#e7e5df] overflow-hidden bg-white border border-gray-100">

        {/* Tabs dentro do card — igual a Produtos */}
        <div className="p-4 border-b border-gray-100 bg-gray-50/50">
          <div className="flex flex-wrap gap-2">
            {tabs.map(t => (
              <button
                key={t.label}
                onClick={() => navigate(t.path)}
                className={`px-4 py-2 rounded-xl text-xs font-black transition-all border ${
                  t.path === '/painel/estoque'
                    ? 'bg-mr-red text-white border-mr-red shadow-sm'
                    : 'bg-white text-gray-600 border-gray-200 hover:border-mr-red/30 hover:bg-red-50/30'
                }`}
              >{t.label}</button>
            ))}
          </div>
        </div>

        {/* Tabela */}
        <div className="overflow-x-auto">
          <table className="w-full text-xs sm:text-sm text-left">
            <thead>
              <tr className="text-[10px] font-bold text-gray-400 uppercase bg-gray-50 border-b border-gray-100">
                <th className="px-3 sm:px-4 py-2">Produto</th>
                <th className="px-3 sm:px-4 py-2">Categoria</th>
                <th className="px-3 sm:px-4 py-2">Preço</th>
                <th className="px-3 sm:px-4 py-2 text-right">Estoque Atual</th>
              </tr>
            </thead>
            <tbody>
              {lowStockProducts.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-4 py-8 text-center text-gray-400 font-medium">
                    Nenhum produto com estoque baixo.
                  </td>
                </tr>
              ) : (
                lowStockProducts.map(product => (
                  <tr key={product.id} onClick={() => openStockModal(product)} className="border-b border-gray-50 hover:bg-gray-50/50 transition-colors cursor-pointer">
                    <td className="px-3 sm:px-4 py-2 sm:py-2.5">
                      <div className="flex items-center gap-2.5">
                        <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-lg bg-gray-50 border border-gray-100 shrink-0 overflow-hidden flex items-center justify-center">
                          {product.imageUrl ? (
                            <img src={product.imageUrl} alt={product.name} className="w-full h-full object-cover" />
                          ) : (
                            <div
                              className="w-full h-full flex items-center justify-center text-white font-black text-[10px]"
                              style={{ backgroundColor: getProductColor(product.name) }}
                            >{getProductInitials(product.name)}</div>
                          )}
                        </div>
                        <div>
                          <p className="font-bold text-gray-900 leading-tight">{product.name}</p>
                          {product.code && <p className="text-[10px] font-black text-mr-red mt-0.5">{product.code}</p>}
                        </div>
                      </div>
                    </td>
                    <td className="px-3 sm:px-4 py-2 sm:py-2.5 text-gray-600">{product.category || '-'}</td>
                    <td className="px-3 sm:px-4 py-2 sm:py-2.5 font-medium text-gray-900">{formatCurrency(product.sellPrice)}</td>
                    <td className="px-3 sm:px-4 py-2 sm:py-2.5 text-right">
                      <span className={`px-2 py-0.5 rounded-full text-xs font-black inline-flex items-center justify-center min-w-[72px] ${
                        product.stock <= 0
                          ? 'bg-red-100 text-red-700 border border-red-200'
                          : 'bg-orange-100 text-orange-700 border border-orange-200'
                      }`}>
                        {product.stock <= 0 ? 'Esgotado: 0' : formatStockDisplay(product.stock, product.boxQuantity, product.isWeighted, product.boxType).replace(' em estoque', '')}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal de ajuste rápido de estoque */}
      {editingProduct && (
        <div
          className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[100] flex items-center justify-center p-4"
          onClick={e => { if (e.target === e.currentTarget) closeStockModal(); }}
        >
          <div className="bg-white rounded-3xl w-full max-w-sm shadow-2xl">
            <div className="flex items-start justify-between gap-4 p-6 pb-4 border-b border-gray-100">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-11 h-11 rounded-xl bg-gray-50 border border-gray-100 shrink-0 overflow-hidden flex items-center justify-center">
                  {editingProduct.imageUrl ? (
                    <img src={editingProduct.imageUrl} alt={editingProduct.name} className="w-full h-full object-cover" />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-white font-black text-[11px]" style={{ backgroundColor: getProductColor(editingProduct.name) }}>
                      {getProductInitials(editingProduct.name)}
                    </div>
                  )}
                </div>
                <div className="min-w-0">
                  <h3 className="font-bold text-gray-900 truncate">{editingProduct.name}</h3>
                  <p className="text-xs text-gray-400">Estoque atual: {editingProduct.stock}</p>
                </div>
              </div>
              <button onClick={closeStockModal} className="text-gray-400 hover:text-gray-600 shrink-0">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 space-y-2">
              <label className="text-xs font-extrabold text-zinc-700">Nova quantidade em estoque</label>
              <input
                type="text"
                inputMode="decimal"
                autoFocus
                value={stockInput}
                onChange={e => setStockInput(e.target.value.replace(/[^\d,.]/g, ''))}
                onFocus={e => e.target.select()}
                onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void handleSaveStock(); } }}
                className="w-full h-12 px-4 rounded-xl border border-gray-200 focus:ring-2 focus:ring-mr-red focus:border-mr-red text-lg font-bold text-center"
              />
            </div>
            <div className="flex gap-3 px-6 pb-6">
              <button
                onClick={closeStockModal}
                disabled={isSavingStock}
                className="flex-1 h-11 rounded-xl border border-gray-200 text-gray-600 font-semibold hover:bg-gray-50 transition-colors disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                onClick={() => void handleSaveStock()}
                disabled={isSavingStock}
                className="flex-1 h-11 rounded-xl bg-mr-red hover:bg-mr-red-dark text-white font-bold transition-colors disabled:opacity-50"
              >
                {isSavingStock ? 'Salvando...' : 'Salvar'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
