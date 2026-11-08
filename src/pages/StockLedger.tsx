import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  fetchStockMovements, getProducts, getUsers,
  type StockMovement, type StockMovementType, type Product, type User,
} from '@/store/data';
import { useDataSync } from '@/hooks/useDataSync';
import { formatCurrency, matchesSearch } from '@/lib/utils';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import {
  Search, ChevronLeft, ChevronRight, RefreshCw,
  TrendingUp, TrendingDown, Package, ArrowUpDown,
} from 'lucide-react';
import { motion } from 'motion/react';

// ── Configuração visual dos tipos de movimentação ──────────────────────────

type MovementConfig = {
  label: string;
  bg: string;
  text: string;
  dot: string;
  sign: '+' | '-';
};

const MOVEMENT_CONFIGS: Record<string, MovementConfig> = {
  sale:              { label: 'Venda',            bg: 'bg-red-100',    text: 'text-red-700',    dot: 'bg-red-500',    sign: '-' },
  purchase_entry:    { label: 'Entrada',           bg: 'bg-green-100',  text: 'text-green-700',  dot: 'bg-green-500',  sign: '+' },
  manual_adjustment: { label: 'Ajuste Manual',     bg: 'bg-yellow-100', text: 'text-yellow-700', dot: 'bg-yellow-500', sign: '+' },
  loss:              { label: 'Perda/Quebra',      bg: 'bg-orange-100', text: 'text-orange-700', dot: 'bg-orange-500', sign: '-' },
  consumption:       { label: 'Consumo Interno',   bg: 'bg-purple-100', text: 'text-purple-700', dot: 'bg-purple-500', sign: '-' },
  return:            { label: 'Devolução',         bg: 'bg-blue-100',   text: 'text-blue-700',   dot: 'bg-blue-500',   sign: '+' },
  transfer:          { label: 'Transferência',     bg: 'bg-gray-100',   text: 'text-gray-700',   dot: 'bg-gray-500',   sign: '+' },
  cancel_sale:       { label: 'Canc. de Venda',    bg: 'bg-teal-100',   text: 'text-teal-700',   dot: 'bg-teal-500',   sign: '+' },
  cancel_purchase:   { label: 'Canc. de Entrada',  bg: 'bg-rose-100',   text: 'text-rose-700',   dot: 'bg-rose-500',   sign: '-' },
  cancel_order:      { label: 'Canc. de Pedido',   bg: 'bg-cyan-100',   text: 'text-cyan-700',   dot: 'bg-cyan-500',   sign: '+' },
  trade:             { label: 'Troca (PDV)',       bg: 'bg-indigo-100', text: 'text-indigo-700', dot: 'bg-indigo-500', sign: '+' },
  edit_sale:         { label: 'Edição de Venda',   bg: 'bg-sky-100',    text: 'text-sky-700',    dot: 'bg-sky-500',    sign: '+' },
  bulk_adjustment:   { label: 'Ajuste em Massa',   bg: 'bg-yellow-100', text: 'text-yellow-700', dot: 'bg-yellow-500', sign: '+' },
};

const getMovementConfig = (type: string): MovementConfig =>
  MOVEMENT_CONFIGS[type] ?? { label: type, bg: 'bg-gray-100', text: 'text-gray-600', dot: 'bg-gray-400', sign: '+' };

const TYPE_OPTIONS: { value: string; label: string }[] = [
  { value: '', label: 'Todos os tipos' },
  ...Object.entries(MOVEMENT_CONFIGS).map(([value, cfg]) => ({ value, label: cfg.label })),
];

const PAGE_SIZE = 50;

// ── Helpers ────────────────────────────────────────────────────────────────

const formatQty = (qty: number, isWeighted?: boolean): string => {
  if (isWeighted) {
    const abs = Math.abs(qty);
    return `${qty >= 0 ? '+' : ''}${abs.toLocaleString('pt-BR', { maximumFractionDigits: 3 })} kg`;
  }
  const abs = Math.abs(qty);
  return `${qty >= 0 ? '+' : '-'}${abs.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}`;
};

const formatDateTime = (iso: string) => {
  const d = new Date(iso);
  return d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });
};

const todayStr = () => new Date().toISOString().slice(0, 10);
const sevenDaysAgo = () => {
  const d = new Date();
  d.setDate(d.getDate() - 7);
  return d.toISOString().slice(0, 10);
};

// ── Componente principal ───────────────────────────────────────────────────

