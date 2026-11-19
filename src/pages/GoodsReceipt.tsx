import React, { useState, useMemo, useRef, useEffect } from 'react';
import { Search, Plus, Trash2, CheckCircle, Package } from 'lucide-react';
import { toast } from 'sonner';
import { getProducts, saveProductFast, adjustProductStock, type Product, type PurchaseRecord } from '@/store/data';
import { useDataSync } from '@/hooks/useDataSync';
import { formatCurrency, parseCurrency, formatCurrencyInput, matchesSearch } from '@/lib/utils';
import { storeDay } from '@shared/dates.js';

type PackageRow = { id: string; label: string; qty: number };

function getProductPackages(product: Product): PackageRow[] {
  if (product.packagesConfig) {
    try {
      const parsed = JSON.parse(product.packagesConfig);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    } catch {}
  }
  const pkgs: PackageRow[] = [{ id: 'un', label: 'Unidade', qty: 1 }];
  if (product.boxType && product.boxQuantity && product.boxQuantity > 1) {
    pkgs.push({
      id: product.boxType,
      label: product.boxType.charAt(0).toUpperCase() + product.boxType.slice(1),
      qty: product.boxQuantity,
    });
  }
  return pkgs;
}

type PendingItem = {
  id: string;
  product: Product;
  pkgLabel: string;
  unitsPerPkg: number;
  qty: number;
  costPerPkg: number;
  totalUnits: number;
  unitCost: number;
};

