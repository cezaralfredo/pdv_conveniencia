import React, { useState, useMemo, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { getProducts, Product } from '@/store/data';
import { formatCurrency, formatStockDisplay } from '@/lib/utils';
import { useDataSync } from '@/hooks/useDataSync';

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

  const tabs = [
    { label: 'PRODUTOS',   path: '/painel/produtos' },
    { label: 'CATEGORIAS', path: '/painel/produtos?tab=categorias' },
    { label: 'UNIDADES',   path: '/painel/produtos?tab=unidades' },
    { label: 'ESTOQUE',    path: '/painel/estoque' },
  ];

  return (
    <div className="space-y-6 animate-in fade-in duration-500">

      {/* Cabeçalho — mesmo padrão de Produtos */}
      <div className="flex justify-between items-center gap-4">
        <div>
          <h2 className="text-3xl font-bold text-gray-900">Estoque</h2>
          <p className="text-gray-500 text-sm mt-1">Produtos com estoque baixo ou zerado.</p>
        </div>
      </div>

      {/* Card principal */}
      <div className="border-0 shadow-sm rounded-2xl overflow-hidden bg-white border border-gray-100">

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
          <table className="w-full text-sm text-left">
            <thead>
              <tr className="text-[10px] font-bold text-gray-400 uppercase bg-gray-50 border-b border-gray-100">
                <th className="px-6 py-3">Produto</th>
                <th className="px-6 py-3">Categoria</th>
                <th className="px-6 py-3">Preço</th>
                <th className="px-6 py-3 text-right">Estoque Atual</th>
              </tr>
            </thead>
            <tbody>
              {lowStockProducts.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-6 py-12 text-center text-gray-400 font-medium">
                    Nenhum produto com estoque baixo.
                  </td>
                </tr>
              ) : (
                lowStockProducts.map(product => (
                  <tr key={product.id} className="border-b border-gray-50 hover:bg-gray-50/50 transition-colors">
                    <td className="px-6 py-4">
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-xl bg-gray-50 border border-gray-100 shrink-0 overflow-hidden flex items-center justify-center">
                          {product.imageUrl ? (
                            <img src={product.imageUrl} alt={product.name} className="w-full h-full object-cover" />
                          ) : (
                            <div
                              className="w-full h-full flex items-center justify-center text-white font-black text-[11px]"
                              style={{ backgroundColor: getProductColor(product.name) }}
                            >{getProductInitials(product.name)}</div>
                          )}
                        </div>
                        <div>
                          <p className="font-bold text-gray-900">{product.name}</p>
                          {product.code && <p className="text-[10px] font-black text-mr-red mt-0.5">{product.code}</p>}
                        </div>
                      </div>
                    </td>
                    <td className="px-6 py-4 text-gray-600">{product.category || '-'}</td>
                    <td className="px-6 py-4 font-medium text-gray-900">{formatCurrency(product.sellPrice)}</td>
                    <td className="px-6 py-4 text-right">
                      <span className={`px-2.5 py-1 rounded-full text-xs font-black inline-flex items-center justify-center min-w-[80px] ${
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
    </div>
  );
}