export default function StockLedger() {
  const [movements, setMovements]   = useState<StockMovement[]>([]);
  const [total, setTotal]           = useState(0);
  const [loading, setLoading]       = useState(false);
  const [page, setPage]             = useState(0);

  // Filtros
  const [productSearch, setProductSearch] = useState('');
  const [selectedProductId, setSelectedProductId] = useState('');
  const [showProductDropdown, setShowProductDropdown] = useState(false);
  const [typeFilter, setTypeFilter]   = useState('');
  const [startDate, setStartDate]     = useState(sevenDaysAgo());
  const [endDate, setEndDate]         = useState(todayStr());

  // Dados auxiliares
  const [products, setProducts] = useState<Product[]>([]);
  const [users, setUsers]       = useState<User[]>([]);

  useEffect(() => { setProducts(getProducts()); setUsers(getUsers()); }, []);
  useDataSync(['productsUpdated', 'usersUpdated'], () => {
    setProducts(getProducts()); setUsers(getUsers());
  });

  const filteredProductOptions = useMemo(() => products.filter(p =>
    !productSearch.trim() ||
    matchesSearch([p.name, p.category], productSearch) ||
    String(p.code || '').includes(productSearch.trim())
  ).slice(0, 20), [products, productSearch]);

  const load = useCallback(async (pg: number) => {
    setLoading(true);
    try {
      const result = await fetchStockMovements({
        productId:  selectedProductId || undefined,
        type:       typeFilter        || undefined,
        start:      startDate         || undefined,
        end:        endDate           || undefined,
        limit:      PAGE_SIZE,
        offset:     pg * PAGE_SIZE,
      });
      // Resposta incompleta (servidor antigo/erro) não pode derrubar a tela
      setMovements(Array.isArray(result?.movements) ? result.movements : []);
      setTotal(Number(result?.total) || 0);
    } catch {
      setMovements([]);
    } finally {
      setLoading(false);
    }
  }, [selectedProductId, typeFilter, startDate, endDate]);

  useEffect(() => { setPage(0); load(0); }, [load]);

  const handlePageChange = (delta: number) => {
    const next = page + delta;
    setPage(next);
    load(next);
  };

  const handleSearch = () => { setPage(0); load(0); };

  const totalPages = Math.ceil(total / PAGE_SIZE);

  // ── Estatísticas rápidas do período filtrado ─────────────────────────────
  const stats = movements.reduce(
    (acc, m) => {
      if (m.quantity > 0) { acc.inQty += m.quantity; acc.inCount++; }
      else                { acc.outQty += Math.abs(m.quantity); acc.outCount++; }
      return acc;
    },
    { inQty: 0, outQty: 0, inCount: 0, outCount: 0 }
  );

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <div className="space-y-5 animate-in fade-in duration-300">

      {/* Cabeçalho */}
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div>
          <h2 className="text-[28px] sm:text-[34px] leading-none font-display font-extrabold text-zinc-900">Extrato de Estoque</h2>
          <p className="text-sm font-semibold text-stone-600 mt-1.5">Histórico completo de movimentações</p>
        </div>
        <button
          onClick={handleSearch}
          className="flex items-center gap-2 px-4 py-2 rounded-xl bg-mr-red text-white text-sm font-bold hover:bg-red-700 transition-colors"
        >
          <RefreshCw className="w-4 h-4" /> Atualizar
        </button>
      </div>

      {/* Filtros */}
      <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">

          {/* Produto */}
          <div className="relative">
            <label className="block text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-1">Produto</label>
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400 pointer-events-none" />
              <input
                type="text"
                placeholder="Buscar produto..."
                value={productSearch}
                onChange={e => { setProductSearch(e.target.value); setShowProductDropdown(true); if (!e.target.value) setSelectedProductId(''); }}
                onFocus={() => setShowProductDropdown(true)}
                onBlur={() => setTimeout(() => setShowProductDropdown(false), 150)}
                className="w-full h-9 pl-8 pr-3 rounded-xl border border-gray-200 text-sm focus:border-mr-red/50 focus:ring-1 focus:ring-mr-red/20 outline-none"
              />
            </div>
            {showProductDropdown && filteredProductOptions.length > 0 && (
              <div className="absolute z-20 top-full mt-1 w-full bg-white border border-gray-200 rounded-xl shadow-xl max-h-48 overflow-y-auto">
                <button
                  onMouseDown={e => e.preventDefault()}
                  onClick={() => { setSelectedProductId(''); setProductSearch(''); setShowProductDropdown(false); }}
                  className="w-full text-left px-3 py-2 text-xs text-gray-400 hover:bg-gray-50"
                >
                  Todos os produtos
                </button>
                {filteredProductOptions.map(p => (
                  <button
                    key={p.id}
                    onMouseDown={e => e.preventDefault()}
                    onClick={() => { setSelectedProductId(p.id); setProductSearch(p.name); setShowProductDropdown(false); }}
                    className="w-full text-left px-3 py-2 hover:bg-red-50 transition-colors"
                  >
                    <p className="text-sm font-semibold text-gray-800 truncate">{p.name}</p>
                    {p.code && <p className="text-[10px] text-gray-400">#{p.code}</p>}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Tipo */}
          <div>
            <label className="block text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-1">Tipo</label>
            <select
              value={typeFilter}
              onChange={e => setTypeFilter(e.target.value)}
              className="w-full h-9 px-3 rounded-xl border border-gray-200 text-sm focus:border-mr-red/50 outline-none bg-white"
            >
              {TYPE_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </div>

          {/* Data início */}
          <div>
            <label className="block text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-1">De</label>
            <input
              type="date"
              value={startDate}
              onChange={e => setStartDate(e.target.value)}
              className="w-full h-9 px-3 rounded-xl border border-gray-200 text-sm focus:border-mr-red/50 outline-none"
            />
          </div>

          {/* Data fim */}
          <div>
            <label className="block text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-1">Até</label>
            <input
              type="date"
              value={endDate}
              onChange={e => setEndDate(e.target.value)}
              className="w-full h-9 px-3 rounded-xl border border-gray-200 text-sm focus:border-mr-red/50 outline-none"
            />
          </div>
        </div>
      </div>

      {/* Totalizadores */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4 flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-green-100 flex items-center justify-center shrink-0">
            <TrendingUp className="w-4 h-4 text-green-600" />
          </div>
          <div>
            <p className="text-[10px] font-bold text-gray-400 uppercase">Entradas</p>
            <p className="text-lg font-black text-green-700">{stats.inCount}</p>
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4 flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-red-100 flex items-center justify-center shrink-0">
            <TrendingDown className="w-4 h-4 text-red-600" />
          </div>
          <div>
            <p className="text-[10px] font-bold text-gray-400 uppercase">Saídas</p>
            <p className="text-lg font-black text-red-700">{stats.outCount}</p>
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4 flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-blue-100 flex items-center justify-center shrink-0">
            <Package className="w-4 h-4 text-blue-600" />
          </div>
          <div>
            <p className="text-[10px] font-bold text-gray-400 uppercase">Total</p>
            <p className="text-lg font-black text-blue-700">{total}</p>
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4 flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-gray-100 flex items-center justify-center shrink-0">
            <ArrowUpDown className="w-4 h-4 text-gray-600" />
          </div>
          <div>
            <p className="text-[10px] font-bold text-gray-400 uppercase">Páginas</p>
            <p className="text-lg font-black text-gray-700">{page + 1}/{Math.max(1, totalPages)}</p>
          </div>
        </div>
      </div>

      {/* Tabela */}
      <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">

        {/* Desktop */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-[10px] font-bold text-gray-400 uppercase bg-gray-50/80 border-b border-gray-100">
                <th className="px-4 py-3 text-left">Data/Hora</th>
                <th className="px-4 py-3 text-left">Produto</th>
                <th className="px-4 py-3 text-left">Tipo</th>
                <th className="px-4 py-3 text-right">Qtd</th>
                <th className="px-4 py-3 text-right">Antes</th>
                <th className="px-4 py-3 text-right">Depois</th>
                <th className="px-4 py-3 text-left">Motivo / Ref.</th>
                <th className="px-4 py-3 text-left">Operador</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={8} className="px-4 py-12 text-center">
                    <div className="flex items-center justify-center gap-2 text-gray-400">
                      <div className="w-5 h-5 border-2 border-mr-red border-t-transparent rounded-full animate-spin" />
                      Carregando...
                    </div>
                  </td>
                </tr>
              ) : movements.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-12 text-center text-gray-400 font-medium">
                    Nenhuma movimentação encontrada para os filtros selecionados.
                  </td>
                </tr>
              ) : (
                movements.map((m, idx) => {
                  const cfg = getMovementConfig(m.type);
                  const product = products.find(p => p.id === m.productId);
                  const isIn = m.quantity >= 0;
                  return (
                    <motion.tr
                      key={m.id}
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      transition={{ delay: idx * 0.015 }}
                      className="border-b border-gray-50 hover:bg-gray-50/50 transition-colors"
                    >
                      <td className="px-4 py-3 text-xs text-gray-500 whitespace-nowrap font-mono">
                        {formatDateTime(m.createdAt)}
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-semibold text-gray-900 text-sm leading-tight">{m.productName || product?.name || '–'}</p>
                        {product?.code && <p className="text-[10px] text-mr-red font-bold">#{product.code}</p>}
                      </td>
                      <td className="px-4 py-3">
                        <span className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-lg text-[11px] font-bold ${cfg.bg} ${cfg.text}`}>
                          <span className={`w-1.5 h-1.5 rounded-full ${cfg.dot} shrink-0`} />
                          {cfg.label}
                        </span>
                      </td>
                      <td className={`px-4 py-3 text-right font-black text-sm ${isIn ? 'text-green-600' : 'text-red-600'}`}>
                        {formatQty(m.quantity, product?.isWeighted)}
                      </td>
                      <td className="px-4 py-3 text-right text-sm font-mono text-gray-600">
                        {m.previousStock.toLocaleString('pt-BR', { maximumFractionDigits: 3 })}
                      </td>
                      <td className="px-4 py-3 text-right text-sm font-mono font-bold text-gray-900">
                        {m.newStock.toLocaleString('pt-BR', { maximumFractionDigits: 3 })}
                      </td>
                      <td className="px-4 py-3 max-w-[180px]">
                        <p className="text-xs text-gray-600 truncate">{m.reason || '–'}</p>
                        {m.referenceId && (
                          <p className="text-[10px] text-gray-400 font-mono truncate">{m.referenceId}</p>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs text-gray-500">
                        {m.operatorDisplayName || m.operatorName || '–'}
                      </td>
                    </motion.tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Mobile — cards */}
        <div className="md:hidden divide-y divide-gray-50">
          {loading ? (
            <div className="flex items-center justify-center gap-2 text-gray-400 py-10">
              <div className="w-5 h-5 border-2 border-mr-red border-t-transparent rounded-full animate-spin" />
              Carregando...
            </div>
          ) : movements.length === 0 ? (
            <div className="px-4 py-10 text-center text-gray-400 font-medium text-sm">
              Nenhuma movimentação encontrada.
            </div>
          ) : (
            movements.map(m => {
              const cfg     = getMovementConfig(m.type);
              const product = products.find(p => p.id === m.productId);
              const isIn    = m.quantity >= 0;
              return (
                <div key={m.id} className="p-4 hover:bg-gray-50/50">
                  <div className="flex items-start justify-between gap-2 mb-2">
                    <div className="min-w-0">
                      <p className="font-bold text-gray-900 text-sm truncate">{m.productName || product?.name || '–'}</p>
                      <p className="text-[10px] text-gray-400 font-mono">{formatDateTime(m.createdAt)}</p>
                    </div>
                    <span className={`shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-bold ${cfg.bg} ${cfg.text}`}>
                      <span className={`w-1.5 h-1.5 rounded-full ${cfg.dot}`} />
                      {cfg.label}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="bg-gray-50 rounded-lg p-2">
                      <p className="text-[9px] text-gray-400 font-bold uppercase">Antes</p>
                      <p className="text-sm font-black text-gray-700">{m.previousStock.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}</p>
                    </div>
                    <div className={`rounded-lg p-2 ${isIn ? 'bg-green-50' : 'bg-red-50'}`}>
                      <p className="text-[9px] text-gray-400 font-bold uppercase">Qtd</p>
                      <p className={`text-sm font-black ${isIn ? 'text-green-600' : 'text-red-600'}`}>{formatQty(m.quantity, product?.isWeighted)}</p>
                    </div>
                    <div className="bg-gray-50 rounded-lg p-2">
                      <p className="text-[9px] text-gray-400 font-bold uppercase">Depois</p>
                      <p className="text-sm font-black text-gray-900">{m.newStock.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}</p>
                    </div>
                  </div>
                  {(m.reason || m.operatorDisplayName || m.operatorName) && (
                    <div className="mt-2 flex items-center justify-between">
                      <p className="text-xs text-gray-500 truncate">{m.reason || '–'}</p>
                      <p className="text-[10px] text-gray-400 shrink-0 ml-2">{m.operatorDisplayName || m.operatorName || '–'}</p>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Paginação */}
        {total > PAGE_SIZE && (
          <div className="flex items-center justify-between px-4 py-3 border-t border-gray-100 bg-gray-50/50">
            <p className="text-xs text-gray-500">
              Mostrando {page * PAGE_SIZE + 1}–{Math.min((page + 1) * PAGE_SIZE, total)} de {total}
            </p>
            <div className="flex items-center gap-2">
              <button
                onClick={() => handlePageChange(-1)}
                disabled={page === 0}
                className="w-8 h-8 flex items-center justify-center rounded-lg border border-gray-200 disabled:opacity-40 hover:bg-white transition-colors"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="text-xs font-bold text-gray-700 min-w-[60px] text-center">
                {page + 1} / {Math.max(1, totalPages)}
              </span>
              <button
                onClick={() => handlePageChange(1)}
                disabled={page >= totalPages - 1}
                className="w-8 h-8 flex items-center justify-center rounded-lg border border-gray-200 disabled:opacity-40 hover:bg-white transition-colors"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