export default function GoodsReceipt() {
  const [products, setProducts] = useState<Product[]>(() => getProducts());
  useDataSync(['productsUpdated'], () => setProducts(getProducts()));

  const [search, setSearch] = useState('');
  const [showDropdown, setShowDropdown] = useState(false);
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [selectedPkgId, setSelectedPkgId] = useState('');
  const [qty, setQty] = useState('1');
  const [costInput, setCostInput] = useState('');
  const [supplier, setSupplier] = useState('');
  const [entryDate, setEntryDate] = useState(() => storeDay());
  const [pendingItems, setPendingItems] = useState<PendingItem[]>([]);
  const [saving, setSaving] = useState(false);

  const searchRef = useRef<HTMLInputElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const qtyRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setShowDropdown(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const filtered = useMemo(() => {
    const raw = search.trim();
    if (!raw || selectedProduct) return [];
    return products
      .filter(p => matchesSearch(p.name, raw) || (p.barcode && p.barcode.includes(raw)))
      .slice(0, 8);
  }, [products, search, selectedProduct]);

  const selectedPackages = useMemo(
    () => (selectedProduct ? getProductPackages(selectedProduct) : []),
    [selectedProduct]
  );

  const selectedPkg = selectedPackages.find(p => p.id === selectedPkgId) ?? selectedPackages[0];
  const qtyNum = Math.max(1, parseInt(qty) || 1);
  const costVal = parseCurrency(costInput) || 0;
  const totalUnits = qtyNum * (selectedPkg?.qty ?? 1);
  const unitCost = totalUnits > 0 && costVal > 0 ? costVal / totalUnits : 0;

  const handleSelectProduct = (product: Product) => {
    setSelectedProduct(product);
    setSearch(product.name);
    setShowDropdown(false);
    const pkgs = getProductPackages(product);
    setSelectedPkgId(pkgs[0]?.id ?? 'un');
    setQty('1');
    setCostInput('');
    setTimeout(() => qtyRef.current?.focus(), 50);
  };

  const handleAddToList = () => {
    if (!selectedProduct || !selectedPkg) {
      toast.warning('Selecione um produto');
      return;
    }
    if (costVal <= 0) {
      toast.warning('Informe o custo por embalagem');
      return;
    }

    const item: PendingItem = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      product: selectedProduct,
      pkgLabel: selectedPkg.label,
      unitsPerPkg: selectedPkg.qty,
      qty: qtyNum,
      costPerPkg: costVal,
      totalUnits,
      unitCost,
    };

    setPendingItems(prev => [...prev, item]);
    setSelectedProduct(null);
    setSearch('');
    setQty('1');
    setCostInput('');
    setTimeout(() => searchRef.current?.focus(), 50);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') handleAddToList();
  };

  const handleConfirm = async () => {
    if (pendingItems.length === 0) return;
    setSaving(true);

    try {
      // Group items by product so multiple entries for the same product are merged
      const productMap = new Map<string, { product: Product; items: PendingItem[] }>();
      const latestProducts = getProducts();

      for (const item of pendingItems) {
        const latest = latestProducts.find(p => p.id === item.product.id) ?? item.product;
        const existing = productMap.get(item.product.id);
        if (existing) {
          existing.items.push(item);
        } else {
          productMap.set(item.product.id, { product: { ...latest }, items: [item] });
        }
      }

      // 1. Ajuste atômico de estoque por delta — soma a quantidade recebida
      // sobre o valor real do banco (nunca um valor absoluto calculado a
      // partir do cache local, que podia estar desatualizado por vendas ou
      // outros recebimentos concorrentes em outros terminais).
      const stockChanges = Array.from(productMap.entries()).map(([productId, { items }]) => ({
        productId,
        delta: items.reduce((s, i) => s + i.totalUnits, 0),
        type: 'purchase_entry' as const,
        reason: supplier.trim() || 'Recebimento de mercadoria',
      }));
      const stockResult = await adjustProductStock(stockChanges);
      if (!stockResult.ok) {
        toast.error(stockResult.error || 'Erro ao ajustar estoque do recebimento.');
        return;
      }
      const newStockByProduct = new Map((stockResult.changes || []).map(c => [c.productId, c.newStock]));

      // 2. Atualiza custo (buyPrice) e histórico de compras — usa o estoque
      // já confirmado pelo servidor no passo anterior, nunca recalcula.
      const saves = Array.from(productMap.entries()).map(([productId, { product, items }]) => {
        let updated = { ...product };
        for (const item of items) {
          const record: PurchaseRecord = {
            id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
            date: entryDate,
            supplier: supplier.trim() || 'Fornecedor não informado',
            quantity: item.totalUnits,
            totalValue: item.costPerPkg * item.qty,
            unitCost: item.unitCost,
          };
          updated = {
            ...updated,
            buyPrice: item.unitCost,
            purchaseHistory: [record, ...(updated.purchaseHistory ?? [])],
          };
        }
        return saveProductFast({
          ...updated,
          stock: newStockByProduct.get(productId) ?? updated.stock,
        });
      });

      await Promise.all(saves);

      const totalAdded = pendingItems.reduce((a, i) => a + i.totalUnits, 0);
      toast.success(
        `Recebimento confirmado! ${totalAdded} unidades adicionadas em ${productMap.size} produto(s).`
      );
      setPendingItems([]);
      setSupplier('');
    } catch {
      toast.error('Erro ao salvar. Tente novamente.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-3xl mx-auto space-y-3.5 sm:space-y-5">
      {/* Header */}
      <div>
        <h1 className="text-[22px] sm:text-[28px] md:text-[32px] leading-none font-extrabold text-zinc-900">Recebimento</h1>
        <p className="text-xs sm:text-sm font-semibold text-stone-600 mt-1">Dê entrada nos produtos que chegaram do fornecedor.</p>
      </div>

      {/* Data + Fornecedor */}
      <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
        <div>
          <label className="block text-[11px] sm:text-xs font-semibold text-gray-500 mb-1">Data do Recebimento</label>
          <input
            type="date"
            value={entryDate}
            onChange={e => setEntryDate(e.target.value)}
            className="w-full h-9 sm:h-10 px-2.5 sm:px-3 rounded-xl border border-gray-200 text-xs sm:text-sm focus:border-blue-400 focus:ring-1 focus:ring-blue-300 outline-none"
          />
        </div>
        <div>
          <label className="block text-[11px] sm:text-xs font-semibold text-gray-500 mb-1">Fornecedor (opcional)</label>
          <input
            type="text"
            value={supplier}
            onChange={e => setSupplier(e.target.value)}
            placeholder="Ex: Distribuidora Alfa"
            className="w-full h-9 sm:h-10 px-2.5 sm:px-3 rounded-xl border border-gray-200 text-xs sm:text-sm focus:border-blue-400 focus:ring-1 focus:ring-blue-300 outline-none"
          />
        </div>
      </div>

      {/* Formulário de entrada */}
      <div className="bg-white rounded-2xl border border-gray-100 p-3.5 sm:p-5 space-y-3 sm:space-y-4 shadow-sm">
        <p className="text-[11px] sm:text-xs font-bold text-gray-500 uppercase tracking-wider">Adicionar Produto</p>

        {/* Busca de produto */}
        <div className="relative" ref={dropdownRef}>
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 pointer-events-none" />
            <input
              ref={searchRef}
              type="text"
              value={search}
              onChange={e => {
                setSearch(e.target.value);
                setSelectedProduct(null);
                setShowDropdown(true);
              }}
              onFocus={() => { if (search && !selectedProduct) setShowDropdown(true); }}
              placeholder="Buscar por nome ou código de barras..."
              className="w-full h-9 sm:h-10 pl-9 pr-4 rounded-xl border border-gray-200 text-xs sm:text-sm focus:border-blue-400 focus:ring-1 focus:ring-blue-300 outline-none"
            />
          </div>
          {showDropdown && filtered.length > 0 && (
            <div className="absolute z-20 top-full mt-1 w-full bg-white border border-gray-200 rounded-xl shadow-lg overflow-hidden">
              {filtered.map(p => (
                <button
                  key={p.id}
                  type="button"
                  onMouseDown={e => e.preventDefault()}
                  onClick={() => handleSelectProduct(p)}
                  className="w-full flex items-center justify-between px-3 sm:px-4 py-2 hover:bg-blue-50 transition-colors text-left"
                >
                  <div>
                    <p className="text-xs sm:text-sm font-semibold text-gray-800">{p.name}</p>
                    <p className="text-[11px] text-gray-400">{p.category}</p>
                  </div>
                  <span className="text-xs font-bold text-gray-400 shrink-0 ml-4">{p.stock} UN</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Embalagem + Quantidade + Custo */}
        {selectedProduct && (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 sm:gap-3 items-end">
              <div>
                <label className="block text-[11px] sm:text-xs font-semibold text-gray-500 mb-1">Embalagem</label>
                <select
                  value={selectedPkgId}
                  onChange={e => setSelectedPkgId(e.target.value)}
                  className="w-full h-9 sm:h-10 px-2.5 sm:px-3 rounded-xl border border-gray-200 bg-white text-xs sm:text-sm font-bold text-gray-800 focus:border-blue-400 focus:ring-1 focus:ring-blue-300 outline-none"
                >
                  {selectedPackages.map(pkg => (
                    <option key={pkg.id} value={pkg.id}>
                      {pkg.label}{pkg.qty > 1 ? ` (${pkg.qty} UN)` : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] sm:text-xs font-semibold text-gray-500 mb-1">Quantidade</label>
                <input
                  ref={qtyRef}
                  type="number"
                  min="1"
                  value={qty}
                  onChange={e => setQty(e.target.value)}
                  onKeyDown={handleKeyDown}
                  className="w-full h-9 sm:h-10 px-2.5 sm:px-3 rounded-xl border border-gray-200 text-xs sm:text-sm font-mono focus:border-blue-400 focus:ring-1 focus:ring-blue-300 outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] sm:text-xs font-semibold text-gray-500 mb-1">
                  Custo por {selectedPkg?.label ?? 'embalagem'} (R$)
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={costInput}
                  onChange={e => setCostInput(formatCurrencyInput(e.target.value))}
                  onKeyDown={handleKeyDown}
                  placeholder="0,00"
                  className="w-full h-9 sm:h-10 px-2.5 sm:px-3 rounded-xl border border-gray-200 text-xs sm:text-sm font-mono focus:border-blue-400 focus:ring-1 focus:ring-blue-300 outline-none"
                />
              </div>
            </div>

            {/* Preview */}
            {costVal > 0 && (
              <div className="flex gap-2.5 sm:gap-3">
                <div className="flex-1 bg-green-50 border border-green-200 rounded-xl px-3 sm:px-4 py-2 sm:py-2.5">
                  <p className="text-[11px] sm:text-xs text-green-600 font-semibold">Entrará no estoque</p>
                  <p className="text-lg sm:text-xl font-black text-green-700">
                    {totalUnits} <span className="text-xs sm:text-sm font-bold">UN</span>
                  </p>
                  {(selectedPkg?.qty ?? 1) > 1 && (
                    <p className="text-[10px] sm:text-xs text-green-500 mt-0.5">
                      {qtyNum} × {selectedPkg?.qty} UN
                    </p>
                  )}
                </div>
                <div className="flex-1 bg-amber-50 border border-amber-200 rounded-xl px-3 sm:px-4 py-2 sm:py-2.5">
                  <p className="text-[11px] sm:text-xs text-amber-600 font-semibold">Custo unitário</p>
                  <p className="text-lg sm:text-xl font-black text-amber-700">{formatCurrency(unitCost)}</p>
                  <p className="text-[10px] sm:text-xs text-amber-500 mt-0.5">
                    {formatCurrency(costVal * qtyNum)} total
                  </p>
                </div>
              </div>
            )}
          </>
        )}

        <button
          type="button"
          onClick={handleAddToList}
          disabled={!selectedProduct || costVal <= 0}
          className="w-full h-9 sm:h-10 rounded-xl bg-zinc-900 hover:bg-zinc-800 disabled:opacity-40 disabled:cursor-not-allowed text-stone-50 font-extrabold text-xs sm:text-sm flex items-center justify-center gap-2 transition-colors"
        >
          <Plus className="w-4 h-4" />
          Adicionar à Lista
        </button>
      </div>

      {/* Lista pendente */}
      {pendingItems.length > 0 && (
        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
          <div className="px-5 py-3 border-b border-gray-100 bg-gray-50/50 flex items-center justify-between">
            <p className="text-xs font-bold text-gray-500 uppercase tracking-wider">
              Lista de Recebimento · {pendingItems.length} item{pendingItems.length !== 1 ? 's' : ''}
            </p>
            <p className="text-xs font-semibold text-gray-400">
              {pendingItems.reduce((a, i) => a + i.totalUnits, 0)} UN no total
            </p>
          </div>

          <ul className="divide-y divide-gray-100">
            {pendingItems.map(item => (
              <li key={item.id} className="flex items-center gap-3 px-5 py-3">
                <div className="w-8 h-8 rounded-lg bg-green-100 flex items-center justify-center shrink-0">
                  <Package className="w-4 h-4 text-green-600" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-semibold text-gray-800 truncate">{item.product.name}</p>
                  <p className="text-xs text-gray-400">
                    {item.qty} × {item.pkgLabel}
                    {item.unitsPerPkg > 1 ? ` (${item.unitsPerPkg} UN)` : ''} → {item.totalUnits} UN
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <p className="text-sm font-bold text-gray-700">{formatCurrency(item.unitCost)}/un</p>
                  <p className="text-xs text-gray-400">{formatCurrency(item.costPerPkg * item.qty)} total</p>
                </div>
                <button
                  type="button"
                  onClick={() => setPendingItems(prev => prev.filter(i => i.id !== item.id))}
                  className="shrink-0 p-1.5 rounded-lg text-gray-300 hover:text-red-500 hover:bg-red-50 transition-colors"
                  title="Remover"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </li>
            ))}
          </ul>

          <div className="px-4 sm:px-5 py-3 sm:py-3.5 border-t border-gray-100">
            <button
              type="button"
              onClick={handleConfirm}
              disabled={saving}
              className="w-full h-10 sm:h-11 rounded-xl bg-green-600 hover:bg-green-700 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold text-xs sm:text-sm flex items-center justify-center gap-2 transition-colors"
            >
              <CheckCircle className="w-4 h-4 sm:w-5 sm:h-5" />
              {saving
                ? 'Salvando...'
                : `Confirmar Recebimento (${pendingItems.length} produto${pendingItems.length !== 1 ? 's' : ''})`}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
